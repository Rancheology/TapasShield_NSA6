/**
 * TapasShield ESP32-S3 firmware.
 * Reads seven 4-20 mA loops through two ADS1115, signs each record with a P-256 key
 * kept in flash, stores it, and sends it over Wi-Fi when the network is up.
 *
 * A monitor, not a safety device: it must never be the boiler's pressure or water cut-off.
 *
 * shortcut: the key is in ordinary NVS flash, so someone with the board in hand can read it.
 * Move it into the ATECC608B (needs an irreversible chip lock) or enable flash encryption
 * before relying on records against the person who owns the box.
 */
#include <Arduino.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <time.h>

#include "mbedtls/ecp.h"
#include "mbedtls/pk.h"
#include "mbedtls/sha256.h"

#include "record.h"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif
#ifndef RATED_BAR
#error "add RATED_BAR (the boiler's rated pressure) to secrets.h"
#endif
// Outside this range the server refuses every record, and the device would drop them.
static_assert(RATED_BAR > 0 && RATED_BAR <= 24.99, "RATED_BAR must be above 0 and at most 24.99 bar");
#ifndef FITTED
#define FITTED ALL_FITTED  // a secrets.h from before this setting has all seven
#endif
static_assert((FITTED & 1) && FITTED <= ALL_FITTED, "FITTED must include PT-101 (bit 0) and use bits 0-6 only");

constexpr int PIN_SDA = 8, PIN_SCL = 9, PIN_TAMPER = 5, PIN_LED_OK = 6, PIN_LED_ALARM = 7;
constexpr uint8_t ADC_ADDR[2] = {0x48, 0x49};
// shortcut: NVS is rewritten once per record; at 10 s it lasts years, do not lower it much.
constexpr unsigned long RECORD_MS = 10000, SAMPLE_MS = 1000;
constexpr int PER_SEGMENT = 50, MAX_SEGMENTS = 50;  // about 7 hours of outage at one record per 10 s

static Preferences prefs;
static mbedtls_pk_context key;
static std::string prevHash(64, '0');
static unsigned long seqNo = 0;
static String sendFile;          // segment being uploaded
static size_t sendOffset = 0;    // bytes of it already accepted by the server

static int rng(void*, unsigned char* out, size_t len) {  // hardware RNG, true random once Wi-Fi is on
    esp_fill_random(out, len);
    return 0;
}

static std::string toHex(const uint8_t* in, size_t len) {
    static const char* digits = "0123456789abcdef";
    std::string out;
    for (size_t i = 0; i < len; i++) {
        out += digits[in[i] >> 4];
        out += digits[in[i] & 15];
    }
    return out;
}

// One single-shot conversion. NAN means the converter did not answer.
static float readMa(uint8_t addr, int channel) {
    uint16_t config = 0x8000 | ((4 + channel) << 12) | (1 << 9) | (1 << 8) | (4 << 5) | 3;
    Wire.beginTransmission(addr);
    Wire.write(1);
    Wire.write(config >> 8);
    Wire.write(config & 0xFF);
    if (Wire.endTransmission() != 0) return NAN;
    delay(10);  // 128 samples per second
    Wire.beginTransmission(addr);
    Wire.write(0);
    if (Wire.endTransmission() != 0 || Wire.requestFrom(addr, (uint8_t)2) != 2) return NAN;
    int16_t raw = Wire.read() << 8;
    raw |= Wire.read();
    return countsToMa(raw);
}

static void die(const char* why) {  // never send unsigned or unsaved records
    for (;;) {
        Serial.println(why);
        digitalWrite(PIN_LED_ALARM, !digitalRead(PIN_LED_ALARM));
        delay(1000);
    }
}

static void loadOrCreateKey() {
    mbedtls_pk_init(&key);
    uint8_t der[200];
    size_t len = prefs.getBytes("key", der, sizeof der);
    if (len) {
        if (mbedtls_pk_parse_key(&key, der, len, nullptr, 0, rng, nullptr)) die("stored key is unreadable");
    } else {
        if (mbedtls_pk_setup(&key, mbedtls_pk_info_from_type(MBEDTLS_PK_ECKEY)) ||
            mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, mbedtls_pk_ec(key), rng, nullptr))
            die("key generation failed");
        int n = mbedtls_pk_write_key_der(&key, der, sizeof der);  // written at the END of the buffer
        if (n <= 0 || prefs.putBytes("key", der + sizeof der - n, n) != (size_t)n) die("could not save key");
    }
    unsigned char pem[300];
    if (mbedtls_pk_write_pubkey_pem(&key, pem, sizeof pem)) die("could not export public key");
    Serial.printf("Register this public key with the server for %s:\n%s\n", BOILER_ID, pem);
}

// Names are zero-padded sequence numbers, so the smallest name is the oldest.
static int segments(String& oldest, String& newest) {
    File dir = LittleFS.open("/q");
    int count = 0;
    for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
        String path = String("/q/") + f.name();
        if (!count || path < oldest) oldest = path;
        if (!count || path > newest) newest = path;
        count++;
    }
    return count;
}

static void store(const std::string& line) {
    static String current;
    static int inCurrent = PER_SEGMENT;
    static bool booted = false;
    if (!booted) {  // carry on in the last file, so reboots alone cannot push old records out
        booted = true;
        String oldest, newest;
        if (segments(oldest, newest)) {
            File f = LittleFS.open(newest, "r");
            String content = f ? f.readString() : String();
            if (canAppend(content.c_str(), PER_SEGMENT)) {
                current = newest;
                inCurrent = 0;
                for (char c : content) inCurrent += c == '\n';
            }
        }
    }
    if (inCurrent >= PER_SEGMENT) {
        String oldest, newest;
        int count = segments(oldest, newest);
        if (count >= MAX_SEGMENTS || (count && LittleFS.totalBytes() - LittleFS.usedBytes() < 32768)) {
            LittleFS.remove(oldest);  // the server will show this as a gap
            if (oldest == sendFile) sendOffset = 0;
        }
        char name[24];
        snprintf(name, sizeof name, "/q/%010lu", seqNo);
        current = name;
        inCurrent = 0;
    }
    File f = LittleFS.open(current, "a");
    if (!f || f.println(line.c_str()) == 0) Serial.println("could not store record");
    inCurrent++;
}

static void record(const float ma[CHANNELS], bool tamper) {
    time_t now = time(nullptr);
    seqNo++;
    std::string body = buildRecord(BOILER_ID, seqNo, prevHash, now > 1700000000 ? now : 0, tamper, ma, RATED_BAR, FITTED);
    uint8_t hash[32], sig[MBEDTLS_PK_SIGNATURE_MAX_SIZE];
    size_t sigLen = 0;
    mbedtls_sha256((const uint8_t*)body.data(), body.size(), hash, 0);
    if (mbedtls_pk_sign(&key, MBEDTLS_MD_SHA256, hash, sizeof hash, sig, sizeof sig, &sigLen, rng, nullptr))
        die("signing failed");
    prevHash = toHex(hash, sizeof hash);
    // Saved before storing: losing power here leaves a visible gap, never two records with one number.
    prefs.putULong("seq", seqNo);
    prefs.putString("prev", prevHash.c_str());
    store(toHex(sig, sigLen) + " " + body);
    Serial.println(body.c_str());
}

static int post(const String& signature, const String& body) {
    static WiFiClient plain;
    static WiFiClientSecure secure;
    bool tls = String(SERVER_URL).startsWith("https://");
    if (tls) secure.setCACert(SERVER_CA);
    HTTPClient http;
    http.setConnectTimeout(3000);
    http.setTimeout(3000);
    if (!http.begin(tls ? (WiFiClient&)secure : plain, SERVER_URL)) return -1;
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Signature", signature);
    int code = http.POST(body);
    http.end();
    return code;
}

// Sends a few queued records, oldest first. A record leaves the queue only when the server has answered for it.
static void upload() {
    if (WiFi.status() != WL_CONNECTED) return;
    String oldest, newest;
    if (!segments(oldest, newest)) return;
    if (oldest != sendFile) {
        sendFile = oldest;
        sendOffset = 0;
    }
    File f = LittleFS.open(sendFile, "r");
    if (!f || !f.seek(sendOffset)) return;
    for (int i = 0; i < 5 && f.available(); i++) {
        String line = f.readStringUntil('\n');
        line.trim();
        int space = line.indexOf(' ');
        if (space > 0) {
            int code = post(line.substring(0, space), line.substring(space + 1));
            // 409/422: the server will never accept this one. Anything else: keep it and retry.
            if (code != 200 && code != 409 && code != 422) {
                Serial.printf("upload failed (%d)\n", code);
                return;
            }
        }
        sendOffset = f.position();
    }
    bool done = !f.available();
    f.close();
    if (done && sendFile != newest) LittleFS.remove(sendFile);
}

void setup() {
    Serial.begin(115200);
    delay(1000);
    pinMode(PIN_TAMPER, INPUT_PULLUP);
    pinMode(PIN_LED_OK, OUTPUT);
    pinMode(PIN_LED_ALARM, OUTPUT);
    Wire.begin(PIN_SDA, PIN_SCL);
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);  // reconnects by itself
    configTime(0, 0, "pool.ntp.org", "time.google.com");

    if (!prefs.begin("tapas") || !LittleFS.begin(true)) die("flash storage failed");
    LittleFS.mkdir("/q");
    loadOrCreateKey();
    seqNo = prefs.getULong("seq", 0);
    String saved = prefs.getString("prev", "");
    if (saved.length() == 64) prevHash = saved.c_str();
}

void loop() {
    static unsigned long lastRecord = 0;
    static unsigned seen = 0;
    unsigned long start = millis();

    float ma[CHANNELS];
    for (int i = 0; i < CHANNELS; i++) ma[i] = readMa(ADC_ADDR[i / 4], i % 4);
    bool tamper = isTampered(digitalRead(PIN_TAMPER));

    unsigned faults = faultBits(ma, tamper, RATED_BAR, FITTED);
    digitalWrite(PIN_LED_OK, faults ? LOW : HIGH);
    digitalWrite(PIN_LED_ALARM, faults ? HIGH : LOW);
    bool due = !lastRecord || start - lastRecord >= RECORD_MS;
    if (shouldRecord(faults, due, seen)) {
        record(ma, tamper);
        if (due) lastRecord = start;
    }
    upload();

    unsigned long spent = millis() - start;
    if (spent < SAMPLE_MS) delay(SAMPLE_MS - spent);
}

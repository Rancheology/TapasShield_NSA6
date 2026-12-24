// Stand-ins for what QEMU does not emulate: the two ADS1115, Wi-Fi/HTTP, GPIO inputs and NTP.
// The host drives them over the serial port; every line starting with '@' is for the harness.
#pragma once
#include <Arduino.h>
#include <sys/time.h>

struct Sim {
    float ma[8] = {11.68f, 12.777f, 11.168f, 15.2f, 10.72f, 14.4f, 6.688f, 4.0f};  // healthy boiler
    bool chip[2] = {true, true}, net = true, tamper = false;
    int code = 0;
    String line;
    void pump() {
        while (Serial.available()) {
            char c = Serial.read();
            if (c != '\n') { line += c; continue; }
            int a = 0; float v = 0; long t = 0;
            if (sscanf(line.c_str(), "@MA %d %f", &a, &v) == 2) ma[a] = v;
            else if (sscanf(line.c_str(), "@CHIP %d %f", &a, &v) == 2) chip[a] = v;
            else if (sscanf(line.c_str(), "@NET %d", &a) == 1) net = a;
            else if (sscanf(line.c_str(), "@TAMPER %d", &a) == 1) tamper = a;
            else if (sscanf(line.c_str(), "@CODE %d", &a) == 1) code = a;
            else if (sscanf(line.c_str(), "@TIME %ld", &t) == 1) { timeval tv{t, 0}; settimeofday(&tv, nullptr); }
            line = "";
        }
    }
} inline sim;

// ADS1115: config write picks the input, register 0 returns the counts for that loop current.
struct SimWire {
    uint8_t addr = 0, buf[3]; int n = 0, mux[2] = {0, 0}, rx[2], rxn = 0, rxi = 0;
    void begin(int, int) {}
    void beginTransmission(uint8_t a) { sim.pump(); addr = a; n = 0; }
    void write(uint8_t b) { if (n < 3) buf[n++] = b; }
    uint8_t endTransmission() {
        int c = addr - 0x48;
        if (c < 0 || c > 1 || !sim.chip[c]) return 2;  // address not acknowledged
        if (n == 3 && buf[0] == 1) mux[c] = (buf[1] >> 4) & 3;
        return 0;
    }
    uint8_t requestFrom(uint8_t a, uint8_t len) {
        int c = a - 0x48;
        if (!sim.chip[c]) return 0;
        int raw = lroundf(sim.ma[c * 4 + mux[c]] / 1000.0f * 150.0f / 4.096f * 32768.0f);
        raw = raw > 32767 ? 32767 : raw;
        rx[0] = (raw >> 8) & 0xFF; rx[1] = raw & 0xFF; rxi = 0;
        return len;
    }
    int read() { return rx[rxi++]; }
} inline Wire;

#define WL_CONNECTED 3
#define WIFI_STA 1
struct SimWiFi {
    void mode(int) {}
    void begin(const char*, const char*) {}
    int status() { sim.pump(); return sim.net ? WL_CONNECTED : 6; }
} inline WiFi;
struct WiFiClient {};
struct WiFiClientSecure : WiFiClient { void setCACert(const char*) {} };

// The request leaves over serial; the harness posts it to the real server and returns the status code.
struct HTTPClient {
    String sig;
    void setConnectTimeout(int) {}
    void setTimeout(int) {}
    bool begin(WiFiClient&, const char*) { return true; }
    void addHeader(const char* k, const String& v) { if (String(k) == "X-Signature") sig = v; }
    int POST(const String& body) {
        sim.code = 0;
        Serial.printf("@POST %s %s\n", sig.c_str(), body.c_str());
        for (unsigned long t = millis(); millis() - t < 3000;) {
            sim.pump();
            if (sim.code) return sim.code;
            delay(5);
        }
        return -11;  // read timeout
    }
    void end() {}
};

inline void configTime(long, long, const char*, const char*, int = 0) {}
inline int simDigitalRead(int pin) {
    if (pin == 5) return sim.tamper ? HIGH : LOW;  // shut lid holds the pin low; open or cut reads high
    return digitalRead(pin);
}
#define digitalRead simDigitalRead
// Report the two lamps (6 green, 7 red) so the harness can see what the unit itself decided.
inline void simDigitalWrite(int pin, int level) {
    static int last[2] = {-1, -1};
    if ((pin == 6 || pin == 7) && last[pin - 6] != level) Serial.printf("@LED %d %d\n", pin, last[pin - 6] = level);
    digitalWrite(pin, level);
}
#define digitalWrite simDigitalWrite

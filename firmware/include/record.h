// The part of the firmware with no hardware in it, so it can be tested on a PC.
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string>

constexpr int CHANNELS = 7;
// Order = ADS1115 0x48 AIN0..3, then 0x49 AIN0..2. Must match backend/device.py.
constexpr const char* NAMES[CHANNELS] = {"PT_101", "TT_101", "TT_102", "FT_101", "AT_101", "LT_101", "AT_102"};
constexpr float SHUNT_OHM = 150.0f;
constexpr unsigned ALL_FITTED = 0x7F;  // bit i = NAMES[i] has a transmitter

// ADS1115 at +/-4.096 V full scale -> loop current in mA.
inline float countsToMa(int16_t raw) {
    return raw <= 0 ? 0.0f : raw * (4.096f / 32768.0f) / SHUNT_OHM * 1000.0f;
}

inline bool loopOk(float ma) { return !isnan(ma) && ma >= 3.6f && ma <= 21.0f; }
inline float maToValue(float ma, float lo, float hi) { return lo + (ma - 4.0f) / 16.0f * (hi - lo); }

// The lid switch holds the pin at 0V while shut, so an open lid, a cut wire or a loose plug all read high.
inline bool isTampered(int pinLevel) { return pinLevel != 0; }

// Bit per problem. Drives the red LED and forces an immediate record when it changes.
inline unsigned faultBits(const float ma[CHANNELS], bool tamper, float ratedBar, unsigned fitted = ALL_FITTED) {
    unsigned bits = 0;
    for (int i = 0; i < CHANNELS; i++)
        if ((fitted >> i & 1) && !loopOk(ma[i])) bits |= 1u << i;
    if (loopOk(ma[0]) && maToValue(ma[0], 0, 25) > ratedBar) bits |= 1u << 7;  // over rated pressure
    if ((fitted >> 5 & 1) && loopOk(ma[5]) && maToValue(ma[5], 0, 100) < 25.0f) bits |= 1u << 8;   // low water
    if (tamper) bits |= 1u << 9;
    return bits;
}

// Record at once when a fault appears, but only once per interval: a value chattering at a limit
// must not fill the buffer. `seen` holds the faults already recorded since the last timed record.
inline bool shouldRecord(unsigned faults, bool due, unsigned& seen) {
    if (due) seen = faults;
    else if (faults & ~seen) seen |= faults;
    else return false;
    return true;
}

// May the newest queue file take another record? Not if full, or cut off mid-line by a power loss.
inline bool canAppend(const std::string& content, int perSegment) {
    int lines = 0;
    for (char c : content) lines += c == '\n';
    return !content.empty() && content.back() == '\n' && lines < perSegment;
}

// The exact text that gets hashed, signed and sent. NAN (no ADC reply) becomes null.
inline std::string buildRecord(const char* boilerId, unsigned long seq, const std::string& prevHash,
                               unsigned long ts, bool tamper, const float ma[CHANNELS], float ratedBar,
                               unsigned fitted = ALL_FITTED) {
    char buf[96];
    std::string out = "{\"boiler_id\":\"";
    out += boilerId;
    snprintf(buf, sizeof buf, "\",\"seq\":%lu,\"prev_hash\":\"", seq);
    out += buf;
    out += prevHash;
    snprintf(buf, sizeof buf, "\",\"ts\":%lu,\"rated_bar\":%.2f,\"fitted\":%u,\"tamper_switch\":%s,\"ma\":{", ts, ratedBar, fitted,
             tamper ? "true" : "false");
    out += buf;
    for (int i = 0; i < CHANNELS; i++) {
        if (isnan(ma[i])) snprintf(buf, sizeof buf, "%s\"%s\":null", i ? "," : "", NAMES[i]);
        else snprintf(buf, sizeof buf, "%s\"%s\":%.4f", i ? "," : "", NAMES[i], ma[i]);
        out += buf;
    }
    out += "}}";
    return out;
}

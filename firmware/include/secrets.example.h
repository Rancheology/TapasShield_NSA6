// Copy to secrets.h (ignored by git) and fill in. Use a simple id: letters, digits, dashes.
#pragma once
#define WIFI_SSID  ""
#define WIFI_PASS  ""
#define BOILER_ID  "BOILER-001"
// The boiler's rated pressure, bar gauge. Register the same number on the server.
#define RATED_BAR  15.0f
// Which transmitters are wired, one bit each: 1 PT101, 2 TT101, 4 TT102, 8 FT101, 16 AT101, 32 LT101, 64 AT102.
// 127 = all seven; 63 = no O2 analyser. PT101 is required. Register the same number on the server.
#define FITTED     127
// https://... needs the server's CA certificate below. Plain http:// is for bench tests on your own network.
#define SERVER_URL "http://192.168.1.10:8000/api/device/ingest"
#define SERVER_CA  ""

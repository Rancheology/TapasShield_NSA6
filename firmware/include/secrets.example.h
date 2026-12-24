// Copy to secrets.h (ignored by git) and fill in. Use a simple id: letters, digits, dashes.
#pragma once
#define WIFI_SSID  ""
#define WIFI_PASS  ""
#define BOILER_ID  "IBR-TN-VEL-2026-0891"
// https://... needs the server's CA certificate below. Plain http:// is for bench tests on your own network.
#define SERVER_URL "http://192.168.1.10:8000/api/device/ingest"
#define SERVER_CA  ""

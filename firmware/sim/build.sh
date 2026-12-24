#!/bin/sh
# Compiles src/main.cpp for ESP32-S3 with the hardware includes swapped for sim.h.
# Needs arduino-cli with the esp32:esp32@3.3.x core.
set -e
cd "$(dirname "$0")"
rm -rf build/fw && mkdir -p build/fw
: > build/fw/fw.ino
cp sim.h ../include/record.h ../include/secrets.example.h build/fw/
# the simulated unit has its own id
sed -i 's/BOILER-001/SIM-BOILER-01/' build/fw/secrets.example.h
sed -e 's|#include <WiFi.h>|#include "sim.h"|' -e '/#include <HTTPClient.h>/d' \
    -e '/#include <WiFiClientSecure.h>/d' -e '/#include <Wire.h>/d' ../src/main.cpp > build/fw/main.cpp
arduino-cli compile -b esp32:esp32:esp32s3:FlashMode=dio --build-path build/out build/fw

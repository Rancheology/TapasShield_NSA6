#!/bin/sh
# Compiles src/main.cpp for ESP32-S3 with the hardware includes swapped for sim.h.
# Needs arduino-cli with the esp32:esp32@3.3.x core.
set -e
cd "$(dirname "$0")"
rm -rf build/fw && mkdir -p build/fw
: > build/fw/fw.ino
cp sim.h ../include/record.h ../include/secrets.example.h build/fw/
# RATED_BAR=17.5 OUT=build/out-wrong ./build.sh builds a unit with a different rating; FITTED and BOILER_ID work the same way
sed -e "s/^#define RATED_BAR .*/#define RATED_BAR  ${RATED_BAR:-15.0}f/" \
    -e "s/^#define FITTED .*/#define FITTED     ${FITTED:-127}/" \
    -e "s/^#define BOILER_ID .*/#define BOILER_ID  \"${BOILER_ID:-BOILER-001}\"/" ../include/secrets.example.h > build/fw/secrets.h
sed -e 's|#include <WiFi.h>|#include "sim.h"|' -e '/#include <HTTPClient.h>/d' \
    -e '/#include <WiFiClientSecure.h>/d' -e '/#include <Wire.h>/d' ../src/main.cpp > build/fw/main.cpp
arduino-cli compile -b esp32:esp32:esp32s3:FlashMode=dio --build-path "${OUT:-build/out}" build/fw

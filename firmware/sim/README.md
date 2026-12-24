# Firmware on a simulated ESP32-S3

Runs `src/main.cpp` in Espressif's QEMU against a local copy of the server.

```bash
./build.sh                       # arduino-cli, esp32 core 3.3.x
pip install -r ../../requirements.txt
QEMU=/path/to/qemu-system-xtensa python run_sim.py    # about 5 minutes, uses port 8321
```

QEMU: the `qemu-xtensa-softmmu` download from https://github.com/espressif/qemu/releases.

**Real:** the firmware's logic, signing, key and sequence storage in flash, the LittleFS queue, and the server.
**Stand-ins (`sim.h`):** the two ADS1115, Wi-Fi and HTTP (posts are relayed over the serial port),
the tamper switch and NTP.

So it does not test I2C wiring, real Wi-Fi or TLS, analog accuracy, the board, or the 7 hour queue limit.

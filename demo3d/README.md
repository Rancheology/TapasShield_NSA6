# TapasShield 3D simulation

Open `TapasShield_simulation.html` in Edge or Chrome. It is one file and needs no internet or install.

| Key | What it does |
|-----|--------------|
| 1 | Normal running |
| 2 | Sensor cable cut (PT-101) |
| 3 | Overpressure, 15.6 bar against a 15 bar limit |
| 4 | Low water |
| 5 | Network outage, then catch-up |
| 6 | A stored record is edited and caught |
| W | Wiring close-up, and back |
| 0 | Whole plant |
| F | Full screen |
| L | Lighter graphics, and back |
| Space | Pause |
| A | Play all six in order |

A slow laptop drops to lighter graphics by itself; labels and readings stay the same.
Drag to turn the view, scroll to zoom. The camera moves in on what each scenario is about, then pulls back.

## What is real and what is not

Real: the firmware (run on Espressif's emulator of the ESP32-S3), the server, the signed records and the
server's answers. `record.py` captures them into `src/run.json`, and the page replays that recording with
long waits shortened. In the outage, the "no data arriving" state is the server's own, after 60 s of silence.
In scenario 6 the original value is kept only for the demo: the product shows that a record changed, not what
it said before. In scenario 6 the browser checks the recorded signature again, live.

Not real: the boiler, the seven sensors, the Wi-Fi, the router and the screens. No unit has been built. The
case is a concept and is drawn enlarged, with the lid off.

## Rebuild

```bash
../firmware/sim/build.sh                              # arduino-cli, esp32 core 3.3.x
QEMU=/path/to/qemu-system-xtensa python record.py     # only if the firmware or server changed
npm install && npm run build
```

The 3D models are in `assets/`: the device from the KiCad board, and the boiler, 24 V supply and router.

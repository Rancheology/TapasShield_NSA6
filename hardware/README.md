# TapasShield edge board, rev B

A two-layer, 150 × 124 mm board that reads seven 4-20 mA loops and sends signed readings over Wi-Fi.

**Monitoring only. It is not a safety cut-off and holds no certification. It has not been built or bench tested.**

| File | What it is |
|------|------------|
| `design.py` | The source: parts, connections and placement. It writes everything below. |
| `tapasshield_edge.kicad_sch` / `.kicad_pcb` | Schematic and layout (KiCad 10) |
| `BOM.csv` | Parts list |
| `erc_report.json`, `drc_report.json` | Rules check results |

Regenerate and check with KiCad's own Python:

```bash
"<KiCad>/bin/python.exe" hardware/design.py
```

It fails if the electrical rules check, design rules check or schematic-to-board comparison reports anything. It overwrites the KiCad files, so change `design.py`, not the board, or stop using the script.

## Wiring

| Terminal | Signal |
|----------|--------|
| J1 | 24 V DC input: pin 1 +, pin 2 − |
| J2 to J8 | PT101, TT101, TT102, FT101, AT101, LT101, AT102. Each: +24V, IN, 0V |
| J9 | USB-B, for flashing and the serial console. It does not power the board |
| J10 | Lid tamper switch, wired to be **closed while the lid is shut**. Open means tampered, so a cut or unplugged wire raises the alarm. With no switch, link the two terminals |

## Breadboard bench kit (ESP32-S3-DevKitC and ADS1115 modules)

A shunt that comes loose on a breadboard puts close to 24 V on the ADC pin. On each input, put 10 kΩ between the top of the 150 Ω shunt and the ADS1115 pin. That holds the fault current to about 2 mA, inside the 10 mA the [ADS1115 datasheet](https://www.ti.com/lit/ds/symlink/ads1115.pdf) allows. It makes readings about 0.2% low (the input is typically 6 MΩ). Do not add a low-voltage zener: its leakage shifts the reading.

Link GPIO5 to GND if there is no lid switch. Use the DevKitC port marked **USB** (not UART) for the serial console, because the firmware is built with USB CDC on boot.

## The loop inputs are not isolated

All seven inputs share the board's 0V, each through a 150 Ω resistor to 0V.

- **A transmitter used only by this board:** wire a 2-wire transmitter between +24V and IN. A powered 4-20 mA output goes to IN and 0V.
- **A loop that already feeds a controller or indicator:** do not wire it in directly. Put a DIN-rail loop isolator/splitter in front and connect its second output here.

The reason: an existing loop's return is set by the equipment already on it. Adding a grounded resistor in series can shift or short that loop and upset the boiler's own control. A certified off-the-shelf isolator solves this. Isolation built onto this board would need an isolated supply and converter per channel, none of it tested.

## What changed from rev 6.0

Rev 6.0 passed a design rules check only because it had no schematic to compare against. Checked against the pinouts, it could not have worked:

- The regulator's feedback pin was tied to 24 V (7 V maximum), its enable pin was grounded and its bootstrap capacitor was missing.
- The ESP32-S3 buttons, LEDs and I2C were on the wrong pads, EN was floating, and the ADC ground pin was unconnected.
- There was no input for water level or flue gas O2, and no way to flash the module.

Rev B uses a ready-made 9-72 V regulator module, adds a second ADC for LT-101 and AT-102, protects each input against a 24 V miswire, and adds USB.

## Before anyone powers it from 24 V

Needs an engineer's review:

- Protection values: the input PTC, 6.2 V zener and 33 V surge parts were chosen from ratings, not tested.
- Part availability and exact ordering codes in `BOM.csv`.
- Layout: the tracks were placed by a script. Check current paths, ground returns, creepage and the antenna area.
- Fabrication: the module footprint has 0.2 mm vias under it. Confirm the board maker drills that.
- There is no enclosure design, EMC test or safety assessment.

Bench test, in order:

1. Current-limited supply at 24 V: check 3.3 V before fitting the ESP32 module or connecting loops.
2. Reverse the supply: nothing should draw current.
3. Feed 4, 12 and 20 mA into each input and compare the readings.
4. Short +24V to IN on each input: the PTC should trip and nothing else should fail.
5. Check I2C finds 0x48, 0x49 and 0x60, then run the firmware.

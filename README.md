> **Note:** Most of my LLM/RAG and CV production code lives in private/internship repositories; happy to walk through architectures or share demo videos on request.

# TapasShield (NSA 6.0)

A boiler monitoring unit and shared online register. An ESP32-S3 reads 4-20 mA sensor loops, signs each record, and sends it to a server that the plant owner and an inspector can both check.

National Startup Awards 6.0, Student Innovator (18+).

> **It is a monitoring device, not a safety cut-off.** It does not control the boiler and does not replace relief valves, interlocks or statutory inspection. It holds no safety-integrity (SIL) or regulatory certification.

## What works today

| Part | State |
|------|-------|
| Firmware (`firmware/`) | Reads two ADS1115 ADCs, signs with ECDSA P-256, keeps a sequence number and hash chain across reboots, buffers about 7 hours through outages, sends over Wi-Fi. **Compiles with `espressif32@8.0.0` (Arduino core 3.3.12). Not yet run on real hardware.** |
| Server (`backend/device.py`) | Accepts records only from registered devices, verifies signatures, stores them in SQLite, flags gaps, reports alarms. Tested with a stand-in sender. |
| Website (`frontend/`) | **Owner View** and **Inspector View**, fed by a registered device or by the labelled simulator. A missing or open sensor shows as unavailable, never normal. The hardware design has its own page, `/hardware.html`. |
| Circuit board (`hardware/`) | Schematic and layout for seven inputs pass the KiCad rules checks. **Not yet built or bench tested.** Loop inputs are not isolated. See `hardware/README.md`. |

Not built yet: hardware key storage in the ATECC608B (the key is in ESP32 flash), a tested enclosure, any field trial.

## Run it

Needs Python 3.10+ and Node.js 18+.

```bash
git clone https://github.com/Rancheology/TapasShield_NSA6.git
cd TapasShield_NSA6
pip install -r requirements.txt
cd frontend && npm install && npm run build && cd ..
uvicorn backend.main:app --port 8000
```

Open http://localhost:8000. The bar at the top switches between the simulator and registered devices, and holds the simulator buttons. Direct links: `/#owner`, `/#inspector`, `/#live` (real device) and `/hardware.html`.

### Try it without hardware

With the server running, in a second terminal:

```bash
python tools/test_sender.py                 # normal readings every 2 s
python tools/test_sender.py --fault open    # also: overpressure, low-water, tamper
```

These records are marked `test_sender` so they cannot pass as a real device.

## Connect a device

1. Copy `firmware/include/secrets.example.h` to `firmware/include/secrets.h` and fill in Wi-Fi, boiler id and server URL.
2. `cd firmware`, then `pio run -t upload` and `pio device monitor` (on a DevKitC use the port marked **USB**, not UART). On first boot the unit makes its key and prints the public key.
3. Save the public key to a file and register it on the server's computer: `python -m backend.device register BOILER-ID key.pem RATED_BAR FITTED`, where `RATED_BAR` is the boiler's rated pressure in bar gauge, the same number as in `secrets.h`. A device whose number differs raises `RATING_MISMATCH`. `FITTED` is the list of wired transmitters, the same number as in `secrets.h` (127, the default, is all seven; 63 is no O2 analyser; PT-101 is required). Unfitted inputs are shown as "not fitted" and not checked; a device whose list differs raises `FITTED_INPUTS_MISMATCH`. The list cannot be changed later, so fitting another transmitter means registering a new boiler id. To correct a wrong rating run `python -m backend.device rerate BOILER-ID RATED_BAR`: it applies to records received from then on, older ones keep the old judgment, and the Inspector View shows the old value, the new value and the time. A database from before ratings existed gives every boiler 15 bar, so check each one.
4. Start the server so the device can reach it: `uvicorn backend.main:app --host 0.0.0.0 --port 8000`

`--host 0.0.0.0` exposes the portal to your whole network, and reading data needs no login. Use it on a network you trust. Plain `http://` is for bench tests; use `https://` with the server's CA certificate otherwise.

If the unit's flash is erased it makes a new key and restarts its sequence, so register it under a new boiler id.

### Inputs

| ADS1115 | AIN0 | AIN1 | AIN2 | AIN3 |
|---------|------|------|------|------|
| 0x48 | PT-101 pressure, 0-25 bar | TT-101 steam temp, 0-350 °C | TT-102 flue temp, 0-500 °C | FT-101 flow, 0-5000 kg/h |
| 0x49 | AT-101 TDS, 0-5000 ppm | LT-101 water level, 0-100 % | AT-102 flue O2, 0-25 % | spare |

I2C: SDA GPIO8, SCL GPIO9. Tamper switch GPIO5 to GND, closed while the lid is shut (link it if there is no switch), green LED GPIO6, red LED GPIO7. Each loop has a 150 ohm shunt. The inputs are not isolated: read [hardware/README.md](hardware/README.md) before wiring.

## Service visits

Planned work looks like tampering: the lid opens, a transmitter is unplugged, the drum is drained. So the person responsible logs a **service visit** in the Owner View before the work: name, reason, start and length (24 hours at most; it ends by itself). Every alarm is still recorded. Inside the visit these are listed as "during service" and do not count against the boiler:

- lid open, and a lost or out-of-range flue temperature, flow, TDS or oxygen signal;
- only while the boiler is proven cold: low water, a lost or out-of-range pressure, water level or steam temperature signal, and the box being switched off (cold both when it went quiet and when it came back);
- over pressure, only for a visit logged as a hydraulic test, and only while cold.

"Proven cold" means the steam temperature reads below 90 °C, the flue temperature too (where that sensor is fitted), and the pressure (if it reads) is 1 bar or less, except in a hydraulic test. These limits are our own judgment, not legal ones. More than 24 hours of visits in any 7 days shows as needing inspection. Everything else counts as usual, including missing or edited records. A visit logged late covers nothing before it was logged. The Inspector View lists every visit and what happened in it, and the best result it can then show is "Service events to review". A service visit is not for a structural alteration or an accident: those go to the boiler authority.

## Inspector reviews

In the Inspector View the inspector can press **Review** on anything still open and record **False alarm**, **Accepted service work** or **Needs follow-up**, with a reason and their name. A review is added beside the record: the alarm, the signed records and the hashes stay as they were. It covers only what had happened up to the last record shown, so the next occurrence is open again. "Needs follow-up" keeps it open. When nothing is open the result reads "Reviewed, nothing open", not "No exceptions recorded". Edited or missing records and changed logs cannot be reviewed away.

The simulator needs no code. For a real boiler, start the server with `TAPASSHIELD_INSPECTOR_CODE` set to a phrase of 8 characters or more that only the inspector knows; without it, reviews are off.

## What the record can and cannot show

Shown in the Owner and Inspector views: an edited record, a missing sequence number, newest records deleted from the database, and a stretch of device time with no readings (unit off, or its queue overflowed).

**Not protected against:**

- **Whoever runs the server** can rewrite the database, including the device's public key and the saved chain position. To detect this, the inspector must write down the record number, hash and device key fingerprint shown in the Inspector View, and compare them later (and the rated pressure shown beside them, which decides what counts as overpressure). Nothing publishes them automatically.
- **Whoever holds the board** can read the signing key from flash, or feed it false signals. The steam-temperature cross-check catches some faked pressure readings, not all.
- **Anyone who can reach the server** can log a service visit under any name: there are no logins. A false visit can only reclassify the alarms listed above, and it stays listed.
- **Whoever runs the server can add a past service visit.** Entries are hashed, not signed, so a back-dated one with recomputed hashes passes the log check and excuses real past alarms of the kinds above. Writing down the visit count and hash hardly helps, because an entry added at the end changes none of the earlier ones. Confirm each visit with the person named.
- **The inspector code is not a user account.** It keeps other people on the network from reviewing. It does not stop whoever runs the server, who can read or change the code or write review entries straight into the database, and over plain `http://` it can be read in transit. Write down the review count and hash, and check them against your own decisions.
- **A faked temperature reading** can make a hot boiler look cold to the service visit rules.
- **Outages** longer than the queue (about 7 hours, less with frequent alarms) drop the oldest records. This shows as a gap; what was in it is lost.
- **Readings before the unit first gets network time** are marked "time unknown".
- **The simulator** and its buttons have no login. Its records are kept in memory, apart from real devices, and say nothing about a real boiler.
- Anyone on the network can read device data; there is no login.

## Checks

```bash
pytest tests/
cd frontend && npm run build
cd firmware && pio run
```


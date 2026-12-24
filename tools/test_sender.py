"""
Stands in for the ESP32 when there is no hardware: same record format, real signatures,
real HTTP. Every record is marked "source": "test_sender" so it can't pass as a device.

    python tools/test_sender.py                 # normal readings every 2 s
    python tools/test_sender.py --fault open    # also: overpressure, low-water, tamper
"""
import argparse
import hashlib
import json
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from backend.device import CHANNELS, GENESIS, DeviceStore

NORMAL = {"PT_101": 12.0, "TT_101": 192.0, "TT_102": 224.0, "FT_101": 3500.0,
          "AT_101": 2100.0, "LT_101": 65.0, "AT_102": 4.2}


def build(boiler_id, seq, prev_hash, key, fault=None, rated=15.0):
    ma = {}
    for name, value in NORMAL.items():
        _, lo, hi, _ = CHANNELS[name]
        ma[name] = round(4.0 + (value * random.uniform(0.995, 1.005) - lo) / (hi - lo) * 16.0, 4)
    if fault == "open":
        ma["PT_101"] = 0.0
    if fault == "overpressure":
        ma["PT_101"], ma["TT_101"] = 4.0 + 15.6 / 25.0 * 16.0, 4.0 + 203.6 / 350.0 * 16.0
    if fault == "low-water":
        ma["LT_101"] = 4.0 + 0.18 * 16.0
    raw = json.dumps({"boiler_id": boiler_id, "seq": seq, "prev_hash": prev_hash, "ts": int(time.time()),
                      "source": "test_sender", "rated_bar": rated, "tamper_switch": fault == "tamper", "ma": ma},
                     separators=(",", ":"))
    return raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--id", default="TEST-SENDER-01")
    ap.add_argument("--fault", choices=["open", "overpressure", "low-water", "tamper"])
    ap.add_argument("--rated", type=float, default=15.0, help="rated pressure of this boiler, bar gauge")
    args = ap.parse_args()

    store = DeviceStore()  # run this on the server's computer
    folder = Path(__file__).resolve().parent.parent / "data"
    folder.mkdir(exist_ok=True)
    key_file = folder / f"{args.id}.key.pem"
    if key_file.exists():
        key = serialization.load_pem_private_key(key_file.read_bytes(), None)
    else:
        key = ec.generate_private_key(ec.SECP256R1())
        key_file.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                               serialization.NoEncryption()))
    store.register(args.id, key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode(), args.rated)

    while True:
        records = store.records(args.id, 1)
        seq, prev = (records[0]["seq"] + 1, records[0]["hash"]) if records else (1, GENESIS)
        raw, sig = build(args.id, seq, prev, key, args.fault, args.rated)
        try:
            r = httpx.post(f"{args.url}/api/device/ingest", content=raw, headers={"X-Signature": sig})
            print(seq, r.status_code, r.json())
        except httpx.HTTPError as e:
            print("server not reachable:", e)
        time.sleep(2)


if __name__ == "__main__":
    main()

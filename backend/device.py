"""
Readings from real TapasShield devices.

The device signs the exact bytes it sends, so the server stores those bytes and
never re-serialises them. The server, not the device, turns loop currents into
values and alarms.

Register a device once, with the public key it prints on its serial port:
    python -m backend.device register BOILER-ID device_public.pem
"""

import hashlib
import json
import math
import os
import sqlite3
import sys
import threading
import time
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, HTTPException, Request
from iapws import IAPWS97

DB_PATH = os.environ.get(
    "TAPASSHIELD_DB", str(Path(__file__).resolve().parent.parent / "data" / "tapasshield.db")
)
GENESIS = "0" * 64
ATM_BAR = 1.01325
MAWP_BAR = 15.0  # shortcut: one rating for every boiler, store per device when a second rating exists
LOW_WATER_PCT = 25.0
OFFLINE_AFTER_S = 60

# key -> (label, value at 4 mA, value at 20 mA, unit); must match firmware/include/record.h
CHANNELS = {
    "PT_101": ("Steam pressure (gauge)", 0.0, 25.0, "bar"),
    "TT_101": ("Steam temperature", 0.0, 350.0, "°C"),
    "TT_102": ("Flue gas temperature", 0.0, 500.0, "°C"),
    "FT_101": ("Steam flow", 0.0, 5000.0, "kg/h"),
    "AT_101": ("Water TDS", 0.0, 5000.0, "ppm"),
    "LT_101": ("Drum water level", 0.0, 100.0, "%"),
    "AT_102": ("Flue gas oxygen", 0.0, 25.0, "%"),
}


class Rejected(Exception):
    def __init__(self, status: int, reason: str):
        super().__init__(reason)
        self.status = status
        self.reason = reason


def channel_reading(key: str, ma) -> dict:
    """A missing or faulty loop has no value. It is never replaced by a normal one."""
    label, lo, hi, unit = CHANNELS[key]
    value = None
    if ma is None:
        state = "no_data"
    elif ma < 3.6:
        state = "open_loop"
    elif ma > 21.0:
        state = "over_range"
    else:
        state = "ok"
        value = round(lo + (ma - 4.0) / 16.0 * (hi - lo), 2)
    return {"label": label, "unit": unit, "ma": ma, "value": value, "state": state}


def analyse(payload: dict) -> dict:
    ch = {k: channel_reading(k, payload["ma"].get(k)) for k in CHANNELS}
    alarms = []
    for key, r in ch.items():
        if r["state"] != "ok":
            alarms.append({"code": r["state"].upper(), "channel": key, "safety": False})
    p, t = ch["PT_101"]["value"], ch["TT_101"]["value"]
    level = ch["LT_101"]["value"]
    if p is not None and p > MAWP_BAR:
        alarms.append({"code": "OVERPRESSURE", "channel": "PT_101", "safety": True})
    if level is not None and level < LOW_WATER_PCT:
        alarms.append({"code": "LOW_WATER", "channel": "LT_101", "safety": True})
    # Saturated-steam cross-check. Meaningless near atmospheric pressure, so only above 1 bar gauge.
    if p is not None and t is not None and p > 1.0:
        t_sat = IAPWS97(P=(p + ATM_BAR) / 10.0, x=1).T - 273.15
        if abs(t - t_sat) > 8.0:  # loop accuracy plus a little superheat; tune on the real boiler
            alarms.append({"code": "PRESSURE_TEMPERATURE_MISMATCH", "channel": "TT_101", "safety": False})
    if payload.get("tamper_switch"):
        alarms.append({"code": "ENCLOSURE_TAMPER", "channel": None, "safety": False})
    return {"channels": ch, "alarms": alarms}


def _canonical_checks(raw: str) -> dict:
    try:
        p = json.loads(raw)
        assert isinstance(p["boiler_id"], str) and isinstance(p["seq"], int) and p["seq"] >= 1
        assert isinstance(p["prev_hash"], str) and len(p["prev_hash"]) == 64
        assert isinstance(p["ts"], int) and isinstance(p["ma"], dict)
        for v in p["ma"].values():
            assert v is None or (isinstance(v, (int, float)) and math.isfinite(v))
    except (ValueError, KeyError, TypeError, AssertionError):
        raise Rejected(422, "malformed record")
    return p


class DeviceStore:
    def __init__(self, path: str = DB_PATH):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """
            CREATE TABLE IF NOT EXISTS devices (boiler_id TEXT PRIMARY KEY, public_key TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS records (
                boiler_id TEXT, seq INTEGER, raw TEXT, signature TEXT, hash TEXT,
                chain_ok INTEGER, received_at REAL, PRIMARY KEY (boiler_id, seq));
            """
        )

    def register(self, boiler_id: str, pem: str) -> None:
        key = serialization.load_pem_public_key(pem.encode())
        if not isinstance(key, ec.EllipticCurvePublicKey) or key.curve.name != "secp256r1":
            raise ValueError("expected a P-256 public key")
        with self.lock, self.db:
            old = self.db.execute("SELECT public_key FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
            if old and old["public_key"].strip() != pem.strip():
                # Replacing a key would make every stored signature fail the audit.
                raise ValueError("this boiler id already has a different key; use a new id")
            self.db.execute("INSERT OR IGNORE INTO devices VALUES (?,?)", (boiler_id, pem))

    def devices(self) -> list:
        return [r["boiler_id"] for r in self.db.execute("SELECT boiler_id FROM devices ORDER BY boiler_id")]

    def _key(self, boiler_id: str):
        row = self.db.execute("SELECT public_key FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
        if not row:
            return None
        return serialization.load_pem_public_key(row["public_key"].encode())

    @staticmethod
    def _signature_ok(key, raw: str, signature: str) -> bool:
        try:
            key.verify(bytes.fromhex(signature), raw.encode(), ec.ECDSA(hashes.SHA256()))
            return True
        except (InvalidSignature, ValueError):
            return False

    def ingest(self, raw: str, signature: str) -> dict:
        p = _canonical_checks(raw)
        with self.lock, self.db:
            key = self._key(p["boiler_id"])
            if key is None:
                raise Rejected(403, "unregistered device")
            if not self._signature_ok(key, raw, signature):
                raise Rejected(403, "bad signature")
            digest = hashlib.sha256(raw.encode()).hexdigest()
            same = self.db.execute(
                "SELECT hash FROM records WHERE boiler_id=? AND seq=?", (p["boiler_id"], p["seq"])
            ).fetchone()
            if same:  # a resend after a lost reply is fine; a different record is not
                if same["hash"] == digest:
                    return {"status": "duplicate", "hash": digest}
                raise Rejected(409, "a different record already holds this sequence number")
            last = self.db.execute(
                "SELECT seq, hash FROM records WHERE boiler_id=? ORDER BY seq DESC LIMIT 1", (p["boiler_id"],)
            ).fetchone()
            if last and p["seq"] < last["seq"]:
                raise Rejected(409, "sequence number is older than the latest record")
            expected_seq, expected_prev = (last["seq"] + 1, last["hash"]) if last else (1, GENESIS)
            chain_ok = p["seq"] == expected_seq and p["prev_hash"] == expected_prev
            self.db.execute(
                "INSERT INTO records VALUES (?,?,?,?,?,?,?)",
                (p["boiler_id"], p["seq"], raw, signature, digest, int(chain_ok), time.time()),
            )
        return {"status": "stored", "hash": digest, "chain_ok": chain_ok}

    def _rows(self, boiler_id: str, limit: int = -1) -> list:
        with self.lock:
            return self.db.execute(
                "SELECT * FROM records WHERE boiler_id=? ORDER BY seq DESC LIMIT ?", (boiler_id, limit)
            ).fetchall()

    @staticmethod
    def _view(row) -> dict:
        p = json.loads(row["raw"])
        return {
            "seq": row["seq"], "ts": p["ts"], "received_at": row["received_at"],
            "hash": row["hash"], "chain_ok": bool(row["chain_ok"]),
            "source": p.get("source", "device"), **analyse(p),
        }

    def records(self, boiler_id: str, limit: int = 50) -> list:
        return [self._view(r) for r in self._rows(boiler_id, max(1, min(limit, 500)))]

    def latest(self, boiler_id: str):
        rows = self._rows(boiler_id, 1)
        if not rows:
            return None
        view = self._view(rows[0])
        view["online"] = time.time() - view["received_at"] < OFFLINE_AFTER_S
        return view

    def audit(self, boiler_id: str) -> dict:
        """Re-check every stored byte: signature, hash and link to the record before."""
        rows = list(reversed(self._rows(boiler_id)))
        key = self._key(boiler_id)
        problems, gaps, prev = [], [], (0, GENESIS)
        for r in rows:
            digest = hashlib.sha256(r["raw"].encode()).hexdigest()
            if digest != r["hash"] or not self._signature_ok(key, r["raw"], r["signature"]):
                problems.append({"seq": r["seq"], "reason": "stored record does not match its hash or signature"})
            else:
                p = json.loads(r["raw"])
                if p["seq"] != r["seq"] or p["boiler_id"] != boiler_id:
                    problems.append({"seq": r["seq"], "reason": "record was moved"})
                elif p["seq"] != prev[0] + 1 or p["prev_hash"] != prev[1]:
                    gaps.append({"after_seq": prev[0], "seq": p["seq"]})
            prev = (r["seq"], r["hash"])
        return {"records": len(rows), "intact": not problems and not gaps, "altered": problems, "gaps": gaps}

    def summary(self, boiler_id: str) -> dict:
        """Covers the whole record, so a past breach stays visible after readings return to normal."""
        audit = self.audit(boiler_id)
        altered = {a["seq"] for a in audit["altered"]}
        counts = {}
        for r in reversed(self._rows(boiler_id)):
            if r["seq"] in altered:
                continue
            p = json.loads(r["raw"])
            for a in analyse(p)["alarms"]:
                c = counts.setdefault(a["code"], {"code": a["code"], "safety": a["safety"], "records": 0,
                                                 "first_seq": r["seq"]})
                c["records"] += 1
                c["last_seq"] = r["seq"]
        if not audit["records"]:
            status = "NO_DATA"
        elif counts or not audit["intact"]:
            status = "NEEDS_INSPECTION"
        else:
            status = "NO_EXCEPTIONS_RECORDED"
        return {"boiler_id": boiler_id, "status": status, "exceptions": list(counts.values()), "audit": audit,
                "note": "Monitoring record to support an inspection. Not a statutory certificate."}


router = APIRouter(prefix="/api/device", tags=["device"])
_store = None


def store() -> DeviceStore:
    global _store
    if _store is None:
        _store = DeviceStore()
    return _store


@router.post("/ingest")
async def ingest(request: Request):
    body = await request.body()
    if len(body) > 2048:
        raise HTTPException(413, "record too large")
    try:
        return store().ingest(body.decode("utf-8"), request.headers.get("x-signature", ""))
    except UnicodeDecodeError:
        raise HTTPException(422, "malformed record")
    except Rejected as e:
        raise HTTPException(e.status, e.reason)


@router.get("")
def list_devices():
    return {"devices": store().devices()}


def _known(boiler_id: str) -> str:
    if boiler_id not in store().devices():
        raise HTTPException(404, "unknown device")
    return boiler_id


@router.get("/{boiler_id}/latest")
def latest(boiler_id: str):
    return {"latest": store().latest(_known(boiler_id))}


@router.get("/{boiler_id}/records")
def records(boiler_id: str, limit: int = 50):
    return {"records": store().records(_known(boiler_id), limit)}


@router.get("/{boiler_id}/summary")
def summary(boiler_id: str):
    return store().summary(_known(boiler_id))


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "register":
        sys.exit(__doc__)
    DeviceStore().register(sys.argv[2], Path(sys.argv[3]).read_text())
    print(f"Registered {sys.argv[2]} in {DB_PATH}")

"""
Readings from real TapasShield devices.

The device signs the exact bytes it sends, so the server stores those bytes and
never re-serialises them. The server, not the device, turns loop currents into
values and alarms.

Register a device once, with the public key it prints on its serial port and the boiler's
rated pressure in bar gauge (the same number as RATED_BAR in the firmware's secrets.h):
    python -m backend.device register BOILER-ID device_public.pem RATED_BAR [FITTED]

Correct a wrong rating (applies to records received from now on; the change is kept and shown):
    python -m backend.device rerate BOILER-ID RATED_BAR

Planned work is logged as a service visit before it starts (see backend/visits.py).
"""

import hashlib
import hmac
import json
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

from backend import reviews as review
from backend import visits as service

DB_PATH = os.environ.get(
    "TAPASSHIELD_DB", str(Path(__file__).resolve().parent.parent / "data" / "tapasshield.db")
)
GENESIS = "0" * 64
ATM_BAR = 1.01325
DEFAULT_RATED_BAR = 15.0
LOW_WATER_PCT = 25.0
OFFLINE_AFTER_S = 60
RECORD_EVERY_S = 10  # firmware RECORD_MS
SILENCE_S = 60       # device time missing from the record for this much longer than expected is a gap
DEMO_IDS = {"DEMO-BOILER-01"}  # the simulator's boiler; a real device may not borrow its demo certificate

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


ALL_FITTED = (1 << len(CHANNELS)) - 1  # bit i = i-th channel has a transmitter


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


def _t_sat(gauge_bar: float) -> float:
    return IAPWS97(P=(gauge_bar + ATM_BAR) / 10.0, x=1).T - 273.15


def analyse(payload: dict, rated: float = DEFAULT_RATED_BAR, fitted: int = ALL_FITTED) -> dict:
    # The registered list decides what is ignored, never the record: a device cannot excuse a dead sensor.
    ch = {k: channel_reading(k, payload["ma"].get(k)) for k in CHANNELS}
    for i, k in enumerate(CHANNELS):
        if not fitted >> i & 1:
            ch[k].update(value=None, state="not_fitted")
    alarms = []
    for key, r in ch.items():
        if r["state"] not in ("ok", "not_fitted"):
            alarms.append({"code": r["state"].upper(), "channel": key, "safety": False})
    p, t = ch["PT_101"]["value"], ch["TT_101"]["value"]
    level = ch["LT_101"]["value"]
    if p is not None and p > rated:
        alarms.append({"code": "OVERPRESSURE", "channel": "PT_101", "safety": True})
    if level is not None and level < LOW_WATER_PCT:
        alarms.append({"code": "LOW_WATER", "channel": "LT_101", "safety": True})
    # Saturated-steam cross-checks (fire-tube boiler, no superheater; tune the margins on the real one).
    if t is not None and t > _t_sat(rated) + 3.0:  # catches a pressure loop faked at or below the rating
        alarms.append({"code": "STEAM_TEMPERATURE_ABOVE_RATING", "channel": "TT_101", "safety": True})
    if p is not None and t is not None:
        off = t - _t_sat(max(p, 0.0))
        # Near atmospheric a cold boiler is rightly below saturation, so only "too hot" counts there.
        if off > 8.0 or (p > 1.0 and off < -8.0):
            alarms.append({"code": "PRESSURE_TEMPERATURE_MISMATCH", "channel": "TT_101", "safety": False})
    if "rated_bar" in payload and abs(payload["rated_bar"] - rated) > 0.01:
        alarms.append({"code": "RATING_MISMATCH", "channel": None, "safety": True})
    if "fitted" in payload and payload["fitted"] != fitted:
        alarms.append({"code": "FITTED_INPUTS_MISMATCH", "channel": None, "safety": True})
    if payload.get("tamper_switch"):
        alarms.append({"code": "ENCLOSURE_TAMPER", "channel": None, "safety": False})
    return {"channels": ch, "alarms": alarms}


def _canonical_checks(raw: str) -> dict:
    """Every value must have its expected type and range; anything a page could echo is pinned down."""
    def number(v, lo, hi, kinds=(int, float)):  # type() so that true/false are not numbers; rejects NaN too
        return type(v) in kinds and lo <= v < hi
    try:
        p = json.loads(raw)
        assert set(p) <= {"boiler_id", "seq", "prev_hash", "ts", "ma", "tamper_switch", "rated_bar", "fitted", "source"}
        assert type(p["boiler_id"]) is str and p["boiler_id"].encode()
        assert type(p["prev_hash"]) is str and len(p["prev_hash"]) == 64
        assert number(p["seq"], 1, 2**53, (int,)) and number(p["ts"], 0, 2**33, (int,))
        assert type(p.get("tamper_switch", False)) is bool
        assert p.get("source", "test_sender") == "test_sender"  # firmware sends none
        rated = p.get("rated_bar", 1.0)
        assert number(rated, 0, CHANNELS["PT_101"][2]) and rated > 0
        assert number(p.get("fitted", 1), 1, ALL_FITTED + 1, (int,))
        assert type(p["ma"]) is dict and set(p["ma"]) <= set(CHANNELS)
        assert all(v is None or number(v, -1000, 1000) for v in p["ma"].values())
    except (ValueError, KeyError, TypeError, AssertionError, RecursionError):
        raise Rejected(422, "malformed record")
    return p


class DeviceStore:
    def __init__(self, path: str = DB_PATH):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()  # one connection: every use of it takes this
        # shortcut: verified results are kept in memory (about 40 MB per device-week); the first
        # summary after a restart re-verifies everything. Persist checkpoints when that hurts.
        self._checked = {}
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """
            CREATE TABLE IF NOT EXISTS devices (boiler_id TEXT PRIMARY KEY, public_key TEXT NOT NULL,
                rated_bar REAL NOT NULL DEFAULT 15.0);
            CREATE TABLE IF NOT EXISTS records (
                boiler_id TEXT, seq INTEGER, raw TEXT, signature TEXT, hash TEXT,
                chain_ok INTEGER, received_at REAL, PRIMARY KEY (boiler_id, seq));
            CREATE TABLE IF NOT EXISTS tips (boiler_id TEXT PRIMARY KEY, seq INTEGER, hash TEXT);
            CREATE TABLE IF NOT EXISTS rating_changes (
                boiler_id TEXT, after_seq INTEGER, old_bar REAL, new_bar REAL, at REAL);
            CREATE TABLE IF NOT EXISTS visits (
                boiler_id TEXT, n INTEGER, body TEXT, hash TEXT, PRIMARY KEY (boiler_id, n));
            CREATE TABLE IF NOT EXISTS visit_tips (boiler_id TEXT PRIMARY KEY, n INTEGER, hash TEXT);
            CREATE TABLE IF NOT EXISTS reviews (
                boiler_id TEXT, n INTEGER, body TEXT, hash TEXT, PRIMARY KEY (boiler_id, n));
            CREATE TABLE IF NOT EXISTS review_tips (boiler_id TEXT PRIMARY KEY, n INTEGER, hash TEXT);
            """
        )
        if "rated_bar" not in [c["name"] for c in self.db.execute("PRAGMA table_info(devices)")]:
            self.db.execute("ALTER TABLE devices ADD COLUMN rated_bar REAL NOT NULL DEFAULT 15.0")
        if "fitted" not in [c["name"] for c in self.db.execute("PRAGMA table_info(devices)")]:
            self.db.execute(f"ALTER TABLE devices ADD COLUMN fitted INTEGER NOT NULL DEFAULT {ALL_FITTED}")

    def register(self, boiler_id: str, pem: str, rated: float = DEFAULT_RATED_BAR,
                 fitted: int = ALL_FITTED) -> None:
        if not (0 < fitted <= ALL_FITTED and fitted & 1):
            raise ValueError("fitted must include PT_101 (bit 0) and use bits 0-6 only")
        if not 0 < rated < CHANNELS["PT_101"][2]:  # the sensor cannot see above its span
            raise ValueError("rated pressure must be between 0 and 25 bar")
        if boiler_id in DEMO_IDS:
            raise ValueError("this id belongs to the demo simulator; use another")
        key = serialization.load_pem_public_key(pem.encode())
        if not isinstance(key, ec.EllipticCurvePublicKey) or key.curve.name != "secp256r1":
            raise ValueError("expected a P-256 public key")
        with self.lock, self.db:
            old = self.db.execute("SELECT * FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
            if old and old["public_key"].strip() != pem.strip():
                # Replacing a key would make every stored signature fail the audit.
                raise ValueError("this boiler id already has a different key; use a new id")
            if old and old["rated_bar"] != rated:
                # Changing it would re-judge the stored history and could hide past violations.
                raise ValueError("this boiler id already has a different rated pressure; use rerate")
            if old and old["fitted"] != fitted:
                # shortcut: no change command; adding a transmitter later means a new boiler id, add one if that hurts.
                raise ValueError("this boiler id already has a different fitted list; use a new id")
            self.db.execute("INSERT OR IGNORE INTO devices (boiler_id, public_key, rated_bar, fitted) VALUES (?,?,?,?)",
                            (boiler_id, pem, rated, fitted))

    def devices(self) -> list:
        with self.lock:
            rows = self.db.execute("SELECT boiler_id FROM devices ORDER BY boiler_id").fetchall()
        return [r["boiler_id"] for r in rows]

    def _pem(self, boiler_id: str):
        with self.lock:
            row = self.db.execute("SELECT public_key FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
        return row["public_key"] if row else None

    def rerate(self, boiler_id: str, rated: float) -> None:
        """Correct a rating. Stored records keep the rating they were judged by."""
        if not 0 < rated < CHANNELS["PT_101"][2]:
            raise ValueError("rated pressure must be between 0 and 25 bar")
        with self.lock, self.db:
            if self._pem(boiler_id) is None:
                raise ValueError("unknown boiler id")
            old = self.rated(boiler_id)
            if old == rated:
                return
            last = self.db.execute("SELECT seq FROM tips WHERE boiler_id=?", (boiler_id,)).fetchone()
            self.db.execute("INSERT INTO rating_changes VALUES (?,?,?,?,?)",
                            (boiler_id, last["seq"] if last else 0, old, rated, time.time()))
            self.db.execute("UPDATE devices SET rated_bar=? WHERE boiler_id=?", (rated, boiler_id))

    def rating_changes(self, boiler_id: str) -> list:
        with self.lock:
            rows = self.db.execute("SELECT after_seq, old_bar, new_bar, at FROM rating_changes "
                                   "WHERE boiler_id=? ORDER BY rowid", (boiler_id,)).fetchall()
        return [dict(r) for r in rows]

    def _rating_by_seq(self, boiler_id: str):
        """The rating each record is judged by: the one in force when it arrived."""
        current, changes = self.rated(boiler_id), self.rating_changes(boiler_id)
        return lambda seq: next((c["old_bar"] for c in changes if seq <= c["after_seq"]), current)

    def rated(self, boiler_id: str) -> float:
        with self.lock:
            row = self.db.execute("SELECT rated_bar FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
        return row["rated_bar"] if row else DEFAULT_RATED_BAR

    def fitted(self, boiler_id: str) -> int:
        with self.lock:
            row = self.db.execute("SELECT fitted FROM devices WHERE boiler_id=?", (boiler_id,)).fetchone()
        return row["fitted"] if row else ALL_FITTED

    def add_visit(self, boiler_id: str, req: service.VisitRequest) -> dict:
        """Append-only. Each entry is chained to the one before and to the newest record held."""
        visit = service.new_visit(req, int(time.time()))
        with self.lock, self.db:
            if self._pem(boiler_id) is None:
                raise ValueError("unknown boiler id")
            old = self.visits(boiler_id)[0]
            if any(v for v in old if not v["altered"] and visit["start"] < v["end"] and visit["end"] > v["start"]):
                raise ValueError("this overlaps a visit that is already logged")
            visit["after_seq"] = self._newest_seq(boiler_id)
            return self._append("visits", "visit_tips", boiler_id, visit)

    def add_review(self, boiler_id: str, req: review.ReviewRequest) -> dict:
        """Append-only, like visits. It changes no record; summary() reads it beside them."""
        with self.lock, self.db:
            if self._pem(boiler_id) is None:
                raise ValueError("unknown boiler id")
            newest = len(self.visits(boiler_id)[0]) if req.target == "HEAVY_VISIT_USE" else self._newest_seq(boiler_id)
            return self._append("reviews", "review_tips", boiler_id, review.new_review(req, newest, int(time.time())))

    def visits(self, boiler_id: str):
        """(entries, log check). An entry that no longer matches its hash excuses nothing."""
        return self._log("visits", "visit_tips", boiler_id)

    def reviews(self, boiler_id: str):
        """(entries, log check). An entry that no longer matches its hash closes nothing."""
        return self._log("reviews", "review_tips", boiler_id)

    def _newest_seq(self, boiler_id: str) -> int:
        last = self.db.execute("SELECT seq FROM tips WHERE boiler_id=?", (boiler_id,)).fetchone()
        return last["seq"] if last else 0

    def _append(self, table: str, tips: str, boiler_id: str, entry: dict) -> dict:
        """Call with the lock and a transaction held. Table names are our own constants."""
        tip = self.db.execute(f"SELECT n, hash FROM {tips} WHERE boiler_id=?", (boiler_id,)).fetchone()
        entry.update(n=(tip["n"] if tip else 0) + 1, boiler_id=boiler_id, prev_hash=tip["hash"] if tip else GENESIS)
        body = json.dumps(entry, separators=(",", ":"))
        digest = hashlib.sha256(body.encode()).hexdigest()
        self.db.execute(f"INSERT INTO {table} VALUES (?,?,?,?)", (boiler_id, entry["n"], body, digest))
        self.db.execute(f"INSERT OR REPLACE INTO {tips} VALUES (?,?,?)", (boiler_id, entry["n"], digest))
        return entry

    def _log(self, table: str, tips: str, boiler_id: str):
        with self.lock:
            rows = self.db.execute(f"SELECT * FROM {table} WHERE boiler_id=? ORDER BY n", (boiler_id,)).fetchall()
            tip = self.db.execute(f"SELECT n, hash FROM {tips} WHERE boiler_id=?", (boiler_id,)).fetchone()
        entries, altered, missing, prev = [], [], [], (0, GENESIS)
        for row in rows:
            try:
                v = json.loads(row["body"])
                ok = (hashlib.sha256(row["body"].encode()).hexdigest() == row["hash"]
                      and v["n"] == row["n"] and v["boiler_id"] == boiler_id)
            except (ValueError, TypeError, KeyError, AttributeError):
                ok = False
            if row["n"] != prev[0] + 1:
                missing += range(prev[0] + 1, row["n"])
            elif ok and v["prev_hash"] != prev[1]:
                ok = False
            if ok:
                entries.append({**v, "altered": False})
            else:
                altered.append(row["n"])
                entries.append({"n": row["n"], "altered": True})
            prev = (row["n"], row["hash"])
        if tip:
            missing += range(prev[0] + 1, tip["n"] + 1)
            if tip["n"] == prev[0] and tip["hash"] != prev[1] and prev[0] not in altered:
                altered.append(prev[0])
                entries[-1] = {"n": prev[0], "altered": True}
        return entries, {"ok": not (altered or missing), "altered": altered, "missing": missing, "tip_hash": prev[1]}

    def _key(self, boiler_id: str):
        pem = self._pem(boiler_id)
        return serialization.load_pem_public_key(pem.encode()) if pem else None

    @staticmethod
    def _signature_ok(key, raw: str, signature: str) -> bool:
        try:
            key.verify(bytes.fromhex(signature), raw.encode(), ec.ECDSA(hashes.SHA256()))
            return True
        except (InvalidSignature, ValueError, TypeError, AttributeError):
            return False

    def _check(self, pem, rated, row, fitted):
        """(payload, analysis) if the stored bytes still match their hash and signature, else None.
        The cache key is the stored content itself, so an edited row is always checked afresh."""
        cache_key = (pem, rated, fitted, row["raw"], row["signature"], row["hash"])
        if cache_key not in self._checked:
            result = None
            try:
                key = serialization.load_pem_public_key(pem.encode())
                if (hashlib.sha256(row["raw"].encode()).hexdigest() == row["hash"]
                        and self._signature_ok(key, row["raw"], row["signature"])):
                    p = json.loads(row["raw"])
                    result = (p, analyse(p, rated, fitted))
            except (ValueError, TypeError, AttributeError):
                pass
            self._checked[cache_key] = result
        return self._checked[cache_key]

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
            self.db.execute("INSERT OR REPLACE INTO tips VALUES (?,?,?)", (p["boiler_id"], p["seq"], digest))
        return {"status": "stored", "hash": digest, "chain_ok": chain_ok}

    def _rows(self, boiler_id: str, limit: int = -1) -> list:
        with self.lock:
            return self.db.execute(
                "SELECT * FROM records WHERE boiler_id=? ORDER BY seq DESC LIMIT ?", (boiler_id, limit)
            ).fetchall()

    def _view(self, pem, rated, row, fitted, visits, reviews) -> dict:
        view = {"seq": row["seq"], "received_at": row["received_at"], "hash": row["hash"],
                "chain_ok": bool(row["chain_ok"]), "signature": row["signature"],
                # what the stored bytes hash to now; differs from "hash" once someone edits them
                "raw_hash": hashlib.sha256(row["raw"].encode()).hexdigest()}
        checked = self._check(pem, rated, row, fitted)
        if checked is None:  # show no values from a record that no longer matches its signature
            return {**view, "altered": True, "ts": 0, "source": "unknown", "channels": {},
                    "alarms": [{"code": "RECORD_ALTERED", "channel": None, "safety": False}]}
        p, analysis = checked
        visit = next((v for v in visits if not v["altered"] and service.covers(v, row["seq"], p["ts"])), None)
        alarms = [{**a, "service": visit["n"]} if visit and service.excused(a["code"], a["channel"], analysis["channels"], visit)
                  else a for a in analysis["alarms"]]
        for i, a in enumerate(alarms):
            found = review.decision(reviews, a["code"], row["seq"], a["channel"], "service" in a)
            if found:
                alarms[i] = {**a, "review": found["outcome"]}
        return {**view, "altered": False, "prev_hash": p["prev_hash"], "ts": p["ts"], "source": p.get("source", "device"),
                "channels": analysis["channels"], "alarms": alarms,
                "visit": visit["n"] if visit else None}

    def records(self, boiler_id: str, limit: int = 50) -> list:
        pem, rated = self._pem(boiler_id), self._rating_by_seq(boiler_id)
        fitted, visits, reviews = self.fitted(boiler_id), self.visits(boiler_id)[0], self.reviews(boiler_id)[0]
        return [self._view(pem, rated(r["seq"]), r, fitted, visits, reviews) for r in self._rows(boiler_id, max(1, min(limit, 500)))]

    def latest(self, boiler_id: str):
        rows = self._rows(boiler_id, 1)
        if not rows:
            return None
        view = self._view(self._pem(boiler_id), self._rating_by_seq(boiler_id)(rows[0]["seq"]), rows[0],
                          self.fitted(boiler_id), self.visits(boiler_id)[0],
                          self.reviews(boiler_id)[0])
        view["online"] = time.time() - view["received_at"] < OFFLINE_AFTER_S
        return view

    def audit(self, boiler_id: str) -> dict:
        """Re-check every stored byte: signature, hash and link to the record before."""
        with self.lock:
            rows = list(reversed(self._rows(boiler_id)))
            tip = self.db.execute("SELECT seq, hash FROM tips WHERE boiler_id=?", (boiler_id,)).fetchone()
            pem, rated = self._pem(boiler_id), self._rating_by_seq(boiler_id)
        visits, visit_log = self.visits(boiler_id)
        review_log = self.reviews(boiler_id)[1]
        problems, gaps, silences, prev = [], [], [], (0, GENESIS)
        timed = None  # (seq, ts, readings) of the last record that knew the time
        for r in rows:
            checked = self._check(pem, rated(r["seq"]), r, self.fitted(boiler_id))
            if checked is None:
                problems.append({"seq": r["seq"], "reason": "stored record does not match its hash or signature"})
            else:
                p = checked[0]
                if p["seq"] != r["seq"] or p["boiler_id"] != boiler_id:
                    problems.append({"seq": r["seq"], "reason": "record was moved"})
                elif p["seq"] != prev[0] + 1 or p["prev_hash"] != prev[1]:
                    gaps.append({"after_seq": prev[0], "seq": p["seq"]})
                if p["ts"]:
                    if timed and p["ts"] - timed[1] > (p["seq"] - timed[0]) * RECORD_EVERY_S + SILENCE_S:
                        # Excused only if the boiler was proven cold when it went quiet and when it came back.
                        visit = next((v["n"] for v in visits if not v["altered"]
                                      and all(service.covers(v, seq, ts) and service.cold(ch, v) for seq, ts, ch
                                              in (timed, (p["seq"], p["ts"], checked[1]["channels"])))), None)
                        silences.append({"after_seq": timed[0], "seq": p["seq"], "from_ts": timed[1],
                                         "to_ts": p["ts"], "visit": visit})
                    timed = (p["seq"], p["ts"], checked[1]["channels"])
            prev = (r["seq"], r["hash"])
        removed = tip["seq"] - prev[0] if tip and tip["seq"] > prev[0] else 0
        return {"records": len(rows), "intact": not (problems or gaps or removed), "altered": problems,
                "gaps": gaps, "silences": silences, "newest_removed": removed, "visit_log": visit_log,
                "review_log": review_log,
                "rated_bar": self.rated(boiler_id), "not_fitted": [k for i, k in enumerate(CHANNELS) if not self.fitted(boiler_id) >> i & 1], "rating_changes": self.rating_changes(boiler_id), "tip": {"seq": prev[0], "hash": prev[1]},
                "public_key_pem": pem,
                "key_fingerprint": hashlib.sha256("".join(pem.split()).encode()).hexdigest()[:16] if pem else None}

    def summary(self, boiler_id: str) -> dict:
        """Covers the whole record, so a past breach stays visible after readings return to normal."""
        audit = self.audit(boiler_id)
        altered = {a["seq"] for a in audit["altered"]}
        counts, excused, done = {}, {}, {}  # open and counting; open but in a visit; closed by a review
        reviews = self.reviews(boiler_id)[0]
        visits = self.visits(boiler_id)[0]
        in_visit = {v["n"]: {} for v in visits}
        pem, rated, fitted = self._pem(boiler_id), self._rating_by_seq(boiler_id), self.fitted(boiler_id)

        def add(into, key, a, seq, ts):
            c = into.setdefault(key, {"code": a["code"], "channel": a["channel"], "service": "service" in a,
                                      "safety": a["safety"], "records": 0,
                                      "first_seq": seq, "first_ts": ts})
            c["records"] += 1
            c["last_seq"], c["last_ts"] = seq, ts
            return c

        for r in reversed(self._rows(boiler_id)):
            if r["seq"] in altered:
                continue
            view = self._view(pem, rated(r["seq"]), r, fitted, visits, reviews)
            for a in view["alarms"]:
                counted = "service" not in a
                item = (a["code"], a["channel"], not counted)  # what one review can close
                found = review.decision(reviews, a["code"], r["seq"], a["channel"], not counted)
                closed = review.closes(found)
                if closed:
                    add(done, (*item, found["n"]), a, r["seq"], view["ts"])["review"] = found["n"]
                elif found:  # follow-up asked for: it counts, visit or not
                    add(counts, item, a, r["seq"], view["ts"])["follow_up"] = True
                else:
                    add(counts if counted else excused, item, a, r["seq"], view["ts"])
                if view["visit"]:
                    e = add(in_visit[view["visit"]], (a["code"], counted, closed), a, r["seq"], view["ts"])
                    e["counted"], e["closed"] = counted, closed
        listed = [v if v["altered"] else {
            **v, "state": service.state(v), "late": v["start"] < v["logged_at"] - service.LATE_AFTER_S,
            "events": list(in_visit[v["n"]].values()),
            "silences": sum(s["visit"] == v["n"] for s in audit["silences"])} for v in visits]
        week_hours = service.busiest_week_hours(visits, time.time())
        heavy = week_hours > service.HEAVY_HOURS
        # A decision on heavy use stands only for visit time that had passed when it was made.
        heavy_review = review.latest(reviews, "HEAVY_VISIT_USE") if heavy else None
        if review.closes(heavy_review) and (service.busiest_week_hours(visits, time.time(), heavy_review["at"])
                                            > service.HEAVY_HOURS):
            heavy_review = None
        open_bad, open_service, closed_silences = heavy and not review.closes(heavy_review), False, False
        for s in audit["silences"]:
            found = review.decision(reviews, "SILENCE", s["seq"])
            s["review"] = found["outcome"] if found else None
            if review.closes(found):
                closed_silences = True
            elif found or not s["visit"]:
                open_bad = True
            else:
                open_service = True
        newest = self._rows(boiler_id, 1)
        # A box that has gone quiet must not keep reading as fine.
        silent_since = newest[0]["received_at"] if newest and time.time() - newest[0]["received_at"] >= OFFLINE_AFTER_S else None
        log_ok = audit["visit_log"]["ok"] and audit["review_log"]["ok"]
        if not audit["records"] and not audit["newest_removed"] and log_ok:
            status = "NO_DATA"
        elif counts or open_bad or not audit["intact"] or not log_ok:
            status = "NEEDS_INSPECTION"
        elif silent_since:
            status = "NO_DATA_ARRIVING"
        elif excused or open_service:
            status = "SERVICE_EVENTS_TO_REVIEW"
        elif done or closed_silences or heavy:
            status = "REVIEWED_NOTHING_OPEN"
        else:
            status = "NO_EXCEPTIONS_RECORDED"
        return {"boiler_id": boiler_id, "status": status, "silent_since": silent_since, "exceptions": list(counts.values()),
                "service_events": list(excused.values()), "visits": listed[::-1], "audit": audit,
                "reviewed": list(done.values()), "reviews": reviews[::-1],
                "busiest_week_hours": round(week_hours, 1), "heavy_visit_use": heavy,
                "heavy_visit_review": heavy_review["outcome"] if heavy_review else None,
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


def log_visit(target: DeviceStore, boiler_id: str, req: service.VisitRequest) -> dict:
    try:
        return target.add_visit(boiler_id, req)
    except ValueError as e:
        raise HTTPException(422, "the text has characters that cannot be stored"
                            if isinstance(e, UnicodeError) else str(e))


def log_review(target: DeviceStore, boiler_id: str, req: review.ReviewRequest) -> dict:
    try:
        return target.add_review(boiler_id, req)
    except ValueError as e:
        raise HTTPException(422, "the text has characters that cannot be stored"
                            if isinstance(e, UnicodeError) else str(e))


_wrong_code_at = float("-inf")


def check_inspector_code(given: str) -> None:
    """There are no user accounts. A code set on the server keeps others on the network from reviewing."""
    global _wrong_code_at
    expected = os.environ.get("TAPASSHIELD_INSPECTOR_CODE", "")
    if len(expected) < 8:
        raise HTTPException(403, "reviews are off: set TAPASSHIELD_INSPECTOR_CODE (8 characters or more) on the server")
    if time.monotonic() - _wrong_code_at < 2:  # slows guessing
        raise HTTPException(429, "wait a few seconds and try again")
    if not hmac.compare_digest(given.encode("utf-8", "replace"), expected.encode("utf-8", "replace")):
        _wrong_code_at = time.monotonic()
        raise HTTPException(403, "wrong inspector code")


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

@router.post("/{boiler_id}/visits")
def add_visit(boiler_id: str, req: service.VisitRequest):
    # No login exists, so anyone who can reach the server can log one. See README.
    return log_visit(store(), _known(boiler_id), req)


@router.post("/{boiler_id}/reviews")
def add_review(boiler_id: str, req: review.ReviewRequest):
    check_inspector_code(req.code)
    return log_review(store(), _known(boiler_id), req)


if __name__ == "__main__":
    if len(sys.argv) in (5, 6) and sys.argv[1] == "register":
        DeviceStore().register(sys.argv[2], Path(sys.argv[3]).read_text(), float(sys.argv[4]),
                               *map(int, sys.argv[5:]))
        print(f"Registered {sys.argv[2]} in {DB_PATH}")
    elif len(sys.argv) == 4 and sys.argv[1] == "rerate":
        DeviceStore().rerate(sys.argv[2], float(sys.argv[3]))
        print(f"{sys.argv[2]} is now rated {sys.argv[3]} bar for new records")
    else:
        sys.exit(__doc__)

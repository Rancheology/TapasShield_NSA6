"""
Demo boiler for the website. It signs records in the device's own format and keeps them in a
separate in-memory store, so the Owner and Inspector views show simulated data through exactly
the same checks and screens as a real box. Nothing here touches the real database.
"""

import json
import random
import threading
import time

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, HTTPException

from backend.device import CHANNELS, GENESIS, DeviceStore, log_review, log_visit
from backend.reviews import ReviewRequest
from backend.visits import VisitRequest

SIM_ID = "SIM-BOILER-01"
RATED_BAR = 15.0
MAX_RECORDS = 900  # about 30 min at one record per 2 s; then the demo starts over so pages stay fast
NORMAL = {"PT_101": 12.0, "TT_101": 192.0, "TT_102": 224.0, "FT_101": 3500.0,
          "AT_101": 2100.0, "LT_101": 65.0, "AT_102": 4.2}
SCENARIOS = {
    "normal": {},
    # Steam demand drops and feedwater falls behind, firing unchanged: the flue rises with saturation
    # temperature (about 11 °C), less steam leaves, and the lower water holds slightly more solids.
    "overpressure": {"PT_101": 15.6, "TT_101": 203.6, "TT_102": 235.0, "FT_101": 2800.0,
                     "AT_101": 2250.0, "LT_101": 18.0},
    "wirecut": {"PT_101": None},
    "fake": {"PT_101": 10.0, "TT_101": 212.0},  # pressure signal faked low, steam still hot
    # shut down, cooled and drained, with the pressure transmitter unplugged
    "coldwork": {"PT_101": None, "TT_101": 35.0, "TT_102": 35.0, "FT_101": 0.0, "LT_101": 5.0, "AT_102": 20.9},
}


def _ma(channel: str, value: float) -> float:
    _, lo, hi, _ = CHANNELS[channel]
    return round(4.0 + (value - lo) / (hi - lo) * 16.0, 4)


class Simulator:
    def __init__(self):
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with self.lock:
            self.mode = "normal"
            self.key = ec.generate_private_key(ec.SECP256R1())
            self.store = DeviceStore(":memory:")
            self.store.register(SIM_ID, self.key.public_key().public_bytes(
                serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode(), RATED_BAR)
            self.seq, self.prev = 0, GENESIS
            now = int(time.time())
            for back in range(30, 0, -1):  # a little history so the trend is not empty
                self.step(now - back * 2)

    def step(self, ts: int = 0) -> None:
        with self.lock:
            if self.seq >= MAX_RECORDS:
                self.reset()
            values = {**NORMAL, **SCENARIOS[self.mode]}
            ma = {k: 0.0 if v is None else _ma(k, v * random.uniform(0.997, 1.003)) for k, v in values.items()}
            raw = json.dumps({"boiler_id": SIM_ID, "seq": self.seq + 1, "prev_hash": self.prev,
                              "ts": ts or int(time.time()), "source": "test_sender", "rated_bar": RATED_BAR,
                              "tamper_switch": False, "ma": ma}, separators=(",", ":"))
            result = self.store.ingest(raw, self.key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())
            self.seq, self.prev = self.seq + 1, result["hash"]

    def set_mode(self, mode: str) -> None:
        with self.lock:
            self.mode = mode
            self.step()

    def edit_record(self) -> int:
        """Play the insider: rewrite a stored pressure to a safe 12.0 bar without the signing key."""
        with self.lock, self.store.lock, self.store.db:
            rows = self.store.db.execute("SELECT seq, raw FROM records ORDER BY seq DESC").fetchall()
            safe = _ma("PT_101", 12.0)
            high = [r for r in rows if json.loads(r["raw"])["ma"]["PT_101"] > _ma("PT_101", RATED_BAR)]
            row = (high or rows[4:5])[0]
            payload = json.loads(row["raw"])
            payload["ma"]["PT_101"] = safe
            self.store.db.execute("UPDATE records SET raw=? WHERE seq=?",
                                  (json.dumps(payload, separators=(",", ":")), row["seq"]))
            return row["seq"]


sim = Simulator()
router = APIRouter(prefix="/api/sim", tags=["simulator"])


def _known(boiler_id: str) -> str:
    if boiler_id != SIM_ID:
        raise HTTPException(404, "unknown device")
    return boiler_id


# Same paths and shapes as /api/device, so the website reads either one with the same code.
@router.get("")
def devices():
    return {"devices": [SIM_ID], "mode": sim.mode}


@router.get("/{boiler_id}/latest")
def latest(boiler_id: str):
    return {"latest": sim.store.latest(_known(boiler_id))}


@router.get("/{boiler_id}/records")
def records(boiler_id: str, limit: int = 50):
    return {"records": sim.store.records(_known(boiler_id), limit)}


@router.get("/{boiler_id}/summary")
def summary(boiler_id: str):
    return sim.store.summary(_known(boiler_id))


@router.post("/{boiler_id}/visits")
def add_visit(boiler_id: str, req: VisitRequest):
    return log_visit(sim.store, _known(boiler_id), req)


@router.post("/{boiler_id}/reviews")
def add_review(boiler_id: str, req: ReviewRequest):  # the demo needs no inspector code
    return log_review(sim.store, _known(boiler_id), req)


@router.post("/scenario/{name}")
def scenario(name: str):
    if name == "edit-log":
        return {"mode": sim.mode, "edited_seq": sim.edit_record()}
    if name not in SCENARIOS:
        raise HTTPException(404, "unknown scenario")
    sim.set_mode(name)
    return {"mode": sim.mode}


@router.post("/reset")
def reset():
    sim.reset()
    return {"mode": sim.mode}

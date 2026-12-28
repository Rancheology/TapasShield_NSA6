"""
Demo boiler for the website. It signs records in the device's own format and keeps them in a
separate in-memory store, so the Owner and Inspector views show simulated data through exactly
the same checks and screens as a real box. Nothing here touches the real database.
"""

import json
import math
import random
import threading
import time

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, HTTPException

from backend.device import CHANNELS, GENESIS, DeviceStore, _t_sat, log_review, log_visit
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
    # the same over-pressure (hot steam, hot flue, less steam leaving) with the signal faked low
    "fake": {"PT_101": 10.0, "TT_101": 212.0, "TT_102": 244.0, "FT_101": 2800.0},
    # shut down, cooled and drained, with the pressure transmitter unplugged
    "coldwork": {"PT_101": None, "TT_101": 35.0, "TT_102": 35.0, "FT_101": 0.0, "LT_101": 5.0, "AT_102": 20.9},
}


def _load(t: float) -> float:
    """Steam demand as a fraction of the usual load: two slow waves, a minute or so apart."""
    return 1.0 + 0.16 * math.sin(2 * math.pi * t / 90) + 0.06 * math.sin(2 * math.pi * t / 37)


def readings(mode: str, t: float) -> dict:
    """The boiler at time t. Everything follows the load, so the seven figures agree with each other.
    The sizes of the swings are assumed for a demo, not taken from a real boiler."""
    v = {**NORMAL, **SCENARIOS[mode]}
    if mode == "coldwork":
        return v
    now = _load(t) - 1
    late = _load(t - 12) - 1  # the metal and gas path answer the burner a little later
    dp = -0.8 * now  # pressure sags when demand rises, before the burner catches up
    if v["PT_101"] is not None:
        v["PT_101"] += dp
    # steam is saturated, so its temperature moves with the true pressure
    true_bar = 19.0 if mode == "fake" else SCENARIOS[mode].get("PT_101") or NORMAL["PT_101"]
    dt = _t_sat(true_bar + dp) - _t_sat(true_bar)
    v["TT_101"] += dt
    v["TT_102"] += 45 * late + dt  # harder firing leaves hotter gas
    v["FT_101"] *= 1 + now
    v["AT_102"] -= 5 * now  # burners run with more excess air at low fire
    v["LT_101"] += 10 * (now - (_load(t - 8) - 1))  # swell and shrink around the level set point
    v["AT_101"] += 40 * math.sin(2 * math.pi * t / 300)  # slow build-up and blowdown
    return v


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
            ts = ts or int(time.time())
            values = readings(self.mode, ts)
            ma = {k: 0.0 if v is None else _ma(k, v * random.uniform(0.999, 1.001)) for k, v in values.items()}
            raw = json.dumps({"boiler_id": SIM_ID, "seq": self.seq + 1, "prev_hash": self.prev,
                              "ts": ts, "source": "test_sender", "rated_bar": RATED_BAR,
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

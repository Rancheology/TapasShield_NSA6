"""
Service visits: planned work, logged before it starts, so it is not read as tampering.

A visit never hides, edits or deletes anything. It only decides whether an alarm is listed as
"during a service visit" or counts against the boiler. The site has no logins, so the name on a
visit is what someone typed, not proof of who they are.
"""

import time

from pydantic import BaseModel, Field

REASONS = {"maintenance": "Planned maintenance", "cleaning": "Cleaning", "repair": "Repair",
           "calibration": "Sensor check or calibration", "hydraulic_test": "Hydraulic test"}
MAX_HOURS = 24
LATE_AFTER_S = 60      # start this long before it was logged = logged late
PLAN_S = 7 * 86400     # how far back or ahead a start may be
COLD_C = 90.0          # our own judgment, not a legal limit: below this the water is not boiling
SENSOR_WORK = {"ENCLOSURE_TAMPER", "OPEN_LOOP", "OVER_RANGE", "NO_DATA"}


class VisitRequest(BaseModel):
    name: str = Field(max_length=80)
    reason: str = Field(max_length=20)
    details: str = Field("", max_length=200)
    start: int | None = None  # seconds since 1970; none means now
    hours: float = 4


def new_visit(req: VisitRequest, now: int) -> dict:
    name, details = (" ".join(s.split()) for s in (req.name, req.details))
    (name + details).encode()  # a lone surrogate raises ValueError here, not on every later read
    start = now if req.start is None else req.start
    if len(name) < 2:
        raise ValueError("enter the name of the person responsible")
    if req.reason not in REASONS:
        raise ValueError("choose a reason from the list")
    if not 0 < req.hours <= MAX_HOURS:
        raise ValueError(f"a visit lasts at most {MAX_HOURS} hours")
    if not now - PLAN_S <= start <= now + PLAN_S:
        raise ValueError("the start must be within 7 days of now")
    return {"name": name, "reason": req.reason, "details": details, "start": start,
            "end": start + round(req.hours * 3600), "logged_at": now}


def covers(visit: dict, seq: int, ts: int) -> bool:
    """Only readings that arrived and were measured after the visit was logged, inside its window."""
    return (seq > visit["after_seq"] and bool(ts)
            and max(visit["start"], visit["logged_at"]) <= ts <= visit["end"])


def _cold(channels: dict) -> bool:
    """Proven cold only by a working steam temperature sensor; a hot flue also rules it out."""
    steam, flue = channels["TT_101"]["value"], channels["TT_102"]["value"]
    return steam is not None and steam < COLD_C and (flue is None or flue < COLD_C)


def excused(code: str, channels: dict, visit: dict) -> bool:
    if code in SENSOR_WORK:
        return True
    if code == "LOW_WATER":  # draining for cleaning is normal; low water in a hot boiler never is
        return _cold(channels)
    if code in ("OVERPRESSURE", "PRESSURE_TEMPERATURE_MISMATCH"):
        return visit["reason"] == "hydraulic_test" and _cold(channels)
    return False  # everything else counts, visit or not


def state(visit: dict, now: float | None = None) -> str:
    now = time.time() if now is None else now
    return "upcoming" if now < visit["start"] else "open" if now <= visit["end"] else "ended"

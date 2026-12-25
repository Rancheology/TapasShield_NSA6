"""
Inspector reviews: a decision written beside an alarm, never instead of it.

A review covers one kind of event up to the last record the inspector was looking at, so anything
that happens afterwards is open again. Edited or missing records are evidence of tampering and
cannot be reviewed away. The name on a review is what someone typed.
"""

from pydantic import BaseModel, Field

OUTCOMES = {"false_alarm": "False alarm", "accepted": "Accepted service work", "follow_up": "Needs follow-up"}
# What can be reviewed. RECORD_ALTERED, gaps, removed records and changed logs are deliberately absent.
TARGETS = {"ENCLOSURE_TAMPER", "OPEN_LOOP", "OVER_RANGE", "NO_DATA", "LOW_WATER", "OVERPRESSURE",
           "STEAM_TEMPERATURE_ABOVE_RATING", "PRESSURE_TEMPERATURE_MISMATCH", "RATING_MISMATCH",
           "FITTED_INPUTS_MISMATCH", "SILENCE", "HEAVY_VISIT_USE"}


class ReviewRequest(BaseModel):
    target: str = Field(max_length=40)
    upto: int  # last record number shown; for HEAVY_VISIT_USE, last visit number
    outcome: str = Field(max_length=20)
    name: str = Field(max_length=80)
    note: str = Field(max_length=300)
    code: str = Field("", max_length=100)  # inspector code, real devices only


def new_review(req: ReviewRequest, newest: int, now: int) -> dict:
    name, note = (" ".join(s.split()) for s in (req.name, req.note))
    (name + note).encode()  # a lone surrogate raises ValueError here, not on every later read
    if req.target not in TARGETS:
        raise ValueError("this cannot be reviewed")
    if req.outcome not in OUTCOMES:
        raise ValueError("choose an outcome from the list")
    if len(name) < 2:
        raise ValueError("enter your name")
    if len(note) < 5:
        raise ValueError("write the reason for this decision")
    if not 1 <= req.upto <= newest:
        raise ValueError("there is nothing that far in the record")
    return {"target": req.target, "upto": req.upto, "outcome": req.outcome, "name": name, "note": note, "at": now}


def decision(reviews: list, target: str, seq: int):
    """The review in force for one event, or None. A closed decision stands until "follow-up" reopens it."""
    found = None
    for r in reviews:
        if not r["altered"] and r["target"] == target and seq <= r["upto"]:
            if not (found and closes(found) and closes(r)):
                found = r
    return found


def closes(review) -> bool:
    return bool(review) and review["outcome"] != "follow_up"

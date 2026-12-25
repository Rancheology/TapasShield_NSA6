"""A service visit explains planned work. It must never be a way to hide anything."""

import json
import time

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from backend.device import GENESIS, DeviceStore
from backend.main import app
from backend.sim import SIM_ID
from backend.visits import VisitRequest, busiest_week_hours
from tools.test_sender import build

COLD = {"TT_101": 30.0, "TT_102": 35.0}


class Box:
    def __init__(self):
        self.store = DeviceStore(":memory:")
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.store.register("B1", self.key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode())
        self.seq, self.prev = 0, GENESIS
        self.now = int(time.time())

    def send(self, at=10, tamper=False, **values):
        """One signed record `at` seconds from now; values are in engineering units, None = no current."""
        p = json.loads(build("B1", self.seq + 1, self.prev, self.key)[0])
        spans = {"PT_101": 25, "TT_101": 350, "TT_102": 500, "LT_101": 100}
        for k, v in values.items():
            p["ma"][k] = 0.0 if v is None else 4 + v / spans[k] * 16
        p["ts"], p["tamper_switch"] = self.now + at, tamper
        raw = json.dumps(p, separators=(",", ":"))
        self.prev = self.store.ingest(raw, self.key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())["hash"]
        self.seq += 1

    def visit(self, reason="maintenance", **more):
        return self.store.add_visit("B1", VisitRequest(name="A. Kumar", reason=reason, **more))

    def summary(self):
        return self.store.summary("B1")


def codes(entries):
    return {e["code"] for e in entries}


def test_work_inside_a_visit_is_listed_not_counted_and_nothing_is_hidden():
    box = Box()
    box.send(at=0)
    box.visit()
    box.send(tamper=True, PT_101=None, **COLD)
    s = box.summary()
    assert s["status"] == "SERVICE_EVENTS_TO_REVIEW" and not s["exceptions"]
    assert codes(s["service_events"]) == {"ENCLOSURE_TAMPER", "OPEN_LOOP"}
    assert codes(s["visits"][0]["events"]) == codes(s["service_events"])
    assert [a["service"] for a in box.store.latest("B1")["alarms"]] == [1, 1]


def test_a_late_entry_does_not_excuse_earlier_alarms():
    box = Box()
    box.send(at=0, tamper=True)
    box.visit(start=box.now - 3600)
    s = box.summary()
    assert s["status"] == "NEEDS_INSPECTION" and codes(s["exceptions"]) == {"ENCLOSURE_TAMPER"}
    assert s["visits"][0]["late"] and not s["visits"][0]["events"]


def test_a_backlog_measured_before_the_visit_still_counts():
    box = Box()
    box.send(at=-600)
    box.visit()
    box.send(at=-300, tamper=True)  # arrives after the entry, measured before it
    assert box.summary()["status"] == "NEEDS_INSPECTION"


def test_the_window_expires():
    box = Box()
    box.visit(hours=1)
    box.send(at=3700, tamper=True)
    assert box.summary()["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("values", [
    {"LT_101": 10.0},                                   # low water, steam hot
    {"LT_101": 10.0, "TT_101": None},                   # temperature cannot prove it is cold
    {"LT_101": 10.0, "TT_101": 30.0, "TT_102": 224.0},  # still firing
    {"PT_101": 15.6, "TT_101": 203.6},                  # over pressure while hot
])
@pytest.mark.parametrize("reason", ["maintenance", "hydraulic_test"])
def test_dangerous_states_count_even_during_a_visit(values, reason):
    box = Box()
    box.visit(reason)
    box.send(**values)
    s = box.summary()
    assert s["status"] == "NEEDS_INSPECTION"
    assert codes(s["exceptions"]) & {"LOW_WATER", "OVERPRESSURE"}


def test_cold_drain_is_excused_and_only_a_hydraulic_test_excuses_pressure():
    for reason, status in [("cleaning", "NEEDS_INSPECTION"), ("hydraulic_test", "SERVICE_EVENTS_TO_REVIEW")]:
        box = Box()
        box.visit(reason)
        box.send(PT_101=0.0, LT_101=5.0, **COLD)  # drained
        assert box.summary()["status"] == "SERVICE_EVENTS_TO_REVIEW"
        box.send(PT_101=20.0, **COLD)
        s = box.summary()
        assert s["status"] == status
    assert codes(s["service_events"]) == {"LOW_WATER", "OVERPRESSURE", "PRESSURE_TEMPERATURE_MISMATCH"}


def test_switched_off_inside_a_visit_but_missing_records_always_count():
    box = Box()
    box.visit()
    box.send(at=10, PT_101=0.0, **COLD)
    box.send(at=3000, PT_101=0.0, **COLD)
    s = box.summary()
    assert s["status"] == "SERVICE_EVENTS_TO_REVIEW" and s["visits"][0]["silences"] == 1
    box.seq += 1  # a record number goes missing
    box.send(at=3010, PT_101=0.0, **COLD)
    assert box.summary()["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("values", [
    {"PT_101": None, "LT_101": None},                    # pulled with the boiler hot
    {"PT_101": None, "TT_101": None, "LT_101": None},
    {"LT_101": None, "TT_101": 30.0, "TT_102": 35.0},    # cold reading, but 11 bar on the gauge
    {"PT_101": None, "LT_101": None, "TT_101": 40.0, "TT_102": None},  # flue pulled: not proven cold
])
def test_losing_the_safety_sensors_of_a_hot_boiler_counts(values):
    box = Box()
    box.visit()
    box.send(**values)
    s = box.summary()
    assert s["status"] == "NEEDS_INSPECTION" and "OPEN_LOOP" in codes(s["exceptions"])


@pytest.mark.parametrize("before,after", [({}, {}), ({}, {"PT_101": 0.0, **COLD}), ({"PT_101": 0.0, **COLD}, {})])
def test_switched_off_while_hot_counts(before, after):
    box = Box()
    box.visit()
    box.send(at=10, **before)
    box.send(at=3000, **after)
    assert box.summary()["status"] == "NEEDS_INSPECTION"


def test_heavy_visit_use_needs_inspection():
    box = Box()
    for days_ago in (3, 2):
        box.visit(hours=24, start=box.now - days_ago * 86400)
    box.send(at=0)
    assert not box.summary()["heavy_visit_use"]  # logged late: that time covered nothing
    box.store.db.execute("DELETE FROM visits")
    box.store.db.execute("DELETE FROM visit_tips")
    day = 86400
    old = [{"n": n, "after_seq": 0, "altered": False, "start": n * day, "logged_at": 0, "end": n * day + 13 * 3600} for n in (1, 2)]
    assert busiest_week_hours(old, 10 * day) == 26 and busiest_week_hours(old[:1], 10 * day) == 13
    real = box.store.visits
    box.store.visits = lambda b: (old, real(b)[1])
    assert box.summary()["status"] == "NEEDS_INSPECTION"


def test_switched_off_before_the_visit_counts():
    box = Box()
    box.send(at=-3000)
    box.visit()
    box.send(at=10)
    assert box.summary()["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("sql", [
    "UPDATE visits SET body = replace(body, 'A. Kumar', 'B. Singh')",
    "UPDATE visits SET body = 'junk'",
    "DELETE FROM visits WHERE n = 1",
    "DELETE FROM visits WHERE n = 2",
])
def test_an_edited_or_removed_visit_is_reported(sql):
    box = Box()
    box.visit()
    box.send(tamper=True)
    box.visit(start=box.now + 86400)
    assert box.summary()["audit"]["visit_log"]["ok"]
    box.store.db.execute(sql)
    s = box.summary()
    assert not s["audit"]["visit_log"]["ok"] and s["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("bad", [
    {"name": " "}, {"reason": "accident"}, {"hours": 25}, {"hours": 0}, {"hours": float("nan")},
    {"start": 10**20}, {"name": "\ud800x"},
])
def test_bad_entries_are_refused(bad):
    box = Box()
    with pytest.raises(ValueError):
        box.store.add_visit("B1", VisitRequest.model_construct(
            **{"name": "A. Kumar", "reason": "repair", "details": "", "start": None, "hours": 4, **bad}))


def test_overlapping_visits_are_refused():
    box = Box()
    box.visit()
    with pytest.raises(ValueError):
        box.visit()


def test_demo_boiler_takes_a_visit_over_the_api():
    client = TestClient(app)
    client.post("/api/sim/reset")
    url = f"/api/sim/{SIM_ID}/visits"
    assert client.post(url, json={"name": "", "reason": "repair"}).status_code == 422
    assert client.post(url, json={"name": "A. Kumar", "reason": "repair"}).status_code == 200
    assert client.post("/api/sim/OTHER/visits", json={"name": "A. Kumar", "reason": "repair"}).status_code == 404
    client.post("/api/sim/scenario/coldwork")
    assert client.get(f"/api/sim/{SIM_ID}/summary").json()["status"] == "SERVICE_EVENTS_TO_REVIEW"
    client.post("/api/sim/scenario/wirecut")  # hot boiler
    assert client.get(f"/api/sim/{SIM_ID}/summary").json()["status"] == "NEEDS_INSPECTION"
    client.post("/api/sim/reset")

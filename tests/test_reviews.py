"""A review is written beside an alarm. It must never remove one, or excuse tampering."""

import time

import pytest
from fastapi.testclient import TestClient

from backend import device
from backend.main import app
from backend.reviews import ReviewRequest
from backend.sim import SIM_ID
from tests.test_visits import COLD, Box


def review(box, target, outcome="false_alarm", upto=None):
    return box.store.add_review("B1", ReviewRequest(
        target=target, upto=box.seq if upto is None else upto, outcome=outcome,
        name="S. Iyer", note="checked on site"))


def test_a_review_closes_what_was_seen_and_nothing_later():
    box = Box()
    box.send(at=0, tamper=True)
    assert box.summary()["status"] == "NEEDS_INSPECTION"
    review(box, "ENCLOSURE_TAMPER")
    s = box.summary()
    assert s["status"] == "REVIEWED_NOTHING_OPEN" and not s["exceptions"]
    assert s["reviewed"][0]["records"] == 1 and s["reviews"][0]["note"] == "checked on site"
    latest = box.store.latest("B1")["alarms"][0]
    assert latest["code"] == "ENCLOSURE_TAMPER" and latest["review"] == "false_alarm"  # still there
    box.send(at=10, tamper=True)
    s = box.summary()
    assert s["status"] == "NEEDS_INSPECTION" and s["exceptions"][0]["records"] == 1


def test_one_kind_at_a_time_and_follow_up_keeps_it_open():
    box = Box()
    box.send(at=0, tamper=True, PT_101=None)
    review(box, "ENCLOSURE_TAMPER")
    assert box.summary()["status"] == "NEEDS_INSPECTION"
    review(box, "OPEN_LOOP", "follow_up")
    s = box.summary()
    assert s["status"] == "NEEDS_INSPECTION" and s["exceptions"][0]["follow_up"]
    review(box, "OPEN_LOOP", "accepted")
    assert box.summary()["status"] == "REVIEWED_NOTHING_OPEN"
    review(box, "OPEN_LOOP", "follow_up")  # reopened
    assert box.summary()["status"] == "NEEDS_INSPECTION"


def test_a_later_review_does_not_relabel_an_earlier_decision():
    box = Box()
    box.send(at=0, tamper=True)
    review(box, "ENCLOSURE_TAMPER", "accepted")
    box.send(at=10, tamper=True)
    review(box, "ENCLOSURE_TAMPER", "false_alarm")
    assert [e["review"] for e in box.summary()["reviewed"]] == [1, 2]


def test_service_events_and_silences_can_be_reviewed():
    box = Box()
    box.visit()
    box.send(at=10, PT_101=None, **COLD)
    box.send(at=3000, PT_101=0.0, **COLD)
    assert box.summary()["status"] == "SERVICE_EVENTS_TO_REVIEW"
    review(box, "OPEN_LOOP", "accepted")
    assert box.summary()["status"] == "SERVICE_EVENTS_TO_REVIEW"  # the silence is still open
    review(box, "SILENCE", "accepted")
    s = box.summary()
    assert s["status"] == "REVIEWED_NOTHING_OPEN" and s["audit"]["silences"][0]["review"] == "accepted"


@pytest.mark.parametrize("damage", [
    "UPDATE records SET raw = replace(raw, '\"ts\":', '\"ts\": ') WHERE seq = 1",
    "DELETE FROM records WHERE seq = 2",
])
def test_tampered_records_cannot_be_reviewed_away(damage):
    box = Box()
    for at in (0, 10, 20):
        box.send(at=at, tamper=True)
    box.store.db.execute(damage)
    review(box, "ENCLOSURE_TAMPER")
    assert box.summary()["status"] == "NEEDS_INSPECTION"
    with pytest.raises(ValueError):
        review(box, "RECORD_ALTERED")


@pytest.mark.parametrize("sql", [
    "UPDATE reviews SET body = replace(body, 'S. Iyer', 'X. Y')",
    "DELETE FROM reviews",
])
def test_an_edited_or_removed_review_is_reported(sql):
    box = Box()
    box.send(at=0, tamper=True)
    review(box, "ENCLOSURE_TAMPER")
    box.store.db.execute(sql)
    s = box.summary()
    assert not s["audit"]["review_log"]["ok"] and s["status"] == "NEEDS_INSPECTION" and s["exceptions"]


@pytest.mark.parametrize("bad", [{"upto": 2}, {"upto": 0}, {"name": " "}, {"note": "ok"}, {"outcome": "delete"}])
def test_bad_reviews_are_refused(bad):
    box = Box()
    box.send(at=0, tamper=True)
    with pytest.raises(ValueError):
        box.store.add_review("B1", ReviewRequest(**{
            "target": "ENCLOSURE_TAMPER", "upto": 1, "outcome": "accepted", "name": "S. Iyer",
            "note": "checked", **bad}))


def test_real_devices_need_the_inspector_code(monkeypatch):
    box = Box()
    box.send(at=0, tamper=True)
    monkeypatch.setattr(device, "_store", box.store)
    monkeypatch.setattr(device, "_wrong_code_at", float("-inf"))
    monkeypatch.delenv("TAPASSHIELD_INSPECTOR_CODE", raising=False)
    client = TestClient(app)
    body = {"target": "ENCLOSURE_TAMPER", "upto": 1, "outcome": "false_alarm", "name": "S. Iyer",
            "note": "loose lid", "code": ""}
    post = lambda code: client.post("/api/device/B1/reviews", json={**body, "code": code}).status_code
    assert post("") == 403  # off until the server has a code
    monkeypatch.setenv("TAPASSHIELD_INSPECTOR_CODE", "correct horse")
    assert post("wrong one") == 403
    assert post("correct horse") == 429  # guessing is slowed
    monkeypatch.setattr(device, "_wrong_code_at", time.monotonic() - 5)
    assert post("correct horse") == 200
    assert box.summary()["status"] == "REVIEWED_NOTHING_OPEN"


def test_demo_boiler_review_needs_no_code():
    client = TestClient(app)
    client.post("/api/sim/reset")
    client.post("/api/sim/scenario/wirecut")
    base = f"/api/sim/{SIM_ID}"
    item = client.get(f"{base}/summary").json()["exceptions"][0]
    client.post("/api/sim/scenario/normal")
    assert client.post(f"{base}/reviews", json={
        "target": item["code"], "upto": item["last_seq"], "outcome": "false_alarm",
        "name": "S. Iyer", "note": "demo"}).status_code == 422  # reason too short
    assert client.post(f"{base}/reviews", json={
        "target": item["code"], "upto": item["last_seq"], "outcome": "false_alarm",
        "name": "S. Iyer", "note": "loose terminal"}).status_code == 200
    assert client.get(f"{base}/summary").json()["status"] == "REVIEWED_NOTHING_OPEN"
    client.post("/api/sim/reset")

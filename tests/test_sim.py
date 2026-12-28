"""The website's demo boiler must go through the same checks as a real device."""

from fastapi.testclient import TestClient

from backend.main import app
from backend.sim import SIM_ID, sim


def _summary(client):
    return client.get(f"/api/sim/{SIM_ID}/summary").json()


def test_demo_boiler_scenarios():
    client = TestClient(app)
    client.post("/api/sim/reset")
    assert _summary(client)["status"] == "NO_EXCEPTIONS_RECORDED"

    for name, code in [("overpressure", "OVERPRESSURE"), ("wirecut", "OPEN_LOOP"),
                       ("fake", "PRESSURE_TEMPERATURE_MISMATCH")]:
        assert client.post(f"/api/sim/scenario/{name}").status_code == 200
        latest = client.get(f"/api/sim/{SIM_ID}/latest").json()["latest"]
        assert code in [a["code"] for a in latest["alarms"]]

    seq = client.post("/api/sim/scenario/edit-log").json()["edited_seq"]
    summary = _summary(client)
    assert [a["seq"] for a in summary["audit"]["altered"]] == [seq]
    assert client.post("/api/sim/scenario/nope").status_code == 404
    assert client.get("/api/sim/OTHER/latest").status_code == 404
    client.post("/api/sim/reset")
    assert sim.mode == "normal" and _summary(client)["audit"]["altered"] == []


def test_demo_readings_move_but_keep_their_story():
    from backend.device import analyse
    from backend.sim import _ma, readings

    expected = {"normal": set(), "overpressure": {"OVERPRESSURE", "LOW_WATER"}, "wirecut": {"OPEN_LOOP"},
                "fake": {"PRESSURE_TEMPERATURE_MISMATCH", "STEAM_TEMPERATURE_ABOVE_RATING"}}
    for mode, codes in expected.items():
        for t in range(0, 3600, 2):
            ma = {k: 0.0 if v is None else _ma(k, v) for k, v in readings(mode, t).items()}
            assert {a["code"] for a in analyse({"ma": ma})["alarms"]} == codes, (mode, t)
    assert len({round(readings("normal", t)["TT_102"]) for t in range(0, 90, 2)}) > 5

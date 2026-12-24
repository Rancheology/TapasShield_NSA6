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

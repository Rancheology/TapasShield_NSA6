import json
import shutil
import subprocess
import threading
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from backend.device import GENESIS, DeviceStore, Rejected, analyse
from tools.test_sender import build

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def setup():
    store = DeviceStore(":memory:")
    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    store.register("B1", pem)
    return store, key


def send(store, key, seq, prev, fault=None, boiler="B1"):
    return store.ingest(*build(boiler, seq, prev, key, fault))


def test_chain_resend_and_conflict(setup):
    store, key = setup
    raw, sig = build("B1", 1, GENESIS, key)
    first = store.ingest(raw, sig)
    assert first["chain_ok"]
    assert store.ingest(raw, sig)["status"] == "duplicate"
    with pytest.raises(Rejected) as e:
        send(store, key, 1, GENESIS, "open")
    assert e.value.status == 409
    assert send(store, key, 2, first["hash"])["chain_ok"]
    assert store.summary("B1")["status"] == "NO_EXCEPTIONS_RECORDED"
    assert not send(store, key, 5, first["hash"])["chain_ok"]  # records were lost
    assert store.audit("B1")["gaps"] and store.summary("B1")["status"] == "NEEDS_INSPECTION"


def test_rejects_unknown_forged_and_junk(setup):
    store, key = setup
    other = ec.generate_private_key(ec.SECP256R1())
    for args, status in [(build("B2", 1, GENESIS, key), 403), (build("B1", 1, GENESIS, other), 403),
                         (("{}", "00"), 422)]:
        with pytest.raises(Rejected) as e:
            store.ingest(*args)
        assert e.value.status == status


def test_faults_have_no_value_and_are_not_forgotten(setup):
    store, key = setup
    a = send(store, key, 1, GENESIS, "overpressure")
    b = send(store, key, 2, a["hash"], "open")
    send(store, key, 3, b["hash"])  # back to normal
    assert store.records("B1")[1]["channels"]["PT_101"]["value"] is None
    summary = store.summary("B1")
    assert summary["status"] == "NEEDS_INSPECTION"
    assert {"OVERPRESSURE", "OPEN_LOOP"} <= {x["code"] for x in summary["exceptions"]}


def chain(store, key, *records):
    """records: (ts, fault) pairs, sent as one unbroken chain."""
    prev = GENESIS
    for seq, (ts, fault) in enumerate(records, 1):
        raw, _ = build("B1", seq, prev, key, fault)
        raw = json.dumps({**json.loads(raw), "ts": ts}, separators=(",", ":"))
        prev = store.ingest(raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())["hash"]


def test_silence_and_deleted_newest_rows_are_reported(setup):
    store, key = setup
    chain(store, key, (1000, None), (1010, None), (0, None), (1030, None))
    assert store.summary("B1")["status"] == "NO_EXCEPTIONS_RECORDED"
    store.db.execute("DELETE FROM records WHERE seq=4")
    audit = store.summary("B1")["audit"]
    assert audit["newest_removed"] == 1 and not audit["intact"]


def test_unit_switched_off_is_reported(setup):
    store, key = setup
    chain(store, key, (1000, None), (5000, None))
    summary = store.summary("B1")
    assert summary["audit"]["silences"][0]["to_ts"] == 5000 and summary["status"] == "NEEDS_INSPECTION"


def test_altered_record_shows_no_values(setup):
    store, key = setup
    chain(store, key, (1000, "overpressure"))
    assert store.latest("B1")["channels"]["PT_101"]["value"] > 15  # now cached
    for junk in ("replace(raw, '13.984', '11.68')", "'not json'"):
        assert store.db.execute(f"UPDATE records SET raw={junk}").rowcount == 1
        view = store.latest("B1")
        assert view["altered"] and view["channels"] == {}
        assert store.summary("B1")["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("bar", [0.0, 0.9, 15.0])
def test_faked_pressure_with_hot_steam_alarms(bar):
    ma = {"PT_101": 4 + bar / 25 * 16, "TT_101": 4 + 207 / 350 * 16}
    assert "STEAM_TEMPERATURE_ABOVE_RATING" in [a["code"] for a in analyse({"ma": ma})["alarms"]]


def test_cold_boiler_is_not_a_mismatch():
    codes = [a["code"] for a in analyse({"ma": {"PT_101": 4.0, "TT_101": 4 + 25 / 350 * 16}})["alarms"]]
    assert "PRESSURE_TEMPERATURE_MISMATCH" not in codes


def test_reads_while_writing_do_not_fail(setup):
    store, key = setup
    errors = []

    def read():
        for _ in range(300):
            try:
                assert store.devices() == ["B1"] and store._key("B1")
                store.latest("B1")
            except Exception as e:
                errors.append(e)

    threads = [threading.Thread(target=read) for _ in range(4)]
    for thread in threads:
        thread.start()
    chain(store, key, *[(1000 + i * 10, None) for i in range(100)])
    for thread in threads:
        thread.join()
    assert not errors


def test_demo_boiler_id_cannot_be_registered(setup):
    store, key = setup
    pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    with pytest.raises(ValueError):
        store.register("DEMO-BOILER-01", pem)


def test_audit_catches_database_edit(setup):
    store, key = setup
    send(store, key, 1, GENESIS, "overpressure")
    store.db.execute("UPDATE records SET raw=replace(raw, '\"ts\":', '\"ts\": ') WHERE seq=1")
    assert store.audit("B1")["altered"][0]["seq"] == 1


@pytest.mark.skipif(not shutil.which("g++"), reason="needs a C++ compiler")
def test_firmware_record_is_accepted_by_server(setup, tmp_path):
    """Compiles the firmware's own record builder and feeds its output to the server."""
    store, key = setup
    src = tmp_path / "t.cpp"
    src.write_text("""
#include <assert.h>
#include <stdio.h>
#include "record.h"
int main() {
    assert(fabsf(countsToMa(14016) - 11.68f) < 0.01f);
    float ma[CHANNELS] = {0, 12.6f, 11.1f, 15.2f, 10.7f, NAN, 6.7f};
    assert(!loopOk(ma[0]) && !loopOk(ma[5]) && loopOk(ma[1]));
    assert(faultBits(ma, false, 15) == ((1u << 0) | (1u << 5)));
    float hot[CHANNELS] = {12, 12, 12, 12, 12, 12, 12};  // 12.5 bar
    assert((faultBits(hot, false, 10.5f) & 128) && !(faultBits(hot, false, 15) & 128));
    assert(isTampered(1) && !isTampered(0));
    assert(faultBits(ma, false, 15, 0x7F & ~(1 << 5)) == (1u << 0));  // unfitted input is not a fault
    unsigned seen = 0;
    assert(shouldRecord(0, true, seen) && !shouldRecord(0, false, seen));
    assert(shouldRecord(128, false, seen));                                     // fault appears: at once
    assert(!shouldRecord(0, false, seen) && !shouldRecord(128, false, seen));  // chatter: not again
    assert(shouldRecord(128, true, seen) && !shouldRecord(128, false, seen));
    assert(canAppend("a\\nb\\n", 50) && !canAppend("a\\nb\\n", 2) && !canAppend("a\\nhalf", 50) && !canAppend("", 50));
    fputs(buildRecord("B1", 1, std::string(64, '0'), 0, false, ma, 15).c_str(), stdout);
}
""")
    exe = tmp_path / "t.exe"
    subprocess.run(["g++", "-std=c++17", "-static", "-I", str(ROOT / "firmware" / "include"), str(src),
                    "-o", str(exe)], check=True)
    raw = subprocess.run([str(exe)], capture_output=True, text=True, check=True).stdout
    assert json.loads(raw)["ma"]["LT_101"] is None
    store.ingest(raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())
    channels = store.latest("B1")["channels"]
    assert channels["PT_101"]["state"] == "open_loop" and channels["LT_101"]["state"] == "no_data"
    assert channels["TT_101"]["value"] == pytest.approx(188.1, abs=0.3)


def test_sender_overpressure_is_15_6_bar_and_not_called_spoofing(setup):
    store, key = setup
    send(store, key, 1, GENESIS, "overpressure")
    view = store.latest("B1")
    assert view["channels"]["PT_101"]["value"] == pytest.approx(15.6, abs=0.01)
    assert [a["code"] for a in view["alarms"]] == ["OVERPRESSURE"]


def test_rated_pressure_is_per_boiler(setup):
    store, _ = setup
    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    store.register("SMALL", pem, 10.5)
    with pytest.raises(ValueError):
        store.register("SMALL", pem, 15.0)  # raising it would hide past violations
    a = store.ingest(*build("SMALL", 1, GENESIS, key, rated=10.5))  # normal sender runs at 12 bar
    codes = {x["code"] for x in store.latest("SMALL")["alarms"]}
    assert "OVERPRESSURE" in codes and "RATING_MISMATCH" not in codes
    store.ingest(*build("SMALL", 2, a["hash"], key, rated=15.0))
    assert "RATING_MISMATCH" in {x["code"] for x in store.latest("SMALL")["alarms"]}


@pytest.mark.parametrize("field,value", [("rated_bar", 10**400), ("rated_bar", 25), ("rated_bar", 0),
                                         ("seq", 10**30), ("ts", 10**400), ("ma", {"PT_101": 10**400})])
def test_absurd_signed_numbers_are_rejected(setup, field, value):
    store, key = setup
    raw, _ = build("B1", 1, GENESIS, key)
    raw = json.dumps({**json.loads(raw), field: value})
    with pytest.raises(Rejected) as e:
        store.ingest(raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())
    assert e.value.status == 422
    assert store.summary("B1")["status"] == "NO_DATA"


def test_rerate_is_recorded_and_does_not_rejudge_old_records(setup):
    store, key = setup
    a = send(store, key, 1, GENESIS)  # 12 bar, judged at 15
    store.rerate("B1", 10.5)
    store.ingest(*build("B1", 2, a["hash"], key, rated=10.5))
    new, old = store.records("B1")
    assert "OVERPRESSURE" in [x["code"] for x in new["alarms"]] and old["alarms"] == []
    summary = store.summary("B1")
    assert summary["audit"]["intact"]
    change = summary["audit"]["rating_changes"][0]
    assert (change["old_bar"], change["new_bar"], change["after_seq"]) == (15.0, 10.5, 1) and change["at"]


def test_all_rows_deleted_is_not_no_data(setup):
    store, key = setup
    send(store, key, 1, GENESIS)
    store.db.execute("DELETE FROM records")
    assert store.summary("B1")["status"] == "NEEDS_INSPECTION"


@pytest.mark.parametrize("extra", ['"source":1e999', '"source":"\\ud800"', '"tamper_switch":1e999', '"seq":true',
                                   '"rated_bar":true', '"note":1e999', '"ma":{"XX":1}', '"prev_hash":[1]'])
def test_wrong_types_in_a_signed_record_are_rejected(setup, extra):
    store, key = setup
    raw, _ = build("B1", 1, GENESIS, key)
    raw = raw[:-1] + "," + extra + "}"  # a repeated key overrides the earlier one
    with pytest.raises(Rejected) as e:
        store.ingest(raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())
    assert e.value.status == 422


def test_offline_boiler_does_not_read_as_fine(setup):
    store, key = setup
    send(store, key, 1, GENESIS)
    assert store.summary("B1")["silent_since"] is None
    store.db.execute("UPDATE records SET received_at = received_at - 120")
    summary = store.summary("B1")
    assert summary["status"] == "NO_DATA_ARRIVING" and summary["silent_since"]


def test_unfitted_input_is_allowed_but_a_device_cannot_hide_a_broken_one(setup):
    store, key = setup
    pem = key.public_key().public_bytes(serialization.Encoding.PEM,
                                        serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    store.register("B2", pem, 15, 63)  # no O2 analyser

    def send_without_o2(boiler):
        p = json.loads(build(boiler, 1, GENESIS, key, None)[0])
        p["fitted"], p["ma"]["AT_102"] = 63, 0.0
        raw = json.dumps(p, separators=(",", ":"))
        store.ingest(raw, key.sign(raw.encode(), ec.ECDSA(hashes.SHA256())).hex())

    send_without_o2("B2")
    view = store.latest("B2")
    assert view["channels"]["AT_102"]["state"] == "not_fitted" and not view["alarms"]
    assert store.summary("B2")["audit"]["not_fitted"] == ["AT_102"]
    send_without_o2("B1")  # B1 is registered with all seven
    codes = {a["code"] for a in store.latest("B1")["alarms"]}
    assert codes == {"OPEN_LOOP", "FITTED_INPUTS_MISMATCH"}
    with pytest.raises(ValueError):
        store.register("B2", pem, 15, 127)
    with pytest.raises(ValueError):
        store.register("B3", pem, 15, 62)  # pressure must be fitted

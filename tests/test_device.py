import json
import shutil
import subprocess
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from backend.device import GENESIS, DeviceStore, Rejected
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


def test_audit_catches_database_edit(setup):
    store, key = setup
    send(store, key, 1, GENESIS, "overpressure")
    store.db.execute("UPDATE records SET raw=replace(raw, '\"ts\":', '\"ts\": ') WHERE seq=1")
    assert store.audit("B1")["altered"][0]["seq"] == 1


@pytest.mark.skipif(not shutil.which("g++"), reason="needs a C++ compiler")
def test_firmware_record_is_accepted_by_server(setup, tmp_path):
    """Compiles the firmware's own record builder and feeds its output to the server."""
    from cryptography.hazmat.primitives import hashes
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
    assert(faultBits(ma, false) == ((1u << 0) | (1u << 5)));
    fputs(buildRecord("B1", 1, std::string(64, '0'), 0, false, ma).c_str(), stdout);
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

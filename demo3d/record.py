"""Records the demo scenarios from the real firmware (in QEMU) and the real server.

    ../firmware/sim/build.sh
    QEMU=/path/to/qemu-system-xtensa python record.py      # writes src/run.json, about 2 minutes

Each scenario is its own device and server, so the player can show them in any order.
Stand-ins (firmware/sim/sim.h): the sensor converters, Wi-Fi, the tamper switch and the clock.
"""
import json
import os
import sqlite3
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
FW = REPO / "firmware/sim/build/out/fw.ino.merged.bin"
QEMU = os.environ.get("QEMU", "qemu-system-xtensa")
BOILER = "BOILER-001"


def ma(value, lo, hi):
    return round(4 + (value - lo) / (hi - lo) * 16, 3)


HIGH_PT, HIGH_TT = f"@MA 0 {ma(15.6, 0, 25)}", f"@MA 1 {ma(203.6, 0, 350)}"
OK_PT, OK_TT, OK_LT = "@MA 0 11.68", "@MA 1 12.777", "@MA 5 14.4"


class Run:
    def __init__(self, name, port):
        self.url = f"http://127.0.0.1:{port}"
        self.dir = HERE / "build" / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.db = self.dir / "server.db"
        self.db.unlink(missing_ok=True)
        (self.dir / "flash.bin").write_bytes(FW.read_bytes())
        self.env = dict(os.environ, TAPASSHIELD_DB=str(self.db))
        self.events, self.lines, self.lock, self.t0 = [], [], threading.Lock(), None

    def add(self, type_, **data):
        if self.t0 is not None:
            self.events.append({"t": round(time.time() - self.t0, 2), "type": type_, **data})

    def get(self, what):
        return httpx.get(f"{self.url}/api/device/{BOILER}/{what}", timeout=10).json()

    def send(self, line):
        with self.lock:
            self.dev.stdin.write((line + "\n").encode())
            self.dev.stdin.flush()

    def read(self):
        for raw in self.dev.stdout:
            line = raw.decode(errors="replace").strip()
            self.lines.append(line)
            if line.startswith('{"boiler_id"'):  # the device made and signed a record
                self.add("record", body=line)
            elif line.startswith("@POST "):
                _, sig, body = line.split(" ", 2)
                r = httpx.post(self.url + "/api/device/ingest", content=body, headers={"X-Signature": sig}, timeout=2.5)
                self.send(f"@CODE {r.status_code}")
                if r.status_code == 200 and self.t0 is not None:
                    seq = json.loads(body)["seq"]
                    view = next(v for v in self.get("records?limit=500")["records"] if v["seq"] == seq)
                    self.add("stored", seq=seq, sig=sig, body=body, reply=r.json(), view=view,
                             summary=self.get("summary"))

    def wait(self, cond, timeout=40):
        end = time.time() + timeout
        while time.time() < end:
            try:
                if cond():
                    return
            except Exception:
                pass
            time.sleep(0.2)
        raise TimeoutError(f"{self.dir.name}: gave up waiting")

    def start(self):
        self.srv = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "backend.main:app", "--port", self.url.rsplit(":", 1)[1], "--log-level", "warning"],
            cwd=REPO, env=self.env, stdout=open(self.dir / "server.log", "w"), stderr=subprocess.STDOUT)
        self.wait(lambda: httpx.get(self.url + "/api/device").status_code == 200)
        self.dev = subprocess.Popen(
            [QEMU, "-nographic", "-M", "esp32s3", "-drive", f"file={self.dir}/flash.bin,if=mtd,format=raw"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        threading.Thread(target=self.read, daemon=True).start()
        self.wait(lambda: any("END PUBLIC KEY" in l for l in self.lines))
        a = next(i for i, l in enumerate(self.lines) if "BEGIN PUBLIC KEY" in l)
        b = next(i for i, l in enumerate(self.lines) if "END PUBLIC KEY" in l)
        self.pem = "\n".join(self.lines[a:b + 1]) + "\n"
        (self.dir / "device.pem").write_text(self.pem)
        self.send(f"@TIME {int(time.time())}")
        subprocess.run([sys.executable, "-m", "backend.device", "register", BOILER, str(self.dir / "device.pem"), "15"],
                       cwd=REPO, env=self.env, check=True, capture_output=True)
        self.wait(lambda: self.get("latest")["latest"]["seq"] >= 2)
        time.sleep(1)
        self.t0 = time.time()
        last = self.get("records?limit=1")["records"][0]
        self.first = {"view": last, "summary": self.get("summary")}

    def stimulus(self, label, *cmds):
        self.add("stimulus", label=label, cmds=list(cmds))
        for c in cmds:
            self.send(c)

    def until_alarm(self, code):
        self.wait(lambda: any(e["type"] == "stored" and code in {a["code"] for a in e["view"]["alarms"]} for e in self.events))

    def healthy_again(self):
        n = len(self.events)
        self.wait(lambda: any(e["type"] == "stored" and not e["view"]["alarms"] for e in self.events[n:]))

    def stop(self):
        self.dev.kill()
        self.srv.terminate()


def normal(r):
    time.sleep(22)


def wire(r):
    time.sleep(3)
    r.stimulus("Cable to pressure sensor PT-101 is cut", "@MA 0 0")
    r.until_alarm("OPEN_LOOP")
    time.sleep(9)
    r.stimulus("Cable repaired", OK_PT)
    r.healthy_again()


def overpressure(r):
    time.sleep(3)
    r.stimulus("Steam pressure rises to 15.6 bar", HIGH_PT, HIGH_TT)
    r.until_alarm("OVERPRESSURE")
    time.sleep(9)
    r.stimulus("Pressure brought back to 12 bar", OK_PT, OK_TT)
    r.healthy_again()


def lowwater(r):
    time.sleep(3)
    r.stimulus("Drum water level falls to 18 %", f"@MA 5 {ma(18, 0, 100)}")
    r.until_alarm("LOW_WATER")
    time.sleep(9)
    r.stimulus("Water level restored", OK_LT)
    r.healthy_again()


def outage(r):
    time.sleep(3)
    r.stimulus("Network goes down", "@NET 0")
    time.sleep(8)
    r.stimulus("While offline, pressure rises to 15.6 bar", HIGH_PT, HIGH_TT)
    time.sleep(12)
    r.stimulus("Pressure back to 12 bar", OK_PT, OK_TT)
    # the server itself says when a unit has gone quiet (after 60 s); wait for it and keep its answer
    r.wait(lambda: r.get("summary")["status"] == "NO_DATA_ARRIVING", timeout=90)
    summary = r.get("summary")
    r.add("silent", summary=summary, after_s=round(time.time() - summary["silent_since"]))
    time.sleep(6)
    made = lambda: max(json.loads(e["body"])["seq"] for e in r.events if e["type"] == "record")
    r.stimulus("Network is back", "@NET 1")
    r.wait(lambda: r.get("latest")["latest"]["seq"] >= made())
    time.sleep(3)


def edit(r):
    time.sleep(2)
    r.stimulus("Steam pressure rises to 15.6 bar", HIGH_PT, HIGH_TT)
    r.until_alarm("OVERPRESSURE")
    time.sleep(3)
    r.stimulus("Pressure brought back to 12 bar", OK_PT, OK_TT)
    r.healthy_again()
    time.sleep(2)
    hit = next(e for e in r.events if e["type"] == "stored" and "OVERPRESSURE" in {a["code"] for a in e["view"]["alarms"]})
    old = f'"PT_101":{json.loads(hit["body"], parse_float=str)["ma"]["PT_101"]}'
    new = f'"PT_101":{ma(12, 0, 25):.4f}'
    edited = hit["body"].replace(old, new)
    assert edited != hit["body"]
    r.add("stimulus", label=f"Someone edits record {hit['seq']} on the server to read 12 bar", cmds=[])
    with sqlite3.connect(r.db) as db:  # straight into the database, as a person with access to the server could
        db.execute("UPDATE records SET raw=? WHERE boiler_id=? AND seq=?", (edited, BOILER, hit["seq"]))
    view = next(v for v in r.get("records?limit=500")["records"] if v["seq"] == hit["seq"])
    r.add("audit", seq=hit["seq"], original=hit["body"], edited=edited, sig=hit["sig"], view=view,
          summary=r.get("summary"))


SCENARIOS = [("normal", "Normal running", normal), ("wire", "Sensor cable cut", wire),
             ("overpressure", "Overpressure", overpressure), ("lowwater", "Low water", lowwater),
             ("outage", "Network outage", outage), ("edit", "Record edited", edit)]


def record(item):
    i, (name, title, script) = item
    r = Run(name, 8400 + i)
    try:
        r.start()
        script(r)
        time.sleep(2)
        print(f"{name}: {len(r.events)} events", flush=True)
        return {"id": name, "title": title, "pem": r.pem, "first": r.first, "events": r.events}
    finally:
        r.stop()


if __name__ == "__main__":
    with ThreadPoolExecutor(3) as pool:
        runs = list(pool.map(record, enumerate(SCENARIOS)))
    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=REPO, capture_output=True, text=True).stdout.strip()
    (HERE / "src").mkdir(exist_ok=True)
    (HERE / "src/run.json").write_text(json.dumps({"boiler": BOILER, "commit": commit, "recorded": time.strftime("%Y-%m-%d"),
                                                   "scenarios": runs}, separators=(",", ":")))
    print("wrote src/run.json")

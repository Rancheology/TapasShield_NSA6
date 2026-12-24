"""Runs the firmware in Espressif QEMU and relays its HTTP posts to a local TapasShield server."""
import os, subprocess, sys, threading, time, re, json, signal
from pathlib import Path
import httpx

SIM = Path(__file__).resolve().parent
REPO = SIM.parent.parent
ROOT = SIM / "build"          # scratch: flash image, database, logs
QEMU = os.environ.get("QEMU", "qemu-system-xtensa")
URL = "http://127.0.0.1:8321"
BOILER = "BOILER-001"
RATED = 15.0
ENV = dict(os.environ, TAPASSHIELD_DB=str(ROOT / "simdata.db"))
PY = sys.executable
ROOT.mkdir(exist_ok=True)
all_codes = set()
results, log = [], open(ROOT / "run.log", "w")

class Device:
    def __init__(self):
        self.p = subprocess.Popen([QEMU, "-nographic", "-M", "esp32s3",
            "-drive", f"file={ROOT}/flash.bin,if=mtd,format=raw"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT)
        self.lines, self.posts, self.lock = [], [], threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()
    def send(self, s):
        with self.lock:
            try: self.p.stdin.write((s + "\n").encode()); self.p.stdin.flush()
            except BrokenPipeError: pass
    def _read(self):
        for raw in self.p.stdout:
            line = raw.decode(errors="replace").strip()
            log.write(f"{time.time():.1f} {line}\n"); log.flush()
            self.lines.append(line)
            if line.startswith("@POST "):
                _, sig, body = line.split(" ", 2)
                try:
                    r = httpx.post(URL + "/api/device/ingest", content=body, headers={"X-Signature": sig}, timeout=2)
                    code = r.status_code
                except httpx.HTTPError:
                    code = -1
                all_codes.add(code)
                self.posts.append((code, json.loads(body)["seq"]))
                self.send(f"@CODE {code}")
    def power_off(self):
        self.p.kill(); self.p.wait()
    def pubkey(self):
        wait(lambda: any("END PUBLIC KEY" in l for l in self.lines), 30)
        a = next(i for i, l in enumerate(self.lines) if "BEGIN PUBLIC KEY" in l)
        b = next(i for i, l in enumerate(self.lines) if "END PUBLIC KEY" in l)
        return "\n".join(self.lines[a:b + 1]) + "\n"

def wait(cond, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if cond(): return True
        except Exception: pass
        time.sleep(0.3)
    return False

def get(what): return httpx.get(f"{URL}/api/device/{BOILER}/{what}", params={"limit": 500} if what == "records" else None, timeout=5).json()
def latest(): return get("latest")["latest"]
def codes(): return {(a["code"], a["channel"]) for a in latest()["alarms"]}
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)

def server():
    s = subprocess.Popen([PY, "-m", "uvicorn", "backend.main:app", "--port", "8321", "--log-level", "warning"],
                         cwd=REPO, env=ENV, stdout=open(ROOT / "server.log", "a"), stderr=subprocess.STDOUT)
    assert wait(lambda: httpx.get(URL + "/api/device").status_code == 200, 30), "server did not start"
    return s

MA = lambda v, lo, hi: round(4 + (v - lo) / (hi - lo) * 16, 3)

def tampered(after=0):
    return sorted(r["seq"] for r in get("records")["records"]
                  if r["seq"] > after and any(a["code"] == "ENCLOSURE_TAMPER" for a in r["alarms"]))

def red(d):
    """True if the unit's own red lamp is on."""
    states = [l.split()[2] for l in d.lines if l.startswith("@LED 7 ")]
    return states[-1:] == ["1"]

def main():
    global BOILER
    (ROOT / "simdata.db").unlink(missing_ok=True)
    (ROOT / "flash.bin").write_bytes((ROOT / "out/fw.ino.merged.bin").read_bytes())
    srv = server()
    d = Device()
    try:
        pem = d.pubkey()
        time.sleep(5)
        check("unregistered device is refused (403)", any(c == 403 for c, _ in d.posts), f"codes {sorted({c for c,_ in d.posts})}")
        (ROOT / "device.pem").write_text(pem)
        subprocess.run([PY, "-m", "backend.device", "register", BOILER, str(ROOT / "device.pem"), str(RATED)], cwd=REPO, env=ENV, check=True)
        d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: latest()["seq"] >= 3, 45)
        v = latest(); vals = {k: c["value"] for k, c in v["channels"].items()}
        check("queued records upload after registration, signatures accepted", ok and get("summary")["audit"]["intact"], f"latest seq {v['seq']}")
        check("healthy readings show the expected values with no alarms", not v["alarms"] and abs(vals["PT_101"] - 12) < .05 and abs(vals["LT_101"] - 65) < .1, f"{vals}")

        check("normal start with the lid shut: no tamper record", not tampered(), f"tamper records {tampered()}")

        def fault(name, cmds, expect, undo):
            t = time.time()
            for c in cmds: d.send(c)
            ok = wait(lambda: expect <= codes(), 15)
            check(name, ok, f"{sorted(codes(), key=str)}; on server after {time.time()-t:.1f}s")
            snap = latest()
            for c in undo: d.send(c)
            wait(lambda: not latest()["alarms"], 15)
            return snap

        s = fault("cut pressure wire shows open loop, no value", ["@MA 0 0"], {("OPEN_LOOP", "PT_101")}, ["@MA 0 11.68"])
        check("cut wire is not replaced by a number", s["channels"]["PT_101"]["value"] is None)
        s = fault("missing second ADC shows no data", ["@CHIP 1 0"], {("NO_DATA", "AT_101"), ("NO_DATA", "LT_101"), ("NO_DATA", "AT_102")}, ["@CHIP 1 1"])
        check("first ADC keeps reading while second is missing", s["channels"]["PT_101"]["value"] is not None)
        fault("missing first ADC shows no data", ["@CHIP 0 0"], {("NO_DATA", "PT_101"), ("NO_DATA", "TT_101")}, ["@CHIP 0 1"])
        fault("overpressure (16.8 bar) raises the alarm", [f"@MA 0 {MA(16.8,0,25)}", f"@MA 1 {MA(207,0,350)}"], {("OVERPRESSURE", "PT_101")}, ["@MA 0 11.68", "@MA 1 12.777"])
        fault("low water (18%) raises the alarm", [f"@MA 5 {MA(18,0,100)}"], {("LOW_WATER", "LT_101")}, ["@MA 5 14.4"])
        fault("over-range current (22 mA) is flagged", ["@MA 3 22"], {("OVER_RANGE", "FT_101")}, ["@MA 3 15.2"])
        fault("open lid or cut tamper wire (pin high) is flagged", ["@TAMPER 1"], {("ENCLOSURE_TAMPER", None)}, ["@TAMPER 0"])
        summ = get("summary")
        check("past breaches stay in the summary after readings return to normal",
              summ["status"] == "NEEDS_INSPECTION" and {"OVERPRESSURE", "LOW_WATER", "OPEN_LOOP"} <= {e["code"] for e in summ["exceptions"]}, summ["status"])

        check("matching rating: no RATING_MISMATCH on any record", latest()["channels"] and
              not any(a["code"] == "RATING_MISMATCH" for r in get("records")["records"] for a in r["alarms"]))
        again = subprocess.run([sys.executable, "-m", "backend.device", "register", BOILER, str(ROOT / "device.pem"), "17.5"],
                               cwd=REPO, env=ENV, capture_output=True, text=True)
        check("server refuses to change a registered rating", again.returncode != 0 and "different rated pressure" in again.stderr)

        d.send(f"@MA 0 {MA(14.9,0,25)}"); d.send(f"@MA 1 {MA(200,0,350)}")
        ok = wait(lambda: latest()["channels"]["PT_101"]["value"] > 14.8, 15)
        check("14.9 bar on a 15 bar boiler raises nothing", ok and not latest()["alarms"], f"{sorted(codes(), key=str)}")
        time.sleep(11)  # let a timed record pass so the next fault is recorded at once
        s = fault("15.6 bar on a 15 bar boiler raises OVERPRESSURE", [f"@MA 0 {MA(15.6,0,25)}", f"@MA 1 {MA(203.6,0,350)}"],
                  {("OVERPRESSURE", "PT_101")}, ["@MA 0 11.68", "@MA 1 12.777"])
        check("15.6 bar raises only overpressure, value shown correctly",
              {a["code"] for a in s["alarms"]} == {"OVERPRESSURE"} and abs(s["channels"]["PT_101"]["value"] - 15.6) < .02,
              f"{s['channels']['PT_101']['value']} bar, {[a['code'] for a in s['alarms']]}")

        def reflash(image):  # new program, same flash: key, counter and queue stay
            image_bytes = (ROOT / image / "fw.ino.bin").read_bytes()
            f = bytearray((ROOT / "flash.bin").read_bytes())
            f[0x10000:0x10000 + len(image_bytes)] = image_bytes
            (ROOT / "flash.bin").write_bytes(f)

        before = latest()["seq"]
        d.power_off(); reflash("out-wrong"); d = Device(); d.pubkey(); d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: ("RATING_MISMATCH", None) in codes(), 40)
        check("unit built with 17.5 bar, registered as 15: RATING_MISMATCH", ok and latest()["seq"] > before, f"{sorted(codes(), key=str)}")
        time.sleep(11)
        fault("with the wrong rating on the unit, 15.6 bar is still OVERPRESSURE on the server",
              [f"@MA 0 {MA(15.6,0,25)}", f"@MA 1 {MA(203.6,0,350)}"], {("OVERPRESSURE", "PT_101"), ("RATING_MISMATCH", None)}, [])
        d.send("@MA 0 11.68"); d.send("@MA 1 12.777")
        d.power_off(); reflash("out"); d = Device(); d.pubkey(); d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: latest()["seq"] > before and not latest()["alarms"], 40)
        check("two restarts for reflashing: no false tamper", ok and not tampered(before), f"{tampered(before)}")
        check("correct rating restored: live alarm clears", ok, f"{sorted(codes(), key=str)}")
        summ = get("summary")
        check("all seven fitted: no FITTED_INPUTS_MISMATCH on any record so far",
              "FITTED_INPUTS_MISMATCH" not in {e["code"] for e in summ["exceptions"]} and not summ["audit"]["not_fitted"])
        check("the mismatch stays in the summary", "RATING_MISMATCH" in {e["code"] for e in summ["exceptions"]} and summ["status"] == "NEEDS_INSPECTION")

        d.send("@CHIP 0 0"); d.send("@CHIP 1 0")
        ok = wait(lambda: all(c["state"] == "no_data" for c in latest()["channels"].values()), 25)
        check("both ADCs missing: record with all seven values null is accepted", ok)
        d.send("@CHIP 0 1"); d.send("@CHIP 1 1"); time.sleep(11)
        for i in range(7): d.send(f"@MA {i} 40")   # saturates the converter
        ok = wait(lambda: all(c["state"] == "over_range" for c in latest()["channels"].values()), 25)
        check("every input at converter full scale is accepted", ok, f"{latest()['channels']['PT_101']['ma']} mA")
        for i, v in enumerate((11.68, 12.777, 11.168, 15.2, 10.72, 14.4, 6.688)): d.send(f"@MA {i} {v}")
        wait(lambda: not latest()["alarms"], 25)

        start = latest()["seq"]
        d.send("@NET 0"); time.sleep(12)
        d.send("@MA 0 0"); time.sleep(12); d.send(f"@MA 0 {MA(15.6,0,25)}"); d.send(f"@MA 1 {MA(203.6,0,350)}"); time.sleep(12)
        d.send("@MA 0 11.68"); d.send("@MA 1 12.777"); d.send("@TAMPER 1"); time.sleep(12)
        d.send("@CHIP 1 0"); time.sleep(12); d.send("@CHIP 1 1"); d.send("@TAMPER 0"); time.sleep(12)
        d.send("@NET 1")
        ok = wait(lambda: latest()["seq"] >= start + 7 and not latest()["alarms"], 60)
        late = {(a["code"], a["channel"]) for r in get("records")["records"] if r["seq"] > start for a in r["alarms"]}
        check("cut wire, 15.6 bar, tamper and missing ADC recorded offline all arrive late",
              ok and {("OPEN_LOOP", "PT_101"), ("OVERPRESSURE", "PT_101"), ("ENCLOSURE_TAMPER", None), ("NO_DATA", "LT_101")} <= late
              and get("summary")["audit"]["intact"], f"{sorted(late, key=str)}")

        fault("all seven fitted: cut O2 wire raises OPEN_LOOP", ["@MA 6 0"], {("OPEN_LOOP", "AT_102")}, ["@MA 6 6.688"])

        def swap(image, expect):
            nonlocal d
            d.power_off(); reflash(image); d = Device(); d.pubkey(); d.send(f"@TIME {int(time.time())}")
            return wait(lambda: expect <= codes(), 40)

        for image, what, pin, cut, chan, value in (("out-fit63", "O2 analyser", "AT_102", 6, "AT_102", 6.688),
                                                   ("out-fit95", "water level", "LT_101", 5, "LT_101", 14.4)):
            ok = swap(image, {("FITTED_INPUTS_MISMATCH", None)})
            check(f"box says {what} not fitted, server says all seven: FITTED_INPUTS_MISMATCH", ok, f"{sorted(codes(), key=str)}")
            d.send(f"@MA {cut} 0")
            ok = wait(lambda: ("OPEN_LOOP", chan) in codes(), 25)
            check(f"that box cannot excuse a cut {what} wire: server still raises OPEN_LOOP", ok, f"{sorted(codes(), key=str)}")
            d.send(f"@MA {cut} {value}")
        ok = swap("out", set()) and wait(lambda: not latest()["alarms"], 40)
        check("matching list restored: live alarm clears, mismatch stays in summary",
              ok and "FITTED_INPUTS_MISMATCH" in {e["code"] for e in get("summary")["exceptions"]})

        def catch_up(start, timeout=60):
            made = lambda: max(json.loads(l)["seq"] for l in d.lines if l.startswith('{"boiler_id"'))
            return wait(lambda: latest()["seq"] >= made() and latest()["seq"] > start, timeout)

        before = latest()["seq"]
        d.send("@NET 0"); time.sleep(5); d.send("@MA 0 0"); time.sleep(20); d.send("@MA 0 11.68"); time.sleep(20)
        stuck = latest()["seq"]
        d.send("@NET 1")
        ok = catch_up(stuck)
        a = get("summary")["audit"]
        check("Wi-Fi outage: nothing sent while down, everything arrives afterwards, no gaps", stuck <= before + 1 and ok and a["intact"] and latest()["seq"] >= before + 5, f"{before} -> {stuck} during outage -> {latest()['seq']}; gaps {a['gaps']}")

        before = latest()["seq"]
        srv.terminate(); srv.wait(); time.sleep(35); srv = server()
        ok = catch_up(before)
        a = get("summary")["audit"]
        check("server outage: backlog arrives after restart, no gaps", ok and a["intact"], f"{before} -> {latest()['seq']}; gaps {a['gaps']}")

        before = latest()["seq"]
        d.power_off(); d = Device()
        same = d.pubkey() == pem
        check("power cut and reboot keeps the same key", same)
        d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: latest()["seq"] >= before + 2, 40)
        a = get("summary")["audit"]
        check("sequence number and hash chain continue after reboot", ok and a["intact"], f"{before} -> {latest()['seq']}; gaps {a['gaps']}")
        check("restart after a power cut: no false tamper", not tampered(before), f"{tampered(before)}")

        before = latest()["seq"]
        d.send("@NET 0"); time.sleep(32); d.power_off()
        made = max(json.loads(l)["seq"] for l in d.lines if l.startswith('{"boiler_id"'))
        d = Device(); d.pubkey(); d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: latest()["seq"] >= made + 1, 60)
        a = get("summary")["audit"]
        seqs = [r["seq"] for r in get("records")["records"]]
        check("records queued during an outage survive a power cut", ok and a["intact"] and set(range(before, made + 1)) <= set(seqs), f"queued up to {made}, server now {latest()['seq']}; gaps {a['gaps']}")
        a = get("summary")["audit"]
        check("no altered records, gaps, removals or unexplained silences", a["intact"] and not a["silences"], f"silences {a['silences']}")
        check("restart after a power cut while offline: no false tamper", not tampered(before), f"{tampered(before)}")
        refused = [l for l in (ROOT / "run.log").read_text().splitlines() if "upload failed" in l and "(403)" not in l and "(-" not in l]
        accepted = {r["seq"] for r in get("records")["records"]}
        made_all = {json.loads(l.split(" ", 1)[1])["seq"] for l in (ROOT / "run.log").read_text().splitlines() if l.split(" ", 1)[-1].startswith('{"boiler_id"') and l.endswith("}}")}
        check("the server refused no record the firmware made", all_codes - {-1} <= {200, 403} and not refused and made_all <= accepted,
              f"post codes {sorted(all_codes)}, {len(made_all)} made, missing {sorted(made_all - accepted)}")
        rec = sorted(get("records")["records"], key=lambda r: r["seq"])
        zero = [r["seq"] for r in rec if r["ts"] == 0]
        print(f"records {len(rec)}, records with no timestamp {zero}, post codes {sorted({c for c,_ in d.posts})}")

        # A second unit, registered without the oxygen analyser, on blank flash.
        d.power_off(); BOILER = "BOILER-002"
        (ROOT / "flash.bin").write_bytes((ROOT / "out-noo2/fw.ino.merged.bin").read_bytes())
        d = Device(); d.send("@MA 6 0")
        (ROOT / "device2.pem").write_text(d.pubkey())
        subprocess.run([sys.executable, "-m", "backend.device", "register", BOILER, str(ROOT / "device2.pem"), str(RATED), "63"],
                       cwd=REPO, env=ENV, check=True)
        d.send(f"@TIME {int(time.time())}")
        ok = wait(lambda: latest()["seq"] >= 3, 45)
        o2 = latest()["channels"]["AT_102"]
        check("O2 declared not fitted: no alarm, shown as not fitted with no value",
              ok and not latest()["alarms"] and o2["state"] == "not_fitted" and o2["value"] is None, f"{o2['state']}, {sorted(codes(), key=str)}")
        check("O2 not fitted: the unit's own red lamp stays off", not red(d))
        summ = get("summary")
        check("O2 not fitted: summary is clean", summ["status"] == "NO_EXCEPTIONS_RECORDED" and summ["audit"]["not_fitted"] == ["AT_102"], summ["status"])
        for name, idx, chan, value in (("pressure", 0, "PT_101", 11.68), ("water level", 5, "LT_101", 14.4)):
            d.send(f"@MA {idx} 0")
            ok = wait(lambda: ("OPEN_LOOP", chan) in codes() and red(d), 25)
            check(f"O2 not fitted: cut {name} wire still raises its fault, red lamp on", ok, f"{sorted(codes(), key=str)}")
            d.send(f"@MA {idx} {value}")
            wait(lambda: not latest()["alarms"] and not red(d), 25)
        d.send("@CHIP 1 0")
        ok = wait(lambda: {("NO_DATA", "AT_101"), ("NO_DATA", "LT_101")} <= codes() and red(d), 25)
        check("O2 not fitted: missing second ADC flags TDS and level, not O2", ok and ("NO_DATA", "AT_102") not in codes(), f"{sorted(codes(), key=str)}")
        check("second unit: chain intact, nothing refused", get("summary")["audit"]["intact"] and all_codes - {-1} <= {200, 403}, f"{sorted(all_codes)}")
        print(f"{sum(o for _, o in results)}/{len(results)} passed")
    finally:
        d.power_off(); srv.terminate()
    return 0 if results and all(ok for _, ok in results) else 1

sys.exit(main())

"""
TapasShield edge board, rev B. One parts table makes the schematic, the board and the parts list.

    "C:/.../KiCad/bin/python.exe" hardware/design.py      (needs KiCad's own Python, for pcbnew)

Runs ERC and DRC at the end and exits non-zero if either reports anything.
shortcut: the router is a simple grid router; re-route by hand in KiCad before a production run.
"""
import csv
import heapq
import json
import math
import os
import re
import subprocess
import sys
import uuid
from pathlib import Path

import pcbnew

HERE = Path(__file__).resolve().parent
NAME = "tapasshield_edge"
SHARE = Path(sys.executable).parent.parent / "share" / "kicad"
CLI = str(Path(sys.executable).parent / "kicad-cli.exe")
W, H = 150.0, 124.0  # board size, mm
CHANNELS = ["PT101", "TT101", "TT102", "FT101", "AT101", "LT101", "AT102"]


def uid(*key):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "tapasshield/" + "/".join(map(str, key))))


# ---------------------------------------------------------------- parts table
PARTS = []  # ref, symbol, value, footprint, {pin: net}, (x, y, rot), part number / note


def part(ref, sym, value, fp, nets, at, note=""):
    PARTS.append(dict(ref=ref, sym=sym, value=value, fp=fp, nets={str(k): v for k, v in nets.items()},
                      at=at, note=note))


R0805 = "Resistor_SMD:R_0805_2012Metric"
C0603 = "Capacitor_SMD:C_0603_1608Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
TB2 = "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal"
TB3 = "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-3-5.08_1x03_P5.08mm_Horizontal"


def r(ref, value, a, b, at, note="1%", fp=R0805):
    part(ref, "Device:R", value, fp, {1: a, 2: b}, at, note)


def c(ref, value, a, at, note="X7R", fp=C0603):
    part(ref, "Device:C", value, fp, {1: a, 2: "GND"}, at, note)


# 24 V input: fuse, reverse-polarity diode, surge clamp, 3.3 V module
part("J1", "Connector:Screw_Terminal_01x02", "24V DC IN", TB2, {1: "VIN_24", 2: "GND"}, (62, 9, 180),
     "Phoenix MKDS 1,5/2-5,08")
part("F1", "Device:Polyfuse", "0.5A 60V PTC", "Fuse:Fuse_2920_7451Metric", {1: "VIN_24", 2: "VIN_F"}, (74, 9, 0),
     "Littelfuse 2920L050/60")
part("D1", "Device:D_Schottky", "B5100C", "Diode_SMD:D_SMC", {1: "+24V_PROT", 2: "VIN_F"}, (87, 9, 180),
     "100 V 5 A Schottky, reverse polarity")
part("D2", "Device:D_Zener", "SMAJ33A", "Diode_SMD:D_SMA", {1: "+24V_PROT", 2: "GND"}, (87, 18, 180),
     "Surge clamp, about 53 V")
c("C1", "10uF 100V", "+24V_PROT", (78, 18, 90), "100 V X7R", "Capacitor_SMD:C_1210_3225Metric")
part("PS1", "Converter_DCDC:R-78HB3.3-0.5", "R-78HB3.3-0.5",
     "Converter_DCDC:Converter_DCDC_RECOM_R-78HB-0.5_THT", {1: "+24V_PROT", 2: "GND", 3: "+3V3"}, (71, 27, 0),
     "RECOM, 9-72 V in, 3.3 V 0.5 A out")
c("C2", "22uF 10V", "+3V3", (86, 27, 90), "X5R", C0805)
c("C3", "100nF", "+3V3", (90, 27, 90))
part("F2", "Device:Polyfuse", "0.3A 60V PTC", "Fuse:Fuse_1812_4532Metric", {1: "+24V_PROT", 2: "+24V_LOOP"},
     (62, 19, 180), "Bourns MF-MSMF030/60X, loop supply")

# Seven 4-20 mA inputs
for i, s in enumerate(CHANNELS):
    y = 14.0 + 16.3 * i
    part(f"J{i + 2}", "Connector:Screw_Terminal_01x03", s, TB3,
         {1: "+24V_LOOP", 2: f"{s}_IN", 3: "GND"}, (8, y - 5.08, 270), "Phoenix MKDS 1,5/3-5,08: +24V, IN, 0V")
    part(f"D{i + 3}", "Device:D_Zener", "SMAJ33A", "Diode_SMD:D_SMA", {1: f"{s}_IN", 2: "GND"}, (19, y, 90),
         "Surge clamp")
    part(f"F{i + 3}", "Device:Polyfuse", "0.1A 60V PTC", "Fuse:Fuse_1812_4532Metric",
         {1: f"{s}_IN", 2: f"{s}_SH"}, (27, y, 0), "Bourns MF-MSMF010, protects the shunt")
    r(f"R{i + 1}", "150R 0.1% 25ppm", f"{s}_SH", "GND", (34, y, 270), "0.25 W thin film shunt", R0805)
    part(f"D{i + 10}", "Device:D_Zener", "6.2V 1.5W", "Diode_SMD:D_SMA", {1: f"{s}_SH", 2: "GND"}, (40, y, 90),
         "1SMA5920B, limits a miswired input")
    r(f"R{i + 8}", "1k", f"{s}_SH", f"{s}_ADC", (46, y - 2, 0))
    c(f"C{i + 4}", "100nF", f"{s}_ADC", (51, y, 270))

# ADCs, security chip, controller
adc_fp = "Package_SO:TSSOP-10_3x3mm_P0.5mm"
for ref, addr, y, ains in (("U1", "GND", 38.0, CHANNELS[:4]), ("U2", "+3V3", 92.0, CHANNELS[4:])):
    nets = {1: addr, 3: "GND", 8: "+3V3", 9: "SDA", 10: "SCL"}
    for k in range(4):
        nets[4 + k] = f"{ains[k]}_ADC" if k < len(ains) else "GND"
    part(ref, "Analog_ADC:ADS1115IDGS", "ADS1115IDGS", adc_fp, nets, (66, y, 0),
         "TI, I2C " + ("0x48" if addr == "GND" else "0x49"))
c("C11", "100nF", "+3V3", (66, 32, 0))
c("C12", "100nF", "+3V3", (66, 86, 0))
part("U3", "Security:ATECC608B-SSHDA", "ATECC608B", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm",
     {4: "GND", 5: "SDA", 6: "SCL", 8: "+3V3"}, (84, 58, 0), "Microchip, I2C 0x60")
c("C13", "100nF", "+3V3", (84, 52, 0))
r("R15", "4.7k", "+3V3", "SDA", (78, 66, 90))
r("R16", "4.7k", "+3V3", "SCL", (81, 66, 90))

part("U4", "RF_Module:ESP32-S3-WROOM-1", "ESP32-S3-WROOM-1-N8", "RF_Module:ESP32-S3-WROOM-1",
     {1: "GND", 2: "+3V3", 3: "EN", 5: "TAMPER", 6: "LED_OK", 7: "LED_ALARM", 12: "SDA", 13: "USB_DN",
      14: "USB_DP", 17: "SCL", 27: "BOOT", 40: "GND", 41: "GND"}, (118, 13.5, 0), "Espressif, 8 MB flash")
c("C14", "10uF", "+3V3", (105, 9, 90), "X5R", C0805)
c("C15", "100nF", "+3V3", (105, 14, 90))
r("R17", "10k", "+3V3", "EN", (101, 9, 90))
c("C16", "1uF", "EN", (101, 14, 90))
SW = "Button_Switch_SMD:SW_SPST_PTS645Sx43SMTR92"
part("SW1", "Switch:SW_Push", "RESET", SW, {1: "EN", 2: "GND"}, (140, 38, 0), "C&K PTS645")
part("SW2", "Switch:SW_Push", "BOOT", SW, {1: "BOOT", 2: "GND"}, (140, 50, 0), "C&K PTS645")

# USB for flashing and the serial console (the board still needs 24 V; USB does not power it)
part("J9", "Connector:USB_B", "USB-B", "Connector_USB:USB_B_OST_USB-B1HSxx_Horizontal",
     {1: "VBUS", 2: "USB_CONN_DN", 3: "USB_CONN_DP", 4: "GND", "SH": "GND"}, (134, 70, 0), "OST USB-B1HSxx")
part("U5", "Power_Protection:USBLC6-2SC6", "USBLC6-2SC6", "Package_TO_SOT_SMD:SOT-23-6",
     {1: "USB_CONN_DN", 2: "GND", 3: "USB_CONN_DP", 4: "USB_DP", 5: "VBUS", 6: "USB_DN"}, (127, 71, 0),
     "ST, USB ESD protection")

# Tamper switch and lamps
part("J10", "Connector:Screw_Terminal_01x02", "TAMPER SW", TB2, {1: "TAMPER_EXT", 2: "GND"}, (141, 100, 90),
     "Lid switch: closed to 0V while shut; open means tampered")
r("R18", "1k", "TAMPER_EXT", "TAMPER", (130, 95, 0))
c("C17", "100nF", "TAMPER", (125, 95, 90))
for ref_r, ref_d, net, colour, x in (("R19", "D17", "LED_OK", "GREEN", 104), ("R20", "D18", "LED_ALARM", "RED", 112)):
    r(ref_r, "1k", net, f"{net}_A", (x, 108, 90))
    part(ref_d, "Device:LED", colour, "LED_SMD:LED_0805_2012Metric", {1: "GND", 2: f"{net}_A"}, (x, 113, 90),
         "0805 lamp")

for i, at in enumerate([(19, 4), (W - 4, 4), (19, H - 4), (W - 4, H - 4)]):
    part(f"H{i + 1}", "Mechanical:MountingHole", "M3", "MountingHole:MountingHole_3.2mm_M3", {}, (*at, 0), "")


# ---------------------------------------------------------------- s-expressions
def parse(text):
    stack = [[]]
    for tok in re.findall(r'"(?:\\.|[^"\\])*"|\(|\)|[^\s()"]+', text):
        if tok == "(":
            stack.append([])
        elif tok == ")":
            done = stack.pop()
            stack[-1].append(done)
        else:
            stack[-1].append(tok)
    return stack[0][0]


def dump(node):
    return "(" + " ".join(dump(n) for n in node) + ")" if isinstance(node, list) else node


def find(node, tag):
    return [n for n in node if isinstance(n, list) and n and n[0] == tag]


_libs = {}


def symbol(lib_id):
    """The symbol as it must appear inside a schematic, with `extends` flattened."""
    lib, name = lib_id.split(":")
    if lib not in _libs:
        tree = parse((SHARE / "symbols" / f"{lib}.kicad_sym").read_text(encoding="utf-8"))
        _libs[lib] = {s[1].strip('"'): s for s in find(tree, "symbol")}
    node = _libs[lib][name]
    parent = find(node, "extends")
    if parent:
        base_name = parent[0][1].strip('"')
        base = _libs[lib][base_name]
        props = {p[1]: p for p in find(base, "property")}
        props.update({p[1]: p for p in find(node, "property")})
        units = [["symbol", u[1].replace(base_name + "_", name + "_", 1), *u[2:]] for u in find(base, "symbol")]
        keep = [n for n in base[2:] if not (isinstance(n, list) and n[0] in ("property", "symbol"))]
        node = ["symbol", node[1], *keep, *props.values(), *units]
    return ["symbol", f'"{lib_id}"', *node[2:]]


def pins(sym):
    out = []
    for unit in find(sym, "symbol"):
        for p in find(unit, "pin"):
            x, y, angle = (float(v) for v in find(p, "at")[0][1:4])
            out.append((find(p, "number")[0][1].strip('"'), x, y, int(angle)))
    return out


# ---------------------------------------------------------------- schematic
def write_schematic():
    root = uid("sheet")
    syms, items = {}, []
    font = "(effects (font (size 1.27 1.27)))"

    def place(lib_id, ref, value, fp, x, y, nets):
        sym = syms.setdefault(lib_id, symbol(lib_id))
        items.append(
            f'(symbol (lib_id "{lib_id}") (at {x} {y} 0) (unit 1) (exclude_from_sim no) (in_bom {"no" if ref[0] in "H#" else "yes"}) (on_board yes) '
            f'(dnp no) (uuid "{uid(ref)}")\n'
            f'  (property "Reference" "{ref}" (at {x} {y - 7.62} 0) {font})\n'
            f'  (property "Value" "{value}" (at {x} {y + 7.62} 0) {font})\n'
            f'  (property "Footprint" "{fp}" (at {x} {y} 0) (hide yes) {font})\n'
            f'  (instances (project "{NAME}" (path "/{root}" (reference "{ref}") (unit 1)))))')
        seen = {}
        for number, px, py, angle in pins(sym):
            pos = (round(x + px, 3), round(y - py, 3))
            net = nets.get(number)
            if pos in seen:  # stacked pins share one point
                assert net in (None, seen[pos]), f"{ref} pin {number}: stacked pins on different nets"
                continue
            seen[pos] = net
        for n, (pos, net) in enumerate(seen.items()):
            stacked = [nets.get(num) for num, px, py, _ in pins(sym) if (round(x + px, 3), round(y - py, 3)) == pos]
            net = next((v for v in stacked if v), None)
            angle = next(a for _, px, py, a in pins(sym) if (round(x + px, 3), round(y - py, 3)) == pos)
            if net is None:
                items.append(f'(no_connect (at {pos[0]} {pos[1]}) (uuid "{uid(ref, "nc", n)}"))')
            else:
                rot, just = {0: (180, "right"), 180: (0, "left"), 90: (270, "right"), 270: (90, "left")}[angle]
                items.append(f'(global_label "{net}" (shape passive) (at {pos[0]} {pos[1]} {rot}) '
                             f'(effects (font (size 1.0 1.0)) (justify {just})) (uuid "{uid(ref, "l", n)}"))')

    # big parts first, in their own column, then small parts in rows
    def size(p):
        return len(pins(symbol(p["sym"])))

    x, y, row = 30.48, 30.48, 0.0
    for p in sorted((p for p in PARTS), key=lambda p: -size(p)):
        ys = [py for _, _, py, _ in pins(symbol(p["sym"]))] or [0]
        xs = [px for _, px, _, _ in pins(symbol(p["sym"]))] or [0]
        wide = round((max(xs) - min(xs) + 45.72) / 2.54) * 2.54
        tall = round((max(ys) - min(ys) + 27.94) / 2.54) * 2.54
        if x + wide > 800:
            x, y, row = 30.48, y + row, 0.0
        cy = y + round((tall / 2) / 2.54) * 2.54
        place(p["sym"], p["ref"], p["value"], p["fp"], round(x + wide / 2 - (wide / 2) % 2.54, 3), round(cy, 3),
              p["nets"])
        x, row = x + wide, max(row, tall)
    # tell ERC which nets are fed from outside the sheet or through a diode/fuse
    for i, net in enumerate(["+24V_PROT"]):
        place("power:PWR_FLAG", f"#FLG0{i + 1}", "PWR_FLAG", "", 40.64 + 25.4 * i, round(y + row + 20.32, 3),
              {"1": net})
    note = ("4-20 mA inputs are NOT isolated: all seven share the board's 0V. Wire a transmitter here only if this "
            "board is the only thing on that loop. To read a loop that already feeds a controller, put a loop "
            "isolator/splitter in front. Monitoring only, not a safety cut-off.")
    items.append(f'(text "{note}" (at 30.48 15.24 0) (effects (font (size 2 2)) (justify left)) (uuid "{uid("note")}"))')
    (HERE / f"{NAME}.kicad_sch").write_text(
        f'(kicad_sch (version 20250114) (generator "eeschema") (generator_version "9.0") (uuid "{root}") (paper "A1")\n'
        f'(title_block (title "TapasShield edge board") (rev "B"))\n'
        f'(lib_symbols {" ".join(dump(s) for s in syms.values())})\n' + "\n".join(items) +
        '\n(sheet_instances (path "/" (page "1"))))\n', encoding="utf-8")


def netlist():
    out = HERE / "netlist.tmp"
    subprocess.run([CLI, "sch", "export", "netlist", "-o", str(out), str(HERE / f"{NAME}.kicad_sch")], check=True)
    tree = parse(out.read_text(encoding="utf-8"))
    out.unlink()
    pads = {}
    for net in find(find(tree, "nets")[0], "net"):
        name = find(net, "name")[0][1].strip('"')
        for node in find(net, "node"):
            pads[(find(node, "ref")[0][1].strip('"'), find(node, "pin")[0][1].strip('"'))] = name
    # the schematic must say what the table says
    for p in PARTS:
        for pin, net in p["nets"].items():
            assert pads.get((p["ref"], pin)) == net, f'{p["ref"]} pin {pin}: {pads.get((p["ref"], pin))} != {net}'
    return pads


# ---------------------------------------------------------------- board and router
STEP, CLEAR, VIA, DRILL = 0.25, 0.16, 0.6, 0.3
NX, NY = int(W / STEP) + 1, int(H / STEP) + 1
F, B = 0, 1
LAYER = {F: pcbnew.F_Cu, B: pcbnew.B_Cu}
mm, to_mm = pcbnew.FromMM, pcbnew.ToMM


def width(net):
    return 0.5 if net.startswith(("+24V", "VIN")) else 0.3 if net.startswith("+3V3") or net.endswith(("_IN", "_SH")) \
        else 0.2


def cells(x0, y0, x1, y1):
    for i in range(max(0, math.ceil(x0 / STEP - 1e-6)), min(NX - 1, math.floor(x1 / STEP + 1e-6)) + 1):
        for j in range(max(0, math.ceil(y0 / STEP - 1e-6)), min(NY - 1, math.floor(y1 / STEP + 1e-6)) + 1):
            yield i, j


class Router:
    def __init__(self, pads, keepouts):
        self.pads, self.keepouts = pads, keepouts  # pads: (net, box, layers, centre)
        self.tracks, self.vias = [], []  # (net, layer, p, q, width), (net, p)

    def blocked(self, net, grow):
        """Cells a centre line of `net` may not use, given it needs `grow` mm around it."""
        out = [set(), set()]
        for owner, (x0, y0, x1, y1), layers, _ in self.pads:
            if owner != net:
                for layer in layers:
                    out[layer].update(cells(x0 - grow, y0 - grow, x1 + grow, y1 + grow))
        for x0, y0, x1, y1 in self.keepouts:
            for layer in (F, B):
                out[layer].update(cells(x0 - grow, y0 - grow, x1 + grow, y1 + grow))
        for owner, layer, p, q, w in self.tracks:
            if owner != net:
                self._disc_line(out[layer], p, q, grow + w / 2)
        for owner, p in self.vias:
            if owner != net:
                for layer in (F, B):
                    self._disc_line(out[layer], p, p, grow + VIA / 2)
        return out

    @staticmethod
    def _disc_line(into, p, q, radius):
        (ax, ay), (bx, by) = p, q
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        for i, j in cells(min(ax, bx) - radius, min(ay, by) - radius, max(ax, bx) + radius, max(ay, by) + radius):
            x, y = i * STEP, j * STEP
            t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0.0
            if (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 < radius * radius - 1e-9:
                into.add((i, j))

    def search(self, net, starts, goals, to_via=False):
        """A* from `starts` to any of `goals` (or, with to_via, to the first spot a via fits)."""
        w = width(net)
        wall = self.blocked(net, CLEAR + w / 2)
        via_wall = self.blocked(net, CLEAR + VIA / 2)
        for _, box, _, _ in self.pads:  # never drop a via into a pad, even our own
            for i, j in cells(box[0] - VIA / 2 - 0.05, box[1] - VIA / 2 - 0.05, box[2] + VIA / 2 + 0.05,
                              box[3] + VIA / 2 + 0.05):
                via_wall[F].add((i, j))
        margin = int(0.6 / STEP)

        def via_ok(i, j):
            return margin < i < NX - margin and margin < j < NY - margin and (i, j) not in via_wall[F] \
                and (i, j) not in via_wall[B]

        gx = sum(g[0] for g in goals) / len(goals) if goals else 0
        gy = sum(g[1] for g in goals) / len(goals) if goals else 0

        def guess(i, j):
            return 0 if to_via else max(abs(i - gx), abs(j - gy))

        queue = [(guess(i, j), 0.0, (i, j, layer), None) for i, j, layer in starts]
        heapq.heapify(queue)
        came = {}
        while queue:
            _, cost, node, parent = heapq.heappop(queue)
            if node in came:
                continue
            came[node] = parent
            i, j, layer = node
            if node in goals or (to_via and via_ok(i, j)):
                path = [node]
                while came[path[-1]] is not None:
                    path.append(came[path[-1]])
                return path[::-1]
            steps = [((i + di, j + dj, layer), (1.414 if di and dj else 1.0) * (1.3 if layer == B else 1.0))
                     for di in (-1, 0, 1) for dj in (-1, 0, 1) if di or dj]
            if not to_via and via_ok(i, j):
                steps.append(((i, j, 1 - layer), 8.0))
            for nxt, price in steps:
                a, b, l2 = nxt
                if nxt in came or not (margin <= a < NX - margin and margin <= b < NY - margin) \
                        or (a, b) in wall[l2]:
                    continue
                heapq.heappush(queue, (cost + price + guess(a, b), cost + price, nxt, node))
        return None

    def add_path(self, net, path):
        pts = [(n[0] * STEP, n[1] * STEP, n[2]) for n in path]
        start = 0
        for k in range(1, len(pts)):
            a, b = pts[k - 1], pts[k]
            if a[2] != b[2]:
                self.vias.append((net, (a[0], a[1])))
                start = k
                continue
            nxt = pts[k + 1] if k + 1 < len(pts) else None
            straight = nxt and nxt[2] == b[2] and \
                abs((b[0] - a[0]) * (nxt[1] - b[1]) - (b[1] - a[1]) * (nxt[0] - b[0])) < 1e-9
            if not straight:
                s = pts[start]
                self.tracks.append((net, b[2], (s[0], s[1]), (b[0], b[1]), width(net)))
                start = k


def pad_cells(pad):
    _, (x0, y0, x1, y1), layers, (cx, cy) = pad
    inner = {(i, j, layer) for layer in layers
             for i, j in cells(max(x0, cx - 0.3), max(y0, cy - 0.3), min(x1, cx + 0.3), min(y1, cy + 0.3))}
    return inner or {(round(cx / STEP), round(cy / STEP), layer) for layer in layers}


def route(pads, keepouts):
    nets = {}
    for pad in pads:
        if pad[0] and pad[0] not in ("GND", "#") and not pad[0].startswith("unconnected"):
            nets.setdefault(pad[0], []).append(pad)

    def span(net):
        xs = [p[3][0] for p in nets[net]]
        ys = [p[3][1] for p in nets[net]]
        return max(xs) - min(xs) + max(ys) - min(ys)

    gnd = [p for p in pads if p[0] == "GND" and len(p[2]) == 1]  # surface pads need a via to the plane
    order = [("GND", p) for p in gnd] + [(n, None) for n in sorted(nets, key=span)]
    for attempt in range(40):
        router = Router(pads, keepouts)
        failed = None
        for item in order:
            net, gnd_pad = item
            if gnd_pad:
                path = router.search(net, pad_cells(gnd_pad), set(), to_via=True)
                if path is None:
                    failed = item
                    break
                router.add_path(net, path)
                i, j, _ = path[-1]
                router.vias.append((net, (i * STEP, j * STEP)))
                continue
            todo = nets[net][:]
            tree = set(pad_cells(todo.pop(0)))
            while todo and not failed:
                todo.sort(key=lambda p: min(abs(p[3][0] - i * STEP) + abs(p[3][1] - j * STEP) for i, j, _ in tree))
                goals = pad_cells(todo.pop(0))
                path = router.search(net, tree, goals)
                if path is None:
                    failed = item
                else:
                    router.add_path(net, path)
                    tree.update(path)
                    tree.update(goals)
            if failed:
                break
        if not failed:
            return router
        print(f"routing retry {attempt + 1}: {failed[0]} first", flush=True)
        order.remove(failed)
        order.insert(0, failed)
    raise SystemExit("router gave up")


def write_board(pad_nets):
    path = str(HERE / f"{NAME}.kicad_pcb")
    board = pcbnew.NewBoard(path)
    settings = board.GetDesignSettings()
    default = settings.m_NetSettings.GetDefaultNetclass()
    default.SetClearance(mm(0.15))
    default.SetTrackWidth(mm(0.2))
    default.SetViaDiameter(mm(VIA))
    default.SetViaDrill(mm(DRILL))
    settings.m_MinThroughDrill = mm(0.2)  # the ESP32 module footprint has 0.2 mm thermal vias
    nets = {}

    def net_of(name):
        if name not in nets:
            nets[name] = pcbnew.NETINFO_ITEM(board, name)
            board.Add(nets[name])
        return nets[name]

    pads, keepouts = [], []
    for p in PARTS:
        lib, fpname = p["fp"].split(":")
        fp = pcbnew.FootprintLoad(str(SHARE / "footprints" / f"{lib}.pretty"), fpname)
        assert fp, f"no footprint {p['fp']}"
        fp.SetFPID(pcbnew.LIB_ID(lib, fpname))
        fp.SetReference(p["ref"])
        fp.SetValue(p["value"])
        fp.SetPath(pcbnew.KIID_PATH("/" + uid(p["ref"])))
        x, y, rot = p["at"]
        fp.SetPosition(pcbnew.VECTOR2I(mm(x), mm(y)))
        fp.SetOrientationDegrees(rot)
        fp.Reference().SetTextSize(pcbnew.VECTOR2I(mm(0.8), mm(0.8)))
        fp.Reference().SetTextThickness(mm(0.12))
        fp.Reference().SetVisible(False)  # references are on the fab layer drawing
        board.Add(fp)
        for pad in fp.Pads():
            name = pad_nets.get((p["ref"], pad.GetNumber()), "")
            if name:
                pad.SetNet(net_of(name))
            box = pad.GetBoundingBox()
            npth = pad.GetAttribute() == pcbnew.PAD_ATTRIB_NPTH
            layers = [F, B] if pad.HasHole() else [F] if pad.IsOnLayer(pcbnew.F_Cu) else []
            if layers:
                pos = pad.GetPosition()
                pads.append(("#" if npth else name, (to_mm(box.GetLeft()), to_mm(box.GetTop()),
                             to_mm(box.GetRight()), to_mm(box.GetBottom())), layers, (to_mm(pos.x), to_mm(pos.y))))
        for zone in fp.Zones():
            if zone.GetIsRuleArea():
                box = zone.GetBoundingBox()
                keepouts.append((to_mm(box.GetLeft()), to_mm(box.GetTop()), to_mm(box.GetRight()),
                                 to_mm(box.GetBottom())))

    at = {(f.GetReference(), q.GetNumber()): (to_mm(q.GetPosition().x), to_mm(q.GetPosition().y))
          for f in board.GetFootprints() for q in f.Pads()}
    assert at["J1", "1"][0] > at["J1", "2"][0], "24 V silk says + is on the right"
    for i in range(len(CHANNELS)):
        assert at[f"J{i + 2}", "1"][1] < at[f"J{i + 2}", "2"][1] < at[f"J{i + 2}", "3"][1], "screw marks out of order"
    router = route(pads, keepouts)
    for net, layer, a, b, w in router.tracks:
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(pcbnew.VECTOR2I(mm(a[0]), mm(a[1])))
        t.SetEnd(pcbnew.VECTOR2I(mm(b[0]), mm(b[1])))
        t.SetWidth(mm(w))
        t.SetLayer(LAYER[layer])
        t.SetNet(net_of(net))
        board.Add(t)
    for net, at in router.vias:
        v = pcbnew.PCB_VIA(board)
        v.SetPosition(pcbnew.VECTOR2I(mm(at[0]), mm(at[1])))
        v.SetWidth(mm(VIA))
        v.SetDrill(mm(DRILL))
        v.SetNet(net_of(net))
        board.Add(v)

    corners = [(0, 0), (W, 0), (W, H), (0, H)]
    for a, b in zip(corners, corners[1:] + corners[:1]):
        edge = pcbnew.PCB_SHAPE(board, pcbnew.SHAPE_T_SEGMENT)
        edge.SetStart(pcbnew.VECTOR2I(mm(a[0]), mm(a[1])))
        edge.SetEnd(pcbnew.VECTOR2I(mm(b[0]), mm(b[1])))
        edge.SetLayer(pcbnew.Edge_Cuts)
        edge.SetWidth(mm(0.1))
        board.Add(edge)

    def label(text, x, y, size=1.0):
        t = pcbnew.PCB_TEXT(board)
        t.SetText(text)
        t.SetPosition(pcbnew.VECTOR2I(mm(x), mm(y)))
        t.SetLayer(pcbnew.F_SilkS)
        t.SetTextSize(pcbnew.VECTOR2I(mm(size), mm(size)))
        t.SetTextThickness(mm(size * 0.15))
        board.Add(t)

    for i, s in enumerate(CHANNELS):
        label(s, 25, 14.0 + 16.3 * i - 7)
        for k, mark in enumerate(("+24", "IN", "0V")):  # one beside each screw, pin 1 first
            label(mark, 15.5, 14.0 + 16.3 * i + 5.08 * (k - 1), 0.8)
    label("24V DC", 50, 2.5)
    label("-", 56.92, 2.5, 1.5)  # J1 is turned round: pin 1 (+) is on the right
    label("+", 62.0, 2.5, 1.5)
    for text, x, y in (("OK", 104, 118), ("ALARM", 112, 118), ("RESET", 140, 43.5), ("BOOT", 140, 55.5),
                       ("USB", 141, 61), ("TAMPER", 140, 89)):
        label(text, x, y)
    label("TapasShield edge rev B", 115, 80, 1.5)
    label("MONITORING ONLY - NOT A SAFETY CUT-OFF", 115, 84)
    label("LOOP INPUTS NOT ISOLATED", 115, 87)

    zones = []
    for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
        zone = pcbnew.ZONE(board)
        zone.SetLayer(layer)
        zone.SetNet(net_of("GND"))
        outline = zone.Outline()
        outline.NewOutline()
        for x, y in corners:
            outline.Append(mm(x), mm(y))
        zone.SetLocalClearance(mm(0.2))
        zone.SetMinThickness(mm(0.2))
        zone.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
        board.Add(zone)
        zones.append(zone)
    pcbnew.SaveBoard(path, board)
    board = pcbnew.LoadBoard(path)  # the filler only sees the outline and rules after a reload
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    pcbnew.SaveBoard(path, board)


def write_bom():
    rows = {}
    for p in PARTS:
        if p["ref"][0] != "H":
            rows.setdefault((p["value"], p["fp"].split(":")[1], p["note"]), []).append(p["ref"])
    with open(HERE / "BOM.csv", "w", newline="", encoding="utf-8") as fh:
        out = csv.writer(fh)
        out.writerow(["Refs", "Qty", "Value", "Footprint", "Part / note"])
        for (value, fp, note), refs in rows.items():
            out.writerow([" ".join(refs), len(refs), value, fp, note])
        out.writerow(["(off board)", "as needed", "4-20 mA loop isolator/splitter, DIN rail", "-",
                      "Required for any loop that already feeds a controller or indicator"])
        out.writerow(["(off board)", "1", "Lid switch", "-", "Wired to J10"])


def check(kind, args):
    report = HERE / f"{kind}_report.json"
    subprocess.run([CLI, *args, "--format", "json", "--severity-error", "--severity-warning", "-o", str(report)],
                   check=True)
    data = json.loads(report.read_text(encoding="utf-8"))
    found = [v for s in data.get("sheets", []) for v in s["violations"]]
    for key in ("violations", "unconnected_items", "schematic_parity"):
        found += data.get(key, [])
    print(f"{kind.upper()}: {len(found)} problem(s)")
    for v in found[:30]:
        print(" ", v["severity"], v["type"], v["description"], "|",
              "; ".join(i["description"] for i in v.get("items", [])))
    return len(found)


if __name__ == "__main__":
    write_schematic()
    pad_nets = netlist()
    write_bom()
    write_board(pad_nets)
    bad = check("erc", ["sch", "erc", str(HERE / f"{NAME}.kicad_sch")])
    bad += check("drc", ["pcb", "drc", "--schematic-parity", str(HERE / f"{NAME}.kicad_pcb")])
    sys.exit(1 if bad else 0)

// Replays the recorded run (run.json) through the 3D plant. Nothing here invents a reading,
// a signature or a server answer: they all come from the recording.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildScene } from './scene.js';
import run from './run.json';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => Object.assign(document.createElement(tag), { className: cls || '', innerHTML: html ?? '' });

const INFO = {
  PT_101: ['PT-101', 'Steam pressure', 0, 25, 'bar', 1],
  TT_101: ['TT-101', 'Steam temperature', 0, 350, '°C', 0],
  TT_102: ['TT-102', 'Flue gas temperature', 0, 500, '°C', 0],
  FT_101: ['FT-101', 'Steam flow', 0, 5000, 'kg/h', 0],
  AT_101: ['AT-101', 'Water TDS', 0, 5000, 'ppm', 0],
  LT_101: ['LT-101', 'Water level', 0, 100, '%', 0],
  AT_102: ['AT-102', 'Flue gas oxygen', 0, 25, '%', 1],
};
const KEYS = Object.keys(INFO);
const HEALTHY = [11.68, 12.777, 11.168, 15.2, 10.72, 14.4, 6.688];
const ALARM_TEXT = {
  OPEN_LOOP: 'Sensor cable open', NO_DATA: 'No data', OVER_RANGE: 'Sensor over range', OVERPRESSURE: 'Overpressure',
  LOW_WATER: 'Low water', STEAM_TEMPERATURE_ABOVE_RATING: 'Steam too hot', PRESSURE_TEMPERATURE_MISMATCH: 'Pressure and temperature disagree',
  ENCLOSURE_TAMPER: 'Lid opened', RECORD_ALTERED: 'RECORD EDITED',
};
const clock = (ts) => (ts ? new Date(ts * 1000).toTimeString().slice(0, 8) : '—');
const value = (key, ma) => {
  const [, , lo, hi] = INFO[key];
  return ma == null || ma < 3.6 || ma > 21 ? null : lo + ((ma - 4) / 16) * (hi - lo);
};
const shown = (key, v) => (v == null ? 'no signal' : `${v.toFixed(INFO[key][5])} ${INFO[key][4]}`);
const limitBroken = (key, v) => v != null && ((key === 'PT_101' && v > 15) || (key === 'LT_101' && v < 25) || (key === 'TT_101' && v > 204.5));

// ------------------------------------------------------------------ narration
const STORY = {
  normal: {
    start: ['Normal running', 'Seven sensors send their signals down seven cables. Every 10 seconds the unit signs what it read and sends it to a shared record.'],
    end: ['Normal running', 'The owner and the inspector see the same record. No exceptions.'],
  },
  wire: {
    start: ['A sensor cable gets cut', 'Watch the pressure sensor, PT-101.'],
    'Cable to pressure sensor PT-101 is cut': ['The pressure cable is cut', 'The unit shows “no signal”. It never fills in a normal-looking number.'],
    'Cable repaired': ['Cable repaired', 'Readings return. The break stays in the record.'],
    end: ['The break cannot be hidden', 'The record still says the pressure sensor was disconnected, and when.'],
  },
  overpressure: {
    start: ['Overpressure', 'The boiler is rated for 15 bar.'],
    'Steam pressure rises to 15.6 bar': ['Pressure climbs to 15.6 bar', 'Red lamp on the unit, and the record goes out at once. TapasShield reports it. The boiler’s own safety valve does the protecting.'],
    'Pressure brought back to 12 bar': ['Pressure back to 12 bar', 'The boiler looks normal again. The record does not forget.'],
    end: ['It stays on the record', 'The inspector sees the overpressure, even though the boiler is normal now.'],
  },
  lowwater: {
    start: ['Low water', 'Watch the water gauge glass on the front of the drum.'],
    'Drum water level falls to 18 %': ['Water falls to 18 %', 'Below the 25 % limit. Red lamp on the unit, record sent at once.'],
    'Water level restored': ['Water restored', 'The low-water event stays on the record.'],
    end: ['It stays on the record', 'A dry-firing risk is visible to the owner and the inspector.'],
  },
  outage: {
    start: ['The network fails', 'What happens to readings nobody can receive?'],
    'Network goes down': ['Network down', 'The unit keeps signing and stores each record inside itself.'],
    'While offline, pressure rises to 15.6 bar': ['Overpressure while offline', 'Nobody outside can see it yet. The unit is writing it down.'],
    'Pressure back to 12 bar': ['Back to 12 bar, still offline', 'Anyone looking now would see a normal boiler.'],
    silent: ['No data is arriving', 'After 60 seconds of silence the server says so itself, with the time it last heard from the unit.'],
    'Network is back': ['Network back', 'Everything stored is delivered, oldest first, including the overpressure.'],
    end: ['Nothing was lost', 'The outage did not erase the overpressure.'],
  },
  edit: {
    start: ['Someone edits the record', 'First, a real overpressure happens.'],
    'Steam pressure rises to 15.6 bar': ['Pressure climbs to 15.6 bar', 'The unit signs that reading with its own private key.'],
    'Pressure brought back to 12 bar': ['Back to 12 bar', 'Now someone would like that reading to disappear.'],
    edit: ['The stored reading is changed to 12 bar', 'Directly in the server database, as someone with access could.'],
    end: ['The edit is caught', 'The signature no longer matches. Changing the number is easy. Forging the unit’s signature is not.'],
  },
};

// ------------------------------------------------------------------ 3D
const renderer = new THREE.WebGLRenderer({ canvas: $('#view'), antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = !window.noAO;
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.86;
const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 100);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.minDistance = 1.2;
controls.maxDistance = 16;

const VIEWS = {
  overview: { at: [-0.52, 1.5, 0], from: [0.15, 2.6, 9.35] },
  device: { at: [0.42, 1.33, 0.3], from: [0.62, 1.55, 3.6] },
};
// close-ups are added once the models are loaded and their positions are known
function closeUp(name, point, distance, direction = [0.18, 0.22, 1]) {
  const d = new THREE.Vector3(...direction).setLength(distance);
  VIEWS[name] = { at: point.toArray(), from: point.clone().add(d).toArray() };
}
let fly = null;
function goTo(name, instant) {
  const v = VIEWS[name];
  const to = { at: new THREE.Vector3(...v.at), from: new THREE.Vector3(...v.from) };
  if (instant) {
    camera.position.copy(to.from);
    controls.target.copy(to.at);
  } else fly = { ...to, t: 0, a: controls.target.clone(), f: camera.position.clone() };
}
controls.addEventListener('start', () => (fly = null));

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  // keep the plant clear of the record panel on the right and the caption at the top
  const panel = $('#panel').offsetWidth + 16;
  const aspect = w / h;
  camera.aspect = aspect;
  const needed = 1.62; // width/height of the free area the views were composed for
  const free = (w - panel) / h;
  camera.fov = (2 * Math.atan(Math.tan((31 * Math.PI) / 360) * Math.max(1, needed / free)) * 180) / Math.PI;
  camera.setViewOffset(w, h, panel / 2, -h * 0.015, w, h);
  camera.updateProjectionMatrix();
  composer?.setSize(w, h);
}

await Promise.all([400, 600, 800].map((w) => document.fonts.load(`${w} 40px Archivo`)));
const assets = {};
for (const [name, data] of Object.entries(window.MODELS)) assets[name] = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const P = await buildScene(renderer, assets);

// Ambient occlusion gives the contact shadows that make it read as a real room. A slow laptop loses it first.
let composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(P.scene, camera));
const ao = new GTAOPass(P.scene, camera, 1, 1);
ao.updateGtaoMaterial({ radius: 0.22, distanceExponent: 1.4, thickness: 0.6, scale: 1.3, samples: 16 });
ao.blendIntensity = 0.9;
composer.addPass(ao);
composer.addPass(new OutputPass());
if (window.noAO) composer = null;
resize();

closeUp('cut', P.cables.PT_101.path.getPointAt(0.2).add(new THREE.Vector3(0, 0.2, 0)), 3.5);
closeUp('gauge', P.inPlant(0.96, 2.15, 1.24), 2.1);
closeUp('glass', P.inPlant(1.36, 1.6, 1.24), 2.2);
closeUp('router', P.router.clone().add(new THREE.Vector3(-0.35, 0.1, 0)), 3.3);
closeUp('server', P.server.clone().add(new THREE.Vector3(-0.1, -0.35, 0.4)), 3.8);
// which close-up each moment moves to; it pulls back after a few seconds
const SHOTS = {
  'Cable to pressure sensor PT-101 is cut': 'cut',
  'Steam pressure rises to 15.6 bar': 'gauge',
  'While offline, pressure rises to 15.6 bar': 'gauge',
  'Drum water level falls to 18 %': 'glass',
  'Network goes down': 'router',
  silent: 'router',
  edit: 'server',
};
// the labels a scenario needs; the others are dimmed to their tag number
const NEEDS = {
  normal: ['PT_101', 'TT_101', 'LT_101'], wire: ['PT_101'], overpressure: ['PT_101', 'TT_101'],
  lowwater: ['LT_101'], outage: ['PT_101'], edit: ['PT_101'],
};

// ------------------------------------------------------------------ labels
const labels = [];
function label(id, anchor, dx, dy, cls, html, views) {
  const node = el('div', 'tag ' + cls, html);
  $('#labels').append(node);
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  $('#leads').append(line);
  const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  dot.setAttribute('r', 3);
  $('#leads').append(dot);
  const l = { id, anchor, dx, dy, node, line, dot, views };
  labels.push(l);
  return l;
}
const OFFSETS = {
  PT_101: [20, -148], TT_101: [196, -150], FT_101: [232, -24], LT_101: [108, -4],
  AT_101: [-112, 76], TT_102: [-92, 14], AT_102: [-132, -58],
};
const sensorLabel = {};
for (const k of KEYS) sensorLabel[k] = label(k, P.sensors[k].pos.clone().setY(P.sensors[k].pos.y + 0.13), ...OFFSETS[k], 'sensor', '');
label('dev', new THREE.Vector3(P.bounds.min.x + 0.12, P.bounds.max.y, P.bounds.max.z), 70, -52, 'thing',
  '<b>TapasShield unit</b><small>shown enlarged, lid off · concept case</small>');
label('ps', P.PS, 14, 112, 'thing', '<b>24 V supply</b>').only = ['normal'];
const routerLabel = label('router', P.router.clone().setY(1.0), -4, -84, 'thing', '');
label('server', P.server, 8, -54, 'thing', '<b>Shared record</b><small>server</small>');
label('owner', new THREE.Vector3(2.02, 0.5, 0.95), -70, 46, 'thing', '<b>Plant owner</b>');
label('insp', new THREE.Vector3(2.86, 0.5, 0.83), -20, 90, 'thing', '<b>Boiler inspector</b>');
label('valve', P.inPlant(-0.33, 2.72, 0.1), 112, -14, 'quiet', 'Safety valves<small>boiler’s own</small>').only = ['overpressure'];
const terminalLabel = {};
KEYS.forEach((k, i) => {
  const t = P.terminal[k.replace('_', '')];
  terminalLabel[k] = label('t' + k, new THREE.Vector3(t.x, P.bounds.min.y - 0.02, 0.4), (i - 3) * 14, i % 2 ? 58 : 26, 'term', INFO[k][0], ['device']);
});
label('t24', P.terminal['24V'], -58, -6, 'term', '24 V in', ['device']);
// a cut cable really is in two pieces, with the copper showing
const CUT_AT = 0.2;
const cutEnds = [CUT_AT - 0.006, CUT_AT + 0.006].map((u) => {
  const path = P.cables.PT_101.path;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.05, 8), new THREE.MeshStandardMaterial({ color: 0xd98a4b, metalness: 1, roughness: 0.3 }));
  m.position.copy(path.getPointAt(u));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), path.getTangentAt(u));
  m.visible = false;
  P.scene.add(m);
  return m;
});
function cutCable(cut) {
  const { mesh, curveSegments } = P.cables.PT_101;
  const geo = mesh.geometry;
  geo.clearGroups();
  const perSegment = geo.index.count / curveSegments;
  const gap = [Math.floor((CUT_AT - 0.006) * curveSegments), Math.ceil((CUT_AT + 0.006) * curveSegments)];
  if (cut) {
    geo.addGroup(0, gap[0] * perSegment, 0);
    geo.addGroup(gap[1] * perSegment, geo.index.count - gap[1] * perSegment, 0);
    mesh.material = [P.jacket.PT_101];
  } else mesh.material = P.jacket.PT_101;
  for (const m of cutEnds) m.visible = cut;
}
const cutMark = label('cut', P.cables.PT_101.path.getPointAt(0.2), 44, -8, 'bad', '✂ cable cut');
const storeMark = label('store', new THREE.Vector3(P.bounds.max.x - 0.08, P.bounds.min.y + 0.5, P.bounds.max.z), 76, 20, 'warn', '');

let view = 'overview';
function placeLabels() {
  const shot = view in SHOTS_USED ? view : null;
  const w = innerWidth, h = innerHeight;
  const small = Math.min(1, Math.max(0.7, h / 900));
  // tags stay on screen and off the title note, the caption and the buttons
  const right = w - $('#panel').offsetWidth - 24;
  const blocks = [$('header'), $('#caption')].filter((n) => n.offsetHeight).map((n) => {
    const boxes = [n, ...n.children].map((c) => c.getBoundingClientRect());
    return { left: Math.min(...boxes.map((r) => r.left)), right: Math.max(...boxes.map((r) => r.right)), bottom: Math.max(...boxes.map((r) => r.bottom)) };
  });
  for (const l of labels) {
    const p = l.anchor.clone().project(camera);
    const visible = !l.off && p.z < 1 && (view === 'device' ? !!l.views : !l.views) && (!l.only || l.only.includes(S?.sc.id)) && (!shot || l.id in INFO || shot === 'router' && (l.id === 'router' || l.id === 'store') || shot === 'cut' && (l.id === 'cut' || l.id === 'PT_101')) && !(!$('#check').hidden && (l.id === 'owner' || l.id === 'insp'));
    l.node.style.display = l.line.style.display = l.dot.style.display = visible ? '' : 'none';
    if (!visible) continue;
    const x = ((p.x + 1) / 2) * w, y = ((1 - p.y) / 2) * h;
    if (x < 0 || y < 0 || y > h || x > w - $('#panel').offsetWidth) {
      l.node.style.display = l.line.style.display = l.dot.style.display = 'none';
      continue;
    }
    const [dx, dy] = (shot === 'router' && l.id === 'router') ? [-4, -175] : (shot === 'cut' && l.id === 'PT_101') ? [210, -30] : [l.dx, l.dy];
    const hw = l.node.offsetWidth / 2, hh = l.node.offsetHeight / 2;
    const lx = Math.min(Math.max(x + dx * small, hw + 8), right - hw);
    let ly = Math.min(Math.max(y + dy * small, hh + 8), h - 70 - hh);
    for (const b of blocks) if (lx - hw < b.right && lx + hw > b.left && ly - hh < b.bottom) ly = b.bottom + hh + 6;
    l.node.style.transform = `translate(${lx}px, ${ly}px) translate(-50%, -50%)`;
    for (const [a, v] of [['x1', x], ['y1', y], ['x2', lx], ['y2', ly]]) l.line.setAttribute(a, v);
    l.dot.setAttribute('cx', x);
    l.dot.setAttribute('cy', y);
  }
}

// ------------------------------------------------------------------ moving dots
const dotGeo = new THREE.SphereGeometry(0.021, 12, 8);
const signal = {};
for (const k of KEYS) {
  signal[k] = Array.from({ length: 5 }, () => {
    const m = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: 0xf08c00, toneMapped: false }));
    P.scene.add(m);
    return m;
  });
}
const packets = [];
const packetGeo = new THREE.BoxGeometry(0.075, 0.055, 0.02);
function send(link, bad, delay, then) {
  const m = new THREE.Mesh(packetGeo, new THREE.MeshBasicMaterial({ color: bad ? 0xd23b30 : 0x0a8f7a, toneMapped: false }));
  m.visible = false;
  P.scene.add(m);
  packets.push({ m, curve: P.links[link], t: -delay, then });
}

// ------------------------------------------------------------------ state
let S;
function reset(sc) {
  for (const p of packets.splice(0)) P.scene.remove(p.m);
  S = {
    sc, ma: [...HEALTHY], net: true, rows: [], summary: sc.first.summary, deviceAlarm: false, pending: 0,
    queue: buildTimeline(sc), now: 0, done: false, level: 65, pressure: 12,
  };
  S.rows.push(rowOf(sc.first.view));
  $('#check').hidden = true;
  showRouter();
  dimLabels();
  narrate('start');
  renderPanel();
  renderSensors();
}

// Recorded times, with long waits shortened and each message given time to travel.
function buildTimeline(sc) {
  const out = [];
  let prev = 0, at = 0.8, free = 0;
  for (const e of sc.events) {
    at += Math.min(Math.max(e.t - prev, 0.08), e.type === 'stimulus' ? 4.5 : 3.2);
    prev = e.t;
    if (e.type === 'stimulus') at = Math.max(at, free + 1.6); // let the last message land first
    out.push({ ...e, at });
    if (e.type === 'stored') free = at + 2.2;
  }
  out.push({ type: 'end', at: at + (sc.id === 'edit' ? 4.5 : 3.6) });
  return out;
}

const rowOf = (v) => ({
  seq: v.seq, ts: v.ts, p: v.channels.PT_101?.value, level: v.channels.LT_101?.value,
  alarms: v.alarms.map((a) => a.code), altered: v.altered,
});

function narrate(key) {
  const s = STORY[S.sc.id][key];
  if (!s) return;
  S.said = key;
  if (view !== 'device') caption(...s);
}
function caption(title, line) {
  $('#caption').innerHTML = `<b>${title}</b><span>${line}</span>`;
  $('#caption').classList.remove('in');
  void $('#caption').offsetWidth;
  $('#caption').classList.add('in');
}

function apply(e) {
  if (e.type === 'stimulus') {
    for (const c of e.cmds) {
      const m = c.match(/^@MA (\d+) ([\d.]+)/);
      if (m) S.ma[+m[1]] = +m[2];
      if (c.startsWith('@NET')) S.net = c.endsWith('1');
    }
    showRouter();
    const moment = e.cmds.length ? e.label : 'edit';
    narrate(moment);
    if (SHOTS[moment]) lookAt(SHOTS[moment], 4.2);
    renderSensors();
    renderPanel();
  } else if (e.type === 'silent') {
    S.summary = e.summary;
    narrate('silent');
    lookAt('router', 3.5);
    renderPanel();
  } else if (e.type === 'record') {
    const body = JSON.parse(e.body);
    const ma = KEYS.map((k) => body.ma[k]);
    const v = (k) => value(k, ma[KEYS.indexOf(k)]);
    S.deviceAlarm = KEYS.some((k) => v(k) == null) || v('PT_101') > 15 || v('LT_101') < 25 || body.tamper_switch;
    flashDevice = 1;
    if (!S.net) S.pending++;
    renderPanel();
  } else if (e.type === 'stored') {
    const bad = e.view.alarms.length > 0;
    const state = S;
    const delay = S.pending > 1 ? (e.seq % 8) * 0.28 : 0;
    send('wifi', bad, delay, () => send('mobile', bad, 0, () => {
      if (state !== S) return;
      S.rows.push(rowOf(e.view));
      S.rows.sort((a, b) => a.seq - b.seq);
      S.summary = e.summary;
      S.pending = Math.max(0, S.pending - 1);
      S.lastStored = e;
      renderPanel();
      send('owner', bad, 0);
      send('inspector', bad, 0);
    }));
  } else if (e.type === 'audit') {
    const row = S.rows.find((r) => r.seq === e.seq);
    Object.assign(row, { p: 12.0, alarms: [], editing: true });
    renderPanel();
    const state = S;
    checkSignature(e, state).then(() => setTimeout(() => {
      if (state !== S) return;
      Object.assign(row, rowOf(e.view), { editing: false, p: 12.0 });
      S.summary = e.summary;
      renderPanel();
      send('owner', true, 0);
      send('inspector', true, 0);
    }, 1400));
  } else if (e.type === 'end') {
    S.done = true;
    lookAt('overview');
    narrate('end');
  }
}

// ------------------------------------------------------------------ a real signature check, in this browser
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function rawSignature(hex) { // the device sends DER; WebCrypto wants r and s side by side
  const d = Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
  let i = d[1] & 0x80 ? 2 + (d[1] & 0x7f) : 2;
  const out = new Uint8Array(64);
  for (const offset of [0, 32]) {
    const len = d[i + 1];
    let v = d.slice(i + 2, i + 2 + len);
    while (v.length > 32) v = v.slice(1);
    out.set(v, offset + 32 - v.length);
    i += 2 + len;
  }
  return out;
}
export async function verify(pem, body, sig) {
  const key = await crypto.subtle.importKey('spki', b64(pem.replace(/-----[^-]+-----|\s/g, '')), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, rawSignature(sig), new TextEncoder().encode(body));
}
async function checkSignature(e, state) {
  const opened = viewChanges;
  const [original, edited] = await Promise.all([verify(S.sc.pem, e.original, e.sig), verify(S.sc.pem, e.edited, e.sig)]);
  if (state !== S || opened !== viewChanges || view === 'device') return;
  const pt = (body) => value('PT_101', JSON.parse(body).ma.PT_101).toFixed(1);
  $('#check').hidden = false;
  $('#check').innerHTML = `<b>Signature check, run just now on this laptop</b>
    <div class="${original ? 'yes' : 'no'}"><span>As the unit signed it: ${pt(e.original)} bar</span><em>${original ? '✓ matches' : '✕ does not match'}</em></div>
    <div class="${edited ? 'yes' : 'no'}"><span>After the edit: ${pt(e.edited)} bar</span><em>${edited ? '✓ matches' : '✕ does not match'}</em></div>
    <p>The original is kept here only for this demo. In use, TapasShield shows that a record was changed, not what it said before.</p>`;
}

// ------------------------------------------------------------------ panel and screens
function renderPanel() {
  const sum = S.summary;
  const altered = sum.audit.altered.length;
  const state = sum.status === 'NO_EXCEPTIONS_RECORDED' ? 'good' : sum.status === 'NO_DATA_ARRIVING' ? 'quiet' : 'bad';
  const status = $('#status');
  status.className = state;
  status.innerHTML = state === 'good' ? 'No exceptions recorded' : state === 'quiet'
    ? `No data is arriving<small>Nothing received since ${clock(Math.floor(sum.silent_since))}</small>` : 'Needs inspection';
  const list = sum.exceptions.map((x) => `<li>${ALARM_TEXT[x.code] || x.code}<small>first at ${clock(x.first_ts)}</small></li>`);
  if (altered) list.unshift(`<li>Record #${sum.audit.altered[0].seq} was edited<small>signature does not match</small></li>`);
  $('#exceptions').innerHTML = list.join('');
  const water = S.sc.id === 'lowwater';
  $('#col').textContent = water ? 'Water' : 'Pressure';
  $('#rows').innerHTML = S.rows.slice(-6).reverse().map((r) => `
    <tr class="${r.altered ? 'edited' : r.editing ? 'editing' : r.alarms.length ? 'alarm' : ''}">
      <td>#${r.seq}</td><td>${clock(r.ts)}</td>
      <td>${r.altered ? '—' : water ? (r.level == null ? '—' : r.level.toFixed(0) + ' %') : r.p == null ? 'no signal' : r.p.toFixed(1) + ' bar'}</td>
      <td>${r.altered ? 'edited' : r.editing ? 'changed…' : r.alarms.length ? (ALARM_TEXT[r.alarms[0]] || r.alarms[0]) : '✓ signed'}</td>
    </tr>`).join('');
  storeMark.off = S.pending === 0 || S.net;
  storeMark.node.innerHTML = `${S.pending} record${S.pending === 1 ? '' : 's'} held on the unit`;
  $('#net').textContent = S.net || S.summary.status === 'NO_DATA_ARRIVING' ? '' : 'Nothing new can arrive: the network is down.';
  drawScreen(P.screens.owner, 'OWNER', state);
  drawScreen(P.screens.inspector, 'INSPECTOR', state);
}

function drawScreen({ c, t }, who, state) {
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 640, 400);
  g.fillStyle = { good: '#1e6b4a', quiet: '#8a4b00', bad: '#d42a12' }[state];
  g.fillRect(0, 0, 640, 96);
  g.fillStyle = '#fff';
  g.font = 'bold 40px system-ui, sans-serif';
  g.fillText(who, 28, 42);
  g.font = '30px system-ui, sans-serif';
  g.fillText({ good: 'No exceptions', quiet: 'No data arriving', bad: 'Needs inspection' }[state], 28, 82);
  S.rows.slice(-4).reverse().forEach((r, i) => {
    const y = 150 + i * 64;
    g.fillStyle = r.altered || r.alarms.length ? '#d42a12' : '#243447';
    g.font = 'bold 32px system-ui, sans-serif';
    g.fillText(`#${r.seq}`, 28, y);
    g.fillText(r.altered ? 'EDITED' : r.p == null ? 'no signal' : `${r.p.toFixed(1)} bar`, 130, y);
    g.font = '28px system-ui, sans-serif';
    g.fillText(r.altered ? '' : r.alarms.length ? ALARM_TEXT[r.alarms[0]] || '' : 'signed', 340, y);
  });
  t.needsUpdate = true;
}

function renderSensors() {
  KEYS.forEach((k, i) => {
    const v = value(k, S.ma[i]);
    const [tag, name] = INFO[k];
    const node = sensorLabel[k].node;
    node.innerHTML = `<b>${tag}</b> <span>${name}</span><strong>${shown(k, v)}</strong>`;
    node.classList.toggle('alarm', v == null || limitBroken(k, v));
  });
  cutMark.off = S.ma[0] >= 3.6;
  cutCable(!cutMark.off);
}

// ------------------------------------------------------------------ loop
let playing = true, speed = 1, tour = false, flashDevice = 0, last = performance.now(), wall = 0;
// Graphics levels: 0 full, 1 without ambient occlusion at normal resolution, 2 also without shadows and
// reflections at low resolution. Labels and readings are page text, so no level touches them.
// A slow laptop steps down by itself; L switches between full and the lowest, and ends the automatic steps.
let level = 0, auto = !window.keepQuality, frames = 0, spent = 0, settle = 30, prev = 0;
const fullComposer = composer;
const hemi = P.scene.children.find((o) => o.isHemisphereLight);
const environment = P.scene.environment, hemiFull = hemi.intensity;
function setLevel(n) {
  level = n;
  const low = n === 2;
  composer = n === 0 ? fullComposer : null;
  renderer.setPixelRatio(low ? 0.7 : Math.min(devicePixelRatio, n ? 1 : 2));
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.needsUpdate = !low;
  P.scene.environment = low ? null : environment;
  hemi.intensity = low ? hemiFull + 1.5 : hemiFull;
  renderer.toneMappingExposure = low ? 1.22 : 0.86;
  P.scene.traverse((o) => {
    for (const m of [o.material].flat()) {
      if (!m) continue;
      if (m.metalness !== undefined) {
        // without reflections a fully metallic surface would turn black
        m.userData.metalness ??= m.metalness;
        m.metalness = low ? Math.min(m.userData.metalness, 0.15) : m.userData.metalness;
      }
      m.needsUpdate = true;
    }
  });
  resize();
  frames = spent = 0;
  settle = 30; // the first frames after a change compile shaders and say nothing about speed
}
function measure(nowMs) {
  const gap = nowMs - prev;
  prev = nowMs;
  if (!auto || level === 2 || document.hidden || gap > 2000) return;
  if (settle > 0) return void settle--;
  frames++;
  spent += gap;
  if (spent < 3000 && frames < 90) return;
  if (spent / frames > 40) setLevel(level + 1); // under 25 frames a second
  else frames = spent = 0;
}
function toggleGraphics() {
  auto = false;
  setLevel(level === 2 ? 0 : 2);
  const note = $('#toast');
  note.textContent = level === 2 ? 'Lighter graphics (L)' : 'Full graphics (L)';
  note.classList.remove('show');
  void note.offsetWidth;
  note.classList.add('show');
}
function frame(nowMs) {
  const elapsed = Math.max(0, Math.min(0.1, (nowMs - last) / 1000)); // the camera moves even while paused
  const dt = Math.max(0, Math.min(0.05, (nowMs - last) / 1000)) * (playing ? speed : 0);
  last = nowMs;
  wall += dt;
  S.now += dt;
  while (S.queue.length && S.queue[0].at <= S.now) apply(S.queue.shift());
  if (S.pullBack !== undefined && S.now > S.pullBack) lookAt('overview');
  if (tour && S.done && S.now > S.endAt) next();
  if (S.done && S.endAt === undefined) S.endAt = S.now + 4;

  // physical things ease towards what the sensors now report
  const level = value('LT_101', S.ma[5]) ?? S.level;
  const pressure = value('PT_101', S.ma[0]);
  S.level += (level - S.level) * Math.min(1, dt * 3);
  S.pressure += ((pressure ?? 0) - S.pressure) * Math.min(1, dt * 4);
  const h = Math.max(0.01, (P.GLASS_H * S.level) / 100);
  P.water.scale.y = h;
  P.water.position.y = P.GLASS_LO + h / 2;
  P.needle.rotation.z = ((225 - (S.pressure / 25) * 270) * Math.PI) / 180;
  const pulse = 0.5 + 0.5 * Math.sin(wall * 6);
  P.shellMat.emissiveIntensity = pressure > 15 ? 0.05 + 0.12 * pulse : 0;
  P.lamp.ALARM.emissiveIntensity = S.deviceAlarm ? 1.2 + 2.2 * pulse : 0;
  P.lamp.OK.emissiveIntensity = S.deviceAlarm ? 0 : 1.8 + 1.5 * flashDevice;
  flashDevice = Math.max(0, flashDevice - dt * 2);
  for (const m of P.routerLeds) {
    m.color.set(S.net ? 0x1fc46a : 0xd23b30);
    m.emissive.set(S.net ? 0x1fc46a : 0xd23b30);
  }
  for (const k of ['wifi', 'mobile']) P.dash[k].material.opacity = S.net || k === 'wifi' ? 0.75 : 0.18;

  KEYS.forEach((k, i) => {
    const cut = S.ma[i] < 3.6;
    P.jacket[k].emissiveIntensity = cut ? 0.5 + 0.4 * pulse : limitBroken(k, value(k, S.ma[i])) ? 0.35 : 0;
    signal[k].forEach((dot, n) => {
      const u = (wall * 0.11 + n / signal[k].length) % 1;
      dot.visible = !cut || u < 0.3;
      dot.position.copy(P.cables[k].path.getPointAt(u));
      dot.material.color.set(limitBroken(k, value(k, S.ma[i])) ? 0xe0291d : 0xf08c00);
    });
  });

  for (let i = packets.length - 1; i >= 0; i--) {
    const p = packets[i];
    p.t += dt / 0.55;
    p.m.visible = p.t >= 0;
    if (p.t >= 1) {
      P.scene.remove(p.m);
      packets.splice(i, 1);
      p.then?.();
    } else if (p.t >= 0) p.m.position.copy(p.curve.getPoint(p.t));
  }

  if (fly) {
    fly.t = Math.min(1, fly.t + elapsed / 1.4);
    const k = fly.t * fly.t * (3 - 2 * fly.t);
    controls.target.lerpVectors(fly.a, fly.at, k);
    camera.position.lerpVectors(fly.f, fly.from, k);
    if (fly.t >= 1) fly = null;
  }
  controls.update();
  camera.updateMatrixWorld();
  if (composer) composer.render();
  else renderer.render(P.scene, camera);
  placeLabels();
  measure(nowMs);
}

// ------------------------------------------------------------------ controls
const SHOTS_USED = { cut: 1, gauge: 1, glass: 1, router: 1, server: 1 };
function lookAt(name, forSeconds) {
  if (view === 'device') return;
  view = name;
  goTo(name);
  S.pullBack = forSeconds ? S.now + forSeconds : undefined;
}
function showRouter() {
  routerLabel.node.innerHTML = S.net ? '<b>4G router</b><small>planned</small>' : '<b>✕ No network</b><small>4G router, planned</small>';
  routerLabel.node.classList.toggle('bad', !S.net);
}
function dimLabels() {
  for (const k of KEYS) sensorLabel[k].node.classList.toggle('dim', !NEEDS[S.sc.id].includes(k));
}
let viewChanges = 0;
function setView(name) {
  view = name;
  viewChanges++;
  $('#check').hidden = true;
  if (name === 'device')
    caption('How it is wired', 'Seven 4–20 mA sensor cables, one terminal each, and 24 V in. Board designed and rule-checked, not yet built.');
  else if (S) narrate(S.said);
  goTo(name);
}
function play(i, keepTour) {
  tour = !!keepTour;
  const sc = run.scenarios[i];
  reset(sc);
  playing = true;
  setView('overview');
  document.querySelectorAll('#bar button[data-i]').forEach((b) => b.classList.toggle('on', +b.dataset.i === i));
}
function next() {
  const i = run.scenarios.indexOf(S.sc);
  if (i + 1 < run.scenarios.length) play(i + 1, true);
  else tour = false;
}
run.scenarios.forEach((sc, i) => {
  const b = el('button', '', `<kbd>${i + 1}</kbd>${sc.title}`);
  b.dataset.i = i;
  b.onclick = () => play(i);
  $('#bar').append(b);
});
const extra = [['W', 'Wiring close-up', () => setView(view === 'device' ? 'overview' : 'device')], ['0', 'Whole plant', () => setView('overview')]];
for (const [key, name, fn] of extra) {
  const b = el('button', 'plain', `<kbd>${key}</kbd>${name}`);
  b.onclick = fn;
  $('#bar').append(b);
}
addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const n = +e.key;
  if (n >= 1 && n <= run.scenarios.length) play(n - 1);
  else if (e.key === '0') setView('overview');
  else if (e.key.toLowerCase() === 'w') setView(view === 'device' ? 'overview' : 'device');
  else if (e.key.toLowerCase() === 'a') { play(0, true); }
  else if (e.key.toLowerCase() === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  else if (e.key.toLowerCase() === 'l') toggleGraphics();
  else if (e.key === ' ') { e.preventDefault(); playing = !playing; }
});
addEventListener('resize', resize);
document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => b.blur()));

resize();
goTo('overview', true);
reset(run.scenarios[0]);
document.querySelector('#bar button').classList.add('on');
$('#loading').remove();
renderer.setAnimationLoop(frame);
// frame-by-frame drive, used to make the backup recording
const step = (ms) => frame(ms);
const hold = () => {
  renderer.setAnimationLoop(null);
  last = 0;
};
window.demo = { play, setView, step, hold, get state() { return S; }, run, verify, speed: (v) => (speed = v) };

// The 3D plant: boiler, sensors, cables, device, router, server and the two screens.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const DEVICE_SCALE = 5.8;

const mat = (color, metalness = 0, roughness = 0.6, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });

function canvasTexture(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}
const speckle = (g, w, h, n, lo, hi, size = 2, alpha = 0.25) => {
  for (let i = 0; i < n; i++) {
    const v = lo + Math.random() * (hi - lo);
    g.fillStyle = `rgba(${v},${v},${v - 4},${alpha})`;
    g.fillRect(Math.random() * w, Math.random() * h, Math.random() * size + 1, Math.random() * size + 1);
  }
};

export function screenTexture() {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 400;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return { c, t };
}

export async function buildScene(renderer, assets) {
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;

  const sun = new THREE.DirectionalLight(0xffedd0, 2.7);
  sun.position.set(3.8, 5.2, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5, near: 1, far: 16 });
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 5;
  scene.add(sun, new THREE.HemisphereLight(0xeef6ff, 0xb8b0a0, 0.32));

  const concreteMap = canvasTexture(1024, 1024, (g, w, h) => {
    g.fillStyle = '#b7b2a8';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 30 + Math.random() * 140;
      const blot = g.createRadialGradient(x, y, 0, x, y, r);
      const v = Math.random() > 0.5 ? '255,252,244' : '96,90,80';
      blot.addColorStop(0, `rgba(${v},0.09)`);
      blot.addColorStop(1, `rgba(${v},0)`);
      g.fillStyle = blot;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    speckle(g, w, h, 16000, 70, 230);
  }, [14, 10]);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), new THREE.MeshStandardMaterial({ map: concreteMap, roughness: 0.62 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const add = (geo, material, x = 0, y = 0, z = 0, parent = scene) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (w, h, d, material, x, y, z, r = 0.02, parent = scene) =>
    add(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 3, h / 3, d / 3)), material, x, y, z, parent);
  const cyl = (r, h, material, x, y, z, axis = 'y', parent = scene, seg = 40) => {
    const m = add(new THREE.CylinderGeometry(r, r, h, seg), material, x, y, z, parent);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    return m;
  };
  // plant room: painted wall with a tiled dado and daylight windows
  const WZ = -2.7;
  const plaster = canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#f1ede3';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 5000, 190, 255);
  }, [10, 3]);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(40, 9), new THREE.MeshStandardMaterial({ map: plaster, roughness: 0.95 }));
  wall.position.set(0, 4.5, WZ);
  wall.receiveShadow = true;
  scene.add(wall);
  box(40, 0.75, 0.05, mat(0x9fb0b6, 0, 0.6), 0, 0.375, WZ + 0.02, 0.005);
  box(40, 0.05, 0.08, mat(0x6f848c, 0.2, 0.5), 0, 0.77, WZ + 0.03, 0.005);
  const sky = canvasTexture(256, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#bfe0fb');
    grad.addColorStop(1, '#f6fbff');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
  for (const x of [-4.6, -2.1, 0.4, 2.9, 5.4]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.25), new THREE.MeshBasicMaterial({ map: sky, toneMapped: false }));
    win.position.set(x, 3.45, WZ + 0.01);
    scene.add(win);
    for (const dx of [-0.87, -0.29, 0.29, 0.87]) box(0.045, 1.32, 0.05, mat(0xfbfaf7, 0.1, 0.5), x + dx, 3.45, WZ + 0.04, 0.006);
    for (const dy of [-0.65, 0, 0.65]) box(1.79, 0.045, 0.05, mat(0xfbfaf7, 0.1, 0.5), x, 3.45 + dy, WZ + 0.04, 0.006);
  }
  // painted safety line around the boiler
  const paint = mat(0xe0a81e, 0, 0.7);
  for (const [w, d, x, z] of [[4.3, 0.06, -2.5, 0.92], [0.06, 2.4, -4.65, -0.28], [0.06, 2.4, -0.35, -0.28]]) box(w, 0.006, d, paint, x, 0.003, z, 0.001);

  const tube = (points, r, material, tension = 0.05) => {
    const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', tension);
    return add(new THREE.TubeGeometry(curve, 160, r, 14, false), material);
  };
  // Straight runs with rounded corners.
  const route = (pts, bend = 0.07) => {
    const path = new THREE.CurvePath();
    let from = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const r = Math.min(bend, b.distanceTo(a) / 2, b.distanceTo(c) / 2);
      const p = b.clone().add(a.clone().sub(b).setLength(r));
      const q = b.clone().add(c.clone().sub(b).setLength(r));
      path.add(new THREE.LineCurve3(from, p));
      path.add(new THREE.QuadraticBezierCurve3(p, b, q));
      from = q;
    }
    path.add(new THREE.LineCurve3(from, pts[pts.length - 1]));
    return path;
  };

  const steel = mat(0xc9ced3, 0.92, 0.3);
  const dark = mat(0x40464e, 0.6, 0.45);
  const iron = mat(0x6b737c, 0.75, 0.45);
  const white = mat(0xf4f5f6, 0.05, 0.4);
  const concrete = mat(0xc3bfb8, 0, 0.95);
  const brass = mat(0xc9a24a, 1, 0.35);
  const red = mat(0xb4352c, 0.3, 0.45);

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // the models are Z-up inside their files
  const load = async (bytes) => {
    const g = (await loader.parseAsync(bytes.buffer, '')).scene;
    g.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
    return g;
  };

  // ------------------------------------------------------------- boiler, with the seven sensors mounted on it
  const S_B = 0.76, BX = -2.6, BZ = -0.8;
  const plant = new THREE.Group();
  plant.position.set(BX, 0, BZ);
  plant.scale.setScalar(S_B);
  scene.add(plant);
  const boiler = await load(assets.boiler);
  boiler.rotation.x = -Math.PI / 2;
  plant.add(boiler);
  const inPlant = (x, y, z) => V(x, y, z).multiplyScalar(S_B).add(plant.position);
  let shellMat = null;
  boiler.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.name === 'teal') {
      shellMat ||= o.material;
      o.material = shellMat;
    }
    if (o.material.name === 'tubeglass') {
      o.material = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.25, depthWrite: false });
      o.castShadow = false;
    }
    if (o.material.name === 'water' || o.name === 'box039') o.visible = false; // replaced by moving ones below
  });
  shellMat.emissive.set(0xff2a10);
  shellMat.emissiveIntensity = 0;

  // gauge glass water and 25 % mark, in the model's own coordinates
  const GLASS_LO = 1.34, GLASS_H = 0.54;
  const water = add(new THREE.CylinderGeometry(0.019, 0.019, 1, 24), mat(0x1684d8, 0, 0.2, { emissive: 0x0a5fa8, emissiveIntensity: 0.6 }),
    1.32, GLASS_LO, 1.24, plant);
  box(0.09, 0.01, 0.012, mat(0xd23b30), 1.32, GLASS_LO + GLASS_H * 0.25, 1.272, 0.002, plant);
  // pressure dial: red band above 15 bar and a needle that moves
  const ang = (bar) => ((225 - (bar / 25) * 270) * Math.PI) / 180;
  add(new THREE.RingGeometry(0.094, 0.109, 48, 1, ang(25), ang(15) - ang(25)), new THREE.MeshBasicMaterial({ color: 0xd42a12 }), 0.96, 2.315, 1.2385, plant).castShadow = false;
  const needle = new THREE.Group();
  needle.position.set(0.96, 2.315, 1.246);
  plant.add(needle);
  box(0.09, 0.012, 0.003, mat(0xc4261a), 0.032, 0, 0, 0.001, needle);

  scene.updateMatrixWorld(true);
  const sensors = {};
  for (const k of ['PT_101', 'TT_101', 'TT_102', 'FT_101', 'AT_101', 'LT_101', 'AT_102']) {
    const node = boiler.getObjectByName(k.replace('_', ''));
    const b = new THREE.Box3().setFromObject(node);
    const c = b.getCenter(new THREE.Vector3());
    sensors[k] = { pos: V(c.x, b.max.y - 0.01, c.z), at: c };
  }

  // ------------------------------------------------------------- device on its stand
  const DX = 0.42, DY = 1.5, DZ = 0.35;
  for (const x of [-0.52, 0.52]) {
    box(0.07, 2.05, 0.07, iron, DX + x, 1.02, DZ - 0.12, 0.008);
    box(0.24, 0.04, 0.5, iron, DX + x, 0.02, DZ - 0.12, 0.008);
  }
  box(1.2, 1.72, 0.04, mat(0xe9ebed, 0.1, 0.55), DX, 1.22, DZ - 0.08, 0.01);

  const device = await load(assets.device);
  device.scale.setScalar(DEVICE_SCALE);
  device.position.set(DX, DY, DZ - 0.06);
  scene.add(device);
  const lid = device.getObjectByName('lid');
  if (lid) lid.visible = false;
  const inner = device.getObjectByName('wires');
  if (inner) inner.visible = false;
  scene.updateMatrixWorld(true);
  const terminal = {};
  for (const k of ['PT101', 'TT101', 'TT102', 'FT101', 'AT101', 'LT101', 'AT102', '24V']) {
    terminal[k] = device.getObjectByName('terminal_' + k).getWorldPosition(new THREE.Vector3());
  }
  const lamp = {};
  for (const [k, color] of [['OK', 0x1fc46a], ['ALARM', 0xff3326]]) {
    const p = device.getObjectByName('lamp_' + k).getWorldPosition(new THREE.Vector3());
    const m = new THREE.MeshStandardMaterial({ color: 0x777777, emissive: color, emissiveIntensity: 0, roughness: 0.25 });
    add(new THREE.SphereGeometry(0.022, 20, 14), m, p.x, p.y, p.z + 0.008);
    lamp[k] = m;
  }
  const bounds = new THREE.Box3().setFromObject(device);

  // 24 V supply and router, from the instrument models
  const kit = await load(assets.instruments);
  const part = (name, scale, x, y, z) => {
    const holder = new THREE.Group();
    holder.rotation.x = -Math.PI / 2;
    const node = kit.getObjectByName(name).clone(true);
    node.position.set(0, 0, 0);
    // keep the file's millimetre scale
    const mm = new THREE.Group();
    mm.scale.setScalar(0.001);
    mm.add(node);
    holder.add(mm);
    const g = new THREE.Group();
    g.add(holder);
    g.scale.setScalar(scale);
    scene.add(g);
    g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g);
    const c = b.getCenter(new THREE.Vector3());
    g.position.set(x - c.x, y - b.min.y, z - c.z); // x, z: centre; y: underside
    return g;
  };
  const PS = V(DX + 0.34, 0.5, DZ);
  part('PSU', 3.4, PS.x, PS.y - 0.16, PS.z);
  box(0.36, 0.03, 0.34, iron, PS.x, PS.y - 0.18, PS.z - 0.02, 0.005);

  // ------------------------------------------------------------- cables
  const colors = { PT_101: 0x2b2f36, TT_101: 0x2b2f36, TT_102: 0x2b2f36, FT_101: 0x2b2f36, AT_101: 0x2b2f36, LT_101: 0x2b2f36, AT_102: 0x2b2f36 };
  const order = ['PT_101', 'TT_101', 'TT_102', 'FT_101', 'AT_101', 'LT_101', 'AT_102'];
  const bottom = bounds.min.y;
  const entryZ = DZ + 0.02;
  // each cable: out to the front of the boiler, down, along its own lane on the floor, up into the unit
  const front = BZ + 1.46 * S_B;
  const lane = { TT_102: 0.62, AT_102: 0.56, AT_101: 0.69, PT_101: 0.5, TT_101: 0.44, FT_101: 0.38, LT_101: 0.32 };
  // x where each comes down the front of the boiler (model coords)
  const via = { TT_102: -1.55, AT_102: -1.42, FT_101: -0.24, TT_101: -0.06, PT_101: 0.66, AT_101: 0.35, LT_101: 1.72 };
  const DRUM_TOP = 2.34 * S_B;
  const cables = {};
  const jacket = {};
  order.forEach((key, i) => {
    const s = sensors[key].pos;
    const t = terminal[key.replace('_', '')];
    const x = BX + via[key] * S_B;
    const z = front + 0.12 + lane[key] * 0.9;
    const gx = t.x;
    // high sensors: down their own pipe to the top of the drum, across it, then down the front
    const run = s.y > DRUM_TOP
      ? [V(s.x, DRUM_TOP, s.z), V(x, DRUM_TOP, s.z), V(x, DRUM_TOP, front)]
      : [V(s.x, s.y + 0.04, s.z), V(x, s.y + 0.04, s.z), V(x, s.y + 0.04, front)];
    const pts = [s, ...run, V(x, 0.035, front), V(x, 0.035, z), V(gx, 0.035, z), V(gx, 0.035, entryZ),
      V(gx, bottom - 0.02, entryZ), V(gx, t.y - 0.02, entryZ), t];
    const path = route(pts);
    jacket[key] = mat(colors[key], 0.1, 0.55, { emissive: 0xd23b30, emissiveIntensity: 0 });
    const n = 500;
    const full = new THREE.TubeGeometry(path, n, 0.0125, 10, false);
    const mesh = add(full, jacket[key]);
    cyl(0.026, 0.06, dark, gx, bottom - 0.005, entryZ);
    cables[key] = { path, mesh, curveSegments: n };
  });
  const power = route([V(PS.x, PS.y + 0.14, PS.z), V(PS.x, 0.72, PS.z), V(terminal['24V'].x, 0.72, entryZ), terminal['24V']]);
  add(new THREE.TubeGeometry(power, 200, 0.014, 10, false), mat(0xb4352c, 0.1, 0.55));
  tube([V(PS.x + 0.1, PS.y - 0.12, PS.z), V(PS.x + 0.1, 0.03, PS.z), V(PS.x + 0.8, 0.03, PS.z - 0.6)], 0.016, mat(0x2b2f36, 0.1, 0.6));

  // ------------------------------------------------------------- router, server, screens
  const desk = (x, z, w, h) => {
    box(w, 0.04, 0.5, mat(0xd9c9ae, 0, 0.6), x, h, z, 0.008);
    for (const dx of [-w / 2 + 0.05, w / 2 - 0.05]) box(0.04, h, 0.4, iron, x + dx, h / 2, z, 0.006);
  };
  const router = V(1.62, 1.04, 0.22);
  desk(router.x, router.z, 0.6, 0.92);
  part('router', 2.8, router.x, 0.94, router.z);
  const routerLeds = [];
  for (let i = 0; i < 4; i++) {
    const m = mat(0x1fc46a, 0, 0.3, { emissive: 0x1fc46a, emissiveIntensity: 1.4 });
    add(new THREE.SphereGeometry(0.012), m, router.x - 0.09 + i * 0.06, 0.985, router.z + 0.2);
    routerLeds.push(m);
  }

  const server = V(2.55, 1.66, -0.5);
  desk(server.x, server.z, 0.62, 0.86);
  box(0.42, 0.76, 0.34, mat(0x2c343f, 0.55, 0.4), server.x, 1.26, server.z, 0.025);
  for (let i = 0; i < 6; i++) {
    box(0.34, 0.075, 0.01, mat(0x3f4956, 0.6, 0.35), server.x, 0.98 + i * 0.11, server.z + 0.175, 0.006);
    add(new THREE.SphereGeometry(0.009), mat(0x48d597, 0, 0.3, { emissive: 0x48d597, emissiveIntensity: 1.5 }), server.x + 0.13, 0.98 + i * 0.11, server.z + 0.185);
  }

  const screens = {};
  for (const [key, x, z, turn] of [['owner', 2.02, 0.78, -0.12], ['inspector', 2.86, 0.66, -0.3]]) {
    const { c, t } = screenTexture();
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = turn;
    scene.add(g);
    box(0.66, 0.03, 0.38, mat(0xd9c9ae, 0, 0.6), 0, 0.5, 0, 0.008, g);
    for (const dx of [-0.28, 0.28]) box(0.035, 0.5, 0.3, iron, dx, 0.25, 0, 0.006, g);
    box(0.06, 0.15, 0.05, dark, 0, 0.58, -0.04, 0.01, g);
    box(0.66, 0.43, 0.035, dark, 0, 0.855, -0.03, 0.012, g);
    const scr = add(new THREE.PlaneGeometry(0.62, 0.3875), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }), 0, 0.855, -0.01, g);
    scr.castShadow = false;
    screens[key] = { c, t, pos: V(x, 1.09, z) };
  }

  // paths that messages travel along
  const top = V(DX + 0.2, bounds.max.y - 0.03, DZ);
  const links = {
    wifi: new THREE.QuadraticBezierCurve3(top, V((top.x + router.x) / 2, 2.35, 0.3), V(router.x, 1.27, router.z)),
    mobile: new THREE.QuadraticBezierCurve3(V(router.x, 1.27, router.z), V(2.0, 2.35, -0.1), V(server.x, 1.68, server.z)),
    owner: new THREE.QuadraticBezierCurve3(V(server.x, 1.68, server.z), V(1.9, 1.85, 0.2), screens.owner.pos),
    inspector: new THREE.QuadraticBezierCurve3(V(server.x, 1.68, server.z), V(3.05, 1.85, 0.2), screens.inspector.pos),
  };
  const dash = {};
  for (const [k, curve] of Object.entries(links)) {
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(90));
    const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0x5b7f9e, dashSize: 0.04, gapSize: 0.035, transparent: true, opacity: 0.75 }));
    line.computeLineDistances();
    scene.add(line);
    dash[k] = line;
  }

  // soft contact shadows, painted: they cost nothing on a weak laptop
  const soft = canvasTexture(256, 256, (g) => {
    g.filter = 'blur(26px)';
    g.fillStyle = 'rgba(40,32,22,1)';
    g.fillRect(52, 52, 152, 152);
  });
  const shade = (x, z, w, d, opacity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: soft, transparent: true, opacity, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.006, z);
    scene.add(m);
  };
  shade(BX + 0.1, BZ + 0.05, 5.2, 2.9, 0.62);
  shade(DX, DZ - 0.1, 1.9, 1.1, 0.45);
  shade(router.x, router.z, 1.1, 0.95, 0.45);
  shade(server.x, server.z, 1.1, 0.95, 0.45);
  shade(2.02, 0.78, 1.15, 0.75, 0.4);
  shade(2.86, 0.66, 1.15, 0.75, 0.4);
  // crisper reflections on the metal
  plant.traverse((o) => {
    if (o.isMesh && o.material.metalness > 0.4) {
      o.material.roughness = Math.min(o.material.roughness, 0.26);
      o.material.envMapIntensity = 1.5;
    }
  });
  shellMat.roughness = 0.3;
  shellMat.metalness = 0.35;
  shellMat.envMapIntensity = 1.3;

  return {
    scene, sensors, cables, jacket, terminal, lamp, shellMat, needle, water, GLASS_LO, GLASS_H, links, dash,
    screens, router, routerLeds, server, bounds, PS, order, inPlant,
  };
}

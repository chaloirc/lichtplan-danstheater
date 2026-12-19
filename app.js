import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ---------- Basis ----------
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030407);
scene.fog = new THREE.FogExp2(0x05070c, 0.01);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
camera.position.set(10, 9, 14);

// Nabewerking: zachte gloed rond felle lampen en filmische kleurcurve
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.7, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const D2R = THREE.MathUtils.degToRad, R2D = THREE.MathUtils.radToDeg;

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 1, 0);
orbit.maxPolarAngle = Math.PI * 0.495;
orbit.enableDamping = true;
// Linkermuisknop is voor selecteren en slepen, rechts draait de camera
orbit.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

const transform = new TransformControls(camera, renderer.domElement);
transform.setTranslationSnap(0.1);
transform.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });
transform.addEventListener('dragging-changed', e => {
  if (e.value) {
    pushUndo();
  }
});
transform.addEventListener('objectChange', () => {
  if (selected && selected.userData.kind === 'lamp') {
    syncAngles();
    const h = document.getElementById('pH');
    if (h) { h.value = selected.position.y; document.getElementById('vH').textContent = selected.position.y.toFixed(1) + ' m'; }
  }
});
transform.setSize(matchMedia('(pointer:coarse)').matches ? 1.6 : 1);
scene.add(transform);

// Zaallicht: standaard uit, zodat alleen de lampen werken
const ambient = new THREE.AmbientLight(0xffffff, 0.0);
scene.add(ambient);
const hemisphere = new THREE.HemisphereLight(0xbfd9ff, 0x17120d, 0.38);
scene.add(hemisphere);
let houseOn = false;

// ---------- Vloer en zaal ----------
let floorW = 12, floorD = 10;
let floorColor = '#090a0d';
let wallColor = '#0a0b0f';
let floorMaterial, wallMaterial;
const roomGroup = new THREE.Group();
scene.add(roomGroup);

function buildRoom() {
  while (roomGroup.children.length) {
    const c = roomGroup.children[0];
    roomGroup.remove(c);
    c.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
    });
  }
  floorMaterial = new THREE.MeshPhysicalMaterial({
    color: floorColor, roughness: 0.32, metalness: 0.02, clearcoat: 0.18, clearcoatRoughness: 0.38
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(floorW, floorD), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  roomGroup.add(floor);

  // Raster van 1 meter
  const size = Math.max(floorW, floorD);
  const grid = new THREE.GridHelper(size, size, 0x46516a, 0x30394d);
  grid.position.y = 0.018;
  grid.renderOrder = 1;
  (Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(m => {
    m.transparent = true;
    m.opacity = 0.62;
    m.depthWrite = false;
  });
  roomGroup.add(grid);

  // Achterwand en zijwanden
  wallMaterial = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.95 });
  const h = 6;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(floorW, h), wallMaterial);
  back.position.set(0, h / 2, -floorD / 2);
  back.receiveShadow = true;
  roomGroup.add(back);
  const left = new THREE.Mesh(new THREE.PlaneGeometry(floorD, h), wallMaterial);
  left.rotation.y = Math.PI / 2;
  left.position.set(-floorW / 2, h / 2, 0);
  left.receiveShadow = true;
  roomGroup.add(left);
  const right = new THREE.Mesh(new THREE.PlaneGeometry(floorD, h), wallMaterial);
  right.rotation.y = -Math.PI / 2;
  right.position.set(floorW / 2, h / 2, 0);
  right.receiveShadow = true;
  roomGroup.add(right);

  // Voorrand van het speelvlak
  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(floorW, 0.02, 0.06),
    new THREE.MeshBasicMaterial({ color: 0xffb347 })
  );
  edge.position.set(0, 0.01, floorD / 2);
  roomGroup.add(edge);
}
buildRoom();

// ---------- Items ----------
const items = [];
let selected = null;
const selectedItems = new Set();
let idCounter = 1;
const MAX_LAMPS = 10; // elke lamp met schaduw kost een textuur op de videokaart

const POSES = {
  'Staan':        { a: [[.12, 0, .1], [.12, 0, .1]], l: [[0, .04, 0], [0, .04, 0]], y: 0, lean: 0 },
  'Armen wijd':   { a: [[1.5, 0, .05], [1.5, 0, .05]], l: [[0, .08, 0], [0, .08, 0]], y: 0, lean: 0 },
  'Armen omhoog': { a: [[2.8, 0, .1], [2.8, 0, .1]], l: [[0, .06, 0], [0, .06, 0]], y: 0, lean: 0 },
  'Uitvalspas':   { a: [[1.3, .3, .2], [1.3, .3, .2]], l: [[.9, .1, .9], [-.5, .1, .4]], y: -.17, lean: .12 },
  'Bukken':       { a: [[.2, .9, .3], [.2, .9, .3]], l: [[.7, .05, 1.2], [.7, .05, 1.2]], y: -.16, lean: .9 },
  'Meditatie':    { a: [[.42, .3, .7], [.42, .3, .7]], l: [[2.7, 1.34, 2.62], [2.7, 1.34, 2.62]], y: -.7, lean: 0 },
  'Liggen':       { a: [[.12, 0, .1], [.12, 0, .1]], l: [[-1.57, .04, .05], [-1.57, .04, .05]], y: -.8, lean: 1.57 },
  'Lopen':        { a: [[.12, 0, .1], [.12, 0, .1]], l: [[0, .04, 0], [0, .04, 0]], y: 0, lean: .06 },
  'Rennen':       { a: [[.65, 0, .08], [.65, 0, .08]], l: [[.15, .04, .1], [.15, .04, .1]], y: 0, lean: .24 },
  'Kruipen':      { a: [[.15, 1.3, .15], [.15, 1.3, .15]], l: [[.1, .04, 1.65], [.1, .04, 1.65]], y: -.5, lean: 1.4 },
  'Koprollen':    { a: [[.45, .3, 1.0], [.45, .3, 1.0]], l: [[1.45, .1, 2.15], [1.45, .1, 2.15]], y: -.5, lean: .55 },
  'Handstand lopen': { a: [[2.7, 0, .08], [2.7, 0, .08]], l: [[0, .04, .05], [0, .04, .05]], y: 0, lean: 0 },
  'Springen':     { a: [[2.2, 0, .2], [2.2, 0, .2]], l: [[.6, .25, 1], [-.3, .25, .9]], y: 0, lean: 0 },
  'Sprong':       { a: [[2.2, 0, .2], [2.2, 0, .2]], l: [[.6, .25, 1], [-.3, .25, .9]], y: .4, lean: 0 }
};
function limb(len, r0, r1, mat) {
  const profile = [
    [0, -len / 2], [r1 * 0.75, -len / 2 + 0.01], [r1, -len * 0.3],
    [r0 * 1.05, len * 0.12], [r0, len * 0.4], [r0 * 0.65, len / 2 - 0.01], [0, len / 2]
  ].map(([radius, y]) => new THREE.Vector2(radius, y));
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile, 20), mat);
  m.position.y = -len / 2; m.castShadow = true; m.receiveShadow = true; return m;
}
function ball(r, mat) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), mat);
  m.castShadow = true; m.receiveShadow = true; return m;
}
const skinBump = (() => {
  const size = 64, data = new Uint8Array(size * size * 4);
  let seed = 41;
  for (let i = 0; i < size * size; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const value = 112 + (seed >>> 27);
    data.set([value, value, value, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
})();
function makeDancer() {
  const skin = new THREE.MeshStandardMaterial({ color: 0xc9a58a, roughness: 0.72, bumpMap: skinBump, bumpScale: 0.001 });
  const cloth = new THREE.MeshStandardMaterial({ color: 0x222633, roughness: 0.72 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14110f, roughness: 0.88 });
  const lips = new THREE.MeshStandardMaterial({ color: 0x785f52, roughness: 0.8 });
  const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xe9e5dc, roughness: 0.65 });
  const g = new THREE.Group();
  const hip = new THREE.Group(); g.add(hip);
  const torso = new THREE.Group(); hip.add(torso);
  const pelvis = ball(0.16, cloth); pelvis.scale.set(1.1, 0.8, 0.8); hip.add(pelvis);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.34, 6, 18), cloth);
  chest.position.y = 0.31; chest.scale.set(1, 1, 0.72); chest.castShadow = true; chest.receiveShadow = true; torso.add(chest);
  const waist = ball(0.14, cloth); waist.scale.set(0.95, 1.2, 0.78); waist.position.y = 0.12; torso.add(waist);
  const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.19, 20, 16), cloth);
  shoulder.scale.set(1.15, 0.5, 0.72); shoulder.position.y = 0.52; shoulder.castShadow = true; torso.add(shoulder);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 12), skin);
  neck.position.y = 0.66; neck.castShadow = true; torso.add(neck);
  const head = ball(0.115, skin); head.scale.y = 1.12; head.position.y = 0.79; torso.add(head);
  const hair = ball(0.122, dark); hair.scale.set(1, 0.78, 0.9); hair.position.set(0, 0.84, -0.035); torso.add(hair);
  const bun = ball(0.052, dark); bun.position.set(0, 0.89, -0.13); torso.add(bun);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x292321, roughness: 0.65 });
  [-1, 1].forEach(s => {
    const ear = ball(0.022, skin);
    ear.scale.set(0.65, 1.2, 0.65); ear.position.set(s * 0.112, 0.79, 0); torso.add(ear);
    const eye = ball(0.015, eyeWhite);
    eye.scale.set(1.05, 0.55, 0.4); eye.position.set(s * 0.038, 0.805, 0.107); torso.add(eye);
    const pupil = ball(0.0065, eyeMat);
    pupil.scale.set(1, 1, 0.55); pupil.position.set(s * 0.038, 0.805, 0.114); torso.add(pupil);
    const brow = ball(0.015, dark);
    brow.scale.set(1.1, 0.23, 0.3); brow.position.set(s * 0.038, 0.825, 0.105);
    brow.rotation.z = -s * 0.1; torso.add(brow);
  });
  const nose = ball(0.017, skin);
  nose.scale.set(0.65, 1.25, 0.9); nose.position.set(0, 0.78, 0.112); torso.add(nose);
  const mouth = ball(0.016, lips);
  mouth.scale.set(1.25, 0.3, 0.3); mouth.position.set(0, 0.748, 0.111); torso.add(mouth);
  const j = { hip, torso, sh: [], el: [], th: [], kn: [], feet: [] };
  [-1, 1].forEach((s, i) => {
    const sh = new THREE.Group(); sh.position.set(s * 0.23, 0.56, 0);
    sh.add(ball(0.065, cloth), limb(0.3, 0.055, 0.045, skin));
    const el = new THREE.Group(); el.position.y = -0.3;
    const hand = ball(0.04, skin); hand.scale.set(0.75, 1, 0.55); hand.position.y = -0.3;
    [-1, 0, 1].forEach(finger => {
      const tip = ball(0.009, skin);
      tip.scale.set(0.8, 1.8, 0.8); tip.position.set(finger * 0.016, -0.035, 0); hand.add(tip);
    });
    el.add(ball(0.045, skin), limb(0.28, 0.042, 0.032, skin), hand);
    sh.add(el); torso.add(sh); j.sh[i] = sh; j.el[i] = el;
    const th = new THREE.Group(); th.position.set(s * 0.1, 0, 0);
    th.add(limb(0.46, 0.085, 0.06, cloth));
    const kn = new THREE.Group(); kn.position.y = -0.46;
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.12, 4, 10), dark);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(0, -0.45, 0.08);
    shoe.castShadow = true;
    kn.add(ball(0.06, cloth), limb(0.46, 0.058, 0.04, cloth), shoe);
    th.add(kn); hip.add(th); j.th[i] = th; j.kn[i] = kn; j.feet[i] = shoe;
  });
  g.userData = {
    kind: 'dancer', label: 'Danser', j, cloth, skin, lips,
    params: { pose: 'Staan', costume: '#222633', skinColor: '#c9a58a' }
  };
  lips.color.copy(skin.color).multiplyScalar(0.55);
  g.userData.floorMeshes = [];
  hip.traverse(part => {
    if (part.isMesh) g.userData.floorMeshes.push(part);
  });
  setPose(g, 'Staan');
  return g;
}
const floorActions = new Set(['Meditatie', 'Liggen', 'Kruipen', 'Koprollen']);
const currentAction = name => name === 'Zitten' ? 'Meditatie' : name;

function groundDancer(g, weight = 1, floorOffset = 0) {
  g.updateWorldMatrix(true, true);
  let lowest = Infinity;
  for (const mesh of g.userData.floorMeshes) {
    const positions = mesh.geometry.attributes.position;
    const m = mesh.matrixWorld.elements;
    for (let i = 0; i < positions.count; i++) {
      const y = m[1] * positions.getX(i) + m[5] * positions.getY(i) + m[9] * positions.getZ(i) + m[13];
      lowest = Math.min(lowest, y);
    }
  }
  const verticalScale = g.matrixWorld.elements[5];
  if (Math.abs(verticalScale) > 0.0001) {
    const floorY = g.matrixWorld.elements[13] + floorOffset * (g.parent?.matrixWorld.elements[5] ?? 1);
    g.userData.j.hip.position.y += (floorY - lowest) / verticalScale * weight;
  }
}
function poseVals(name) {
  const p = POSES[currentAction(name)] || POSES['Staan'];
  return [p.y, p.lean, ...p.a[0], ...p.a[1], ...p.l[0], ...p.l[1]];
}
function setCrawlFeet(g, weight) {
  g.userData.j.feet.forEach(foot => {
    foot.position.z = 0.08 * (1 - weight);
    foot.rotation.x = Math.PI / 2 * (1 - weight);
  });
}
function setMeditationLegs(g, weight) {
  g.userData.j.th.forEach((thigh, i) => { thigh.rotation.y = (i ? 1 : -1) * 0.74 * weight; });
}
function applyPoseVals(g, v) {
  const j = g.userData.j; g.userData.pv = v;
  j.hip.position.y = 0.97 + v[0]; j.torso.rotation.x = v[1];
  [0, 1].forEach(i => {
    const s = i ? 1 : -1, ao = v[2 + i * 3], af = v[3 + i * 3], ae = v[4 + i * 3], lf = v[8 + i * 3], lo = v[9 + i * 3], lk = v[10 + i * 3];
    j.sh[i].rotation.set(-af, 0, s * ao); j.el[i].rotation.x = -ae;
    j.th[i].rotation.set(-lf, 0, s * lo); j.kn[i].rotation.x = lk;
  });
}
function setPose(g, name) {
  const pose = name === 'Sprong' ? 'Springen' : currentAction(name);
  const n = POSES[pose] ? pose : 'Staan';
  g.userData.params.pose = n;
  g.userData.j.hip.rotation.x = 0;
  setCrawlFeet(g, n === 'Kruipen' ? 1 : 0);
  applyPoseVals(g, poseVals(n));
  setMeditationLegs(g, n === 'Meditatie' ? 1 : 0);
  if (floorActions.has(n)) groundDancer(g);
}
function setCostume(g, hex) { g.userData.params.costume = hex; g.userData.cloth.color.set(hex); }
function setSkinColor(g, hex) {
  g.userData.params.skinColor = hex;
  g.userData.skin.color.set(hex);
  g.userData.lips.color.copy(g.userData.skin.color).multiplyScalar(0.55);
}
function dancerProps(u) {
  return `<div class="row"><label>Actie voor cue</label><select id="pPose">${Object.keys(POSES).filter(n => n !== 'Sprong').map(n => `<option ${n === u.params.pose ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="row"><label>Kostuumkleur</label><input type="color" id="pCost" value="${u.params.costume}"></div>
      <div class="row"><label>Huidskleur</label><input type="color" id="pSkinColor" value="${u.params.skinColor || '#c9a58a'}"></div>`;
}

function simpleItem(geo, color, y, kind, label, extra = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color, roughness: kind === 'screen' ? 0.82 : 0.38,
    metalness: kind === 'cylinder' ? 0.24 : 0.04,
    clearcoat: kind === 'platform' ? 0.25 : 0.08,
    clearcoatRoughness: 0.28,
    ...extra
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y; m.castShadow = true; m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m);
  g.userData = { kind, label, mesh: m, params: { color: '#' + new THREE.Color(color).getHexString() } };
  return g;
}
const makeBox = () => simpleItem(new THREE.BoxGeometry(1, 1, 1), 0x8a8f9c, 0.5, 'box', 'Kubus');
const makePlatform = () => simpleItem(new THREE.BoxGeometry(2, 0.4, 2), 0x20242e, 0.2, 'platform', 'Podium');
const makeScreen = () => simpleItem(new THREE.PlaneGeometry(3, 2), 0xf2f2f2, 1.5, 'screen', 'Scherm', { side: THREE.DoubleSide, roughness: 0.9 });
const makeCylinder = () => simpleItem(new THREE.CylinderGeometry(0.3, 0.3, 2.2, 32), 0x9aa0ad, 1.1, 'cylinder', 'Zuil', { roughness: 0.4, metalness: 0.2 });

// ---------- Lampen ----------
// Elk lamptype heeft eigen standaardwaarden die kloppen met de praktijk:
// profielspot = scherpe rand en smalle bundel, wash = brede, zachte bundel.
const LAMP_TYPES = {
  profile:    { label: 'Profielspot', angle: 19, penumbra: 0.08, intensity: 200, color: '#ffffff', mount: 'bar',   hard: true },
  fresnel:    { label: 'Fresnel',     angle: 35, penumbra: 0.65, intensity: 150, color: '#ffe2b8', mount: 'bar',   hard: false },
  par:        { label: 'PAR',         angle: 24, penumbra: 0.30, intensity: 160, color: '#ffd9a0', mount: 'bar',   hard: false },
  wash:       { label: 'Wash',        angle: 60, penumbra: 1.00, intensity: 110, color: '#b8d4ff', mount: 'bar',   hard: false },
  sidetower:  { label: 'Zijlicht',    angle: 28, penumbra: 0.35, intensity: 170, color: '#ffffff', mount: 'tower', hard: false },
  floorlight: { label: 'Vloerlamp',   angle: 40, penumbra: 0.50, intensity: 100, color: '#ffffff', mount: 'floor', hard: false },
  ledbar:     { label: 'Ledbalk (10 lampjes)', angle: 32, penumbra: 0.45, intensity: 40, color: '#ffffff', mount: 'bar', hard: false, ledCount: 10 }
};

function makeStand() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.4, metalness: 0.6 });
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1, 10), mat);
  pole.castShadow = true;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.05, 20), mat);
  base.position.y = 0.025;
  g.add(pole, base);
  g.userData.pole = pole;
  return g;
}

function makeLamp(type) {
  const t = LAMP_TYPES[type];
  const g = new THREE.Group();
  g.rotation.order = 'YXZ'; // pan eerst, dan kantelen
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.4, metalness: 0.6 });
  const lenses = [];

  if (t.ledCount) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.13, 0.18), bodyMat);
    g.add(housing);
    for (let i = 0; i < t.ledCount; i++) {
      const x = (i - (t.ledCount - 1) / 2) * 0.18;
      const rim = new THREE.Mesh(new THREE.RingGeometry(0.047, 0.064, 16), bodyMat);
      rim.position.set(x, 0, 0.096);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.047, 16),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(t.color) }));
      lens.position.set(x, 0, 0.098);
      g.add(rim, lens);
      lenses.push(lens);
    }
  } else {
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 0.35, 16), bodyMat);
    housing.rotation.x = Math.PI / 2;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(t.color) }));
    lens.position.z = 0.18; // de lamp kijkt langs zijn +z as
    g.add(housing, lens);
    lenses.push(lens);
  }

  if (t.mount === 'floor') {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 20), bodyMat);
    foot.position.y = -0.12;
    g.add(foot);
  }

  // Het echte licht: SpotLight met fysisch kloppende afname met afstand
  const spots = [], cones = [];
  for (let i = 0; i < (t.ledCount || 1); i++) {
    const x = t.ledCount ? (i - (t.ledCount - 1) / 2) * 0.18 : 0;
    const spot = new THREE.SpotLight(new THREE.Color(t.color), t.intensity, 40,
      THREE.MathUtils.degToRad(t.angle), t.penumbra, 2);
    spot.position.x = x;
    spot.castShadow = !t.ledCount;
    if (spot.castShadow) {
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.bias = -0.0004;
      spot.shadow.radius = t.hard ? 1 : 6;
      spot.shadow.camera.near = 0.5;
      spot.shadow.camera.far = 40;
    }
    g.add(spot);
    g.add(spot.target);
    spot.target.position.set(x, 0, 5);
    const cone = makeCone(spot);
    cone.position.copy(spot.position);
    g.add(cone);
    spots.push(spot);
    cones.push(cone);
  }

  g.userData = {
    kind: 'lamp', lampType: type, label: t.label, lens: lenses[0], lenses, spot: spots[0], spots,
    cone: cones[0], cones, maxIntensity: t.intensity,
    params: { intensity: 100, angle: t.angle, penumbra: t.penumbra, color: t.color, on: true }
  };
  if (t.mount === 'tower') g.userData.stand = makeStand();
  return g;
}

const beamUniforms = { haze: { value: 0.25 } };
function makeCone(spot) {
  const geo = new THREE.ConeGeometry(1, 1, 48, 1, true);
  geo.translate(0, -0.5, 0);
  geo.rotateX(-Math.PI / 2); // punt bij de lamp, opening naar +z
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { ...beamUniforms, color: { value: new THREE.Color() }, power: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vT;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - w.xyz); vT = position.z; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 color; uniform float haze, power; varying vec3 vN; varying vec3 vV; varying float vT;
      void main() {
        float edge = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.0);
        float along = (1.0 - vT) * smoothstep(0.0, 0.08, vT);
        float a = clamp(edge * along * haze * power * 0.12, 0.0, 0.18);
        gl_FragColor = vec4(color, a);
      }`
  });
  const cone = new THREE.Mesh(geo, mat);
  cone.userData.isCone = true;
  cone.frustumCulled = false;
  return cone;
}

function updateCone(g) {
  const u = g.userData;
  u.spots.forEach((spot, i) => {
    const cone = u.cones[i];
    const len = Math.min(spot.position.distanceTo(spot.target.position), 16);
    const radius = Math.tan(spot.angle) * len;
    cone.scale.set(radius, radius, len);
    cone.material.uniforms.color.value.copy(spot.color);
    cone.material.uniforms.power.value = u.params.on ? u.params.intensity / 100 : 0;
    cone.visible = u.params.on;
  });
}

function updateStand(g) {
  const s = g.userData.stand;
  if (!s) return;
  const h = Math.max(g.position.y - 0.05, 0.1);
  s.position.set(g.position.x, 0, g.position.z);
  s.userData.pole.scale.y = h;
  s.userData.pole.position.y = h / 2;
}

function setLampDistance(g, distance) {
  g.userData.spots.forEach(spot => spot.target.position.set(spot.position.x, 0, distance));
}

function lampCount() { return items.filter(g => g.userData.kind === 'lamp').length; }

function notify(msg) {
  const b = document.getElementById('propsBody');
  b.className = 'hint';
  b.textContent = msg;
}

// ---------- Ongedaan maken ----------
let undoHistory = [];
let redoHistory = [];
let historyReady = false;
let restoringHistory = false;

function pushUndo() {
  if (!historyReady || restoringHistory) return;
  const state = { scene: serialize(false), music: musicData };
  const latest = undoHistory[undoHistory.length - 1];
  if (latest?.scene === state.scene && latest.music === state.music) return;
  undoHistory.push(state);
  if (undoHistory.length > 50) undoHistory.shift();
  redoHistory = [];
  updateUndoButton();
}

function updateUndoButton() {
  document.getElementById('btnUndo').disabled = undoHistory.length === 0;
  document.getElementById('btnRedo').disabled = redoHistory.length === 0;
}

function restoreHistoryState(state) {
  restoringHistory = true;
  try {
    const data = JSON.parse(state.scene);
    data.music = state.music;
    loadData(data);
    return true;
  } catch (err) {
    notify('De vorige versie kon niet worden hersteld: ' + err.message);
    return false;
  } finally {
    restoringHistory = false;
  }
}

function undoLast() {
  if (!undoHistory.length) return;
  const previous = undoHistory[undoHistory.length - 1];
  const current = { scene: serialize(false), music: musicData };
  if (!restoreHistoryState(previous)) return;
  undoHistory.pop();
  redoHistory.push(current);
  if (redoHistory.length > 50) redoHistory.shift();
  updateUndoButton();
}

function redoLast() {
  if (!redoHistory.length) return;
  const next = redoHistory[redoHistory.length - 1];
  const current = { scene: serialize(false), music: musicData };
  if (!restoreHistoryState(next)) return;
  redoHistory.pop();
  undoHistory.push(current);
  if (undoHistory.length > 50) undoHistory.shift();
  updateUndoButton();
}

document.getElementById('btnUndo').onclick = undoLast;
document.getElementById('btnRedo').onclick = redoLast;

// ---------- Toevoegen, selecteren, verwijderen ----------
function addItem(kind, pos) {
  let g;
  if (kind === 'dancer') g = makeDancer();
  else if (kind === 'box') g = makeBox();
  else if (kind === 'platform') g = makePlatform();
  else if (kind === 'screen') g = makeScreen();
  else if (kind === 'cylinder') g = makeCylinder();
  else if (LAMP_TYPES[kind]) {
    if (lampCount() >= MAX_LAMPS) { notify('Maximaal ' + MAX_LAMPS + ' lampen. Verwijder eerst een lamp.'); return null; }
    g = makeLamp(kind);
  } else return null;

  g.userData.id = idCounter++;
  const isLamp = g.userData.kind === 'lamp';
  if (pos) g.position.copy(pos);
  else if (isLamp) {
    const t = LAMP_TYPES[kind];
    if (t.mount === 'tower') g.position.set(-floorW / 2 - 0.5, 3.2, 0);
    else if (t.mount === 'floor') g.position.set(0, 0.15, floorD / 2 - 1);
    else g.position.set((Math.random() - 0.5) * 4, 5, -1 + (Math.random() - 0.5) * 2);
    aimLamp(g, new THREE.Vector3(0, 0.9, 0));
  } else {
    g.position.set((Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3);
  }
  scene.add(g);
  if (g.userData.stand) scene.add(g.userData.stand);
  items.push(g);
  if (isLamp) applyLamp(g);
  select(g);
  return g;
}

function aimLamp(g, point) {
  g.lookAt(point); // een groep kijkt met +z naar het punt
  setLampDistance(g, Math.max(point.distanceTo(g.position), 1));
}

function select(g, additive = false, keepToolsOpen = false) {
  if (!additive) selectedItems.clear();
  if (g) {
    if (additive && selectedItems.has(g)) selectedItems.delete(g);
    else selectedItems.add(g);
  }
  setSelectionPrimary(g, keepToolsOpen);
}

function setSelectionPrimary(g, keepToolsOpen = false) {
  selected = g && selectedItems.has(g) ? g : (selectedItems.values().next().value || null);
  if (selected && selectedItems.size === 1) transform.attach(selected); else transform.detach();
  document.body.classList.toggle('sel', selectedItems.size > 0);
  const propsOpen = keepToolsOpen && matchMedia('(max-width: 700px)').matches
    ? false
    : selectedItems.size > 0;
  document.body.classList.toggle('props-open', propsOpen);
  document.getElementById('btnPropsToggle').setAttribute('aria-expanded', String(propsOpen));
  if (selectedItems.size > 0 && !keepToolsOpen) {
    document.body.classList.remove('tools-open');
    document.getElementById('btnToolsToggle').setAttribute('aria-expanded', 'false');
  }
  renderObjectList();
  renderProps();
}

function toggleSelection(g, shouldSelect) {
  if (shouldSelect) selectedItems.add(g);
  else selectedItems.delete(g);
  setSelectionPrimary(selectedItems.has(g) ? g : null, true);
}

function renderObjectList() {
  const list = document.getElementById('objectList');
  if (!list) return;
  const entries = items.filter(g => ['lamp', 'dancer'].includes(g.userData.kind));
  list.innerHTML = entries.length ? entries.map(g => {
    const u = g.userData;
    const title = u.kind === 'lamp' ? `${u.label} ${u.id}` : `Danser ${u.id}`;
    return `<label class="object-entry ${selectedItems.has(g) ? 'selected' : ''}">
      <input type="checkbox" class="object-entry-check" data-id="${u.id}" ${selectedItems.has(g) ? 'checked' : ''} aria-label="Selecteer ${title}">
      <span class="object-entry-name">${title}</span>
      <span class="object-entry-kind">${u.kind === 'lamp' ? 'Lamp' : 'Danser'}</span>
    </label>`;
  }).join('') : '<span class="hint">Voeg lampen of dansers toe.</span>';
  list.querySelectorAll('.object-entry-check').forEach(input => {
    input.onchange = () => {
      const g = entries.find(item => item.userData.id === +input.dataset.id);
      if (g) toggleSelection(g, input.checked);
    };
  });
  const count = selectedItems.size;
  const deleteButton = document.getElementById('btnDelete');
  deleteButton.textContent = count > 1 ? `Verwijder selectie (${count})` : 'Verwijder selectie';
  document.getElementById('btnDuplicate').disabled = count !== 1;
  document.getElementById('clearActorLightSelection').disabled = count === 0;
}

document.getElementById('selectAllActorsLights').onclick = () => {
  selectedItems.clear();
  items.filter(g => ['lamp', 'dancer'].includes(g.userData.kind)).forEach(g => selectedItems.add(g));
  setSelectionPrimary(null, true);
};
document.getElementById('clearActorLightSelection').onclick = () => select(null);

function disposeItem(g) {
  scene.remove(g);
  if (g.userData.stand) scene.remove(g.userData.stand);
  g.userData.spots?.forEach(spot => spot.dispose());
}

function removeSelected() {
  if (!selectedItems.size) return;
  pushUndo();
  const removing = [...selectedItems];
  select(null);
  removing.forEach(g => {
    disposeItem(g);
    items.splice(items.indexOf(g), 1);
  });
  renderObjectList();
}

function duplicateSelected() {
  if (!selected) return;
  pushUndo();
  const u = selected.userData;
  const key = u.kind === 'lamp' ? u.lampType : u.kind;
  const p = selected.position.clone().add(new THREE.Vector3(0.8, 0, 0.8));
  const src = selected;
  const copy = addItem(key, p);
  if (!copy) return;
  copy.rotation.copy(src.rotation);
  copy.scale.copy(src.scale);
  if (u.kind === 'dancer') {
    setPose(copy, u.params.pose);
    setCostume(copy, u.params.costume);
    setSkinColor(copy, u.params.skinColor || '#c9a58a');
  }
  if (u.kind === 'lamp') {
    Object.assign(copy.userData.params, u.params);
    setLampDistance(copy, u.spot.target.position.z);
    applyLamp(copy);
  } else if (u.params?.color) {
    setObjectColor(copy, u.params.color);
  }
}

// ---------- Eigenschappen ----------
const GEL_FILTERS = [
  ['Lee', '002', 'Rose Pink', '#f3a0bd'], ['Lee', '003', 'Lavender Blue', '#aaa0e8'],
  ['Lee', '007', 'Pale Yellow', '#fff2a8'], ['Lee', '009', 'Pale Amber Gold', '#ffd66f'],
  ['Lee', '010', 'Medium Yellow', '#ffe65a'], ['Lee', '013', 'Straw Tint', '#f4df9a'],
  ['Lee', '015', 'Deep Straw', '#ffbd42'], ['Lee', '019', 'Fire', '#ff7a32'],
  ['Lee', '020', 'Medium Amber', '#ffad1f'], ['Lee', '024', 'Scarlet', '#ff3b35'],
  ['Lee', '026', 'Bright Red', '#ff1f38'], ['Lee', '029', 'Plasa Red', '#ed2354'],
  ['Lee', '046', 'Dark Magenta', '#d31466'], ['Lee', '047', 'Light Rose', '#ff6eb5'],
  ['Lee', '049', 'Medium Purple', '#933ac7'], ['Lee', '052', 'Light Lavender', '#c6b1ef'],
  ['Lee', '058', 'Lavender', '#9d82ed'], ['Lee', '061', 'Mist Blue', '#63aee8'],
  ['Lee', '079', 'Azure Blue', '#1e75d7'], ['Lee', '119', 'Dark Blue', '#27499f'],
  ['Lee', '132', 'Medium Blue', '#1e73be'], ['Lee', '139', 'Primary Green', '#20a95a'],
  ['Lee', '147', 'Apricot', '#ffa05a'], ['Lee', '164', 'Flame Red', '#ed2d22'],
  ['Lee', '181', 'Congo Blue', '#28248f'], ['Lee', '201', 'Full C.T. Blue', '#82b9ff'],
  ['Lee', '202', 'Half C.T. Blue', '#9dccff'], ['Lee', '204', 'Full C.T. Orange', '#ffc173'],
  ['Lee', '205', 'Half C.T. Orange', '#ffd19a'], ['Lee', '269', 'Cobalt Blue', '#3e56a9'],
  ['Lee', '700', 'Perfect Lavender', '#c0a9ea'], ['Lee', '797', 'Deep Purple', '#4b2a8d'],
  ['Lee', '798', 'Chrysalis Pink', '#f78ed1'], ['Lee', '900', 'Clear', '#ffffff'],
  ['Rosco', '01', 'Light Bastard Amber', '#fff1bd'], ['Rosco', '02', 'Bastard Amber', '#ffe0a3'],
  ['Rosco', '04', 'Medium Bastard Amber', '#ffd18f'], ['Rosco', '09', 'Pale Amber Gold', '#ffd46a'],
  ['Rosco', '10', 'Medium Yellow', '#ffe45b'], ['Rosco', '12', 'Straw', '#ead58a'],
  ['Rosco', '19', 'Fire', '#ff7838'], ['Rosco', '20', 'Medium Amber', '#ffa51f'],
  ['Rosco', '24', 'Scarlet', '#f52f31'], ['Rosco', '26', 'Light Red', '#f44a58'],
  ['Rosco', '32', 'Medium Salmon', '#ff7e73'], ['Rosco', '46', 'Magenta', '#d42a78'],
  ['Rosco', '47', 'Light Rose', '#ff73ad'], ['Rosco', '52', 'Light Lavender', '#c4b2ef'],
  ['Rosco', '56', 'Gypsy Lavender', '#9475df'], ['Rosco', '58', 'Lavender', '#a68ae8'],
  ['Rosco', '68', 'Sky Blue', '#63b7e8'], ['Rosco', '69', 'Brilliant Blue', '#1f6eca'],
  ['Rosco', '71', 'Sea Blue', '#2879a9'], ['Rosco', '75', 'Night Blue', '#303c99'],
  ['Rosco', '79', 'Bright Blue', '#266dd1'], ['Rosco', '80', 'Primary Blue', '#355fd3'],
  ['Rosco', '89', 'Moss Green', '#79a34a'], ['Rosco', '91', 'Primary Green', '#28a85c'],
  ['Rosco', '93', 'Deep Purple', '#672b91'], ['Rosco', '96', 'Lime', '#b4d85a']
];
const SWATCHES = GEL_FILTERS.slice(0, 18).map(f => [f[2], f[3]]);

function applyLamp(g) {
  const u = g.userData, p = u.params;
  u.spots.forEach(spot => {
    spot.intensity = p.on ? u.maxIntensity * p.intensity / 100 : 0;
    spot.angle = THREE.MathUtils.degToRad(p.angle);
    spot.penumbra = p.penumbra;
    spot.color.set(p.color);
  });
  const lensBrightness = p.on ? Math.max(p.intensity / 100, 0.08) : 0.08;
  u.lenses.forEach(lens => lens.material.color.set(p.color).multiplyScalar(lensBrightness));
  updateCone(g);
}

function setObjectColor(g, hex) {
  g.userData.params.color = hex;
  if (g.userData.mesh?.material) g.userData.mesh.material.color.set(hex);
}

function renderProps() {
  const body = document.getElementById('propsBody');
  if (selectedItems.size > 1) {
    renderMultiProps(body);
    return;
  }
  if (!selected) {
    body.className = 'hint';
    body.textContent = 'Klik een lamp, danser of object om het aan te passen.';
    return;
  }
  body.className = '';
  const u = selected.userData;
  let html = `<div class="row"><strong>${u.label}</strong></div>`;
  if (u.kind === 'lamp') {
    const p = u.params;
    const gelOptions = GEL_FILTERS.map(f =>
      `<option value="${f[3]}" data-filter="${f[0]} ${f[1]}">${f[0]} ${f[1]} - ${f[2]}</option>`
    ).join('');
    html += `
      <div class="row"><label>Aan <input type="checkbox" id="pOn" ${p.on ? 'checked' : ''}></label></div>
      <div class="row"><label>Sterkte <span id="vInt">${p.intensity}%</span></label>
        <input type="range" id="pInt" min="0" max="100" step="1" value="${p.intensity}"></div>
      <div class="row"><label>Kleur</label>
        <input type="color" id="pCol" value="${p.color}" title="Volledig kleurwiel"></div>
      <details class="advanced-settings"><summary>Meer instellingen</summary>
      <div class="row"><label>Bundelhoek <span id="vAng">${p.angle}°</span></label>
        <input type="range" id="pAng" min="5" max="75" step="1" value="${p.angle}"></div>
      <div class="row"><label>Zachtheid rand <span id="vPen">${Math.round(p.penumbra * 100)}%</span></label>
        <input type="range" id="pPen" min="0" max="1" step="0.01" value="${p.penumbra}"></div>
      <div class="row"><label>Officieel filter <span id="vFilter">Lee/Rosco</span></label>
        <select id="pFilter"><option value="">Kies Lee of Rosco filter</option>${gelOptions}</select>
        <div class="swatches">${SWATCHES.map(s => `<div class="swatch" title="${s[0]}" data-c="${s[1]}" style="background:${s[1]}"></div>`).join('')}</div></div>
      <div class="row"><label>Draaien links/rechts <span id="vPan">${Math.round(R2D(selected.rotation.y))}°</span></label>
        <input type="range" id="pPan" min="-180" max="180" step="1" value="${Math.round(R2D(selected.rotation.y))}"></div>
      <div class="row"><label>Kantelen omlaag <span id="vTilt">${Math.round(R2D(selected.rotation.x))}°</span></label>
        <input type="range" id="pTilt" min="-30" max="90" step="1" value="${Math.round(R2D(selected.rotation.x))}"></div>
      <div class="row"><label>Hoogte <span id="vH">${selected.position.y.toFixed(1)} m</span></label>
        <input type="range" id="pH" min="0.1" max="7" step="0.1" value="${selected.position.y}"></div>
      <div class="row"><button id="btnAim">Richt op midden van de vloer</button></div>
      </details>`;
  } else {
    const deg = Math.round(THREE.MathUtils.radToDeg(selected.rotation.y));
    if (u.kind === 'dancer') html += dancerProps(u);
    else if (u.params?.color) html += `
      <div class="row"><label>Objectkleur</label>
        <input type="color" id="pObjectCol" value="${u.params.color}" title="Officiële kleurwiel"></div>`;
    html += '<details class="advanced-settings"><summary>Meer instellingen</summary>';
    html += `
      <div class="row"><label>Draaiing <span id="vRot">${deg}°</span></label>
        <input type="range" id="pRot" min="-180" max="180" step="5" value="${deg}"></div>
      <div class="row"><label>Schaal <span id="vSc">${selected.scale.x.toFixed(1)}x</span></label>
        <input type="range" id="pSc" min="0.5" max="3" step="0.1" value="${selected.scale.x}"></div>
      </details>`;
  }
  body.innerHTML = html;
  bindProps();
}

function renderMultiProps(body) {
  const selectedArray = [...selectedItems];
  const dancers = selectedArray.filter(g => g.userData.kind === 'dancer');
  const lamps = selectedArray.filter(g => g.userData.kind === 'lamp');
  const otherCount = selectedArray.length - dancers.length - lamps.length;
  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  let html = `<div class="row"><strong>${selectedArray.length} objecten geselecteerd</strong>
    <p class="hint">Instellingen gelden voor alle geselecteerde lampen of dansers. Verplaatsen doe je per object.</p></div>`;

  if (dancers.length) {
    const poses = dancers.map(g => g.userData.params.pose);
    const poseValue = poses.every(pose => pose === poses[0]) ? poses[0] : '';
    const poseOptions = Object.keys(POSES).filter(name => name !== 'Sprong')
      .map(name => `<option value="${name}" ${name === poseValue ? 'selected' : ''}>${name}</option>`).join('');
    html += `<section class="bulk-properties">
      <strong>${dancers.length} dansers</strong>
      <div class="row"><label for="multiDancerPose">Actie voor iedereen</label>
        <select id="multiDancerPose">${poseValue ? '' : '<option value="" selected disabled>Verschillende acties</option>'}${poseOptions}</select></div>
      <div class="row"><label>Kostuumkleur</label><input type="color" id="multiDancerCost" value="${dancers[0].userData.params.costume}"></div>
      <div class="row"><label>Huidskleur voor iedereen</label><input type="color" id="multiDancerSkinColor" value="${dancers[0].userData.params.skinColor || '#c9a58a'}"></div>
    </section>`;
  }
  if (lamps.length) {
    const params = lamps.map(g => g.userData.params);
    const allOn = params.every(p => p.on), mixedOn = params.some(p => p.on) && !allOn;
    html += `<section class="bulk-properties">
      <strong>${lamps.length} lampen</strong>
      <div class="row"><label>Aan voor iedereen <input type="checkbox" id="multiLampOn" ${allOn ? 'checked' : ''} ${mixedOn ? 'data-mixed="true"' : ''}></label></div>
      <div class="row"><label>Sterkte <span id="multiLampIntensityValue">${Math.round(average(params.map(p => p.intensity)))}%</span></label>
        <input type="range" id="multiLampIntensity" min="0" max="100" step="1" value="${Math.round(average(params.map(p => p.intensity)))}"></div>
      <div class="row"><label>Kleur</label><input type="color" id="multiLampColor" value="${params[0].color}"></div>
      <details class="advanced-settings"><summary>Meer instellingen voor lampen</summary>
        <div class="row"><label>Bundelhoek <span id="multiLampAngleValue">${Math.round(average(params.map(p => p.angle)))}°</span></label>
          <input type="range" id="multiLampAngle" min="5" max="75" step="1" value="${Math.round(average(params.map(p => p.angle)))}"></div>
      </details>
    </section>`;
  }
  if (otherCount) html += `<p class="hint">${otherCount} ander${otherCount === 1 ? '' : 'e'} object${otherCount === 1 ? '' : 'en'}: gebruik de lijst om alleen lampen en dansers te selecteren.</p>`;
  body.className = '';
  body.innerHTML = html;
  bindMultiProps(dancers, lamps);
}

function bindMultiProps(dancers, lamps) {
  const $ = id => document.getElementById(id);
  const recordEdit = id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', pushUndo);
    el.addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
  };
  const setForAll = (targets, update) => targets.forEach(update);

  if (dancers.length) {
    recordEdit('multiDancerPose');
    recordEdit('multiDancerCost');
    recordEdit('multiDancerSkinColor');
    $('multiDancerPose').onchange = e => {
      pushUndo();
      setForAll(dancers, g => setPose(g, e.target.value));
    };
    $('multiDancerCost').oninput = e => setForAll(dancers, g => setCostume(g, e.target.value));
    $('multiDancerSkinColor').oninput = e => setForAll(dancers, g => setSkinColor(g, e.target.value));
  }
  if (lamps.length) {
    recordEdit('multiLampOn');
    recordEdit('multiLampIntensity');
    recordEdit('multiLampColor');
    recordEdit('multiLampAngle');
    $('multiLampOn').indeterminate = $('multiLampOn').dataset.mixed === 'true';
    $('multiLampOn').onchange = e => {
      pushUndo();
      setForAll(lamps, g => { g.userData.params.on = e.target.checked; applyLamp(g); });
    };
    $('multiLampIntensity').oninput = e => {
      $('multiLampIntensityValue').textContent = `${e.target.value}%`;
      setForAll(lamps, g => { g.userData.params.intensity = +e.target.value; applyLamp(g); });
    };
    $('multiLampColor').oninput = e => setForAll(lamps, g => { g.userData.params.color = e.target.value; applyLamp(g); });
    $('multiLampAngle').oninput = e => {
      $('multiLampAngleValue').textContent = `${e.target.value}°`;
      setForAll(lamps, g => { g.userData.params.angle = +e.target.value; applyLamp(g); });
    };
  }
}

function syncAngles() {
  const pan = document.getElementById('pPan'), tilt = document.getElementById('pTilt');
  if (!pan || !selected) return;
  pan.value = Math.round(R2D(selected.rotation.y)); tilt.value = Math.round(R2D(selected.rotation.x));
  document.getElementById('vPan').textContent = pan.value + '°'; document.getElementById('vTilt').textContent = tilt.value + '°';
}

function bindProps() {
  const u = selected.userData;
  const $ = id => document.getElementById(id);
  const recordPropertyEdit = id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', pushUndo);
    el.addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
  };
  if (u.kind === 'lamp') {
    const p = u.params;
    ['pInt', 'pAng', 'pPen', 'pCol', 'pFilter', 'pH', 'pPan', 'pTilt'].forEach(recordPropertyEdit);
    $('pOn').onchange = e => { pushUndo(); p.on = e.target.checked; applyLamp(selected); };
    $('pInt').oninput = e => { p.intensity = +e.target.value; $('vInt').textContent = p.intensity + '%'; applyLamp(selected); };
    $('pAng').oninput = e => { p.angle = +e.target.value; $('vAng').textContent = p.angle + '°'; applyLamp(selected); };
    $('pPen').oninput = e => { p.penumbra = +e.target.value; $('vPen').textContent = Math.round(p.penumbra * 100) + '%'; applyLamp(selected); };
    $('pCol').oninput = e => { p.color = e.target.value; $('vFilter').textContent = 'Eigen kleurenwiel'; applyLamp(selected); };
    $('pFilter').onchange = e => {
      pushUndo();
      const option = e.target.selectedOptions[0];
      p.color = e.target.value;
      $('pCol').value = p.color;
      $('vFilter').textContent = option?.dataset.filter || 'Eigen kleurenwiel';
      applyLamp(selected);
    };
    document.querySelectorAll('.swatch').forEach(s => s.onclick = () => {
      pushUndo(); p.color = s.dataset.c; $('pCol').value = p.color;
      $('vFilter').textContent = 'Snelsuggestie';
      applyLamp(selected);
    });
    $('pH').oninput = e => { selected.position.y = +e.target.value; $('vH').textContent = (+e.target.value).toFixed(1) + ' m'; };
    $('pPan').oninput = e => { selected.rotation.z = 0; selected.rotation.y = D2R(+e.target.value); $('vPan').textContent = e.target.value + '°'; };
    $('pTilt').oninput = e => { selected.rotation.z = 0; selected.rotation.x = D2R(+e.target.value); $('vTilt').textContent = e.target.value + '°'; };
    $('btnAim').onclick = () => { pushUndo(); aimLamp(selected, new THREE.Vector3(0, 0.9, 0)); applyLamp(selected); syncAngles(); };
    void 0; const _unused = () => { aimLamp(selected, new THREE.Vector3(0, 0.9, 0)); applyLamp(selected); };
  } else {
    if (u.kind === 'dancer') {
      recordPropertyEdit('pPose');
      recordPropertyEdit('pCost');
      recordPropertyEdit('pSkinColor');
      $('pPose').onchange = e => { pushUndo(); setPose(selected, e.target.value); };
      $('pCost').oninput = e => setCostume(selected, e.target.value);
      $('pSkinColor').oninput = e => setSkinColor(selected, e.target.value);
    } else if (u.params?.color) {
      recordPropertyEdit('pObjectCol');
      $('pObjectCol').oninput = e => setObjectColor(selected, e.target.value);
    }
    recordPropertyEdit('pRot');
    recordPropertyEdit('pSc');
    $('pRot').oninput = e => { selected.rotation.y = THREE.MathUtils.degToRad(+e.target.value); $('vRot').textContent = e.target.value + '°'; };
    $('pSc').oninput = e => { selected.scale.setScalar(+e.target.value); $('vSc').textContent = (+e.target.value).toFixed(1) + 'x'; };
  }
}

// ---------- Selecteren met de muis ----------
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = null;
renderer.domElement.addEventListener('pointerdown', e => { downPos = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downPos || e.button !== 0) return;
  if (Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) > 4) return;
  if (playing || transform.dragging || transform.axis) return; // klik op de pijlen telt niet als selecteren
  const r = renderer.domElement.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  const meshes = [];
  items.forEach(g => g.traverse(o => { if (o.isMesh && !o.userData.isCone) { o.userData.root = g; meshes.push(o); } }));
  const hit = raycaster.intersectObjects(meshes, false)[0];
  select(hit ? hit.object.userData.root : null, e.shiftKey);
});

// ---------- Knoppen ----------
document.querySelectorAll('.add').forEach(b => b.onclick = () => { pushUndo(); addItem(b.dataset.add); });
document.getElementById('btnDelete').onclick = removeSelected;
document.getElementById('btnDuplicate').onclick = duplicateSelected;

window.addEventListener('keydown', e => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoLast(); else undoLast();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redoLast();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
  if (e.key === 'r' || e.key === 'R') transform.setMode(transform.mode === 'translate' ? 'rotate' : 'translate');
  if (e.key === 'Escape') select(null);
});

// ---------- Camera ----------
const viewBtns = { free: 'viewFree', top: 'viewTop', aud: 'viewAudience' };
function setView(v) {
  Object.values(viewBtns).forEach(id => document.getElementById(id).classList.remove('active'));
  document.getElementById(viewBtns[v]).classList.add('active');
  if (v === 'top') camera.position.set(0.01, Math.max(floorW, floorD) * 1.5, 0.01);
  if (v === 'aud') camera.position.set(0, 2.2, floorD / 2 + 7);
  if (v === 'free') camera.position.set(floorW * 0.8, floorW * 0.7, floorD * 1.2);
  orbit.target.set(0, v === 'aud' ? 1.2 : 0.5, 0);
  orbit.update();
}
document.getElementById('viewFree').onclick = () => setView('free');
document.getElementById('viewTop').onclick = () => setView('top');
document.getElementById('viewAudience').onclick = () => setView('aud');

const fullscreenButton = document.getElementById('btnFullscreen');
fullscreenButton.onclick = async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (err) {
    notify('Volledig scherm wordt door deze browser niet ondersteund.');
  }
};
document.addEventListener('fullscreenchange', () => {
  fullscreenButton.textContent = document.fullscreenElement ? 'Sluit volledig scherm' : 'Volledig scherm';
  fullscreenButton.classList.toggle('active', !!document.fullscreenElement);
});

document.querySelectorAll('.panel').forEach(panel => {
  const handle = panel.querySelector('h3');
  let drag = null;
  handle.addEventListener('pointerdown', e => {
    if (matchMedia('(max-width: 700px)').matches) return;
    const rect = panel.getBoundingClientRect();
    panel.style.left = rect.left + 'px';
    panel.style.top = rect.top + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.width = rect.width + 'px';
    drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', e => {
    if (!drag) return;
    const rect = panel.getBoundingClientRect();
    const left = Math.max(0, Math.min(innerWidth - rect.width, e.clientX - drag.dx));
    const top = Math.max(56, Math.min(innerHeight - rect.height, e.clientY - drag.dy));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  });
  handle.addEventListener('pointerup', () => { drag = null; });
  handle.addEventListener('pointercancel', () => { drag = null; });
});

document.getElementById('btnToolsToggle').onclick = e => {
  const open = document.body.classList.toggle('tools-open');
  if (open) {
    document.body.classList.remove('props-open');
    document.getElementById('btnPropsToggle').setAttribute('aria-expanded', 'false');
  }
  e.currentTarget.setAttribute('aria-expanded', String(open));
};
document.getElementById('btnPropsToggle').onclick = e => {
  const open = document.body.classList.toggle('props-open');
  if (open) {
    document.body.classList.remove('tools-open');
    document.getElementById('btnToolsToggle').setAttribute('aria-expanded', 'false');
  }
  e.currentTarget.setAttribute('aria-expanded', String(open));
};

document.getElementById('btnHouse').onclick = e => {
  pushUndo();
  houseOn = !houseOn;
  ambient.intensity = houseOn ? 0.9 : 0;
  scene.background.set(houseOn ? 0x1a1d26 : 0x030407);
  e.target.classList.toggle('active', houseOn);
};

document.getElementById('floorSize').onchange = e => {
  const [w, d] = e.target.value.split('x').map(Number);
  floorW = w; floorD = d; buildRoom(); setView('free');
};
document.getElementById('floorSize').addEventListener('pointerdown', pushUndo);
document.getElementById('floorSize').addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
document.getElementById('floorColor').oninput = e => {
  floorColor = e.target.value;
  floorMaterial.color.set(floorColor);
};
document.getElementById('floorColor').addEventListener('pointerdown', pushUndo);
document.getElementById('floorColor').addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
document.getElementById('wallColor').oninput = e => {
  wallColor = e.target.value;
  wallMaterial.color.set(wallColor);
};
document.getElementById('wallColor').addEventListener('pointerdown', pushUndo);
document.getElementById('wallColor').addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });

// ---------- Opslaan en laden ----------
function serialize(includeMusic = true) {
  const data = {
    floor: document.getElementById('floorSize').value,
    floorColor,
    wallColor,
    haze: +document.getElementById('hazeSlider').value / 100,
    houseOn,
    ...(includeMusic ? { music: musicData } : {}),
    cues,
    items: items.map(g => ({
      id: g.userData.id,
      key: g.userData.kind === 'lamp' ? g.userData.lampType : g.userData.kind,
      pos: g.position.toArray(),
      rot: [g.rotation.x, g.rotation.y, g.rotation.z],
      scale: g.scale.x,
      params: g.userData.params || null,
      dist: g.userData.spot ? g.userData.spot.target.position.z : null
    }))
  };
  return JSON.stringify(data);
}

document.getElementById('btnSave').onclick = () => {
  const json = serialize();
  try { localStorage.setItem('lichtplan', json); }
  catch (err) { notify('Browseropslag is niet beschikbaar; het planbestand is wel gedownload.'); }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = 'lichtplan.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function clearScene() {
  stopPlay();
  select(null);
  items.slice().forEach(disposeItem);
  items.length = 0;
}

function loadData(data) {
  clearScene();
  const legacyIntensity = !data.floorColor;
  floorColor = data.floorColor || '#090a0d';
  document.getElementById('floorColor').value = floorColor;
  wallColor = data.wallColor || '#0a0b0f';
  document.getElementById('wallColor').value = wallColor;
  document.getElementById('hazeSlider').value = (data.haze ?? 0.25) * 100;
  setAtmos();
  if (typeof data.houseOn === 'boolean') {
    houseOn = data.houseOn;
    ambient.intensity = houseOn ? 0.9 : 0;
    scene.background.set(houseOn ? 0x1a1d26 : 0x030407);
    document.getElementById('btnHouse').classList.toggle('active', houseOn);
  }
  if (data.floor) {
    document.getElementById('floorSize').value = data.floor;
    const [w, d] = data.floor.split('x').map(Number);
    floorW = w; floorD = d; buildRoom();
  } else {
    buildRoom();
  }
  (data.items || []).forEach(s => {
    const g = addItem(s.key, new THREE.Vector3(...(s.pos || [0, 0, 0])));
    if (!g) return;
    if (s.id) g.userData.id = s.id;
    g.rotation.set(...(s.rot || [0, 0, 0]));
    g.scale.setScalar(s.scale || 1);
    if (g.userData.kind === 'lamp') {
      if (s.params) {
        const params = { ...s.params };
        if (legacyIntensity) {
          params.intensity = Math.min(100, Math.round(params.intensity / g.userData.maxIntensity * 100));
        }
        Object.assign(g.userData.params, params);
      }
      setLampDistance(g, s.dist || 6);
      applyLamp(g);
    } else if (g.userData.kind === 'dancer' && s.params) {
      setPose(g, s.params.pose);
      setCostume(g, s.params.costume || '#222633');
      setSkinColor(g, s.params.skinColor || '#c9a58a');
    } else if (g.userData.params && s.params?.color) {
      setObjectColor(g, s.params.color);
    }
  });
  setMusic(data.music || null);
  select(null);
  idCounter = Math.max(idCounter, ...items.map(g => g.userData.id + 1));
  cues = (data.cues || []).map(cue => ({
    ...cue,
    it: (cue.it || []).map(state => {
      const item = items.find(g => g.userData.id === state.id);
      if (item?.userData.kind === 'dancer' && state.action === 'Zitten') {
        return { ...state, action: 'Meditatie', pv: poseVals('Meditatie') };
      }
      if (legacyIntensity && item?.userData.kind === 'lamp') {
        return { ...state, int: Math.min(100, Math.round(state.int / item.userData.maxIntensity * 100)) };
      }
      return state;
    })
  }));
  cueSel = -1; pT = 0; renderCues();
}

document.getElementById('btnLoad').onclick = () => {
  pushUndo();
  let raw = null;
  try { raw = localStorage.getItem('lichtplan'); } catch (err) { /* geen toegang */ }
  if (!raw) { notify('Geen opgeslagen lichtplan gevonden in deze browser.'); return; }
  loadData(JSON.parse(raw));
};

const musicPlayer = document.getElementById('musicPlayer');
let musicData = null;
function setMusic(data) {
  musicData = data;
  musicPlayer.pause();
  if (data?.data) {
    musicPlayer.src = data.data;
    musicPlayer.load();
    document.getElementById('musicName').textContent = data.name;
    document.getElementById('musicName').title = data.name;
  } else {
    musicPlayer.removeAttribute('src');
    musicPlayer.load();
    document.getElementById('musicName').textContent = 'Geen muziek';
    document.getElementById('musicName').title = '';
  }
}

document.getElementById('musicFile').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(file.name)) {
    notify('Kies een geldig audiobestand.');
    e.target.value = '';
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    notify('Kies audio kleiner dan 25 MB om in het lichtplan op te slaan.');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => notify('Het audiobestand kon niet worden gelezen.');
  reader.onload = () => {
    if (typeof reader.result !== 'string') {
      notify('Het audiobestand kon niet worden ingelezen.');
      return;
    }
    pushUndo();
    setMusic({ name: file.name, type: file.type, data: reader.result });
    e.target.value = '';
  };
  reader.readAsDataURL(file);
};

document.getElementById('btnImport').onclick = () => document.getElementById('planFile').click();
document.getElementById('planFile').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => notify('Het lichtplanbestand kon niet worden gelezen.');
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(reader.result);
    } catch (err) {
      notify('Dit is geen geldig lichtplanbestand.');
      e.target.value = '';
      return;
    }
    if (!data || !Array.isArray(data.items)) {
      notify('Dit is geen geldig lichtplanbestand.');
      e.target.value = '';
      return;
    }
    pushUndo();
    loadData(data);
    e.target.value = '';
  };
  reader.readAsText(file);
};

// ---------- Haze ----------
function setAtmos() {
  const h = +document.getElementById('hazeSlider').value / 100;
  document.getElementById('vHaze').textContent = Math.round(h * 100) + '%';
  beamUniforms.haze.value = h;
  scene.fog.density = 0.006 + h * 0.012;
  bloom.strength = 0.3 + h * 0.4;
}
document.getElementById('hazeSlider').oninput = setAtmos;
document.getElementById('hazeSlider').addEventListener('pointerdown', pushUndo);
document.getElementById('hazeSlider').addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
setAtmos();

// ---------- Prompt: typ wat je wilt zien ----------
const COLORS = { 'warm wit': '#ffe2b8', 'koud wit': '#cfe3ff', wit: '#ffffff', rood: '#ff2d3d', blauw: '#2d5bff', groen: '#2dff7a',
  amber: '#ff9a3c', oranje: '#ff9a3c', geel: '#ffe14d', magenta: '#ff3fb4', roze: '#ff3fb4', cyaan: '#27d9ff', paars: '#9b7bff', lavendel: '#9b7bff' };
const KINDS = { dansers: 'dancer', danser: 'dancer', kubus: 'box', podium: 'platform', scherm: 'screen', zuil: 'cylinder',
  profielspot: 'profile', fresnel: 'fresnel', par: 'par', wash: 'wash', zijlicht: 'sidetower', vloerlamp: 'floorlight', ledbalk: 'ledbar' };
const NUMS = { een: 1, 'één': 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8 };
const longest = (obj, seg) => Object.keys(obj).sort((x, y) => y.length - x.length).find(k => new RegExp('\\b' + k + '\\b').test(seg));

function runPrompt(text) {
  const t = text.trim();
  pushUndo();
  if (t.startsWith('{')) { loadData(JSON.parse(t)); return 'Scène geladen.'; }
  const out = [];
  t.toLowerCase().split(/[,;.\n]+/).forEach(seg => {
    seg = seg.trim(); if (!seg) return;
    if (/^(wis|leeg|nieuw)/.test(seg)) { clearScene(); cues = []; cueSel = -1; renderCues(); out.push('leeg'); return; }
    const hz = seg.match(/haze\D*(\d+)/);
    if (hz) {
      document.getElementById('hazeSlider').value = Math.min(100, +hz[1]);
      setAtmos(); out.push('sfeer'); return;
    }
    const word = longest(KINDS, seg); if (!word) return;
    const kind = KINDS[word];
    const nm = seg.match(/(\d+|één|een|twee|drie|vier|vijf|zes|zeven|acht)\s/);
    const n = Math.min(nm ? (NUMS[nm[1]] || +nm[1]) : 1, 8);
    const col = longest(COLORS, seg);
    const side = /links/.test(seg) ? -1 : /rechts/.test(seg) ? 1 : 0;
    const back = /achter/.test(seg), front = /voor/.test(seg);
    const dz = back ? -floorD / 4 : front ? floorD / 4 : 0;
    const cx = side * floorW / 4;
    const dn = seg.match(/danser\s*(\d)/), dancers = items.filter(g => g.userData.kind === 'dancer');
    let aim = new THREE.Vector3(0, 0.9, 0);
    if (dn && dancers[+dn[1] - 1]) aim = dancers[+dn[1] - 1].position.clone().add(new THREE.Vector3(0, 1, 0));
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0 : (i / (n - 1) - 0.5);
      const g = addItem(kind, null);
      if (!g) break;
      if (kind === 'sidetower') {
        const sx = side || (i % 2 ? 1 : -1);
        g.position.set(sx * (floorW / 2 + 0.5), 3.2, f * floorD * 0.6 + dz);
        aimLamp(g, aim);
      } else if (kind === 'floorlight') {
        g.position.set(cx + f * floorW * 0.6, 0.15, floorD / 2 - 1); aimLamp(g, aim);
      } else if (g.userData.kind === 'lamp') {
        g.position.set(cx + f * floorW * (side ? 0.4 : 0.7), 5.5, back ? -3 : front ? 2.5 : -0.5); aimLamp(g, aim);
      } else if (/cirkel/.test(seg)) {
        const ang = i / n * Math.PI * 2; g.position.set(Math.cos(ang) * 1.8, 0, Math.sin(ang) * 1.8);
      } else {
        g.position.set(cx + f * Math.min(n * 1.7, floorW - 2), 0, dz);
      }
      if (g.userData.kind === 'lamp') { if (col) g.userData.params.color = COLORS[col]; applyLamp(g); }
      if (g.userData.kind === 'dancer' && col) setCostume(g, COLORS[col]);
    }
    select(null);
    out.push(n + ' ' + word);
  });
  return out.length ? 'Gebouwd: ' + out.join(', ') : 'Ik snap dit niet. Probeer: 2 dansers, par rood links, haze 40';
}

const promptMsg = document.getElementById('promptMsg');
document.getElementById('promptBar').onsubmit = e => {
  e.preventDefault();
  const inp = document.getElementById('promptInput');
  try { promptMsg.textContent = runPrompt(inp.value); inp.value = ''; }
  catch (err) { promptMsg.textContent = 'Dit lukt niet, controleer de tekst.'; }
  setTimeout(() => { promptMsg.textContent = ''; }, 5000);
};

document.getElementById('btnAiCopy').onclick = () => {
  const txt = `Maak een lichtplan voor danstheater als JSON, alleen de JSON, zonder uitleg. Formaat:
{"floor":"12x10","floorColor":"#090a0d","wallColor":"#0a0b0f","items":[{"key":"dancer","pos":[x,0,z],"rot":[0,0,0],"scale":1,"params":{"pose":"Staan","costume":"#222633","skinColor":"#c9a58a"}},
{"key":"profile","pos":[x,hoogte,z],"rot":[kantel,draai,0],"scale":1,"dist":6,"params":{"intensity":100,"angle":19,"penumbra":0.1,"color":"#ffffff","on":true}}]}
Regels: maten in meters. floor is 8x6, 12x10 of 16x12 (breedte x diepte); floorColor en wallColor zijn de vloer- en wandkleur als hex. x loopt van -breedte/2 (links) tot +breedte/2 (rechts), z van -diepte/2 (achter) tot +diepte/2 (publiek). Sleutels: dancer, box, platform, screen, cylinder, profile, fresnel, par, wash, sidetower, floorlight, ledbar (10 lampjes). Bij dansers is skinColor de huidskleur als hex en costume de kostuumkleur. Danser-acties voor cues: Staan, Lopen, Rennen, Springen, Kruipen, Koprollen, Handstand lopen, Meditatie, Liggen, Armen wijd, Armen omhoog, Uitvalspas, Bukken. Plaats dansers op verschillende plekken in opeenvolgende cues om hun verplaatsing en actie af te spelen. Bij lampen is rot[0] de kanteling omlaag en rot[1] de draai links/rechts, in radialen; dist is de afstand tot het richtpunt in meter. Lamp intensity is 0 tot 100 procent; angle is 5 tot 75 graden. Mijn wens: `;
  navigator.clipboard.writeText(txt).then(() => { promptMsg.textContent = 'Instructie gekopieerd. Plak hem in een AI-chat en plak de JSON daarna hier.'; setTimeout(() => { promptMsg.textContent = ''; }, 6000); });
};

// ---------- Cues: licht en beweging in de tijd ----------
// Zet een beeld klaar, voeg het toe als cue, verander iets, voeg de volgende toe. Speel af en alles glijdt van cue naar cue.
let cues = [], cueSel = -1, playing = false, paused = false, loopOn = false, pT = 0;
const clock = new THREE.Clock();
const $c = id => document.getElementById(id);

function cueDuration(index) { return Math.max(0.5, +cues[index]?.dur || 3); }
function totalCueDuration() {
  return cues.slice(1).reduce((total, cue, index) => total + cueDuration(index + 1), 0);
}
function cueTimeAtIndex(index) {
  let time = 0;
  for (let i = 1; i <= index && i < cues.length; i++) time += cueDuration(i);
  return time;
}
function syncMusicToTimeline() {
  const total = totalCueDuration();
  if (!musicData || !Number.isFinite(musicPlayer.duration) || musicPlayer.duration <= 0 || total <= 0) return;
  musicPlayer.currentTime = Math.min(musicPlayer.duration, (pT / total) * musicPlayer.duration);
}
function formatTime(seconds) {
  const wholeSeconds = Math.floor(seconds);
  const mins = Math.floor(wholeSeconds / 60);
  return `${mins}:${String(wholeSeconds - mins * 60).padStart(2, '0')}`;
}
function updateCueControls() {
  const total = totalCueDuration();
  const seek = $c('cueSeek');
  seek.max = total;
  seek.value = Math.min(pT, total);
  seek.disabled = cues.length < 2;
  $c('cueTime').textContent = `${formatTime(Math.min(pT, total))} / ${formatTime(total)}`;
  $c('cuePlay').disabled = cues.length < 2 || playing;
  $c('cuePause').disabled = !playing;
  $c('cueStop').disabled = (!playing && !paused && pT === 0) || cues.length === 0;
  $c('cuePlay').classList.toggle('active', playing);
  $c('cuePause').classList.toggle('active', paused);
  $c('cueLoop').classList.toggle('active', loopOn);
}
function updateCueSelection() {
  $c('cueList').querySelectorAll('.cue').forEach((button, index) => {
    button.classList.toggle('active', index === cueSel);
  });
}

function snap() {
  return {
    dur: +$c('cueDur').value || 3, haze: +$c('hazeSlider').value / 100,
    it: items.map(g => {
      const u = g.userData, o = { id: u.id, pos: g.position.toArray(), rot: [g.rotation.x, g.rotation.y, g.rotation.z] };
      if (u.kind === 'lamp') Object.assign(o, { int: u.params.on ? u.params.intensity : 0, ang: u.params.angle, pen: u.params.penumbra, col: u.params.color, dist: u.spot.target.position.z });
      if (u.kind === 'dancer') Object.assign(o, { pv: u.pv.slice(), cos: u.params.costume, action: u.params.pose });
      return o;
    })
  };
}

function applyState(a, b, k) {
  const L = (x, y) => x + (y - x) * k;
  $c('hazeSlider').value = L(a.haze, b.haze) * 100; setAtmos();
  a.it.forEach(o => {
    const g = items.find(x => x.userData.id === o.id); if (!g) return;
    const p = b.it.find(x => x.id === o.id) || o, u = g.userData;
    const baseY = L(o.pos[1], p.pos[1]);
    g.position.set(L(o.pos[0], p.pos[0]), baseY, L(o.pos[2], p.pos[2]));
    g.rotation.set(L(o.rot[0], p.rot[0]), L(o.rot[1], p.rot[1]), L(o.rot[2], p.rot[2]));
    if (u.kind === 'dancer') {
      const actionA = currentAction(o.action || 'Staan'), actionB = currentAction(p.action || actionA);
      u.params.pose = k < 0.5 ? actionA : actionB;
      const poseA = floorActions.has(actionA) ? poseVals(actionA) : o.pv;
      const poseB = floorActions.has(actionB) ? poseVals(actionB) : (p.pv || o.pv);
      const pv = poseA.map((x, i) => L(x, poseB[i]));
      const actionWeight = action => actionA === actionB
        ? (actionA === action ? 1 : 0)
        : (actionA === action ? 1 - k : 0) + (actionB === action ? k : 0);
      const walk = actionWeight('Lopen');
      const run = actionWeight('Rennen');
      const jump = actionWeight('Springen') + actionWeight('Sprong');
      const crawl = actionWeight('Kruipen');
      const roll = actionWeight('Koprollen');
      const sit = actionWeight('Meditatie');
      const lie = actionWeight('Liggen');
      const handstand = actionWeight('Handstand lopen');
      setCrawlFeet(g, crawl);
      const dx = p.pos[0] - o.pos[0], dz = p.pos[2] - o.pos[2];
      const floorWeight = Math.min(1, sit + lie + crawl + roll);
      const autoWalk = Math.hypot(dx, dz) > 0.02
        ? (1 - Math.max(run, jump, floorWeight, handstand)) * Math.min(1, k * 8, (1 - k) * 8)
        : 0;
      const walkCycle = Math.max(walk, autoWalk);
      const walkPhase = pT * Math.PI * 3.2;
      const runPhase = pT * Math.PI * 5.4;
      const crawlPhase = pT * Math.PI * 2.4;
      const jumpPhase = pT * Math.PI * 2.2;
      const walkStride = Math.sin(walkPhase), walkOpposite = -walkStride;
      const runStride = Math.sin(runPhase), runOpposite = -runStride;

      pv[8] += walkStride * 0.48 * walkCycle;
      pv[11] += walkOpposite * 0.48 * walkCycle;
      pv[10] += Math.max(0, walkOpposite) * 0.42 * walkCycle;
      pv[13] += Math.max(0, walkStride) * 0.42 * walkCycle;
      pv[3] -= walkStride * 0.38 * walkCycle;
      pv[6] -= walkOpposite * 0.38 * walkCycle;

      pv[8] += runStride * 0.82 * run;
      pv[11] += runOpposite * 0.82 * run;
      pv[10] += Math.max(0, runOpposite) * 0.9 * run;
      pv[13] += Math.max(0, runStride) * 0.9 * run;
      pv[3] -= runStride * 0.72 * run;
      pv[6] -= runOpposite * 0.72 * run;
      pv[4] += 0.8 * run;
      pv[7] += 0.8 * run;

      const crawlStride = Math.sin(crawlPhase);
      pv[1] += (1.4 - pv[1]) * crawl;
      pv[0] += (-0.5 - pv[0]) * crawl;
      pv[3] += crawlStride * 0.08 * crawl;
      pv[6] -= crawlStride * 0.08 * crawl;
      pv[8] += crawlStride * 0.08 * crawl;
      pv[11] -= crawlStride * 0.08 * crawl;
      pv[10] += Math.max(0, -crawlStride) * 0.08 * crawl;
      pv[13] += Math.max(0, crawlStride) * 0.08 * crawl;

      const jumpLift = Math.max(0, Math.sin(jumpPhase));
      pv[2] += jumpLift * 0.75 * jump;
      pv[5] += jumpLift * 0.75 * jump;
      pv[10] += jumpLift * 0.3 * jump;
      pv[13] += jumpLift * 0.3 * jump;
      g.position.y = baseY
        + (1 - Math.cos(walkPhase * 2)) * 0.035 * walkCycle
        + (1 - Math.cos(runPhase * 2)) * 0.09 * run
        + jumpLift * 0.72 * jump
        + 0.18 * handstand;

      if (roll > 0) {
        const sameAction = actionA === 'Koprollen' && actionB === 'Koprollen';
        const rollProgress = sameAction ? (pT % 2) / 2 : k;
        const easedProgress = rollProgress * rollProgress * (3 - 2 * rollProgress);
        u.j.hip.rotation.x = easedProgress * Math.PI * 2;
        pv[4] += 0.55 * roll;
        pv[7] += 0.55 * roll;
        pv[8] += 0.18 * roll;
        pv[11] += 0.18 * roll;
        pv[10] += 0.35 * roll;
        pv[13] += 0.35 * roll;
      } else if (handstand > 0) {
        u.j.hip.rotation.x = Math.PI * handstand;
        const handPhase = pT * Math.PI * 3.2;
        pv[3] += Math.sin(handPhase) * 0.42 * handstand;
        pv[6] -= Math.sin(handPhase) * 0.42 * handstand;
        pv[8] += Math.sin(handPhase + Math.PI) * 0.4 * handstand;
        pv[11] -= Math.sin(handPhase) * 0.4 * handstand;
      } else {
        u.j.hip.rotation.x = 0;
      }

      const movementWeight = Math.max(walkCycle, run, jump, crawl, roll, handstand);
      if (movementWeight > 0 && Math.hypot(dx, dz) > 0.02) {
        const heading = Math.atan2(dx, dz);
        const headingDiff = Math.atan2(Math.sin(heading - g.rotation.y), Math.cos(heading - g.rotation.y));
        g.rotation.y += headingDiff * movementWeight;
      }
      applyPoseVals(g, pv);
      setMeditationLegs(g, sit);
      if (floorWeight > 0) groundDancer(g, 1 - Math.max(jump, run, handstand), baseY - g.position.y);
    }
    if (u.kind === 'lamp') {
      const q = u.params;
      q.on = true; q.intensity = L(o.int, p.int); q.angle = L(o.ang, p.ang); q.penumbra = L(o.pen, p.pen);
      q.color = '#' + new THREE.Color(o.col).lerp(new THREE.Color(p.col), k).getHexString();
      setLampDistance(g, L(o.dist, p.dist));
      applyLamp(g);
    }
  });
}

function renderCues() {
  $c('cueList').innerHTML = cues.map((c, i) => `<button class="cue ${i === cueSel ? 'active' : ''}" data-i="${i}">${i + 1}</button>`).join('');
  $c('cueList').querySelectorAll('.cue').forEach(b => b.onclick = () => {
    stopPlay();
    cueSel = +b.dataset.i;
    pT = cueTimeAtIndex(cueSel);
    $c('cueDur').value = cues[cueSel + 1]?.dur ?? cues[cueSel].dur;
    applyState(cues[cueSel], cues[cueSel], 0);
    syncMusicToTimeline();
    updateCueSelection();
    updateCueControls();
  });
  updateCueControls();
}

function stopPlay() {
  playing = false;
  paused = false;
  musicPlayer.pause();
  updateCueControls();
}
function say(m) { promptMsg.textContent = m; setTimeout(() => { promptMsg.textContent = ''; }, 4000); }

$c('cueAdd').onclick = () => {
  pushUndo();
  stopPlay();
  cues.push(snap());
  cueSel = cues.length - 1;
  pT = cueTimeAtIndex(cueSel);
  renderCues();
};
$c('cueSet').onclick = () => {
  if (cueSel >= 0) {
    pushUndo();
    stopPlay();
    cues[cueSel] = snap();
    renderCues();
    say('Cue ' + (cueSel + 1) + ' bijgewerkt.');
  }
};
$c('cueDel').onclick = () => {
  if (cueSel >= 0) {
    pushUndo();
    stopPlay();
    cues.splice(cueSel, 1);
    cueSel = cues.length - 1;
    pT = cueTimeAtIndex(Math.max(cueSel, 0));
    renderCues();
  }
};
$c('cueDur').addEventListener('pointerdown', pushUndo);
$c('cueDur').addEventListener('keydown', e => { if (!e.repeat) pushUndo(); });
$c('cueDur').onchange = () => {
  if (cueSel >= 0) {
    stopPlay();
    const duration = Math.min(30, Math.max(0.5, +$c('cueDur').value || 3));
    const transitionCue = cues[cueSel + 1] || cues[cueSel];
    transitionCue.dur = duration;
    $c('cueDur').value = duration;
    updateCueControls();
  }
};
$c('cueLoop').onclick = e => {
  loopOn = !loopOn;
  musicPlayer.loop = loopOn;
  e.target.classList.toggle('active', loopOn);
  updateCueControls();
};
$c('cuePlay').onclick = () => {
  if (cues.length < 2) { say('Maak eerst minstens twee cues met + Cue.'); return; }
  if (pT >= totalCueDuration()) pT = 0;
  select(null);
  playing = true;
  paused = false;
  if (musicData) {
    if (pT === 0) musicPlayer.currentTime = 0;
    else syncMusicToTimeline();
    musicPlayer.play().catch(() => say('De browser kan de muziek niet afspelen. Controleer het audiobestand.'));
  }
  updateCueControls();
};
$c('cuePause').onclick = () => {
  if (!playing) return;
  playing = false;
  paused = true;
  musicPlayer.pause();
  updateCueControls();
};
$c('cueStop').onclick = () => {
  stopPlay();
  pT = 0;
  if (musicPlayer.readyState > 0) musicPlayer.currentTime = 0;
  if (cues.length) {
    cueSel = 0;
    applyCuesAtTime(0);
    updateCueSelection();
  }
  updateCueControls();
};
musicPlayer.addEventListener('loadedmetadata', () => {
  if (!playing && pT > 0) syncMusicToTimeline();
});
$c('cueSeek').oninput = e => {
  const time = +e.target.value;
  stopPlay();
  pT = time;
  applyCuesAtTime(pT);
  syncMusicToTimeline();
};

const timelineToggle = $c('btnTimelineToggle');
timelineToggle.onclick = () => {
  const timeline = $c('cueTimeline');
  timeline.hidden = !timeline.hidden;
  timelineToggle.setAttribute('aria-expanded', String(!timeline.hidden));
};

function applyCuesAtTime(time) {
  if (!cues.length) {
    updateCueControls();
    return;
  }
  const total = totalCueDuration();
  pT = Math.max(0, Math.min(time, total));
  if (cues.length === 1 || pT >= total) {
    cueSel = cues.length - 1;
    const last = cues[cueSel];
    $c('cueDur').value = last.dur;
    applyState(last, last, 0);
  } else {
    let elapsed = 0;
    for (let i = 0; i < cues.length - 1; i++) {
      const duration = cueDuration(i + 1);
      if (pT < elapsed + duration || i === cues.length - 2) {
        const k = Math.min((pT - elapsed) / duration, 1);
        $c('cueDur').value = cues[i + 1].dur;
        applyState(cues[i], cues[i + 1], k * k * (3 - 2 * k));
        cueSel = i;
        break;
      }
      elapsed += duration;
    }
  }
  updateCueSelection();
  updateCueControls();
}

function tickCues(dt) {
  if (!playing) return;
  const total = totalCueDuration();
  pT += dt;
  if (loopOn && total > 0) pT %= total;
  else if (pT >= total) {
    applyCuesAtTime(total);
    playing = false;
    paused = false;
    musicPlayer.pause();
    updateCueControls();
    return;
  }
  applyCuesAtTime(pT);
}

// ---------- Startopstelling ----------
function startScene() {
  addItem('dancer', new THREE.Vector3(-1.2, 0, 0.5));
  addItem('dancer', new THREE.Vector3(1.0, 0, -0.5));
  addItem('platform', new THREE.Vector3(0, 0, -3));

  const spot = addItem('profile');
  spot.position.set(-2, 5.5, 2);
  aimLamp(spot, new THREE.Vector3(-1.2, 1, 0.5));
  applyLamp(spot);

  const wash = addItem('wash');
  wash.position.set(2, 5.5, 2);
  aimLamp(wash, new THREE.Vector3(1, 0.5, -0.5));
  applyLamp(wash);

  const tl = addItem('sidetower');
  tl.position.set(-floorW / 2 - 0.5, 3.2, 0.5);
  aimLamp(tl, new THREE.Vector3(0, 1.2, 0));
  tl.userData.params.color = '#2d5bff';
  applyLamp(tl);

  const tr = addItem('sidetower');
  tr.position.set(floorW / 2 + 0.5, 3.2, 0.5);
  aimLamp(tr, new THREE.Vector3(0, 1.2, 0));
  tr.userData.params.color = '#ff9a3c';
  applyLamp(tr);

  select(null);
}
startScene();
historyReady = true;
updateUndoButton();
updateCueControls();

// ---------- Render ----------
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function loop() {
  requestAnimationFrame(loop);
  tickCues(Math.min(clock.getDelta(), 0.1));
  orbit.update();
  items.forEach(g => {
    if (g.userData.kind === 'lamp') { updateCone(g); updateStand(g); }
  });
  composer.render();
}
loop();

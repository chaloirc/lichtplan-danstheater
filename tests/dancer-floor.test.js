import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const dancerCode = source.slice(source.indexOf('const POSES = {'), source.indexOf('function setCostume('));
const { makeDancer, setPose, poseVals } = new Function('THREE',
  `${dancerCode}; return { makeDancer, setPose, poseVals };`)(THREE);
const stateCode = source.slice(source.indexOf('function applyState('), source.indexOf('\nfunction renderCues()'));

function player(dancer, time) {
  const controls = { hazeSlider: { value: 0 } };
  const helpers = new Function('THREE', `${dancerCode}; return { applyPoseVals, setCrawlFeet, setMeditationLegs, groundDancer, poseVals, floorActions, currentAction };`)(THREE);
  return new Function('items', '$c', 'setAtmos', 'THREE', 'pT', ...Object.keys(helpers),
    `${stateCode}; return applyState;`)(
    [dancer], id => controls[id], () => {}, THREE, time, ...Object.values(helpers));
}

function cue(action, pos = [0, 0, 0], pv = poseVals(action)) {
  return { haze: 0, it: [{ id: 1, action, pos, rot: [0, 0, 0], pv }] };
}

function lowest(dancer) {
  dancer.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(dancer.userData.j.hip, true).min.y;
}

function height(object) {
  return object.getWorldPosition(new THREE.Vector3()).y;
}

test('floor poses have contact and plausible support points', () => {
  const dancer = makeDancer();
  for (const action of ['Meditatie', 'Liggen', 'Kruipen', 'Koprollen']) {
    setPose(dancer, action);
    assert.ok(Math.abs(lowest(dancer)) < 1e-6, `${action} touches the floor`);
    if (action === 'Meditatie') assert.ok(height(dancer.userData.j.hip) < 0.35);
    if (action === 'Liggen') assert.ok(height(dancer.userData.j.hip) < 0.2 && height(dancer.userData.j.torso) < 0.2);
    if (action === 'Kruipen') {
      for (const knee of dancer.userData.j.kn) assert.ok(height(knee) < 0.11);
      for (const elbow of dancer.userData.j.el) assert.ok(height(elbow.children[2]) < 0.1);
    }
  }
});

test('floor cues stay grounded through motion and transitions, including older poses', () => {
  const dancer = makeDancer();
  dancer.userData.id = 1;
  dancer.position.y = 0.3;
  dancer.scale.setScalar(1.4);
  const oldPose = poseVals('Staan');
  for (const action of ['Meditatie', 'Liggen', 'Kruipen', 'Koprollen']) {
    for (let frame = 0; frame <= 20; frame++) {
      const time = frame / 10;
      const state = cue(action, [0, 0.3, 0], oldPose);
      player(dancer, time)(state, state, frame / 20);
      assert.ok(Math.abs(lowest(dancer) - 0.3) < 1e-5, `${action} frame ${frame}`);
      if (action === 'Kruipen') {
        assert.ok(Math.min(...dancer.userData.j.kn.map(height)) < 0.3 + 0.12 * 1.4);
        assert.ok(Math.min(...dancer.userData.j.el.map(elbow => height(elbow.children[2]))) < 0.3 + 0.09 * 1.4);
      }
    }
    for (const k of [0.01, 0.25, 0.5, 0.75, 0.99]) {
      player(dancer, 0.3)(cue('Staan', [0, 0.3, 0]), cue(action, [1, 0.3, 0], oldPose), k);
      assert.ok(Math.abs(lowest(dancer) - 0.3) < 1e-5, `${action} transition ${k}`);
    }
  }
});

test('meditation folds knees outward and old sitting cues become meditation', () => {
  const dancer = makeDancer();
  dancer.userData.id = 1;
  setPose(dancer, 'Zitten');
  assert.equal(dancer.userData.params.pose, 'Meditatie');
  dancer.updateWorldMatrix(true, true);
  const [leftKnee, rightKnee] = dancer.userData.j.kn.map(joint => joint.getWorldPosition(new THREE.Vector3()));
  const [leftFoot, rightFoot] = dancer.userData.j.feet.map(joint => joint.getWorldPosition(new THREE.Vector3()));
  assert.ok(leftKnee.x < -0.3 && rightKnee.x > 0.3);
  assert.ok(leftFoot.x > 0 && rightFoot.x < 0);
  assert.ok(leftKnee.y < 0.2 && rightKnee.y < 0.2);
  const legacy = cue('Zitten', [0, 0, 0], poseVals('Staan'));
  player(dancer, 0.5)(legacy, legacy, 0.5);
  assert.equal(dancer.userData.params.pose, 'Meditatie');
  assert.ok(Math.abs(lowest(dancer)) < 1e-6);
  assert.ok(Math.abs(dancer.userData.j.th[0].rotation.y + 0.74) < 1e-8);
  player(dancer, 0.5)(legacy, cue('Staan'), 1);
  assert.ok(Math.abs(dancer.userData.j.th[0].rotation.y) < 1e-8);
});

test('switching from a roll resets rotation and crawling feet', () => {
  const dancer = makeDancer();
  dancer.userData.id = 1;
  player(dancer, 0.7)(cue('Koprollen'), cue('Koprollen'), 0.5);
  setPose(dancer, 'Kruipen');
  assert.equal(dancer.userData.j.hip.rotation.x, 0);
  assert.equal(dancer.userData.j.feet[0].rotation.x, 0);
  setPose(dancer, 'Staan');
  assert.equal(dancer.userData.j.feet[0].rotation.x, Math.PI / 2);
});

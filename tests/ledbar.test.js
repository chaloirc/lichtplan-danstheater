import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const lampCode = source.slice(source.indexOf('const LAMP_TYPES = {'), source.indexOf('function updateStand('));
const applyLampCode = source.slice(source.indexOf('function applyLamp('), source.indexOf('\nfunction setObjectColor('));
const { LAMP_TYPES, makeLamp, applyLamp } = new Function('THREE',
  `${lampCode}; ${applyLampCode}; return { LAMP_TYPES, makeLamp, applyLamp };`)(THREE);

test('LED bar has ten visible emitters and ten shadowless light sources', () => {
  const bar = makeLamp('ledbar');
  assert.equal(LAMP_TYPES.ledbar.ledCount, 10);
  assert.equal(bar.userData.lenses.length, 10);
  assert.equal(bar.userData.spots.length, 10);
  assert.equal(bar.userData.cones.length, 10);
  assert.ok(bar.userData.spots.every(spot => !spot.castShadow));
  assert.ok(bar.userData.lenses.every(lens => lens.material.color.getHexString() === 'ffffff'));
  const positions = bar.userData.spots.map(spot => spot.position.x);
  assert.equal(new Set(positions).size, 10);
  assert.deepEqual(bar.userData.spots.map(spot => spot.target.position.x), positions);
});

test('one bar color and dimmer control all ten LED sources', () => {
  const bar = makeLamp('ledbar');
  Object.assign(bar.userData.params, { color: '#ff2244', intensity: 50, on: true });
  applyLamp(bar);
  assert.ok(bar.userData.spots.every(spot => spot.intensity === 20 && spot.color.getHexString() === 'ff2244'));
  const expectedLensColor = new THREE.Color('#ff2244').multiplyScalar(0.5).getHexString();
  assert.ok(bar.userData.lenses.every(lens => lens.material.color.getHexString() === expectedLensColor));
  assert.ok(bar.userData.cones.every(cone => cone.material.uniforms.power.value === 0.5));
});

test('regular lamp keeps one shadow-casting light', () => {
  const lamp = makeLamp('profile');
  assert.equal(lamp.userData.spots.length, 1);
  assert.equal(lamp.userData.lenses.length, 1);
  assert.equal(lamp.userData.spots[0].castShadow, true);
});

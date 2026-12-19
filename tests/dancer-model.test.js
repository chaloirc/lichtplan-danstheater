import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const modelCode = source.slice(source.indexOf('const POSES = {'), source.indexOf('function simpleItem('));
const { makeDancer, setSkinColor } = new Function('THREE',
  `${modelCode}; return { makeDancer, setSkinColor };`)(THREE);

test('dancer has shaped limbs, facial features, and detailed hands', () => {
  const dancer = makeDancer();
  const meshes = [];
  dancer.traverse(object => { if (object.isMesh) meshes.push(object); });
  const latheLimbs = meshes.filter(mesh => mesh.geometry.type === 'LatheGeometry');
  assert.equal(latheLimbs.length, 8);
  assert.ok(dancer.userData.skin.bumpMap);
  assert.equal(dancer.userData.j.el[0].children[2].children.length, 3);
  assert.equal(dancer.userData.j.el[1].children[2].children.length, 3);
  assert.ok(dancer.userData.lips);
  assert.ok(dancer.userData.lips.color.equals(dancer.userData.skin.color.clone().multiplyScalar(0.55)));
});

test('skin color updates lips without changing another dancer', () => {
  const first = makeDancer();
  const second = makeDancer();
  setSkinColor(first, '#814a31');
  assert.equal(first.userData.skin.color.getHexString(), '814a31');
  assert.ok(first.userData.lips.color.equals(first.userData.skin.color.clone().multiplyScalar(0.55)));
  assert.equal(second.userData.skin.color.getHexString(), 'c9a58a');
  assert.equal(first.userData.skin.bumpMap, second.userData.skin.bumpMap);
});

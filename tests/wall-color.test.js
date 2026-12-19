import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const roomCode = source.slice(source.indexOf('let floorW = 12'), source.indexOf('// ---------- Items ----------'));
const room = new Function('THREE', 'scene',
  `${roomCode}; return { roomGroup, buildRoom, setWallColor(value) { wallColor = value; }, getWallMaterial() { return wallMaterial; } };`)(THREE, new THREE.Scene());

test('all three walls share the selected color when the room is rebuilt', () => {
  room.setWallColor('#ad5c2a');
  room.buildRoom();
  const walls = room.roomGroup.children.filter(object => object.material === room.getWallMaterial());
  assert.equal(walls.length, 3);
  assert.ok(walls.every(wall => wall.material.color.getHexString() === 'ad5c2a'));
});

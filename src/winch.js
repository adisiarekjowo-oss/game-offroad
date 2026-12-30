import * as THREE from 'three';
import { keys, state } from './state.js';
import { camera, renderer, scene } from './scene.js';
import { trees } from './mapBuilder.js';
import { chassisMesh, createRope, winchMount } from './vehicle.js';
import { otherPlayers } from './multiplayer.js';
import { showToast } from './hud.js';

const RANGE = 20;
const ROPE_LIMIT = 30;
const TREE_STOP = 2.8;
const CAR_STOP = 5;
const TRUNK_RADIUS = 0.36;
const CAR_BOX = new THREE.Box3(new THREE.Vector3(-0.75, -0.05, -1.95), new THREE.Vector3(0.75, 0.45, 1.95));
const MAX_MARKERS = 16;

const rope = createRope();
const pointer = { x: 0, y: 0, active: false, touch: false };
const press = { id: null, x: 0, y: 0 };
const raycaster = new THREE.Raycaster();
let aiming = false;
let highlighted = null;
let towToastTime = 0;

function createMarkerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const context = canvas.getContext('2d');
  context.strokeStyle = '#ffffff';
  context.lineWidth = 9;
  context.beginPath();
  context.arc(48, 48, 36, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.arc(48, 48, 9, 0, Math.PI * 2);
  context.fill();
  return new THREE.CanvasTexture(canvas);
}

const markerTexture = createMarkerTexture();
const markers = Array.from({ length: MAX_MARKERS }, () => {
  const material = new THREE.SpriteMaterial({ map: markerTexture, depthTest: false, transparent: true, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.renderOrder = 30;
  sprite.visible = false;
  scene.add(sprite);
  return sprite;
});

export const isAimingWinch = () => aiming;

function setStatus(text) {
  const element = document.getElementById('winch-status');
  if (element) element.textContent = `Winch: ${text}`;
}

/** A hook point on the side of the trunk that faces the car */
function treeTarget(tree, height = 0) {
  const point = tree.clone();
  point.y += height;
  const toCar = chassisMesh.position.clone().sub(point).setY(0).normalize();
  return { point: point.addScaledVector(toCar, TRUNK_RADIUS) };
}

const carTarget = (id, local) => ({
  id,
  local,
  point: local.clone().applyQuaternion(otherPlayers.get(id).mesh.quaternion).add(otherPlayers.get(id).mesh.position),
});

/** Default hook points in reach, nearest first; things ahead of the car count as nearer */
function listTargets() {
  const origin = chassisMesh.position;
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisMesh.quaternion);
  const list = trees.filter((tree) => tree.distanceTo(origin) < RANGE).map((tree) => treeTarget(tree));
  for (const [id, { mesh }] of otherPlayers) {
    if (mesh.position.distanceTo(origin) > RANGE) continue;
    const end = origin.clone().sub(mesh.position).dot(new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion));
    list.push(carTarget(id, new THREE.Vector3(0, 0.1, end > 0 ? 1.95 : -1.95)));
  }
  for (const target of list) {
    const offset = target.point.clone().sub(origin);
    target.cost = offset.length() + (offset.dot(forward) < 0 ? 12 : 0) - (target.id ? 6 : 0);
  }
  return list.sort((a, b) => a.cost - b.cost);
}

/** The exact spot under the pointer on a trunk or another car, with some slack for fingers */
function pickTarget() {
  const { left, top, width, height } = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(
    new THREE.Vector2(((pointer.x - left) / width) * 2 - 1, 1 - ((pointer.y - top) / height) * 2),
    camera
  );
  const { ray } = raycaster;
  const slack = pointer.touch ? 0.06 : 0.025;
  const origin = chassisMesh.position;
  let best = null;
  const offer = (target, along, miss) => {
    const cost = along + Math.max(0, miss) * 20;
    if (!best || cost < best.cost) best = { ...target, cost };
  };

  const onRay = new THREE.Vector3();
  const onTrunk = new THREE.Vector3();
  for (const tree of trees) {
    if (tree.distanceTo(origin) > RANGE) continue;
    const bottom = tree.clone().setY(tree.y - 1.2);
    const top = tree.clone().setY(tree.y + 1.8);
    const miss = Math.sqrt(ray.distanceSqToSegment(bottom, top, onRay, onTrunk)) - TRUNK_RADIUS;
    const along = onRay.distanceTo(ray.origin);
    if (miss < slack * along) offer(treeTarget(tree, onTrunk.y - tree.y), along, miss);
  }

  for (const [id, { mesh }] of otherPlayers) {
    if (mesh.position.distanceTo(origin) > RANGE) continue;
    const turn = mesh.quaternion.clone().invert();
    const local = new THREE.Ray(
      ray.origin.clone().sub(mesh.position).applyQuaternion(turn),
      ray.direction.clone().applyQuaternion(turn)
    );
    const along = local.origin.length();
    const hit =
      local.intersectBox(CAR_BOX, new THREE.Vector3()) ||
      local.intersectBox(CAR_BOX.clone().expandByScalar(0.4 + slack * along), new THREE.Vector3());
    if (hit) offer(carTarget(id, CAR_BOX.clampPoint(hit, new THREE.Vector3())), along, 0);
  }
  return best;
}

function stopAiming() {
  aiming = false;
  highlighted = null;
  for (const marker of markers) marker.visible = false;
}

export function releaseWinch(message = '') {
  stopAiming();
  state.winchActive = false;
  state.winchAnchor = null;
  state.winchTarget = null;
  state.winchPulling = false;
  rope.hide();
  setStatus('OFF');
  if (message) showToast(message);
}

function attach(target) {
  stopAiming();
  state.winchActive = true;
  state.winchAnchor = target.point.clone();
  state.winchTarget = target.id ? { id: target.id, local: target.local } : null;
  const name = target.id && otherPlayers.get(target.id).name;
  setStatus(name || 'pohon');
  showToast(
    name
      ? `Winch terkait ke ${name}. Tahan TARIK WINCH [R]; pakai rem tangan agar tidak ikut terseret.`
      : 'Winch terkait ke pohon. Tahan TARIK WINCH [R].',
    4000
  );
}

/** Hooks onto the green marker */
export function attachHighlighted() {
  if (aiming && highlighted) attach(highlighted);
}

export function cancelAiming() {
  stopAiming();
  setStatus('OFF');
  showToast('Winch batal');
}

/** First press shows the hook points, the next one hooks the green one, then it lets go */
export function toggleWinch() {
  if (state.winchActive) return releaseWinch('Winch dilepas');
  if (aiming) return attachHighlighted();
  if (!listTargets().length) return showToast(`Tidak ada pohon atau mobil dalam jangkauan ${RANGE} m!`);
  aiming = true;
  pointer.active = false;
  setStatus('pilih titik');
  const touch = document.body.classList.contains('touch');
  showToast(
    touch
      ? 'Ketuk pohon atau mobil pemain lain, atau tekan KAITKAN untuk titik hijau.'
      : 'Klik pohon atau mobil pemain lain. E lagi untuk titik hijau, Esc untuk batal.',
    5000
  );
}

function updateAiming() {
  const list = listTargets().slice(0, MAX_MARKERS - 1);
  if (!list.length) return cancelAiming();
  const picked = pointer.active ? pickTarget() : null;
  highlighted = picked || list[0];
  const shown = picked ? [picked, ...list] : list;
  markers.forEach((marker, index) => {
    const target = shown[index];
    marker.visible = Boolean(target);
    if (!target) return;
    marker.position.copy(target.point);
    marker.scale.setScalar((index === 0 ? 0.055 : 0.035) * camera.position.distanceTo(target.point) + 0.15);
    marker.material.color.setHex(index === 0 ? 0x4ade80 : target.id ? 0x60a5fa : 0xfbbf24);
  });
}

/** Finds a player whose winch is hooked to this car and pulling */
function updateTow(dt) {
  towToastTime = Math.max(0, towToastTime - dt);
  const ownId = state.socket?.id;
  const puller = [...otherPlayers.values()].find(
    ({ fx, mesh }) => fx.winch?.pull && fx.winch.id === ownId && mesh.position.distanceTo(chassisMesh.position) < ROPE_LIMIT
  );
  const tooClose = puller && puller.mesh.position.distanceTo(chassisMesh.position) < CAR_STOP;
  state.towAnchor = puller && !tooClose ? puller.mesh.position.clone() : null;
  if (puller && towToastTime === 0) showToast(`${puller.name} menarik mobil Anda. Rem tangan untuk menahan.`, 3500);
  if (puller) towToastTime = 10;
}

export function updateWinch(dt) {
  if (aiming) updateAiming();
  updateTow(dt);
  state.winchPulling = false;
  if (!state.winchActive) return;

  const { winchTarget } = state;
  if (winchTarget) {
    if (!otherPlayers.has(winchTarget.id)) return releaseWinch('Pemain keluar, winch dilepas');
    state.winchAnchor.copy(carTarget(winchTarget.id, winchTarget.local).point);
  }
  const distance = state.winchAnchor.distanceTo(chassisMesh.position);
  if (distance > ROPE_LIMIT) return releaseWinch('Tali winch putus: terlalu jauh!');
  const reached = winchTarget
    ? otherPlayers.get(winchTarget.id).mesh.position.distanceTo(chassisMesh.position) < CAR_STOP
    : distance < TREE_STOP;
  state.winchPulling = Boolean(keys.KeyR) && !reached;
  rope.show(winchMount(chassisMesh, state.winchAnchor), state.winchAnchor);
}

/** What other players need to draw this rope */
export function getWinchReport() {
  if (!state.winchActive) return null;
  const { winchTarget, winchAnchor, winchPulling } = state;
  const { x, y, z } = winchTarget ? winchTarget.local : winchAnchor;
  return { x, y, z, id: winchTarget?.id ?? null, pull: winchPulling };
}

const canvas = renderer.domElement;
const followPointer = (event) => Object.assign(pointer, { x: event.clientX, y: event.clientY, active: true, touch: event.pointerType !== 'mouse' });

canvas.addEventListener('pointerdown', (event) => Object.assign(press, { id: event.pointerId, x: event.clientX, y: event.clientY }));
canvas.addEventListener('pointermove', (event) => {
  if (aiming && event.pointerType === 'mouse') followPointer(event);
});
canvas.addEventListener('pointerup', (event) => {
  // A drag turns the camera; only a still tap picks a hook point
  const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
  if (!aiming || event.button > 0 || event.pointerId !== press.id || moved > 12) return;
  followPointer(event);
  const target = pickTarget();
  if (target) attach(target);
  else {
    pointer.active = false;
    showToast('Titik itu bukan pohon atau mobil dalam jangkauan. Coba lingkaran yang terlihat.');
  }
});

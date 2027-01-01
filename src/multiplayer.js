import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { io } from 'socket.io-client';
import { AVAILABLE_CARS, state } from './state.js';
import { clamp01 } from './maps.js';
import { camera, isPhone, scene } from './scene.js';
import { LOOSE_GROUP, chassisBody, truckMat, world } from './physics.js';
import { activeMap, buildMap, getTerrainHeight } from './mapBuilder.js';
import {
  chassisMesh,
  createFallbackTruckMesh,
  NAME_TAG_HEIGHT,
  createPlayerNameTag,
  createRemoteCar,
  createRope,
  loadCarTemplate,
  winchMount,
} from './vehicle.js';
import { applyWeatherPreset } from './effects.js';
import { renderResults, showToast, updateHUD } from './hud.js';
import { isCleanRun, rankPlayers } from './score.js';
import { showImpact } from './crash.js';
import { updateTyreEffects } from './wheelSpray.js';
import { closeChat, openChat } from './chat.js';
import { removeRemoteSpotter, syncRemoteSpotter } from './spotter.js';

export const otherPlayers = new Map();
const NO_EFFECTS = { lights: false, spin: 0, dir: 0, winch: null };
const REMOTE_RENDER_DELAY = 150;
const REMOTE_SNAP_DISTANCE = 12;
const BUMP_COOLDOWN = 500;
const EFFECT_RANGE = 55;
const WHEELSPIN_SPEED = 14;
const WHEEL_SPOTS = [[-1, 1.35], [1, 1.35], [-1, -1.35], [1, -1.35]];
let serverClockOffset = Infinity;

// Real lights are costly, so only the nearest cars get one; every lit car shows its lamps
const beamLights = Array.from({ length: isPhone ? 1 : 3 }, () => {
  const light = new THREE.SpotLight(0xfff3c4, 0, 50, Math.PI / 4.6, 0.6, 1.2);
  light.visible = false;
  scene.add(light, light.target);
  return light;
});
const lampGeometry = new THREE.CircleGeometry(0.13, 14);
const lampMaterial = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });

function createLamps() {
  const lamps = new THREE.Group();
  for (const side of [-0.68, 0.68]) {
    const lamp = new THREE.Mesh(lampGeometry, lampMaterial);
    lamp.position.set(side, 0.45, 2.08);
    lamps.add(lamp);
  }
  lamps.visible = false;
  return lamps;
}

/** Puts the few real lights on the nearest cars that have theirs on */
function updateBeamLights() {
  const lit = [...otherPlayers.values()]
    .filter(({ fx }) => fx.lights)
    .sort((a, b) => a.mesh.position.distanceTo(camera.position) - b.mesh.position.distanceTo(camera.position));
  beamLights.forEach((light, index) => {
    const mesh = lit[index]?.mesh;
    light.intensity = mesh ? 150 : 0;
    if (!mesh) return;
    light.position.set(0, 0.6, 2.2).applyQuaternion(mesh.quaternion).add(mesh.position);
    light.target.position.set(0, -0.8, 14).applyQuaternion(mesh.quaternion).add(mesh.position);
  });
}

/** Rope of another player, to a tree or to any car including this one */
function updateRemoteRope({ mesh, rope, fx: { winch } }) {
  const car = winch?.id ? (winch.id === state.socket?.id ? chassisMesh : otherPlayers.get(winch.id)?.mesh) : null;
  if (!winch || (winch.id && !car)) {
    rope.hide();
    return;
  }
  const anchor = new THREE.Vector3(winch.x, winch.y, winch.z);
  if (car) anchor.applyQuaternion(car.quaternion).add(car.position);
  rope.show(winchMount(mesh, anchor), anchor);
}

function removeRemotePlayer(id) {
  const { mesh, nameTag, rope, body } = otherPlayers.get(id);
  scene.remove(mesh, nameTag);
  rope.remove();
  world.removeBody(body);
  removeRemoteSpotter(id);
  otherPlayers.delete(id);
}

export function clearRemotePlayers() {
  for (const id of [...otherPlayers.keys()]) removeRemotePlayer(id);
  for (const light of beamLights) light.visible = false;
  closeChat();
}

export function connectMultiplayer(url, name, { weather, startGame, returnToMenu }) {
  const statusEl = document.getElementById('mp-status');
  if (statusEl) statusEl.textContent = 'Menghubungkan ke server...';
  const requestedRoom = document.getElementById('room-code')?.value.trim().toUpperCase() || '';
  const socket = io(url, { reconnectionAttempts: 3, timeout: 15000 });
  // randomUUID is missing on plain http over LAN
  const clientId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('');
  let joinedRoom = '';

  const leaveWithMessage = (message) => {
    returnToMenu();
    if (statusEl) statusEl.textContent = message;
  };

  const acceptRoom = (room) => {
    state.roomCode = room.roomCode;
    state.isHost = room.hostId === socket.id;
    state.weather = room.weather;
    state.raceStartedAt = room.raceStartedAt;
    if (room.mapId && room.mapId !== activeMap.id) {
      buildMap(room.mapId);
    }
    applyWeatherPreset(room.weather);
    const ownPlayer = room.players?.[socket.id];
    if (ownPlayer?.pos) {
      chassisBody.position.set(
        ownPlayer.pos.x,
        getTerrainHeight(ownPlayer.pos.x, ownPlayer.pos.z) + 0.95,
        ownPlayer.pos.z
      );
      chassisBody.quaternion.set(0, 0, 0, 1);
      chassisBody.velocity.set(0, 0, 0);
      chassisBody.angularVelocity.set(0, 0, 0);
      chassisBody.aabbNeedsUpdate = true;
      chassisBody.wakeUp();
    }
    if (statusEl) statusEl.textContent = `Server ${room.roomCode} · ${state.isHost ? 'HOST' : 'PEMAIN'} · maks 10 pemain`;
    state.socket = socket;
    state.mode = 'mp';
    for (const light of beamLights) light.visible = true;
    startGame('MULTIPLAYER');
    handleRoomState(room);
  };

  const handleRoomState = (room) => {
    if (!room || state.mode !== 'mp') return;
    const weatherChanged = state.weather !== room.weather;
    state.roomCode = room.roomCode;
    state.isHost = room.hostId === socket.id;
    state.weather = room.weather;
    state.raceStartedAt = room.raceStartedAt;
    if (room.mapId && room.mapId !== activeMap.id) buildMap(room.mapId);
    if (weatherChanged) applyWeatherPreset(room.weather);
    state.roomPlayers = room.players || {};
    syncRemotePlayers(state.roomPlayers);
    updateLeaderboard(state.roomPlayers);
    renderResults();
    updateHUD();
  };

  socket.on('connect', () => {
    serverClockOffset = Infinity;
    socket.emit(
      'join',
      {
        roomCode: joinedRoom || requestedRoom,
        clientId,
        name,
        car: state.selectedCar,
        mapId: state.selectedMap,
        weather,
      },
      (result) => {
        if (joinedRoom) {
          if (result?.ok) {
            handleRoomState(result.room);
            openChat(socket, result.chat);
            showToast(`Tersambung lagi ke server ${joinedRoom}.`);
          } else {
            leaveWithMessage(`Server ${joinedRoom} sudah tidak tersedia.`);
          }
          return;
        }
        if (!result?.ok) {
          if (statusEl) statusEl.textContent = result?.error || 'Gagal bergabung ke server.';
          socket.disconnect();
          return;
        }
        state.checkpointStageIndex = -1;
        state.resetCount = 0;
        state.damageEvents = 0;
        state.finished = false;
        joinedRoom = result.room.roomCode;
        socket.io.reconnectionAttempts(10);
        acceptRoom(result.room);
        openChat(socket, result.chat);
      }
    );
  });

  socket.on('connect_error', () => {
    if (statusEl) statusEl.textContent = 'Gagal konek. Pastikan node server.js sudah jalan.';
  });

  socket.on('disconnect', (reason) => {
    if (reason === 'io client disconnect') return;
    if (state.socket === socket) showToast('Koneksi putus, mencoba menyambung lagi...', 6000);
  });
  socket.io.on('reconnect_failed', () => {
    if (state.socket === socket) leaveWithMessage('Koneksi ke server terputus.');
  });

  socket.on('roomState', handleRoomState);
  socket.on('bump', ({ from, x, z }) => {
    const other = otherPlayers.get(from);
    if (!other || performance.now() < other.bumpUntil) return;
    other.bumpUntil = performance.now() + BUMP_COOLDOWN;
    shoveOwnCar(x, z);
    const point = other.mesh.position.clone().lerp(chassisBody.position, 0.5);
    showImpact(point, 2 + Math.hypot(x, z));
    showToast(`Ditabrak ${other.name}!`);
  });
}

function shoveOwnCar(x, z) {
  const speed = Math.hypot(x, z);
  chassisBody.velocity.x += x;
  chassisBody.velocity.y += Math.min(1.4, speed * 0.3);
  chassisBody.velocity.z += z;
  chassisBody.angularVelocity.y += (Math.random() < 0.5 ? -1 : 1) * Math.min(1.5, speed * 0.3);
}

/** Bounces both cars apart after a hit; returns false when the body is not another player */
export function hitOtherCar(body, impact) {
  const entry = [...otherPlayers].find(([, player]) => player.body === body);
  if (!entry) return false;
  const [id, player] = entry;
  if (impact < 0.8 || performance.now() < player.bumpUntil) return true;
  player.bumpUntil = performance.now() + BUMP_COOLDOWN;
  const away = new THREE.Vector3().copy(chassisBody.position).sub(body.position).setY(0).normalize();
  const recoil = 0.5 + impact * 0.35;
  const push = 0.8 + impact * 0.85;
  shoveOwnCar(away.x * recoil, away.z * recoil);
  state.socket?.emit('bump', { targetId: id, x: -away.x * push, z: -away.z * push });
  return true;
}

function addRemoteSample(player, data) {
  const { samples } = player;
  if (!data.pos || !data.quat || samples.at(-1)?.time === data.updatedAt) return;
  serverClockOffset = Math.min(serverClockOffset, performance.now() - data.updatedAt);
  samples.push({
    time: data.updatedAt,
    pos: new THREE.Vector3(data.pos.x, data.pos.y, data.pos.z),
    quat: new THREE.Quaternion(data.quat.x, data.quat.y, data.quat.z, data.quat.w),
  });
  if (samples.length > 20) samples.shift();
}

function updateRemoteTyres({ mesh, body, fx, tyreTimers }, dt) {
  if (mesh.position.distanceTo(camera.position) > EFFECT_RANGE) return;
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
  const radius = 0.42;
  updateTyreEffects(tyreTimers, dt, {
    position: mesh.position,
    forward,
    speed: forward.dot(body.velocity),
    spin: fx.spin,
    direction: fx.dir,
    wheels: WHEEL_SPOTS.map(([x, z]) => {
      const spot = new THREE.Vector3(x, -0.3, z).applyQuaternion(mesh.quaternion).add(mesh.position);
      return { x: spot.x, y: spot.y, z: spot.z, radius };
    }),
  });
}

/** Draws remote cars slightly in the past, blended between two server samples */
export function updateRemotePlayers(dt) {
  const renderTime = performance.now() - serverClockOffset - REMOTE_RENDER_DELAY;
  for (const player of otherPlayers.values()) {
    const { mesh, body, nameTag, wheels, samples, fx } = player;
    while (samples.length > 1 && samples[1].time <= renderTime) samples.shift();
    const [from, to] = samples;
    if (!from) continue;

    const previous = mesh.position.clone();
    mesh.position.copy(from.pos);
    mesh.quaternion.copy(from.quat);
    // A reset to checkpoint jumps instead of sliding across the map
    if (to && from.pos.distanceTo(to.pos) < REMOTE_SNAP_DISTANCE) {
      const blend = clamp01((renderTime - from.time) / (to.time - from.time));
      mesh.position.lerp(to.pos, blend);
      mesh.quaternion.slerp(to.quat, blend);
    }

    body.position.copy(mesh.position);
    body.quaternion.copy(mesh.quaternion);
    body.velocity.setZero();
    if (to && from.pos.distanceTo(to.pos) < REMOTE_SNAP_DISTANCE) {
      // Contacts need a real speed, or a moving car feels like a wall
      const perSecond = 1000 / Math.max(20, to.time - from.time);
      body.velocity.copy(to.pos.clone().sub(from.pos).multiplyScalar(perSecond));
    }
    body.aabbNeedsUpdate = true;
    nameTag.position.copy(mesh.position);
    nameTag.position.y += NAME_TAG_HEIGHT;

    const travel = mesh.position.clone().sub(previous);
    if (travel.length() < REMOTE_SNAP_DISTANCE) {
      const forward = travel.dot(new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion));
      const spin = fx.spin * fx.dir * WHEELSPIN_SPEED * dt;
      for (const { pivot, radius } of wheels) pivot.rotation.x += forward / radius + spin;
    }
    player.lamps.visible = fx.lights;
    updateRemoteTyres(player, dt);
  }
  // Ropes can end on another remote car, so every car has to be in place first
  for (const player of otherPlayers.values()) updateRemoteRope(player);
  updateBeamLights();
}

function syncRemotePlayers(players) {
  const ids = new Set(Object.keys(players));
  const colors = [0x2563eb, 0xdc2626, 0x16a34a, 0x9333ea, 0xea580c, 0x0891b2, 0xc026d3, 0x65a30d, 0xca8a04, 0x475569];
  Object.entries(players).forEach(([id, data], index) => {
    if (id === state.socket?.id) return;
    if (!otherPlayers.has(id)) {
      const mesh = createFallbackTruckMesh(colors[index % colors.length]);
      scene.add(mesh);
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: truckMat, collisionFilterGroup: LOOSE_GROUP });
      body.addShape(new CANNON.Box(new CANNON.Vec3(0.95, 0.35, 2.0)), new CANNON.Vec3(0, 0.28, 0));
      world.addBody(body);
      const nameTag = createPlayerNameTag(data.name);
      scene.add(nameTag);
      const lamps = createLamps();
      mesh.add(lamps);
      const added = {
        mesh, body, nameTag, lamps, name: data.name, wheels: [], samples: [], bumpUntil: 0,
        rope: createRope(), tyreTimers: {}, fx: NO_EFFECTS,
      };
      otherPlayers.set(id, added);

      const carMeta = AVAILABLE_CARS.find((car) => car.file === data.car);
      if (carMeta) {
        loadCarTemplate(carMeta)
          .then((template) => {
            const { group, wheels } = createRemoteCar(template);
            mesh.clear();
            mesh.add(group, lamps);
            added.wheels = wheels;
          })
          .catch((err) => console.error('Gagal memuat mobil pemain lain:', carMeta.file, err));
      }
    }
    const player = otherPlayers.get(id);
    player.fx = data.fx || NO_EFFECTS;
    syncRemoteSpotter(id, data.name, player.fx.spotter);
    addRemoteSample(player, data);
  });

  for (const id of [...otherPlayers.keys()]) {
    if (!ids.has(id)) removeRemotePlayer(id);
  }
}

export function updateLeaderboard(players = state.roomPlayers) {
  const leaderboard = document.getElementById('leaderboard');
  if (!leaderboard || state.mode !== 'mp') return;
  const ranked = rankPlayers(players);
  leaderboard.replaceChildren(
    ...ranked.map((player, index) => {
      const clean = isCleanRun(player);
      const status = player.finished ? 'FINISH' : `ST${player.stage || 1}/${activeMap.stageCount}`;
      const row = document.createElement('div');
      // textContent keeps player names from being read as HTML
      row.textContent = `${index + 1}. ${String(player.name || 'Driver').slice(0, 16)} · ${status} · ${player.score || 0}pt · R${player.resets || 0} D${player.damageEvents || 0}${clean ? ' ★' : ''}`;
      return row;
    })
  );
}

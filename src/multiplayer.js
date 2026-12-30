import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { io } from 'socket.io-client';
import { AVAILABLE_CARS, state } from './state.js';
import { clamp01 } from './maps.js';
import { scene } from './scene.js';
import { chassisBody, truckMat, world } from './physics.js';
import { activeMap, buildMap, getTerrainHeight } from './mapBuilder.js';
import {
  createFallbackTruckMesh,
  createPlayerNameTag,
  createRemoteCar,
  loadCarTemplate,
} from './vehicle.js';
import { applyWeatherPreset } from './effects.js';
import { showToast, updateHUD } from './hud.js';

export const otherPlayers = new Map();
const REMOTE_RENDER_DELAY = 150;
const REMOTE_SNAP_DISTANCE = 12;
let serverClockOffset = Infinity;

export function connectMultiplayer(url, name, { startGame, returnToMenu }) {
  const statusEl = document.getElementById('mp-status');
  if (statusEl) statusEl.textContent = 'Menghubungkan ke server...';
  const requestedRoom = document.getElementById('room-code')?.value.trim().toUpperCase() || '';
  const selectedWeather = document.getElementById('room-weather')?.value || 'clear-day';
  const socket = io(url, { reconnectionAttempts: 3, timeout: 4000 });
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
        weather: selectedWeather,
      },
      (result) => {
        if (joinedRoom) {
          if (result?.ok) {
            handleRoomState(result.room);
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

/** Draws remote cars slightly in the past, blended between two server samples */
export function updateRemotePlayers() {
  const renderTime = performance.now() - serverClockOffset - REMOTE_RENDER_DELAY;
  for (const { mesh, body, nameTag, wheels, samples } of otherPlayers.values()) {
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
    body.aabbNeedsUpdate = true;
    nameTag.position.copy(mesh.position);
    nameTag.position.y += 3.4;

    const travel = mesh.position.clone().sub(previous);
    if (travel.length() < REMOTE_SNAP_DISTANCE) {
      const forward = travel.dot(new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion));
      for (const { pivot, radius } of wheels) pivot.rotation.x += forward / radius;
    }
  }
}

function syncRemotePlayers(players) {
  const ids = new Set(Object.keys(players));
  const colors = [0x2563eb, 0xdc2626, 0x16a34a, 0x9333ea, 0xea580c, 0x0891b2, 0xc026d3, 0x65a30d, 0xca8a04, 0x475569];
  Object.entries(players).forEach(([id, data], index) => {
    if (id === state.socket?.id) return;
    if (!otherPlayers.has(id)) {
      const mesh = createFallbackTruckMesh(colors[index % colors.length]);
      scene.add(mesh);
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: truckMat });
      body.addShape(new CANNON.Box(new CANNON.Vec3(0.95, 0.35, 2.0)), new CANNON.Vec3(0, 0.28, 0));
      world.addBody(body);
      const nameTag = createPlayerNameTag(data.name, '#ffffff');
      scene.add(nameTag);
      const added = { mesh, body, nameTag, name: data.name, wheels: [], samples: [] };
      otherPlayers.set(id, added);

      const carMeta = AVAILABLE_CARS.find((car) => car.file === data.car);
      if (carMeta) {
        loadCarTemplate(carMeta)
          .then((template) => {
            const { group, wheels } = createRemoteCar(template);
            mesh.clear();
            mesh.add(group);
            added.wheels = wheels;
          })
          .catch((err) => console.error('Gagal memuat mobil pemain lain:', carMeta.file, err));
      }
    }
    const player = otherPlayers.get(id);
    addRemoteSample(player, data);
  });

  for (const [id, player] of otherPlayers.entries()) {
    if (!ids.has(id)) {
      scene.remove(player.mesh);
      scene.remove(player.nameTag);
      world.removeBody(player.body);
      otherPlayers.delete(id);
    }
  }
}

export function updateLeaderboard(players = state.roomPlayers) {
  const leaderboard = document.getElementById('leaderboard');
  if (!leaderboard || state.mode !== 'mp') return;
  const ranked = Object.entries(players)
    .map(([id, player]) => ({ id, ...player }))
    .sort((a, b) =>
      (b.score || 0) - (a.score || 0) ||
      (a.resets || 0) - (b.resets || 0) ||
      (a.damageEvents || 0) - (b.damageEvents || 0) ||
      Number(b.finished) - Number(a.finished) ||
      (a.finishTime || Infinity) - (b.finishTime || Infinity)
    );
  leaderboard.replaceChildren(
    ...ranked.map((player, index) => {
      const clean = player.resets === 0 && player.damageEvents === 0;
      const status = player.finished ? 'FINISH' : `ST${player.stage || 1}/${activeMap.stageCount}`;
      const row = document.createElement('div');
      // textContent keeps player names from being read as HTML
      row.textContent = `${index + 1}. ${String(player.name || 'Driver').slice(0, 16)} · ${status} · ${player.score || 0}pt · R${player.resets || 0} D${player.damageEvents || 0}${clean ? ' ★' : ''}`;
      return row;
    })
  );
}

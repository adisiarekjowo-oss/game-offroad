import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { randomInt } from 'node:crypto';
import { computeScore } from './src/score.js';

const PORT = Number(process.env.PORT) || 3001;
const MAX_PLAYERS = 10;
const BROADCAST_INTERVAL_MS = 50;
const EMPTY_ROOM_GRACE_MS = 60000;
const BUMP_INTERVAL_MS = 400;
const BUMP_RANGE = 9;
const MAX_BUMP_SPEED = 7;
const MAX_ROPE = 34;
// Large enough for the longest map, in meters and stages
const MAX_TRAIL = 1400;
const MAX_STAGE = 40;
const MAX_CHAT_LENGTH = 160;
const CHAT_HISTORY = 30;
// At most this many messages per player in each window
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 8000;
const VALID_WEATHER = new Set(
  ['clear', 'hot', 'rain', 'storm', 'snow'].flatMap((kind) => ['day', 'evening', 'night'].map((time) => `${kind}-${time}`))
);
const VALID_MAPS = new Set(['extreme', 'forest', 'rocky', 'desert', 'swamp']);
const rooms = new Map();
const httpServer = createServer((request, response) => {
  response.writeHead(request.url === '/health' ? 200 : 404).end();
});
const io = new Server(httpServer, { cors: { origin: '*' }, maxHttpBufferSize: 1e5 });

function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function publicRoom(room) {
  return {
    roomCode: room.code,
    hostId: room.hostId,
    weather: room.weather,
    mapId: room.mapId,
    raceStartedAt: room.raceStartedAt,
    players: Object.fromEntries(
      [...room.players.entries()].map(([id, player]) => [id, { ...player }])
    ),
  };
}

const isPoint = (point) => ['x', 'y', 'z'].every((key) => Number.isFinite(point?.[key]));
const clampTo = (value, limit) => Math.max(-limit, Math.min(limit, value));

/** Keeps a winch only when its tree or car is within reach; car hooks are relative to that car */
function readWinch(winch, socketId, player, room) {
  if (!isPoint(winch)) return null;
  const { x, y, z } = winch;
  const pull = winch.pull === true;
  if (winch.id == null) {
    const near = Math.hypot(x - player.pos.x, y - player.pos.y, z - player.pos.z) <= MAX_ROPE;
    return near ? { x, y, z, id: null, pull } : null;
  }
  const target = winch.id === socketId ? null : room.players.get(winch.id);
  if (!target || Math.hypot(target.pos.x - player.pos.x, target.pos.z - player.pos.z) > MAX_ROPE) return null;
  return { x: clampTo(x, 1.5), y: clampTo(y, 1.5), z: clampTo(z, 3), id: winch.id, pull };
}

/** Position of a player who left the car on foot, or null */
function readSpotter(spotter) {
  if (!isPoint(spotter) || !Number.isFinite(spotter.yaw)) return null;
  return {
    x: clampTo(spotter.x, 500),
    y: clampTo(spotter.y, 300),
    z: clampTo(spotter.z, MAX_TRAIL),
    yaw: spotter.yaw,
    busy: spotter.busy === true,
  };
}

function readEffects(fx, socketId, player, room) {
  return {
    lights: fx.lights === true,
    spin: Number.isFinite(fx.spin) ? Math.max(0, Math.min(1.5, fx.spin)) : 0,
    dir: fx.dir === -1 || fx.dir === 1 ? fx.dir : 0,
    winch: readWinch(fx.winch, socketId, player, room),
    spotter: readSpotter(fx.spotter),
  };
}

function broadcastRoom(room) {
  room.dirty = false;
  io.to(room.code).emit('roomState', publicRoom(room));
}

// One broadcast per tick, however many players sent an update
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.dirty) broadcastRoom(room);
  }
}, BROADCAST_INTERVAL_MS);

/** Takes back the player of a dropped connection, even if the server still sees it as online */
function reclaimPlayer(room, clientId, socket) {
  const session = room.sessions.get(clientId);
  if (!session) return null;
  const player = room.players.get(session.socketId) || session.player;
  if (room.players.delete(session.socketId)) {
    if (room.hostId === session.socketId) room.hostId = socket.id;
    const oldSocket = io.sockets.sockets.get(session.socketId);
    if (oldSocket) {
      oldSocket.data.roomCode = null;
      oldSocket.disconnect(true);
    }
  }
  return player;
}

io.on('connection', (socket) => {
  socket.on('join', (payload = {}, acknowledge = () => {}) => {
    if (socket.data.roomCode) {
      acknowledge({ ok: false, error: 'Anda sudah berada di server.' });
      return;
    }

    const requestedCode = String(payload.roomCode || '').trim().toUpperCase();
    let room = requestedCode ? rooms.get(requestedCode) : null;
    if (requestedCode && !room) {
      acknowledge({ ok: false, error: 'Nomor server tidak ditemukan.' });
      return;
    }
    const clientId = String(payload.clientId || '').slice(0, 64);
    const returningPlayer = room && clientId ? reclaimPlayer(room, clientId, socket) : null;
    if (room && room.players.size >= MAX_PLAYERS) {
      acknowledge({ ok: false, error: 'Server penuh (maksimal 10 pemain).' });
      return;
    }

    if (!room) {
      room = {
        code: makeRoomCode(),
        hostId: socket.id,
        weather: VALID_WEATHER.has(payload.weather) ? payload.weather : 'clear-day',
        mapId: VALID_MAPS.has(payload.mapId) ? payload.mapId : 'extreme',
        raceStartedAt: Date.now() + 10000,
        players: new Map(),
        sessions: new Map(),
        chat: [],
        dirty: false,
        emptyTimer: null,
      };
      rooms.set(room.code, room);
    }
    clearTimeout(room.emptyTimer);
    if (room.players.size === 0) room.hostId = socket.id;

    const spawnIndex = room.players.size;
    const gridColumn = spawnIndex % 5;
    const gridRow = Math.floor(spawnIndex / 5);
    const name = String(payload.name || 'Driver4x4').trim().slice(0, 16) || 'Driver4x4';
    const player = returningPlayer || {
      name,
      car: String(payload.car || '').slice(0, 64),
      pos: { x: (gridColumn - 2) * 2.5, y: 1, z: 4 - gridRow * 5 },
      quat: { x: 0, y: 0, z: 0, w: 1 },
      stage: 1,
      resets: 0,
      damageEvents: 0,
      finished: false,
      finishTime: null,
      score: 0,
      connectedAt: Date.now(),
    };
    player.updatedAt = Date.now();
    room.players.set(socket.id, player);
    if (clientId) room.sessions.set(clientId, { socketId: socket.id, player });
    socket.data.clientId = clientId;
    socket.data.roomCode = room.code;
    socket.join(room.code);

    acknowledge({ ok: true, isHost: room.hostId === socket.id, room: publicRoom(room), chat: room.chat });
    broadcastRoom(room);
  });

  socket.on('update', (update = {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room?.players.get(socket.id);
    if (!player) return;
    if (update.pos && ['x', 'y', 'z'].every((key) => Number.isFinite(update.pos[key]))) {
      player.pos = {
        x: Math.max(-500, Math.min(500, update.pos.x)),
        y: Math.max(-100, Math.min(300, update.pos.y)),
        z: Math.max(-50, Math.min(MAX_TRAIL, update.pos.z)),
      };
    }
    if (update.quat && ['x', 'y', 'z', 'w'].every((key) => Number.isFinite(update.quat[key]))) {
      player.quat = Object.fromEntries(['x', 'y', 'z', 'w'].map((key) => [key, update.quat[key]]));
    }
    if (update.fx && typeof update.fx === 'object') player.fx = readEffects(update.fx, socket.id, player, room);
    // Results are final once a player has finished
    if (!player.finished) {
      if (Number.isInteger(update.stage)) player.stage = Math.max(1, Math.min(MAX_STAGE, update.stage));
      if (Number.isInteger(update.resets)) player.resets = Math.max(0, Math.min(999, update.resets));
      if (Number.isInteger(update.damageEvents)) player.damageEvents = Math.max(0, Math.min(999, update.damageEvents));
      if (update.finished === true) {
        player.finished = true;
        player.finishTime = Date.now();
      }
      player.score = computeScore(player);
    }
    player.updatedAt = Date.now();
    room.dirty = true;
  });

  socket.on('bump', ({ targetId, x, z } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    const player = room?.players.get(socket.id);
    const target = room?.players.get(targetId);
    if (!player || !target || targetId === socket.id || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const now = Date.now();
    if (now - (socket.data.lastBump || 0) < BUMP_INTERVAL_MS) return;
    if (Math.hypot(player.pos.x - target.pos.x, player.pos.z - target.pos.z) > BUMP_RANGE) return;
    socket.data.lastBump = now;
    const scale = Math.min(1, MAX_BUMP_SPEED / (Math.hypot(x, z) || 1));
    io.to(targetId).emit('bump', { from: socket.id, x: x * scale, z: z * scale });
  });

  socket.on('chat', (message, acknowledge) => {
    const reply = typeof acknowledge === 'function' ? acknowledge : () => {};
    const room = rooms.get(socket.data.roomCode);
    const player = room?.players.get(socket.id);
    if (!player || typeof message !== 'string') {
      reply({ ok: false, error: 'Pesan tidak dapat dikirim.' });
      return;
    }
    // Control characters and line breaks become spaces
    const text = Array.from(message.slice(0, 1000).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()).slice(0, MAX_CHAT_LENGTH).join('');
    if (!text) {
      reply({ ok: false, error: 'Pesan kosong.' });
      return;
    }
    const now = Date.now();
    const recent = (socket.data.chatTimes || []).filter((time) => now - time < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_BURST) {
      reply({ ok: false, error: 'Terlalu cepat, tunggu beberapa detik.' });
      return;
    }
    socket.data.chatTimes = [...recent, now];
    const entry = { id: socket.id, name: player.name, text, time: now };
    room.chat.push(entry);
    if (room.chat.length > CHAT_HISTORY) room.chat.shift();
    io.to(room.code).emit('chat', entry);
    reply({ ok: true });
  });

  socket.on('setWeather', (weather) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id || !VALID_WEATHER.has(weather)) return;
    room.weather = weather;
    broadcastRoom(room);
  });

  socket.on('disconnect', (reason) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    room.players.delete(socket.id);
    const leftOnPurpose = reason === 'client namespace disconnect';
    if (leftOnPurpose) room.sessions.delete(socket.data.clientId);
    if (room.players.size === 0) {
      // A dropped connection gets time to come back to the same room
      room.emptyTimer = setTimeout(() => rooms.delete(room.code), leftOnPurpose ? 0 : EMPTY_ROOM_GRACE_MS);
      return;
    }
    if (room.hostId === socket.id) room.hostId = room.players.keys().next().value;
    broadcastRoom(room);
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Offroad multiplayer server listening on :${PORT} (max ${MAX_PLAYERS} players/room)`);
});

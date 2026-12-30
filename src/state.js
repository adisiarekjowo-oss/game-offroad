import { AVAILABLE_MAPS } from './maps.js';

export const AVAILABLE_CARS = [
  { id: 'desert-prerunner', label: 'Desert Prerunner', file: 'Desert Prerunner.glb', rotY: 0, eye: [0.36, 0.76, 0.12] },
  { id: 'expedition-v2', label: 'Expedition v2', file: 'Expedition v2.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'expedition', label: 'Expedition', file: 'Expedition.glb', rotY: 0, eye: [0.36, 0.76, 0.12] },
  { id: 'overland-pickup', label: 'Overland Pickup', file: 'Overland Pickup.glb', rotY: 0, eye: [0.36, 0.76, 0.12] },
  { id: 'overland-suv', label: 'Overland SUV', file: 'Overland Suv.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'ranger', label: 'Ranger', file: 'Ranger.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'rock-crawler', label: 'Rock Crawler', file: 'Rock Crawler.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'safari', label: 'Safari', file: 'Safari.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'soff-top', label: 'Soff Top', file: 'Soff Top.glb', rotY: 0, eye: [0.36, 0.92, 0] },
  { id: 'winch-truck', label: 'Winch Truck', file: 'Winch Truck.glb', rotY: 0, eye: [0.36, 0.76, 0.12] },
];

export const state = {
  started: false,
  mode: 'solo', // 'solo' | 'mp'
  playerName: 'Driver4x4',
  selectedCar: AVAILABLE_CARS[0].file,
  selectedMap: AVAILABLE_MAPS[0].id,
  socket: null,
  engineOn: false,
  gear: 'N', // 'P' | 'R' | 'N' | '1' | '2' | '3' | '4'
  rpm: 0, // 0 - 1
  throttle: 0,
  driveMode: '4H', // '2WD' | '4H' | '4L'
  diffLock: false,
  lightsOn: false,
  isNight: false,
  fuel: 100,
  engineHealth: 100,
  engineTemp: 82,
  tirePsi: [32, 32, 32, 32],
  tireWear: [0, 0, 0, 0],
  tireLimit: [100, 100, 100, 100],
  tireFlat: [false, false, false, false],
  supplies: { tire: 4, engine: 3, fuel: 3 },
  checkpointStageIndex: -1,
  resetCount: 0,
  parked: false,
  finishedAt: 0,
  result: null,
  damageEvents: 0,
  engineDamageActive: false,
  finished: false,
  raceStartedAt: 0,
  roomCode: '',
  isHost: false,
  weather: 'clear-day',
  score: 0,
  winchActive: false,
  winchAnchor: null,
  // Another player's car and the hook point on it, or null for a tree
  winchTarget: null,
  // Position of a player pulling this car
  towAnchor: null,
  baseCamp: { x: 0, z: 6, r: 7 },
  roomPlayers: {},
  playerNameTag: null,
  surfaceDrag: 0,
  winchPulling: false,
  terrainRecoveryCooldown: 0,
};

// Rasio gear dan kecepatan puncak (m/s; dikali 3.6 untuk km/jam).
export const GEAR_SPECS = {
  P: { dir: 0, ratio: 0, maxSpeed: 0, label: 'P' },
  R: { dir: -1, ratio: 3.4, maxSpeed: 3.2, label: 'R' },
  N: { dir: 0, ratio: 0, maxSpeed: 0, label: 'N' },
  1: { dir: 1, ratio: 4.0, maxSpeed: 10 / 3.6, label: '1' },
  2: { dir: 1, ratio: 2.2, maxSpeed: 8.2, label: '2' },
  3: { dir: 1, ratio: 1.35, maxSpeed: 13.8, label: '3' },
  4: { dir: 1, ratio: 0.88, maxSpeed: 21.0, label: '4' },
};

const WEATHER_LABELS = { clear: 'Cerah', hot: 'Panas', rain: 'Hujan', storm: 'Hujan petir', snow: 'Salju' };
const TIME_LABELS = { day: 'Siang', evening: 'Sore', night: 'Malam' };

export function getWeatherLabel() {
  const [kind, time] = state.weather.split('-');
  return `${WEATHER_LABELS[kind]} · ${TIME_LABELS[time]}`;
}

export const keys = {};

// Analog values from the on-screen joystick and pedals
export const touchInput = { steer: 0, gas: 0, brake: 0 };

// Walking stick of the spotter: x right, y ahead, each -1 to 1
export const walkInput = { x: 0, y: 0 };

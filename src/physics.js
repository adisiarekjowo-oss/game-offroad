import * as CANNON from 'cannon-es';
import { state } from './state.js';

export const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
world.broadphase = new CANNON.SAPBroadphase(world);
world.defaultContactMaterial.friction = 0.7;

// Log walls and other cars: they collide, but wheels don't treat them as ground
export const LOOSE_GROUP = 2;
world.rayTest = (from, to, result) =>
  world.raycastClosest(from, to, { skipBackfaces: true, collisionFilterMask: ~LOOSE_GROUP }, result);

export const groundMat = new CANNON.Material('ground');
const wheelMat = new CANNON.Material('wheel');
export const truckMat = new CANNON.Material('truck');

world.addContactMaterial(
  new CANNON.ContactMaterial(wheelMat, groundMat, {
    friction: 0.75,
    restitution: 0.05,
    contactEquationStiffness: 1000,
  })
);
world.addContactMaterial(
  new CANNON.ContactMaterial(truckMat, truckMat, {
    friction: 0.4,
    restitution: 0.25,
  })
);

// Muddy logs are slick, so the car slides along them instead of sticking
export const wetWoodMat = new CANNON.Material('wetWood');
world.addContactMaterial(new CANNON.ContactMaterial(wetWoodMat, truckMat, { friction: 0.05, restitution: 0.1 }));

export const chassisBody = new CANNON.Body({ mass: 850, material: truckMat });
chassisBody.addShape(
  new CANNON.Box(new CANNON.Vec3(0.95, 0.35, 2.0)),
  new CANNON.Vec3(0, 0.28, 0)
);
chassisBody.angularDamping = 0.35;

export const vehicle = new CANNON.RaycastVehicle({
  chassisBody,
  indexRightAxis: 0,
  indexUpAxis: 1,
  indexForwardAxis: 2,
});

const baseWheelOpts = {
  radius: 0.45,
  directionLocal: new CANNON.Vec3(0, -1, 0),
  suspensionStiffness: 42,
  suspensionRestLength: 0.3,
  frictionSlip: 2.6,
  dampingRelaxation: 2.6,
  dampingCompression: 4.2,
  maxSuspensionForce: 90000,
  rollInfluence: 0.12,
  axleLocal: new CANNON.Vec3(-1, 0, 0),
  maxSuspensionTravel: 0.35,
  customSlidingRotationalSpeed: -28,
  useCustomSlidingRotationalSpeed: false,
};

[
  [-1.08, 0.0, 1.35],
  [1.08, 0.0, 1.35],
  [-1.08, 0.0, -1.35],
  [1.08, 0.0, -1.35],
].forEach((p) => {
  vehicle.addWheel({
    ...baseWheelOpts,
    chassisConnectionPointLocal: new CANNON.Vec3(...p),
  });
});
vehicle.addToWorld(world);

const TREE_PULL = 16500;
// Weak enough that a handbrake on firm ground holds against it
const CAR_PULL = 9000;
// The drum reels in rope at this many meters per second
const REEL_SPEED = 1.8;

function pullToward(anchor, force) {
  const { x, y, z } = anchor.clone().sub(chassisBody.position).normalize();
  const { velocity } = chassisBody;
  const reeling = velocity.x * x + velocity.y * y + velocity.z * z;
  const pull = force * Math.max(0, Math.min(1, (REEL_SPEED - reeling) * 2));
  chassisBody.applyForce(new CANNON.Vec3(x * pull, y * pull * 0.55, z * pull));
}

// Runs per physics step so these forces don't depend on frame rate
world.addEventListener('preStep', () => {
  if (state.surfaceDrag > 0) {
    const dragFactor = -chassisBody.mass * state.surfaceDrag;
    chassisBody.applyForce(
      new CANNON.Vec3(chassisBody.velocity.x * dragFactor, 0, chassisBody.velocity.z * dragFactor)
    );
  }
  if (state.winchPulling && state.winchAnchor) {
    pullToward(state.winchAnchor, state.winchTarget ? CAR_PULL : TREE_PULL);
  }
  if (state.towAnchor) pullToward(state.towAnchor, CAR_PULL);
});

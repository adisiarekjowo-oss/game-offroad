import * as THREE from 'three';
import { getBarkTexture } from './materials.js';

const WOOD_COLORS = [0x8a6444, 0x9a7350, 0x77583c, 0xa5825a];
const CHIP_COLORS = [0xa57d4f, 0x8a6238, 0xc29a66, 0x6a4a2c];

const logGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 9).rotateX(Math.PI / 2);
const chipGeometry = new THREE.BoxGeometry(1, 1, 1);
const twigGeometry = new THREE.CylinderGeometry(0.5, 0.35, 1, 5).rotateX(Math.PI / 2);
const woodMaterial = new THREE.MeshStandardMaterial({ roughness: 0.94, map: getBarkTexture() });

/** Log walls along a deep mud pool, wings that close the way around it, and floating wood */
export function createMudTrapScenery({ from, to }, { map, wallOffset, heightAt, rand }) {
  const parts = { log: [], chip: [], twig: [] };
  const walls = [];
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';

  const trailPoint = (z, offset) => {
    const slope = map.routeX(z + 0.5) - map.routeX(z - 0.5);
    const stretch = Math.hypot(1, slope);
    return new THREE.Vector3(map.routeX(z) + offset / stretch, 0, z - (offset * slope) / stretch);
  };
  const add = (kind, position, scale, yaw, pitch, color) => {
    dummy.position.copy(position);
    dummy.scale.set(...scale);
    dummy.rotation.set(pitch, yaw, 0);
    dummy.updateMatrix();
    parts[kind].push({ matrix: dummy.matrix.clone(), color });
  };
  const pick = (colors) => colors[Math.floor(rand() * colors.length)];

  const addWall = (start, end, rows) => {
    const middle = start.clone().add(end).multiplyScalar(0.5);
    const along = end.clone().sub(start);
    const length = along.length();
    const yaw = Math.atan2(along.x, along.z);
    const pitch = -Math.asin(along.y / length);
    for (let row = 0; row < rows; row++) {
      const size = 0.36 + rand() * 0.08;
      const spot = middle.clone();
      spot.y += 0.12 + row * 0.34;
      add('log', spot, [size, size, length + 0.25 + rand() * 0.3], yaw, pitch, pick(WOOD_COLORS));
    }
    const post = start.clone();
    post.y += rows * 0.17;
    add('log', post, [0.24, 0.24, rows * 0.34 + 0.9], yaw, Math.PI / 2, 0x4c3522);
    walls.push({ center: middle.setY(middle.y + rows * 0.17), half: [0.2, rows * 0.17 + 0.15, length / 2], yaw, pitch });
  };

  const onLedge = (map.ledge?.((from + to) / 2).amount ?? 0) > 0.3;
  const segments = Math.ceil((to - from + 1.6) / 1.9);
  const zAt = (index) => from - 0.8 + ((to - from + 1.6) * index) / segments;
  for (const side of [-1, 1]) {
    // Heights come from just inside the wall, so it never hangs over a drop
    const wallPoint = (z) => {
      const inner = trailPoint(z, side * (wallOffset - 0.25));
      return trailPoint(z, side * (wallOffset + 0.2)).setY(heightAt(inner.x, inner.z));
    };
    for (let i = 0; i < segments; i++) addWall(wallPoint(zAt(i)), wallPoint(zAt(i + 1)), onLedge ? 1 : 3);
    if (onLedge) continue;
    for (let i = 0; i < 3; i++) {
      const wing = (step) => {
        const point = trailPoint(from - 0.8 - step * 0.7, side * (wallOffset + 0.2 + step * 2));
        return point.setY(heightAt(point.x, point.z));
      };
      addWall(wing(i), wing(i + 1), 3);
    }
  }

  const count = Math.round((to - from) * wallOffset * 5);
  for (let i = 0; i < count; i++) {
    const spot = trailPoint(from + 0.2 + rand() * (to - from - 0.4), (rand() * 2 - 1) * (wallOffset - 0.2));
    spot.y = heightAt(spot.x, spot.z) + 0.18 + rand() * 0.03;
    const yaw = rand() * Math.PI;
    if (i % 3 === 0) add('twig', spot, [0.05 + rand() * 0.05, 0.06, 0.4 + rand() * 0.7], yaw, (rand() - 0.5) * 0.3, pick(WOOD_COLORS));
    else add('chip', spot, [0.05 + rand() * 0.1, 0.035, 0.1 + rand() * 0.2], yaw, (rand() - 0.5) * 0.5, pick(CHIP_COLORS));
  }

  const meshes = [
    [parts.log, logGeometry],
    [parts.chip, chipGeometry],
    [parts.twig, twigGeometry],
  ].map(([list, geometry]) => {
    const mesh = new THREE.InstancedMesh(geometry, woodMaterial, list.length);
    list.forEach((item, index) => {
      mesh.setMatrixAt(index, item.matrix);
      mesh.setColorAt(index, new THREE.Color(item.color));
    });
    mesh.castShadow = geometry === logGeometry;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
  return { meshes, walls };
}

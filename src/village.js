import * as THREE from 'three';

const WALL_COLORS = [0xb08a5b, 0xc7b08a, 0x8fa58a, 0xa9b7bd, 0xc98f6b];
const ROOF_COLORS = [0x8c3b2a, 0x6d4a3a, 0x7a7f84, 0x9c5a33];
const WOOD = 0x5d4430;

const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
const roofGeometry = new THREE.ExtrudeGeometry(
  new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]),
  { depth: 1, bevelEnabled: false }
).translate(0, 0, -0.5);
const hayGeometry = new THREE.ConeGeometry(0.5, 1, 9);
const material = new THREE.MeshStandardMaterial({ roughness: 0.92 });
const glowMaterial = new THREE.MeshStandardMaterial({ color: 0xffd58a, emissive: 0xffa53d, emissiveIntensity: 0.75 });

/**
 * Stilt houses, fences and haystacks beside the trail, drawn with a few instanced meshes.
 * Returns the meshes, plus house spots for collisions and tree clearing.
 */
export function createVillage({ from, to, side }, { place, rand }) {
  const parts = { box: [], roof: [], hay: [], glow: [] };
  const houses = [];
  const anchor = new THREE.Object3D();
  const piece = new THREE.Object3D();
  anchor.add(piece);

  const add = (kind, [x, y, z], [width, height, depth], color, turn = 0) => {
    piece.position.set(x, y, z);
    piece.scale.set(width, height, depth);
    piece.rotation.y = turn;
    anchor.updateMatrixWorld(true);
    parts[kind].push({ matrix: piece.matrixWorld.clone(), color });
  };

  for (let z = from; z <= to; z += 9) {
    const width = 4.4 + rand() * 1.2;
    const depth = 3.8 + rand() * 0.8;
    const spot = place(z, side, 5.6 + rand() * 1.5);
    const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => [a * (depth / 2 - 0.2), b * (width / 2 - 0.2)]));
    anchor.position.set(spot.x, 0, spot.z);
    // Local x points toward the trail
    anchor.rotation.y = spot.heading + (side > 0 ? Math.PI : 0);
    anchor.updateMatrixWorld(true);
    const grounds = corners.map(([x, cornerZ]) => {
      const corner = new THREE.Vector3(x, 0, cornerZ).applyMatrix4(anchor.matrixWorld);
      return spot.heightAt(corner.x, corner.z);
    });
    const floor = Math.max(...grounds) + 0.6;
    const wall = WALL_COLORS[Math.floor(rand() * WALL_COLORS.length)];
    const front = depth / 2;

    corners.forEach(([x, cornerZ], index) => {
      const height = floor - grounds[index] + 0.4;
      add('box', [x, floor - height / 2, cornerZ], [0.22, height, 0.22], WOOD);
    });
    add('box', [0.45, floor, 0], [depth + 1.1, 0.16, width + 0.3], WOOD);
    add('box', [0, floor + 1.2, 0], [depth, 2.3, width], wall);
    add('roof', [0.25, floor + 2.3, 0], [depth + 1.9, 1.7, width + 1], ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)]);
    add('box', [front, floor + 0.95, 0], [0.1, 1.75, 0.85], 0x49321f);
    for (const end of [-1, 1]) {
      add('glow', [front, floor + 1.35, end * width * 0.32], [0.08, 0.7, 0.7], 0xffffff);
      add('box', [front + 0.9, floor + 1.15, end * width * 0.46], [0.1, 2.2, 0.1], WOOD);
    }
    const stepGround = floor - Math.min(...grounds);
    add('box', [front + 1.2, floor - stepGround / 2, 0], [0.5, stepGround, 1], 0x6f5238);

    if (rand() < 0.7) {
      const hay = new THREE.Vector3(0, 0, width / 2 + 1.7).applyMatrix4(anchor.matrixWorld);
      add('hay', [0, spot.heightAt(hay.x, hay.z) + 0.8, width / 2 + 1.7], [1.9, 1.9, 1.9], 0xc9a24b);
    }
    houses.push({ x: spot.x, z: spot.z, y: floor + 1, heading: anchor.rotation.y, half: [depth / 2, 1.8, width / 2] });
  }

  // Fence between the yards and the trail
  for (let z = from - 3; z <= to + 3; z += 1.5) {
    const post = place(z, side, 1.3);
    const ground = post.heightAt(post.x, post.z);
    anchor.position.set(post.x, 0, post.z);
    anchor.rotation.y = post.heading;
    add('box', [0, ground + 0.4, 0], [0.12, 1, 0.12], 0x7a5c3e);
    add('box', [0, ground + 0.65, 0.75], [0.06, 0.1, 1.5], 0x8b6b49);
  }

  const kinds = [
    [parts.box, boxGeometry, material],
    [parts.roof, roofGeometry, material],
    [parts.hay, hayGeometry, material],
    [parts.glow, boxGeometry, glowMaterial],
  ];
  const meshes = kinds.filter(([list]) => list.length).map(([list, geometry, look]) => {
    const mesh = new THREE.InstancedMesh(geometry, look, list.length);
    list.forEach((item, index) => {
      mesh.setMatrixAt(index, item.matrix);
      mesh.setColorAt(index, new THREE.Color(item.color));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
  return { meshes, houses };
}

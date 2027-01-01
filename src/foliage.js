import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { renderer } from './scene.js';
import { addSnow, createRandom, getBarkTexture, patchShader } from './materials.js';

export const windTime = { value: 0 };
export const updateWind = (dt) => {
  windTime.value += dt;
};

/** Canvas drawing whose see-through pixels keep a leaf color, so edges don't turn dark at a distance */
function paintLeaves(width, height, edge, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  draw(context);
  const { data } = context.getImageData(0, 0, width, height);
  const pixels = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = ((height - 1 - y) * width + x) * 4;
      const solid = data[from + 3] > 40;
      for (let c = 0; c < 3; c++) pixels[to + c] = solid ? data[from + c] : edge[c];
      pixels[to + 3] = data[from + 3];
    }
  }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const green = (random, [r, g, b], spread = 0.3) => {
  const light = 1 - spread / 2 + random() * spread;
  return `rgb(${Math.round(r * light)}, ${Math.round(g * light)}, ${Math.round(b * light)})`;
};

/** One pine bough: the stem runs from left to right with needled twigs on both sides */
function createPineTexture() {
  const random = createRandom(11);
  return paintLeaves(256, 128, [60, 88, 48], (context) => {
    context.lineCap = 'round';
    const needles = (x, y, angle, length) => {
      for (let t = 0; t < length; t += 2.6) {
        const px = x + Math.cos(angle) * t;
        const py = y + Math.sin(angle) * t;
        for (const side of [-1, 1]) {
          const lean = angle + side * (0.55 + random() * 0.5);
          const reach = 6 + random() * 5;
          context.strokeStyle = green(random, [78, 100, 62], 0.65);
          context.lineWidth = 1.5;
          context.beginPath();
          context.moveTo(px, py);
          context.lineTo(px + Math.cos(lean) * reach, py + Math.sin(lean) * reach);
          context.stroke();
        }
      }
    };
    context.strokeStyle = 'rgb(84, 64, 44)';
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(0, 64);
    context.lineTo(236, 64);
    context.stroke();
    for (let x = 6; x < 226; x += 15) {
      // Widest near the trunk, then tapering to a point
      const length = Math.min(30 + x * 0.7, 52 * (1 - x / 250) ** 0.8 + 4);
      for (const side of [-1, 1]) needles(x, 64, side * (0.85 + random() * 0.25), length);
    }
    needles(10, 64, 0, 236);
  });
}

/** A rounded spray of broad leaves */
function createLeafTexture() {
  const random = createRandom(23);
  return paintLeaves(128, 128, [84, 104, 52], (context) => {
    for (let i = 0; i < 170; i++) {
      const angle = random() * Math.PI * 2;
      const reach = Math.sqrt(random()) * 52;
      context.save();
      context.translate(64 + Math.cos(angle) * reach, 64 + Math.sin(angle) * reach);
      context.rotate(angle + (random() - 0.5) * 1.6);
      context.fillStyle = green(random, [98, 114, 66], 0.65);
      context.beginPath();
      context.ellipse(0, 0, 7.5, 3.6, 0, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
  });
}

/** A tuft of thin grass, nearly white so the map's grass color tints it */
function createGrassTexture() {
  const random = createRandom(37);
  return paintLeaves(128, 128, [205, 215, 185], (context) => {
    for (let i = 0; i < 46; i++) {
      const x = 16 + random() * 96;
      const lean = (x - 64) * 0.5 + (random() - 0.5) * 42;
      const top = 128 - (48 + random() * 76);
      const wide = 1.8 + random() * 1.8;
      const shade = context.createLinearGradient(0, 128, 0, top);
      const light = 0.8 + random() * 0.2;
      shade.addColorStop(0, `rgb(${120 * light}, ${125 * light}, ${100 * light})`);
      shade.addColorStop(1, `rgb(${226 * light}, ${222 * light}, ${190 * light})`);
      context.fillStyle = shade;
      context.beginPath();
      context.moveTo(x - wide, 128);
      context.quadraticCurveTo(x - wide * 0.6 + lean * 0.2, (128 + top) / 2, x + lean, top);
      context.quadraticCurveTo(x + wide * 1.2 + lean * 0.2, (128 + top) / 2, x + wide, 128);
      context.fill();
    }
  });
}

/** Lets the wind move a plant more the higher it gets; `reach` is meters per meter squared */
function addWind(material, reach) {
  const strength = { value: reach };
  patchShader(material, 'wind', (shader) => {
    shader.uniforms.windTime = windTime;
    shader.uniforms.windReach = strength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float windTime;\nuniform float windReach;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float windPhase = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
          float gust = sin(windTime * 1.3 + windPhase) + 0.45 * sin(windTime * 3.1 + windPhase * 2.0 + position.x * 2.0);
          transformed.xz += vec2(0.8, 0.5) * gust * windReach * position.y * position.y;
        #endif`
      );
  });
}

/**
 * Flat cards carry the normals of the whole crown, and both their sides must use them.
 * Leaves between `near` and `far` meters from the lens thin out, so they never hide the car.
 */
function useCrownShading(material, [near, far]) {
  const clear = { value: new THREE.Vector2(near, far) };
  patchShader(material, 'crown', (shader) => {
    shader.uniforms.clearRange = clear;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec2 clearRange;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace(
        '#include <alphatest_fragment>',
        'diffuseColor.a *= smoothstep(clearRange.x, clearRange.y, length(vViewPosition));\n#include <alphatest_fragment>'
      );
  });
}

function createLeafMaterial(map, { wind = 0, snow = [0.75, 0.1, 0.8], clear = [4, 9] } = {}) {
  const material = new THREE.MeshLambertMaterial({
    map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.38, alphaToCoverage: true,
  });
  if (wind) addWind(material, wind);
  useCrownShading(material, clear);
  addSnow(material, ...snow);
  return material;
}

/** Collects quads given as four corners, base left, base right, tip right, tip left */
function createCards() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  return {
    add(corners, uv, normalAt, shadeAt) {
      const start = positions.length / 3;
      corners.forEach((corner, i) => {
        const normal = normalAt(corner);
        const shade = shadeAt(corner);
        positions.push(corner.x, corner.y, corner.z);
        normals.push(normal.x, normal.y, normal.z);
        uvs.push(...uv[i]);
        colors.push(shade, shade, shade);
      });
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    },
    build() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.setIndex(indices);
      return geometry;
    },
  };
}

/** Tapered, slightly crooked wood from one point to another */
function createLimb(from, to, startRadius, endRadius, sides, color, flare = 0) {
  const length = from.distanceTo(to);
  const geometry = new THREE.CylinderGeometry(endRadius, startRadius, length, sides, 4, true);
  const { position, uv } = geometry.attributes;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i) / length + 0.5;
    const spread = 1 + flare * Math.max(0, 1 - t * 6);
    const bend = Math.sin(t * Math.PI) * length * 0.018;
    position.setXYZ(i, position.getX(i) * spread + bend, position.getY(i), position.getZ(i) * spread - bend * 0.6);
    uv.setXY(i, uv.getX(i) * 2, (t * length) / 1.6);
    const shade = 0.75 + 0.25 * Math.min(1, t * 3);
    colors.push(color.r * shade, color.g * shade, color.b * shade);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize())
  );
  geometry.translate(...from.clone().add(to).multiplyScalar(0.5));
  geometry.computeVertexNormals();
  return geometry;
}

const vec = (x, y, z) => new THREE.Vector3(x, y, z);

function createPine(seed, { rings, height, reach }) {
  const random = createRandom(seed);
  const cards = createCards();
  const bottom = 1.75;
  const normalAt = (point) => vec(point.x, 0.55 * Math.hypot(point.x, point.z) + 0.35, point.z).normalize();
  for (let ring = 0; ring < rings; ring++) {
    const t = ring / (rings - 1);
    const level = bottom + (height - 0.9 - bottom) * t;
    const length = reach * (1 - t) ** 0.85 + 0.45;
    const boughs = t > 0.75 ? 4 : 5;
    const spin = random() * 6.28;
    for (let n = 0; n < boughs; n++) {
      const angle = spin + ((n + random() * 0.45) / boughs) * Math.PI * 2;
      const size = length * (0.82 + random() * 0.3);
      const out = vec(Math.cos(angle), 0, Math.sin(angle));
      const across = vec(-out.z, 0, out.x);
      const root = vec(0, level + random() * 0.3, 0);
      const tip = root.clone().addScaledVector(out, size);
      // Low boughs hang, high ones point up
      tip.y += size * (-0.42 + 0.75 * t);
      const shadeAt = (point) => (0.5 + 0.5 * Math.min(1, Math.hypot(point.x, point.z) / (length * 0.8))) * (0.82 + 0.18 * t);
      // Two halves folded along the stem look full from every side
      for (const side of [-1, 1]) {
        const wing = across.clone().multiplyScalar(side * size * 0.42).add(vec(0, -size * 0.3, 0));
        cards.add(
          [root, root.clone().add(wing), tip.clone().add(wing), tip],
          [[0, 0.5], [0, side > 0 ? 1 : 0], [1, side > 0 ? 1 : 0], [1, 0.5]],
          normalAt,
          shadeAt
        );
      }
    }
  }
  for (const angle of [0.4, 0.4 + Math.PI / 2]) {
    const wide = vec(Math.cos(angle) * 0.36, 0, Math.sin(angle) * 0.36);
    const base = vec(0, height - 1.5, 0);
    const top = vec(0, height, 0);
    cards.add(
      [base.clone().sub(wide), base.clone().add(wide), top.clone().add(wide), top.clone().sub(wide)],
      [[0, 0], [0, 1], [1, 1], [1, 0]],
      normalAt,
      () => 1
    );
  }
  const trunk = createLimb(vec(0, -0.25, 0), vec(0, height - 0.7, 0), 0.34, 0.05, 7, new THREE.Color(0x77604a), 0.45);
  // Height and half width, both from 0 to 1, of the shape seen from afar
  const outline = [[0, 0.3], [0.1, 0.3], [0.1, 1], [0.3, 1], [1, 0.16]];
  return { trunk, leaves: cards.build(), height, outline, color: new THREE.Color(0x3c5830) };
}

function createBroadTree(seed, { clusters, center, wide, tall }) {
  const random = createRandom(seed);
  const cards = createCards();
  const bark = new THREE.Color(0x7d6a55);
  const fork = vec(0.1, 2.3, 0);
  const limbs = [createLimb(vec(0, -0.25, 0), fork, 0.38, 0.24, 7, bark, 0.5)];
  const normalAt = (point) => vec(point.x, (point.y - center) * 1.1 + 0.7, point.z).normalize();
  for (let i = 0; i < clusters; i++) {
    // Golden-angle spread fills the crown evenly
    const up = 1 - ((i + 0.5) / clusters) * 1.55;
    const ring = Math.sqrt(Math.max(0, 1 - up * up));
    const angle = i * 2.4 + random() * 0.5;
    const fill = 0.62 + random() * 0.3;
    const spot = vec(Math.cos(angle) * ring * wide * fill, center + up * tall * fill, Math.sin(angle) * ring * wide * fill);
    if (i % 3 === 1) limbs.push(createLimb(fork, spot, 0.15, 0.04, 5, bark));
    const size = 0.85 + random() * 0.4;
    const shadeAt = (point) => 0.5 + 0.5 * Math.min(1, Math.hypot(point.x / wide, (point.y - center + tall * 0.5) / (tall * 1.5), point.z / wide));
    const spin = random() * Math.PI;
    for (let n = 0; n < 3; n++) {
      const turn = spin + (n * Math.PI) / 3;
      const a = vec(Math.cos(turn), (random() - 0.5) * 0.7, Math.sin(turn)).normalize().multiplyScalar(size);
      const b = vec((random() - 0.5) * 0.9, 1, (random() - 0.5) * 0.9).normalize().multiplyScalar(size);
      const corner = (x, y) => spot.clone().addScaledVector(a, x).addScaledVector(b, y);
      cards.add([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], [[0, 0], [1, 0], [1, 1], [0, 1]], normalAt, shadeAt);
    }
  }
  const outline = [[0, 0.3], [0.28, 0.3], [0.28, 1], [0.8, 1], [1, 0.6]];
  return { trunk: mergeGeometries(limbs), leaves: cards.build(), height: center + tall + 1.1, outline, color: new THREE.Color(0x55682f) };
}

/** Turns an upright card around its stem toward the camera, whatever way the instance is turned */
function faceCamera(material) {
  patchShader(material, 'billboard', (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 toLens = cameraPosition.xz - instanceMatrix[3].xz;
        vec3 cardSide = normalize(vec3(toLens.y, 0.0, -toLens.x));
        transformed.xz = vec2(dot(instanceMatrix[0].xyz, cardSide), dot(instanceMatrix[2].xyz, cardSide))
          / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz) * length(instanceMatrix[0].xyz) * position.x;
      #endif`
    );
  });
}

/** Photographs a tree once, so each distant copy is a single picture that faces the camera */
function createDistantTree({ trunk, leaves, height, color, outline }, leafMap) {
  leaves.computeBoundingBox();
  const { min, max } = leaves.boundingBox;
  const half = Math.max(-min.x, max.x, -min.z, max.z);
  const target = new THREE.WebGLRenderTarget(128, 256, {
    colorSpace: THREE.SRGBColorSpace,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const studio = new THREE.Scene();
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 4, height * 4).translate(0, 0, -half * 2),
    new THREE.MeshBasicMaterial({ color, opacity: 0, transparent: true, blending: THREE.NoBlending, depthWrite: false })
  );
  const wood = new THREE.MeshBasicMaterial({ map: getBarkTexture(), vertexColors: true });
  const leaf = new THREE.MeshBasicMaterial({ map: leafMap, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.3 });
  studio.add(backdrop, new THREE.Mesh(trunk, wood), new THREE.Mesh(leaves, leaf));
  const lens = new THREE.OrthographicCamera(-half, half, height, 0, 0.1, half * 6);
  lens.position.z = half * 2;
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(studio, lens);
  renderer.setRenderTarget(before);
  backdrop.geometry.dispose();
  for (const material of [backdrop.material, wood, leaf]) material.dispose();

  const cards = createCards();
  for (const side of [vec(half, 0, 0), vec(0, 0, half)]) {
    const top = vec(0, height, 0);
    cards.add(
      [side.clone().negate(), side.clone(), side.clone().add(top), side.clone().negate().add(top)],
      [[0, 0], [1, 0], [1, 1], [0, 1]],
      (point) => vec(point.x * 0.5, half * 0.6, point.z * 0.5).normalize(),
      () => 1
    );
  }
  // Cut close to the silhouette, since empty corners cost as much as leaves
  const picture = createCards();
  for (let i = 0; i < outline.length - 1; i++) {
    const [low, lowWide] = outline[i];
    const [high, highWide] = outline[i + 1];
    if (high === low) continue;
    const spots = [[-lowWide, low], [lowWide, low], [highWide, high], [-highWide, high]];
    picture.add(
      spots.map(([x, y]) => vec(x * half, y * height, 0)),
      spots.map(([x, y]) => [x * 0.5 + 0.5, y]),
      () => vec(0, 1, 0),
      // Lit from above all over, so darker than a real crown with its shaded sides
      () => 0.7
    );
  }
  const material = createLeafMaterial(target.texture, { snow: [0.6, 0.1, 0.8] });
  faceCamera(material);
  // Drawn only into the shadow map: two cards cast nearly the same shadow as a hundred
  const shadow = new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide, alphaTest: 0.38 });
  patchShader(shadow, 'shadow-only', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
  });
  return { geometry: picture.build(), material, shadow, shadowGeometry: cards.build() };
}

function createForest(shapes, leafMap, wind) {
  const leafMaterial = createLeafMaterial(leafMap, { wind });
  return shapes.map((shape) => ({
    trunk: shape.trunk,
    leaves: shape.leaves,
    leafMaterial,
    far: createDistantTree(shape, leafMap),
  }));
}

export const trunkMaterial = new THREE.MeshLambertMaterial({ map: getBarkTexture(), vertexColors: true });
addWind(trunkMaterial, 0.0006);

let pines = null;
let broadTrees = null;

/** Tree models with their base at the origin; each has a near version and a cheap far one */
export function getTreeModels(isPine) {
  if (isPine) {
    pines ??= createForest(
      [
        createPine(3, { rings: 8, height: 7.6, reach: 1.95 }),
        createPine(8, { rings: 7, height: 6.7, reach: 1.7 }),
      ],
      createPineTexture(),
      0.0006
    );
    return pines;
  }
  broadTrees ??= createForest(
    [
      createBroadTree(5, { clusters: 17, center: 4.5, wide: 2.3, tall: 1.5 }),
      createBroadTree(14, { clusters: 14, center: 4.9, wide: 1.8, tall: 1.9 }),
    ],
    createLeafTexture(),
    0.0009
  );
  return broadTrees;
}

/** Three crossed cards, one meter tall, for one tuft of grass */
export const grassGeometry = (() => {
  const cards = createCards();
  for (let n = 0; n < 3; n++) {
    const angle = (n * Math.PI) / 3;
    const side = vec(Math.cos(angle) * 0.6, 0, Math.sin(angle) * 0.6);
    const top = vec(0, 1, 0);
    cards.add(
      [side.clone().negate(), side.clone(), side.clone().add(top), side.clone().negate().add(top)],
      [[0, 0], [1, 0], [1, 1], [0, 1]],
      () => vec(0, 1, 0),
      (point) => (point.y > 0.5 ? 1 : 0.7)
    );
  }
  return cards.build();
})();
export const grassMaterial = createLeafMaterial(createGrassTexture(), { wind: 0.06, snow: [0.6, -2, -1], clear: [0.8, 2.5] });

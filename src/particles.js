import * as THREE from 'three';
import { hemiLight, particleScale, scene, sun } from './scene.js';

const MAX_PARTICLES = 320;
const STRIDE = 16;
const TEXTURE_SIZE = 64;

/** Cloudy round blob, so a handful of sprites reads as one soft cloud */
function createPuffTexture() {
  const data = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE);
  const lumps = Array.from({ length: 14 }, (_, i) => {
    const angle = i * 2.4;
    const reach = 0.46 * Math.sqrt(i / 14);
    return [Math.cos(angle) * reach, Math.sin(angle) * reach, 0.2 + ((i * 7) % 5) * 0.035];
  });
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const u = ((x + 0.5) / TEXTURE_SIZE) * 2 - 1;
      const v = ((y + 0.5) / TEXTURE_SIZE) * 2 - 1;
      const cloud = lumps.reduce((sum, [lx, ly, r]) => sum + Math.exp(-((u - lx) ** 2 + (v - ly) ** 2) / (r * r)), 0);
      const edge = Math.max(0, 1 - Math.hypot(u, v));
      data[y * TEXTURE_SIZE + x] = 255 * Math.min(1, cloud * 0.42) * Math.min(1, edge * 2.2);
    }
  }
  const texture = new THREE.DataTexture(data, TEXTURE_SIZE, TEXTURE_SIZE, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Rows are 64 bytes, so the default alignment of 4 fits
  texture.needsUpdate = true;
  return texture;
}

const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX_PARTICLES * STRIDE), STRIDE);
buffer.setUsage(THREE.DynamicDrawUsage);
const geometry = new THREE.InstancedBufferGeometry();
geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
geometry.setIndex([0, 1, 2, 0, 2, 3]);
geometry.setAttribute('origin', new THREE.InterleavedBufferAttribute(buffer, 4, 0)); // xyz, birth
geometry.setAttribute('motion', new THREE.InterleavedBufferAttribute(buffer, 4, 4)); // velocity, drag
geometry.setAttribute('tint', new THREE.InterleavedBufferAttribute(buffer, 4, 8)); // rgb, opacity
geometry.setAttribute('shape', new THREE.InterleavedBufferAttribute(buffer, 4, 12)); // life, size, growth, turn
geometry.instanceCount = MAX_PARTICLES;

const material = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    { time: { value: 0 }, light: { value: new THREE.Color() }, puff: { value: null } },
  ]),
  // The whole flight runs on the GPU; the CPU only writes a particle once, when it is born
  vertexShader: `
    attribute vec4 origin;
    attribute vec4 motion;
    attribute vec4 tint;
    attribute vec4 shape;
    uniform float time;
    varying vec2 vUv;
    varying vec4 vTint;
    #include <fog_pars_vertex>
    void main() {
      float age = time - origin.w;
      float part = shape.x > 0.0 ? age / shape.x : 1.0;
      vUv = position.xy * 0.5 + 0.5;
      vTint = vec4(0.0);
      vec4 mvPosition = vec4(0.0, 0.0, 1.0, 1.0);
      if (part >= 1.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      } else {
        float drag = max(motion.w, 0.01);
        vec3 center = origin.xyz + motion.xyz * (1.0 - exp(-drag * age)) / drag;
        mvPosition = viewMatrix * vec4(center, 1.0);
        float turn = shape.w + age * (fract(shape.w) - 0.5) * 1.4;
        float s = sin(turn);
        float c = cos(turn);
        vec2 corner = mat2(c, s, -s, c) * position.xy;
        mvPosition.xy += corner * shape.y * (1.0 + shape.z * sqrt(part));
        // Sprites right in front of the lens would cover the whole screen
        float near = smoothstep(0.8, 3.0, -mvPosition.z);
        float fade = smoothstep(0.0, 0.12, part) * (1.0 - part);
        vTint = vec4(tint.rgb * (0.9 + 0.14 * corner.y), tint.a * fade * near);
        gl_Position = near > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
      }
      #include <fog_vertex>
    }`,
  fragmentShader: `
    uniform sampler2D puff;
    uniform vec3 light;
    varying vec2 vUv;
    varying vec4 vTint;
    #include <fog_pars_fragment>
    void main() {
      gl_FragColor = vec4(vTint.rgb * light, vTint.a * texture2D(puff, vUv).r);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
  transparent: true,
  depthWrite: false,
  fog: true,
});
material.uniforms.puff.value = createPuffTexture();

const mesh = new THREE.Mesh(geometry, material);
mesh.frustumCulled = false;
mesh.renderOrder = 5;
mesh.visible = false;
scene.add(mesh);

let next = 0;
let busyUntil = 0;
const time = material.uniforms.time;

/** Adds one soft sprite; size is its starting radius in meters and growth how much wider it ends */
export function spawnPuff(position, velocity, color, { size, life, opacity, growth = 1, drag = 1.4 }) {
  // Lower graphics levels drop some sprites and make the rest a little denser
  if (Math.random() > particleScale()) return;
  buffer.array.set(
    [
      position.x, position.y, position.z, time.value,
      velocity.x, velocity.y, velocity.z, drag,
      color.r, color.g, color.b, Math.min(1, opacity * (1.3 - 0.3 * particleScale())),
      life, size, growth, Math.random() * 6.28,
    ],
    next * STRIDE
  );
  buffer.needsUpdate = true;
  next = (next + 1) % MAX_PARTICLES;
  busyUntil = Math.max(busyUntil, time.value + life);
}

const sunShare = new THREE.Color();

export function updateParticles(dt) {
  time.value += dt;
  mesh.visible = time.value < busyUntil;
  if (!mesh.visible) return;
  // Same scale as a matt surface lit by the sky and, at an angle, by the sun
  material.uniforms.light.value
    .copy(hemiLight.color)
    .multiplyScalar((hemiLight.intensity * 0.8) / Math.PI)
    .add(sunShare.copy(sun.color).multiplyScalar((sun.intensity * 0.65) / Math.PI));
}

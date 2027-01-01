import * as THREE from 'three';
import { camera, scene } from './scene.js';
import { getCloudTexture } from './materials.js';

// cover: share of the sky that is cloudy; soft: blur of the cloud edges; wind: drift speed
const CLOUDS = {
  clear: { cover: 0.42, soft: 0.2, wind: 0.5, lit: [1, 1, 1], shade: [0.7, 0.76, 0.85], strength: 0.92 },
  hot: { cover: 0.24, soft: 0.34, wind: 0.25, lit: [1, 0.98, 0.93], shade: [0.9, 0.85, 0.78], strength: 0.6 },
  rain: { cover: 0.86, soft: 0.42, wind: 1.1, lit: [0.67, 0.7, 0.73], shade: [0.38, 0.42, 0.46], strength: 0.95 },
  storm: { cover: 0.97, soft: 0.4, wind: 2.4, lit: [0.43, 0.46, 0.51], shade: [0.13, 0.15, 0.19], strength: 1 },
  snow: { cover: 0.8, soft: 0.5, wind: 0.4, lit: [0.93, 0.95, 0.97], shade: [0.7, 0.75, 0.81], strength: 0.85 },
};
const TIME_TINTS = {
  day: { lit: [1, 1, 1], shade: [1, 1, 1] },
  evening: { lit: [1, 0.8, 0.62], shade: [0.82, 0.55, 0.52] },
  night: { lit: [0.15, 0.18, 0.25], shade: [0.07, 0.085, 0.13] },
};

const uniforms = {
  noiseMap: { value: getCloudTexture() },
  unproject: { value: camera.projectionMatrixInverse },
  cameraWorld: { value: camera.matrixWorld },
  sky: { value: new THREE.Color() },
  lit: { value: new THREE.Vector3() },
  shade: { value: new THREE.Vector3() },
  // Noise level where clouds start, edge softness, strongest opacity, lightning
  look: { value: new THREE.Vector4() },
  drift: { value: new THREE.Vector2() },
};
let wind = 0.5;

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const dome = new THREE.Mesh(
  triangle,
  new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform mat4 unproject;
      uniform mat4 cameraWorld;
      varying vec3 vRay;
      void main() {
        vRay = mat3(cameraWorld) * (unproject * vec4(position.xy, 1.0, 1.0)).xyz;
        // On the far plane, so only pixels without scenery are drawn
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D noiseMap;
      uniform vec3 sky;
      uniform vec3 lit;
      uniform vec3 shade;
      uniform vec4 look;
      uniform vec2 drift;
      varying vec3 vRay;
      float clouds(vec2 at) {
        float shape = texture2D(noiseMap, at + drift).r;
        float detail = texture2D(noiseMap, at.yx * 3.1 - drift * 1.7).r;
        return shape * 0.74 + detail * 0.26;
      }
      void main() {
        vec3 ray = normalize(vRay);
        float up = max(ray.y, 0.0);
        // The horizon keeps the fog color, so far hills melt into it
        vec3 color = sky * mix(1.0, 0.8, smoothstep(0.05, 0.8, up));
        if (up > 0.015) {
          vec2 at = ray.xz / (up + 0.16) * 0.085;
          float density = clouds(at);
          float amount = smoothstep(look.x, look.x + look.y, density);
          // A second look toward the sun tells thick middles from bright rims
          float toSun = clouds(at + vec2(0.016, 0.01));
          float light = clamp(0.62 + (density - toSun) * 3.2 - (density - look.x - look.y * 0.5) * 0.9, 0.0, 1.0);
          vec3 cloud = mix(shade, lit, light) + look.w * vec3(0.5, 0.55, 0.7) * (0.3 + density);
          color = mix(color, cloud, amount * look.z * smoothstep(0.015, 0.22, up));
        }
        gl_FragColor = vec4(color, 1.0);
      }`,
    depthWrite: false,
  })
);
dome.frustumCulled = false;
// After all solid scenery, before smoke, rain and water
dome.renderOrder = 50;
scene.add(dome);

/** Clouds for a weather preset such as 'rain-evening' */
export function setClouds(kind, time) {
  const cloud = CLOUDS[kind] ?? CLOUDS.clear;
  const tint = TIME_TINTS[time] ?? TIME_TINTS.day;
  uniforms.lit.value.fromArray(cloud.lit.map((value, i) => value * tint.lit[i]));
  uniforms.shade.value.fromArray(cloud.shade.map((value, i) => value * tint.shade[i]));
  // The noise is spread evenly from about 0.25 to 0.75
  uniforms.look.value.set(0.76 - cloud.cover * 0.56, cloud.soft * 0.5, cloud.strength, 0);
  wind = cloud.wind;
}

/** Moves the clouds; flash, 0 to 1, lights them up from inside */
export function updateSky(dt, flash) {
  const { drift, look, sky } = uniforms;
  drift.value.x = (drift.value.x + wind * 0.0022 * dt) % 1;
  drift.value.y = (drift.value.y + wind * 0.0013 * dt) % 1;
  look.value.w = flash;
  // The clear color isn't tone mapped, so neither is the dome
  scene.background.getRGB(sky.value, THREE.SRGBColorSpace);
}

setClouds('clear', 'day');

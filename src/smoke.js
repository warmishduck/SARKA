// The "demon cat" look: a black skinned creature made of smoke. Three layers, all driven by one
// clock and all cheap enough for a phone:
//   1. the body's own material dissolves into wisps towards the paws,
//   2. a few inflated copies of the skinned mesh ("shells") share the skeleton and add
//      ragged, drifting smoke on top of the fur,
//   3. a small cloud of soft black puffs rises off the body.
// No textures: the noise is computed in the shaders.
import * as THREE from 'three'

const SHELLS = [
  {inflate: 0.018, alpha: 0.75, cut: 0.34, freq: 5.0, rise: 0.35},
  {inflate: 0.050, alpha: 0.60, cut: 0.42, freq: 4.0, rise: 0.50},
  {inflate: 0.095, alpha: 0.50, cut: 0.50, freq: 3.0, rise: 0.65},
]
const PUFFS = 130
const PUFF_RISE = 0.55        // how far a puff climbs in its life, as a share of the model's height
const PUFF_SECONDS = 2.6
const SMOKE_COLOR = new THREE.Color(0x07050c)
const FEET_FADE = 0.22        // the lowest share of the height where the body dissolves into smoke

const NOISE_GLSL = `
float sHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float sNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float sFbm(vec3 p) {
  return 0.55 * sNoise(p) + 0.30 * sNoise(p * 2.1) + 0.15 * sNoise(p * 4.3);
}
`

/**
 * Adds a vertex hook to a skinned-mesh material: before skinning, the vertex is pushed out along
 * its rest normal by a drifting amount, and its rest position is passed on as `vRest`.
 *
 * @param {THREE.Shader} shader - The shader from `onBeforeCompile`.
 * @param {Object<string, {value: *}>} uniforms - Shared uniforms to expose to both shaders.
 * @param {string} displace - GLSL statement(s) run in `begin_vertex` after `transformed` is set.
 */
const patchVertex = (shader, uniforms, displace) => {
  Object.assign(shader.uniforms, uniforms)
  shader.vertexShader = shader.vertexShader
    .replace('void main() {', `uniform float uTime;\nuniform float uInflate;\nvarying vec3 vRest;\n${NOISE_GLSL}\nvoid main() {`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${displace}\nvRest = position;`)
}

/**
 * Makes the body material dissolve into wisps towards the paws.
 *
 * @param {THREE.Material} material - A glTF material of the creature.
 * @param {Object<string, {value: *}>} uniforms - The shared uniforms (uTime, uMinY, uHeight).
 */
const dissolveFeet = (material, uniforms) => {
  material.transparent = true
  material.onBeforeCompile = (shader) => {
    patchVertex(shader, uniforms, '')
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uTime;\nuniform float uMinY;\nuniform float uHeight;\nvarying vec3 vRest;\n${NOISE_GLSL}\nvoid main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float low = clamp((vRest.y - uMinY) / (uHeight * ${FEET_FADE.toFixed(2)}), 0.0, 1.0);
        float wisp = sFbm(vRest * 6.0 + vec3(0.0, -uTime * 0.8, 0.0));
        float gone = (1.0 - low) * 0.6;
        diffuseColor.a *= smoothstep(gone - 0.1, gone + 0.1, wisp);`)
  }
  material.customProgramCacheKey = () => 'smoke-body'
  material.needsUpdate = true
}

/**
 * One shell: the skinned mesh drawn again, a little bigger, as drifting ragged black smoke.
 *
 * @param {THREE.SkinnedMesh} mesh - The body mesh to copy.
 * @param {typeof SHELLS[number]} layer - Its settings.
 * @param {{uTime: {value: number}, uMinY: {value: number}, uHeight: {value: number}}} clock - Shared uniforms.
 * @param {number} meshHeight - The mesh's rest height in its own space, which `inflate` is a share of.
 * @returns {THREE.SkinnedMesh}
 */
const makeShell = (mesh, layer, clock, meshHeight) => {
  const uniforms = {
    ...clock,
    uInflate: {value: layer.inflate * meshHeight},
    uAlpha: {value: layer.alpha},
    uCut: {value: layer.cut},
    uFreq: {value: layer.freq / meshHeight},
    uRise: {value: layer.rise},
  }
  const material = new THREE.MeshBasicMaterial({color: SMOKE_COLOR, transparent: true, depthWrite: false})
  material.onBeforeCompile = (shader) => {
    patchVertex(shader, uniforms, `
      float push = 0.55 + 0.9 * sNoise(position * (3.0 / ${meshHeight.toFixed(3)}) + vec3(0.0, -uTime * 0.6, 0.0));
      transformed += normalize(normal) * uInflate * push;
      transformed.y += uInflate * 1.2 * sNoise(position * (5.0 / ${meshHeight.toFixed(3)}) + vec3(7.0, -uTime * 0.9, 3.0));`)
    // Faded out where the shell turns edge-on to the camera: a hard silhouette edge showed the
    // low-poly facets as a grey outline on a light floor.
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying float vFacing;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vFacing = abs(dot(normalize(normalMatrix * objectNormal), normalize(-mvPosition.xyz)));`)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uTime;\nuniform float uMinY;\nuniform float uHeight;\nuniform float uAlpha;\nuniform float uCut;\nuniform float uFreq;\nuniform float uRise;\nvarying vec3 vRest;\nvarying float vFacing;\n${NOISE_GLSL}\nvoid main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float n = sFbm(vRest * uFreq + vec3(0.0, -uTime * uRise, 0.0));
        float low = clamp((vRest.y - uMinY) / (uHeight * ${FEET_FADE.toFixed(2)}), 0.0, 1.0);
        diffuseColor.a = uAlpha * smoothstep(uCut, uCut + 0.22, n) * mix(1.6, 1.0, low) * smoothstep(0.05, 0.6, vFacing);`)
  }
  material.customProgramCacheKey = () => `smoke-shell`
  const shell = new THREE.SkinnedMesh(mesh.geometry, material)
  shell.bind(mesh.skeleton, mesh.bindMatrix)
  shell.frustumCulled = false
  shell.renderOrder = 2
  return shell
}

/**
 * A cloud of soft black puffs that rise off the body and fade, all animated in the vertex shader.
 *
 * @param {THREE.Box3} box - The model's box in its own space; the puffs start inside it.
 * @param {{uTime: {value: number}}} clock - Shared uniforms.
 * @returns {{points: THREE.Points, setViewHeight: (px: number) => void}}
 */
const makePuffs = (box, clock) => {
  const size = box.getSize(new THREE.Vector3())
  const centre = box.getCenter(new THREE.Vector3())
  const start = new Float32Array(PUFFS * 3)
  const seed = new Float32Array(PUFFS * 2)
  for (let i = 0; i < PUFFS; i++) {
    start[i * 3] = centre.x + (Math.random() - 0.5) * size.x * 0.9
    start[i * 3 + 1] = box.min.y + size.y * (0.08 + Math.random() * 0.45)
    start[i * 3 + 2] = centre.z + (Math.random() - 0.5) * size.z * 0.8
    seed[i * 2] = Math.random()
    seed[i * 2 + 1] = Math.random()
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(start, 3))
  geometry.setAttribute('seed', new THREE.BufferAttribute(seed, 2))
  const uniforms = {
    ...clock,
    uRise: {value: size.y * PUFF_RISE},
    uSize: {value: size.y * 0.2},
    uViewHeight: {value: 800},
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float uTime;
      uniform float uRise;
      uniform float uSize;
      uniform float uViewHeight;
      attribute vec2 seed;
      varying float vLife;
      void main() {
        float life = fract(uTime / ${PUFF_SECONDS.toFixed(1)} + seed.x);
        vec3 p = position;
        p.y += life * uRise;
        p.x += sin(uTime * 0.9 + seed.y * 6.283) * uSize * 0.8 * life;
        p.z += cos(uTime * 0.7 + seed.x * 6.283) * uSize * 0.8 * life;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float worldSize = uSize * (0.6 + life) * length(modelViewMatrix[0].xyz);
        gl_PointSize = worldSize * projectionMatrix[1][1] * uViewHeight * 0.5 / -mv.z;
        vLife = life;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vLife;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float soft = smoothstep(1.0, 0.1, d);
        gl_FragColor = vec4(0.02, 0.015, 0.035, soft * soft * sin(3.14159 * vLife) * 0.7);
      }`,
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = 3
  return {points, setViewHeight: (px) => { uniforms.uViewHeight.value = px }}
}

/**
 * Turns a loaded black skinned model into smoke: dissolving paws, drifting shells and rising puffs.
 *
 * @param {THREE.Object3D} model - The loaded glTF scene, not yet scaled (its own space).
 * @param {THREE.Box3} box - Its measured box in that space.
 * @returns {{update: (t: number) => void}} Call `update` every frame with the total time in seconds.
 */
export const createSmoke = (model, box) => {
  const height = box.max.y - box.min.y
  const clock = {
    uTime: {value: 0},
    uMinY: {value: box.min.y},
    uHeight: {value: height},
  }
  const bodies = []
  model.traverse((node) => {
    if (node.isSkinnedMesh && node.material.color.getHSL({}).l >= 0.15) {
      // Drawn after the smoke, so the eyes glow through it.
      node.material.transparent = true
      node.material.emissive = node.material.color.clone()
      node.material.emissiveIntensity = 0.6
      node.renderOrder = 5
    }
    // Only the dark parts turn to smoke; the bright eye mesh stays as it is, so it keeps glowing.
    if (node.isSkinnedMesh && node.material.color.getHSL({}).l < 0.15) {
      bodies.push(node)
    }
  })
  bodies.forEach((mesh) => {
    ;[].concat(mesh.material).forEach((material) => dissolveFeet(material, clock))
    mesh.geometry.computeBoundingBox()
    const meshHeight = mesh.geometry.boundingBox.getSize(new THREE.Vector3()).y
    SHELLS.forEach((layer) => {
      const shell = makeShell(mesh, layer, clock, meshHeight)
      mesh.parent.add(shell)
      shell.position.copy(mesh.position)
      shell.quaternion.copy(mesh.quaternion)
      shell.scale.copy(mesh.scale)
    })
  })
  const puffs = makePuffs(box, clock)
  model.add(puffs.points)
  return {
    update(t) {
      clock.uTime.value = t
      puffs.setViewHeight(window.innerHeight * window.devicePixelRatio)
    },
  }
}

/**
 * The dandelion: a tapered stem, a small knobbly receptacle with drooping
 * bracts, and two InstancedMeshes holding every seed — a golden beak (stalk)
 * and a fan of pappus filaments.
 *
 * Coordinates: the seed head is centred at the origin of the `content` group;
 * the stem drops to -STEM_LENGTH. The whole plant is nested in a sway pivot at
 * the stem base so wind arcs the stem instead of spinning the head in place.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createBeakGeometry,
  createSeedGeometry,
  mulberry32,
} from './seedGeometry';
import { createHeadHaze } from './haze';
import { createTaperedTube } from './geometry';
import { ReleaseScheduler } from './release';
import { SeedCloud } from './seedSystem';

export interface DandelionOptions {
  seedCount: number;
  hairCount: number;
  hairSegments: number;
  seed?: number;
}

export interface SeedPlacement {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: number;
  phase: number;
  shake: number;
  /** Cumulative breath exposure required before this seed lets go. */
  threshold: number;
  released: boolean;
}

export const STEM_LENGTH = 0.32;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_BLOW = new THREE.Vector3(0, 0, -1);

export class Dandelion {
  readonly root = new THREE.Group();
  readonly sway = new THREE.Group();
  readonly content = new THREE.Group();
  readonly head = new THREE.Group();
  readonly beakMesh: THREE.InstancedMesh;
  readonly pappusMesh: THREE.InstancedMesh;
  readonly placements: SeedPlacement[] = [];
  readonly cloud: SeedCloud;

  private readonly rng: () => number;
  private readonly matrix = new THREE.Matrix4();
  private readonly shiverQuat = new THREE.Quaternion();
  private readonly finalQuat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly headWorld = new THREE.Vector3();
  private readonly haze: THREE.Sprite;
  private readonly scheduler: ReleaseScheduler;
  private readonly color = new THREE.Color();

  constructor({ seedCount, hairCount, hairSegments, seed = 1 }: DandelionOptions) {
    this.rng = mulberry32(seed);

    this.root.add(this.sway);
    this.sway.position.y = -STEM_LENGTH;
    this.content.position.y = STEM_LENGTH;
    this.sway.add(this.content);

    this.content.add(this.head);

    const stem = buildStem();
    this.content.add(stem);

    const receptacle = buildReceptacle();
    this.content.add(receptacle);

    // Unlit straw gold: a stalk that reads as a warm line even when the head
    // is backlit. Vertex colours darken its base; instance colours vary it.
    const beakGeometry = createBeakGeometry();
    const beakMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this.beakMesh = new THREE.InstancedMesh(beakGeometry, beakMaterial, seedCount);
    this.beakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beakMesh.frustumCulled = false;
    this.head.add(this.beakMesh);

    const seedGeometry = createSeedGeometry({ hairs: hairCount, segments: hairSegments, seed });
    const seedMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      emissive: new THREE.Color(0x100c07),
      emissiveIntensity: 0.1,
    });
    addHairScattering(seedMaterial);

    // Freed seeds are further from the lens and should feel more translucent
    // than the dense head. A clone keeps their own alpha without touching the
    // attached pappus.
    const freeMaterial = seedMaterial.clone();
    addHairScattering(freeMaterial);
    freeMaterial.opacity = 0.72;

    this.pappusMesh = new THREE.InstancedMesh(seedGeometry, seedMaterial, seedCount);
    this.pappusMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pappusMesh.frustumCulled = false;
    this.pappusMesh.renderOrder = 2;
    this.head.add(this.pappusMesh);

    this.haze = createHeadHaze(0.0098);
    this.head.add(this.haze);

    this.cloud = new SeedCloud(
      createSeedGeometry({
        hairs: Math.round(hairCount * 1.35),
        segments: hairSegments,
        seed: seed + 17,
        beakLength: 0.0018,
        hairLength: 0.0034,
        lengthMin: 0.5,
        lengthRange: 1.1,
        liftMin: 0.4,
        liftRange: 0.55,
        azimuthJitter: 0.55,
        spreadMin: 0.72,
        spreadRange: 0.6,
        width: 0.000028,
        hubRadius: 0,
      }),
      freeMaterial,
      createBeakGeometry(0.0018, 0.0005, 0.000035, 0.00008),
      beakMaterial,
      seedCount,
    );
    this.root.add(this.cloud.pappusMesh, this.cloud.beakMesh, this.cloud.glow);

    this.buildPlacements(seedCount);
    this.scheduler = new ReleaseScheduler(this.placements.map((p) => p.threshold));
    this.tintInstances();
    this.writeMatrices(0, 0);
  }

  get releasedFraction(): number {
    return this.scheduler.fraction;
  }

  get isBare(): boolean {
    return this.releasedFraction >= 0.995;
  }

  update(time: number, dt: number, breath: number, blow: THREE.Vector3 = DEFAULT_BLOW, lift = 0): void {
    // Wind sway, pivoting at the stem base.
    const gust = 1 + breath * 0.8;
    this.sway.rotation.z = Math.sin(time * 0.62) * 0.007 * gust + Math.sin(time * 1.47) * 0.0025;
    this.sway.rotation.x = Math.sin(time * 0.43 + 1.2) * 0.0045 * gust;

    this.head.rotation.x = 0.12;
    this.head.rotation.z = -0.05;
    this.head.rotation.y = Math.sin(time * 0.21) * 0.02;

    const released = this.scheduler.ingest(breath, dt);
    if (released.length > 0) {
      // The shiver matrices were set from the same local transforms; detach
      // needs the current world pose, so refresh it first.
      this.head.updateWorldMatrix(true, false);
      this.head.getWorldQuaternion(HEAD_QUAT);
      for (const index of released) this.detach(index, breath, blow);
    }

    this.writeMatrices(time, breath);
    this.cloud.update(dt, breath, lift);

    // The haze is the light caught in the remaining fluff: it fades and pulls
    // in as the head empties, leaving the bare receptacle behind.
    const remaining = 1 - this.releasedFraction;
    const material = this.haze.material as THREE.SpriteMaterial;
    material.opacity = 0.5 * Math.pow(remaining, 0.75);
    const hazeScale = 0.0196 * (0.64 + 0.36 * remaining);
    this.haze.scale.set(hazeScale, hazeScale, 1);
  }

  /** Let the rest of the head go at once when the wish is sealed. */
  releaseAll(blow: THREE.Vector3, breath = 1): void {
    const remaining = this.scheduler.forceReleaseAll();
    if (remaining.length === 0) return;
    this.head.updateWorldMatrix(true, false);
    this.head.getWorldQuaternion(HEAD_QUAT);
    for (const index of remaining) {
      if (!this.placements[index].released) this.detach(index, breath, blow);
    }
  }

  /** Restore a full head for "make another wish". */
  reset(): void {    this.scheduler.reset();
    this.cloud.reset();
    for (const placement of this.placements) placement.released = false;
    this.writeMatrices(0, 0);
    const material = this.haze.material as THREE.SpriteMaterial;
    material.opacity = 0.5;
    this.haze.scale.set(0.0196, 0.0196, 1);
  }

  private detach(index: number, breath: number, blow: THREE.Vector3): void {
    const placement = this.placements[index];
    placement.released = true;

    const worldPosition = TMP_VEC.copy(placement.position).applyMatrix4(this.head.matrixWorld);
    const direction = TMP_VEC2.copy(placement.position).normalize().applyQuaternion(HEAD_QUAT);

    this.pappusMesh.getColorAt(index, this.color);
    const pappusColor = this.color.clone();
    this.beakMesh.getColorAt(index, this.color);
    const beakColor = this.color.clone();

    this.cloud.spawn({
      position: worldPosition,
      scale: placement.scale,
      pappusColor,
      beakColor,
      direction,
      blow,
      breath,
    });

    // Hide the still-attached copy.
    this.matrix.makeScale(0, 0, 0);
    this.beakMesh.setMatrixAt(index, this.matrix);
    this.pappusMesh.setMatrixAt(index, this.matrix);
    this.beakMesh.instanceMatrix.needsUpdate = true;
    this.pappusMesh.instanceMatrix.needsUpdate = true;
  }

  getHeadWorldPosition(target = this.headWorld): THREE.Vector3 {
    return this.content.getWorldPosition(target);
  }

  private buildPlacements(count: number): void {
    const capCos = Math.cos(THREE.MathUtils.degToRad(112));

    for (let i = 0; i < count; i += 1) {
      const u = (i + 0.5) / count;
      const cosTheta = 1 + u * (capCos - 1);
      const theta = Math.acos(THREE.MathUtils.clamp(cosTheta, -1, 1));
      const sinTheta = Math.sin(theta);
      const phi = i * GOLDEN_ANGLE + (this.rng() - 0.5) * 0.3;

      const direction = new THREE.Vector3(
        sinTheta * Math.cos(phi),
        cosTheta,
        sinTheta * Math.sin(phi),
      );
      // Very slight upward bias so the head reads as a fluff ball, not a sphere.
      direction.addScaledVector(UP, 0.06).normalize();

      const radius = 0.0026 + this.rng() * 0.0005;
      const position = direction.clone().multiplyScalar(radius);

      const quaternion = new THREE.Quaternion().setFromUnitVectors(UP, direction);
      // Tilt each parachute well off the radius so the rim keeps its
      // silhouette instead of every card turning edge-on at once.
      const tiltAxis = new THREE.Vector3(this.rng() - 0.5, 0, this.rng() - 0.5).normalize();
      const tilt = new THREE.Quaternion().setFromAxisAngle(tiltAxis, (this.rng() - 0.5) * 0.9);
      quaternion.multiply(tilt);
      const roll = new THREE.Quaternion().setFromAxisAngle(UP, this.rng() * Math.PI * 2);
      quaternion.multiply(roll);

      this.placements.push({
        position,
        quaternion,
        scale: 0.74 + this.rng() * 0.4,
        phase: this.rng() * Math.PI * 2,
        shake: 0.008 + this.rng() * 0.012,
        // The near face is hit first by the breath, so those seeds let go a
        // little sooner and the head hollows out from the camera side.
        threshold:
          (0.05 + Math.pow(this.rng(), 1.45) * 2.3) *
          (0.78 + 0.44 * (0.5 - 0.5 * direction.z)),
        released: false,
      });
    }
  }

  private writeMatrices(time: number, breath: number): void {
    const shakeBoost = 1 + breath * 2.5;

    for (let i = 0; i < this.placements.length; i += 1) {
      const p = this.placements[i];
      if (p.released) continue;

      const amp = p.shake * shakeBoost;
      this.euler.set(
        Math.sin(time * 1.7 + p.phase) * amp,
        0,
        Math.cos(time * 1.23 + p.phase * 1.37) * amp,
      );
      this.shiverQuat.setFromEuler(this.euler);
      this.finalQuat.copy(p.quaternion).multiply(this.shiverQuat);

      this.matrix.compose(p.position, this.finalQuat, TMP_SCALE.setScalar(p.scale));
      this.beakMesh.setMatrixAt(i, this.matrix);
      this.pappusMesh.setMatrixAt(i, this.matrix);
    }

    this.beakMesh.instanceMatrix.needsUpdate = true;
    this.pappusMesh.instanceMatrix.needsUpdate = true;
  }

  private tintInstances(): void {
    const color = new THREE.Color();
    const normal = new THREE.Vector3();
    // Direction towards the low sun behind the head.
    const sun = new THREE.Vector3(-0.23, 0.09, -1).normalize();
    const warm = new THREE.Color(0.98, 0.98, 0.97);
    const cool = new THREE.Color(0.8, 0.83, 0.85);

    for (let i = 0; i < this.placements.length; i += 1) {
      const p = this.placements[i];
      normal.copy(UP).applyQuaternion(p.quaternion);

      const backlit = Math.max(0, normal.dot(sun));
      const rim = Math.pow(1 - Math.abs(normal.z), 1.6);
      const brightness = 0.55 + 0.5 * backlit + 0.22 * rim;

      color.copy(cool).lerp(warm, Math.min(1, brightness));
      color.multiplyScalar(0.82 + this.rng() * 0.14);
      this.pappusMesh.setColorAt(i, color);

      const straw = 0.8 + this.rng() * 0.15 + 0.08 * backlit;
      color.setRGB(straw, straw * 0.86, straw * 0.58);
      this.beakMesh.setColorAt(i, color);
    }
    if (this.pappusMesh.instanceColor) this.pappusMesh.instanceColor.needsUpdate = true;
    if (this.beakMesh.instanceColor) this.beakMesh.instanceColor.needsUpdate = true;
  }
}

const TMP_SCALE = new THREE.Vector3();
const TMP_VEC = new THREE.Vector3();
const TMP_VEC2 = new THREE.Vector3();
const HEAD_QUAT = new THREE.Quaternion();

/**
 * Forward-scattering approximation. Pappus hairs are thin translucent fibres:
 * when the light sits behind them they glow, even though a standard BRDF would
 * render them dark. We inject a cheap translucency term into the standard
 * material so it still receives shadows, fog, and instance colours.
 */
function addHairScattering(material: THREE.MeshStandardMaterial): void {
  const lightDir = new THREE.Vector3(-0.23, 0.09, -1).normalize();

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHairGlow = { value: new THREE.Color(0xffe2b8) };
    shader.uniforms.uHairGlowStrength = { value: 0.1 };
    shader.uniforms.uHairLightDir = { value: lightDir };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSide;
        attribute float aSpan;
        varying float vSide;
        varying float vSpan;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSide = aSide;
        vSpan = aSpan;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uHairGlow;
        uniform float uHairGlowStrength;
        uniform vec3 uHairLightDir;
        varying float vSide;
        varying float vSpan;`,
      )
      .replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>
        // Roots dissolve into the head; tips stay crisp so the silhouette
        // keeps its detail while the golden stalks show through the core.
        diffuseColor.a *= mix(0.34, 0.9, smoothstep(0.06, 0.85, vSpan));`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        {
          // Approximate a round fibre: dark at the cut edges, a thin sheen
          // down the centre. Without this, each ribbon shades like a flat card.
          float roundness = 1.0 - 0.3 * vSide * vSide;
          outgoingLight *= roundness;

          float sheen = pow(1.0 - abs(vSide), 4.0);
          outgoingLight += diffuseColor.rgb * uHairGlow * sheen * 0.18 * uHairGlowStrength;

          vec3 viewDir = normalize(vViewPosition);
          vec3 lightDirView = normalize((viewMatrix * vec4(uHairLightDir, 0.0)).xyz);
          float forward = pow(max(-dot(viewDir, lightDirView), 0.0), 1.8);
          float edge = pow(1.0 - abs(dot(normalize(vNormal), viewDir)), 2.0);
          outgoingLight += diffuseColor.rgb * uHairGlow * (forward * 0.7 + edge * 0.24) * uHairGlowStrength;
        }
        #include <opaque_fragment>`,
      );
  };
}

function buildStem(): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.006, -STEM_LENGTH, 0.034),
    new THREE.Vector3(0.005, -STEM_LENGTH * 0.7, 0.024),
    new THREE.Vector3(-0.003, -STEM_LENGTH * 0.4, 0.012),
    new THREE.Vector3(0.004, -STEM_LENGTH * 0.15, 0.005),
    new THREE.Vector3(0, -0.004, 0),
  ]);

  const geometry = createTaperedTube(curve, 72, 7, (t) => 0.00165 - 0.00075 * t);

  const material = new THREE.MeshStandardMaterial({
    color: 0x505733,
    roughness: 0.74,
    metalness: 0.02,
    emissive: new THREE.Color(0x080a04),
    emissiveIntensity: 0.2,
    side: THREE.DoubleSide,
  });

  const stem = new THREE.Mesh(geometry, material);
  stem.castShadow = true;
  stem.receiveShadow = true;

  const fuzz = buildStemFuzz(curve);
  stem.add(fuzz);

  return stem;
}

function buildStemFuzz(curve: THREE.Curve<THREE.Vector3>): THREE.LineSegments {
  const rng = mulberry32(77);
  const positions: number[] = [];

  for (let i = 0; i < 260; i += 1) {
    const t = 0.02 + rng() * 0.9;
    const point = curve.getPointAt(t);
    const outward = new THREE.Vector3(rng() - 0.5, rng() * 0.35, rng() - 0.5).normalize();
    const length = 0.0018 + rng() * 0.0045;

    positions.push(point.x, point.y, point.z);
    positions.push(
      point.x + outward.x * length,
      point.y + outward.y * length + 0.0009,
      point.z + outward.z * length,
    );
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

  const material = new THREE.LineBasicMaterial({
    color: 0xd8cda4,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });

  return new THREE.LineSegments(geometry, material);
}

function buildReceptacle(): THREE.Group {
  const group = new THREE.Group();
  const rng = mulberry32(404);

  const geometry = new THREE.IcosahedronGeometry(0.0022, 3);
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute;
  const point = new THREE.Vector3();

  for (let i = 0; i < positions.count; i += 1) {
    point.fromBufferAttribute(positions, i);
    const noise = 0.86 + rng() * 0.24;
    point.multiplyScalar(noise);
    point.y *= 0.6;
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: 0x4a3f26,
    roughness: 0.9,
    metalness: 0,
    emissive: new THREE.Color(0x0c0903),
    emissiveIntensity: 0.2,
  });

  const knob = new THREE.Mesh(geometry, material);
  knob.position.y = -0.0016;
  knob.castShadow = true;
  knob.receiveShadow = true;
  group.add(knob);

  // Drooping bracts around the neck of the receptacle.
  const bracts: THREE.BufferGeometry[] = [];
  const bractCount = 11;
  for (let i = 0; i < bractCount; i += 1) {
    const angle = (i / bractCount) * Math.PI * 2 + rng() * 0.12;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const start = dir.clone().multiplyScalar(0.0018).add(new THREE.Vector3(0, -0.003, 0));
    const mid = dir.clone().multiplyScalar(0.0028).add(new THREE.Vector3(0, -0.0042, 0));
    const end = dir.clone().multiplyScalar(0.0036).add(new THREE.Vector3(0, -0.0064, 0));

    const curve = new THREE.CatmullRomCurve3([start, mid, end]);
    bracts.push(createTaperedTube(curve, 6, 4, (t) => 0.0002 * (1 - t * 0.8)));
  }

  const bractGeometry = mergeGeometries(bracts);
  const bractMaterial = new THREE.MeshStandardMaterial({
    color: 0x5c4d2c,
    roughness: 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0x0d0a04),
    emissiveIntensity: 0.3,
  });
  group.add(new THREE.Mesh(bractGeometry, bractMaterial));

  return group;
}

/**
 * The dandelion: a tapered stem, a small knobbly receptacle with drooping
 * bracts, and one InstancedMesh holding every seed's pappus.
 *
 * Coordinates: the seed head is centred at the origin of the `content` group;
 * the stem drops to -STEM_LENGTH. The whole plant is nested in a sway pivot at
 * the stem base so wind arcs the stem instead of spinning the head in place.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSeedGeometry, mulberry32 } from './seedGeometry';
import { createTaperedTube } from './geometry';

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

export class Dandelion {
  readonly root = new THREE.Group();
  readonly sway = new THREE.Group();
  readonly content = new THREE.Group();
  readonly head = new THREE.Group();
  readonly seedMesh: THREE.InstancedMesh;
  readonly placements: SeedPlacement[] = [];

  private readonly rng: () => number;
  private readonly matrix = new THREE.Matrix4();
  private readonly shiverQuat = new THREE.Quaternion();
  private readonly finalQuat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly headWorld = new THREE.Vector3();

  constructor(_options: DandelionOptions) {
    const { seedCount, hairCount, hairSegments, seed = 1 } = _options;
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

    const geometry = createSeedGeometry({ hairs: hairCount, segments: hairSegments, seed });
    const material = new THREE.MeshStandardMaterial({
      color: 0xfff8ec,
      vertexColors: true,
      roughness: 0.8,
      metalness: 0,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      emissive: new THREE.Color(0x191209),
      emissiveIntensity: 0.16,
    });
    addHairScattering(material);

    this.seedMesh = new THREE.InstancedMesh(geometry, material, seedCount);
    this.seedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.seedMesh.frustumCulled = false;
    this.seedMesh.renderOrder = 2;
    this.head.add(this.seedMesh);

    this.buildPlacements(seedCount);
    this.tintInstances();
    this.writeMatrices(0, 0);
  }

  update(time: number, _dt: number, breath: number): void {
    // Wind sway, pivoting at the stem base.
    const gust = 1 + breath * 0.8;
    this.sway.rotation.z = Math.sin(time * 0.62) * 0.007 * gust + Math.sin(time * 1.47) * 0.0025;
    this.sway.rotation.x = Math.sin(time * 0.43 + 1.2) * 0.0045 * gust;

    this.head.rotation.x = 0.12;
    this.head.rotation.z = -0.05;
    this.head.rotation.y = Math.sin(time * 0.21) * 0.02;

    this.writeMatrices(time, breath);
  }

  getHeadWorldPosition(target = this.headWorld): THREE.Vector3 {
    return this.content.getWorldPosition(target);
  }

  private buildPlacements(count: number): void {
    const capCos = Math.cos(THREE.MathUtils.degToRad(124));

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

      const radius = 0.0039 + this.rng() * 0.0008;
      const position = direction.clone().multiplyScalar(radius);

      const quaternion = new THREE.Quaternion().setFromUnitVectors(UP, direction);
      const roll = new THREE.Quaternion().setFromAxisAngle(UP, this.rng() * Math.PI * 2);
      quaternion.multiply(roll);

      this.placements.push({
        position,
        quaternion,
        scale: 0.86 + this.rng() * 0.26,
        phase: this.rng() * Math.PI * 2,
        shake: 0.008 + this.rng() * 0.012,
        threshold: 0.08 + this.rng() * 0.82,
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
      this.seedMesh.setMatrixAt(i, this.matrix);
    }

    this.seedMesh.instanceMatrix.needsUpdate = true;
  }

  private tintInstances(): void {
    const color = new THREE.Color();
    for (let i = 0; i < this.placements.length; i += 1) {
      const warm = 0.93 + this.rng() * 0.09;
      color.setRGB(warm, warm * (0.97 + this.rng() * 0.03), warm * (0.92 + this.rng() * 0.05));
      this.seedMesh.setColorAt(i, color);
    }
    if (this.seedMesh.instanceColor) this.seedMesh.instanceColor.needsUpdate = true;
  }
}

const TMP_SCALE = new THREE.Vector3();

/**
 * Forward-scattering approximation. Pappus hairs are thin translucent fibres:
 * when the light sits behind them they glow, even though a standard BRDF would
 * render them dark. We inject a cheap translucency term into the standard
 * material so it still receives shadows, fog, and instance colours.
 */
function addHairScattering(material: THREE.MeshStandardMaterial): void {
  const lightDir = new THREE.Vector3(-0.23, 0.09, -1).normalize();

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHairGlow = { value: new THREE.Color(0xffcb92) };
    shader.uniforms.uHairGlowStrength = { value: 0.24 };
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
        diffuseColor.a *= mix(0.42, 0.86, smoothstep(0.06, 0.9, vSpan));
        diffuseColor.a *= 1.0 - 0.5 * smoothstep(0.82, 1.0, vSpan);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        {
          // Approximate a round fibre: dark at the cut edges, a thin sheen
          // down the centre. Without this, each ribbon shades like a flat card.
          float roundness = 1.0 - 0.26 * vSide * vSide;
          outgoingLight *= roundness;

          float sheen = pow(1.0 - abs(vSide), 4.0);
          outgoingLight += diffuseColor.rgb * uHairGlow * sheen * 0.22 * uHairGlowStrength;

          vec3 viewDir = normalize(vViewPosition);
          vec3 lightDirView = normalize((viewMatrix * vec4(uHairLightDir, 0.0)).xyz);
          float forward = pow(max(-dot(viewDir, lightDirView), 0.0), 1.6);
          float edge = pow(1.0 - abs(dot(normalize(vNormal), viewDir)), 2.0);
          outgoingLight += diffuseColor.rgb * uHairGlow * (forward * 0.95 + edge * 0.3) * uHairGlowStrength;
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
    color: 0x5b6339,
    roughness: 0.7,
    metalness: 0.02,
    emissive: new THREE.Color(0x0b0e06),
    emissiveIntensity: 0.25,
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

  const geometry = new THREE.IcosahedronGeometry(0.0032, 3);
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
    color: 0x42381f,
    roughness: 0.9,
    metalness: 0,
    emissive: new THREE.Color(0x0c0903),
    emissiveIntensity: 0.2,
  });

  const knob = new THREE.Mesh(geometry, material);
  knob.position.y = -0.0025;
  group.add(knob);

  group.add(new THREE.Mesh(geometry, material));

  // Drooping bracts around the neck of the receptacle.
  const bracts: THREE.BufferGeometry[] = [];
  const bractCount = 14;
  for (let i = 0; i < bractCount; i += 1) {
    const angle = (i / bractCount) * Math.PI * 2 + rng() * 0.12;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const start = dir.clone().multiplyScalar(0.0024).add(new THREE.Vector3(0, -0.0018, 0));
    const mid = dir.clone().multiplyScalar(0.0042).add(new THREE.Vector3(0, -0.004, 0));
    const end = dir.clone().multiplyScalar(0.0048).add(new THREE.Vector3(0, -0.0084, 0));

    const curve = new THREE.CatmullRomCurve3([start, mid, end]);
    bracts.push(createTaperedTube(curve, 6, 4, (t) => 0.00026 * (1 - t * 0.8)));
  }

  const bractGeometry = mergeGeometries(bracts);
  const bractMaterial = new THREE.MeshStandardMaterial({
    color: 0x453d24,
    roughness: 0.84,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(bractGeometry, bractMaterial));

  return group;
}

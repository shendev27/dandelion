/**
 * Freed seeds: a small fixed-step particle cloud.
 *
 * Every released seed keeps its own copy of the pappus and beak transforms. The
 * attached InstancedMesh hides the seed; the cloud draws it here, in world
 * space, slowly tumbling away on a soft updraft. A few hundred particles is
 * nothing for a fixed-step JS loop and it keeps the motion independent of frame
 * rate (within a bounded catch-up).
 */
import * as THREE from 'three';

const STEP = 1 / 120;
const MAX_STEPS = 12;

export interface SeedSpawn {
  /** World position at detach. */
  position: THREE.Vector3;
  scale: number;
  pappusColor: THREE.Color;
  beakColor: THREE.Color;
  /** Outward normal at the attachment point, world space. */
  direction: THREE.Vector3;
  /** Camera → head direction, world space. */
  blow: THREE.Vector3;
  /** Smoothed breath strength at detach, 0..1. */
  breath: number;
}

interface FreedSeed extends SeedSpawn {
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  phase: number;
  drag: number;
  windScale: number;
  sway: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export class SeedCloud {
  readonly pappusMesh: THREE.InstancedMesh;
  readonly beakMesh: THREE.InstancedMesh;
  readonly glow: THREE.Points;

  private readonly seeds: FreedSeed[] = [];
  private readonly wind = new THREE.Vector3();
  private readonly localWind = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly glowPositions: Float32Array;
  private readonly scale = new THREE.Vector3();
  private readonly spin = new THREE.Quaternion();
  private readonly jitter = new THREE.Vector3();
  private accumulator = 0;
  private time = 0;
  private breath = 0;
  private lift = 0;

  constructor(
    pappusGeometry: THREE.BufferGeometry,
    pappusMaterial: THREE.Material,
    beakGeometry: THREE.BufferGeometry,
    beakMaterial: THREE.Material,
    readonly capacity: number,
  ) {
    this.pappusMesh = new THREE.InstancedMesh(pappusGeometry, pappusMaterial, capacity);
    this.beakMesh = new THREE.InstancedMesh(beakGeometry, beakMaterial, capacity);
    for (const mesh of [this.pappusMesh, this.beakMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
    }
    this.pappusMesh.renderOrder = 3;

    this.glowPositions = new Float32Array(capacity * 3);
    const glowGeometry = new THREE.BufferGeometry();
    glowGeometry.setAttribute('position', new THREE.BufferAttribute(this.glowPositions, 3));
    glowGeometry.setDrawRange(0, 0);
    const glowMaterial = new THREE.PointsMaterial({
      map: createGlowTexture(),
      color: 0xfff0d8,
      size: 0.0048,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glow = new THREE.Points(glowGeometry, glowMaterial);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 4;
  }

  get count(): number {
    return this.seeds.length;
  }

  spawn(seed: SeedSpawn): void {
    if (this.seeds.length >= this.capacity) return;
    const index = this.seeds.length;
    const jitter = 0.6 + Math.random() * 0.8;

    const velocity = new THREE.Vector3()
      .addScaledVector(seed.direction, (0.008 + seed.breath * 0.022) * jitter)
      .addScaledVector(seed.blow, (0.028 + seed.breath * 0.145) * jitter)
      .add(
        this.jitter.set(
          (Math.random() - 0.5) * 0.075,
          0.012 + Math.random() * 0.04,
          (Math.random() - 0.5) * 0.055,
        ),
      );

    // A freed pappus self-rights almost immediately: the fluff sits above the
    // beak like a tiny parachute. Starting from the head's radial orientation
    // would leave stiff hooks tumbling through the air instead.
    const tiltAxis = this.jitter
      .set(Math.random() - 0.5, 0, Math.random() - 0.5)
      .normalize();
    const quaternion = new THREE.Quaternion().setFromAxisAngle(tiltAxis, (Math.random() - 0.5) * 1.4);
    quaternion.premultiply(
      new THREE.Quaternion().setFromAxisAngle(UP, Math.random() * Math.PI * 2),
    );

    const axis = new THREE.Vector3(
      (Math.random() - 0.5) * 0.5,
      1,
      (Math.random() - 0.5) * 0.5,
    ).normalize();

    const pappusColor = seed.pappusColor.clone();
    pappusColor.multiplyScalar(0.62 + Math.random() * 0.5);
    const beakColor = seed.beakColor.clone().multiplyScalar(0.4 + Math.random() * 0.2);

    this.seeds.push({
      position: seed.position.clone(),
      quaternion,
      scale: seed.scale * (0.38 + Math.pow(Math.random(), 0.8) * 0.62),
      pappusColor,
      beakColor,
      direction: seed.direction.clone(),
      blow: seed.blow.clone(),
      breath: seed.breath,
      velocity,
      spinAxis: axis,
      spinSpeed: 0.25 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      drag: 0.65 + Math.random() * 1.5,
      windScale: 0.55 + Math.random() * 0.9,
      sway: Math.random() * Math.PI * 2,
    });

    this.pappusMesh.setColorAt(index, pappusColor);
    this.beakMesh.setColorAt(index, beakColor);
    this.pappusMesh.count = this.seeds.length;
    this.beakMesh.count = this.seeds.length;
    if (this.pappusMesh.instanceColor) this.pappusMesh.instanceColor.needsUpdate = true;
    if (this.beakMesh.instanceColor) this.beakMesh.instanceColor.needsUpdate = true;
  }

  /**
   * `lift` is an extra upward dispersal 0..1, used when the whole wish cloud is
   * released at the end rather than during the blow.
   */
  update(dt: number, breath: number, lift = 0): void {
    this.breath += (breath - this.breath) * (1 - Math.exp(-Math.max(dt, 0) / 0.25));
    this.lift += (lift - this.lift) * (1 - Math.exp(-Math.max(dt, 0) / 0.7));
    this.time += dt;

    if (this.seeds.length === 0) return;

    this.accumulator = Math.min(this.accumulator + Math.min(Math.max(dt, 0), 0.1), STEP * MAX_STEPS);
    let steps = 0;
    while (this.accumulator >= STEP && steps < MAX_STEPS) {
      this.integrate(STEP);
      this.accumulator -= STEP;
      steps += 1;
    }

    for (let i = 0; i < this.seeds.length; i += 1) {
      const seed = this.seeds[i];
      this.matrix.compose(seed.position, seed.quaternion, this.scale.setScalar(seed.scale));
      this.pappusMesh.setMatrixAt(i, this.matrix);
      this.beakMesh.setMatrixAt(i, this.matrix);
      this.glowPositions[i * 3] = seed.position.x;
      this.glowPositions[i * 3 + 1] = seed.position.y + 0.0018 * seed.scale;
      this.glowPositions[i * 3 + 2] = seed.position.z;
    }
    this.pappusMesh.instanceMatrix.needsUpdate = true;
    this.beakMesh.instanceMatrix.needsUpdate = true;
    const glowAttribute = this.glow.geometry.getAttribute('position') as THREE.BufferAttribute;
    glowAttribute.needsUpdate = true;
    this.glow.geometry.setDrawRange(0, this.seeds.length);
  }

  reset(): void {
    this.seeds.length = 0;
    this.pappusMesh.count = 0;
    this.beakMesh.count = 0;
    this.glow.geometry.setDrawRange(0, 0);
    this.accumulator = 0;
    this.time = 0;
    this.breath = 0;
    this.lift = 0;
  }

  private integrate(dt: number): void {    this.wind.set(
      -0.018 + Math.sin(this.time * 0.37) * 0.01,
      0.03 + this.breath * 0.02 + this.lift * 0.2,
      -0.06 - this.breath * 0.02 - this.lift * 0.08,
    );

    for (const seed of this.seeds) {      const t = this.time + seed.phase;
      // A very light gravity plus curl-ish turbulence; the parachute does the
      // rest. These are accelerations in m/s², not velocities.
      seed.velocity.x += (Math.sin(t * 2.3 + seed.position.y * 500) * 0.006
        + Math.cos(t * 4.1 + seed.phase) * 0.0015) * dt;
      seed.velocity.y += (Math.sin(t * 3.1 + seed.position.x * 420) * 0.0045 - 0.024) * dt;
      seed.velocity.z += Math.cos(t * 2.7 + seed.position.x * 380) * 0.0045 * dt;

      // Every parachute answers the wind differently: lighter seeds ride the
      // gust while heavier ones lag and slide sideways.
      this.localWind.copy(this.wind).multiplyScalar(seed.windScale);
      this.localWind.x += Math.sin(this.time * 0.7 + seed.sway) * 0.014;
      this.localWind.z += Math.cos(this.time * 0.53 + seed.sway) * 0.012;

      seed.velocity.lerp(this.localWind, 1 - Math.exp(-seed.drag * dt));
      seed.position.addScaledVector(seed.velocity, dt);

      this.spin.setFromAxisAngle(seed.spinAxis, seed.spinSpeed * dt);
      seed.quaternion.premultiply(this.spin);
    }
  }
}

/**
 * A soft, slightly warm halo used to fill the gaps between freed filaments.
 * The geometry gives each parachute its structure; this is the flare that makes
 * a cloud of separate stars read as fluff from across the room.
 */
function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 248, 234, 0.55)');
  gradient.addColorStop(0.24, 'rgba(255, 245, 228, 0.3)');
  gradient.addColorStop(0.52, 'rgba(255, 240, 219, 0.1)');
  gradient.addColorStop(0.78, 'rgba(255, 236, 214, 0.025)');
  gradient.addColorStop(1, 'rgba(255, 236, 214, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

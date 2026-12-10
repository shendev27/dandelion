/**
 * Procedural pappus geometry.
 *
 * One seed is a thin beak (stalk) plus a fan of curved filaments. Filaments are
 * built as tapered ribbons with a slow twist so they catch rim light and read as
 * individual hairs rather than flat cards. Everything is generated once at
 * startup; instancing multiplies it across the head.
 */
import * as THREE from 'three';

export interface SeedGeometryOptions {
  hairs: number;
  segments: number;
  seed: number;
}

const PAPPUS_Y = 0.0064;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function createSeedGeometry({ hairs, segments, seed }: SeedGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sides: number[] = [];
  const spans: number[] = [];

  buildBeak(positions, normals, colors, sides, spans);

  for (let i = 0; i < hairs; i += 1) {
    const azimuth = i * GOLDEN_ANGLE + (rng() - 0.5) * 0.24;
    const length = 0.006 * (0.78 + rng() * 0.4);
    // A few stray fibres reach further than the rest and break the silhouette.
    const stray = rng() < 0.03 ? 1.3 + rng() * 0.3 : 1;
    // Keep the parachute shallow: hairs fan almost tangentially to the seed
    // head, so neighbouring umbrellas interlock into a woolly shell instead of
    // bristling outward into a cone.
    const lift = 0.2 + rng() * 0.24;
    const spread = 1 + rng() * 0.24;
    const twist = rng() * Math.PI * 2;
    const twistRate = (rng() - 0.5) * 1.8;
    const tint = 0.88 + rng() * 0.12;

    const points: THREE.Vector3[] = [];
    for (let j = 0; j <= segments; j += 1) {
      const t = j / segments;
      const radius = length * stray * spread * (0.045 + 0.955 * t);
      const y = PAPPUS_Y + length * stray * lift * (0.2 * t + 0.8 * t * t);
      points.push(new THREE.Vector3(Math.cos(azimuth) * radius, y, Math.sin(azimuth) * radius));
    }

    const edgeVectors: THREE.Vector3[] = [];
    for (let j = 0; j <= segments; j += 1) {
      const prev = points[Math.max(0, j - 1)];
      const next = points[Math.min(segments, j + 1)];
      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const side = new THREE.Vector3().crossVectors(tangent, UP);
      if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
      side.normalize();
      rotateAroundAxis(side, tangent, twist + twistRate * (j / segments));
      edgeVectors.push(side);
    }

    for (let j = 0; j < segments; j += 1) {
      const t0 = j / segments;
      const t1 = (j + 1) / segments;
      // ~0.05 mm at the base: thin enough to read as down, wide enough to
      // survive this macro framing as a fibre rather than aliasing into mist.
      const width0 = 0.000058 * (1 - 0.55 * t0);
      const width1 = 0.000058 * (1 - 0.55 * t1);

      const p0 = points[j];
      const p1 = points[j + 1];
      const s0 = edgeVectors[j];
      const s1 = edgeVectors[j + 1];

      const a = new THREE.Vector3().copy(p0).addScaledVector(s0, width0);
      const b = new THREE.Vector3().copy(p0).addScaledVector(s0, -width0);
      const c = new THREE.Vector3().copy(p1).addScaledVector(s1, width1);
      const d = new THREE.Vector3().copy(p1).addScaledVector(s1, -width1);

      const normal = new THREE.Vector3()
        .subVectors(c, a)
        .cross(new THREE.Vector3().subVectors(d, a))
        .normalize();
      // Face up-ish normals toward the key light for a soft, fluffy read.
      if (normal.y < 0) normal.negate();

      const color0 = filamentColor(t0, tint);
      const color1 = filamentColor(t1, tint);

      pushTriangle(positions, normals, colors, sides, spans, a, b, c, normal, color0, color0, color1, 1, -1, 1, t0, t0, t1);
      pushTriangle(positions, normals, colors, sides, spans, b, d, c, normal, color0, color1, color1, -1, -1, 1, t0, t1, t1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 1));
  geometry.setAttribute('aSpan', new THREE.Float32BufferAttribute(spans, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildBeak(
  positions: number[], normals: number[], colors: number[], sides: number[], spans: number[],
): void {
  const radius = 0.000095;
  const height = PAPPUS_Y + 0.0004;
  const sidesCount = 3;
  // Warm straw-gold: the stalks are what give a real seed head its amber core.
  const color = new THREE.Color(0.42, 0.34, 0.19);

  for (let s = 0; s < sidesCount; s += 1) {
    const a0 = (s / sidesCount) * Math.PI * 2;
    const a1 = ((s + 1) / sidesCount) * Math.PI * 2;
    const p0 = new THREE.Vector3(Math.cos(a0) * radius, 0, Math.sin(a0) * radius);
    const p1 = new THREE.Vector3(Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
    const p2 = new THREE.Vector3(Math.cos(a1) * radius * 0.5, height, Math.sin(a1) * radius * 0.5);
    const p3 = new THREE.Vector3(Math.cos(a0) * radius * 0.5, height, Math.sin(a0) * radius * 0.5);
    const normal = new THREE.Vector3(Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2));
    pushQuad(positions, normals, colors, sides, spans, p0, p1, p2, p3, normal, color);
  }
}

function filamentColor(t: number, tint: number): THREE.Color {
  // Slightly dimmer at the pappus centre, luminous at the tips: cheap
  // self-occlusion that keeps the head from reading as a flat white ball.
  const light = 0.48 + 0.46 * t;
  return new THREE.Color(
    light * (1.0 + 0.01 * t) * tint,
    light * (0.99 + 0.01 * t) * tint,
    light * (0.94 + 0.04 * t) * tint,
  );
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpAxis = new THREE.Vector3();

function rotateAroundAxis(vector: THREE.Vector3, axis: THREE.Vector3, angle: number): void {
  tmpAxis.copy(axis).normalize();
  vector.applyAxisAngle(tmpAxis, angle);
}

function pushTriangle(
  positions: number[], normals: number[], colors: number[], sides: number[], spans: number[],
  a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3,
  normal: THREE.Vector3,
  ca: THREE.Color, cb: THREE.Color, cc: THREE.Color,
  sa: number, sb: number, sc: number,
  ta: number, tb: number, tc: number,
): void {
  const points: Array<[THREE.Vector3, THREE.Color, number, number]> = [
    [a, ca, sa, ta],
    [b, cb, sb, tb],
    [c, cc, sc, tc],
  ];
  for (const [point, color, side, span] of points) {
    positions.push(point.x, point.y, point.z);
    normals.push(normal.x, normal.y, normal.z);
    colors.push(color.r, color.g, color.b);
    sides.push(side);
    spans.push(span);
  }
}

function pushQuad(
  positions: number[], normals: number[], colors: number[], sides: number[], spans: number[],
  a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3,
  normal: THREE.Vector3, color: THREE.Color,
): void {
  pushTriangle(positions, normals, colors, sides, spans, a, b, c, normal, color, color, color, 0, 0, 0, 1, 1, 1);
  pushTriangle(positions, normals, colors, sides, spans, a, c, d, normal, color, color, color, 0, 0, 0, 1, 1, 1);
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

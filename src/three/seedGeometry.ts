/**
 * Procedural pappus geometry.
 *
 * One seed is a thin golden beak (stalk) plus a fan of curved filaments. The
 * stalk is kept as its own geometry so it can be shaded as unlit straw gold;
 * the filaments are tapered ribbons with a slow twist so they catch rim light
 * and read as individual hairs rather than flat cards.
 *
 * Proportions matter more than polygon count: a real pappus star is roughly a
 * fifth of the seed head's diameter, sitting at the tip of a stalk about a
 * third of its radius. Getting those ratios right is what turns a white ball
 * into something legible as a dandelion.
 */
import * as THREE from 'three';

export interface SeedGeometryOptions {
  hairs: number;
  segments: number;
  seed: number;
  /** Distance from the seed body to the pappus star. */
  beakLength?: number;
  /** Base hair length before per-hair variation. */
  hairLength?: number;
  lengthMin?: number;
  lengthRange?: number;
  liftMin?: number;
  liftRange?: number;
  azimuthJitter?: number;
  spreadMin?: number;
  spreadRange?: number;
  width?: number;
  /** Set to 0 to leave the pappus joint dark instead of adding a bright hub. */
  hubRadius?: number;
}

/** Distance from the receptacle to the pappus star, in metres. */
export const BEAK_LENGTH = 0.0048;

export function createBeakGeometry(
  length = BEAK_LENGTH,
  inner = 0.0016,
  radiusTop = 0.00006,
  radiusBottom = 0.00015,
): THREE.BufferGeometry {
  const total = length + inner;
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, total, 4, 1, false);
  geometry.translate(0, (length - inner) / 2, 0);

  // Dark amber where it meets the receptacle, warm straw at the star.
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  const base = new THREE.Color(0.4, 0.27, 0.11);
  const tip = new THREE.Color(1.25, 0.95, 0.5);
  const color = new THREE.Color();

  for (let i = 0; i < position.count; i += 1) {
    const t = THREE.MathUtils.clamp((position.getY(i) + inner) / total, 0, 1);
    color.copy(base).lerp(tip, t);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

export function createSeedGeometry({
  hairs,
  segments,
  seed,
  beakLength = BEAK_LENGTH,
  hairLength = 0.0021,
  lengthMin = 0.65,
  lengthRange = 0.6,
  liftMin = 0.18,
  liftRange = 0.24,
  azimuthJitter = 0.16,
  spreadMin = 0.94,
  spreadRange = 0.16,
  width = 0.000038,
  hubRadius = 0.0003,
}: SeedGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const pappusY = beakLength;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sides: number[] = [];
  const spans: number[] = [];

  if (hubRadius > 0) buildHub(positions, normals, colors, sides, spans, pappusY, hubRadius);

  for (let i = 0; i < hairs; i += 1) {
    const azimuth = (i / hairs) * Math.PI * 2 + (rng() - 0.5) * azimuthJitter;
    // Star radius ~1.7-2.5 mm: about a fifth of the finished head.
    const length = hairLength * (lengthMin + rng() * lengthRange);
    // A few stray fibres reach past the rest and break the silhouette.
    const stray = rng() < 0.05 ? 1.22 + rng() * 0.2 : 1;
    // Shallow parachute: hairs fan almost tangentially to the head, so the
    // stars interlock into a shell of separate umbrellas.
    const lift = liftMin + rng() * liftRange;
    const spread = spreadMin + rng() * spreadRange;
    // Drift the tips a little sideways so the fan is not a perfect compass.
    const swirl = (rng() - 0.5) * 0.32;
    const twist = rng() * Math.PI * 2;
    const twistRate = (rng() - 0.5) * 1.8;
    const tint = 0.88 + rng() * 0.12;
    const points: THREE.Vector3[] = [];
    for (let j = 0; j <= segments; j += 1) {
      const t = j / segments;
      const radius = length * stray * spread * (0.08 + 0.92 * t);
      const drift = length * swirl * t * t;
      const y = pappusY + length * stray * lift * (0.15 * t + 0.85 * t * t);
      points.push(new THREE.Vector3(
        Math.cos(azimuth) * radius - Math.sin(azimuth) * drift,
        y,
        Math.sin(azimuth) * radius + Math.cos(azimuth) * drift,
      ));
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
      // ~0.076 mm full width at the root tapering to ~0.023 mm: thin enough to
      // read as down, wide enough to survive this macro framing.
      const width0 = width * (1 - 0.6 * t0);
      const width1 = width * (1 - 0.7 * t1);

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

function filamentColor(t: number, tint: number): THREE.Color {
  // Roots sit in shadow under the neighbouring umbrellas; tips catch the sun.
  const light = 0.5 + 0.44 * t;
  return new THREE.Color(
    light * (1.0 + 0.01 * t) * tint,
    light * (0.99 + 0.01 * t) * tint,
    light * (0.94 + 0.04 * t) * tint,
  );
}

/**
 * A tiny bright hub at the point where every filament meets the beak. In real
 * seed heads these glints are what let the eye separate one parachute from the
 * next; without them the pappus reads as one continuous fleece.
 */
function buildHub(
  positions: number[], normals: number[], colors: number[],
  sides: number[], spans: number[], pappusY: number, radius: number,
): void {
  const segments = 10;
  const color = new THREE.Color(1.15, 0.85, 0.42);
  const normal = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const center = new THREE.Vector3(0, pappusY, 0);
    const p0 = new THREE.Vector3(Math.cos(a0) * radius, pappusY, Math.sin(a0) * radius);
    const p1 = new THREE.Vector3(Math.cos(a1) * radius, pappusY, Math.sin(a1) * radius);
    pushTriangle(
      positions, normals, colors, sides, spans,
      center, p0, p1, normal, color, color, color,
      0, 0, 0, 0.5, 0.5, 0.5,
    );
  }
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

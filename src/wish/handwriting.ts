/**
 * Sky handwriting.
 *
 * The glyph outlines come from Caveat (see scripts/build-glyphs.ts) and are
 * tessellated into filled triangles once, at load. Each glyph gets a left-to-
 * right "pen sweep" attribute; a shader clips the fill at a moving edge and
 * lights the leading edge so a bright pen point can ride it.
 *
 * This is deliberately not a stroke font: filled outlines with a soft reveal
 * read as ink, while stroking the contours looks like a hollow outline font.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import glyphData from './glyphs.json';

type Command =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

interface GlyphData {
  advanceWidth: number;
  path: Command[];
}

interface GlyphMap {
  family: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  glyphs: Record<string, GlyphData>;
}

const FONT = glyphData as unknown as GlyphMap;

const FONT_SIZE = 0.0125;
const MIN_FONT_SIZE = 0.0088;
const MAX_WIDTH = 0.102;
const MAX_LINES = 3;
const LINE_RATIO = 1.34;
const LETTER_GAP_RATIO = 0.0048;
const LINE_INDENT_RATIO = 0.4;

interface Contour {
  points: THREE.Vector2[];
  area: number;
  centroid: THREE.Vector2;
}

export interface WishLayout {
  glyphs: Array<{
    char: string;
    x: number;
    baseline: number;
    width: number;
    height: number;
    line: number;
    order: number;
  }>;
  lines: number;
  width: number;
  fontSize: number;
}

/**
 * Lay a wish out into at most three lines. Exposed for tests: the wrap is one
 * of the few places a user's exact text can break the visual. Long wishes get
 * a slightly smaller hand rather than losing their ending to a line cap.
 */
export function layoutWish(text: string, maxWidth = MAX_WIDTH): WishLayout {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 64);
  if (clean.length === 0) {
    return { glyphs: [], lines: 1, width: 0, fontSize: FONT_SIZE };
  }

  let smallestOverflow = layoutAt(clean, MIN_FONT_SIZE, maxWidth);
  for (let size = FONT_SIZE; size >= MIN_FONT_SIZE; size -= 0.0004) {
    const layout = layoutAt(clean, size, maxWidth);
    if (!layoutOverflows(clean, layout, maxWidth)) return layout;
    smallestOverflow = layout;
  }
  return smallestOverflow;
}

function layoutAt(text: string, fontSize: number, maxWidth: number): WishLayout {
  const scale = fontSize / FONT.unitsPerEm;
  const gap = fontSize * LETTER_GAP_RATIO;
  const space = advanceOf(' ', scale);
  const lineHeight = fontSize * LINE_RATIO;
  const indent = (line: number): number => line * fontSize * LINE_INDENT_RATIO;

  const glyphs: WishLayout['glyphs'] = [];
  let line = 0;
  let x = 0;
  let order = 0;
  let width = 0;

  const widthOf = (word: string): number => {
    let total = 0;
    for (const ch of word) total += advanceOf(ch, scale) + gap;
    return Math.max(0, total - gap);
  };

  const wrap = (): boolean => {
    if (line + 1 >= MAX_LINES) return false;
    line += 1;
    x = indent(line);
    order += 1;
    return true;
  };

  const append = (ch: string): boolean => {
    const advance = advanceOf(ch, scale);
    if (x > indent(line) + 0.0001 && x + advance > maxWidth) {
      if (!wrap()) return false;
    }
    if (ch !== ' ') {
      glyphs.push({
        char: ch,
        x,
        baseline: -line * lineHeight,
        width: advance,
        height: fontSize,
        line,
        order,
      });
      width = Math.max(width, x + advance);
    }
    x += advance + gap;
    order += 1;
    return true;
  };

  const words = text.split(' ');
  let complete = true;
  for (let w = 0; w < words.length && complete; w += 1) {
    const word = words[w];
    if (w > 0) {
      if (x + space + widthOf(word) > maxWidth && glyphs.length > 0) {
        if (!wrap()) {
          complete = false;
          break;
        }
      } else {
        x += space;
      }
    }
    for (const ch of word) {
      if (!append(ch)) {
        complete = false;
        break;
      }
    }
  }

  const lines = (glyphs[glyphs.length - 1]?.line ?? 0) + 1;
  return { glyphs, lines, width, fontSize };
}

function layoutOverflows(text: string, layout: WishLayout, maxWidth: number): boolean {
  let glyphCount = 0;
  for (const ch of text) if (ch !== ' ') glyphCount += 1;
  if (layout.glyphs.length < glyphCount) return true;
  return layout.width > maxWidth + 0.0001;
}

function advanceOf(ch: string, scale: number): number {
  const code = String(ch.codePointAt(0) ?? 32);
  const glyph = FONT.glyphs[code];
  return (glyph?.advanceWidth ?? 300) * scale;
}

interface GlyphInstance {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  geometry: THREE.BufferGeometry;
  x: number;
  baseline: number;
  width: number;
  wobble: number;
  delay: number;
  duration: number;
}

export class SkyWish {
  readonly group = new THREE.Group();

  private readonly baseY = 0.05;
  private readonly pen: THREE.Sprite;
  private readonly penTrail: THREE.Sprite;
  private readonly focusLocal = new THREE.Vector3();
  private glyphs: GlyphInstance[] = [];
  private startedAt = 0;
  private writeDuration = 0;
  private dissolveAt = Number.POSITIVE_INFINITY;
  private active = false;
  private text = '';
  private fontSize = FONT_SIZE;
  private previousTime = 0;
  private lastPenBaseline = 0;

  constructor() {
    this.group.position.set(-0.086, this.baseY, -0.168);
    this.group.rotation.set(-0.02, 0.09, -0.014);
    this.group.visible = false;

    const texture = createInkTexture();
    const penMaterial = new THREE.SpriteMaterial({
      map: texture,
      color: 0xfff3de,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.pen = new THREE.Sprite(penMaterial);
    this.pen.scale.setScalar(0.0042);
    this.pen.renderOrder = 6;
    this.pen.visible = false;
    this.group.add(this.pen);

    const trailMaterial = penMaterial.clone();
    trailMaterial.opacity = 0.2;
    this.penTrail = new THREE.Sprite(trailMaterial);
    this.penTrail.scale.setScalar(0.015);
    this.penTrail.renderOrder = 6;
    this.penTrail.visible = false;
    this.group.add(this.penTrail);
  }

  get isActive(): boolean {
    return this.active;
  }

  get isWriting(): boolean {
    if (!this.active) return false;
    return this.lastTime - this.startedAt < this.writeDuration;
  }

  private lastTime = 0;

  get finished(): boolean {
    return this.active && this.lastTime - this.startedAt >= this.writeDuration;
  }

  /** Begin writing `text` at absolute scene time `now`. */
  write(text: string, now: number): void {
    this.clear();
    this.text = text;
    const layout = layoutWish(text);
    if (layout.glyphs.length === 0) return;

    this.group.visible = true;
    this.group.position.y = this.baseY;
    this.startedAt = now;
    this.lastTime = now;
    this.previousTime = now;
    this.dissolveAt = Number.POSITIVE_INFINITY;
    this.active = true;
    this.fontSize = layout.fontSize;
    this.pen.scale.setScalar(layout.fontSize * 0.34);
    this.penTrail.scale.setScalar(layout.fontSize * 1.15);
    this.focusLocal.set(
      layout.width * 0.5,
      -layout.fontSize * LINE_RATIO * (layout.lines - 1) * 0.5 + layout.fontSize * 0.22,
      0,
    );

    let delay = 0.55;
    let lastLine = 0;
    const scale = layout.fontSize / FONT.unitsPerEm;

    for (let i = 0; i < layout.glyphs.length; i += 1) {
      const item = layout.glyphs[i];
      if (item.line !== lastLine) {
        delay += 0.26;
        lastLine = item.line;
      }

      const geometry = buildGlyphGeometry(item.char, scale);
      if (!geometry) continue;

      const material = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0 },
          uOpacity: { value: 1 },
          uColor: { value: new THREE.Color(1.5, 1.36, 1.12) },
        },
        vertexShader: /* glsl */ `
          attribute float aProgress;
          varying float vProgress;
          void main() {
            vProgress = aProgress;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uProgress;
          uniform float uOpacity;
          uniform vec3 uColor;
          varying float vProgress;

          void main() {
            float lead = uProgress * 1.04 - vProgress;
            if (lead <= 0.0) discard;

            float ink = smoothstep(0.0, 0.018, lead);
            float pen = smoothstep(0.085, 0.0, lead);
            vec3 color = uColor * (0.8 + 1.5 * pen);
            gl_FragColor = vec4(color, uOpacity * (0.62 * ink + 0.5 * pen));
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });

      const mesh = new THREE.Mesh(geometry, material);
      // A hand never puts two letters on exactly the same baseline.
      const wobble = (pseudoRandom(item.order * 5.7) - 0.5) * 0.0005;
      mesh.position.set(item.x, item.baseline + wobble, 0);
      mesh.rotation.z = (pseudoRandom(item.order * 9.1) - 0.5) * 0.028;
      mesh.renderOrder = 5;
      this.group.add(mesh);

      const jitter = pseudoRandom(item.order * 17.3);
      const duration = 0.15 + jitter * 0.12;
      this.glyphs.push({
        mesh,
        material,
        geometry,
        x: item.x,
        baseline: item.baseline,
        width: item.width,
        wobble,
        delay,
        duration,
      });
      delay += 0.052 + jitter * 0.024;
    }

    this.writeDuration = delay + 0.12;
  }

  update(now: number): void {
    const dt = Math.max(0, now - this.previousTime);
    this.previousTime = now;
    this.lastTime = now;
    if (!this.active) return;

    const elapsed = now - this.startedAt;
    let live: GlyphInstance | null = null;
    let liveLocal = 0;

    for (const glyph of this.glyphs) {
      const local = THREE.MathUtils.clamp((elapsed - glyph.delay) / glyph.duration, 0, 1);
      const eased = 1 - Math.pow(1 - local, 1.25);
      glyph.material.uniforms.uProgress.value = eased;
      if (local > 0 && local < 1 && (!live || glyph.delay > live.delay)) {
        live = glyph;
        liveLocal = eased;
      }
    }

    if (live) {
      const x = live.x + live.width * liveLocal;
      const y = live.baseline + live.wobble + this.fontSize * 0.34;
      const lineChanged = Math.abs(live.baseline - this.lastPenBaseline) > 1e-5;
      if (!this.penTrail.visible || lineChanged) this.penTrail.position.set(x, y, 0.002);
      this.lastPenBaseline = live.baseline;
      this.pen.visible = true;
      this.penTrail.visible = true;
      this.pen.position.set(x, y, 0.004);
      this.penTrail.position.lerp(this.pen.position, Math.min(1, dt * 13));
      this.penTrail.position.z = 0.002;
      this.pen.material.opacity = 0.95;
      this.penTrail.material.opacity = 0.2;
    } else if (elapsed > this.writeDuration) {
      this.pen.visible = false;
      this.penTrail.visible = false;
    }

    if (elapsed > this.dissolveAt) {
      const t = THREE.MathUtils.clamp((elapsed - this.dissolveAt) / 2.6, 0, 1);
      const eased = t * t * (3 - 2 * t);
      this.group.position.y = this.baseY + eased * 0.016;
      for (const glyph of this.glyphs) glyph.material.uniforms.uOpacity.value = 1 - eased;
      this.pen.visible = false;
      this.penTrail.visible = false;
      if (t >= 1) {
        this.group.visible = false;
        this.active = false;
      }
    }
  }

  /** A world-space point at the heart of the writing, for the focus rack. */
  getFocusPoint(target: THREE.Vector3): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    return target.copy(this.focusLocal).applyMatrix4(this.group.matrixWorld);
  }

  /** Let the ink lift and fade away. */
  dissolve(now: number): void {
    if (!this.active) return;
    this.dissolveAt = Math.min(this.dissolveAt, now - this.startedAt);
  }

  clear(): void {
    for (const glyph of this.glyphs) {
      this.group.remove(glyph.mesh);
      glyph.geometry.dispose();
      glyph.material.dispose();
    }
    this.glyphs = [];
    this.active = false;
    this.group.visible = false;
    this.group.position.y = this.baseY;
    this.pen.visible = false;
    this.penTrail.visible = false;
    this.text = '';
    this.dissolveAt = Number.POSITIVE_INFINITY;
  }

  get written(): string {
    return this.text;
  }
}

/** Flatten a glyph's font-unit commands into closed, scaled contours. */
function flattenGlyph(char: string, scale: number): Contour[] {
  const data = FONT.glyphs[String(char.codePointAt(0) ?? 32)];
  if (!data || data.path.length === 0) return [];

  const contours: Contour[] = [];
  let current: THREE.Vector2[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;

  const finish = (): void => {
    const points = dedupe(current);
    if (points.length >= 3) {
      contours.push({
        points,
        area: signedArea(points),
        centroid: centroidOf(points),
      });
    }
    current = [];
  };

  for (const command of data.path) {
    switch (command[0]) {
      case 'M':
        finish();
        x = command[1];
        y = command[2];
        startX = x;
        startY = y;
        current.push(new THREE.Vector2(x * scale, y * scale));
        break;
      case 'L':
        x = command[1];
        y = command[2];
        current.push(new THREE.Vector2(x * scale, y * scale));
        break;
      case 'Q': {
        const [, cx, cy, ex, ey] = command;
        const fromX = x;
        const fromY = y;
        for (let i = 1; i <= 8; i += 1) {
          const t = i / 8;
          const mt = 1 - t;
          current.push(new THREE.Vector2(
            (mt * mt * fromX + 2 * mt * t * cx + t * t * ex) * scale,
            (mt * mt * fromY + 2 * mt * t * cy + t * t * ey) * scale,
          ));
        }
        x = ex;
        y = ey;
        break;
      }
      case 'C': {
        const [, c1x, c1y, c2x, c2y, ex, ey] = command;
        const fromX = x;
        const fromY = y;
        for (let i = 1; i <= 12; i += 1) {
          const t = i / 12;
          const mt = 1 - t;
          current.push(new THREE.Vector2(
            (mt ** 3 * fromX + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t ** 3 * ex) * scale,
            (mt ** 3 * fromY + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t ** 3 * ey) * scale,
          ));
        }
        x = ex;
        y = ey;
        break;
      }
      case 'Z':
        finish();
        x = startX;
        y = startY;
        break;
    }
  }
  finish();
  return contours;
}

export function buildGlyphGeometry(char: string, scale: number): THREE.BufferGeometry | null {
  const contours = flattenGlyph(char, scale);
  if (contours.length === 0) return null;

  // Even containment depth = filled outline; odd = counter/hole. Test a point
  // ON each contour, never its centroid: the centroid of an "o" sits inside
  // the counter, which would make the outer ring look like a hole too.
  const depth = contours.map((contour, i) =>
    contours.reduce(
      (count, other, j) =>
        i !== j && pointInPolygon(contour.points[0], other.points) ? count + 1 : count,
      0,
    ),
  );

  const outers: Contour[] = [];
  const holes: Contour[] = [];
  for (let i = 0; i < contours.length; i += 1) {
    (depth[i] % 2 === 0 ? outers : holes).push(contours[i]);
  }

  const pieces: THREE.BufferGeometry[] = [];
  for (const outer of outers) {
    const shape = new THREE.Shape(outer.points);
    for (const hole of holes) {
      if (pointInPolygon(hole.centroid, outer.points)) shape.holes.push(new THREE.Path(hole.points));
    }
    const piece = new THREE.ShapeGeometry(shape);
    if (piece.getAttribute('position').count > 0) pieces.push(piece);
  }
  if (pieces.length === 0) return null;

  const geometry = pieces.length === 1 ? pieces[0] : mergeGeometries(pieces);
  if (!geometry) return null;
  if (pieces.length > 1) for (const piece of pieces) piece.dispose();

  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return geometry;
  const width = Math.max(1e-6, box.max.x - box.min.x);
  const height = Math.max(1e-6, box.max.y - box.min.y);

  const progress = new Float32Array(position.count);
  for (let i = 0; i < position.count; i += 1) {
    const x = (position.getX(i) - box.min.x) / width;
    const y = (position.getY(i) - box.min.y) / height;
    // A slightly slanted sweep, so the ink front leans like a nib.
    progress[i] = THREE.MathUtils.clamp(x * 0.9 + y * 0.1, 0, 1);
  }
  geometry.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));
  geometry.deleteAttribute('uv');
  geometry.deleteAttribute('normal');
  return geometry;
}

function dedupe(points: THREE.Vector2[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (!previous || previous.distanceToSquared(point) > 1e-14) out.push(point.clone());
  }
  if (out.length > 2 && out[0].distanceToSquared(out[out.length - 1]) < 1e-14) out.pop();
  return out;
}

function signedArea(points: THREE.Vector2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

function centroidOf(points: THREE.Vector2[]): THREE.Vector2 {
  const centroid = new THREE.Vector2();
  for (const point of points) centroid.add(point);
  return centroid.divideScalar(points.length);
}

function pointInPolygon(point: THREE.Vector2, polygon: THREE.Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function createInkTexture(): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 249, 235, 1)');
  gradient.addColorStop(0.18, 'rgba(255, 245, 225, 0.8)');
  gradient.addColorStop(0.5, 'rgba(255, 238, 210, 0.2)');
  gradient.addColorStop(1, 'rgba(255, 238, 210, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

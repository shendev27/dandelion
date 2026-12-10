/**
 * Build-time font pipeline.
 *
 * Converts Caveat's outlines into a compact glyph map for the sky-writing
 * renderer. We deliberately do this at build time: no font parser ships to the
 * client and there is no runtime layout engine.
 *
 * Output: src/wish/glyphs.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import opentype from 'opentype.js';

type PathCommand =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

interface GlyphData {
  advanceWidth: number;
  path: PathCommand[];
}

interface GlyphMap {
  family: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  glyphs: Record<string, GlyphData>;
}

const FONT_PATH = resolve('assets/fonts/Caveat.ttf');
const OUT_PATH = resolve('src/wish/glyphs.json');

/** Latin-1 plus the typographic characters a wish is likely to contain. */
const EXTRA_CHARS = [
  '\u2018', '\u2019', '\u201c', '\u201d',
  '\u2013', '\u2014', '\u2026', '\u00a0',
];

function extractGlyphs(): GlyphMap {
  const buffer = readFileSync(FONT_PATH);
  const font = opentype.parse(
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  );

  const glyphs: Record<string, GlyphData> = {};
  const codepoints = new Set<number>();
  for (let cp = 0x20; cp <= 0xff; cp += 1) codepoints.add(cp);
  for (const ch of EXTRA_CHARS) codepoints.add(ch.codePointAt(0) ?? 0);

  for (const cp of codepoints) {
    if (cp === 0) continue;
    const glyph = font.charToGlyph(String.fromCodePoint(cp));
    if (!glyph || glyph.index === 0) continue;

    const path: PathCommand[] = [];
    for (const cmd of glyph.path.commands) {
      switch (cmd.type) {
        case 'M':
          path.push(['M', round(cmd.x), round(cmd.y)]);
          break;
        case 'L':
          path.push(['L', round(cmd.x), round(cmd.y)]);
          break;
        case 'Q':
          path.push(['Q', round(cmd.x1), round(cmd.y1), round(cmd.x), round(cmd.y)]);
          break;
        case 'C':
          path.push([
            'C',
            round(cmd.x1),
            round(cmd.y1),
            round(cmd.x2),
            round(cmd.y2),
            round(cmd.x),
            round(cmd.y),
          ]);
          break;
        case 'Z':
          path.push(['Z']);
          break;
        default:
          break;
      }
    }

    if (path.length === 0 && (glyph.advanceWidth ?? 0) <= 0) continue;
    glyphs[String(cp)] = {
      advanceWidth: round(glyph.advanceWidth ?? 0),
      path,
    };
  }

  return {
    family: 'Caveat',
    unitsPerEm: font.unitsPerEm,
    ascender: round(font.ascender),
    descender: round(font.descender),
    glyphs,
  };
}

function round(value: number | undefined): number {
  return Math.round((value ?? 0) * 10) / 10;
}

const data = extractGlyphs();
mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, `${JSON.stringify(data)}\n`);

const count = Object.keys(data.glyphs).length;
const kb = (Buffer.byteLength(JSON.stringify(data)) / 1024).toFixed(1);
console.log(`glyphs: ${count} outlines from ${data.family} (${kb} KiB) -> src/wish/glyphs.json`);

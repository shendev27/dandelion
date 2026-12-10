import { describe, expect, it } from 'vitest';
import { buildGlyphGeometry, layoutWish } from '../src/wish/handwriting';

const countChars = (text: string): number => {
  let count = 0;
  for (const ch of text) if (ch !== ' ') count += 1;
  return count;
};

describe('layoutWish', () => {
  it('lays a short wish on a single line', () => {
    const layout = layoutWish('hold the light');
    expect(layout.lines).toBe(1);
    expect(layout.glyphs.length).toBe(countChars('hold the light'));
    expect(layout.fontSize).toBeCloseTo(0.0125, 4);
    expect(layout.width).toBeLessThanOrEqual(0.102);
  });

  it('keeps every character of a long wish', () => {
    const text = 'a little more time with the people i love and fewer worries';
    const layout = layoutWish(text);
    expect(layout.lines).toBeLessThanOrEqual(3);
    expect(layout.glyphs.length).toBe(countChars(text));
    expect(layout.glyphs.map((glyph) => glyph.char).join('')).toBe(text.replace(/ /g, ''));
    expect(layout.width).toBeLessThanOrEqual(0.102001);
  });

  it('shrinks the hand before dropping the ending', () => {
    const short = layoutWish('be here now', 0.05);
    const long = layoutWish('let the small ordinary days feel enormous', 0.05);
    expect(long.fontSize).toBeLessThan(short.fontSize);
    expect(long.lines).toBeLessThanOrEqual(3);
    expect(long.glyphs.length).toBe(countChars('let the small ordinary days feel enormous'));
  });

  it('keeps lines inside the sky and stacks them downward', () => {
    const layout = layoutWish('one two three four five six seven eight nine ten eleven twelve');
    for (const glyph of layout.glyphs) {
      expect(glyph.x).toBeGreaterThanOrEqual(0);
      expect(glyph.x + glyph.width).toBeLessThanOrEqual(0.102001);
    }
    for (let i = 1; i < layout.glyphs.length; i += 1) {
      const previous = layout.glyphs[i - 1];
      const glyph = layout.glyphs[i];
      if (glyph.line > previous.line) expect(glyph.baseline).toBeLessThan(previous.baseline);
    }
  });

  it('returns nothing for blank input', () => {
    expect(layoutWish('   ').glyphs).toHaveLength(0);
    expect(layoutWish('').glyphs).toHaveLength(0);
  });
});

describe('buildGlyphGeometry', () => {
  it('fills every letter and digit', () => {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const missing: string[] = [];
    for (const ch of chars) {
      const geometry = buildGlyphGeometry(ch, 0.0000125);
      const count = geometry?.getAttribute('position').count ?? 0;
      if (count === 0) missing.push(ch);
      geometry?.dispose();
    }
    expect(missing).toEqual([]);
  });

  it('tessellates counters instead of dropping the glyph', () => {
    // The bug this guards against: an "o" outer ring was classified as a hole
    // because its centroid lies inside its own counter.
    for (const ch of 'oaeypdq0896g') {
      const geometry = buildGlyphGeometry(ch, 0.0000125);
      expect(geometry?.getAttribute('position').count ?? 0).toBeGreaterThan(12);
      geometry?.dispose();
    }
  });
});

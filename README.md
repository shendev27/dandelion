# dandelion

Make a wish, then blow a photoreal dandelion apart with your breath.

An in-browser WebGL experience: one dandelion in golden-hour light, a real
microphone reading your breath, and a wish that writes itself across the sky.

## Stack

- Vite + TypeScript
- Three.js (WebGL 2) + `postprocessing` (pmndrs)
- Web Audio API — breath detection runs locally, nothing is uploaded
- Poly Haven CC0 HDRI, OFL fonts

## Scripts

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # glyphs + typecheck + production build
npm run preview
npm run typecheck
npm test           # unit tests (Vitest)
npm run test:e2e   # Playwright, uses a fake microphone
```

## Credits

- `public/hdri/grasslands_sunset_1k.hdr` — Poly Haven, CC0.
- `public/fonts/cormorant-garamond.ttf` — Cormorant Garamond, SIL OFL.
- `assets/fonts/Caveat.ttf` — Caveat, SIL OFL.

See `agents/SPEC.md` for the full design and architecture (local only).

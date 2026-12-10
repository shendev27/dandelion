/**
 * Pure DSP helpers for blow detection.
 *
 * Breath is broadband noise; speech is harmonic. These functions turn one frame
 * of `AnalyserNode.getFloatFrequencyData` into the two numbers that separate
 * them: spectral flatness and a harmonic peak ratio. Everything is pure so the
 * detector can be exercised with synthetic spectra in unit tests.
 */

/** Clamp a value into [0, 1]. */
export function saturate(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Hermite smoothstep between two edges. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = saturate((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Linear RMS amplitude (0..1) to dBFS, floored so log stays finite. */
export function rmsToDb(rms: number): number {
  return 20 * Math.log10(Math.max(rms, 1e-8));
}

export interface SpectralMetrics {
  /** Geometric mean / arithmetic mean of the breath band's power. 1 = noise. */
  flatness: number;
  /** Mean of the loudest few bins over the band mean. High for harmonics. */
  peakRatio: number;
}

export interface Band {
  minHz?: number;
  maxHz?: number;
}

/**
 * Analyse the 300 Hz – 6 kHz band of a dBFS spectrum.
 *
 * `db` is the half-spectrum as returned by `getFloatFrequencyData`; the
 * analyser may report -Infinity or -100 for silent bins, which are clamped to a
 * floor rather than allowed to poison the geometric mean.
 */
export function spectralMetrics(
  db: Float32Array,
  sampleRate: number,
  fftSize: number,
  band: Band = {},
): SpectralMetrics {
  const minHz = band.minHz ?? 300;
  const maxHz = band.maxHz ?? 6000;
  const binHz = sampleRate / fftSize;
  const first = Math.max(1, Math.ceil(minHz / binHz));
  const last = Math.min(db.length - 1, Math.floor(maxHz / binHz));
  const count = last - first + 1;

  if (count < 3) return { flatness: 0, peakRatio: 1 };

  let linearSum = 0;
  let logSum = 0;
  let peak1 = 0;
  let peak2 = 0;
  let peak3 = 0;

  for (let i = first; i <= last; i += 1) {
    const raw = db[i];
    // Chromium's float spectrum can sit far below minDecibels; clamp to a
    // finite floor so silent bins still have a believable ratio.
    const clamped = Number.isFinite(raw) ? Math.max(raw, -200) : -200;
    const power = Math.pow(10, clamped / 10);
    linearSum += power;
    logSum += Math.log(power + 1e-20);

    if (power > peak1) {
      peak3 = peak2;
      peak2 = peak1;
      peak1 = power;
    } else if (power > peak2) {
      peak3 = peak2;
      peak2 = power;
    } else if (power > peak3) {
      peak3 = power;
    }
  }

  const mean = linearSum / count;
  const geometric = Math.exp(logSum / count);
  const flatness = geometric / (mean + 1e-20);
  const peakMean = (peak1 + peak2 + peak3) / 3;
  const peakRatio = peakMean / (mean + 1e-20);

  return {
    flatness: Math.min(1, Math.max(0, flatness)),
    peakRatio: Math.max(1, peakRatio),
  };
}

/**
 * Generate a plausible dBFS spectrum for tests: white noise with optional
 * harmonics. Not used at runtime; living here keeps unit tests dependency-free.
 */
export interface SyntheticSpectrumOptions {
  bins: number;
  floorDb?: number;
  slopeDbPerOctave?: number;
  seed?: number;
  harmonics?: { fundamentalHz: number; sampleRate: number; fftSize: number; amplitudeDb?: number; count?: number } | null;
}

export function synthesizeSpectrum({
  bins,
  floorDb = -60,
  slopeDbPerOctave = 0,
  seed = 1,
  harmonics = null,
}: SyntheticSpectrumOptions): Float32Array {
  const rng = mulberry32(seed);
  const spectrum = new Float32Array(bins);
  const binHz = harmonics ? harmonics.sampleRate / harmonics.fftSize : 0;

  for (let i = 0; i < bins; i += 1) {
    const hz = i * binHz;
    let db = floorDb + (rng() - 0.5) * 3 - slopeDbPerOctave * Math.log2(Math.max(1, hz / 300));
    spectrum[i] = db;
  }

  if (harmonics) {
    const { fundamentalHz, amplitudeDb = 34, count = 18 } = harmonics;
    for (let h = 1; h <= count; h += 1) {
      const bin = Math.round((fundamentalHz * h) / binHz);
      if (bin >= 1 && bin < bins) {
        spectrum[bin] = Math.max(spectrum[bin], floorDb + amplitudeDb - h * 0.8);
        // A little skirt around each harmonic, like a real voice.
        if (bin > 1) spectrum[bin - 1] = Math.max(spectrum[bin - 1], floorDb + amplitudeDb * 0.45);
        if (bin + 1 < bins) spectrum[bin + 1] = Math.max(spectrum[bin + 1], floorDb + amplitudeDb * 0.45);
      }
    }
  }

  return spectrum;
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

import { describe, expect, it } from 'vitest';
import {
  rmsToDb,
  spectralMetrics,
  synthesizeSpectrum,
} from '../src/audio/blowMetrics';

const SAMPLE_RATE = 48_000;
const FFT_SIZE = 4096;
const BINS = FFT_SIZE / 2;

describe('rmsToDb', () => {
  it('maps amplitudes to dBFS', () => {
    expect(rmsToDb(1)).toBeCloseTo(0);
    expect(rmsToDb(0.1)).toBeCloseTo(-20);
    expect(rmsToDb(0.001)).toBeCloseTo(-60);
  });

  it('floors silence instead of returning -Infinity', () => {
    expect(Number.isFinite(rmsToDb(0))).toBe(true);
  });
});

describe('spectralMetrics', () => {
  it('scores white noise as broadband', () => {
    const spectrum = synthesizeSpectrum({ bins: BINS, floorDb: -55, seed: 7 });
    const metrics = spectralMetrics(spectrum, SAMPLE_RATE, FFT_SIZE);

    expect(metrics.flatness).toBeGreaterThan(0.6);
    expect(metrics.peakRatio).toBeLessThan(15);
  });

  it('scores a voiced spectrum as harmonic', () => {
    const spectrum = synthesizeSpectrum({
      bins: BINS,
      floorDb: -70,
      seed: 11,
      harmonics: {
        fundamentalHz: 140,
        sampleRate: SAMPLE_RATE,
        fftSize: FFT_SIZE,
        amplitudeDb: 44,
        count: 34,
      },
    });
    const metrics = spectralMetrics(spectrum, SAMPLE_RATE, FFT_SIZE);

    expect(metrics.flatness).toBeLessThan(0.2);
    expect(metrics.peakRatio).toBeGreaterThan(20);
  });

  it('keeps silence finite', () => {
    const spectrum = new Float32Array(BINS).fill(-100);
    const metrics = spectralMetrics(spectrum, SAMPLE_RATE, FFT_SIZE);

    expect(metrics.flatness).toBeCloseTo(1, 5);
    expect(Number.isFinite(metrics.peakRatio)).toBe(true);
  });

  it('ignores energy outside the breath band', () => {
    const lowRumble = new Float32Array(BINS).fill(-100);
    for (let i = 1; i < 20; i += 1) lowRumble[i] = -20;

    const metrics = spectralMetrics(lowRumble, SAMPLE_RATE, FFT_SIZE);
    expect(metrics.peakRatio).toBeLessThan(1.001);
    expect(metrics.flatness).toBeCloseTo(1, 5);
  });
});

describe('synthetic helpers', () => {
  it('produces bounded flatness', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const metrics = spectralMetrics(
        synthesizeSpectrum({ bins: BINS, floorDb: -50, seed }),
        SAMPLE_RATE,
        FFT_SIZE,
      );
      expect(metrics.flatness).toBeGreaterThanOrEqual(0);
      expect(metrics.flatness).toBeLessThanOrEqual(1);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { BlowDetector, type BlowFrame } from '../src/audio/blowDetector';

const STEP = 1 / 60;

function rmsFromDb(db: number): number {
  return Math.pow(10, db / 20);
}

function frame(rmsDb: number, flatness: number, peakRatio: number): BlowFrame {
  return { rms: rmsFromDb(rmsDb), flatness, peakRatio };
}

const quiet = (rmsDb = -60): BlowFrame => frame(rmsDb, 0.75, 5);
const breath = (rmsDb = -30): BlowFrame => frame(rmsDb, 0.78, 6);
const voice = (rmsDb = -25): BlowFrame => frame(rmsDb, 0.18, 26);

function calibrate(detector: BlowDetector, levelDb = -60): void {
  detector.beginCalibration();
  const frames = Math.ceil(1.25 / STEP);
  for (let i = 0; i < frames; i += 1) detector.ingest(quiet(levelDb), STEP);
  expect(detector.isCalibrating).toBe(false);
}

function run(detector: BlowDetector, sample: BlowFrame, seconds: number): number {
  const frames = Math.round(seconds / STEP);
  let value = 0;
  for (let i = 0; i < frames; i += 1) value = detector.ingest(sample, STEP);
  return value;
}

describe('BlowDetector', () => {
  it('auto-calibrates over the configured window and stays silent', () => {
    const detector = new BlowDetector();
    expect(detector.isCalibrating).toBe(true);

    run(detector, quiet(-62), 1.1);
    expect(detector.isCalibrating).toBe(true);
    expect(detector.breath).toBe(0);

    run(detector, quiet(-62), 0.2);
    expect(detector.isCalibrating).toBe(false);
    expect(detector.debug.floorDb).toBeCloseTo(-62, 0);
  });

  it('reaches a strong breath on loud broadband noise', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    const value = run(detector, breath(-30), 0.6);
    expect(value).toBeGreaterThan(0.6);
    expect(detector.debug.active).toBe(true);
  });

  it('ignores speech even when it is louder than a breath', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    const value = run(detector, voice(-15), 1.2);
    expect(value).toBeLessThan(0.02);
    expect(detector.debug.active).toBe(false);
  });

  it('requires a soft breath to be above the noise floor', () => {
    const detector = new BlowDetector();
    calibrate(detector, -45);

    // 8 dB above a quiet room: broadband, but not enough to start.
    const tooSoft = run(detector, breath(-37), 1);
    expect(tooSoft).toBeLessThan(0.1);
  });

  it('keeps blowing through brief dips (hysteresis + release)', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    run(detector, breath(-28), 0.5);
    const during = detector.breath;
    expect(during).toBeGreaterThan(0.5);

    // A 100 ms dip is shorter than the 150 ms release window.
    run(detector, quiet(), 0.1);
    expect(detector.debug.active).toBe(true);
    expect(detector.breath).toBeGreaterThan(0.2);
  });

  it('falls back to zero after the release window', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    run(detector, breath(-28), 0.6);
    run(detector, quiet(), 0.05);
    const shortlyAfter = detector.breath;
    run(detector, quiet(), 0.5);
    const later = detector.breath;

    expect(shortlyAfter).toBeGreaterThan(0.1);
    expect(later).toBeLessThan(0.03);
    expect(detector.debug.active).toBe(false);
  });

  it('bridges a 100 ms gap but not a 300 ms gap', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    run(detector, breath(-28), 0.4);
    run(detector, quiet(), 0.1);
    expect(detector.debug.active).toBe(true);

    run(detector, breath(-28), 0.3);
    run(detector, quiet(), 0.32);
    expect(detector.debug.active).toBe(false);
  });

  it('adapts its floor to slow room-noise drift', () => {
    const detector = new BlowDetector();
    calibrate(detector, -70);

    run(detector, quiet(-64), 5);
    const floor = detector.debug.floorDb;
    expect(floor).toBeGreaterThan(-69);

    const value = run(detector, breath(floor + 30), 0.6);
    expect(value).toBeGreaterThan(0.5);
  });

  it('uses the median calibration sample so a cough cannot poison the floor', () => {
    const detector = new BlowDetector();
    detector.beginCalibration();

    const frames = Math.ceil(1.25 / STEP);
    for (let i = 0; i < frames; i += 1) {
      detector.ingest(i < 20 ? breath(-20) : quiet(-65), STEP);
    }

    expect(detector.isCalibrating).toBe(false);
    expect(detector.debug.floorDb).toBeLessThan(-60);
  });

  it('resets breath without losing calibration', () => {
    const detector = new BlowDetector();
    calibrate(detector);

    run(detector, breath(-28), 0.5);
    expect(detector.breath).toBeGreaterThan(0.5);

    detector.reset();
    expect(detector.breath).toBe(0);
    expect(detector.isCalibrating).toBe(false);
  });
});

/**
 * Turns per-frame microphone metrics into a smooth `breath` value in [0, 1].
 *
 * The scoring is deliberately conservative: the level must clear the calibrated
 * room noise, the spectrum must look like noise rather than a voice, and the
 * whole thing is gated by hysteresis so a single loud syllable cannot start a
 * blow. A short release window bridges the natural gaps in a breath.
 */
import { rmsToDb, saturate, smoothstep } from './blowMetrics';

export interface BlowFrame {
  /** Linear RMS from the time-domain analyser frame (0..1). */
  rms: number;
  /** Spectral flatness of the breath band (0 = tonal, 1 = white). */
  flatness: number;
  /** Loudest-bin / mean power ratio; high for voiced speech. */
  peakRatio: number;
}

export interface BlowDebug {
  rmsDb: number;
  floorDb: number;
  overDb: number;
  flatness: number;
  peakRatio: number;
  raw: number;
  breath: number;
  active: boolean;
  calibrating: boolean;
  calibrationProgress: number;
}

export interface BlowDetectorOptions {
  startThreshold?: number;
  sustainThreshold?: number;
  releaseSeconds?: number;
  attackTau?: number;
  releaseTau?: number;
  calibrationSeconds?: number;
  levelStartDb?: number;
  levelFullDb?: number;
  flatnessStart?: number;
  flatnessFull?: number;
  peakStart?: number;
  peakFull?: number;
}

const DEFAULTS: Required<BlowDetectorOptions> = {
  startThreshold: 0.35,
  sustainThreshold: 0.22,
  releaseSeconds: 0.15,
  attackTau: 0.045,
  releaseTau: 0.12,
  calibrationSeconds: 1.2,
  levelStartDb: 6,
  levelFullDb: 24,
  flatnessStart: 0.3,
  flatnessFull: 0.58,
  peakStart: 14,
  peakFull: 28,
};

export class BlowDetector {
  readonly options: Required<BlowDetectorOptions>;

  private readonly calibrationSamples: number[] = [];
  private calibrationLeft: number;
  private calibrationTotal: number;
  private floorDb = -60;
  private calibrated = false;
  private breathValue = 0;
  private active = false;
  private releaseLeft = 0;
  private last: BlowDebug = {
    rmsDb: -120,
    floorDb: -60,
    overDb: 0,
    flatness: 0,
    peakRatio: 1,
    raw: 0,
    breath: 0,
    active: false,
    calibrating: true,
    calibrationProgress: 0,
  };

  constructor(options: BlowDetectorOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.calibrationTotal = this.options.calibrationSeconds;
    this.calibrationLeft = this.calibrationTotal;
  }

  get breath(): number {
    return this.breathValue;
  }

  get isCalibrating(): boolean {
    return !this.calibrated;
  }

  get debug(): BlowDebug {
    return this.last;
  }

  beginCalibration(seconds = this.options.calibrationSeconds): void {
    this.calibrationSamples.length = 0;
    this.calibrationTotal = Math.max(0.2, seconds);
    this.calibrationLeft = this.calibrationTotal;
    this.calibrated = false;
    this.breathValue = 0;
    this.active = false;
    this.releaseLeft = 0;
  }

  reset(): void {
    this.breathValue = 0;
    this.active = false;
    this.releaseLeft = 0;
  }

  /**
   * Feed one frame. `dt` is seconds since the previous frame. Returns the
   * smoothed breath value. While calibrating this always returns 0.
   */
  ingest(frame: BlowFrame, dt: number): number {
    // The detector's clock must follow wall time: on a slow machine a frame can
    // take far longer than a filter step, and calibration would otherwise crawl.
    const step = Math.min(Math.max(dt, 0), 0.5);
    // Filter coefficients stay stable with a smaller step.
    const filterStep = Math.min(step, 0.1);
    const rmsDb = rmsToDb(frame.rms);

    if (!this.calibrated) {
      if (step > 0) {
        this.calibrationSamples.push(rmsDb);
        this.calibrationLeft -= step;
      }

      if (this.calibrationLeft <= 0) {
        this.finishCalibration();
      }

      this.last = {
        rmsDb,
        floorDb: this.floorDb,
        overDb: rmsDb - this.floorDb,
        flatness: frame.flatness,
        peakRatio: frame.peakRatio,
        raw: 0,
        breath: 0,
        active: false,
        calibrating: true,
        calibrationProgress: this.calibrationProgress,
      };
      return 0;
    }

    const overDb = rmsDb - this.floorDb;
    const level = smoothstep(this.options.levelStartDb, this.options.levelFullDb, overDb);
    const noise = smoothstep(this.options.flatnessStart, this.options.flatnessFull, frame.flatness);
    const notVoiced = 1 - smoothstep(this.options.peakStart, this.options.peakFull, frame.peakRatio);
    const raw = level * noise * notVoiced;

    if (this.active) {
      if (raw >= this.options.sustainThreshold) {
        this.releaseLeft = this.options.releaseSeconds;
      } else {
        this.releaseLeft -= filterStep;
        if (this.releaseLeft <= 0) this.active = false;
      }
    } else if (raw >= this.options.startThreshold) {
      this.active = true;
      this.releaseLeft = this.options.releaseSeconds;
    }

    const target = this.active ? raw : 0;
    if (filterStep > 0) {
      const tau = target > this.breathValue ? this.options.attackTau : this.options.releaseTau;
      const alpha = 1 - Math.exp(-filterStep / tau);
      this.breathValue += (target - this.breathValue) * alpha;
    }
    this.breathValue = saturate(this.breathValue);

    // Track slow room-noise drift, but only while genuinely quiet. This keeps
    // the start threshold meaningful over a long session without ever adapting
    // to the user's own breath.
    if (!this.active && raw < this.options.startThreshold * 0.5 && step > 0) {
      if (rmsDb < this.floorDb + this.options.levelStartDb + 1) {
        const alpha = 1 - Math.exp(-step / 4);
        this.floorDb += (rmsDb - this.floorDb) * alpha;
        this.floorDb = Math.min(-20, Math.max(-90, this.floorDb));
      }
    }

    this.last = {
      rmsDb,
      floorDb: this.floorDb,
      overDb,
      flatness: frame.flatness,
      peakRatio: frame.peakRatio,
      raw,
      breath: this.breathValue,
      active: this.active,
      calibrating: false,
      calibrationProgress: 1,
    };

    return this.breathValue;
  }

  private get calibrationProgress(): number {
    if (this.calibrationTotal <= 0) return 1;
    return saturate(1 - this.calibrationLeft / this.calibrationTotal);
  }

  private finishCalibration(): void {
    const samples = this.calibrationSamples;
    if (samples.length >= 5) {
      samples.sort((a, b) => a - b);
      // Median, so a cough or a word during calibration cannot set the floor.
      this.floorDb = samples[Math.floor(samples.length / 2)];
    }
    this.calibrationSamples.length = 0;
    this.calibrated = true;
    this.calibrationLeft = 0;
    this.breathValue = 0;
    this.active = false;
    this.releaseLeft = 0;
  }
}

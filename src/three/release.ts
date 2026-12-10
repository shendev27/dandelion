/**
 * Pure release scheduler for the seed head.
 *
 * Each seed needs a certain cumulative "breath exposure" before it lets go.
 * Exposure accumulates with breath strength, but releases are rate-limited so
 * even a very hard blow peels the head off in a cascade instead of dumping every
 * seed in one frame. Once a seed's threshold is crossed it waits in a queue
 * until the budget allows it to detach.
 *
 * No Three.js here on purpose: this is the part worth unit-testing.
 */
export interface ReleaseSchedulerOptions {
  /** Seconds of full-strength breath to clear the whole head. */
  maxExposure?: number;
  /** Releases per second at breath 0..1. */
  minRate?: number;
  maxRate?: number;
  /** Maximum releases banked in one frame, to keep a burst from dumping. */
  burst?: number;
  /** Exposure rate multiplier at full breath, relative to `maxExposure`. */
  exposureGain?: number;
}

export const RELEASE_DEFAULTS: Required<ReleaseSchedulerOptions> = {
  maxExposure: 2.4,
  minRate: 6,
  maxRate: 46,
  burst: 16,
  exposureGain: 1.35,
};

export class ReleaseScheduler {
  readonly options: Required<ReleaseSchedulerOptions>;
  readonly thresholds: number[];

  exposure = 0;
  budget = 0;
  released = 0;

  private readonly order: number[];
  private cursor = 0;

  constructor(thresholds: number[], options: ReleaseSchedulerOptions = {}) {
    this.options = { ...RELEASE_DEFAULTS, ...options };
    this.thresholds = thresholds;
    this.order = thresholds
      .map((threshold, index) => ({ threshold, index }))
      .sort((a, b) => a.threshold - b.threshold || a.index - b.index)
      .map((entry) => entry.index);
  }

  get total(): number {
    return this.thresholds.length;
  }

  get fraction(): number {
    return this.total === 0 ? 1 : this.released / this.total;
  }

  /**
   * Advance one frame. Returns the seed indices that should detach now.
   * `breath` is the smoothed 0..1 detector value.
   */
  ingest(breath: number, dt: number): number[] {
    const clamped = Math.min(Math.max(breath, 0), 1);
    const step = Math.min(Math.max(dt, 0), 0.5);
    if (step <= 0) return [];

    // Gentle puffs still make progress; strong breaths clear the head faster
    // than a linear model would, because the airflow itself does more work.
    if (clamped > 0.06) {
      this.exposure += step * clamped * (0.55 + 0.8 * clamped) * this.options.exposureGain;
      this.budget = Math.min(
        this.options.burst,
        this.budget + step * (this.options.minRate + (this.options.maxRate - this.options.minRate) * clamped),
      );
    } else {
      this.budget = 0;
      return [];
    }

    const out: number[] = [];
    while (
      this.cursor < this.order.length &&
      this.budget >= 1 &&
      this.thresholds[this.order[this.cursor]] <= this.exposure
    ) {
      out.push(this.order[this.cursor]);
      this.cursor += 1;
      this.released += 1;
      this.budget -= 1;
    }

    return out;
  }

  /** Release everything left, without waiting for thresholds or budget. */
  forceReleaseAll(): number[] {
    const out: number[] = [];
    while (this.cursor < this.order.length) {
      out.push(this.order[this.cursor]);
      this.cursor += 1;
      this.released += 1;
    }
    this.budget = 0;
    return out;
  }

  reset(): void {
    this.exposure = 0;
    this.budget = 0;
    this.released = 0;
    this.cursor = 0;
  }
}

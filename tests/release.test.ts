import { describe, expect, it } from 'vitest';
import { ReleaseScheduler } from '../src/three/release';

const STEP = 1 / 60;

function run(scheduler: ReleaseScheduler, breath: number, seconds: number): number[] {
  const released: number[] = [];
  const frames = Math.round(seconds / STEP);
  for (let i = 0; i < frames; i += 1) released.push(...scheduler.ingest(breath, STEP));
  return released;
}

describe('ReleaseScheduler', () => {
  it('does nothing without breath', () => {
    const scheduler = new ReleaseScheduler([0, 0.1, 0.2]);
    expect(run(scheduler, 0, 2)).toEqual([]);
    expect(scheduler.exposure).toBe(0);
    expect(scheduler.fraction).toBe(0);
  });

  it('holds seeds whose threshold has not been reached', () => {
    const scheduler = new ReleaseScheduler([0.5]);
    expect(run(scheduler, 1, 0.2)).toEqual([]);
    expect(scheduler.exposure).toBeLessThan(0.5);
  });

  it('releases every seed after enough exposure', () => {
    const thresholds = Array.from({ length: 40 }, (_, i) => (i / 40) * 0.8);
    const scheduler = new ReleaseScheduler(thresholds);
    const released = run(scheduler, 1, 4);

    expect(new Set(released).size).toBe(40);
    expect(scheduler.fraction).toBe(1);
  });

  it('rate-limits a hard blow instead of dumping every seed at once', () => {
    const thresholds = new Array<number>(60).fill(0.01);
    const scheduler = new ReleaseScheduler(thresholds, { burst: 3 });

    const first = scheduler.ingest(1, STEP);
    expect(first.length).toBeLessThanOrEqual(3);

    const afterTenth = run(scheduler, 1, 10 * STEP);
    expect(afterTenth.length).toBeGreaterThanOrEqual(4);
    expect(afterTenth.length).toBeLessThanOrEqual(10);
  });

  it('clears the head faster with a stronger breath', () => {
    const thresholds = new Array<number>(40).fill(2);
    const weak = new ReleaseScheduler(thresholds);
    const strong = new ReleaseScheduler(thresholds);

    run(weak, 0.25, 3);
    run(strong, 1, 3);

    expect(strong.fraction).toBe(1);
    expect(weak.fraction).toBeLessThan(0.2);
  });

  it('keeps thresholds and returns each seed once', () => {
    const thresholds = [0.3, 0.1, 0.2, 0.4];
    const scheduler = new ReleaseScheduler(thresholds);
    const released = run(scheduler, 1, 4);

    expect(released.sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    expect(scheduler.released).toBe(4);
  });

  it('resets to a full head', () => {
    const scheduler = new ReleaseScheduler([0, 0.05, 0.1]);
    run(scheduler, 1, 2);
    expect(scheduler.fraction).toBe(1);

    scheduler.reset();
    expect(scheduler.fraction).toBe(0);
    expect(run(scheduler, 1, 2)).toHaveLength(3);
  });
});

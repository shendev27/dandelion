/**
 * One input abstraction for both breath sources: the microphone (preferred) or
 * a press-and-hold fallback so the experience is fully playable when the mic is
 * denied or missing.
 */
import { BlowSource, MicrophoneError, type MicFailure } from './blowSource';
import type { BlowDebug } from './blowDetector';

export type BreathMode = 'idle' | 'microphone' | 'fallback';

export type MicrophoneResult =
  | { ok: true }
  | { ok: false; reason: MicFailure };

const IDLE_DEBUG: BlowDebug = {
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

export class BreathInput {
  mode: BreathMode = 'idle';
  private source: BlowSource | null = null;
  private held = false;
  private fallbackValue = 0;

  async useMicrophone(): Promise<MicrophoneResult> {
    try {
      this.source = await BlowSource.open();
      this.mode = 'microphone';
      return { ok: true };
    } catch (error) {
      const reason = error instanceof MicrophoneError ? error.kind : 'failed';
      return { ok: false, reason };
    }
  }

  useFallback(): void {
    this.source?.dispose();
    this.source = null;
    this.mode = 'fallback';
    this.fallbackValue = 0;
  }

  setHeld(held: boolean): void {
    this.held = held;
  }

  get microphone(): BlowSource | null {
    return this.source;
  }

  get isCalibrating(): boolean {
    return this.source?.isCalibrating ?? false;
  }

  get debug(): BlowDebug {
    return this.source?.debug ?? {
      ...IDLE_DEBUG,
      calibrating: false,
      calibrationProgress: 1,
      breath: this.fallbackValue,
    };
  }

  sample(dt: number): number {
    if (this.source) return this.source.sample(dt);

    if (this.mode === 'fallback') {
      const target = this.held ? 1 : 0;
      const tau = this.held ? 0.35 : 0.3;
      const alpha = 1 - Math.exp(-Math.min(Math.max(dt, 0), 0.1) / tau);
      this.fallbackValue += (target - this.fallbackValue) * alpha;
      return this.fallbackValue;
    }

    return 0;
  }

  reset(): void {
    this.source?.detector.reset();
    this.fallbackValue = 0;
    this.held = false;
  }

  dispose(): void {
    this.source?.dispose();
    this.source = null;
    this.mode = 'idle';
  }
}

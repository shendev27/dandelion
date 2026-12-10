import type { BreathInput } from './breathInput';

/**
 * Press D for a live detector readout. Tuning a blow detector without seeing
 * the numbers is guesswork; this is the instrument panel.
 */
export class AudioReadout {
  private readonly root: HTMLPreElement;
  private visible = false;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  constructor() {
    this.root = document.createElement('pre');
    this.root.className = 'audio-debug';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    document.body.append(this.root);

    this.onKeyDown = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== 'd' && event.key !== 'D') return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        return;
      }
      this.toggle();
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.hidden = !this.visible;
    if (!this.visible) this.root.textContent = '';
  }

  update(input: BreathInput, releasedFraction = 0): void {
    if (!this.visible) return;

    const debug = input.debug;
    const bar = '█'.repeat(Math.round(debug.breath * 20)).padEnd(20, '·');
    this.root.textContent = [
      `mode      ${input.mode}${debug.calibrating ? ` · calibrating ${Math.round(debug.calibrationProgress * 100)}%` : ''}`,
      `rms       ${debug.rmsDb.toFixed(1)} dB   floor ${debug.floorDb.toFixed(1)} dB   over ${debug.overDb.toFixed(1)} dB`,
      `flatness  ${debug.flatness.toFixed(2)}   peak ratio ${debug.peakRatio.toFixed(1)}`,
      `raw       ${debug.raw.toFixed(2)}   ${debug.active ? 'BLOWING' : 'quiet'}`,
      `breath    [${bar}] ${debug.breath.toFixed(2)}   head ${Math.round(releasedFraction * 100)}% bare`,
    ].join('\n');
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}

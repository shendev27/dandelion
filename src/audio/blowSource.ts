/**
 * Microphone → analyser → BlowDetector.
 *
 * The analyser deliberately has smoothing disabled: the detector owns all
 * temporal filtering so its behaviour is identical in tests and on a device.
 */
import { BlowDetector, type BlowDebug, type BlowDetectorOptions } from './blowDetector';
import { spectralMetrics } from './blowMetrics';

export type MicFailure = 'denied' | 'unavailable' | 'unsupported' | 'failed';

export class MicrophoneError extends Error {
  readonly kind: MicFailure;

  constructor(kind: MicFailure, message: string) {
    super(message);
    this.name = 'MicrophoneError';
    this.kind = kind;
  }
}

export interface BlowSourceOptions extends BlowDetectorOptions {
  fftSize?: number;
  highpassHz?: number;
  /** Reuse an AudioContext created inside a user gesture. */
  context?: AudioContext;
}

export class BlowSource {
  readonly context: AudioContext;
  readonly detector: BlowDetector;
  readonly sampleRate: number;

  private readonly stream: MediaStream;
  private readonly analyser: AnalyserNode;
  private readonly timeData: Float32Array<ArrayBuffer>;
  private readonly freqData: Float32Array<ArrayBuffer>;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly highpass: BiquadFilterNode;
  private disposed = false;

  private constructor(
    context: AudioContext,
    stream: MediaStream,
    options: BlowSourceOptions,
  ) {
    this.context = context;
    this.stream = stream;
    this.sampleRate = context.sampleRate;
    this.detector = new BlowDetector(options);

    const fftSize = options.fftSize ?? 4096;
    this.source = context.createMediaStreamSource(stream);
    this.highpass = context.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.frequency.value = options.highpassHz ?? 120;
    this.highpass.Q.value = 0.7;

    this.analyser = context.createAnalyser();
    this.analyser.fftSize = fftSize;
    this.analyser.smoothingTimeConstant = 0;
    this.analyser.minDecibels = -110;
    this.analyser.maxDecibels = -10;

    this.source.connect(this.highpass);
    this.highpass.connect(this.analyser);
    // Deliberately not connected to the destination: no monitoring, no feedback.

    this.timeData = new Float32Array(this.analyser.fftSize);
    this.freqData = new Float32Array(this.analyser.frequencyBinCount);
  }

  static async open(options: BlowSourceOptions = {}): Promise<BlowSource> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicrophoneError('unsupported', 'Microphone capture is not available.');
    }

    // Create and resume the context synchronously, while the click that asked
    // for the microphone is still the active user gesture.
    const context = options.context ?? new AudioContext({ latencyHint: 'interactive' });
    if (context.state === 'suspended') void context.resume();

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });
    } catch (error) {
      if (!options.context) void context.close();
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new MicrophoneError('denied', 'Microphone permission was declined.');
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new MicrophoneError('unavailable', 'No microphone was found.');
      }
      throw new MicrophoneError('failed', 'The microphone could not be opened.');
    }

    try {
      return new BlowSource(context, stream, options);
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      if (!options.context) void context.close();
      throw new MicrophoneError('failed', error instanceof Error ? error.message : 'Audio could not start.');
    }
  }

  /** Read one analyser frame and advance the detector. Returns breath 0..1. */
  sample(dt: number): number {
    if (this.disposed) return 0;

    this.analyser.getFloatTimeDomainData(this.timeData);
    let sum = 0;
    for (let i = 0; i < this.timeData.length; i += 1) {
      const value = this.timeData[i];
      sum += value * value;
    }
    const rms = Math.sqrt(sum / this.timeData.length);

    this.analyser.getFloatFrequencyData(this.freqData);
    const metrics = spectralMetrics(this.freqData, this.sampleRate, this.analyser.fftSize);

    return this.detector.ingest({ rms, ...metrics }, dt);
  }

  beginCalibration(seconds?: number): void {
    this.detector.beginCalibration(seconds);
  }

  get isCalibrating(): boolean {
    return this.detector.isCalibrating;
  }

  get debug(): BlowDebug {
    return this.detector.debug;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.source.disconnect();
    this.highpass.disconnect();
    this.analyser.disconnect();
    for (const track of this.stream.getTracks()) track.stop();
    void this.context.close();
  }
}

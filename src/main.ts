import './styles.css';
import * as THREE from 'three';
import { BreathInput } from './audio/breathInput';
import { AudioReadout } from './audio/debugReadout';
import { CameraRig, trackPointer } from './three/cameraRig';
import { createBackdrop } from './three/backdrop';
import { Dandelion } from './three/dandelion';
import { Motes } from './three/motes';
import { Stage } from './three/scene';
import type { SkyWish } from './wish/handwriting';

const QUALITY = {
  seedCount: 200,
  hairCount: 62,
  hairSegments: 5,
  multisampling: 0,
  maxPixelRatio: 1.75,
};

const MIN_LOADING_MS = 1400;

type Phase =
  | 'intro'
  | 'requesting'
  | 'calibrating'
  | 'ready'
  | 'blowing'
  | 'fallback'
  | 'wish'
  | 'sealing'
  | 'settle';

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  const loading = document.querySelector<HTMLElement>('#loading');
  const intro = document.querySelector<HTMLElement>('#intro');
  const status = document.querySelector<HTMLElement>('#loading-status');
  const begin = document.querySelector<HTMLButtonElement>('#begin');
  const rite = document.querySelector<HTMLElement>('#rite');
  const riteEyebrow = document.querySelector<HTMLElement>('#rite-eyebrow');
  const riteTitle = document.querySelector<HTMLElement>('#rite-title');
  const riteHint = document.querySelector<HTMLElement>('#rite-hint');
  const calibration = document.querySelector<HTMLElement>('#calibration');
  const calibrationBar = calibration?.querySelector<HTMLElement>('span');
  const holdButton = document.querySelector<HTMLButtonElement>('#hold');
  const wishPanel = document.querySelector<HTMLElement>('#wish');
  const wishForm = document.querySelector<HTMLFormElement>('#wish-form');
  const wishInput = document.querySelector<HTMLInputElement>('#wish-input');
  const settlePanel = document.querySelector<HTMLElement>('#settle');
  const againButton = document.querySelector<HTMLButtonElement>('#again');
  const wishCaption = document.querySelector<HTMLElement>('#wish-caption');

  if (!canvas || !loading || !intro) throw new Error('Missing scene shell elements');
  if (!begin || !rite || !riteEyebrow || !riteTitle || !riteHint || !calibration || !calibrationBar || !holdButton) {
    throw new Error('Missing intake UI elements');
  }
  if (!wishPanel || !wishForm || !wishInput || !settlePanel || !againButton || !wishCaption) {
    throw new Error('Missing wish UI elements');
  }

  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) {
    if (status) status.textContent = 'this experience needs webgl 2';
    return;
  }

  const setStatus = (text: string): void => {
    if (status) status.textContent = text;
  };

  const start = performance.now();

  const rig = new CameraRig(window.innerWidth / window.innerHeight);
  const stage = new Stage({
    canvas,
    camera: rig.camera,
    multisampling: QUALITY.multisampling,
    maxPixelRatio: QUALITY.maxPixelRatio,
  });

  const dandelion = new Dandelion({
    seedCount: QUALITY.seedCount,
    hairCount: QUALITY.hairCount,
    hairSegments: QUALITY.hairSegments,
  });
  stage.scene.add(dandelion.root);

  const motes = new Motes(150);
  stage.scene.add(motes.points);
  stage.scene.add(createBackdrop());

  await stage.loadEnvironment(setStatus);

  const resize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    stage.resize(width, height);
    rig.setAspect(width / height);
    motes.setViewportHeight(height, stage.pixelRatio);
  };

  resize();
  window.addEventListener('resize', resize);
  const stopPointer = trackPointer(rig);

  const breath = new BreathInput();
  const readout = new AudioReadout();
  const blow = new THREE.Vector3(0, 0, -1);
  const headFocus = new THREE.Vector3();
  const skyFocus = new THREE.Vector3();
  let phase: Phase = 'intro';
  let riteTimer = 0;
  let holdBound = false;
  let fallbackCopy = '';
  let sky: SkyWish | null = null;
  let skyPromise: Promise<SkyWish> | null = null;
  let settleQueued = false;
  let settleTimer = 0;
  let dissolveTimer = 0;
  let sealStartedAt = -1;
  let surge = 0;

  const showRite = (eyebrow: string, title: string, hint: string): void => {
    riteEyebrow.textContent = eyebrow;
    riteTitle.textContent = title;
    riteHint.textContent = hint;
    rite.classList.remove('is-hidden');
  };

  const hideRite = (): void => {
    if (riteTimer) {
      window.clearTimeout(riteTimer);
      riteTimer = 0;
    }
    rite.classList.add('is-hidden');
  };

  const scheduleRiteHide = (delay: number): void => {
    if (riteTimer) window.clearTimeout(riteTimer);
    riteTimer = window.setTimeout(() => {
      riteTimer = 0;
      if (phase === 'ready') hideRite();
    }, delay);
  };

  const pressHold = (): void => {
    breath.setHeld(true);
    holdButton.classList.add('is-held');
  };

  const releaseHold = (): void => {
    breath.setHeld(false);
    holdButton.classList.remove('is-held');
  };

  const bindHold = (): void => {
    if (holdBound) return;
    holdBound = true;

    holdButton.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      holdButton.setPointerCapture(event.pointerId);
      pressHold();
    });
    holdButton.addEventListener('pointerup', releaseHold);
    holdButton.addEventListener('pointercancel', releaseHold);
    window.addEventListener('pointerup', releaseHold);
    window.addEventListener('blur', releaseHold);

    window.addEventListener('keydown', (event) => {
      if (phase !== 'fallback' || event.code !== 'Space') return;
      event.preventDefault();
      if (!event.repeat) pressHold();
    });
    window.addEventListener('keyup', (event) => {
      if (event.code === 'Space') releaseHold();
    });
  };

  const startFallback = (reason: 'denied' | 'unavailable' | 'unsupported' | 'failed'): void => {
    breath.useFallback();
    phase = 'fallback';
    calibration.hidden = true;
    holdButton.hidden = false;
    bindHold();

    const denied = reason === 'denied';
    fallbackCopy = denied
      ? 'permission was declined — press and hold, or hold space'
      : 'no microphone was found — press and hold, or hold space';
    showRite('no microphone', 'hold to blow', fallbackCopy);
  };

  const ensureSky = (): Promise<SkyWish> => {
    if (sky) return Promise.resolve(sky);
    if (!skyPromise) {
      // The glyph outlines are a few hundred kilobytes; the wish engine only
      // arrives once someone has blown far enough to need it.
      skyPromise = import('./wish/handwriting').then(({ SkyWish: Sky }) => {
        const instance = new Sky();
        stage.scene.add(instance.group);
        sky = instance;
        return instance;
      });
    }
    return skyPromise;
  };

  const openWish = (): void => {
    if (phase !== 'blowing' && phase !== 'fallback') return;
    phase = 'wish';
    hideRite();
    wishPanel.classList.remove('is-hidden');
    void ensureSky();
    window.setTimeout(() => {
      if (phase === 'wish') wishInput.focus({ preventScroll: true });
    }, 900);
  };

  const sealWish = (text: string): void => {
    if (phase !== 'wish') return;
    phase = 'sealing';
    hideRite();
    wishPanel.classList.add('is-hidden');
    wishCaption.textContent = `your wish: ${text}`;
    sealStartedAt = wishTime;
    settleQueued = false;
    surge = 0;
    void ensureSky().then((wish) => {
      if (phase === 'sealing') wish.write(text, wishTime);
    });
  };

  const showSettle = (): void => {
    if (phase !== 'sealing') return;
    phase = 'settle';
    settlePanel.classList.remove('is-hidden');
    // Let the words stay long enough to be read, then lift them into the light.
    dissolveTimer = window.setTimeout(() => {
      dissolveTimer = 0;
      sky?.dissolve(wishTime);
    }, 9000);
  };

  const clearWishTimers = (): void => {
    if (settleTimer) {
      window.clearTimeout(settleTimer);
      settleTimer = 0;
    }
    if (dissolveTimer) {
      window.clearTimeout(dissolveTimer);
      dissolveTimer = 0;
    }
  };

  const resetExperience = (): void => {
    if (phase !== 'settle') return;
    clearWishTimers();
    settlePanel.classList.add('is-hidden');
    wishPanel.classList.add('is-hidden');
    wishInput.value = '';
    sky?.clear();
    dandelion.reset();
    breath.reset();
    surge = 0;
    sealStartedAt = -1;
    settleQueued = false;

    dandelion.getHeadWorldPosition(headFocus);
    headFocus.z += 0.008;
    stage.postfx.focusTarget.copy(headFocus);

    if (breath.mode === 'fallback') {
      phase = 'fallback';
      holdButton.hidden = false;
      showRite('no microphone', 'hold to blow', fallbackCopy);
    } else {
      phase = 'ready';
      holdButton.hidden = true;
      showRite('a small rite', 'now blow', 'softly, toward the dandelion');
      scheduleRiteHide(5200);
    }
  };

  begin.addEventListener('click', () => {
    if (phase !== 'intro') return;
    begin.disabled = true;
    intro.classList.add('is-hidden');
    phase = 'requesting';
    calibration.hidden = false;
    calibrationBar.style.transform = 'scaleX(0)';
    showRite('a small rite', 'stay quiet', 'letting the room find its silence');

    void breath.useMicrophone().then((result) => {
      if (!result.ok) {
        startFallback(result.reason);
        return;
      }
      phase = 'calibrating';
    });
  });

  wishForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = wishInput.value.replace(/\s+/g, ' ').trim();
    if (text.length === 0) {
      wishInput.focus({ preventScroll: true });
      return;
    }
    sealWish(text);
  });

  againButton.addEventListener('click', resetExperience);

  await document.fonts.ready;
  const elapsed = performance.now() - start;
  if (elapsed < MIN_LOADING_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_LOADING_MS - elapsed));
  }

  loading.classList.add('is-hidden');
  window.setTimeout(() => intro.classList.remove('is-hidden'), 500);

  const { mountLookdev } = await import('./dev/lookdev');
  if (new URLSearchParams(window.location.search).get('gui') !== '0') {
    void mountLookdev({ stage, postfx: stage.postfx, dandelion, rig, motes });
  }

  let last = performance.now();
  let time = 0;
  let wishTime = 0;

  const frame = (now: number): void => {
    const elapsed = Math.max(0, (now - last) / 1000);
    last = now;
    // Animation steps are clamped for stability; the microphone's clock should
    // not be, or a slow frame rate would stretch the 1.2 s calibration.
    const dt = Math.min(elapsed, 0.05);
    const audioDt = Math.min(elapsed, 0.25);
    time += dt;
    wishTime += audioDt;

    const value = breath.sample(audioDt);

    if (phase === 'calibrating') {
      const debug = breath.debug;
      calibrationBar.style.transform = `scaleX(${debug.calibrationProgress.toFixed(3)})`;
      if (!breath.isCalibrating) {
        phase = 'ready';
        calibration.hidden = true;
        showRite('a small rite', 'now blow', 'softly, toward the dandelion');
        scheduleRiteHide(5200);
      }
    } else if (phase === 'ready' && value > 0.12) {
      phase = 'blowing';
      hideRite();
    }

    if (
      (phase === 'blowing' || phase === 'fallback') &&
      dandelion.releasedFraction >= 0.7
    ) {
      openWish();
    }

    readout.update(breath, dandelion.releasedFraction);

    const head = dandelion.getHeadWorldPosition();
    blow.copy(head).sub(rig.camera.position).normalize();

    const sealing = phase === 'sealing' || phase === 'settle';
    surge = sealing
      ? Math.min(1, surge + dt * 0.75)
      : Math.max(0, surge - dt * 3);

    let seedBreath = value;
    if (sealing) {
      // Seal the wish with one last long exhale; after that the cloud coasts
      // on its own wind and the microphone is freed for the whisper.
      seedBreath = sealStartedAt >= 0 && wishTime - sealStartedAt < 2 ? 1 : 0;
    } else if (phase === 'wish') {
      seedBreath = 0;
    }

    if (sealing && sealStartedAt >= 0 && wishTime - sealStartedAt > 2.6 && !dandelion.isBare) {
      dandelion.releaseAll(blow, 1);
    }

    // Seeds follow the wall clock, not the clamped animation step: a slow frame
    // must not stretch a four-second blow into twenty.
    dandelion.update(time, audioDt, seedBreath, blow, surge);
    sky?.update(wishTime);

    if (phase === 'sealing' && !settleQueued && sky?.finished) {
      settleQueued = true;
      settleTimer = window.setTimeout(showSettle, 2800);
    }

    motes.update(time);
    rig.update(time, dt, head);

    // Once the wish is sealed, rack focus from the bare head to the writing.
    if (sky && sealing) {
      sky.getFocusPoint(skyFocus);
      stage.postfx.focusTarget.lerp(skyFocus, 1 - Math.exp(-2.9 * dt));
    } else {
      headFocus.copy(head);
      // Focus on the near face of the seed head, not its mathematical centre.
      headFocus.z += 0.008;
      stage.postfx.focusTarget.lerp(headFocus, 1 - Math.exp(-4.5 * dt));
    }

    stage.render(dt);

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    stopPointer();
    readout.dispose();
    breath.dispose();
  });
}

void boot();

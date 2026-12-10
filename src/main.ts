import './styles.css';
import { CameraRig, trackPointer } from './three/cameraRig';
import { createBackdrop } from './three/backdrop';
import { Dandelion } from './three/dandelion';
import { Motes } from './three/motes';
import { Stage } from './three/scene';

const QUALITY = {
  seedCount: 200,
  hairCount: 62,
  hairSegments: 5,
  multisampling: 0,
  maxPixelRatio: 1.75,
};

const MIN_LOADING_MS = 1400;

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene');
  const loading = document.querySelector<HTMLElement>('#loading');
  const intro = document.querySelector<HTMLElement>('#intro');
  const status = document.querySelector<HTMLElement>('#loading-status');

  if (!canvas || !loading || !intro) throw new Error('Missing scene shell elements');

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

  const frame = (now: number): void => {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    time += dt;

    const head = dandelion.getHeadWorldPosition();
    dandelion.update(time, dt, 0);
    motes.update(time);
    rig.update(time, dt, dandelion.getHeadWorldPosition());
    stage.postfx.focusTarget.copy(head);
    // Focus on the near face of the seed head, not its mathematical centre.
    stage.postfx.focusTarget.z += 0.008;
    stage.render(dt);

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    stopPointer();
  });
}

void boot();

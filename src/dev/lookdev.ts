import type { CameraRig } from '../three/cameraRig';
import type { Dandelion } from '../three/dandelion';
import type { Motes } from '../three/motes';
import type { PostFX } from '../three/postfx';
import type { Stage } from '../three/scene';

export interface LookdevContext {
  stage: Stage;
  postfx: PostFX;
  dandelion: Dandelion;
  rig: CameraRig;
  motes: Motes;
}

/**
 * Dev-only tuning panel. The dynamic import keeps lil-gui out of production
 * bundles entirely.
 */
export async function mountLookdev(ctx: LookdevContext): Promise<void> {
  if (!import.meta.env.DEV) return;

  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'dandelion · look dev' });

  const params = {
    exposure: 1.0,
    bloomIntensity: 0.55,
    bloomThreshold: 1.1,
    bokehScale: 2.6,
    focusRange: 0.035,
    envIntensity: 1.05,
    backgroundBlur: 0.32,
    backgroundIntensity: 0.62,
    keyIntensity: 2.4,
    rimIntensity: 1.6,
    fillIntensity: 0.45,
    fov: 31,
    dust: 0.62,
  };

  const refresh = (): void => {
    ctx.stage.renderer.toneMappingExposure = params.exposure;
    ctx.postfx.bloom.intensity = params.bloomIntensity;
    ctx.postfx.bloom.luminanceMaterial.threshold = params.bloomThreshold;
    ctx.postfx.dof.bokehScale = params.bokehScale;
    ctx.postfx.dof.cocMaterial.focusRange = params.focusRange;
    ctx.stage.scene.environmentIntensity = params.envIntensity;
    ctx.stage.scene.backgroundBlurriness = params.backgroundBlur;
    ctx.stage.scene.backgroundIntensity = params.backgroundIntensity;
    ctx.stage.keyLight.intensity = params.keyIntensity;
    ctx.stage.rimLight.intensity = params.rimIntensity;
    ctx.stage.fillLight.intensity = params.fillIntensity;
    ctx.rig.camera.fov = params.fov;
    ctx.rig.camera.updateProjectionMatrix();
    ctx.motes.setOpacity(params.dust);
  };

  gui.add(params, 'exposure', 0.3, 2.2, 0.01).onChange(refresh).name('tone exposure');
  gui.add(params, 'bloomIntensity', 0, 2, 0.01).onChange(refresh).name('bloom intensity');
  gui.add(params, 'bloomThreshold', 0.2, 3, 0.01).onChange(refresh).name('bloom threshold');
  gui.add(params, 'bokehScale', 0, 8, 0.05).onChange(refresh).name('bokeh scale');
  gui.add(params, 'focusRange', 0.005, 0.12, 0.001).onChange(refresh).name('focus range');
  gui.add(params, 'envIntensity', 0, 3, 0.01).onChange(refresh).name('env intensity');
  gui.add(params, 'backgroundBlur', 0, 1, 0.01).onChange(refresh).name('bg blur');
  gui.add(params, 'backgroundIntensity', 0, 2, 0.01).onChange(refresh).name('bg intensity');
  gui.add(params, 'keyIntensity', 0, 8, 0.05).onChange(refresh).name('key light');
  gui.add(params, 'rimIntensity', 0, 8, 0.05).onChange(refresh).name('rim light');
  gui.add(params, 'fillIntensity', 0, 3, 0.01).onChange(refresh).name('fill light');
  gui.add(params, 'fov', 18, 55, 0.5).onChange(refresh).name('camera fov');
  gui.add(params, 'dust', 0, 1, 0.01).onChange(refresh).name('dust opacity');
}

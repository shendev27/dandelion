import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  DepthOfFieldEffect,
  type Effect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';

export interface PostFXOptions {
  multisampling?: number;
}

/**
 * Cinematic pipeline: physically blurred depth of field, HDR bloom, filmic tone
 * mapping, then display-referred grain, vignette, and a trace of chromatic
 * aberration. Renderer tone mapping stays off — the ToneMappingEffect owns it.
 */
export class PostFX {
  readonly composer: EffectComposer;
  readonly dof: DepthOfFieldEffect;
  readonly bloom: BloomEffect;
  readonly toneMapping: ToneMappingEffect;
  readonly noise: NoiseEffect;
  readonly vignette: VignetteEffect;
  readonly chromatic: ChromaticAberrationEffect;
  readonly smaa: SMAAEffect;
  readonly focusTarget = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    options: PostFXOptions = {},
  ) {
    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: options.multisampling ?? 4,
    });

    this.dof = new DepthOfFieldEffect(camera, {
      focusDistance: 0.128,
      focusRange: 0.014,
      bokehScale: 1.8,
      resolutionScale: 1,
    });
    this.dof.target = this.focusTarget;

    this.bloom = new BloomEffect({
      luminanceThreshold: 1.8,
      luminanceSmoothing: 0.2,
      mipmapBlur: true,
      intensity: 0.09,
      radius: 0.6,
      levels: 7,
    });

    this.toneMapping = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    this.chromatic = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.00042, 0.00042),
      radialModulation: true,
      modulationOffset: 0.35,
    });

    this.vignette = new VignetteEffect({
      offset: 0.24,
      darkness: 0.46,
    });

    this.noise = new NoiseEffect({
      blendFunction: BlendFunction.OVERLAY,
      premultiply: true,
    });
    this.noise.blendMode.opacity.value = 0.04;

    this.smaa = new SMAAEffect({ preset: SMAAPreset.HIGH });

    const search = new URLSearchParams(window.location.search);
    const include = (name: string): boolean => search.get(name) !== '0';

    this.composer.addPass(new RenderPass(scene, camera));

    // Convolution effects (DOF, bloom, chromatic aberration) cannot share an
    // EffectPass, so each gets its own; the cheap display-referred effects merge.
    if (include('dof')) this.composer.addPass(new EffectPass(camera, this.dof));
    if (include('bloom')) this.composer.addPass(new EffectPass(camera, this.bloom));

    const displayEffects: Effect[] = [];
    if (include('tonemap')) displayEffects.push(this.toneMapping);
    if (include('vignette')) displayEffects.push(this.vignette);
    if (displayEffects.length > 0) {
      this.composer.addPass(new EffectPass(camera, ...displayEffects));
    }

    if (include('ca')) this.composer.addPass(new EffectPass(camera, this.chromatic));
    if (include('smaa')) this.composer.addPass(new EffectPass(camera, this.smaa));
    if (include('noise')) this.composer.addPass(new EffectPass(camera, this.noise));
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
  }
}

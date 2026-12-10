import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { PostFX } from './postfx';

export interface StageOptions {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  multisampling?: number;
  maxPixelRatio?: number;
}

/**
 * Owns the renderer, the scene, environment lighting, and the post pipeline.
 * Deliberately thin: animation and subject logic live outside.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly postfx: PostFX;
  readonly camera: THREE.PerspectiveCamera;

  private readonly canvas: HTMLCanvasElement;
  private readonly maxPixelRatio: number;
  readonly keyLight: THREE.DirectionalLight;
  readonly rimLight: THREE.DirectionalLight;
  readonly fillLight: THREE.HemisphereLight;

  constructor({ canvas, camera, multisampling = 4, maxPixelRatio = 1.75 }: StageOptions) {
    this.canvas = canvas;
    this.camera = camera;
    this.maxPixelRatio = maxPixelRatio;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Tone mapping is handled at the end of the effect chain.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 0.64;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio));
    this.renderer.setClearColor(0x14100c, 1);

    this.scene = new THREE.Scene();

    this.keyLight = new THREE.DirectionalLight(0xffd2a0, 0.4);
    this.keyLight.position.set(-0.1, 0.24, 0.14);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.left = -0.035;
    this.keyLight.shadow.camera.right = 0.035;
    this.keyLight.shadow.camera.top = 0.035;
    this.keyLight.shadow.camera.bottom = -0.035;
    this.keyLight.shadow.camera.near = 0.02;
    this.keyLight.shadow.camera.far = 0.5;
    this.keyLight.shadow.bias = -0.00008;
    this.keyLight.shadow.normalBias = 0.0002;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xffe0b6, 1.9);
    this.rimLight.position.set(-0.12, 0.16, -0.4);
    this.scene.add(this.rimLight);

    const fill = new THREE.HemisphereLight(0xaebbcf, 0x392815, 0.08);
    this.scene.add(fill);
    this.fillLight = fill;

    const glow = new THREE.PointLight(0xffc88e, 0.1, 0.85, 2);
    glow.position.set(0.08, 0.01, 0.1);
    this.scene.add(glow);

    // A soft amber lamp inside the seed head: the pappus is thin enough that
    // this bleeds through the fibre gaps and gives the core its golden glow.
    const core = new THREE.PointLight(0xff8a30, 0.14, 0.024, 2);
    core.position.set(0, 0.002, 0);
    this.scene.add(core);

    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);

    this.postfx = new PostFX(this.renderer, this.scene, camera, { multisampling });
    this.postfx.setSize(width, height);
  }

  async loadEnvironment(onStatus?: (status: string) => void): Promise<void> {
    onStatus?.('gathering light');

    const loader = new HDRLoader();
    const path = `${import.meta.env.BASE_URL}hdri/grasslands_sunset_1k.hdr`;
    const hdr = await loader.loadAsync(path);

    hdr.mapping = THREE.EquirectangularReflectionMapping;
    hdr.colorSpace = THREE.LinearSRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const env = pmrem.fromEquirectangular(hdr);
    pmrem.dispose();

    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.3;
    this.scene.environmentRotation = new THREE.Euler(0, 1.3, 0);

    onStatus?.('growing seeds');
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.maxPixelRatio));
    this.renderer.setSize(cssWidth, cssHeight, false);
    this.postfx.setSize(cssWidth, cssHeight);
  }

  render(dt: number): void {
    this.postfx.render(dt);
  }

  get pixelRatio(): number {
    return this.renderer.getPixelRatio();
  }

  get canvasElement(): HTMLCanvasElement {
    return this.canvas;
  }
}

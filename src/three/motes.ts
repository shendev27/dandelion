import * as THREE from 'three';
import { mulberry32 } from './seedGeometry';

/**
 * Dust and background bokeh. One Points draw call, three kinds of motes:
 * near-lens dust that blooms into big discs, mid-air specks, and distant warm
 * orbs that the depth-of-field pass melts into golden bokeh.
 */
export class Motes {
  readonly points: THREE.Points;

  private readonly material: THREE.ShaderMaterial;

  constructor(count: number, seed = 11) {
    const rng = mulberry32(seed);
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const hues = new Float32Array(count);
    const alphas = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
      const kind = rng();

      if (kind < 0.12) {
        // Very close to the lens: soft, out-of-focus discs.
        positions[i * 3] = (rng() - 0.5) * 0.16;
        positions[i * 3 + 1] = (rng() - 0.5) * 0.1;
        positions[i * 3 + 2] = 0.05 + rng() * 0.07;
        sizes[i] = 0.0024 + rng() * 0.0026;
        hues[i] = 0.4 + rng() * 0.5;
        alphas[i] = 0.55;
      } else if (kind < 0.46) {
        // Distant warm orbs behind the subject.
        positions[i * 3] = (rng() - 0.5) * 0.52;
        positions[i * 3 + 1] = (rng() - 0.5) * 0.3;
        positions[i * 3 + 2] = -0.16 - rng() * 0.4;
        sizes[i] = 0.004 + rng() * 0.011;
        hues[i] = 0.03 + rng() * 0.3;
        alphas[i] = 0.42;
      } else {
        // Airborne dust around the plant.
        positions[i * 3] = (rng() - 0.5) * 0.32;
        positions[i * 3 + 1] = (rng() - 0.5) * 0.22;
        positions[i * 3 + 2] = -0.05 - rng() * 0.26;
        sizes[i] = 0.00016 + rng() * 0.00042;
        hues[i] = 0.55 + rng() * 0.45;
        alphas[i] = 0.85;
      }

      phases[i] = rng() * Math.PI * 2;
      speeds[i] = 0.5 + rng() * 1.4;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geometry.setAttribute('aHue', new THREE.BufferAttribute(hues, 1));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 450 },
        uOpacity: { value: 0.58 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uScale;

        attribute float aSize;
        attribute float aPhase;
        attribute float aSpeed;
        attribute float aHue;
        attribute float aAlpha;

        varying float vAlpha;
        varying float vHue;

        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.13 * aSpeed + aPhase) * 0.018;
          p.y += cos(uTime * 0.09 * aSpeed + aPhase * 1.7) * 0.012;
          p.z += sin(uTime * 0.07 * aSpeed + aPhase * 2.3) * 0.014;

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.04, -mv.z);

          float depthFade = smoothstep(0.95, 0.05, -mv.z);
          float twinkle = 0.55 + 0.45 * sin(uTime * (0.4 + aSpeed * 0.3) + aPhase * 3.1);
          vAlpha = depthFade * twinkle * aAlpha;
          vHue = aHue;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;

        varying float vAlpha;
        varying float vHue;

        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float alpha = smoothstep(0.5, 0.06, d);
          float core = smoothstep(0.24, 0.0, d);

          vec3 warm = vec3(1.0, 0.62, 0.28);
          vec3 pale = vec3(1.0, 0.92, 0.76);
          vec3 color = mix(warm, pale, vHue);
          color += core * 1.6;

          gl_FragColor = vec4(color, alpha * vAlpha * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }

  setOpacity(value: number): void {
    this.material.uniforms.uOpacity.value = value;
  }

  setViewportHeight(cssHeight: number, pixelRatio: number): void {
    this.material.uniforms.uScale.value = cssHeight * pixelRatio * 0.5;
  }
}

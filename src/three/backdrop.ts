import * as THREE from 'three';

/**
 * A deliberately art-directed golden-hour backdrop. The HDRI is used for
 * lighting only; this sphere gives a deep olive-to-amber gradient with a low
 * sun behind the seed head, so the pappus gets a warm rim and the whites keep
 * contrast.
 */
export function createBackdrop(): THREE.Mesh {
  // The sun sits just behind the seed head: the fluff occludes its core and
  // picks up a halo, which is what gives macro backlight its glow.
  const sunDirection = new THREE.Vector3(-0.145, 0.042, -1).normalize();

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uSunDirection: { value: sunDirection },
      uLow: { value: new THREE.Color(0x050704).convertSRGBToLinear() },
      uHigh: { value: new THREE.Color(0x0d0b07).convertSRGBToLinear() },
      uHaze: { value: new THREE.Color(0x4a3820).convertSRGBToLinear() },
      uSunColor: { value: new THREE.Color(0xffd9a6).convertSRGBToLinear() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDirection;

      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldDirection = worldPosition.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDirection;
      uniform vec3 uLow;
      uniform vec3 uHigh;
      uniform vec3 uHaze;
      uniform vec3 uSunColor;

      varying vec3 vWorldDirection;

      void main() {
        vec3 direction = normalize(vWorldDirection);

        float height = smoothstep(-0.5, 0.7, direction.y);
        vec3 color = mix(uLow, uHigh, height);

        // Broad warm haze low on the horizon.
        float horizon = pow(1.0 - smoothstep(0.0, 0.26, abs(direction.y - 0.02)), 2.0);
        color += uHaze * horizon * 0.16;

        float towardSun = max(dot(direction, uSunDirection), 0.0);
        float halo = pow(towardSun, 14.0);
        float core = pow(towardSun, 900.0);

        color += uSunColor * halo * 0.14;
        color += uSunColor * core * 1.4;

        // A whisper of warm bounce near the top of the frame.
        color += uHaze * 0.022 * smoothstep(0.1, 0.8, direction.y);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(6, 48, 24), material);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  return mesh;
}

export function createSunGlow(): THREE.Group {
  // Retained for compatibility with the first look pass; the backdrop now owns
  // the sun. Kept empty rather than deleted so imports stay stable.
  return new THREE.Group();
}

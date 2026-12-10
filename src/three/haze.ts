import * as THREE from 'three';

/**
 * A soft, camera-facing veil of light inside the seed head.
 *
 * Real pappus is translucent down, not a bundle of opaque wires: light diffuses
 * through it and the silhouette goes soft at the edges. Geometry alone always
 * reads a little wiry, so this faint cloud sits behind the fibres, filling the
 * gaps between umbrellas the way flare does in a photograph.
 */
export function createHeadHaze(radius: number): THREE.Sprite {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 246, 229, 0.2)');
  gradient.addColorStop(0.42, 'rgba(255, 243, 224, 0.16)');
  gradient.addColorStop(0.72, 'rgba(255, 238, 214, 0.09)');
  gradient.addColorStop(0.9, 'rgba(255, 232, 205, 0.03)');
  gradient.addColorStop(1, 'rgba(255, 232, 205, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  // A few soft cells so the veil is not a perfect disc.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i += 1) {
    const x = size * (0.24 + Math.random() * 0.52);
    const y = size * (0.24 + Math.random() * 0.52);
    const r = size * (0.05 + Math.random() * 0.13);
    const blob = ctx.createRadialGradient(x, y, 0, x, y, r);
    blob.addColorStop(0, 'rgba(255, 248, 236, 0.05)');
    blob.addColorStop(1, 'rgba(255, 248, 236, 0)');
    ctx.fillStyle = blob;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteMaterial({
    map: texture,
    color: 0xfff2dc,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(radius * 2);
  sprite.renderOrder = 1;
  return sprite;
}

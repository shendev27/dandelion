import * as THREE from 'three';
import type { Dandelion } from './dandelion';

/**
 * A camera with intent: a fixed macro framing, a whisper of handheld drift, and
 * a lazy parallax that follows the pointer. Everything is tiny because the
 * dandelion is ~4 cm across.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;

  private readonly basePosition = new THREE.Vector3(0.02, -0.004, 0.128);
  private readonly target = new THREE.Vector3(-0.012, 0.0015, 0);
  private readonly pointer = new THREE.Vector2();
  private readonly pointerEased = new THREE.Vector2();
  private readonly desiredLook = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3(0, 0, 0);

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(29, aspect, 0.02, 12);
    this.camera.position.copy(this.basePosition);
  }

  setPointer(x: number, y: number): void {
    this.pointer.set(x, y);
  }

  update(time: number, dt: number, head: THREE.Vector3): void {
    this.pointerEased.lerp(this.pointer, Math.min(1, dt * 1.8));

    const driftX = Math.sin(time * 0.31) * 0.0011 + Math.sin(time * 0.83 + 0.7) * 0.0004;
    const driftY = Math.cos(time * 0.27) * 0.0009 + Math.sin(time * 0.71 + 2.1) * 0.0003;

    this.camera.position.set(
      this.basePosition.x + driftX + this.pointerEased.x * 0.0035,
      this.basePosition.y + driftY + this.pointerEased.y * 0.0025,
      this.basePosition.z + Math.sin(time * 0.19) * 0.0012,
    );

    this.desiredLook.copy(head);
    this.desiredLook.x += this.target.x + this.pointerEased.x * 0.0012;
    this.desiredLook.y += this.target.y + this.pointerEased.y * 0.001;
    this.desiredLook.z += this.target.z;

    this.currentLook.lerp(this.desiredLook, Math.min(1, dt * 4));
    this.camera.lookAt(this.currentLook);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}

export function trackPointer(rig: CameraRig): () => void {
  const onPointerMove = (event: PointerEvent): void => {
    rig.setPointer(
      (event.clientX / window.innerWidth) * 2 - 1,
      -((event.clientY / window.innerHeight) * 2 - 1),
    );
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  return () => window.removeEventListener('pointermove', onPointerMove);
}

export function getDandelionFocus(dandelion: Dandelion, target: THREE.Vector3): THREE.Vector3 {
  return dandelion.getHeadWorldPosition(target);
}

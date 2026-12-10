import './styles.css';

/**
 * Boot: verify WebGL 2, wait for fonts, then lift the loading veil.
 * The Three.js scene is mounted in the next milestone.
 */
async function boot(): Promise<void> {
  const loading = document.querySelector<HTMLElement>('#loading');
  const status = document.querySelector<HTMLElement>('#loading-status');
  const soundToggle = document.querySelector<HTMLButtonElement>('#sound-toggle');

  if (!loading) throw new Error('Missing #loading element');

  // WebGL 2 support probe on a throwaway canvas.
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) {
    if (status) status.textContent = 'your browser needs webgl 2 to grow this dandelion';
    return;
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();

  // Keep the toggle honest until audio exists.
  soundToggle?.addEventListener('click', () => {
    // Wired up with the ambience engine.
  });

  await document.fonts.ready;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  loading.classList.add('is-hidden');
}

void boot();

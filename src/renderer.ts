import * as THREE from 'three';
import { PHONE } from './device';

/** Retina screens have 2 pixels per point; with antialiasing, 1.5 looks the same moving. Phones have 3, on a small screen. */
const MAX_PIXEL_RATIO = PHONE ? 2 : 1.5;
const MIN_SCALE = 0.55;

/**
 * The WebGL renderer, plus a watchdog that trades sharpness for smoothness: if
 * the frame rate sags for a couple of seconds, it draws fewer pixels.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  onResize: (width: number, height: number) => void = () => {};
  private scale = 1;
  private frames = 0;
  private clock = 0;
  private slow = 0;
  private good = 0;
  private cuts = 0;
  private raises = 0;
  private fpsBefore = 0;
  private settled = false;

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.8;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.info.autoReset = false;
    // Not the window's resize event: Safari on iPhone sends that before it has turned the page.
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  get height(): number {
    return this.gl.domElement.height;
  }

  /** Share of full resolution currently drawn. */
  get sharpness(): number {
    return this.scale;
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.gl.domElement;
    if (!w || !h) return;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO) * this.scale);
    this.gl.setSize(w, h, false);
    this.onResize(w, h);
  }

  /** Call with the real time between frames while playing. */
  watch(dt: number): void {
    if (this.settled || dt > 0.5) return;
    this.frames++;
    this.clock += dt;
    if (this.clock < 1) return;
    const fps = this.frames / this.clock;
    this.frames = this.clock = 0;

    if (fps < 52) {
      this.good = 0;
      if (++this.slow < 2) return;
      this.slow = 0;
      if (this.cuts === 0) this.fpsBefore = fps;
      if (this.cuts >= 2 && fps < this.fpsBefore * 1.08) {
        // Fewer pixels did not help, so something else sets the pace (macOS Low
        // Power Mode caps browsers at 30, for one). Go back to full sharpness.
        this.settled = true;
        this.scale = 1;
        this.resize();
      } else if (this.scale > MIN_SCALE) {
        this.cuts++;
        this.scale = Math.max(MIN_SCALE, this.scale * 0.84);
        this.resize();
      }
      return;
    }
    this.slow = 0;
    // After a long smooth stretch, try to win some sharpness back, twice at most.
    if (fps > 57 && this.scale < 1 && this.raises < 2 && ++this.good > 12) {
      this.good = 0;
      this.raises++;
      this.cuts = 0;
      this.scale = Math.min(1, this.scale * 1.15);
      this.resize();
    }
  }
}

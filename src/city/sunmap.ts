import * as THREE from 'three';
import { PHONE } from '../device';
import { LIGHT } from './daylight';

/**
 * The shadows of the whole city, for any place of the sun. For every spot on
 * the plan it finds the height above which you are in sunlight.
 *
 * A shadow at a spot is the highest of all roofs towards the sun, each lowered
 * by how far away it is. Instead of walking there step by step, every pass looks
 * twice as far as the one before, so ten passes see a kilometre. The passes are
 * spread over several frames while the old map stays in use.
 */
export class SunMap {
  /** R: height above which the sun is visible. G: distance to what blocks it. */
  readonly uniform: { value: THREE.Texture };
  private readonly targets: THREE.WebGLRenderTarget[];
  /** The one in use, and the two that take turns while the next is made. */
  private shown = 0;
  private front = 1;
  private pass = -1;
  private wait = 0;
  private readonly made = new THREE.Vector3(9, 9, 9);
  private readonly making = new THREE.Vector3();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly material: THREE.ShaderMaterial;
  private static readonly PASSES = 10;

  constructor(private readonly roofs: THREE.Texture, private readonly width: number, private readonly height: number, private readonly texel: number) {
    this.targets = [0, 1, 2].map(
      () => new THREE.WebGLRenderTarget(width, height, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }),
    );
    this.uniform = { value: this.targets[0].texture };
    this.material = new THREE.ShaderMaterial({
      uniforms: { from: { value: null }, reach: { value: new THREE.Vector2() }, drop: { value: 0 }, step0: { value: 0 }, mode: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D from;
        uniform vec2 reach;
        uniform float drop;
        uniform float step0;
        uniform int mode;
        void main() {
          if (mode == 0) { gl_FragColor = vec4(texture2D(from, vUv).r, 0.0, 0.0, 1.0); return; }
          vec2 at = vUv + reach;
          bool off = at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0;
          vec2 far = off ? vec2(-50.0, 200.0) : texture2D(from, at).rg + vec2(-drop, step0);
          far = vec2(max(far.x, -50.0), min(far.y, 600.0));
          if (mode == 2) { gl_FragColor = vec4(far, 0.0, 1.0); return; }
          vec2 here = texture2D(from, vUv).rg;
          gl_FragColor = vec4(here.x >= far.x ? here : far, 0.0, 1.0);
        }`,
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const quad = new THREE.Mesh(g, this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Where the light stood when the map in use was made. */
  get direction(): THREE.Vector3 {
    return this.made;
  }

  /** Call once a frame. `now` finishes a new map at once, for when the clock jumps. */
  update(gl: THREE.WebGLRenderer, now = false): void {
    const sun = LIGHT.CITY_SUN.value;
    if (now) this.pass = -1;
    if (this.pass < 0) {
      // A sixth of a degree moves all but the longest shadows by less than their soft edge.
      if (sun.distanceToSquared(this.made) < 9e-6) return;
      this.making.copy(sun);
      this.pass = 0;
      this.wait = 0;
    }
    if (!now && this.wait++ % (PHONE ? 4 : 2)) return;
    const [target, auto, reset] = [gl.getRenderTarget(), gl.autoClear, gl.shadowMap.autoUpdate];
    gl.autoClear = false;
    gl.shadowMap.autoUpdate = false;
    do this.next(gl);
    while (now && this.pass >= 0);
    gl.setRenderTarget(target);
    gl.autoClear = auto;
    gl.shadowMap.autoUpdate = reset;
  }

  private next(gl: THREE.WebGLRenderer): void {
    const { PASSES } = SunMap;
    const u = this.material.uniforms;
    const back = 3 - this.shown - this.front;
    const flat = Math.max(0.05, Math.hypot(this.making.x, this.making.z));
    const slope = Math.max(0.01, this.making.y) / flat;
    // The last pass takes one more step, so that no roof shades itself.
    const last = this.pass === PASSES + 1;
    const step = last ? 1 : 2 ** (this.pass - 1);
    u.mode.value = this.pass === 0 ? 0 : last ? 2 : 1;
    u.from.value = this.pass === 0 ? this.roofs : this.targets[this.front].texture;
    u.reach.value.set((this.making.x / flat) * (step / this.width), (this.making.z / flat) * (step / this.height));
    u.step0.value = step * this.texel;
    u.drop.value = step * this.texel * slope;
    gl.setRenderTarget(this.targets[back]);
    gl.render(this.scene, this.camera);
    this.front = back;
    if (!last) {
      this.pass++;
      return;
    }
    this.pass = -1;
    this.made.copy(this.making);
    [this.shown, this.front] = [this.front, this.shown];
    this.uniform.value = this.targets[this.shown].texture;
  }
}

import * as THREE from 'three';
import { FOG_USE } from '../city/atmosphere';
import { LIGHT } from '../city/daylight';

const MOST = 900;

/** What a puff or fragment looks like. */
export const enum Bit {
  Smoke = 0,
  Spark = 1,
  Glass = 2,
  Dust = 3,
  Fire = 4,
  /** Black smoke that hangs about. */
  Soot = 5,
  /** A piece of car. */
  Chunk = 6,
}

const LIFE = [1.7, 0.5, 1.3, 1.0, 0.8, 4.4, 2.6];
const SIZE = [0.5, 0.035, 0.05, 0.4, 0.9, 1.2, 0.16];
const GROW = [1.5, 0, 0, 1.6, 2.4, 4.6, 0];
const FALL = [-1.1, 14, 15, 0.4, -3.2, -1.9, 15];
const DRAG = [1.6, 0.6, 0.4, 2.6, 3.6, 1.7, 0.25];

/** Smoke, sparks, broken glass and dust, all in one draw call. */
export class Bits {
  readonly mesh: THREE.Mesh;
  private readonly at = new Float32Array(MOST * 3);
  private readonly go = new Float32Array(MOST * 3);
  private readonly age = new Float32Array(MOST).fill(99);
  private readonly kind = new Uint8Array(MOST);
  private readonly shade = new Float32Array(MOST);
  private readonly size = new Float32Array(MOST);
  private readonly place: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private next = 0;
  private live = 0;

  constructor() {
    const g = this.geometry;
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    this.place = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('place', this.place);
    g.setAttribute('look', this.look);
    g.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...LIGHT },
      defines: { USE_FOG: '' },
      vertexShader: /* glsl */ `
        attribute vec4 place;
        attribute vec4 look;
        varying vec2 vAt;
        varying vec3 vLook;
        varying float vSeed;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = viewMatrix * vec4(place.xyz, 1.0);
          // Drawn a little nearer than it is, so the road does not slice it in half.
          mvPosition.xyz *= 1.0 - min(0.5, place.w * 0.75 / length(mvPosition.xyz));
          float a = look.w;
          mvPosition.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * place.w;
          gl_Position = projectionMatrix * mvPosition;
          vAt = position.xy * 2.0;
          vLook = look.xyz;
          vSeed = look.w;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        varying vec3 vLook;
        varying float vSeed;
        float speck(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float cloud(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(speck(i), speck(i + vec2(1, 0)), f.x), mix(speck(i + vec2(0, 1)), speck(i + vec2(1, 1)), f.x), f.y);
        }
        #include <common>
        #include <fog_pars_fragment>
        uniform vec4 cityFlash[2];
        void main() {
          float r = dot(vAt, vAt);
          vec3 around = cityAir + vec3(0.2, 0.15, 0.1) * cityNight;
          for (int i = 0; i < 2; i++) {
            vec3 v = cityFlash[i].xyz - cameraPosition - vToPoint;
            around += vec3(1.0, 0.45, 0.14) * cityFlash[i].w * 0.05 / (0.4 + 0.08 * dot(v, v));
          }
          vec3 c;
          float a;
          if (vLook.x < 0.5) {
            vec2 p = vAt * 1.9 + vSeed * vec2(3.1, 1.7);
            float n = 0.62 * cloud(p) + 0.38 * cloud(p * 2.3 + 9.0);
            a = smoothstep(0.0, 0.75, 1.0 - r - (n - 0.35) * 0.85) * vLook.y * 0.6;
            // Billows catch the light from above.
            c = vec3(vLook.z) * around * (0.72 + 0.6 * n);
          } else if (vLook.x < 1.5) {
            a = smoothstep(1.0, 0.1, r) * vLook.y;
            c = vec3(9.0, 4.4, 1.4) * vLook.y;
          } else if (vLook.x > 3.5) {
            // White hot, then orange, then the last red licks.
            float t = vLook.y;
            vec2 p = vAt * 2.1 + vSeed * vec2(2.3, 4.1);
            float n = 0.6 * cloud(p) + 0.4 * cloud(p * 2.6 - 5.0);
            a = smoothstep(0.0, 0.4, 1.0 - r - n * (0.45 + 0.75 * t)) * smoothstep(1.0, 0.6, t);
            float heat = clamp(1.3 * (1.0 - t) * (1.0 - 0.45 * r) - 0.55 * (n - 0.3), 0.0, 1.0);
            c = mix(vec3(0.16, 0.025, 0.008), vec3(1.7, 0.33, 0.03), smoothstep(0.05, 0.42, heat));
            c = mix(c, vec3(3.2, 1.05, 0.13), smoothstep(0.42, 0.85, heat));
            c = mix(c, vec3(5.2, 2.9, 0.9), smoothstep(0.88, 1.0, heat));
          } else if (vLook.x > 2.5) {
            a = step(max(abs(vAt.x) * 1.4, abs(vAt.y)), 0.8) * smoothstep(0.0, 0.15, vLook.y);
            c = vec3(0.07, 0.065, 0.06) * around + vec3(2.4, 0.6, 0.1) * vLook.z * vLook.y * vLook.y;
          } else {
            a = step(abs(vAt.x) + abs(vAt.y), 0.9) * vLook.y;
            c = vec3(0.7, 0.8, 0.85) * vLook.z * around;
          }
          if (a < 0.01) discard;
          gl_FragColor = vec4(c, a);
          ${FOG_USE}
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  /** `spread` scatters the direction; `shade` is 0 for black smoke, 1 for white. */
  puff(kind: Bit, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number, shade = 0.5, size = 1): void {
    const i = (this.next = (this.next + 1) % MOST);
    const r = () => (Math.random() - 0.5) * 2 * spread;
    this.at.set([x, y, z], i * 3);
    this.go.set([vx + r(), vy + r() * 0.7, vz + r()], i * 3);
    this.age[i] = Math.random() * 0.08;
    this.size[i] = size;
    this.kind[i] = kind;
    this.shade[i] = shade * (0.85 + Math.random() * 0.3);
  }

  update(dt: number, floor: (x: number, z: number, y: number) => number): void {
    this.live = 0;
    for (let i = 0; i < MOST; i++) {
      const k = this.kind[i];
      if (this.age[i] > LIFE[k]) continue;
      this.age[i] += dt;
      const t = this.age[i] / LIFE[k];
      if (t >= 1) {
        this.age[i] = 99;
        continue;
      }
      const o = i * 3;
      const drag = Math.max(0, 1 - DRAG[k] * dt);
      for (let a = 0; a < 3; a++) this.go[o + a] *= drag;
      this.go[o + 1] -= FALL[k] * dt;
      for (let a = 0; a < 3; a++) this.at[o + a] += this.go[o + a] * dt;
      if (k === Bit.Glass || k === Bit.Spark || k === Bit.Chunk) {
        const ground = floor(this.at[o], this.at[o + 2], this.at[o + 1] + 0.5) + 0.02;
        if (this.at[o + 1] < ground) {
          this.at[o + 1] = ground;
          this.go[o + 1] *= -0.35;
          this.go[o] *= 0.6;
          this.go[o + 2] *= 0.6;
        }
      }
      const n = this.live++;
      this.place.setXYZW(n, this.at[o], this.at[o + 1], this.at[o + 2], (SIZE[k] + GROW[k] * Math.sqrt(t)) * this.size[i]);
      const soft = k === Bit.Smoke || k === Bit.Dust || k === Bit.Soot;
      if (k === Bit.Fire || k === Bit.Chunk) {
        this.look.setXYZW(n, k === Bit.Fire ? 4 : 3, k === Bit.Fire ? t : 1 - t, this.shade[i], i * 1.7 + this.age[i] * (k === Bit.Fire ? 0.8 : 13));
        continue;
      }
      this.look.setXYZW(n, soft ? 0 : k, soft ? Math.min(1, t * 8) * (1 - t) * (k === Bit.Soot ? 1.7 : 1) : 1 - t * t, soft ? this.shade[i] : 0.6 + 0.8 * Math.abs(Math.sin(this.age[i] * 19 + i)), i * 1.7 + (soft ? t : this.age[i] * 11));
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    if (this.live) this.place.needsUpdate = this.look.needsUpdate = true;
  }
}

const MARKS = 900;

/** Rubber on the road. The oldest marks make room for new ones. */
export class Skids {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly dark: THREE.BufferAttribute;
  private next = 0;
  private used = 0;
  private readonly last = new Map<string, THREE.Vector3>();

  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(MARKS * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.dark = new THREE.BufferAttribute(new Float32Array(MARKS * 4), 1).setUsage(THREE.DynamicDrawUsage);
    const idx: number[] = [];
    for (let i = 0; i < MARKS; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    g.setAttribute('position', this.pos);
    g.setAttribute('dark', this.dark);
    g.setIndex(idx);
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        vertexShader: 'attribute float dark; varying float vDark; void main() { vDark = dark; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying float vDark; void main() { gl_FragColor = vec4(0.012, 0.012, 0.014, vDark); }',
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Call every frame for each tyre: draws from the last spot while it slides. */
  drag(tyre: string, sliding: boolean, x: number, y: number, z: number, strength: number): void {
    if (!sliding) {
      this.last.delete(tyre);
      return;
    }
    const last = this.last.get(tyre);
    if (!last) {
      this.last.set(tyre, new THREE.Vector3(x, y, z));
      return;
    }
    const [dx, dz] = [x - last.x, z - last.z];
    const d = Math.hypot(dx, dz);
    if (d < 0.22) return;
    if (d < 4 && Math.abs(y - last.y) < 0.3) {
      const i = this.next;
      this.next = (this.next + 1) % MARKS;
      this.used = Math.min(MARKS, this.used + 1);
      const [nx, nz] = [(-dz / d) * 0.1, (dx / d) * 0.1];
      const h = y + 0.012;
      this.pos.array.set([last.x - nx, last.y + 0.012, last.z - nz, last.x + nx, last.y + 0.012, last.z + nz, x + nx, h, z + nz, x - nx, h, z - nz], i * 12);
      this.dark.array.set([strength, strength, strength, strength], i * 4);
      this.pos.needsUpdate = this.dark.needsUpdate = true;
      this.mesh.geometry.setDrawRange(0, this.used * 6);
    }
    last.set(x, y, z);
  }
}

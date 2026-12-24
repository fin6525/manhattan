import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Rgb = readonly [number, number, number];

/** What a surface is made of. The room's shader draws the grain, weave and so on. */
export const STUFF = { plain: 0, wood: 1, fabric: 2, brick: 3, planks: 4, tile: 5, stone: 6, glow: 7, rug: 8, metal: 9, leaf: 10, picture: 11 };
export type Stuff = keyof typeof STUFF;

const v = new THREE.Vector3();

/** A box with a small bevel, so that its edges catch the light. */
export function slab(w: number, h: number, d: number, bevel = 0.008, segments = 1): THREE.BufferGeometry {
  const r = Math.min(bevel, w * 0.49, h * 0.49, d * 0.49);
  return r < 0.002 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, segments, r);
}
export const rod = (r: number, h: number, sides = 10, r1 = r): THREE.BufferGeometry => new THREE.CylinderGeometry(r1, r, h, sides, 1);
/** A turned shape: pairs of radius and height, bottom to top. */
export const turned = (profile: readonly (readonly [number, number])[], sides = 18): THREE.BufferGeometry => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);

/** Collects parts into one geometry, each with its own colour and material. */
export class Kit {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private look: number[] = [];
  private idx: number[] = [];
  /** Stretches of vertices that belong to walls, floor and ceiling. */
  readonly panels: [number, number][] = [];
  private readonly frames: THREE.Matrix4[] = [new THREE.Matrix4()];

  get count(): number {
    return this.pos.length / 3;
  }

  /** Everything added inside `build` is placed relative to a spot, turned by `turn`. */
  at(x: number, y: number, z: number, turn: number, build: () => void): void {
    const m = new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z);
    this.frames.push(m.premultiply(this.frames[this.frames.length - 1]));
    build();
    this.frames.pop();
  }

  add(g: THREE.BufferGeometry, stuff: Stuff, c: Rgb, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, rough = 0.7, uv: 'metres' | 'own' = 'metres'): void {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const own = g.attributes.uv;
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z).premultiply(this.frames[this.frames.length - 1]);
    const turn = new THREE.Matrix3().setFromMatrix4(m);
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const at = [v.x, v.y, v.z];
      v.applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i);
      const a = [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)];
      const face = a[0] > a[1] ? (a[0] > a[2] ? 0 : 2) : a[1] > a[2] ? 1 : 2;
      v.applyMatrix3(turn).normalize();
      this.nor.push(v.x, v.y, v.z);
      if (uv === 'own' && own) this.uv.push(own.getX(i), own.getY(i));
      else {
        // The grain runs along the longer side of each face.
        const [j, k] = [0, 1, 2].filter((q) => q !== face);
        const [long, short] = size[j] >= size[k] ? [j, k] : [k, j];
        this.uv.push(at[long] + base * 0.137, at[short] + at[face] * 0.3 + base * 0.071);
      }
      this.col.push(c[0], c[1], c[2]);
      this.look.push(STUFF[stuff], rough);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    g.dispose();
  }

  box(w: number, h: number, d: number, stuff: Stuff, c: Rgb, x: number, y: number, z: number, rough = 0.7, bevel = 0.008, ry = 0): void {
    this.add(slab(w, h, d, bevel), stuff, c, x, y, z, 0, ry, 0, rough);
  }

  /** A flat, finely divided panel: corner, then its two edges. For soft light on big surfaces. */
  panel(corner: Rgb, across: Rgb, up: Rgb, stuff: Stuff, c: Rgb, rough = 0.8, cell = 0.16): void {
    const nu = Math.max(1, Math.round(Math.hypot(...across) / cell));
    const nv = Math.max(1, Math.round(Math.hypot(...up) / cell));
    const g = new THREE.BufferGeometry();
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    const n = new THREE.Vector3(...across).cross(new THREE.Vector3(...up)).normalize();
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        for (let k = 0; k < 3; k++) pos.push(corner[k] + (across[k] * i) / nu + (up[k] * j) / nv);
        nor.push(n.x, n.y, n.z);
        if (i < nu && j < nv) {
          const a = j * (nu + 1) + i;
          idx.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
        }
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const from = this.count;
    this.add(g, stuff, c, 0, 0, 0, 0, 0, 0, rough);
    this.panels.push([from, this.count]);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('look', new THREE.Float32BufferAttribute(this.look, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

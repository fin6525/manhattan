import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kind, SHAPES, Shape, along } from './kinds';

/**
 * Cars, built from their outlines. The body is one skin stretched over some
 * forty cross-sections, with wheel arches cut into it, so it can be dented like
 * sheet metal. White vertices take the paint colour. Colours above 1.4 glow.
 */

export type Rgb = readonly [number, number, number];
export const PAINT: Rgb = [1, 1, 1];
export const BLACK: Rgb = [0.022, 0.022, 0.024];
const RUBBER: Rgb = [0.028, 0.028, 0.03];
export const GLASS: Rgb = [0.028, 0.036, 0.048];
export const CHROME: Rgb = [0.5, 0.51, 0.53];
export const SEATS: Rgb = [0.075, 0.066, 0.06];
export const FRONT_LIGHT: Rgb = [2.6, 2.4, 2];
const TAIL_LIGHT: Rgb = [2.4, 0.16, 0.1];

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Points of half a cross-section, from under the sill up and over to the middle. */


function section(s: Shape, z: number, arches: boolean): [number, number][] {
  const w = s.w * (1 - 0.15 * smooth(Math.abs(z), s.l - 0.62, s.l) - 0.02 * smooth(-z, 0.5, s.l));
  const top = along(s.top, z);
  const belt = Math.min(along(s.belt, z), top - 0.02);
  let sill = s.sill + 0.05 * smooth(Math.abs(z), s.l - 0.5, s.l);
  if (arches) {
    for (const a of s.axles) {
      const r = s.tyre + 0.075;
      const d = Math.abs(z - a);
      if (d < r) sill = Math.max(sill, s.tyre + Math.sqrt(r * r - d * d));
    }
  }
  const [z0, z1, z2, z3] = s.cabin;
  const inCabin = z > z0 && z < z3 ? 1 : 0;
  const up = Math.min(1, Math.max(0, (top - belt - 0.06) / Math.max(0.1, s.h - belt - 0.06))) * inCabin;
  const roof = w * (0.9 + (s.roof - 0.9) * up);
  const c = smooth(up, 0.02, 0.35);
  const mid = sill + (belt - sill) * 0.5;
  const mix = (a: number, b: number) => a + (b - a) * c;
  void z1;
  void z2;
  return [
    [w * 0.88, sill - 0.045],
    [w * 0.985, sill],
    [w * 1.0, Math.max(sill + 0.02, mid)],
    [w * 0.985, Math.max(sill + 0.04, belt - 0.07)],
    [w * 0.95, belt],
    [mix(w * 0.88, roof), mix(top - 0.045, top - 0.085)],
    [mix(w * 0.78, roof - 0.035), mix(top - 0.022, top - 0.035)],
    [mix(w * 0.42, roof * 0.55), top - 0.006],
    [0, top],
  ];
}

function stations(s: Shape, step = 0.15): number[] {
  const at = new Set<number>();
  const put = (z: number) => at.add(Math.round(Math.min(s.l, Math.max(-s.l, z)) * 1000) / 1000);
  for (const [z] of s.top) put(z);
  for (const z of s.cabin) put(z);
  for (const [a, b] of s.glass) {
    put(a);
    put(b);
  }
  for (const [z] of s.belt) put(z);
  const arc = step > 0.2 ? 6 : 8;
  for (const a of s.axles) for (let i = 0; i <= arc; i++) put(a + Math.cos((i / arc) * Math.PI) * (s.tyre + 0.075));
  const steps = Math.ceil((s.l * 2) / step);
  for (let i = 0; i <= steps; i++) put(-s.l + (i / steps) * s.l * 2);
  const sorted = [...at].sort((a, b) => a - b);
  // No slivers.
  return sorted.filter((z, i) => i === 0 || i === sorted.length - 1 || z - sorted[i - 1] > (step > 0.2 ? 0.05 : 0.018));
}

export class Skin {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  /** Height of the axle for things that turn with a wheel, and where it is along the car. */
  axle: number[] = [];
  tri(p: number[][], n: number[][], c: Rgb): void {
    for (let i = 0; i < 3; i++) {
      this.pos.push(...p[i]);
      this.nor.push(...n[i]);
      this.col.push(...c);
      this.axle.push(0, 0);
    }
  }
  quad(a: number[], b: number[], c: number[], d: number[], na: number[], nb: number[], nc: number[], nd: number[], colour: Rgb): void {
    this.tri([a, b, c], [na, nb, nc], colour);
    this.tri([a, c, d], [na, nc, nd], colour);
  }
  add(g: THREE.BufferGeometry, colour: Rgb, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, wheel: [number, number] | null = null): void {
    const f = g.index ? g.toNonIndexed() : g;
    f.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
    const p = f.attributes.position;
    const n = f.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(...colour);
      this.axle.push(...(wheel ?? [0, 0]));
    }
    f.dispose();
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('axle', new THREE.Float32BufferAttribute(this.axle, 2));
    const out = mergeVertices(g, 1e-4);
    g.dispose();
    return out;
  }
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

function skin(s: Shape, kind: Kind, body: Skin, glass: Skin, step?: number): void {
  const [z0, z1, z2, z3] = s.cabin;
  const zs = stations(s, step);
  loft(zs.map((z) => section(s, z, true).map(([x, y]) => [x, y, z])), body, (j, z) => {
    if (j === 0) return [body, BLACK];
    if (j === 4 && s.glass.some(([a, b]) => z > a && z < b)) return [glass, GLASS];
    if (j === 4 && kind !== 'van' && z > z1 && z < z2 && s.glass.some(([a, b]) => Math.abs(z - a) < 0.06 || Math.abs(z - b) < 0.06)) return [body, BLACK];
    if (j >= 6 && z > z2 && z < z3) return [glass, GLASS];
    if (j >= 6 && kind !== 'van' && z > z0 && z < z1) return [glass, GLASS];
    return [body, PAINT];
  });
}

/** Stretches a skin over half cross-sections, tail to nose, each a line of points from the underside up to the middle. `pick` says what each strip is made of. */
export function loft(grid: number[][][], ends: Skin, pick: (j: number, z: number) => readonly [Skin, Rgb]): void {
  const rows = grid[0].length;
  const normal = (i: number, j: number): number[] => {
    const a = grid[Math.max(0, i - 1)][j];
    const b = grid[Math.min(grid.length - 1, i + 1)][j];
    const c = grid[i][Math.max(0, j - 1)];
    const d = j === rows - 1 ? [-grid[i][j - 1][0], grid[i][j - 1][1], grid[i][j - 1][2]] : grid[i][j + 1];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
    const n = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const normals = grid.map((row, i) => row.map((_, j) => normal(i, j)));
  const flip = (p: number[]) => [-p[0], p[1], p[2]];

  for (let i = 0; i < grid.length - 1; i++) {
    const z = (grid[i][0][2] + grid[i + 1][0][2]) / 2;
    for (let j = 0; j < rows - 1; j++) {
      const [to, colour] = pick(j, z);
      const q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]];
      const n = [normals[i][j], normals[i + 1][j], normals[i + 1][j + 1], normals[i][j + 1]];
      to.quad(q[1], q[0], q[3], q[2], n[1], n[0], n[3], n[2], colour);
      to.quad(flip(q[0]), flip(q[1]), flip(q[2]), flip(q[3]), flip(n[0]), flip(n[1]), flip(n[2]), flip(n[3]), colour);
    }
  }
  // Close off the two ends.
  for (const [i, dir] of [[0, -1], [grid.length - 1, 1]]) {
    const row = grid[i];
    const n = [0, 0, dir];
    for (let j = 0; j < rows - 1; j++) {
      const [a, b] = [row[j], row[j + 1]];
      const [c, d] = [flip(b), flip(a)];
      if (dir > 0) ends.quad(d, a, b, c, n, n, n, n, PAINT);
      else ends.quad(a, d, c, b, n, n, n, n, PAINT);
    }
  }
}

/** A tyre and its rim, turning about the X axis. */
function wheel(r: number, width: number, close: boolean): Skin {
  const w = new Skin();
  const h = width / 2;
  const tyre = new THREE.LatheGeometry(
    [[r * 0.64, -h * 0.9], ...(close ? [[r * 0.93, -h]] : []), [r, -h * 0.72], [r, h * 0.72], ...(close ? [[r * 0.93, h]] : []), [r * 0.64, h * 0.9]].map(([x, y]) => new THREE.Vector2(x, y)), close ? 24 : 14,
  );
  w.add(tyre, RUBBER, 0, 0, 0, 0, 0, Math.PI / 2);
  for (const side of [-1, 1]) {
    w.add(new THREE.CircleGeometry(r * 0.66, close ? 20 : 12), [0.05, 0.05, 0.055], side * h * 0.6, 0, 0, 0, (side * Math.PI) / 2, 0);
    if (close) w.add(new THREE.TorusGeometry(r * 0.62, r * 0.045, 5, 22), CHROME, side * h * 0.86, 0, 0, 0, Math.PI / 2, 0);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      w.add(box(0.025, r * 0.56, r * 0.15), CHROME, side * h * 0.8, Math.cos(a) * r * 0.32, Math.sin(a) * r * 0.32, a);
    }
    if (close) w.add(new THREE.CylinderGeometry(r * 0.15, r * 0.15, 0.04, 10), CHROME, side * h * 0.82, 0, 0, 0, 0, Math.PI / 2);
  }
  return w;
}

export const wheelModel = (kind: Kind): THREE.BufferGeometry => wheel(SHAPES[kind].tyre, 0.23, true).build();

/** Lights, bumpers, mirrors, seams and so on. */
function trim(s: Shape, kind: Kind, body: Skin, inside: boolean): void {
  const zs = [s.l, -s.l];
  const nose = section(s, s.l - 0.06, false);
  const tail = section(s, -s.l + 0.06, false);
  const van = kind === 'van';
  // Bumpers, with a dark lower lip.
  for (const [z, row] of [[zs[0], nose], [zs[1], tail]] as const) {
    const w = row[2][0] * 1.96;
    const out = Math.sign(z) * 0.035;
    const g = new THREE.BoxGeometry(w, 0.17, 0.13, 8, inside ? 2 : 1, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - Math.sign(z) * Math.pow(Math.abs(p.getX(i) / (w / 2)), 3) * 0.12);
    g.computeVertexNormals();
    body.add(g, van ? BLACK : PAINT, 0, s.sill + 0.12, z + out);
    body.add(box(w * 0.76, 0.08, 0.1), BLACK, 0, s.sill + 0.02, z + out * 0.3);
    body.add(box(0.31, 0.1, 0.02), [0.72, 0.7, 0.62], 0, s.sill + (z > 0 ? 0.13 : 0.3), z + out + Math.sign(z) * 0.068);
    body.add(box(0.25, 0.035, 0.022), [0.08, 0.12, 0.28], 0, s.sill + (z > 0 ? 0.13 : 0.3), z + out + Math.sign(z) * 0.069);
  }
  const light = along(s.top, s.l - 0.03);
  const back = Math.min(along(s.top, -s.l + 0.03), van ? 1.25 : 9);
  for (const side of [-1, 1]) {
    // Lamps wrap a little round the corners.
    body.add(box(0.32, 0.1, 0.1), FRONT_LIGHT, side * s.w * 0.62, light - 0.05, s.l - 0.045, -0.1, side * 0.22);
    body.add(box(0.36, 0.14, 0.08), BLACK, side * s.w * 0.62, light - 0.05, s.l - 0.052, -0.1, side * 0.22);
    body.add(box(0.12, 0.05, 0.04), [2, 1, 0.2], side * s.w * 0.76, s.sill + 0.24, s.l - 0.02, 0, side * 0.3);
    if (van) body.add(box(0.13, 0.42, 0.06), TAIL_LIGHT, side * s.w * 0.8, 1.05, -s.l - 0.008);
    else body.add(box(kind === 'coupe' ? 0.46 : 0.34, kind === 'suv' ? 0.22 : 0.12, 0.08), TAIL_LIGHT, side * s.w * 0.6, back - 0.1, -s.l + 0.028, 0, -side * 0.05);
    // Mirrors, handles, seams between the panels, wipers.
    const mz = s.cabin[3] - 0.24;
    const my = along(s.belt, mz) + 0.06;
    body.add(new THREE.SphereGeometry(0.1, inside ? 12 : 7, inside ? 8 : 5).scale(1, 0.68, 0.62), kind === 'cab' || van ? BLACK : PAINT, side * (s.w + 0.065), my, mz);
    body.add(box(0.12, 0.025, 0.05), BLACK, side * (s.w - 0.02), my - 0.03, mz);
    const doors = van ? [[0.66, 2.1]] : kind === 'coupe' ? [[-0.42, 0.98]] : [[-0.27, 0.96], [-1.14, -0.27]];
    for (const [a, b] of doors) {
      const hz = a + 0.14;
      const hy = along(s.belt, hz) - 0.11;
      body.add(box(0.03, 0.026, 0.15), kind === 'cab' ? BLACK : CHROME, side * (s.w * 0.988 + 0.008), hy, hz);
      for (const z of [a, b]) {
        const row = section(s, z, true);
        for (let j = 1; j < 4; j++) {
          const [x0, y0] = row[j];
          const [x1, y1] = row[j + 1];
          const l = Math.hypot(x1 - x0, y1 - y0);
          if (l < 0.03) continue;
          body.add(box(0.008, l, 0.013), BLACK, side * ((x0 + x1) / 2), (y0 + y1) / 2, z, 0, 0, side * Math.atan2(x0 - x1, y1 - y0));
        }
      }
    }
  }
  // Grille, with a few chrome bars.
  body.add(box(s.w * 0.78, van ? 0.22 : 0.13, 0.05), BLACK, 0, light - (van ? 0.1 : 0.07), s.l - 0.012);
  for (let i = 0; i < 3; i++) body.add(box(s.w * 0.76, 0.012, 0.055), CHROME, 0, light - 0.11 + i * 0.04, s.l - 0.011);
  body.add(box(0.012, 0.012, 0.5), BLACK, 0.3, along(s.top, s.cabin[3]) + 0.03, s.cabin[3] - 0.1, 0.1, 1.2);
  body.add(box(0.012, 0.012, 0.5), BLACK, -0.25, along(s.top, s.cabin[3]) + 0.03, s.cabin[3] - 0.1, 0.1, 1.2);
  if (kind === 'coupe') {
    body.add(box(1.5, 0.03, 0.24), PAINT, 0, 1.03, -2.05, -0.06);
    for (const x of [-0.55, 0.55]) body.add(box(0.035, 0.14, 0.12), BLACK, x, 0.95, -2.03);
    for (const x of [-0.45, 0.45]) body.add(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 10), CHROME, x, 0.24, -2.24, Math.PI / 2);
  } else if (kind === 'suv') {
    for (const x of [-0.62, 0.62]) body.add(box(0.035, 0.035, 1.8), BLACK, x, 1.76, -0.75);
  } else if (kind === 'cab') {
    body.add(box(0.62, 0.15, 0.24), [2.2, 2, 1.4], 0, 1.555, -0.15);
    body.add(box(0.66, 0.045, 0.28), BLACK, 0, 1.475, -0.15);
    // The chequered line along the doors.
    for (const side of [-1, 1]) for (let i = 0; i < 15; i++) body.add(box(0.006, 0.05, 0.055), BLACK, side * (s.w + 0.001), 0.66 + (i % 2) * 0.05, -0.95 + i * 0.112);
  } else if (van) {
    body.add(box(0.012, 1.5, 0.012), BLACK, 0, 1.25, -2.955);
    for (const side of [-1, 1]) body.add(box(0.012, 1.45, 0.012), BLACK, side * (s.w * 0.995), 1.3, -0.3);
  }
  // Floor pan and wheel wells, so nobody can see through.
  body.add(box(s.w * 1.32, 0.34, s.l * 1.9), BLACK, 0, s.sill + 0.12, 0);
  body.add(box(s.w * 1.75, 0.05, s.l * 1.9), BLACK, 0, s.sill - 0.02, 0);
  for (const a of s.axles) body.add(box(s.w * 1.3, 0.2, s.tyre * 2.1), BLACK, 0, s.tyre + 0.3, a);
  if (!inside) return;
  const [sx, sy, sz] = s.seat;
  const cushion = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  for (const x of [sx, -sx]) {
    body.add(cushion(0.48, 0.14, 0.5), SEATS, x, sy - 0.13, sz + 0.1, -0.1);
    body.add(cushion(0.46, 0.62, 0.13), SEATS, x, sy + 0.24, sz - 0.23, -0.2);
    body.add(cushion(0.24, 0.16, 0.08), SEATS, x, sy + 0.63, sz - 0.34, -0.2);
  }
  if (!van && kind !== 'coupe') {
    body.add(cushion(s.w * 1.35, 0.14, 0.45), SEATS, 0, sy - 0.12, sz - 0.78);
    body.add(cushion(s.w * 1.35, 0.55, 0.13), SEATS, 0, sy + 0.18, sz - 1.02, -0.22);
  }
  const dash = s.cabin[3] - 0.2;
  body.add(cushion(s.w * 1.62, 0.2, 0.36), BLACK, 0, along(s.belt, dash) - 0.08, dash);
  body.add(box(0.22, 0.12, 0.02), [1.45, 1.9, 2.1], -0.02, along(s.belt, dash) - 0.03, dash - 0.19, 0.2);
  body.add(new THREE.TorusGeometry(0.17, 0.016, 6, 20), BLACK, sx, sy + 0.32, sz + 0.52, -0.42);
  body.add(box(0.3, 0.035, 0.02), BLACK, sx, sy + 0.32, sz + 0.52, -0.42);
}

export interface CarModel {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
}

/** The close-up version: separate glass, seats inside, wheels left off. */
export function carModel(kind: Kind): CarModel {
  const s = SHAPES[kind];
  const body = new Skin();
  const glass = new Skin();
  skin(s, kind, body, glass);
  trim(s, kind, body, true);
  return { body: body.build(), glass: glass.build() };
}

/** All in one piece, for the hundreds that are only driving or parked. */
export function streetCar(kind: Kind): THREE.BufferGeometry {
  const s = SHAPES[kind];
  const all = new Skin();
  skin(s, kind, all, all, 0.34);
  trim(s, kind, all, false);
  for (const z of s.axles) {
    for (const x of [-1, 1]) {
      const w = wheel(s.tyre, 0.23, false);
      const g = w.build();
      all.add(g, RUBBER, x * (s.w - 0.13), s.tyre, z, 0, 0, 0, [s.tyre, z]);
      // add() paints everything one colour: put the wheel's own back.
      const n = all.pos.length / 3;
      const own = g.index ? g.toNonIndexed().attributes.color : g.attributes.color;
      for (let i = 0; i < own.count; i++) for (let k = 0; k < 3; k++) all.col[(n - own.count + i) * 3 + k] = own.getComponent(i, k);
    }
  }
  return all.build();
}

/** Some seventy triangles, for far away. */
export function farCar(kind: Kind): THREE.BufferGeometry {
  const s = SHAPES[kind];
  const all = new Skin();
  const [z0, z1, z2, z3] = s.cabin;
  const zs = [-s.l, ...(kind === 'van' ? [-s.l + 0.08] : [z0, z1]), z2, z3, s.l - 0.12, s.l];
  // Sill, waist, edge of the roof.
  const rows = zs.map((z) => {
    const r = section(s, z, false);
    return [[...r[1], z], [...r[4], z], [...r[6], z]];
  });
  const flip = (p: number[]) => [-p[0], p[1], p[2]];
  const face = (a: number[], b: number[], c: number[], d: number[], colour: Rgb) => {
    const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const v = new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const n = u.cross(v).normalize().toArray();
    all.quad(a, b, c, d, n, n, n, n, colour);
  };
  for (let i = 0; i < zs.length - 1; i++) {
    const z = (zs[i] + zs[i + 1]) / 2;
    const [a, b] = [rows[i], rows[i + 1]];
    const cabin = s.glass.some(([g0, g1]) => z > g0 - 0.4 && z < g1 + 0.1) || (kind !== 'van' && z > z0 && z < z3);
    const screen = (z > z2 && z < z3) || (kind !== 'van' && z > z0 && z < z1);
    for (const j of [0, 1]) {
      const colour = j === 1 && cabin ? GLASS : PAINT;
      face(b[j], a[j], a[j + 1], b[j + 1], colour);
      face(flip(a[j]), flip(b[j]), flip(b[j + 1]), flip(a[j + 1]), colour);
    }
    face(flip(a[2]), flip(b[2]), b[2], a[2], screen ? GLASS : PAINT);
  }
  const [tail, nose] = [rows[0], rows[rows.length - 1]];
  face(flip(nose[0]), nose[0], nose[2], flip(nose[2]), PAINT);
  face(tail[0], flip(tail[0]), flip(tail[2]), tail[2], PAINT);
  for (const side of [-1, 1]) {
    const x = side * (s.w + 0.015);
    for (const z of s.axles) {
      const r = s.tyre * 0.92;
      const [p, q] = side > 0 ? [z + r, z - r] : [z - r, z + r];
      face([x, 0, p], [x, 0, q], [x, r * 2, q], [x, r * 2, p], RUBBER);
    }
    const [lx, w] = [side * s.w * 0.6, 0.17];
    const y = along(s.top, s.l - 0.03) - 0.06;
    face([lx - w, y - 0.07, s.l + 0.02], [lx + w, y - 0.07, s.l + 0.02], [lx + w, y + 0.06, s.l + 0.02], [lx - w, y + 0.06, s.l + 0.02], FRONT_LIGHT);
    face([lx + w, y, -s.l - 0.02], [lx - w, y, -s.l - 0.02], [lx - w, y + 0.14, -s.l - 0.02], [lx + w, y + 0.14, -s.l - 0.02], TAIL_LIGHT);
  }
  return all.build();
}

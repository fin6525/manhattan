import * as THREE from 'three';
import { DOORWAY, HOME, LAMPS, PANE, WINDOWS } from './home';
import { Kit, Rgb, rod, slab, turned } from './kit';
import { Rng } from './rng';

/**
 * Everything in the apartment, piece by piece. Distances are in metres: x east
 * of the doors, y above the floor, and z = minus the depth into the room, so
 * things "face" +z, towards the windows. Solid shapes are listed in home.ts.
 */

const OAK: Rgb = [0.5, 0.33, 0.19];
const WALNUT: Rgb = [0.25, 0.145, 0.085];
const PALE: Rgb = [0.68, 0.53, 0.36];
const BLACK: Rgb = [0.035, 0.036, 0.04];
const STEEL: Rgb = [0.55, 0.56, 0.57];
const BRASS: Rgb = [0.72, 0.5, 0.22];
const LINEN: Rgb = [0.78, 0.74, 0.67];
const WHITE: Rgb = [0.84, 0.82, 0.78];
const PLASTER: Rgb = [0.78, 0.75, 0.69];
const GREEN: Rgb = [0.11, 0.17, 0.135];
const LEATHER: Rgb = [0.36, 0.165, 0.075];
const CLAY: Rgb = [0.6, 0.3, 0.19];
const LEAF: Rgb = [0.09, 0.2, 0.07];

const DEEP = HOME.z1 - HOME.z0;
const TALL = HOME.ceiling - HOME.floor;

export function furnish(): Kit {
  const k = new Kit();
  shell(k);
  windows(k);
  curtains(k);
  bedroom(k);
  reading(k);
  wardrobe(k);
  hall(k);
  desk(k);
  table(k);
  living(k);
  kitchen(k);
  walls(k);
  return k;
}

/** A leaf: a bent, pointed blade seen from both sides. */
function leaf(length: number, width: number, droop: number): THREE.BufferGeometry {
  const n = 6;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const w = width * Math.sin(Math.PI * Math.min(1, t * 0.93 + 0.07)) * (1 - t * 0.35);
    const a = droop * t;
    const y = (length * Math.sin(a)) / Math.max(droop, 0.01);
    const z = (length * (1 - Math.cos(a))) / Math.max(droop, 0.01);
    pos.push(-w, y, z - w * 0.35, 0, y, z, w, y, z - w * 0.35);
    if (i < n) for (const [a0, b0] of [[0, 1], [1, 2]]) idx.push(i * 3 + a0, i * 3 + b0, i * 3 + 3 + b0, i * 3 + a0, i * 3 + 3 + b0, i * 3 + 3 + a0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function plant(k: Kit, x: number, y: number, z: number, height: number, leaves: number, seed: number, pot: Rgb = CLAY): void {
  const rng = new Rng(seed);
  const r = height * 0.14 + 0.045;
  k.add(turned([[0.001, 0], [r * 0.74, 0], [r, r * 1.75], [r * 1.06, r * 1.8], [r * 1.06, r * 2.05], [r * 0.92, r * 2.05], [r * 0.9, r * 1.8]]), 'plain', pot, x, y, z, 0, 0, 0, 0.85);
  k.add(rod(r * 0.9, 0.02, 14), 'plain', [0.05, 0.035, 0.025], x, y + r * 1.8, z, 0, 0, 0, 1);
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.4 + rng.range(-0.3, 0.3);
    const lift = rng.range(0.1, 0.62) * height * (1 - (i / leaves) * 0.3);
    const lean = rng.range(0.15, 0.75);
    const l = rng.range(0.45, 0.75) * height;
    const g = leaf(l, l * rng.range(0.16, 0.24), rng.range(0.9, 1.7));
    const shade = rng.range(0.7, 1.5);
    const c: Rgb = [LEAF[0] * shade, LEAF[1] * shade, LEAF[2] * shade];
    const px = x + Math.sin(a) * lift * 0.12;
    const pz = z + Math.cos(a) * lift * 0.12;
    const stem = r * 1.8 + lift;
    k.add(g.clone(), 'leaf', c, px, y + stem, pz, lean, a, 0, 0.55, 'own');
    const back = g;
    const ix = back.index!;
    for (let q = 0; q < ix.count; q += 3) {
      const t = ix.getX(q);
      ix.setX(q, ix.getX(q + 1));
      ix.setX(q + 1, t);
    }
    const nn = back.attributes.normal;
    for (let q = 0; q < nn.count; q++) nn.setXYZ(q, -nn.getX(q), -nn.getY(q), -nn.getZ(q));
    k.add(back, 'leaf', c, px, y + stem, pz, lean, a, 0, 0.6, 'own');
    k.add(rod(0.006, stem - r * 1.7, 5), 'leaf', [0.12, 0.17, 0.06], (x + px) / 2, y + (stem + r * 1.7) / 2, (z + pz) / 2, 0, 0, 0, 0.8);
  }
}

/** A soft block: cushions, mattresses, duvets. */
function pillow(w: number, h: number, d: number, puff = 0.5, seed = 1, n = 9): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, n, 3, n);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) / w) * 2;
    const t = (p.getZ(i) / d) * 2;
    const edge = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 5)) * Math.max(0, 1 - Math.pow(Math.abs(t), 5)), puff);
    const crease = Math.sin(u * 5.1 + seed) * Math.sin(t * 4.3 + seed * 2.1) * 0.05 + Math.sin((u + t) * 8 + seed) * 0.022;
    p.setY(i, p.getY(i) * (0.22 + 0.78 * edge) * (1 + crease * 2.2));
    // Corners pull in a little.
    const pull = 1 - 0.035 * (1 - edge) * (Math.abs(p.getY(i)) < h * 0.2 ? 0 : 1);
    p.setX(i, p.getX(i) * pull);
    p.setZ(i, p.getZ(i) * pull);
  }
  return smooth(g);
}

/** Shares normals between faces that meet, for rounded shading. */
function smooth(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.computeVertexNormals();
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const sums = new Map<string, number[]>();
  const key = (i: number) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(key(i)) ?? [0, 0, 0];
    s[0] += n.getX(i);
    s[1] += n.getY(i);
    s[2] += n.getZ(i);
    sums.set(key(i), s);
  }
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(key(i))!;
    const l = Math.hypot(s[0], s[1], s[2]) || 1;
    n.setXYZ(i, s[0] / l, s[1] / l, s[2] / l);
  }
  return g;
}

function books(k: Kit, x: number, y: number, z: number, width: number, height: number, depth: number, seed: number, turn = 0): void {
  const rng = new Rng(seed);
  const COVERS: Rgb[] = [[0.42, 0.1, 0.08], [0.08, 0.16, 0.24], [0.62, 0.52, 0.34], [0.1, 0.22, 0.16], [0.7, 0.66, 0.58], [0.12, 0.12, 0.13], [0.55, 0.3, 0.1], [0.3, 0.32, 0.36], [0.72, 0.42, 0.2]];
  k.at(x, y, z, turn, () => {
    let at = 0;
    while (at < width - 0.02) {
      const w = rng.range(0.018, 0.048);
      if (at + w > width) break;
      const h = height * rng.range(0.68, 0.96);
      const tilt = rng.chance(0.06) ? 0.16 : 0;
      k.box(w * 0.94, h, depth * rng.range(0.72, 0.95), 'plain', rng.pick(COVERS), at + w / 2, h / 2, 0, 0.72, 0.003, 0);
      if (tilt) at += 0.03;
      at += w;
    }
  });
}

// ---------------------------------------------------------------------------

function shell(k: Kit): void {
  const { x0, x1 } = HOME;
  const w = x1 - x0;
  k.panel([x0, 0, 0.3], [w, 0, 0], [0, 0, -DEEP - 0.3], 'planks', [0.62, 0.42, 0.26], 0.36, 0.13);
  k.panel([x0, TALL, -DEEP], [w, 0, 0], [0, 0, DEEP], 'plain', [0.8, 0.78, 0.74], 0.95, 0.24);
  // West wall in old brick, the others plastered. The kitchen corner is dark green.
  k.panel([x0, 0, 0], [0, 0, -DEEP], [0, TALL, 0], 'brick', [0.5, 0.25, 0.17], 0.92, 0.14);
  k.panel([x1, 0, -DEEP], [0, 0, DEEP], [0, TALL, 0], 'plain', PLASTER, 0.92, 0.16);
  k.panel([x0, 0, -DEEP], [10, 0, 0], [0, TALL, 0], 'plain', PLASTER, 0.92, 0.16);
  k.panel([2, 0, -DEEP], [6, 0, 0], [0, TALL, 0], 'plain', GREEN, 0.85, 0.16);
  // The window wall, in the pieces between its openings.
  const seen = [x0, ...WINDOWS.flatMap((o) => [o.x0, o.x1]), x1];
  for (let i = 0; i < seen.length; i += 2) k.panel([seen[i + 1], 0, 0], [seen[i] - seen[i + 1], 0, 0], [0, TALL, 0], 'plain', PLASTER, 0.92, 0.16);
  for (const o of WINDOWS) {
    const wide = o.x0 - o.x1;
    k.panel([o.x1, o.y1, 0], [wide, 0, 0], [0, TALL - o.y1, 0], 'plain', PLASTER, 0.92, 0.16);
    if (o.y0 > 0) {
      k.panel([o.x1, 0, 0], [wide, 0, 0], [0, o.y0, 0], 'plain', PLASTER, 0.92, 0.16);
      // A deep oak sill.
      k.box(-wide + 0.1, 0.04, 0.34, 'wood', OAK, (o.x0 + o.x1) / 2, o.y0 + 0.005, 0.12, 0.45, 0.01);
    }
    // The sides and top of the opening.
    k.panel([o.x0, o.y0, 0.3], [0, 0, -0.3], [0, o.y1 - o.y0, 0], 'plain', PLASTER, 0.9, 0.15);
    k.panel([o.x1, o.y0, 0], [0, 0, 0.3], [0, o.y1 - o.y0, 0], 'plain', PLASTER, 0.9, 0.15);
    k.panel([o.x0, o.y1, 0], [-wide, 0, 0], [0, 0, 0.3], 'plain', PLASTER, 0.9, 0.15);
  }
  // Skirting boards.
  const skirt = 0.13;
  k.box(0.02, skirt, DEEP, 'plain', WHITE, x1 - 0.01, skirt / 2, -DEEP / 2, 0.5, 0.004);
  k.box(0.02, skirt, DEEP, 'plain', WHITE, x0 + 0.01, skirt / 2, -DEEP / 2, 0.5, 0.004);
  for (const [a, b] of [[-8, -3.45], [-2.35, 2.3]]) k.box(b - a, skirt, 0.02, 'plain', WHITE, (a + b) / 2, skirt / 2, -DEEP + 0.01, 0.5, 0.004);
  // Oak beams, a duct with its hangers and vents, and a sprinkler pipe.
  for (const x of [-6, -2, 2, 6]) k.box(0.24, 0.3, DEEP, 'wood', [0.33, 0.21, 0.13], x, TALL - 0.15, -DEEP / 2, 0.8, 0.012);
  k.add(rod(0.17, 15.6, 20), 'metal', STEEL, 0, TALL - 0.55, -8.95, 0, 0, Math.PI / 2, 0.42);
  for (let x = -7.4; x < 7.6; x += 1.15) k.add(rod(0.178, 0.03, 20), 'metal', [0.5, 0.51, 0.52], x, TALL - 0.55, -8.95, 0, 0, Math.PI / 2, 0.4);
  for (const x of [-6.2, -2.2, 1.8, 5.8]) k.box(0.02, 0.4, 0.02, 'metal', STEEL, x, TALL - 0.2, -8.95, 0.5, 0);
  for (const x of [-4.4, 0, 4.4]) k.box(0.6, 0.02, 0.16, 'metal', [0.3, 0.3, 0.31], x, TALL - 0.72, -8.95, 0.5, 0.004);
  k.add(rod(0.022, 15.8, 8), 'metal', [0.45, 0.1, 0.07], 0, TALL - 0.34, -1.2, 0, 0, Math.PI / 2, 0.45);
  for (const x of [-5, 0, 5]) k.add(rod(0.012, 0.1, 6), 'metal', BRASS, x, TALL - 0.4, -1.2);
}

/** Black steel frames. The door leaves are separate: they move. */
function windows(k: Kit): void {
  const z = 0.16;
  for (const o of WINDOWS) {
    const w = o.x1 - o.x0;
    const h = o.y1 - o.y0;
    const cx = (o.x0 + o.x1) / 2;
    const door = o === DOORWAY;
    const foot = door ? 2.75 : o.y0;
    for (const x of [o.x0 + 0.03, o.x1 - 0.03]) k.box(0.06, h, 0.09, 'metal', BLACK, x, o.y0 + h / 2, z, 0.5, 0.004);
    k.box(w, 0.06, 0.09, 'metal', BLACK, cx, o.y1 - 0.03, z, 0.5, 0.004);
    k.box(w, 0.06, 0.09, 'metal', BLACK, cx, foot + 0.03, z, 0.5, 0.004);
    const cols = door ? 4 : Math.round(w / PANE.w);
    for (let i = 1; i < cols; i++) k.box(0.028, o.y1 - foot, 0.05, 'metal', BLACK, o.x0 + (w * i) / cols, (foot + o.y1) / 2, z, 0.5, 0);
    if (!door) for (let y = o.y0 + PANE.h; y < o.y1 - 0.1; y += PANE.h) k.box(w, 0.028, 0.05, 'metal', BLACK, cx, y, z, 0.5, 0);
  }
  k.box(DOORWAY.x1 - DOORWAY.x0, 0.015, 0.34, 'metal', [0.3, 0.27, 0.22], 0, 0.004, 0.15, 0.5, 0.003);
}

function curtains(k: Kit): void {
  k.add(rod(0.016, 15.4, 8), 'metal', BLACK, 0, 3.62, -0.16, 0, 0, Math.PI / 2, 0.5);
  for (const [x, w] of [[-7.62, 0.62], [-1.65, 0.7], [1.65, 0.7], [7.62, 0.62]]) {
    const cols = 40;
    const rows = 10;
    const g = new THREE.PlaneGeometry(w, 3.55, cols, rows);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = (p.getX(i) / w + 0.5) * Math.PI * 2 * 5;
      const low = 0.5 - p.getY(i) / 3.55;
      p.setZ(i, Math.sin(u) * (0.045 + 0.03 * low) + Math.sin(u * 0.31 + low * 3) * 0.02 * low);
      p.setX(i, p.getX(i) * (1 + 0.08 * low));
    }
    g.computeVertexNormals();
    k.add(g, 'fabric', LINEN, x, 1.83, -0.16, 0, Math.PI, 0, 0.95);
    // The side seen from outside.
    const back = new THREE.PlaneGeometry(w, 3.55, 1, 1);
    k.add(back, 'fabric', LINEN, x, 1.83, -0.075, 0, 0, 0, 0.95);
  }
}

function lampOn(k: Kit, i: number, build: (y: number) => void): void {
  const l = LAMPS[i];
  k.at(l.x, 0, -l.d, 0, () => build(l.y));
}

/** A fabric lampshade, bright inside. */
function shade(k: Kit, y: number, r0: number, r1: number, h: number, glow = 1.6): void {
  k.add(new THREE.CylinderGeometry(r1, r0, h, 22, 1, true), 'glow', [glow, glow * 0.68, glow * 0.38], 0, y, 0);
  const inner = new THREE.CylinderGeometry(r1 * 0.97, r0 * 0.97, h, 22, 1, true);
  inner.scale(-1, 1, 1);
  k.add(inner, 'glow', [glow * 2, glow * 1.45, glow * 0.85], 0, y, 0);
}

function bedroom(k: Kit): void {
  // The bed: oak frame, mattress, duvet pushed back, a wool throw and pillows.
  k.at(-6.75, 0, -6.6, 0, () => {
    k.box(2.28, 0.1, 1.8, 'wood', WALNUT, 0, 0.27, 0, 0.5, 0.02);
    for (const x of [-1, 1]) for (const z of [-0.78, 0.78]) k.box(0.08, 0.24, 0.08, 'wood', WALNUT, x, 0.12, z, 0.5, 0.01);
    k.add(slab(2.16, 0.24, 1.72, 0.05, 3), 'fabric', WHITE, 0.02, 0.43, 0, 0, 0, 0, 0.95);
    const duvet = new THREE.BoxGeometry(1.62, 0.13, 1.92, 40, 3, 44);
    const p = duvet.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const side = Math.max(0, Math.abs(z) - 0.84);
      const foot = Math.max(0, x - 0.76);
      const fold = Math.sin(x * 9 + z * 4) * 0.012 + Math.sin(x * 3.1 - z * 7.3) * 0.016 + Math.sin(z * 17 + x * 2) * 0.006;
      p.setXYZ(i, x + (x < -0.7 ? Math.sin(z * 4) * 0.03 : 0), y + (y > 0 ? fold : fold * 0.3) - side * 1.5 - foot * 1.2, z * (side > 0 ? 0.985 : 1) + Math.sin(x * 13) * side * 0.1);
    }
    k.add(smooth(duvet), 'fabric', [0.19, 0.29, 0.3], 0.35, 0.585, 0, 0, 0, 0, 0.95);
    k.add(slab(0.34, 0.05, 1.88, 0.022, 2), 'fabric', LINEN, -0.36, 0.655, 0, 0, 0, 0.03, 0.95);
    const throwOver = new THREE.BoxGeometry(0.6, 0.04, 1.98, 14, 1, 44);
    const t = throwOver.attributes.position;
    for (let i = 0; i < t.count; i++) {
      const z = t.getZ(i);
      const side = Math.max(0, Math.abs(z) - 0.86);
      t.setXYZ(i, t.getX(i) + Math.sin(z * 5) * 0.02, t.getY(i) + Math.sin(z * 11 + t.getX(i) * 9) * 0.008 - side * 2.1, z * (side > 0 ? 0.98 : 1));
    }
    k.add(smooth(throwOver), 'fabric', [0.62, 0.32, 0.12], 0.72, 0.685, 0, 0, 0, 0, 1);
    for (const z of [-0.43, 0.43]) {
      k.add(pillow(0.42, 0.2, 0.7, 0.45, z * 7), 'fabric', WHITE, -0.86, 0.66, z, 0, 0, 0.5, 0.95);
      k.add(pillow(0.4, 0.19, 0.62, 0.45, z * 3 + 1), 'fabric', [0.52, 0.55, 0.5], -0.68, 0.68, z * 0.96, 0, 0.08, 0.62, 0.95);
    }
  });
  // Buttoned headboard.
  k.box(0.05, 0.9, 2.0, 'wood', WALNUT, -7.97, 0.7, -6.6, 0.5, 0.01);
  for (let i = 0; i < 5; i++) k.add(slab(0.09, 0.62, 0.37, 0.04, 3), 'fabric', [0.33, 0.36, 0.3], -7.9, 0.82, -7.36 + i * 0.38, 0, 0, 0, 0.95);
  // Bedside tables, each with a lamp.
  [-5.24, -7.96].forEach((z, i) => {
    k.at(-7.375, 0, z, 0, () => {
      k.box(0.72, 0.36, 0.5, 'wood', OAK, 0, 0.38, 0, 0.45, 0.012);
      for (const y of [0.29, 0.46]) {
        k.box(0.012, 0.15, 0.46, 'wood', PALE, 0.362, y, 0, 0.45, 0.004);
        k.add(rod(0.012, 0.03, 8), 'metal', BRASS, 0.38, y, 0, 0, 0, Math.PI / 2, 0.35);
      }
      for (const [x, zz] of [[-0.31, -0.2], [0.31, -0.2], [-0.31, 0.2], [0.31, 0.2]]) k.add(rod(0.016, 0.21, 8, 0.024), 'wood', OAK, x, 0.105, zz);
      if (i === 0) {
        k.box(0.17, 0.025, 0.23, 'plain', [0.12, 0.2, 0.28], 0.2, 0.573, 0.08, 0.6, 0.003, 0.2);
        k.box(0.15, 0.02, 0.21, 'plain', [0.66, 0.4, 0.2], 0.2, 0.596, 0.08, 0.6, 0.003, -0.1);
      } else {
        k.box(0.13, 0.075, 0.08, 'plain', BLACK, 0.2, 0.6, 0.02, 0.4, 0.012, 1.4);
        k.box(0.004, 0.035, 0.075, 'glow', [2.6, 0.3, 0.12], 0.242, 0.6, 0.012, 1, 0, -0.17);
        k.add(turned([[0.001, 0], [0.03, 0], [0.034, 0.1], [0.031, 0.1], [0.028, 0.006]], 12), 'plain', [0.6, 0.65, 0.68], 0.24, 0.56, -0.16, 0, 0, 0, 0.1);
      }
    });
    lampOn(k, i, (y) => {
      k.add(turned([[0.001, 0], [0.09, 0], [0.085, 0.02], [0.03, 0.05], [0.075, 0.16], [0.09, 0.24], [0.05, 0.33], [0.016, 0.36], [0.012, 0.45], [0.001, 0.45]], 20), 'plain', [0.2, 0.33, 0.34], 0, 0.56, 0, 0, 0, 0, 0.25);
      shade(k, y + 0.03, 0.17, 0.12, 0.23, 1.5);
    });
  });
  // Rug under the bed.
  k.add(slab(3.0, 0.016, 2.9, 0.006), 'rug', [0.62, 0.55, 0.44], -5.95, 0.008, -6.6, 0, 0, 0, 1);
  // Frosted bathroom door, light on behind it.
  k.at(-7.985, 0, -9.1, Math.PI / 2, () => {
    k.box(1.06, 2.22, 0.05, 'wood', WALNUT, 0, 1.11, 0, 0.5, 0.006);
    k.box(0.72, 1.72, 0.06, 'glow', [0.5, 0.46, 0.38], 0, 1.18, 0.005, 1, 0.004);
    for (const y of [0.75, 1.18, 1.61]) k.box(0.74, 0.025, 0.075, 'wood', WALNUT, 0, y, 0.005, 0.5, 0.003);
    k.box(0.025, 1.74, 0.075, 'wood', WALNUT, 0, 1.18, 0.005, 0.5, 0.003);
    k.add(rod(0.022, 0.06, 12), 'metal', BRASS, 0.44, 1.02, 0.05, Math.PI / 2, 0, 0, 0.3);
  });
}

function reading(k: Kit): void {
  // Bookcase against the brick.
  k.at(-7.81, 0, -3.45, Math.PI / 2, () => {
    for (const x of [-1.08, -0.36, 0.36, 1.08]) k.box(0.035, 2.5, 0.36, 'wood', WALNUT, x, 1.25, 0, 0.5, 0.004);
    for (let s = 0; s <= 6; s++) k.box(2.18, 0.035, 0.36, 'wood', WALNUT, 0, 0.06 + s * 0.402, 0, 0.5, 0.004);
    k.box(2.16, 2.45, 0.015, 'wood', [0.17, 0.1, 0.06], 0, 1.25, -0.175, 0.8, 0);
    const rng = new Rng(41);
    for (let s = 0; s < 6; s++) {
      for (let c = 0; c < 3; c++) {
        const x = -1.055 + c * 0.72;
        const y = 0.078 + s * 0.402;
        const what = rng.next();
        if (what < 0.62) books(k, x, y, 0.02, 0.665, 0.36, 0.26, s * 10 + c);
        else if (what < 0.76) {
          books(k, x, y, 0.02, 0.36, 0.33, 0.26, s * 10 + c);
          k.add(turned([[0.001, 0], [0.05, 0], [0.085, 0.09], [0.05, 0.19], [0.03, 0.22], [0.042, 0.25]], 16), 'plain', rng.pick([CLAY, WHITE, [0.16, 0.28, 0.32]] as Rgb[]), x + 0.52, y, 0.03, 0, 0, 0, 0.4);
        } else if (what < 0.88) {
          for (let b = 0; b < 4; b++) k.box(0.3 - b * 0.02, 0.035, 0.22, 'plain', [[0.5, 0.14, 0.1], [0.75, 0.7, 0.6], [0.1, 0.18, 0.26], [0.2, 0.32, 0.24]][b] as unknown as Rgb, x + 0.2, y + 0.018 + b * 0.036, 0.03, 0.7, 0.003, (b % 2) * 0.12);
          k.box(0.2, 0.26, 0.012, 'picture', [0.31 + s * 0.17, 0.2, 1], x + 0.53, y + 0.135, 0.05, 0.4, 0, -0.18);
        } else plant(k, x + 0.33, y, 0.04, 0.24, 9, s * 7 + c, WHITE);
      }
    }
  });
  // Leather armchair, turned towards the room, and a small plant stand.
  k.at(-6.35, 0, -1.48, Math.PI * 0.72, () => {
    for (const x of [-0.36, 0.36]) for (const z of [-0.34, 0.34]) k.add(rod(0.016, 0.24, 8, 0.024), 'wood', WALNUT, x, 0.12, z, z > 0 ? -0.12 : 0.12, 0, x > 0 ? 0.1 : -0.1);
    k.box(0.84, 0.07, 0.82, 'wood', WALNUT, 0, 0.25, 0, 0.5, 0.02);
    k.add(slab(0.7, 0.18, 0.76, 0.06, 3), 'fabric', LEATHER, 0, 0.38, 0.03, 0, 0, 0, 0.42);
    k.add(slab(0.78, 0.66, 0.17, 0.07, 3), 'fabric', LEATHER, 0, 0.72, -0.38, -0.22, 0, 0, 0.42);
    for (const x of [-0.42, 0.42]) k.add(slab(0.13, 0.36, 0.78, 0.055, 3), 'fabric', LEATHER, x, 0.42, 0, 0, 0, 0, 0.42);
    k.add(pillow(0.42, 0.16, 0.42, 0.45, 3), 'fabric', [0.66, 0.46, 0.16], 0.02, 0.63, -0.2, 1.15, 0, 0.12, 0.95);
  });
  plant(k, -7.4, 0, -0.65, 1.5, 17, 5, [0.68, 0.66, 0.6]);
  // A guitar on its stand.
  k.at(-7.55, 0, -4.86, Math.PI / 2, () => {
    const body = new THREE.Shape();
    body.moveTo(0, -0.24);
    body.bezierCurveTo(0.27, -0.26, 0.25, 0.02, 0.13, 0.04);
    body.bezierCurveTo(0.1, 0.09, 0.2, 0.16, 0.14, 0.23);
    body.bezierCurveTo(0.1, 0.28, 0.03, 0.26, 0, 0.26);
    body.bezierCurveTo(-0.03, 0.26, -0.1, 0.28, -0.14, 0.23);
    body.bezierCurveTo(-0.2, 0.16, -0.1, 0.09, -0.13, 0.04);
    body.bezierCurveTo(-0.25, 0.02, -0.27, -0.26, 0, -0.24);
    const lean = -0.17;
    k.add(new THREE.ExtrudeGeometry(body, { depth: 0.09, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1, curveSegments: 10 }), 'wood', [0.72, 0.42, 0.16], 0, 0.44, 0, lean, 0, 0, 0.25);
    k.add(rod(0.045, 0.004, 18), 'plain', BLACK, 0, 0.482, 0.092, Math.PI / 2 + lean, 0, 0, 0.6);
    k.box(0.12, 0.025, 0.012, 'wood', WALNUT, 0, 0.33, 0.124, 0.5, 0.003);
    k.add(slab(0.052, 0.56, 0.03, 0.006), 'wood', WALNUT, 0, 0.92, 0.012, lean, 0, 0, 0.5);
    k.add(slab(0.075, 0.17, 0.022, 0.006), 'wood', WALNUT, 0, 1.27, -0.05, lean - 0.12, 0, 0, 0.5);
    for (let s = -2.5; s <= 2.5; s++) k.add(rod(0.0012, 0.92, 4), 'metal', STEEL, s * 0.008, 0.78, 0.066, lean, 0, 0, 0.3);
    for (const x of [-0.13, 0.13]) k.add(rod(0.01, 0.5, 6), 'metal', BLACK, x, 0.22, -0.02, 0.3, 0, x > 0 ? 0.25 : -0.25);
  });
}

function wardrobe(k: Kit): void {
  k.at(-5.9, 0, -DEEP + 0.31, 0, () => {
    const h = 2.45;
    for (const x of [-1.585, 0, 1.585]) k.box(0.03, h, 0.6, 'wood', OAK, x, h / 2, 0, 0.5, 0.004);
    k.box(3.2, 0.03, 0.62, 'wood', OAK, 0, h - 0.015, 0, 0.5, 0.004);
    k.box(3.2, 0.08, 0.6, 'wood', OAK, 0, 0.04, 0, 0.5, 0.004);
    k.box(3.16, h - 0.1, 0.01, 'wood', [0.34, 0.225, 0.14], 0, h / 2, -0.29, 0.7, 0);
    // Left half: two closed doors, one with a mirror.
    for (const x of [-1.19, -0.395]) {
      k.box(0.77, h - 0.12, 0.024, 'wood', OAK, x, h / 2 + 0.035, 0.3, 0.45, 0.006);
      k.box(0.016, 0.34, 0.02, 'metal', BRASS, x + (x < -1 ? 0.33 : -0.33), 1.2, 0.325, 0.3, 0.004);
    }
    // Right half stands open: a rail of clothes, shelves of jumpers, shoes.
    k.box(0.03, h - 0.1, 0.56, 'wood', OAK, 1.0, h / 2, 0, 0.5, 0.004);
    k.add(rod(0.014, 0.98, 8), 'metal', BRASS, 0.5, 2.12, 0.02, 0, 0, Math.PI / 2, 0.3);
    const rng = new Rng(9);
    const CLOTH: Rgb[] = [[0.14, 0.22, 0.32], [0.55, 0.52, 0.45], [0.45, 0.12, 0.1], [0.17, 0.28, 0.2], [0.09, 0.09, 0.1], [0.7, 0.46, 0.16], [0.36, 0.38, 0.4], [0.75, 0.72, 0.68]];
    for (let i = 0; i < 11; i++) {
      const x = 0.08 + i * 0.083;
      const long = rng.range(0.72, 1.12);
      const g = new THREE.BoxGeometry(0.05, long, 0.44, 2, 8, 10);
      const p = g.attributes.position;
      for (let q = 0; q < p.count; q++) {
        const y = p.getY(q) / long + 0.5;
        const z = p.getZ(q);
        const shoulder = y > 0.86 ? (y - 0.86) * 1.25 * Math.abs(z / 0.22) : 0;
        p.setXYZ(q, p.getX(q) * (0.5 + 0.7 * (1 - y)) + Math.sin(z * 24 + i * 2) * 0.014 * (1.1 - y), p.getY(q) - shoulder * 0.8, z * (y > 0.8 ? 1 : 0.92));
      }
      k.add(smooth(g), 'fabric', CLOTH[i % CLOTH.length], x, 2.05 - long / 2, 0.02, 0, rng.range(-0.08, 0.08), 0, 0.95);
      k.add(new THREE.TorusGeometry(0.022, 0.0035, 4, 10, Math.PI * 1.3), 'metal', STEEL, x, 2.1, 0.02, 0, Math.PI / 2, 0);
    }
    for (let s = 0; s < 5; s++) {
      const y = 0.09 + s * 0.46;
      if (s) k.box(0.56, 0.022, 0.56, 'wood', OAK, 1.29, y, 0, 0.5, 0.003);
      for (let q = 0; q < 3; q++) k.add(slab(0.4, 0.07, 0.38, 0.028, 2), 'fabric', CLOTH[(s * 3 + q + 2) % 8], 1.29 + rng.range(-0.02, 0.02), y + 0.05 + q * 0.072, 0.05, 0, rng.range(-0.06, 0.06), 0, 0.95);
    }
    for (let q = 0; q < 4; q++) {
      const c = CLOTH[(q * 3 + 1) % 8];
      for (const s of [-0.05, 0.05]) {
        k.add(slab(0.08, 0.03, 0.27, 0.012, 1), 'plain', WHITE, 0.16 + q * 0.23 + s, 0.095, 0.08, 0, 0, 0, 0.7);
        k.add(slab(0.075, 0.075, 0.18, 0.03, 2), 'fabric', c, 0.16 + q * 0.23 + s, 0.135, 0.035, 0, 0, 0, 0.8);
      }
    }
    // Boxes on top, and the lamp above.
    k.box(0.5, 0.24, 0.4, 'plain', [0.62, 0.52, 0.38], -1.1, h + 0.12, 0, 0.9, 0.006, 0.1);
    k.box(0.7, 0.2, 0.42, 'fabric', LEATHER, 0.9, h + 0.1, 0, 0.6, 0.03, -0.06);
  });
  lampOn(k, 6, (y) => {
    k.box(1.5, 0.03, 0.05, 'metal', BLACK, 0, y + 0.03, 0.1, 0.5, 0.004);
    k.box(1.46, 0.012, 0.035, 'glow', [3.4, 2.4, 1.4], 0, y + 0.01, 0.1, 1, 0);
  });
  // A tall mirror leaning on the wall beside it.
  k.at(-4.02, 0, -DEEP + 0.16, 0, () => {
    k.add(slab(0.5, 1.72, 0.03, 0.006), 'wood', BLACK, 0, 0.87, 0, -0.07, 0, 0, 0.5);
    k.add(slab(0.44, 1.66, 0.034, 0.002), 'metal', [0.86, 0.87, 0.87], 0, 0.87, 0.002, -0.07, 0, 0, 0.03);
  });
}

function hall(k: Kit): void {
  // The front door, with its locks and a peephole, and the coat hooks beside it.
  k.at(-2.9, 0, -DEEP + 0.03, 0, () => {
    for (const x of [-0.53, 0.53]) k.box(0.09, 2.3, 0.08, 'plain', WHITE, x, 1.15, 0, 0.5, 0.006);
    k.box(1.15, 0.09, 0.08, 'plain', WHITE, 0, 2.3, 0, 0.5, 0.006);
    k.box(0.97, 2.25, 0.04, 'plain', [0.1, 0.19, 0.24], 0, 1.125, 0, 0.35, 0.004);
    for (const y of [0.55, 1.62]) for (const x of [-0.23, 0.23]) k.box(0.34, y < 1 ? 0.7 : 0.95, 0.03, 'plain', [0.115, 0.215, 0.27], x, y, 0.012, 0.35, 0.01);
    k.add(turned([[0.001, 0], [0.012, 0], [0.012, 0.03], [0.03, 0.045], [0.034, 0.065], [0.001, 0.08]], 14), 'metal', BRASS, 0.4, 1.02, 0.02, Math.PI / 2, 0, 0, 0.25);
    k.add(rod(0.026, 0.014, 14), 'metal', BRASS, 0.4, 1.2, 0.028, Math.PI / 2, 0, 0, 0.25);
    k.add(rod(0.012, 0.012, 10), 'metal', BRASS, 0, 1.55, 0.036, Math.PI / 2, 0, 0, 0.25);
    k.box(0.05, 0.014, 0.02, 'metal', BRASS, 0.36, 1.42, 0.03, 0.3, 0.003);
  });
  k.box(1.15, 0.1, 0.025, 'wood', OAK, -1.55, 1.75, -DEEP + 0.015, 0.5, 0.004);
  const COATS: [Rgb, number][] = [[[0.5, 0.36, 0.14], 1.02], [[0.13, 0.16, 0.22], 0.86], [[0.2, 0.24, 0.16], 0.72]];
  [-1.98, -1.7, -1.42, -1.14].forEach((x, i) => {
    k.add(rod(0.01, 0.08, 8), 'metal', BRASS, x, 1.74, -DEEP + 0.06, Math.PI / 2 - 0.4, 0, 0, 0.3);
    if (i > 2) return;
    const [c, long] = COATS[i];
    const g = new THREE.BoxGeometry(0.34, long, 0.13, 12, 12, 3);
    const p = g.attributes.position;
    for (let q = 0; q < p.count; q++) {
      const y = p.getY(q) / long + 0.5;
      const spread = 0.24 + 0.76 * Math.min(1, (1 - y) * 4.2);
      const u = p.getX(q) / 0.17;
      p.setXYZ(q, p.getX(q) * spread, p.getY(q) - Math.abs(u) * 0.03, p.getZ(q) * (0.6 + 0.5 * (1 - y)) + Math.sin(u * 7 + i * 2) * 0.018 * (1 - y));
    }
    k.add(smooth(g), 'fabric', c, x, 1.76 - long / 2, -DEEP + 0.12, 0, 0, 0, 0.95);
  });
  // A bench with shoes under it, and an umbrella stand by the door.
  k.box(0.9, 0.04, 0.3, 'wood', OAK, -1.45, 0.44, -DEEP + 0.17, 0.5, 0.008);
  for (const x of [-1.86, -1.04]) k.box(0.04, 0.42, 0.28, 'wood', OAK, x, 0.21, -DEEP + 0.17, 0.5, 0.006);
  [-1.66, -1.36].forEach((x, i) => {
    for (const s of [-0.055, 0.055]) {
      k.add(slab(0.09, 0.03, 0.28, 0.013, 1), 'plain', WHITE, x + s, 0.015, -DEEP + 0.2, 0, 0, 0, 0.7);
      k.add(slab(0.085, 0.07, 0.2, 0.03, 2), 'fabric', i ? [0.42, 0.11, 0.09] : [0.1, 0.11, 0.13], x + s, 0.055, -DEEP + 0.16, 0, 0, 0, 0.8);
    }
  });
  k.add(slab(1.0, 0.014, 0.62, 0.005), 'rug', [0.42, 0.33, 0.24], -2.9, 0.007, -DEEP + 0.5, 0, 0, 0, 1);
}

/** A round table with three chairs, a vase and a half-finished breakfast. */
function table(k: Kit): void {
  k.at(-2.65, 0, -7.95, 0, () => {
    k.add(rod(0.52, 0.032, 40), 'wood', PALE, 0, 0.724, 0, 0, 0, 0, 0.35);
    k.add(turned([[0.001, 0], [0.27, 0], [0.26, 0.02], [0.06, 0.06], [0.04, 0.2], [0.045, 0.66], [0.13, 0.71]], 22), 'plain', WHITE, 0, 0, 0, 0, 0, 0, 0.35);
    k.add(slab(2.5, 0.013, 2.3, 0.005), 'rug', [0.2, 0.3, 0.32], 0, 0.007, 0, 0, 0, 0, 1);
    k.add(turned([[0.001, 0], [0.04, 0], [0.075, 0.07], [0.07, 0.13], [0.03, 0.19], [0.036, 0.23]], 18), 'plain', [0.24, 0.36, 0.38], 0.04, 0.74, -0.05, 0, 0, 0, 0.25);
    const rng = new Rng(17);
    for (let i = 0; i < 7; i++) {
      const [rx, rz] = [rng.range(-0.35, 0.35), rng.range(-0.35, 0.35)];
      k.add(rod(0.0035, 0.3, 5), 'leaf', [0.12, 0.2, 0.07], 0.04 + rz * -0.12, 1.06, -0.05 + rx * 0.12, rx, 0, rz, 0.8);
      const [hx, hz] = [0.04 - rz * 0.29, -0.05 + rx * 0.29];
      k.add(new THREE.SphereGeometry(0.036, 9, 7), 'fabric', rng.pick([[0.78, 0.4, 0.12], [0.8, 0.72, 0.6], [0.6, 0.16, 0.14]] as Rgb[]), hx, 1.22 - Math.hypot(rx, rz) * 0.05, hz);
    }
    k.add(rod(0.1, 0.012, 22, 0.115), 'plain', WHITE, 0.2, 0.747, 0.26, 0, 0, 0, 0.3);
    k.add(slab(0.09, 0.03, 0.09, 0.012, 2), 'plain', [0.62, 0.38, 0.16], 0.19, 0.765, 0.27, 0, 0.4, 0, 0.9);
    k.add(turned([[0.001, 0], [0.036, 0], [0.042, 0.08], [0.038, 0.08], [0.033, 0.008], [0.001, 0.05]], 16), 'plain', [0.72, 0.36, 0.2], 0.02, 0.741, 0.33, 0, 0, 0, 0.35);
    k.box(0.3, 0.006, 0.4, 'plain', [0.72, 0.7, 0.66], -0.27, 0.744, 0.1, 0.9, 0, 0.35);
    for (const [a, out] of [[0.5, 0.62], [2.5, 0.6], [4.4, 0.72]]) {
      k.at(Math.sin(a) * out, 0, Math.cos(a) * out, a + Math.PI, () => {
        k.add(slab(0.42, 0.035, 0.4, 0.016, 2), 'wood', OAK, 0, 0.45, 0, 0, 0, 0, 0.45);
        for (const x of [-0.17, 0.17]) {
          k.add(rod(0.013, 0.45, 8, 0.018), 'wood', OAK, x, 0.225, 0.16, -0.07, 0, 0, 0.5);
          k.add(rod(0.013, 0.9, 8, 0.016), 'wood', OAK, x, 0.45, -0.19, -0.06, 0, 0, 0.5);
        }
        for (const y of [0.66, 0.84]) k.add(slab(0.38, 0.07, 0.018, 0.008, 1), 'wood', OAK, 0, y, -0.205 - y * 0.02, -0.08, 0, 0, 0.45);
      });
    }
  });
  // A paper globe above it.
  k.add(rod(0.004, TALL - 2.86, 5), 'plain', BLACK, -2.65, (TALL + 2.86) / 2, -7.95);
  k.add(new THREE.SphereGeometry(0.3, 22, 16), 'glow', [0.95, 0.78, 0.54], -2.65, 2.58, -7.95);
}

function desk(k: Kit): void {
  const back = -DEEP + 0.36;
  k.box(2.1, 0.035, 0.72, 'wood', PALE, 0.5, 0.742, back, 0.4, 0.008);
  for (const x of [-0.42, 1.42]) for (const z of [-0.28, 0.28]) k.box(0.035, 0.725, 0.035, 'metal', BLACK, x, 0.36, back + z, 0.5, 0.002);
  k.box(1.8, 0.03, 0.025, 'metal', BLACK, 0.5, 0.2, back - 0.28, 0.5, 0.002);
  k.box(0.42, 0.13, 0.55, 'wood', PALE, 1.15, 0.655, back, 0.4, 0.006);
  k.box(0.12, 0.012, 0.02, 'metal', BLACK, 1.15, 0.67, back + 0.285, 0.4, 0.003);
  // Screen, keyboard, notebook, mug, pens.
  k.box(0.74, 0.44, 0.025, 'plain', BLACK, 0.15, 1.12, back - 0.16, 0.35, 0.008);
  k.box(0.715, 0.415, 0.004, 'picture', [0.02, 1.1, 1], 0.15, 1.12, back - 0.146, 0.2, 0);
  k.box(0.05, 0.2, 0.03, 'metal', STEEL, 0.15, 0.84, back - 0.18, 0.4, 0.005);
  k.box(0.24, 0.012, 0.18, 'metal', STEEL, 0.15, 0.765, back - 0.16, 0.4, 0.004);
  k.box(0.43, 0.018, 0.13, 'plain', [0.72, 0.72, 0.7], 0.15, 0.768, back + 0.13, 0.6, 0.004);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 13; c++) k.box(0.026, 0.01, 0.023, 'plain', [0.86, 0.85, 0.82], -0.03 + c * 0.03, 0.78, back + 0.09 + r * 0.027, 0.7, 0.002);
  k.box(0.058, 0.026, 0.1, 'plain', [0.8, 0.8, 0.78], 0.45, 0.772, back + 0.14, 0.4, 0.012);
  k.box(0.21, 0.018, 0.29, 'plain', [0.1, 0.12, 0.15], -0.32, 0.769, back + 0.12, 0.7, 0.003, 0.2);
  k.add(turned([[0.001, 0], [0.04, 0], [0.043, 0.09], [0.039, 0.09], [0.036, 0.008], [0.001, 0.008]], 16), 'plain', [0.72, 0.36, 0.2], 1.32, 0.76, back + 0.1, 0, 0, 0, 0.35);
  k.add(turned([[0.001, 0], [0.038, 0], [0.038, 0.1], [0.034, 0.1], [0.034, 0.006]], 12), 'metal', BLACK, 1.42, 0.76, back - 0.2);
  for (let i = 0; i < 5; i++) k.add(rod(0.004, 0.17, 5), 'plain', [[0.8, 0.55, 0.1], [0.1, 0.2, 0.5], [0.5, 0.1, 0.1], [0.1, 0.1, 0.1], [0.15, 0.4, 0.2]][i] as unknown as Rgb, 1.42 + Math.sin(i * 1.3) * 0.015, 0.87, back - 0.2 + Math.cos(i * 1.3) * 0.015, Math.cos(i * 1.3) * 0.14, 0, -Math.sin(i * 1.3) * 0.14);
  lampOn(k, 5, (y) => {
    k.add(rod(0.075, 0.02, 18), 'metal', BLACK, 0.12, 0.77, -0.06, 0, 0, 0, 0.4);
    k.add(rod(0.008, 0.36, 8), 'metal', BRASS, 0.17, 0.95, -0.06, 0, 0, -0.28, 0.35);
    k.add(rod(0.008, 0.32, 8), 'metal', BRASS, 0.12, y - 0.07, -0.04, 0, 0, 1.0, 0.35);
    k.add(turned([[0.075, 0], [0.07, 0.03], [0.025, 0.09], [0.018, 0.11], [0.001, 0.11]], 18), 'metal', [0.12, 0.26, 0.22], 0, y - 0.02, 0, 0, 0, 0, 0.35);
    k.add(new THREE.SphereGeometry(0.026, 10, 8), 'glow', [6, 4.2, 2.4], 0, y, 0);
  });
  // Swivel chair.
  k.at(0.5, 0, -9.47, Math.PI + 0.3, () => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      k.box(0.035, 0.03, 0.27, 'metal', STEEL, Math.sin(a) * 0.13, 0.08, Math.cos(a) * 0.13, 0.4, 0.006, a);
      k.add(new THREE.SphereGeometry(0.028, 8, 6), 'plain', BLACK, Math.sin(a) * 0.26, 0.03, Math.cos(a) * 0.26);
    }
    k.add(rod(0.026, 0.34, 10), 'metal', BLACK, 0, 0.25, 0);
    k.add(slab(0.47, 0.075, 0.46, 0.034, 3), 'fabric', [0.2, 0.26, 0.24], 0, 0.46, 0, 0, 0, 0, 0.95);
    k.add(slab(0.42, 0.46, 0.06, 0.028, 3), 'fabric', [0.2, 0.26, 0.24], 0, 0.8, -0.22, -0.14, 0, 0, 0.95);
    k.box(0.05, 0.3, 0.025, 'metal', BLACK, 0, 0.56, -0.24, 0.5, 0.004);
  });
  // Shelf over the desk and a cork board with photos of the city.
  k.box(1.7, 0.03, 0.22, 'wood', PALE, 0.5, 2.32, -DEEP + 0.11, 0.5, 0.005);
  books(k, -0.25, 2.336, -DEEP + 0.12, 0.7, 0.26, 0.18, 77);
  plant(k, 1.12, 2.336, -DEEP + 0.12, 0.26, 12, 31, WHITE);
  k.box(1.5, 0.62, 0.02, 'wood', OAK, 0.55, 1.87, -DEEP + 0.012, 0.6, 0.004);
  k.box(1.44, 0.56, 0.024, 'plain', [0.55, 0.36, 0.2], 0.55, 1.87, -DEEP + 0.012, 1, 0);
  const rng = new Rng(3);
  for (let i = 0; i < 11; i++) {
    const w = rng.range(0.1, 0.19);
    k.add(slab(w, w * rng.range(0.7, 1.2), 0.002, 0), 'picture', [rng.next(), 0.75, 1], -0.03 + (i % 6) * 0.23 + rng.range(-0.03, 0.03), 1.99 - Math.floor(i / 6) * 0.25 + rng.range(-0.03, 0.03), -DEEP + 0.026, 0, 0, rng.range(-0.12, 0.12), 0.6, 'own');
  }
}

function living(k: Kit): void {
  k.add(slab(3.5, 0.018, 3.9, 0.006), 'rug', [0.5, 0.17, 0.11], 5.35, 0.009, -3.45, 0, 0, 0, 1);
  // Sofa along the east wall, facing in.
  const SOFA: Rgb = [0.21, 0.27, 0.26];
  k.at(7.22, 0, -3.5, -Math.PI / 2, () => {
    for (const x of [-1.08, 1.08]) for (const z of [-0.38, 0.38]) k.add(rod(0.018, 0.14, 8, 0.026), 'wood', WALNUT, x, 0.07, z);
    k.add(slab(2.36, 0.2, 0.96, 0.05, 3), 'fabric', SOFA, 0, 0.23, 0, 0, 0, 0, 0.95);
    k.add(slab(2.36, 0.62, 0.2, 0.08, 3), 'fabric', SOFA, 0, 0.56, -0.4, -0.07, 0, 0, 0.95);
    for (const x of [-1.1, 1.1]) k.add(slab(0.19, 0.46, 0.96, 0.075, 3), 'fabric', SOFA, x, 0.4, 0, 0, 0, 0, 0.95);
    for (const x of [-0.5, 0.5]) {
      k.add(slab(0.97, 0.17, 0.74, 0.065, 3), 'fabric', SOFA, x, 0.4, 0.1, 0, 0, 0, 0.95);
      k.add(pillow(0.93, 0.26, 0.46, 0.3, x * 4), 'fabric', SOFA, x, 0.68, -0.24, 1.38, 0, 0, 0.95);
    }
    k.add(pillow(0.46, 0.17, 0.46, 0.45, 2), 'fabric', [0.68, 0.38, 0.12], -0.78, 0.69, -0.06, 1.15, 0.25, 0.1, 0.95);
    k.add(pillow(0.42, 0.16, 0.42, 0.45, 5), 'fabric', [0.72, 0.68, 0.6], 0.8, 0.68, -0.05, 1.12, -0.3, -0.1, 0.95);
    const blanket = new THREE.BoxGeometry(0.62, 0.03, 1.2, 12, 1, 34);
    const p = blanket.attributes.position;
    for (let i = 0; i < p.count; i++) {
      // Over the back, down the seat and off the front.
      const s = p.getZ(i) + 0.6;
      const [y, z] = s < 0.3 ? [0.86, -0.5 + s] : s < 0.62 ? [0.86 - (s - 0.3) * 1.05, -0.2 + (s - 0.3) * 0.25] : s < 1.02 ? [0.52 - (s - 0.62) * 0.04, -0.12 + (s - 0.62)] : [0.5 - (s - 1.02), 0.29 + (s - 1.02) * 0.2];
      p.setXYZ(i, p.getX(i) + Math.sin(s * 6) * 0.02, y + p.getY(i) + Math.sin(p.getX(i) * 16 + s * 5) * 0.012, z);
    }
    k.add(smooth(blanket), 'fabric', [0.74, 0.7, 0.62], 0.42, 0.02, 0.02, 0, 0, 0, 1);
  });
  // Side table and lamp.
  k.at(7.32, 0, -5.24, 0, () => {
    k.add(rod(0.26, 0.025, 24), 'wood', WALNUT, 0, 0.54, 0, 0, 0, 0, 0.4);
    for (let i = 0; i < 3; i++) k.add(rod(0.014, 0.56, 7), 'wood', WALNUT, Math.sin(i * 2.09) * 0.15, 0.27, Math.cos(i * 2.09) * 0.15, Math.cos(i * 2.09) * -0.18, 0, Math.sin(i * 2.09) * 0.18);
  });
  lampOn(k, 2, (y) => {
    k.add(rod(0.15, 0.025, 22), 'metal', BLACK, 0.32, 0.012, 0.42, 0, 0, 0, 0.45);
    k.add(rod(0.011, y + 0.24, 8), 'metal', BRASS, 0.32, (y + 0.24) / 2, 0.42, 0, 0, 0, 0.3);
    k.add(rod(0.009, 0.53, 8), 'metal', BRASS, 0.16, y + 0.22, 0.21, Math.PI / 2, 0.65, 0, 0.3);
    shade(k, y + 0.02, 0.26, 0.2, 0.3, 1.9);
  });
  // Coffee table with books, a tray and a cup.
  k.at(5.05, 0, -3.5, 0, () => {
    k.add(slab(0.8, 0.045, 1.4, 0.018, 2), 'wood', WALNUT, 0, 0.378, 0, 0, 0, 0, 0.35);
    k.add(slab(0.7, 0.02, 1.25, 0.006), 'wood', WALNUT, 0, 0.15, 0, 0, 0, 0, 0.4);
    for (const x of [-0.33, 0.33]) for (const z of [-0.6, 0.6]) k.box(0.05, 0.36, 0.05, 'wood', WALNUT, x, 0.18, z, 0.4, 0.008);
    k.box(0.27, 0.03, 0.34, 'plain', [0.75, 0.72, 0.66], -0.12, 0.416, -0.32, 0.5, 0.003, 0.15);
    k.box(0.24, 0.03, 0.31, 'plain', [0.13, 0.2, 0.24], -0.11, 0.446, -0.32, 0.5, 0.003, -0.08);
    plant(k, 0.12, 0.4, 0.38, 0.26, 12, 12, [0.75, 0.73, 0.68]);
    k.add(turned([[0.001, 0], [0.036, 0], [0.042, 0.075], [0.038, 0.075], [0.033, 0.008], [0.001, 0.008]], 16), 'plain', [0.22, 0.36, 0.38], -0.2, 0.4, 0.18, 0, 0, 0, 0.35);
    k.box(0.045, 0.018, 0.16, 'plain', BLACK, 0.18, 0.41, -0.02, 0.5, 0.006, 0.5);
    for (let i = 0; i < 4; i++) k.box(0.22, 0.008, 0.29, 'plain', [[0.6, 0.2, 0.12], [0.7, 0.66, 0.55], [0.15, 0.25, 0.3], [0.62, 0.5, 0.2]][i] as unknown as Rgb, 0.05, 0.165 + i * 0.009, 0.2, 0.4, 0, i * 0.13);
  });
  // Records under the window.
  k.at(3.9, 0, -0.4, 0, () => {
    k.box(1.6, 0.52, 0.42, 'wood', WALNUT, 0, 0.42, 0, 0.45, 0.01);
    for (const x of [-0.7, 0.7]) for (const z of [-0.15, 0.15]) k.add(rod(0.014, 0.17, 8, 0.022), 'metal', BRASS, x, 0.085, z);
    for (const x of [-0.4, 0.4]) k.box(0.77, 0.47, 0.01, 'plain', [0.05, 0.03, 0.02], x, 0.42, -0.206, 0.9, 0);
    const rng = new Rng(21);
    for (let i = 0; i < 66; i++) {
      const x = -0.76 + i * 0.0225 + (i > 32 ? 0.035 : 0);
      k.box(0.016, 0.315, 0.02, 'plain', [rng.range(0.1, 0.75), rng.range(0.08, 0.6), rng.range(0.07, 0.5)], x, 0.355, -0.206, 0.6, 0);
    }
    // Turntable, spinning a black record, and two speakers.
    k.box(0.46, 0.07, 0.36, 'wood', OAK, -0.25, 0.73, 0, 0.35, 0.01);
    k.add(rod(0.15, 0.016, 32), 'metal', STEEL, -0.29, 0.775, 0, 0, 0, 0, 0.3);
    k.add(rod(0.148, 0.004, 32), 'plain', [0.02, 0.02, 0.022], -0.29, 0.786, 0, 0, 0, 0, 0.22);
    k.add(rod(0.05, 0.005, 20), 'plain', [0.72, 0.3, 0.12], -0.29, 0.787, 0, 0, 0, 0, 0.6);
    k.add(rod(0.006, 0.23, 6), 'metal', STEEL, -0.12, 0.81, -0.03, Math.PI / 2, 0.45, 0, 0.3);
    k.add(rod(0.02, 0.05, 10), 'metal', STEEL, -0.07, 0.79, 0.09, 0, 0, 0, 0.3);
    for (const x of [-0.66, 0.66]) {
      k.box(0.2, 0.34, 0.22, 'wood', WALNUT, x, 0.85, 0.02, 0.45, 0.008);
      k.box(0.17, 0.31, 0.01, 'fabric', [0.06, 0.06, 0.065], x, 0.85, -0.094, 0.95, 0.002);
    }
    plant(k, 0.22, 0.68, 0.02, 0.42, 14, 55, [0.2, 0.28, 0.3]);
  });
}

function kitchen(k: Kit): void {
  const back = -DEEP;
  const FRONT: Rgb = [0.13, 0.2, 0.17];
  const TOP: Rgb = [0.7, 0.68, 0.64];
  // Fridge.
  k.box(0.78, 2.06, 0.74, 'metal', [0.52, 0.53, 0.54], 2.7, 1.05, back + 0.39, 0.32, 0.02);
  k.box(0.79, 0.012, 0.75, 'plain', BLACK, 2.7, 0.78, back + 0.39, 0.6, 0);
  for (const [y, h] of [[1.25, 0.5], [0.55, 0.3]]) k.box(0.02, h, 0.03, 'metal', STEEL, 2.38, y, back + 0.79, 0.25, 0.006);
  for (const [x, y, c] of [[2.85, 1.55, 0.2], [2.6, 1.42, 0.55], [2.83, 1.32, 0.85]]) k.add(slab(0.1, 0.13, 0.003, 0), 'picture', [c, 0.7, 1], x, y, back + 0.763, 0, 0, c - 0.5, 0.5, 'own');
  // Base cabinets: back run, then the run along the east wall.
  const run = (x: number, z: number, turn: number, wide: number, doors: number, oven = -1) =>
    k.at(x, 0, z, turn, () => {
      k.box(wide, 0.78, 0.6, 'plain', [0.09, 0.14, 0.12], 0, 0.49, 0, 0.6, 0.002);
      k.box(wide, 0.1, 0.52, 'plain', BLACK, 0, 0.05, -0.02, 0.8, 0);
      const w = wide / doors;
      for (let i = 0; i < doors; i++) {
        const at = -wide / 2 + w * (i + 0.5);
        if (i === oven) {
          k.box(w - 0.012, 0.74, 0.022, 'metal', [0.3, 0.3, 0.31], at, 0.5, 0.305, 0.3, 0.004);
          k.box(w - 0.12, 0.36, 0.026, 'plain', [0.015, 0.015, 0.018], at, 0.46, 0.306, 0.08, 0.004);
          k.box(w - 0.1, 0.02, 0.03, 'metal', STEEL, at, 0.69, 0.335, 0.25, 0.006);
          for (let q = -1; q <= 1; q++) k.add(rod(0.018, 0.02, 12), 'metal', STEEL, at + q * 0.13, 0.8, 0.32, Math.PI / 2, 0, 0, 0.3);
          continue;
        }
        const drawers = i % 3 === 1;
        for (const [y, h] of drawers ? [[0.77, 0.18], [0.56, 0.2], [0.3, 0.32]] : [[0.5, 0.74]]) {
          k.box(w - 0.012, h, 0.022, 'plain', FRONT, at, y, 0.305, 0.45, 0.005);
          k.box(drawers ? 0.16 : 0.016, drawers ? 0.012 : 0.16, 0.018, 'metal', BRASS, at + (drawers ? 0 : (i % 2 ? -1 : 1) * (w / 2 - 0.05)), drawers ? y + h / 2 - 0.045 : 0.76, 0.328, 0.3, 0.004);
        }
      }
    });
  run(5.55, back + 0.31, 0, 4.9, 8, 5);
  run(7.69, -8.38, -Math.PI / 2, 3.26, 5);
  k.box(4.92, 0.04, 0.66, 'stone', TOP, 5.55, 0.91, back + 0.33, 0.25, 0.008);
  k.box(0.68, 0.04, 3.29, 'stone', TOP, 7.66, 0.91, -8.38, 0.25, 0.008);
  // White tiles behind, an open shelf with crockery, and a hood.
  k.panel([3.1, 0.93, back + 0.012], [4.9, 0, 0], [0, 0.75, 0], 'tile', [0.76, 0.75, 0.71], 0.2, 0.16);
  k.panel([7.988, 0.93, back], [0, 0, 3.95], [0, 0.75, 0], 'tile', [0.76, 0.75, 0.71], 0.2, 0.16);
  for (const y of [1.72, 2.12]) {
    k.box(2.0, 0.035, 0.27, 'wood', PALE, 4.2, y, back + 0.14, 0.5, 0.005);
    const rng = new Rng(y * 100);
    for (let x = 3.32; x < 5.1; x += 0.17) {
      const kind = rng.int(0, 3);
      const c = rng.pick([WHITE, [0.24, 0.36, 0.38], [0.7, 0.42, 0.22], [0.62, 0.6, 0.55]] as Rgb[]);
      if (kind === 0) for (let i = 0; i < 6; i++) k.add(rod(0.072, 0.011, 18, 0.08), 'plain', c, x, y + 0.024 + i * 0.014, back + 0.14, 0, 0, 0, 0.3);
      else if (kind === 1) for (let i = 0; i < 3; i++) k.add(turned([[0.001, 0], [0.032, 0], [0.066, 0.045], [0.062, 0.045], [0.028, 0.006]], 16), 'plain', c, x, y + 0.02 + i * 0.022, back + 0.14, 0, 0, 0, 0.3);
      else if (kind === 2) k.add(turned([[0.001, 0], [0.036, 0], [0.041, 0.08], [0.037, 0.08], [0.033, 0.006]], 14), 'plain', c, x, y + 0.018, back + 0.14, 0, 0, 0, 0.35);
      else k.add(turned([[0.001, 0], [0.042, 0], [0.042, 0.11], [0.036, 0.125], [0.036, 0.15], [0.001, 0.15]], 14), 'plain', rng.pick([[0.55, 0.38, 0.18], [0.45, 0.16, 0.08], [0.62, 0.6, 0.5]] as Rgb[]), x, y + 0.018, back + 0.14, 0, 0, 0, 0.2);
    }
  }
  const cook = 5.55 - 2.45 + 0.6125 * 5.5;
  k.box(0.6, 0.012, 0.5, 'plain', [0.02, 0.02, 0.022], cook, 0.934, back + 0.33, 0.12, 0.003);
  for (const [x, z] of [[-0.15, -0.1], [0.15, -0.1], [-0.15, 0.12], [0.15, 0.12]]) k.add(new THREE.TorusGeometry(0.07, 0.004, 5, 24), 'metal', [0.25, 0.25, 0.26], cook + x, 0.941, back + 0.33 + z, Math.PI / 2, 0, 0, 0.5);
  k.add(turned([[0.001, 0], [0.1, 0], [0.105, 0.11], [0.099, 0.11], [0.094, 0.008]], 22), 'metal', [0.62, 0.33, 0.2], cook - 0.15, 0.942, back + 0.43, 0, 0, 0, 0.25);
  k.box(0.62, 0.09, 0.44, 'metal', STEEL, cook, 1.78, back + 0.23, 0.3, 0.01);
  k.box(0.26, TALL - 0.6 - 1.8, 0.24, 'metal', STEEL, cook, (TALL - 0.6 + 1.8) / 2, back + 0.14, 0.3, 0.006);
  // Sink with a tall tap, under a small plant.
  const sink = 7.62;
  k.box(0.42, 0.012, 0.62, 'metal', STEEL, sink, 0.931, -8.3, 0.25, 0.004);
  k.box(0.35, 0.01, 0.54, 'plain', [0.1, 0.1, 0.105], sink, 0.935, -8.3, 0.3, 0);
  k.add(rod(0.013, 0.34, 10), 'metal', BRASS, 7.88, 1.1, -8.3, 0, 0, 0, 0.25);
  k.add(new THREE.TorusGeometry(0.075, 0.012, 8, 16, Math.PI), 'metal', BRASS, 7.805, 1.27, -8.3, 0, 0, 0, 0.25);
  k.add(rod(0.012, 0.07, 8), 'metal', BRASS, 7.73, 1.235, -8.3, 0, 0, 0, 0.25);
  plant(k, 7.72, 0.93, -7.2, 0.3, 14, 91, WHITE);
  // Kettle, toaster, knife block, chopping board, coffee machine.
  k.add(turned([[0.001, 0], [0.085, 0], [0.09, 0.04], [0.07, 0.15], [0.045, 0.18], [0.012, 0.185], [0.012, 0.21], [0.001, 0.21]], 18), 'metal', [0.12, 0.24, 0.26], 7.6, 0.93, -9.2, 0, 0, 0, 0.25);
  k.add(new THREE.TorusGeometry(0.075, 0.009, 6, 14, Math.PI), 'plain', BLACK, 7.6, 1.08, -9.2, 0, 0.6, 0);
  k.box(0.18, 0.19, 0.3, 'metal', [0.6, 0.6, 0.6], 7.66, 1.03, -9.65, 0.25, 0.04);
  k.box(0.1, 0.21, 0.16, 'wood', WALNUT, 3.42, 1.04, back + 0.2, 0.5, 0.01, 0.3);
  k.add(slab(0.26, 0.36, 0.022, 0.008), 'wood', OAK, 3.72, 1.11, back + 0.07, -0.16, 0, 0, 0.5);
  k.box(0.26, 0.34, 0.32, 'metal', [0.07, 0.07, 0.075], 4.6, 1.1, back + 0.3, 0.3, 0.02);
  k.box(0.2, 0.03, 0.14, 'metal', STEEL, 4.6, 0.96, back + 0.46, 0.25, 0.005);
  k.add(rod(0.03, 0.05, 12), 'metal', STEEL, 4.6, 1.12, back + 0.48, 0, 0, 0, 0.2);
  // Island with stools, fruit and two pendants.
  k.box(2.1, 0.84, 0.66, 'plain', [0.11, 0.17, 0.145], 4.45, 0.46, -7.63, 0.5, 0.006);
  for (let i = 0; i < 4; i++) k.box(0.5, 0.72, 0.016, 'plain', FRONT, 3.665 + i * 0.523, 0.47, -7.298, 0.5, 0.005);
  k.add(slab(2.3, 0.05, 0.9, 0.014, 2), 'wood', OAK, 4.45, 0.915, -7.55, 0, 0, 0, 0.35);
  for (const x of [3.825, 4.475, 5.125]) {
    k.at(x, 0, -6.675, 0, () => {
      k.add(rod(0.17, 0.05, 22), 'wood', OAK, 0, 0.675, 0, 0, 0, 0, 0.45);
      for (let i = 0; i < 4; i++) k.add(rod(0.011, 0.67, 7), 'metal', BLACK, Math.sin(i * 1.571 + 0.785) * 0.155, 0.33, Math.cos(i * 1.571 + 0.785) * 0.155, Math.cos(i * 1.571 + 0.785) * -0.12, 0, Math.sin(i * 1.571 + 0.785) * 0.12);
      k.add(new THREE.TorusGeometry(0.172, 0.008, 5, 22), 'metal', BLACK, 0, 0.23, 0, Math.PI / 2, 0, 0);
    });
  }
  k.add(turned([[0.001, 0], [0.06, 0], [0.16, 0.075], [0.155, 0.08], [0.055, 0.012]], 24), 'plain', [0.72, 0.7, 0.64], 4.9, 0.94, -7.55, 0, 0, 0, 0.35);
  const rng = new Rng(8);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const r = i < 6 ? 0.08 : 0.03;
    k.add(new THREE.SphereGeometry(0.04, 12, 9), 'plain', rng.pick([[0.72, 0.32, 0.05], [0.5, 0.06, 0.04], [0.36, 0.5, 0.08]] as Rgb[]), 4.9 + Math.sin(a) * r, 0.94 + (i < 6 ? 0.06 : 0.115), -7.55 + Math.cos(a) * r, 0, 0, 0, 0.35);
  }
  k.box(0.32, 0.02, 0.22, 'wood', PALE, 3.95, 0.95, -7.62, 0.5, 0.006, 0.3);
  k.add(slab(0.22, 0.09, 0.1, 0.045, 3), 'plain', [0.6, 0.34, 0.14], 3.94, 1.0, -7.62, 0, 0.35, 0, 0.9);
  for (const i of [3, 4]) {
    lampOn(k, i, (y) => {
      k.add(rod(0.005, TALL - y - 0.12, 6), 'plain', BLACK, 0, (TALL + y + 0.12) / 2, 0);
      k.add(turned([[0.17, 0], [0.165, 0.04], [0.1, 0.12], [0.035, 0.15], [0.03, 0.2], [0.001, 0.2]], 24), 'metal', [0.1, 0.1, 0.105], 0, y - 0.02, 0, 0, 0, 0, 0.4);
      const inner = new THREE.CylinderGeometry(0.05, 0.163, 0.13, 24, 1, true);
      inner.scale(-1, 1, 1);
      k.add(inner, 'glow', [1.7, 1.1, 0.58], 0, y + 0.05, 0);
      k.add(new THREE.SphereGeometry(0.04, 12, 9), 'glow', [7, 4.9, 2.8], 0, y + 0.02, 0);
    });
  }
}

/** Pictures, a clock and a few things that belong to no corner. */
function walls(k: Kit): void {
  const frame = (x: number, y: number, z: number, turn: number, w: number, h: number, art: number, c: Rgb = BLACK) =>
    k.at(x, y, z, turn, () => {
      k.box(w, h, 0.03, 'wood', c, 0, 0, 0.015, 0.5, 0.004);
      k.box(w - 0.05, h - 0.05, 0.032, 'plain', [0.84, 0.82, 0.77], 0, 0, 0.0155, 0.7, 0);
      k.add(slab(w * 0.74, h * 0.78, 0.034, 0), 'picture', [art, 0.8, 1], 0, 0, 0.0158, 0, 0, 0, 0.5, 'own');
    });
  const east = -Math.PI / 2;
  frame(7.99, 1.95, -2.55, east, 0.86, 1.1, 0.13);
  frame(7.99, 2.05, -3.5, east, 0.62, 0.8, 0.47, OAK);
  frame(7.99, 1.9, -4.35, east, 0.78, 1.0, 0.71);
  frame(-7.99, 2.0, -6.6, Math.PI / 2, 1.3, 0.85, 0.34, OAK);
  frame(-3.95, 2.45, -DEEP + 0.005, 0, 0.5, 0.65, 0.88);
  k.add(rod(0.19, 0.035, 32), 'plain', BLACK, -1.55, 2.4, -DEEP + 0.02, Math.PI / 2, 0, 0, 0.4);
  k.add(rod(0.172, 0.037, 32), 'plain', WHITE, -1.55, 2.4, -DEEP + 0.022, Math.PI / 2, 0, 0, 0.5);
  for (let i = 0; i < 12; i++) k.add(slab(0.01, 0.028, 0.004, 0), 'plain', BLACK, -1.55 + Math.sin((i / 6) * Math.PI) * 0.145, 2.4 + Math.cos((i / 6) * Math.PI) * 0.145, -DEEP + 0.042, 0, 0, (-i / 6) * Math.PI);
  k.add(slab(0.012, 0.1, 0.004, 0), 'plain', BLACK, -1.55 + 0.043, 2.4 + 0.02, -DEEP + 0.045, 0, 0, -1.13);
  k.add(slab(0.009, 0.14, 0.004, 0), 'plain', BLACK, -1.55 - 0.028, 2.4 - 0.06, -DEEP + 0.047, 0, 0, 2.7);
  // A skateboard against the wall by the doors, and a paper globe over the bed end.
  k.at(1.72, 0, -DEEP + 0.14, 0, () => {
    k.add(slab(0.2, 0.8, 0.014, 0.006, 2), 'wood', [0.68, 0.36, 0.14], 0, 0.42, 0, -0.16, 0, 0, 0.5);
    for (const y of [0.18, 0.64]) for (const x of [-0.075, 0.075]) k.add(rod(0.026, 0.034, 12), 'plain', [0.75, 0.68, 0.5], x, y, 0.075 - y * 0.16, 0, 0, Math.PI / 2, 0.5);
  });
}

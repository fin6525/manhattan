import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp, smoothstep } from '../physics/math';
import type { Outfit } from './outfit';

/**
 * The shape of the player: an ordinary person in ordinary clothes. Each part is
 * lofted, which means a stack of rounded outlines is blended into one smooth
 * skin. Folds and creases are pushed in and out of it by small formulas.
 *
 * Every part hangs from its own joint: +Y up, +Z forward, the left side +X.
 */

/** What a surface is made of. The first group take their colour from the outfit. */
export type Slot = 'skin' | 'top' | 'topDark' | 'bottom' | 'bottomDark' | 'shoes' | 'hat' | 'hatDark' | 'hair' | 'extra' | 'extraDark' | 'inner' | 'sole' | 'white' | 'dark' | 'metal' | 'lip';

export type Part = 'hips' | 'spine' | 'chest' | 'head' | 'armL' | 'foreL' | 'armR' | 'foreR' | 'legL' | 'shinL' | 'footL' | 'legR' | 'shinR' | 'footR';

/** One outline: height, half-width, reach forward and back, shift in x and z. */
type Ring = readonly [y: number, side: number, front: number, back: number, x?: number, z?: number];
/** `a` is the angle round the part: 0 = front, PI/2 = its +X side, PI = back. */
type Relief = (a: number, y: number) => number;

const ROUND = 36;

/** Smooth curve through the rings. */
function along(rings: readonly Ring[], t: number): number[] {
  const f = clamp(t, 0, 1) * (rings.length - 1);
  const i = Math.min(rings.length - 2, Math.floor(f));
  const u = f - i;
  const at = (k: number, c: number) => rings[clamp(k, 0, rings.length - 1)][c] ?? 0;
  return [0, 1, 2, 3, 4, 5].map((c) => {
    const [p, q, r, s] = [at(i - 1, c), at(i, c), at(i + 1, c), at(i + 2, c)];
    if (c === 0) return lerp(q, r, u);
    return 0.5 * (2 * q + (r - p) * u + (2 * p - 5 * q + 4 * r - s) * u * u + (3 * q - p - 3 * r + s) * u * u * u);
  });
}

interface LoftOptions {
  rows?: number;
  relief?: Relief;
  /** 2 is an ellipse, more is boxier. */
  square?: number;
  /** Only part of the way round, for an open jacket or a fringe. */
  from?: number;
  to?: number;
}

function loft(rings: readonly Ring[], opts: LoftOptions = {}): THREE.BufferGeometry {
  const { rows = 30, relief, square = 2, from = 0, to = Math.PI * 2 } = opts;
  const whole = to - from > Math.PI * 1.999;
  const pos: number[] = [];
  const idx: number[] = [];
  const e = 2 / square;
  const cols = whole ? ROUND : ROUND + 1;
  for (let r = 0; r <= rows; r++) {
    const [y, side, front, back, x, z] = along(rings, r / rows);
    for (let k = 0; k < cols; k++) {
      const a = from + (k / ROUND) * (to - from);
      const s = Math.sin(a);
      const c = Math.cos(a);
      let turn = a % (Math.PI * 2);
      if (turn > Math.PI) turn -= Math.PI * 2;
      const grow = 1 + (relief ? relief(turn, y) : 0);
      const px = Math.sign(s) * Math.pow(Math.abs(s), e) * Math.max(0.0004, side) * grow;
      const pz = Math.sign(c) * Math.pow(Math.abs(c), e) * Math.max(0.0004, c > 0 ? front : back) * grow;
      pos.push(px + x, y, pz + z);
      if (r < rows && (whole || k < ROUND)) {
        const n = (k + 1) % cols;
        const i = r * cols;
        idx.push(i + k, i + n, i + cols + k, i + n, i + cols + n, i + cols + k);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Rings may run up or down; keep the skin facing out either way.
  g.setIndex(rings[0][0] < rings[rings.length - 1][0] ? idx : idx.reverse());
  g.computeVertexNormals();
  return g;
}

/** A stock shape, trimmed so that it merges with a loft. */
function trim(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('uv');
  return g;
}
const ball = (r: number, sx = 1, sy = 1, sz = 1) => trim(new THREE.SphereGeometry(r, 16, 12).scale(sx, sy, sz));
const pill = (r: number, length: number) => trim(new THREE.CapsuleGeometry(r, length, 4, 10));
const box = (w: number, h: number, d: number) => trim(new THREE.BoxGeometry(w, h, d));

/** A soft bump centred on an angle and a height. */
const swell = (a: number, y: number, a0: number, y0: number, wa: number, wy: number) => {
  let d = a - a0;
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.exp(-(d * d) / (wa * wa) - ((y - y0) * (y - y0)) / (wy * wy));
};
const both = (a: number, y: number, a0: number, y0: number, wa: number, wy: number) => swell(a, y, a0, y0, wa, wy) + swell(a, y, -a0, y0, wa, wy);
/** Slanting creases that bunch up around a height, as cloth does at a bend. */
const creases = (a: number, y: number, y0: number, spread: number, seed: number) =>
  Math.exp(-(((y - y0) / spread) ** 2)) * Math.sin(y * 210 + Math.sin(a * 2 + seed) * 2.2 + seed) * (0.6 + 0.4 * Math.sin(a * 3 + seed * 1.7));

/** Makes every ring wider by a margin: a garment over the body. */
const over = (rings: readonly Ring[], by: number): Ring[] => rings.map(([y, s, f, b, x, z]) => {
  // Rings that close off an end stay closed.
  const k = by * smoothstep(s, 0.004, 0.03);
  return [y, s + k, f + k, b + k, x ?? 0, z ?? 0] as const;
});

type Bits = Partial<Record<Slot, THREE.BufferGeometry[]>>;

// ---------------------------------------------------------------------------
// The body underneath
// ---------------------------------------------------------------------------

const PELVIS: Ring[] = [
  [-0.14, 0.01, 0.01, 0.01], [-0.128, 0.065, 0.055, 0.06], [-0.085, 0.132, 0.085, 0.104], [-0.035, 0.156, 0.095, 0.118], [0.02, 0.149, 0.096, 0.106], [0.065, 0.134, 0.093, 0.091], [0.1, 0.122, 0.087, 0.083], [0.125, 0.09, 0.06, 0.06],
];
const BELLY: Ring[] = [
  [-0.05, 0.124, 0.089, 0.084], [0, 0.122, 0.09, 0.084], [0.05, 0.124, 0.092, 0.086], [0.1, 0.132, 0.097, 0.092], [0.16, 0.144, 0.105, 0.1], [0.21, 0.146, 0.106, 0.101], [0.24, 0.12, 0.09, 0.09],
];
const RIBS: Ring[] = [
  [-0.04, 0.13, 0.095, 0.092], [0, 0.146, 0.107, 0.102], [0.05, 0.162, 0.117, 0.111], [0.1, 0.176, 0.119, 0.115], [0.14, 0.186, 0.112, 0.111], [0.172, 0.187, 0.097, 0.1, 0, -0.005], [0.2, 0.166, 0.08, 0.087, 0, -0.01], [0.222, 0.128, 0.068, 0.076, 0, -0.012], [0.243, 0.089, 0.06, 0.066, 0, -0.012], [0.266, 0.062, 0.056, 0.058, 0, -0.01],
];
const upperArm = (s: number): Ring[] => [
  [0.04, 0.004, 0.004, 0.004, -s * 0.03], [0.034, 0.03, 0.028, 0.03, -s * 0.024], [0.014, 0.046, 0.045, 0.047, -s * 0.011], [-0.018, 0.052, 0.051, 0.052, -s * 0.003], [-0.065, 0.049, 0.049, 0.05],
  [-0.12, 0.043, 0.048, 0.047], [-0.18, 0.041, 0.047, 0.043], [-0.24, 0.037, 0.039, 0.038], [-0.285, 0.034, 0.035, 0.036], [-0.312, 0.016, 0.016, 0.018],
];
const FOREARM: Ring[] = [
  [0.034, 0.012, 0.012, 0.014], [0.022, 0.032, 0.032, 0.034], [-0.02, 0.038, 0.037, 0.037], [-0.065, 0.041, 0.038, 0.037], [-0.12, 0.036, 0.034, 0.033], [-0.175, 0.029, 0.026, 0.026], [-0.215, 0.026, 0.022, 0.022], [-0.24, 0.025, 0.02, 0.02], [-0.262, 0.018, 0.012, 0.012],
];
const THIGH: Ring[] = [
  [0.075, 0.03, 0.03, 0.036], [0.05, 0.07, 0.066, 0.08], [0, 0.084, 0.082, 0.093], [-0.07, 0.082, 0.088, 0.087], [-0.15, 0.075, 0.086, 0.077], [-0.23, 0.066, 0.076, 0.068], [-0.31, 0.056, 0.063, 0.058], [-0.37, 0.05, 0.056, 0.052], [-0.42, 0.048, 0.052, 0.048], [-0.452, 0.036, 0.04, 0.036], [-0.468, 0.012, 0.012, 0.012],
];
const CALF: Ring[] = [
  [0.042, 0.014, 0.018, 0.014], [0.026, 0.042, 0.047, 0.04], [-0.02, 0.046, 0.049, 0.049], [-0.075, 0.05, 0.043, 0.062], [-0.13, 0.05, 0.042, 0.064], [-0.19, 0.043, 0.04, 0.053], [-0.26, 0.035, 0.036, 0.04], [-0.33, 0.031, 0.033, 0.033], [-0.385, 0.032, 0.035, 0.034], [-0.42, 0.03, 0.034, 0.034],
];
const SKULL: Ring[] = [
  [0.028, 0.024, 0.03, 0.03, 0, 0.018], [0.04, 0.036, 0.062, 0.042, 0, 0.016], [0.062, 0.051, 0.083, 0.062, 0, 0.012], [0.095, 0.063, 0.092, 0.085, 0, 0.008], [0.135, 0.071, 0.094, 0.099, 0, 0.004],
  [0.175, 0.075, 0.095, 0.104, 0, 0.001], [0.215, 0.071, 0.087, 0.098, 0, -0.002], [0.245, 0.056, 0.067, 0.077, 0, -0.004], [0.262, 0.032, 0.038, 0.044, 0, -0.005], [0.268, 0.002, 0.002, 0.002, 0, -0.005],
];

/** Cuts a stack of rings off below (or above) a height. */
function slice(rings: readonly Ring[], low: number, high: number): Ring[] {
  const at = (y: number): Ring => {
    const up = rings[0][0] < rings[rings.length - 1][0];
    const list = up ? rings : [...rings].reverse();
    let i = list.findIndex((r) => r[0] >= y);
    if (i < 0) i = list.length - 1;
    if (i === 0) i = 1;
    const [p, q] = [list[i - 1], list[i]];
    const t = clamp((y - p[0]) / (q[0] - p[0]), 0, 1);
    return [y, ...[1, 2, 3, 4, 5].map((c) => lerp((p[c] as number) ?? 0, (q[c] as number) ?? 0, t))] as unknown as Ring;
  };
  const inside = rings.filter((r) => r[0] > low + 0.004 && r[0] < high - 0.004);
  const down = rings[0][0] > rings[rings.length - 1][0];
  return down ? [at(high), ...inside, at(low)] : [at(low), ...inside, at(high)];
}

/** The rolled edge of a garment. */
function hem(rings: readonly Ring[], y: number, by: number, height: number, thick = 0.004): THREE.BufferGeometry {
  const [r] = slice(rings, y, y + 0.02).filter((k) => Math.abs(k[0] - y) < 0.001);
  const at = (dy: number, w: number): Ring => [y + dy, r[1] + by + w, r[2] + by + w, r[3] + by + w, r[4], r[5]];
  return loft([at(-height / 2, -0.012), at(-height / 2, 0), at(-height / 4, thick), at(height / 4, thick), at(height / 2, 0), at(height / 2, -0.012)], { rows: 14 });
}

/** Forearm end: a relaxed hand with the fingers half curled. The palm faces the thigh. */
function hand(s: number): THREE.BufferGeometry[] {
  const palm = loft([[-0.228, 0.013, 0.019, 0.019], [-0.25, 0.016, 0.029, 0.029], [-0.285, 0.017, 0.037, 0.034], [-0.312, 0.015, 0.036, 0.033], [-0.326, 0.006, 0.02, 0.02]], { rows: 12, square: 2.5 });
  const finger = (z: number, length: number) => [
    pill(0.0083, length * 0.55).rotateZ(-s * 0.3).translate(-s * 0.007, -0.328 - length * 0.22, z),
    pill(0.0075, length * 0.42).rotateZ(-s * 0.95).translate(-s * (0.018 + length * 0.22), -0.334 - length * 0.56, z),
  ];
  const thumb = pill(0.0095, 0.043).rotateX(-0.7).translate(-s * 0.007, -0.29, 0.045);
  return [palm, thumb, ...finger(0.026, 0.05), ...finger(0.0087, 0.055), ...finger(-0.0087, 0.051), ...finger(-0.025, 0.041)];
}

// ---------------------------------------------------------------------------
// Clothes
// ---------------------------------------------------------------------------

function topParts(o: Outfit): Record<'hips' | 'spine' | 'chest' | 'armL' | 'armR' | 'foreL' | 'foreR', Bits> {
  const tee = o.top === 'tee';
  const jacket = o.top === 'jacket';
  // How far the cloth stands off the body.
  const loose = { tee: 0.008, jumper: 0.014, hoodie: 0.017, jacket: 0.019 }[o.top];
  const fold = tee ? 0.018 : 0.026;
  const bottomEdge = { tee: -0.06, jumper: -0.03, hoodie: -0.035, jacket: -0.05 }[o.top];
  const ribbed: Relief = (a) => 0.008 * Math.sin(a * 60);

  const skirt = slice(PELVIS, bottomEdge, 0.12).map((r) => [r[0], Math.max(r[1], 0.126), Math.max(r[2], 0.09), Math.max(r[3], 0.09), 0, 0] as const);
  // Always worn over the trousers.
  const flare = Math.max(loose + 0.005, o.bottom === 'shorts' ? 0.0225 : 0.0195);
  const hips: Bits = {
    top: [loft(over(skirt, flare), { rows: 16, relief: (a, y) => fold * 0.5 * creases(a, y, 0.05, 0.06, 1) })],
    topDark: [hem(skirt, bottomEdge + 0.008, flare, tee ? 0.012 : 0.034, tee ? 0.002 : 0.001)],
  };
  const spine: Bits = { top: [loft(over(BELLY, loose), { rows: 30, relief: (a, y) => fold * (creases(a, y, 0.02, 0.07, 2) + 0.5 * creases(a, y, 0.16, 0.06, 5)) })] };
  const chestRelief: Relief = (a, y) => 0.045 * both(a, y, 0.55, 0.09, 0.4, 0.05) + 0.03 * both(a, y, 2.4, 0.1, 0.45, 0.07) + fold * 0.6 * creases(a, y, 0.02, 0.05, 3);
  const chest: Bits = { top: [loft(over(RIBS, loose * 0.85), { rows: 36, square: 2.2, relief: chestRelief })], topDark: [] };

  if (o.top === 'tee' || o.top === 'jumper') {
    // A ribbed neckline.
    chest.topDark!.push(trim(new THREE.TorusGeometry(0.0685, tee ? 0.0075 : 0.0115, 8, 36).rotateX(Math.PI / 2 - 0.14).scale(1.08, 1, 0.98).translate(0, 0.251, -0.007)));
  }
  if (o.top === 'hoodie') {
    // The hood lies in folds behind the neck, and meets in front.
    chest.top!.push(
      trim(new THREE.TorusGeometry(0.083, 0.027, 12, 36).rotateX(Math.PI / 2 - 0.42).scale(1.12, 1, 1.05).translate(0, 0.242, -0.014)),
      ball(0.092, 1.06, 0.62, 0.62).rotateX(0.35).translate(0, 0.196, -0.108),
    );
    chest.topDark!.push(ball(0.07, 1.02, 0.42, 0.6).rotateX(0.35).translate(0, 0.243, -0.088));
    for (const s of [-1, 1]) chest.white = [...(chest.white ?? []), pill(0.0032, 0.085).rotateZ(s * 0.06).translate(s * 0.03, 0.15, 0.142), pill(0.0045, 0.012).translate(s * 0.0335, 0.1, 0.1445)];
    // The big front pocket.
    spine.topDark = [loft([[-0.018, 0.126, 0.119, 0.05], [-0.014, 0.128, 0.122, 0.05], [0.06, 0.126, 0.122, 0.05], [0.098, 0.13, 0.121, 0.05], [0.101, 0.13, 0.117, 0.05]], { rows: 12, from: -0.72, to: 0.72 })];
  }
  if (jacket) {
    // Worn open a little: a T-shirt shows between the two fronts.
    chest.inner = [loft(over(slice(RIBS, -0.04, 0.24), loose * 0.85 + 0.0035), { rows: 24, square: 2.2, from: -0.2, to: 0.2, relief: chestRelief })];
    spine.inner = [loft(over(BELLY, loose + 0.0035), { rows: 16, from: -0.2, to: 0.2 })];
    hips.inner = [loft(over(skirt, flare + 0.0045), { rows: 8, from: -0.2, to: 0.2 })];
    chest.inner.push(trim(new THREE.TorusGeometry(0.063, 0.006, 8, 36).rotateX(Math.PI / 2 - 0.22).translate(0, 0.25, -0.002)));
    chest.topDark!.push(loft([[0.222, 0.092, 0.082, 0.086, 0, -0.008], [0.25, 0.078, 0.075, 0.077, 0, -0.008], [0.285, 0.073, 0.072, 0.071, 0, -0.01], [0.292, 0.069, 0.068, 0.067, 0, -0.01], [0.286, 0.064, 0.062, 0.062, 0, -0.01]], { rows: 16, from: 0.5, to: Math.PI * 2 - 0.5 }));
    for (const s of [-1, 1]) {
      const edge = (rings: readonly Ring[], by: number, sq: number) => loft(over(rings, by), { rows: 20, square: sq, from: s * 0.225 - 0.028, to: s * 0.225 + 0.028 });
      chest.metal = [...(chest.metal ?? []), edge(slice(RIBS, -0.04, 0.225), loose * 0.85 + 0.006, 2.2)];
      spine.metal = [...(spine.metal ?? []), edge(BELLY, loose + 0.006, 2)];
      hips.metal = [...(hips.metal ?? []), edge(skirt, flare + 0.007, 2)];
      spine.topDark = [...(spine.topDark ?? []), pill(0.003, 0.07).rotateZ(s * 0.35).translate(s * 0.094, 0.03, 0.094)];
    }
  }

  const sleeve = (s: number): Bits => {
    const arm = upperArm(s);
    if (tee) {
      const cut = over(slice(arm, -0.13, 0.046), 0.009).map((r) => (r[0] < -0.03 ? ([r[0], r[1] + 0.006, r[2] + 0.006, r[3] + 0.006, r[4], r[5]] as const) : r));
      return { top: [loft(cut, { rows: 24, relief: (a, y) => 0.02 * creases(a, y, -0.02, 0.05, s + 4) })], topDark: [hem(arm, -0.124, 0.0155, 0.011, 0.002)], skin: [loft(arm)] };
    }
    return { top: [loft(over(arm, loose * 0.75), { rows: 40, relief: (a, y) => 0.055 * creases(a, y, -0.25, 0.075, s + 4) + 0.03 * creases(a, y, -0.01, 0.05, s + 2) })] };
  };
  const lower = (s: number): Bits => {
    if (tee) return { skin: [loft(FOREARM), ...hand(s)] };
    const cloth = slice(FOREARM, -0.205, 0.034).map((r) => [r[0], Math.max(r[1], 0.03), Math.max(r[2], 0.029), Math.max(r[3], 0.029), 0, 0] as const);
    return {
      skin: [loft(slice(FOREARM, -0.262, -0.17), { rows: 10 }), ...hand(s)],
      top: [loft(over(cloth, loose * 0.65), { rows: 36, relief: (a, y) => 0.075 * creases(a, y, 0.0, 0.05, s + 7) + 0.07 * creases(a, y, -0.165, 0.04, s + 9) })],
      topDark: [loft([[-0.186, 0.032, 0.03, 0.03], [-0.19, 0.034, 0.031, 0.031], [-0.216, 0.032, 0.0285, 0.0285], [-0.222, 0.029, 0.026, 0.026], [-0.219, 0.022, 0.02, 0.02]], { rows: 12, relief: ribbed })],
    };
  };
  return { hips, spine, chest, armL: sleeve(1), armR: sleeve(-1), foreL: lower(1), foreR: lower(-1) };
}

function bottomParts(o: Outfit): Record<'hips' | 'legL' | 'legR' | 'shinL' | 'shinR', Bits> {
  const { bottom } = o;
  const loose = { jeans: 0.007, joggers: 0.014, shorts: 0.016 }[bottom];
  const hips: Bits = {
    bottom: [loft(over(PELVIS, loose * 0.7), { rows: 26, square: 2.15, relief: (a, y) => 0.05 * both(a, y, 2.5, -0.06, 0.5, 0.05) + 0.02 * creases(a, y, -0.08, 0.04, 3) })],
  };
  // Back pockets.
  if (bottom === 'jeans') hips.bottomDark = [-1, 1].map((s) => box(0.062, 0.058, 0.006).rotateY(Math.PI - s * 0.42).rotateX(0.05).translate(s * 0.066, -0.086, -0.106));
  const leg = (s: number): Bits => {
    if (bottom === 'shorts') {
      const cut = slice(THIGH, -0.33, 0.075).map((r) => (r[0] < -0.08 ? ([r[0], Math.max(r[1], 0.071) + 0.008, Math.max(r[2], 0.079) + 0.008, Math.max(r[3], 0.075) + 0.008, 0, 0] as const) : r));
      return {
        skin: [loft(slice(THIGH, -0.468, -0.2), { rows: 24, relief: (a, y) => 0.04 * swell(a, y, 0, -0.405, 0.5, 0.03) })],
        bottom: [loft(over(cut, loose * 0.6), { rows: 34, relief: (a, y) => 0.03 * creases(a, y, 0.01, 0.06, s) + 0.02 * creases(a, y, -0.2, 0.1, s + 3) })],
        bottomDark: [loft([[-0.322, 0.082, 0.09, 0.086], [-0.324, 0.09, 0.098, 0.094], [-0.336, 0.09, 0.098, 0.094], [-0.338, 0.08, 0.088, 0.084], [-0.3, 0.06, 0.066, 0.062]], { rows: 10 })],
      };
    }
    const out: Bits = { bottom: [loft(over(THIGH, loose), { rows: 44, relief: (a, y) => 0.03 * creases(a, y, 0.015, 0.06, s) + 0.035 * creases(a, y, -0.4, 0.06, s + 3) + 0.012 * creases(a, y, -0.2, 0.15, s + 5) })] };
    const line = (x: number, r: number) => {
      const pts = [0.02, -0.08, -0.18, -0.28, -0.38, -0.44].map((y) => {
        const [q] = slice(THIGH, y, y + 0.02).filter((k) => Math.abs(k[0] - y) < 0.001);
        return new THREE.Vector3(s * (q[1] + loose + x), y, 0);
      });
      return trim(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, r, 6));
    };
    if (bottom === 'joggers') out.white = [line(-0.001, 0.0045)];
    else out.bottomDark = [line(-0.001, 0.0022)];
    return out;
  };
  const shin = (s: number): Bits => {
    if (bottom === 'shorts') {
      const socks = slice(CALF, -0.42, -0.27);
      return { skin: [loft(slice(CALF, -0.32, 0.042), { rows: 30 })], white: [loft(over(socks, 0.003), { rows: 14 }), hem(CALF, -0.272, 0.003, 0.016, 0.002)] };
    }
    if (bottom === 'joggers') {
      return {
        bottom: [loft(over(slice(CALF, -0.36, 0.042), loose * 0.9), { rows: 40, relief: (a, y) => 0.05 * creases(a, y, -0.32, 0.05, s + 2) + 0.03 * creases(a, y, 0, 0.05, s) })],
        bottomDark: [loft(over(slice(CALF, -0.395, -0.352), 0.006), { rows: 12, relief: (a) => 0.008 * Math.sin(a * 54) })],
        white: [loft(over(slice(CALF, -0.42, -0.385), 0.002), { rows: 6 })],
      };
    }
    // Straight legs that break over the shoe.
    const straight = CALF.map((r) => (r[0] < -0.08 ? ([r[0], Math.max(r[1], 0.05), Math.max(r[2], 0.052), Math.max(r[3], 0.056), 0, 0.002] as const) : r));
    return {
      bottom: [loft(over(straight, loose), { rows: 44, relief: (a, y) => 0.04 * creases(a, y, 0.0, 0.05, s) + 0.05 * creases(a, y, -0.36, 0.05, s + 6) })],
      bottomDark: [loft([[-0.402, 0.056, 0.058, 0.062, 0, 0.002], [-0.406, 0.0595, 0.0615, 0.0655, 0, 0.002], [-0.422, 0.0595, 0.0615, 0.0655, 0, 0.002], [-0.424, 0.05, 0.052, 0.056, 0, 0.002], [-0.39, 0.036, 0.038, 0.04, 0, 0]], { rows: 10 })],
    };
  };
  return { hips, legL: leg(1), legR: leg(-1), shinL: shin(1), shinR: shin(-1) };
}

/** Lofted along the foot, then laid down so that it points forward. */
function lay(rings: Ring[], opts: LoftOptions): THREE.BufferGeometry {
  const g = loft(rings, opts);
  // Length runs along Y and height along Z: swap them.
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i), p.getZ(i), p.getY(i));
  g.setIndex([...g.index!.array].reverse());
  g.computeVertexNormals();
  return g;
}

function shoe(o: Outfit): Bits {
  // Here the "front" of each outline is the top of the foot.
  const upper = lay(
    [
      [-0.08, 0.01, 0.012, 0.01, 0, -0.03], [-0.073, 0.028, 0.034, 0.024, 0, -0.03], [-0.045, 0.036, 0.052, 0.028, 0, -0.03], [0, 0.038, 0.058, 0.028, 0, -0.031], [0.045, 0.042, 0.044, 0.026, 0, -0.033], [0.1, 0.047, 0.031, 0.024, 0, -0.036],
      [0.15, 0.045, 0.024, 0.02, 0, -0.04], [0.183, 0.03, 0.016, 0.014, 0, -0.045], [0.196, 0.008, 0.005, 0.005, 0, -0.049],
    ],
    { rows: 34, square: 2.4 },
  );
  const thick = o.shoes === 'boots' ? 0.017 : 0.0145;
  const sole = lay(
    [
      [-0.088, 0.01, thick * 0.5, thick * 0.6, 0, -0.057], [-0.082, 0.034, thick, thick * 0.9, 0, -0.057], [-0.04, 0.042, thick, thick * 0.9, 0, -0.057], [0.04, 0.045, thick * 0.9, thick * 0.9, 0, -0.057], [0.1, 0.051, thick * 0.85, thick * 0.9, 0, -0.057], [0.155, 0.048, thick * 0.85, thick * 0.8, 0, -0.056], [0.192, 0.03, thick * 0.8, thick * 0.6, 0, -0.054], [0.204, 0.008, thick * 0.5, thick * 0.4, 0, -0.053],
    ],
    { rows: 28, square: 3.4 },
  );
  const laces = [0.022, 0.042, 0.062, 0.082].map((z, i) => pill(0.0033, 0.036 - i * 0.002).rotateZ(Math.PI / 2).rotateX(0.35).translate(0, 0.0185 - i * 0.0072, z));
  if (o.shoes === 'boots') {
    return { shoes: [upper, loft([[0.072, 0.036, 0.038, 0.038, 0, -0.002], [0.075, 0.0435, 0.046, 0.046, 0, -0.002], [0.045, 0.042, 0.046, 0.045, 0, -0.002], [0.01, 0.041, 0.052, 0.045, 0, 0], [-0.03, 0.039, 0.062, 0.044, 0, 0]], { rows: 18 })], sole: [sole], dark: laces };
  }
  const tongue = ball(0.024, 1.1, 1.3, 0.5).rotateX(-0.45).translate(0, 0.032, 0.017);
  const collar = trim(new THREE.TorusGeometry(0.036, 0.009, 8, 28).rotateX(Math.PI / 2 + 0.16).scale(1, 1, 1.16).translate(0, 0.017, -0.008));
  return { shoes: [upper, collar, tongue], white: [sole, ...laces] };
}

// ---------------------------------------------------------------------------
// Head
// ---------------------------------------------------------------------------

function headParts(o: Outfit): Bits {
  const out: Bits = {};
  const add = (slot: Slot, ...g: THREE.BufferGeometry[]) => (out[slot] = [...(out[slot] ?? []), ...g]);

  add('skin', loft([[-0.055, 0.056, 0.054, 0.058], [-0.01, 0.05, 0.05, 0.052], [0.04, 0.047, 0.045, 0.052], [0.09, 0.044, 0.036, 0.052]], { rows: 12 }));
  add(
    'skin',
    loft(SKULL, {
      rows: 60,
      // Brow, eye sockets, cheekbones, chin.
      relief: (a, y) => 0.025 * swell(a, y, 0, 0.162, 0.5, 0.012) - 0.045 * both(a, y, 0.36, 0.139, 0.2, 0.014) + 0.03 * both(a, y, 0.72, 0.112, 0.3, 0.02) + 0.03 * swell(a, y, 0, 0.045, 0.3, 0.014) - 0.02 * both(a, y, 1.2, 0.085, 0.3, 0.02),
    }),
  );
  // Nose: a bridge, a tip and two wings.
  add('skin', pill(0.0058, 0.026).rotateX(-0.3).translate(0, 0.1275, 0.0965), ball(0.0088, 1, 0.82, 1).translate(0, 0.1115, 0.1035), ball(0.006, 1, 0.85, 1).translate(0.0078, 0.1095, 0.098), ball(0.006, 1, 0.85, 1).translate(-0.0078, 0.1095, 0.098));
  for (const s of [-1, 1]) {
    add('skin', ball(0.021, 0.36, 1, 0.7).rotateY(s * 0.35).rotateZ(-s * 0.12).translate(s * 0.0745, 0.126, -0.004));
    // Eyes sit in the sockets, with a lid that shades them.
    add('white', ball(0.0112, 1.2, 0.8, 0.75).translate(s * 0.0305, 0.1385, 0.0855));
    add('dark', ball(0.0058, 1, 1.08, 0.6).translate(s * 0.0298, 0.1383, 0.0922));
    add('skin', trim(new THREE.SphereGeometry(0.0125, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.34).scale(1.24, 0.9, 0.92).rotateX(-0.12).translate(s * 0.0305, 0.1385, 0.0855)));
    add('hair', pill(0.0029, 0.021).rotateZ(Math.PI / 2 - s * 0.14).rotateY(s * 0.32).translate(s * 0.032, 0.1565, 0.094));
  }
  // Mouth: two soft lips.
  add('lip', pill(0.0027, 0.022).rotateZ(Math.PI / 2).scale(1, 0.85, 1).translate(0, 0.0838, 0.0985), pill(0.0034, 0.016).rotateZ(Math.PI / 2).translate(0, 0.0785, 0.0978));

  const covered = o.hat !== 'none';
  /** Hairline: low at the back and round the ears, high over the forehead. */
  const cap = (by: number, lift: number, relief?: Relief) => {
    const rows = 26;
    const pos: number[] = [];
    const idx: number[] = [];
    const cols = 48;
    for (let r = 0; r <= rows; r++) {
      for (let k = 0; k < cols; k++) {
        const a = (k / cols) * Math.PI * 2;
        const turn = a > Math.PI ? a - Math.PI * 2 : a;
        const side = Math.abs(turn);
        const line = side < 0.95 ? lerp(0.196, 0.178, smoothstep(side, 0.2, 0.95)) : side < 1.35 ? lerp(0.178, 0.128, smoothstep(side, 0.95, 1.35)) : side < 1.85 ? lerp(0.128, 0.142, smoothstep(side, 1.35, 1.6)) - 0.05 * smoothstep(side, 1.62, 1.85) : lerp(0.092, 0.062, smoothstep(side, 1.85, 2.5));
        const t = r / rows;
        // Finish flat over the crown.
        const y = lerp(line, 0.268, Math.sin((t * Math.PI) / 2));
        const [, sd, fr, bk, , z] = along(SKULL, ringAt(SKULL, y));
        const puff = by * smoothstep(t, 0, 0.12) + (relief ? relief(turn, y) * smoothstep(t, 0, 0.2) : 0);
        const lay2 = [sd + puff, (Math.cos(a) > 0 ? fr : bk) + puff];
        pos.push(Math.sin(a) * lay2[0], y + (lift + (relief ? relief(turn + 1, y) * 0.6 : 0)) * smoothstep(y, 0.2, 0.268), Math.cos(a) * lay2[1] + z);
        if (r < rows) {
          const n = (k + 1) % cols;
          const i = r * cols;
          idx.push(i + k, i + n, i + cols + k, i + n, i + cols + n, i + cols + k);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  if (o.hair === 'shaved') add('hair', cap(0.0018, 0.001));
  else if (o.hair === 'short') {
    add('hair', cap(covered ? 0.005 : 0.012, covered ? 0.002 : 0.013, covered ? undefined : (a, y) => 0.0022 * Math.sin(a * 11 + y * 130) + 0.0013 * Math.sin(a * 23 - y * 210) + 0.013 * Math.exp(-((a - 0.15) ** 2) / 0.5) * smoothstep(y, 0.19, 0.23)));
  } else if (o.hair === 'curly') {
    add('hair', cap(0.008, 0.006));
    // Curls, spread evenly over the scalp.
    for (let i = 0; i < 190; i++) {
      const up = 1 - (i + 0.5) / 118;
      const a = i * 2.39996;
      if (up < -0.62) break;
      const y = 0.176 + up * 0.09;
      const r = Math.sqrt(Math.max(0, 1 - up * up));
      const front = Math.cos(a);
      if (front > 0.25 && y < 0.2) continue;
      if (y < 0.13 && front > -0.45) continue;
      if (covered && y > 0.17) continue;
      add('hair', ball(0.0165 + 0.0045 * Math.sin(i * 7.3), 1, 0.95, 1).translate(Math.sin(a) * r * 0.082, y + (up > 0 ? 0.012 * up : 0), front * r * (front > 0 ? 0.095 : 0.106) - 0.002));
    }
  } else {
    add('hair', cap(covered ? 0.005 : 0.0085, covered ? 0.002 : 0.005, (a) => 0.0011 * Math.sin(a * 34)));
    // Tied at the back, falling to the shoulders.
    add('hair', loft([[0.185, 0.012, 0.012, 0.012, 0, -0.1], [0.186, 0.02, 0.022, 0.02, 0, -0.113], [0.17, 0.027, 0.022, 0.026, 0, -0.131], [0.12, 0.031, 0.022, 0.026, 0, -0.14], [0.05, 0.029, 0.02, 0.022, 0, -0.141], [-0.03, 0.021, 0.015, 0.015, 0, -0.138], [-0.085, 0.004, 0.004, 0.004, 0, -0.135]], { rows: 30, relief: (a, y) => 0.06 * Math.sin(a * 9 + y * 30) }));
    add('dark', trim(new THREE.TorusGeometry(0.0165, 0.006, 8, 20).rotateX(0.5).translate(0, 0.184, -0.11)));
  }

  if (o.hat === 'cap') {
    const dome = slice(SKULL, 0.172, 0.268).map((r) => [r[0] + 0.004 + (r[0] > 0.2 ? 0.012 * smoothstep(r[0], 0.2, 0.26) : 0), r[1] + 0.0125, r[2] + 0.0125, r[3] + 0.0125, 0, r[5]] as const);
    add('hat', loft(dome, { rows: 26 }));
    add('hatDark', ball(0.007, 1, 0.6, 1).translate(0, 0.2855, -0.005));
    // Six seams over the crown, and a curved peak.
    const peak = new THREE.CylinderGeometry(0.078, 0.078, 0.0055, 40, 1, false, -Math.PI / 2, Math.PI).scale(1, 1, 1.02);
    const p = trim(peak).attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 1.9 * p.getX(i) ** 2 - 0.1 * Math.max(0, p.getZ(i)));
    peak.computeVertexNormals();
    add('hatDark', peak.translate(0, 0.184, 0.084));
    add('hatDark', hem(SKULL, 0.177, 0.0125, 0.011, 0.0015));
  } else if (o.hat === 'beanie') {
    const knit: Relief = (a) => 0.011 * Math.abs(Math.sin(a * 21));
    const dome = slice(SKULL, 0.165, 0.268).map((r) => [r[0] + 0.05 * smoothstep(r[0], 0.18, 0.27), r[1] + 0.013, r[2] + 0.013, r[3] + 0.015, 0, (r[5] ?? 0) - 0.02 * smoothstep(r[0], 0.2, 0.27)] as const);
    add('hat', loft(dome, { rows: 32, relief: knit }));
    const [low, high] = [slice(SKULL, 0.158, 0.2)[0], slice(SKULL, 0.158, 0.2).at(-1)!];
    const band = (r: Ring, y: number, by: number): Ring => [y, r[1] + by, r[2] + by, r[3] + by, 0, r[5]];
    add('hatDark', loft([band(low, 0.158, 0.008), band(low, 0.157, 0.017), band(low, 0.163, 0.02), band(high, 0.199, 0.02), band(high, 0.204, 0.017), band(high, 0.203, 0.008)], { rows: 18, relief: knit }));
  }
  return out;
}

function backpack(): Bits {
  const straps = [-1, 1].map((s) => {
    const path = [[0.088, 0.2, -0.105], [0.096, 0.236, -0.045], [0.1, 0.232, 0.02], [0.1, 0.19, 0.088], [0.105, 0.11, 0.139], [0.118, 0.03, 0.137], [0.145, -0.04, 0.085], [0.15, -0.08, -0.02], [0.125, -0.09, -0.115]];
    const curve = new THREE.CatmullRomCurve3(path.map(([x, y, z]) => new THREE.Vector3(s * x, y, z)));
    return trim(new THREE.TubeGeometry(curve, 48, 0.0125, 8));
  });
  const bag = loft([[-0.165, 0.09, 0.03, 0.06, 0, -0.16], [-0.155, 0.125, 0.04, 0.085, 0, -0.16], [-0.05, 0.135, 0.042, 0.1, 0, -0.158], [0.08, 0.13, 0.04, 0.088, 0, -0.156], [0.17, 0.112, 0.036, 0.066, 0, -0.152], [0.205, 0.075, 0.028, 0.04, 0, -0.148], [0.213, 0.02, 0.01, 0.012, 0, -0.148]], { rows: 32, square: 3.4 });
  const pocket = loft([[-0.14, 0.08, 0.02, 0.026, 0, -0.243], [-0.134, 0.095, 0.02, 0.032, 0, -0.243], [-0.05, 0.096, 0.02, 0.033, 0, -0.244], [0.005, 0.09, 0.02, 0.028, 0, -0.236], [0.012, 0.07, 0.016, 0.018, 0, -0.232]], { rows: 18, square: 3.6 });
  return { extra: [bag, ...straps], extraDark: [pocket, trim(new THREE.TorusGeometry(0.026, 0.006, 8, 20, Math.PI).translate(0, 0.205, -0.15))] };
}

/** Where on a ring stack a height falls, from 0 to 1. */
function ringAt(rings: readonly Ring[], y: number): number {
  const i = clamp(rings.findIndex((r) => r[0] >= y), 1, rings.length - 1);
  return (i - 1 + clamp((y - rings[i - 1][0]) / (rings[i][0] - rings[i - 1][0]), 0, 1)) / (rings.length - 1);
}

// ---------------------------------------------------------------------------

/** Every part of the player in an outfit, one geometry per part and material. */
export function dress(o: Outfit): Record<Part, Partial<Record<Slot, THREE.BufferGeometry>>> {
  const top = topParts(o);
  const bottom = bottomParts(o);
  const foot = shoe(o);
  const pack: Bits = o.extra === 'backpack' ? backpack() : {};
  if (o.extra === 'scarf') {
    // Wrapped twice round the neck; the loose end is in Scarf.ts.
    pack.extra = [
      trim(new THREE.TorusGeometry(0.079, 0.026, 12, 40).rotateX(Math.PI / 2 - 0.2).scale(1.05, 1.1, 1.05).translate(0, 0.262, -0.004)),
      trim(new THREE.TorusGeometry(0.075, 0.021, 12, 40).rotateX(Math.PI / 2 - 0.34).translate(0, 0.291, 0)),
    ];
  }
  const head = headParts(o);
  // Seat the head on the shoulders.
  for (const list of Object.values(head)) for (const g of list) g.scale(1.06, 1.04, 1.06).translate(0, -0.03, 0);
  const layers: Record<Part, Bits[]> = {
    hips: [bottom.hips, top.hips], spine: [top.spine], chest: [top.chest, pack], head: [head],
    armL: [top.armL], foreL: [top.foreL], armR: [top.armR], foreR: [top.foreR],
    legL: [bottom.legL], shinL: [bottom.shinL], footL: [foot], legR: [bottom.legR], shinR: [bottom.shinR], footR: [foot],
  };
  const out = {} as Record<Part, Partial<Record<Slot, THREE.BufferGeometry>>>;
  for (const part of Object.keys(layers) as Part[]) {
    const bySlot = new Map<Slot, THREE.BufferGeometry[]>();
    for (const bits of layers[part]) for (const slot of Object.keys(bits) as Slot[]) bySlot.set(slot, [...(bySlot.get(slot) ?? []), ...bits[slot]!]);
    out[part] = {};
    for (const [slot, list] of bySlot) if (list.length) out[part][slot] = mergeGeometries(list)!;
  }
  return out;
}

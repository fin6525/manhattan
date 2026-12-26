import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SHAPES } from './kinds';
import { BLACK, CHROME, CarModel, FRONT_LIGHT, GLASS, PAINT, Rgb, SEATS, Skin, loft } from './model';

/**
 * The helicopter's body: a skin like that of the cars, from a glass nose to the
 * end of the tail, on two skids. White takes the paint, colours above 1.4 glow.
 */
/** Stripes. On light paint they turn dark. */
export const CREAM: Rgb = [0.72, 0.7, 0.64];
const BELLY: Rgb = [0.055, 0.058, 0.065];
const METAL: Rgb = [0.2, 0.205, 0.21];
const { air, seat } = SHAPES.heli;
const { mast: MAST, rotor: BLADE, tail: TAIL, skids: SKIDS } = air!;

/** Distance along the body, then the height of its top and bottom, half its width, and the lower edge of the windows. */
const LINES: readonly (readonly [z: number, top: number, bottom: number, half: number, belt: number])[] = [
  [-5.5, 1.93, 1.68, 0.075, 1.8],
  [-4.2, 1.95, 1.62, 0.115, 1.8],
  [-2.9, 1.99, 1.47, 0.185, 1.76],
  [-2.3, 2.03, 1.24, 0.31, 1.68],
  [-1.7, 2.1, 0.9, 0.55, 1.48],
  [-1.1, 2.19, 0.69, 0.76, 1.32],
  [-0.4, 2.24, 0.61, 0.82, 1.27],
  [0.4, 2.23, 0.6, 0.82, 1.24],
  [1.0, 2.1, 0.61, 0.79, 1.18],
  [1.45, 1.87, 0.64, 0.7, 1.1],
  [1.8, 1.61, 0.7, 0.56, 1.03],
  [2.05, 1.36, 0.78, 0.39, 0.98],
  [2.19, 1.17, 0.87, 0.21, 0.96],
  [2.25, 1.05, 0.94, 0.07, 0.95],
];

/** Reads the lines at any spot, without corners between the given ones. */
function lines(z: number): number[] {
  let i = 0;
  while (i < LINES.length - 2 && z > LINES[i + 1][0]) i++;
  const [a, b] = [LINES[i], LINES[i + 1]];
  const [p, q] = [LINES[Math.max(0, i - 1)], LINES[Math.min(LINES.length - 1, i + 2)]];
  const h = b[0] - a[0];
  const t = Math.min(1, Math.max(0, (z - a[0]) / h));
  return [1, 2, 3, 4].map((k) => {
    // Slopes that never overshoot (Fritsch and Carlson).
    const s0 = a === p ? (b[k] - a[k]) / h : (a[k] - p[k]) / (a[0] - p[0]);
    const s1 = (b[k] - a[k]) / h;
    const s2 = b === q ? s1 : (q[k] - b[k]) / (q[0] - b[0]);
    const slope = (u: number, v: number) => (u * v <= 0 ? 0 : (2 * u * v) / (u + v));
    const [m0, m1] = [slope(s0, s1) * h, slope(s1, s2) * h];
    const [t2, t3] = [t * t, t * t * t];
    return a[k] * (2 * t3 - 3 * t2 + 1) + m0 * (t3 - 2 * t2 + t) + b[k] * (3 * t2 - 2 * t3) + m1 * (t3 - t2);
  });
}

function section(z: number): number[][] {
  const [top, bottom, half, belt] = lines(z);
  const mid = (top + bottom) / 2;
  const h = (top - bottom) / 2;
  const at = (y: number): number[] => {
    const t = Math.min(1, Math.abs(y - mid) / h);
    return [half * Math.pow(1 - Math.pow(t, 2.5), 1 / 2.5), y, z];
  };
  const stripe = Math.min(0.1, h * 0.16);
  const up = (k: number) => belt + (top - belt) * k;
  const down = (k: number) => bottom + (belt - stripe * 2 - bottom) * k;
  return [at(bottom + 0.0001), at(down(0.06)), at(down(0.3)), at(down(0.62)), at(belt - stripe * 2), at(belt - stripe), at(belt), at(up(0.42)), at(up(0.78)), at(up(0.95)), at(top - 0.0001)];
}

const DOORS = [[-0.86, -0.04], [0.04, 0.98]] as const;
const SCREEN = 1.07;

function hull(body: Skin, glass: Skin): void {
  const zs = new Set<number>([-5.5, -4.9, -4.2, -3.5, SCREEN, 2.13, 2.25, ...DOORS.flat()]);
  for (let z = -2.9; z < 2.2; z += 0.13) if (![...zs].some((q) => Math.abs(q - z) < 0.045)) zs.add(z);
  const grid = [...zs].sort((a, b) => a - b).map(section);
  loft(grid, body, (j, z) => {
    if (z > SCREEN && z < 2.13 && j >= 6) return [glass, GLASS];
    // Windows by the pilot's feet, to see where you land.
    if (z > 1.35 && z < 1.95 && (j === 2 || j === 3)) return [glass, GLASS];
    if ((j === 6 || j === 7) && DOORS.some(([a, b]) => z > a && z < b)) return [glass, GLASS];
    if (j < 2) return [body, BELLY];
    return [body, j === 5 && z < SCREEN ? CREAM : PAINT];
  });
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const round = (w: number, h: number, d: number, r = 0.05) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w * 0.49, h * 0.49, d * 0.49));
const tube = (r: number, l: number, n = 8, r1 = r) => new THREE.CylinderGeometry(r1, r, l, n);

/** A rod between two points. */
function rod(s: Skin, a: Rgb, b: Rgb, r: number, c: Rgb, n = 8): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const l = d.length();
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l)));
  s.add(tube(r, l, n), c, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, e.x, e.y, e.z);
}

/** A fin: four corners in the y-z plane, with some thickness. */
function fin(s: Skin, corners: readonly (readonly [y: number, z: number])[], x: number, thick: number, c: Rgb): void {
  const shape = new THREE.Shape(corners.map(([y, z]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
  // From z-y to the plane it belongs in.
  s.add(g, c, x + thick / 2, 0, 0, 0, -Math.PI / 2, 0);
}

function outside(body: Skin): void {
  // Engine and gearbox under a cowling.
  body.add(round(0.86, 0.46, 2.05, 0.2), PAINT, 0, 2.27, -0.72);
  body.add(round(0.5, 0.3, 0.7, 0.13), PAINT, 0, 2.5, -0.16);
  for (const x of [-0.42, 0.42]) {
    body.add(round(0.06, 0.2, 0.5, 0.03), BLACK, x, 2.32, -0.3);
    for (let i = 0; i < 4; i++) body.add(box(0.07, 0.016, 0.44), METAL, x, 2.26 + i * 0.042, -0.3);
  }
  body.add(tube(0.12, 0.5, 14), METAL, 0, 2.3, -1.82, Math.PI / 2 - 0.12);
  body.add(tube(0.1, 0.02, 14), BLACK, 0, 2.33, -2.07, Math.PI / 2 - 0.12);
  body.add(tube(0.055, 0.46, 10), METAL, 0, MAST - 0.2, 0);
  body.add(tube(0.17, 0.05, 14), METAL, 0, MAST - 0.24, 0);
  // A thin post down the middle of the windscreen, and round the doors.
  for (let z = SCREEN; z < 2.1; z += 0.13) {
    const [a] = lines(z);
    const [b] = lines(z + 0.13);
    rod(body, [0, a - 0.005, z], [0, b - 0.005, z + 0.13], 0.016, BLACK, 6);
  }
  for (const side of [-1, 1]) {
    for (const z of [...DOORS.flat()]) {
      const row = section(z);
      for (let j = 2; j < 8; j++) {
        const [p, q] = [row[j], row[j + 1]];
        rod(body, [side * p[0], p[1], z], [side * q[0], q[1], z], 0.008, BLACK, 4);
      }
    }
    for (const [, b] of DOORS) body.add(box(0.03, 0.028, 0.15), CHROME, side * 0.835, 1.12, b - 0.72);
    // Skids, their struts, and a step.
    const [sx, sz] = [side * SKIDS[0], SKIDS[1]];
    rod(body, [sx, 0.045, -sz - 0.1], [sx, 0.045, sz], 0.045, METAL, 10);
    rod(body, [sx, 0.045, sz], [sx, 0.13, sz + 0.24], 0.045, METAL, 10);
    rod(body, [sx, 0.13, sz + 0.24], [sx, 0.32, sz + 0.38], 0.04, METAL, 10);
    for (const z of [0.86, -0.84]) {
      rod(body, [sx, 0.06, z], [side * 0.8, 0.44, z], 0.032, METAL);
      rod(body, [side * 0.8, 0.44, z], [side * 0.3, 0.66, z], 0.034, METAL);
    }
    body.add(box(0.2, 0.03, 0.42), BLACK, side * 0.93, 0.34, 0.56);
    // Tailplane, with the navigation lights at its ends: red on the left, green on the right.
    body.add(round(0.86, 0.035, 0.42, 0.016), PAINT, side * 0.46, 1.8, -4.35);
    fin(body, [[1.6, -4.64], [1.58, -4.2], [2.0, -4.3], [2.04, -4.62]], side * 0.9, 0.02, CREAM);
    body.add(new THREE.SphereGeometry(0.04, 8, 6), side > 0 ? [2.6, 0.1, 0.06] : [1.5, 2.6, 0.4], side * 0.94, 1.8, -4.13);
  }
  fin(body, [[1.72, -4.95], [2.8, -5.5], [2.8, -5.82], [1.72, -5.5]], 0, 0.045, PAINT);
  fin(body, [[2.48, -5.34], [2.62, -5.41], [2.62, -5.77], [2.48, -5.73]], 0, 0.052, CREAM);
  fin(body, [[1.74, -5.0], [1.16, -5.34], [1.16, -5.56], [1.74, -5.5]], 0, 0.035, PAINT);
  rod(body, [0, 1.17, -5.45], [0, 1.02, -5.62], 0.018, METAL);
  body.add(new THREE.SphereGeometry(0.035, 8, 6), [2.6, 2.6, 2.6], 0, 2.83, -5.68);
  body.add(tube(0.05, 0.16, 10), METAL, -0.12, 1.84, -5.3, 0, 0, Math.PI / 2);
  // Beacon, landing light, and the probe on the nose.
  body.add(new THREE.SphereGeometry(0.05, 10, 8), [2.6, 0.12, 0.08], 0, 2.53, -1.35);
  body.add(tube(0.11, 0.05, 14), BLACK, 0, 0.63, 1.36, 0.5);
  body.add(tube(0.09, 0.052, 14), FRONT_LIGHT, 0, 0.625, 1.365, 0.5);
  rod(body, [0.2, 0.9, 2.12], [0.2, 0.9, 2.42], 0.012, METAL, 6);
  rod(body, [0.0, 0.66, 0.5], [0.0, 0.42, 0.42], 0.012, METAL, 6);
}

/** What you see from the pilot's seat. */
function inside(body: Skin): void {
  body.add(box(1.36, 0.05, 2.5), [0.05, 0.05, 0.052], 0, 0.72, 0.1);
  body.add(box(1.2, 1.2, 0.05), [0.07, 0.068, 0.065], 0, 1.35, -1.08);
  body.add(box(1.24, 0.03, 1.9), [0.1, 0.098, 0.092], 0, 2.13, -0.1);
  for (const x of [seat[0], -seat[0]]) {
    for (const [z, y] of [[seat[2], seat[1]], [-0.62, 1.04]]) {
      body.add(round(0.5, 0.13, 0.5, 0.05), SEATS, x, y - 0.14, z + 0.08, -0.08);
      body.add(round(0.48, 0.66, 0.12, 0.05), SEATS, x, y + 0.26, z - 0.25, -0.14);
      body.add(round(0.26, 0.16, 0.08, 0.04), SEATS, x, y + 0.68, z - 0.31, -0.14);
      body.add(box(0.4, 0.2, 0.36), BLACK, x, y - 0.28, z + 0.04);
    }
    // Stick between the knees, lever beside the seat, pedals.
    rod(body, [x, 0.74, seat[2] + 0.44], [x, 1.18, seat[2] + 0.42], 0.013, METAL, 6);
    body.add(round(0.04, 0.13, 0.045, 0.018), BLACK, x, 1.22, seat[2] + 0.42, 0.12);
    rod(body, [x + 0.3, 0.8, seat[2] - 0.1], [x + 0.3, 1.06, seat[2] + 0.3], 0.014, METAL, 6);
    body.add(tube(0.022, 0.13, 8), BLACK, x + 0.3, 1.09, seat[2] + 0.345, 1);
    for (const p of [-0.11, 0.11]) body.add(box(0.09, 0.14, 0.02), METAL, x + p, 0.88, 1.52, -0.5);
  }
  // Instruments: a hooded panel on a pillar, low enough to look over.
  body.add(round(0.22, 0.42, 0.24, 0.03), BLACK, 0, 0.93, 1.42, -0.2);
  body.add(round(0.74, 0.27, 0.16, 0.04), BLACK, 0, 1.17, 1.44, -0.25);
  body.add(round(0.8, 0.03, 0.24, 0.014), BLACK, 0, 1.315, 1.42, -0.1);
  // Three screens, facing the pilot.
  const face = (w: number, h: number, c: Rgb, x: number, y: number) => body.add(box(w, h, 0.012), c, x, 1.17 + y, 1.355 + y * 0.25, -0.25);
  for (const x of [-0.24, 0, 0.24]) {
    face(0.2, 0.18, [0.006, 0.01, 0.014], x, 0.005);
    const at = (w: number, h: number, c: Rgb, dx: number, dy: number) => body.add(box(w, h, 0.014), c, x + dx, 1.175 + dy, 1.352 + dy * 0.25, -0.25);
    if (x === 0) for (let i = 0; i < 4; i++) at(0.03, 0.03 + ((i * 7) % 5) * 0.018, [0.5, 1.3, 1.7], -0.06 + i * 0.04, -0.03);
    else {
      at(0.17, 0.06, [0.25, 0.9, 1.6], 0, 0.045);
      at(0.17, 0.05, [0.75, 0.42, 0.16], 0, -0.02);
      at(0.1, 0.008, [1.5, 1.5, 1.5], 0, 0.01);
    }
  }
}

export function helicopterModel(): CarModel {
  const body = new Skin();
  const glass = new Skin();
  hull(body, glass);
  outside(body);
  inside(body);
  return { body: body.build(), glass: glass.build() };
}

/** Three blades and their hub, turning about the Y axis. */
export function rotorModel(): THREE.BufferGeometry {
  const s = new Skin();
  s.add(tube(0.15, 0.1, 14, 0.11), METAL, 0, 0.02, 0);
  s.add(tube(0.05, 0.14, 10), METAL, 0, 0.1, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const put = (g: THREE.BufferGeometry, c: Rgb, out: number, y = 0) => s.add(g, c, Math.sin(a) * out, y, Math.cos(a) * out, 0, a, 0);
    put(box(0.09, 0.06, 0.62), METAL, 0.36, 0.02);
    // Blades droop a little under their own weight.
    const long = BLADE - 0.62;
    const g = new THREE.BoxGeometry(0.24, 0.022, long, 1, 1, 6);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) - 0.13 * ((p.getZ(k) / long + 0.5) ** 2) + p.getX(k) * 0.09);
    g.computeVertexNormals();
    put(g, [0.05, 0.052, 0.056], 0.62 + long / 2, 0.02);
    put(box(0.245, 0.026, 0.22), [0.85, 0.55, 0.05], BLADE - 0.34, -0.09);
  }
  return s.build();
}

/** Two blades, turning about the X axis. */
export function tailRotorModel(): THREE.BufferGeometry {
  const s = new Skin();
  s.add(tube(0.07, 0.09, 10), METAL, 0, 0, 0, 0, 0, Math.PI / 2);
  s.add(box(0.02, 1.5, 0.13), [0.05, 0.052, 0.056], 0, 0, 0);
  for (const y of [-0.7, 0.7]) s.add(box(0.024, 0.09, 0.134), [0.85, 0.55, 0.05], 0, y, 0);
  return s.build();
}

/** Where the tail rotor sits. */
export const TAIL_HUB = { x: -0.22, y: 1.84, z: -TAIL + 0.3 };
export const TAIL_BLADE = 0.76;

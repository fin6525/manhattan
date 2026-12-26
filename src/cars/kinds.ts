import type { Spot } from '../city/layout';

/**
 * The makes of car in town, as pure numbers. The model is lofted from these and
 * the physics drives on them, so a low coupe looks and handles like one.
 *
 * Cars face +Z; the driver sits on the left, which is +X.
 */
export type Kind = 'saloon' | 'cab' | 'suv' | 'coupe' | 'van' | 'heli';
/** The ones on the road. */
export const KINDS: readonly Kind[] = ['saloon', 'cab', 'suv', 'coupe', 'van'];

type Line = readonly (readonly [z: number, y: number])[];

export interface Shape {
  /** Half length, half width and height, in metres. */
  l: number;
  w: number;
  h: number;
  /** Outline along the middle of the car, tail to nose, and the line under the windows. */
  top: Line;
  belt: Line;
  sill: number;
  /** Foot and head of the rear screen, head and foot of the windscreen. */
  cabin: readonly [number, number, number, number];
  /** Side glass, as stretches of z. */
  glass: readonly (readonly [number, number])[];
  /** Roof width as a share of the body. */
  roof: number;
  /** Tyre radius and the two axles. */
  tyre: number;
  axles: readonly [front: number, rear: number];
  /** The driver's hips. */
  seat: readonly [number, number, number];

  mass: number;
  /** Strongest push in m/s², power (push times speed) per kilo, and grip. */
  push: number;
  power: number;
  grip: number;

  /** Only for helicopters: everything about the parts that a car does not have. */
  air?: Air;
}

export interface Air {
  /** Height of the centre of mass. */
  centre: number;
  /** How far back the tail reaches; `l` is only the cabin. And its lower and upper edge. */
  tail: number;
  boom: readonly [number, number];
  /** Main rotor: length of a blade, and height. */
  rotor: number;
  mast: number;
  /** Half the distance between the skids, and half their length. */
  skids: readonly [number, number];
  /** Top speeds in m/s: forwards, backwards, up and down. */
  pace: { ahead: number; back: number; up: number; down: number };
}

const saloon: Shape = {
  l: 2.32, w: 0.92, h: 1.46,
  top: [[-2.32, 0.78], [-2.26, 0.94], [-1.95, 1.01], [-1.5, 1.03], [-0.82, 1.4], [-0.2, 1.46], [0.3, 1.42], [1.05, 1.0], [1.6, 0.94], [2.08, 0.84], [2.26, 0.7], [2.32, 0.58]],
  belt: [[-2.32, 0.72], [-2.2, 0.88], [-1.4, 0.94], [0, 0.92], [1.05, 0.9], [2, 0.76], [2.32, 0.54]],
  sill: 0.25, cabin: [-1.5, -0.82, 0.3, 1.05], glass: [[-1.12, -0.32], [-0.22, 0.86]], roof: 0.72,
  tyre: 0.33, axles: [1.42, -1.38], seat: [0.37, 0.5, -0.16],
  mass: 1400, push: 8.5, power: 125, grip: 0.95,
};

export const SHAPES: Record<Kind, Shape> = {
  saloon,
  cab: { ...saloon, push: 8, power: 115 },
  suv: {
    l: 2.36, w: 0.97, h: 1.74,
    top: [[-2.36, 0.86], [-2.32, 1.12], [-2.2, 1.26], [-1.88, 1.66], [-0.7, 1.74], [0.22, 1.69], [0.96, 1.17], [1.55, 1.12], [2.08, 1.03], [2.28, 0.88], [2.36, 0.72]],
    belt: [[-2.36, 0.82], [-2.2, 1.08], [-1.2, 1.08], [0, 1.06], [1, 1.05], [2.05, 0.94], [2.36, 0.68]],
    sill: 0.33, cabin: [-2.2, -1.88, 0.22, 0.96], glass: [[-1.86, -1.24], [-1.14, -0.34], [-0.24, 0.8]], roof: 0.78,
    tyre: 0.38, axles: [1.42, -1.4], seat: [0.38, 0.72, -0.2],
    mass: 1950, push: 7.6, power: 110, grip: 0.9,
  },
  coupe: {
    l: 2.22, w: 0.95, h: 1.26,
    top: [[-2.22, 0.7], [-2.17, 0.87], [-1.75, 0.92], [-0.7, 1.2], [-0.2, 1.26], [0.14, 1.24], [0.98, 0.88], [1.6, 0.8], [1.98, 0.7], [2.16, 0.57], [2.22, 0.48]],
    belt: [[-2.22, 0.64], [-2.1, 0.82], [-1.35, 0.88], [0, 0.8], [1, 0.79], [1.95, 0.64], [2.22, 0.44]],
    sill: 0.18, cabin: [-1.75, -0.7, 0.14, 0.98], glass: [[-0.78, -0.42], [-0.34, 0.8]], roof: 0.68,
    tyre: 0.34, axles: [1.34, -1.32], seat: [0.37, 0.33, -0.22],
    mass: 1300, push: 11.5, power: 215, grip: 1.12,
  },
  van: {
    l: 2.95, w: 1, h: 2.2,
    top: [[-2.95, 0.9], [-2.93, 2.02], [-2.84, 2.15], [-1, 2.2], [1.2, 2.18], [1.5, 2.1], [2.28, 1.26], [2.68, 1.13], [2.88, 0.95], [2.95, 0.74]],
    belt: [[-2.95, 0.86], [-2.86, 1.16], [0, 1.18], [1.8, 1.16], [2.4, 1.1], [2.75, 0.95], [2.95, 0.7]],
    sill: 0.3, cabin: [-2.95, -2.84, 1.5, 2.28], glass: [[0.72, 2.06]], roof: 0.86,
    tyre: 0.36, axles: [1.88, -1.75], seat: [0.42, 0.92, 0.92],
    mass: 2300, push: 6.2, power: 85, grip: 0.85,
  },
  // Its body has a model of its own, in helicopter.ts.
  heli: {
    l: 2.25, w: 0.82, h: 2.25, top: [], belt: [], glass: [],
    sill: 0.6, cabin: [-9, -1.4, 1.5, 9], roof: 1,
    tyre: 0, axles: [0, 0], seat: [-0.36, 1.06, 0.42],
    mass: 1250, push: 0, power: 0, grip: 0,
    air: {
      centre: 1.25, tail: 5.6, boom: [1.3, 1.95], rotor: 4.75, mast: 2.86, skids: [0.98, 1.4],
      pace: { ahead: 50, back: 16, up: 15, down: 14 },
    },
  },
};

/** A car's `hue` in the plan also decides what it is. */
export function kindOf(s: Spot): Kind {
  const { hue } = s;
  return hue < 0.32 ? 'cab' : hue < 0.56 ? 'saloon' : hue < 0.74 ? 'suv' : hue < 0.88 ? 'coupe' : 'van';
}

const LIVERY = [0xb3201c, 0xe4e1d8, 0x17406b, 0xf0a818, 0x1f6b5a, 0x1b1d20];
export const liveryOf = (i: number): number => LIVERY[i % LIVERY.length];

const PAINT = [0x15171a, 0x24282d, 0x8e9499, 0xd9dad6, 0xb9bdc0, 0x3b4550, 0x6b1f1a, 0x1d3a50, 0x6b6a5e];
const LOUD = [0x9c1c16, 0x15171a, 0xc8781a, 0x1f4f8a, 0xd9dad6, 0x2f6b4a];

export function paintOf(s: Spot): number {
  const kind = kindOf(s);
  if (kind === 'cab') return 0xf0a818;
  if (kind === 'van' && s.hue > 0.94) return 0xd8d6cf;
  const n = Math.floor(s.hue * 9970);
  return kind === 'coupe' ? LOUD[n % LOUD.length] : PAINT[n % PAINT.length];
}

/** Reads a height off an outline. */
export function along(line: Line, z: number): number {
  if (z <= line[0][0]) return line[0][1];
  for (let i = 1; i < line.length; i++) {
    const [z1, y1] = line[i];
    if (z > z1) continue;
    const [z0, y0] = line[i - 1];
    const t = (z - z0) / (z1 - z0);
    return y0 + (y1 - y0) * t;
  }
  return line[line.length - 1][1];
}

/**
 * The player's apartment, as pure data: where its walls, windows, lamps and
 * furniture are. The physics turns it into boxes, the shaders into light, and
 * apartment.ts into something to look at.
 *
 * It fills the south side of the starting tower's upper shaft, level with the
 * terrace. Places inside are given as (x, d): metres east of the front door's
 * middle, and metres in from the windows.
 */
export const HOME = {
  x0: -8,
  x1: 8,
  /** Back wall, inside of the window wall, and its outside. */
  z0: -427,
  z1: -416.3,
  front: -416,
  /** The terrace outside, and the finished floor a doorstep above it. */
  terrace: 118,
  floor: 118.04,
  ceiling: 122.1,
};

/** World z of a depth into the room. */
export const inside = (d: number): number => HOME.z1 - d;
export const DEPTH = HOME.z1 - HOME.z0;

export interface Opening {
  x0: number;
  x1: number;
  /** Heights above the floor. */
  y0: number;
  y1: number;
}

/** Glass in the window wall. The middle one is the pair of doors. */
export const WINDOWS: Opening[] = [
  { x0: -7.35, x1: -2.05, y0: 0.42, y1: 3.4 },
  { x0: -1.25, x1: 1.25, y0: 0, y1: 3.4 },
  { x0: 2.05, x1: 7.35, y0: 0.42, y1: 3.4 },
];
export const DOORWAY = WINDOWS[1];
/** Height of the door leaves; the glass above them does not move. */
export const DOOR_HEIGHT = 2.75;
/** Size of one window pane. */
export const PANE = { w: 0.8833, h: 0.745 };

export interface Lamp {
  x: number;
  y: number;
  d: number;
  colour: [number, number, number];
}

/** Every lamp that is on. The shaders light the room from these. */
export const LAMPS: Lamp[] = [
  { x: -7.35, y: 1.12, d: 5.25, colour: [1.5, 0.92, 0.48] },
  { x: -7.35, y: 1.12, d: 7.95, colour: [1.5, 0.92, 0.48] },
  { x: 7.25, y: 1.72, d: 5.25, colour: [2.2, 1.4, 0.75] },
  { x: 3.75, y: 2.08, d: 7.55, colour: [1.7, 1.1, 0.6] },
  { x: 5.15, y: 2.08, d: 7.55, colour: [1.7, 1.1, 0.6] },
  { x: 0.75, y: 1.3, d: 10.15, colour: [1.25, 0.86, 0.5] },
  { x: -5.9, y: 2.75, d: 10.1, colour: [0.9, 0.62, 0.36] },
  { x: -2.65, y: 2.24, d: 7.95, colour: [2.6, 1.85, 1.1] },
];

/** Where the player starts, and where they stand to try clothes on. */
export const WAKE = { x: 0, d: 4.6, yaw: 0 };
export const STAGE = { x: 0.35, d: 7.2 };
/** Stand near here to open the wardrobe. */
export const CLOSET = { x: -5.9, d: 9.2, reach: 1.9 };

/** The front door, and the street door of the building: the lift runs between them. */
export const FRONT_DOOR = { x: -2.9, d: 9.7, reach: 1.7, yaw: 0 };
export const STREET_DOOR = { x: 0, z: -402.6, reach: 2.6, yaw: 0 };

/** Solid furniture: x0, x1, d0, d1, top. */
export const FURNITURE: [number, number, number, number, number][] = [
  // Bed, its headboard and the two bedside tables.
  [-7.9, -5.6, 5.7, 7.5, 0.58],
  [-8, -7.86, 5.6, 7.6, 1.15],
  [-7.75, -7.0, 4.98, 5.5, 0.56],
  [-7.75, -7.0, 7.7, 8.22, 0.56],
  // Bookcase, reading chair and its footstool.
  [-8, -7.62, 2.35, 4.55, 2.5],
  [-6.85, -5.85, 1.0, 1.95, 0.45],
  // Wardrobe and the chest beside it.
  [-7.5, -4.3, 10.08, 10.7, 2.45],
  // Desk and chair.
  [-0.55, 1.55, 9.98, 10.7, 0.76],
  [0.22, 0.78, 9.2, 9.75, 0.5],
  // Sofa, side table, coffee table, record console.
  [6.7, 7.7, 2.3, 4.7, 0.46],
  [7.05, 7.6, 4.98, 5.5, 0.55],
  [4.65, 5.45, 2.8, 4.2, 0.4],
  [3.1, 4.7, 0.18, 0.62, 0.7],
  // Kitchen: back run, side run, fridge, island and stools.
  [2.3, 8, 10.02, 10.7, 0.93],
  [7.32, 8, 6.75, 10.02, 0.93],
  [2.3, 3.1, 9.92, 10.7, 2.1],
  [3.3, 5.6, 7.1, 8.0, 0.94],
  [3.65, 4.0, 6.5, 6.85, 0.7],
  [4.3, 4.65, 6.5, 6.85, 0.7],
  [4.95, 5.3, 6.5, 6.85, 0.7],
  // Big plant by the west window.
  [-7.7, -7.1, 0.35, 0.95, 0.5],
  // Round table.
  [-3.15, -2.15, 7.45, 8.45, 0.74],
];

/** Things on the terrace: x0, x1, z0, z1, top above the terrace. */
export const TERRACE: [number, number, number, number, number][] = [
  [-7.4, -2.6, -415.85, -415.3, 0.55],
  [2.6, 7.4, -415.85, -415.3, 0.55],
  [4.6, 6.6, -413.2, -412.45, 0.42],
  [5.2, 5.9, -411.9, -411.2, 0.5],
];

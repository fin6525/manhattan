import { COVERED, ColliderWorld, PROP, SMALL } from '../physics/colliders';
import { DOORWAY, FURNITURE, HOME, TERRACE, WAKE, WINDOWS, inside } from './home';
import { SHAPES, kindOf } from '../cars/kinds';
import { Rng } from './rng';

/**
 * The city plan: pure data, no graphics. The renderer turns it into meshes and
 * the physics turns it into boxes, so what you see and what you hit always agree.
 *
 * +X is east, +Z is south (downtown), +Y is up. Avenues run along Z, streets
 * along X. Distances are real-ish Manhattan sizes, with blocks shortened
 * east-west so there is always another avenue a few swings away.
 */
export const GRID = {
  columns: 10,
  rows: 26,
  /** Centre-to-centre spacing of avenues and of streets. */
  pitchX: 150,
  pitchZ: 78,
  /** Kerb-to-kerb roadway widths. */
  avenue: 24,
  street: 12,
  sidewalkX: 5,
  sidewalkZ: 4.2,
  /** Land beyond the outermost roads, before the water. */
  shore: 24,
};

export const WEST = (-GRID.columns * GRID.pitchX) / 2;
export const NORTH = (-GRID.rows * GRID.pitchZ) / 2;

export const LAND = {
  x0: WEST - GRID.avenue / 2 - GRID.shore,
  x1: -WEST + GRID.avenue / 2 + GRID.shore,
  z0: NORTH - GRID.street / 2 - GRID.shore,
  z1: -NORTH + GRID.street / 2 + GRID.shore,
};

/** The big park, in block columns/rows (inclusive). */
export const PARK = { c0: 4, c1: 5, r0: 2, r1: 7 };

export type FacadeStyle = 'brick' | 'limestone' | 'deco' | 'ribbon' | 'glass' | 'steel';

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Tier extends Rect {
  y0: number;
  y1: number;
}

export interface Building {
  tiers: Tier[];
  style: FacadeStyle;
  /** Multiplies the facade texture, so one texture covers many buildings. */
  tint: [number, number, number];
  /** Shifts the window pattern so neighbours never match. */
  seed: number;
  /** Party walls: east and west sides are plain brick. */
  blankSides: boolean;
  /** Parapet height. */
  lip: number;
  crown: 'none' | 'spire' | 'mast';
  shops: boolean;
  /** A gap in one tier's south wall, for the apartment to look out of. */
  gap?: { tier: number; x0: number; x1: number; y1: number };
}

/** Sides of a box, in the order the renderer uses: +X, -X, +Z, -Z. */
export type Side = 0 | 1 | 2 | 3;

/** Height of the shop floor, and one window bay of the brick facade, in metres. */
export const SHOP_FLOOR = 4.6;
export const BRICK_BAY = { w: 2.7, h: 3.2 };

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Turn around the vertical axis. */
  turn: number;
  scale: number;
  /** 0..1, for picking a colour. */
  hue: number;
}

/** A landing pad on a roof. `y` is the top of the deck. */
export interface Pad extends Spot {
  name: string;
  /** Height of the roof it stands on. */
  roof: number;
}

export interface RoofBox extends Rect {
  y0: number;
  y1: number;
}

export interface CityPlan {
  buildings: Building[];
  waterTowers: Spot[];
  roofBoxes: RoofBox[];
  /** Helicopters live here. */
  pads: Pad[];
  masts: Spot[];
  trees: Spot[];
  lamps: Spot[];
  signals: Spot[];
  /** Parked cars. */
  cars: Spot[];
  /** Cars in the running lanes of the avenues, at the moment the clock starts. */
  traffic: Spot[];
  /** One spot per storey of each fire escape. */
  escapes: Spot[];
  /** Manholes that steam. */
  vents: Spot[];
  /** Raised sidewalk slabs, one per block. */
  slabs: Rect[];
  park: Rect;
  plazas: Rect[];
  /** The ledge outside the apartment, and where you wake up inside it. */
  perch: { x: number; y: number; z: number; yaw: number };
  home: { x: number; y: number; z: number; yaw: number };
}

export function blockRect(c: number, r: number): Rect {
  const x0 = WEST + c * GRID.pitchX + GRID.avenue / 2;
  const z0 = NORTH + r * GRID.pitchZ + GRID.street / 2;
  return { x0, x1: x0 + GRID.pitchX - GRID.avenue, z0, z1: z0 + GRID.pitchZ - GRID.street };
}

function bump(x: number, centre: number, width: number): number {
  const t = (x - centre) / width;
  return Math.exp(-t * t);
}

/** How built-up a block is, 0..1: a midtown peak, a downtown peak, a low middle. */
export function density(c: number, r: number): number {
  const midtown = bump(r, 11, 3.1) * bump(c, 4.6, 3.4);
  const downtown = 0.95 * bump(r, 23.4, 2.3) * bump(c, 4.9, 3.6);
  const parkSides = 0.3 * bump(r, 4.5, 4) * bump(c, 4.5, 3);
  return Math.min(1, 0.07 + midtown + downtown + parkSides);
}

const TINTS: Record<FacadeStyle, [number, number, number][]> = {
  brick: [
    [1.0, 0.62, 0.5],
    [0.86, 0.52, 0.42],
    [0.78, 0.58, 0.47],
    [1.06, 0.84, 0.66],
    [0.94, 0.75, 0.6],
    [1.08, 1.0, 0.9],
  ],
  limestone: [
    [1.0, 0.95, 0.86],
    [0.96, 0.89, 0.77],
    [0.9, 0.86, 0.8],
    [1.04, 0.93, 0.79],
  ],
  deco: [
    [1.0, 0.95, 0.87],
    [0.93, 0.85, 0.74],
    [0.86, 0.86, 0.86],
    [1.02, 0.86, 0.7],
  ],
  ribbon: [
    [0.98, 0.98, 0.96],
    [0.82, 0.84, 0.86],
    [0.95, 0.88, 0.78],
    [0.72, 0.72, 0.72],
  ],
  glass: [
    [0.72, 0.9, 1.05],
    [0.66, 0.95, 0.95],
    [0.88, 0.95, 1.0],
    [0.58, 0.76, 0.98],
  ],
  steel: [
    [0.62, 0.52, 0.42],
    [0.42, 0.42, 0.44],
    [0.55, 0.6, 0.66],
  ],
};

export function generateCity(seed: number): CityPlan {
  const rng = new Rng(seed);
  const plan: CityPlan = {
    buildings: [],
    waterTowers: [],
    roofBoxes: [],
    pads: [],
    masts: [],
    trees: [],
    lamps: [],
    signals: [],
    cars: [],
    traffic: [],
    escapes: [],
    vents: [],
    slabs: [],
    park: {
      x0: blockRect(PARK.c0, PARK.r0).x0,
      x1: blockRect(PARK.c1, PARK.r1).x1,
      z0: blockRect(PARK.c0, PARK.r0).z0,
      z1: blockRect(PARK.c1, PARK.r1).z1,
    },
    plazas: [],
    perch: { x: 0, y: 0, z: 0, yaw: 0 },
    home: { x: WAKE.x, y: HOME.floor, z: inside(WAKE.d), yaw: WAKE.yaw },
  };

  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.columns; c++) {
      if (c >= PARK.c0 && c <= PARK.c1 && r >= PARK.r0 && r <= PARK.r1) continue;
      const slab = blockRect(c, r);
      plan.slabs.push(slab);
      fillBlock(plan, rng, c, r, slab);
    }
  }
  startingTower(plan, rng);
  plantPark(plan, rng);
  furnishStreets(plan, rng);
  placePads(plan);
  return plan;
}

// ---------------------------------------------------------------------------
// Blocks and lots
// ---------------------------------------------------------------------------

interface Opening {
  c: number;
  r: number;
  height: number;
  style: FacadeStyle;
}

/**
 * The first few corners down the avenue from the starting ledge are chosen by
 * hand. There is always a tall wall on the left to swing from, and a low block
 * on the right that lets the evening sun reach it.
 */
const OPENING: Opening[] = [
  { c: PARK.c1, r: PARK.r1 + 1, height: 188, style: 'deco' },
  { c: PARK.c0, r: PARK.r1 + 1, height: 62, style: 'limestone' },
  { c: PARK.c1, r: PARK.r1 + 2, height: 158, style: 'limestone' },
  { c: PARK.c0, r: PARK.r1 + 2, height: 172, style: 'glass' },
  { c: PARK.c1, r: PARK.r1 + 3, height: 206, style: 'glass' },
  { c: PARK.c0, r: PARK.r1 + 3, height: 148, style: 'deco' },
];

function fillBlock(plan: CityPlan, rng: Rng, c: number, r: number, slab: Rect): void {
  const d = density(c, r);
  const lot: Rect = {
    x0: slab.x0 + GRID.sidewalkX,
    x1: slab.x1 - GRID.sidewalkX,
    z0: slab.z0 + GRID.sidewalkZ,
    z1: slab.z1 - GRID.sidewalkZ,
  };

  const gate = OPENING.find((o) => o.c === c && o.r === r);

  // Now and then a tower on an open plaza instead of a full street wall.
  if (!gate && rng.chance(0.05 + 0.14 * d)) {
    plazaBlock(plan, rng, lot, d);
    return;
  }

  // Avenue ends are deep, tall lots. The middle is two rows of narrower ones,
  // back to back, as on a real Manhattan block.
  const westDepth = rng.range(27, 36);
  const eastDepth = rng.range(27, 36);
  avenueRow(plan, rng, { ...lot, x1: lot.x0 + westDepth }, d, 1, c === PARK.c1 ? gate : undefined);
  avenueRow(plan, rng, { ...lot, x0: lot.x1 - eastDepth }, d, 0, c === PARK.c0 ? gate : undefined);

  const mid: Rect = { ...lot, x0: lot.x0 + westDepth, x1: lot.x1 - eastDepth };
  const midZ = (mid.z0 + mid.z1) / 2;
  const yard = d > 0.5 ? 0 : rng.range(3, 6);
  streetRow(plan, rng, { ...mid, z1: midZ - yard }, d, 3);
  streetRow(plan, rng, { ...mid, z0: midZ + yard }, d, 2);
}

function avenueRow(plan: CityPlan, rng: Rng, row: Rect, d: number, front: Side, fixed?: Opening): void {
  const depth = row.z1 - row.z0;
  const cuts = fixed ? 1 : d > 0.55 ? rng.pick([1, 1, 2]) : rng.pick([1, 2, 2, 3]);
  let z = row.z0;
  for (let i = 0; i < cuts; i++) {
    const z1 = i === cuts - 1 ? row.z1 : z + depth / cuts + rng.range(-3, 3);
    const tower = rng.chance(0.05 + 0.5 * d);
    const height = fixed
      ? fixed.height
      : tower
        ? lerp(105, 235, d) * rng.range(0.8, 1.25)
        : lerp(40, 105, d) * rng.range(0.72, 1.4);
    raise(plan, rng, { x0: row.x0, x1: row.x1, z0: z, z1 }, height, d, true, false, front, fixed);
    z = z1;
  }
}

function streetRow(plan: CityPlan, rng: Rng, row: Rect, d: number, front: Side): void {
  let x = row.x0;
  while (x < row.x1 - 0.1) {
    let width = rng.range(lerp(8, 17, d), lerp(16, 34, d));
    if (row.x1 - (x + width) < 8) width = row.x1 - x;
    const x1 = Math.min(row.x1, x + width);
    const tower = x1 - x > 18 && rng.chance(0.02 + 0.3 * d);
    const height = tower
      ? lerp(75, 170, d) * rng.range(0.8, 1.25)
      : lerp(16, 58, d) * rng.range(0.8, 1.35);
    raise(plan, rng, { x0: x, x1, z0: row.z0, z1: row.z1 }, height, d, false, height < 34, front);
    x = x1;
  }
}

function plazaBlock(plan: CityPlan, rng: Rng, lot: Rect, d: number): void {
  plan.plazas.push(lot);
  const w = rng.range(40, 54);
  const depth = rng.range(36, 46);
  const cx = rng.range(lot.x0 + w / 2 + 4, lot.x0 + w / 2 + 22);
  const cz = (lot.z0 + lot.z1) / 2;
  const height = lerp(80, 250, d) * rng.range(0.85, 1.2);
  const tower: Rect = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - depth / 2, z1: cz + depth / 2 };
  raise(plan, rng, tower, height, Math.max(d, 0.6), true, false, 0);

  // A lower neighbour keeps the avenue wall going on the far side.
  const nx0 = tower.x1 + rng.range(10, 16);
  if (lot.x1 - nx0 > 16) {
    raise(plan, rng, { x0: nx0, x1: lot.x1, z0: lot.z0, z1: lot.z1 }, lerp(36, 90, d) * rng.range(0.8, 1.3), d, true, false, 0);
  }
  for (let i = 0; i < 7; i++) {
    const x = rng.range(lot.x0 + 2, nx0 - 2);
    const z = rng.chance(0.5) ? lot.z0 + rng.range(1, 3) : lot.z1 - rng.range(1, 3);
    plan.trees.push({ x, y: 0.15, z, turn: rng.range(0, 6.28), scale: rng.range(0.8, 1.15), hue: rng.next() });
  }
}

// ---------------------------------------------------------------------------
// One building
// ---------------------------------------------------------------------------

function pickStyle(rng: Rng, height: number, d: number, avenue: boolean): FacadeStyle {
  if (height < 34) return rng.chance(0.8) ? 'brick' : 'limestone';
  if (height < 75) return rng.pick(avenue ? ['brick', 'limestone', 'limestone', 'brick', 'ribbon'] : ['brick', 'limestone', 'brick']);
  if (height < 125) return rng.pick(['limestone', 'brick', 'deco', 'ribbon', 'ribbon', d > 0.4 ? 'glass' : 'brick']);
  return rng.pick(['glass', 'glass', 'deco', 'deco', 'steel', 'ribbon', 'steel', 'limestone']);
}

function raise(plan: CityPlan, rng: Rng, lot: Rect, wanted: number, d: number, avenue: boolean, blankSides: boolean, front: Side, fixed?: Opening): void {
  const w = lot.x1 - lot.x0;
  const l = lot.z1 - lot.z0;
  // Keep towers from turning into needles.
  const height = Math.min(wanted, Math.min(w, l) * 9);
  const style = fixed?.style ?? pickStyle(rng, height, d, avenue);
  const tiers: Tier[] = [];

  if ((style === 'deco' || style === 'limestone') && height > 60) {
    weddingCake(rng, lot, height, tiers);
  } else if (height > 95 && w > 24 && l > 24) {
    // Modern tower on a podium.
    const podium = rng.range(12, 26);
    tiers.push({ ...lot, y0: 0, y1: podium });
    const inset = inward(lot, rng.range(2.5, 5), rng.range(2.5, 5));
    if (height > 170 && rng.chance(0.55)) {
      const shoulder = height * rng.range(0.62, 0.82);
      tiers.push({ ...inset, y0: podium, y1: shoulder });
      tiers.push({ ...slice(rng, inset), y0: shoulder, y1: height });
    } else {
      tiers.push({ ...inset, y0: podium, y1: height });
    }
  } else if (height > 44 && rng.chance(0.55) && Math.min(w, l) > 16) {
    // Brick block with a set-back penthouse.
    const shoulder = height - rng.range(6, 11);
    tiers.push({ ...lot, y0: 0, y1: shoulder });
    tiers.push({ ...inward(lot, 3, 3), y0: shoulder, y1: height });
  } else {
    tiers.push({ ...lot, y0: 0, y1: height });
  }

  if (style === 'brick' && height < 46 && rng.chance(0.72)) fireEscape(plan, rng, tiers[0], front);

  const tall = height > 165;
  const crown = tall && style === 'deco' ? 'spire' : tall && rng.chance(0.4) ? 'mast' : 'none';
  addBuilding(plan, rng, {
    tiers,
    style,
    tint: fixed ? TINTS[style][0] : rng.pick(TINTS[style]),
    seed: rng.int(0, 999),
    blankSides,
    lip: style === 'glass' || style === 'steel' ? 0.7 : 1,
    crown,
    shops: true,
  });
}

/** A stack of iron landings up the street front, one per storey. */
function fireEscape(plan: CityPlan, rng: Rng, t: Tier, front: Side): void {
  const alongX = front >= 2;
  const [a, b] = alongX ? [t.x0, t.x1] : [t.z0, t.z1];
  const bays = Math.max(1, Math.round((b - a) / BRICK_BAY.w));
  if (bays < 2) return;
  const storeys = Math.max(1, Math.round((t.y1 - SHOP_FLOOR) / BRICK_BAY.h));
  // Centre it on the line between two windows.
  const along = a + ((b - a) * rng.int(1, bays - 1)) / bays;
  const hue = rng.next();
  for (let i = 0; i < storeys; i++) {
    plan.escapes.push({
      x: alongX ? along : front === 0 ? t.x1 : t.x0,
      y: SHOP_FLOOR + ((t.y1 - SHOP_FLOOR) * i) / storeys + 0.3,
      z: alongX ? (front === 2 ? t.z1 : t.z0) : along,
      turn: [Math.PI / 2, -Math.PI / 2, 0, Math.PI][front],
      scale: 1,
      hue,
    });
  }
}

/** The stepped profile that the 1916 zoning law gave New York's pre-war towers. */
function weddingCake(rng: Rng, lot: Rect, height: number, tiers: Tier[]): void {
  const steps = height > 150 ? 4 : height > 95 ? 3 : 2;
  let rect = lot;
  let y = 0;
  let share = rng.range(0.34, 0.48);
  for (let i = 0; i < steps; i++) {
    const last = i === steps - 1;
    const top = last ? height : y + (height - y) * share;
    tiers.push({ ...rect, y0: y, y1: top });
    y = top;
    share = rng.range(0.4, 0.55);
    const w = rect.x1 - rect.x0;
    const l = rect.z1 - rect.z0;
    rect = inward(rect, Math.min(6, w * rng.range(0.09, 0.14)), Math.min(6, l * rng.range(0.09, 0.14)));
  }
}

function inward(r: Rect, dx: number, dz: number): Rect {
  return { x0: r.x0 + dx, x1: r.x1 - dx, z0: r.z0 + dz, z1: r.z1 - dz };
}

/** Cuts a notch off one side, for modern towers with a shoulder. */
function slice(rng: Rng, r: Rect): Rect {
  const w = (r.x1 - r.x0) * rng.range(0.25, 0.4);
  const l = (r.z1 - r.z0) * rng.range(0.25, 0.4);
  switch (rng.int(0, 3)) {
    case 0:
      return { ...r, x0: r.x0 + w };
    case 1:
      return { ...r, x1: r.x1 - w };
    case 2:
      return { ...r, z0: r.z0 + l };
    default:
      return { ...r, z1: r.z1 - l };
  }
}

function addBuilding(plan: CityPlan, rng: Rng, b: Building): void {
  plan.buildings.push(b);
  const top = b.tiers[b.tiers.length - 1];
  const w = top.x1 - top.x0;
  const l = top.z1 - top.z0;
  const cx = (top.x0 + top.x1) / 2;
  const cz = (top.z0 + top.z1) / 2;

  if (b.crown !== 'none') {
    plan.masts.push({ x: cx, y: top.y1, z: cz, turn: 0, scale: b.crown === 'spire' ? 1.5 : 0.9, hue: b.crown === 'spire' ? 1 : 0 });
    return;
  }
  if (Math.min(w, l) < 9) return;

  // Stair and lift housing.
  const bw = rng.range(3.6, Math.min(8, w * 0.34));
  const bl = rng.range(3.6, Math.min(8, l * 0.34));
  const bx = cx + rng.range(-0.16, 0.16) * w;
  const bz = cz + rng.range(-0.16, 0.16) * l;
  const house: RoofBox = { x0: bx - bw / 2, x1: bx + bw / 2, z0: bz - bl / 2, z1: bz + bl / 2, y0: top.y1, y1: top.y1 + rng.range(2.8, 4.6) };
  plan.roofBoxes.push(house);

  // The classic wooden water tower, mostly on older mid-size buildings.
  const old = b.style === 'brick' || b.style === 'limestone' || b.style === 'deco';
  if (old && top.y1 > 20 && Math.min(w, l) > 12 && rng.chance(0.62)) {
    const sx = rng.chance(0.5) ? 1 : -1;
    const sz = rng.chance(0.5) ? 1 : -1;
    plan.waterTowers.push({
      x: cx + sx * (w / 2 - 3.6),
      y: top.y1,
      z: cz + sz * (l / 2 - 3.6),
      turn: rng.range(0, 1.5),
      scale: rng.range(0.85, 1.1),
      hue: rng.next(),
    });
  }

  // Loose plant: fans, ducts, chillers.
  const units = Math.min(6, Math.floor((w * l) / 130));
  for (let i = 0; i < units; i++) {
    const uw = rng.range(1.2, 3);
    const ul = rng.range(1.2, 3);
    const ux = rng.range(top.x0 + 2 + uw, top.x1 - 2 - uw);
    const uz = rng.range(top.z0 + 2 + ul, top.z1 - 2 - ul);
    if (ux > house.x0 - uw && ux < house.x1 + uw && uz > house.z0 - ul && uz < house.z1 + ul) continue;
    plan.roofBoxes.push({ x0: ux - uw / 2, x1: ux + uw / 2, z0: uz - ul / 2, z1: uz + ul / 2, y0: top.y1, y1: top.y1 + rng.range(0.7, 1.8) });
  }
}

// ---------------------------------------------------------------------------
// The starting tower: hand-placed so the first dive always works
// ---------------------------------------------------------------------------

/**
 * Stands on the south edge of the park, square across the head of the central
 * avenue. From its first terrace you look straight down the canyon.
 */
function startingTower(plan: CityPlan, rng: Rng): void {
  const base: Rect = { x0: -30, x1: 30, z0: plan.park.z1 - 58, z1: plan.park.z1 - 8 };
  const waist = inward(base, 6, 5);
  const shaft = inward(waist, 7, 7);
  const head = inward(shaft, 4.5, 4.5);
  addBuilding(plan, rng, {
    tiers: [
      { ...base, y0: 0, y1: 46 },
      { ...waist, y0: 46, y1: 118 },
      { ...shaft, y0: 118, y1: 214 },
      { ...head, y0: 214, y1: 246 },
    ],
    style: 'deco',
    tint: [1.02, 0.95, 0.84],
    seed: 7,
    blankSides: false,
    lip: 1,
    crown: 'spire',
    shops: true,
    gap: { tier: 2, x0: HOME.x0, x1: HOME.x1, y1: HOME.ceiling },
  });
  plan.perch = { x: 0, y: 118, z: waist.z1 - 0.25, yaw: 0 };
}

// ---------------------------------------------------------------------------
// Landing pads
// ---------------------------------------------------------------------------

/** Half the width of a landing pad, and how far its deck stands above the roof. */
export const PAD = 6.4;
const DECK = 1.05;
/** Two steps on the pilot's side: how far out, and how much of the height is left to go. */
export const PAD_STEPS = [[0.4, 1 / 3], [0.8, 2 / 3]] as const;

/** Where a pad is wanted. The nearest roof with room for one gets it. */
const PADS: readonly (readonly [name: string, x: number, z: number, hue: number])[] = [
  // In plain sight from the terrace at home.
  ['Midtown', 112, -351, 0.05],
  ['Uptown west', -418, -804, 0.22],
  ['Uptown east', 416, -754, 0.38],
  ['West side', -482, -118, 0.55],
  ['Downtown', 331, 603, 0.72],
  ['Southern tip', -61, 986, 0.9],
];

/**
 * Clears a corner of six roofs and builds a pad there. Uses no random numbers and
 * runs last, so every other roof looks the same as it would without pads.
 */
function placePads(plan: CityPlan): void {
  const taken = new Set<Building>();
  for (const [name, x, z, hue] of PADS) {
    let best: Building | null = null;
    let least = Infinity;
    for (const b of plan.buildings) {
      const t = b.tiers[b.tiers.length - 1];
      if (b.crown !== 'none' || taken.has(b) || t.y1 < 40 || t.y1 > 125 || t.x1 - t.x0 < 19 || t.z1 - t.z0 < 19) continue;
      const [cx, cz] = [(t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2];
      const off = Math.hypot(cx - x, cz - z);
      if (off > least) continue;
      // Nothing taller close by, or there is no way in.
      let over = 0;
      for (const o of plan.buildings) {
        if (o === b) continue;
        for (const q of o.tiers) if (q.y1 > t.y1 + 1 && Math.hypot(Math.max(q.x0 - cx, 0, cx - q.x1), Math.max(q.z0 - cz, 0, cz - q.z1)) < 22) over = Math.max(over, q.y1 - t.y1);
      }
      if (off + over * 4 < least) [best, least] = [b, off + over * 4];
    }
    if (!best) continue;
    taken.add(best);
    const t = best.tiers[best.tiers.length - 1];
    const [w, l] = [t.x1 - t.x0, t.z1 - t.z0];
    const long = l > w;
    const slack = Math.max(0, Math.max(w, l) / 2 - PAD - 3);
    // Along the longer side, where the fewest things are in the way.
    let spot = { x: 0, z: 0 };
    let fewest = Infinity;
    for (const k of [0, -1, 1]) {
      const px = (t.x0 + t.x1) / 2 + (long ? 0 : k * slack);
      const pz = (t.z0 + t.z1) / 2 + (long ? k * slack : 0);
      const blocked = inTheWay(plan, px, pz, t.y1);
      const n = blocked.boxes.length + blocked.towers.length * 2;
      if (n < fewest) [spot, fewest] = [{ x: px, z: pz }, n];
    }
    const { boxes, towers } = inTheWay(plan, spot.x, spot.z, t.y1);
    plan.roofBoxes = plan.roofBoxes.filter((r) => !boxes.includes(r));
    plan.waterTowers = plan.waterTowers.filter((s) => !towers.includes(s));
    // Facing whichever way has the longer free run at take-off.
    const y = t.y1 + DECK;
    const ways = long ? [0, Math.PI] : [Math.PI / 2, -Math.PI / 2];
    const run = ways.map((way) => freeRun(plan, spot.x, y + 6, spot.z, way));
    plan.pads.push({ name, ...spot, y, roof: t.y1, turn: ways[run[1] > run[0] ? 1 : 0], scale: 1, hue });
  }
}

/** Metres until something wider than a rotor stands in the way. */
function freeRun(plan: CityPlan, x: number, y: number, z: number, way: number): number {
  const [dx, dz] = [Math.round(Math.sin(way)), Math.round(Math.cos(way))];
  let run = 600;
  for (const b of plan.buildings) {
    for (const t of b.tiers) {
      if (t.y1 < y || t.y0 > y) continue;
      const [near, far] = dx ? [dx > 0 ? t.x0 - x : x - t.x1, Math.max(t.z0 - z, z - t.z1)] : [dz > 0 ? t.z0 - z : z - t.z1, Math.max(t.x0 - x, x - t.x1)];
      if (near > 0 && far < 9) run = Math.min(run, near);
    }
  }
  return run;
}

function inTheWay(plan: CityPlan, x: number, z: number, roof: number): { boxes: RoofBox[]; towers: Spot[] } {
  const room = PAD + 1.1;
  return {
    boxes: plan.roofBoxes.filter((r) => r.y0 === roof && r.x1 > x - room && r.x0 < x + room && r.z1 > z - room && r.z0 < z + room),
    towers: plan.waterTowers.filter((s) => s.y === roof && Math.abs(s.x - x) < room + 2.6 && Math.abs(s.z - z) < room + 2.6),
  };
}

// ---------------------------------------------------------------------------
// Park and street furniture
// ---------------------------------------------------------------------------

function plantPark(plan: CityPlan, rng: Rng): void {
  const p = plan.park;
  for (let i = 0; i < 620; i++) {
    const x = rng.range(p.x0 + 5, p.x1 - 5);
    const z = rng.range(p.z0 + 5, p.z1 - 5);
    // Leave a long meadow open down the middle.
    const mx = (x - (p.x0 + p.x1) / 2) / 62;
    const mz = (z - (p.z0 + p.z1) / 2) / 120;
    if (mx * mx + mz * mz < 1 && rng.chance(0.93)) continue;
    // ...and room around the starting tower.
    if (Math.abs(x) < 36 && z > p.z1 - 64) continue;
    plan.trees.push({ x, y: 0.15, z, turn: rng.range(0, 6.28), scale: rng.range(1, 1.9), hue: rng.next() });
  }
}

function furnishStreets(plan: CityPlan, rng: Rng): void {
  const inPark = (c: number, r: number) => c >= PARK.c0 && c <= PARK.c1 && r >= PARK.r0 && r <= PARK.r1;

  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.columns; c++) {
      if (inPark(c, r)) continue;
      const s = blockRect(c, r);

      // Trees and lamps along the kerbs.
      for (let x = s.x0 + 10; x < s.x1 - 8; x += rng.range(11, 17)) {
        for (const z of [s.z0 + 1.1, s.z1 - 1.1]) {
          if (rng.chance(0.62)) plan.trees.push({ x: x + rng.range(-1, 1), y: 0.15, z, turn: rng.range(0, 6.28), scale: rng.range(0.6, 1), hue: rng.next() });
        }
      }
      // Fewer lamps in the side streets, and never where a tree already stands.
      for (const [off, z, turn] of [[31, s.z0 + 0.9, Math.PI / 2], [95, s.z0 + 0.9, Math.PI / 2], [50, s.z1 - 0.9, -Math.PI / 2]]) {
        for (const nudge of [0, 3, -3, 6, -6]) {
          const x = s.x0 + off + nudge;
          if (plan.trees.some((t) => Math.abs(t.z - z) < 2 && Math.abs(t.x - x) < 2.4)) continue;
          plan.lamps.push({ x, y: 0.15, z, turn, scale: 1, hue: 0 });
          break;
        }
      }
      for (const z of [s.z0 + 14, (s.z0 + s.z1) / 2, s.z1 - 14]) {
        plan.lamps.push({ x: s.x0 + 0.9, y: 0.15, z, turn: Math.PI, scale: 1, hue: 0 });
        plan.lamps.push({ x: s.x1 - 0.9, y: 0.15, z, turn: 0, scale: 1, hue: 0 });
      }
      plan.signals.push({ x: s.x0 + 0.8, y: 0.15, z: s.z0 + 0.8, turn: Math.PI, scale: 1, hue: rng.next() });
      plan.signals.push({ x: s.x1 - 0.8, y: 0.15, z: s.z1 - 0.8, turn: 0, scale: 1, hue: rng.next() });
    }
  }

  // Parked cars on the cross streets, traffic on the avenues.
  for (let r = 1; r < GRID.rows; r++) {
    const z = NORTH + r * GRID.pitchZ;
    for (let c = 0; c < GRID.columns; c++) {
      if (inPark(c, r) && inPark(c, r - 1)) continue;
      const x0 = WEST + c * GRID.pitchX + GRID.avenue / 2 + 9;
      const x1 = x0 + GRID.pitchX - GRID.avenue - 18;
      for (const side of [-1, 1]) {
        for (let x = x0; x < x1; x += rng.range(5.6, 9)) {
          if (rng.chance(0.55)) plan.cars.push({ x, y: 0, z: z + side * (GRID.street / 2 - 1.25), turn: Math.PI / 2, scale: 1, hue: rng.range(0.32, 1) });
        }
      }
    }
  }
  for (let c = 1; c < GRID.columns; c++) {
    const x = WEST + c * GRID.pitchX;
    for (let r = 0; r < GRID.rows; r++) {
      if (inPark(c, r) && inPark(c - 1, r)) continue;
      if (rng.chance(0.4)) {
        const z = NORTH + r * GRID.pitchZ + rng.range(10, GRID.pitchZ - 10);
        plan.vents.push({ x: x + rng.pick([-3.4, 0.1, 3.5]), y: 0, z, turn: 0, scale: rng.range(0.8, 1.3), hue: rng.next() });
      }
      const z0 = NORTH + r * GRID.pitchZ + GRID.street / 2 + 6;
      const z1 = z0 + GRID.pitchZ - GRID.street - 12;
      for (const lane of [-9.9, -5, -1.6, 1.8, 5.2, 9.9]) {
        const kerb = Math.abs(lane) > 9;
        for (let z = z0 + rng.range(0, 6); z < z1; z += rng.range(6, kerb ? 10 : 34)) {
          if (rng.chance(kerb ? 0.5 : 0.42)) (kerb ? plan.cars : plan.traffic).push({ x: x + lane, y: 0, z, turn: c % 2 ? 0 : Math.PI, scale: 1, hue: rng.next() });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Plan -> physics
// ---------------------------------------------------------------------------

/** Height of the kerb. */
export const KERB = 0.15;

/**
 * Stacks of [half-width, bottom, top] boxes, matching the models in props.ts.
 * The steps of a spire are low enough to climb.
 */
export const WATER_TOWER = { half: 1.9 };
const TANK = [[1.9, 0, 6.95], [1.1, 6.95, 7.7]];
const SPIRE = [[5.5, 0, 7], [4, 7, 13], [2.7, 13, 18], [2.05, 18, 21], [1.45, 21, 24], [0.9, 24, 27], [0.4, 27, 34], [0.2, 34, 45.5]];
const MAST = [[3, 0, 3.4], [0.36, 3.4, 12], [0.2, 12, 30.4]];

/** How far a building's cornice juts out over the street. */
export function cornice(b: Building): number {
  const height = b.tiers[b.tiers.length - 1].y1;
  const masonry = b.style === 'brick' || b.style === 'limestone' || b.style === 'deco';
  return masonry ? (height < 75 ? 0.55 : 0.28) : 0.06;
}

/** Whether the ground floor is a row of shop windows. */
export function hasShops(b: Building): boolean {
  return b.shops && b.style !== 'glass' && b.style !== 'steel' && b.style !== 'ribbon' && b.tiers[b.tiers.length - 1].y1 < 130;
}

/** The apartment's walls, window frames and furniture, in the shell of its tier. */
function buildHome(world: ColliderWorld, t: Tier): void {
  const { x0, x1, z0, z1, front, terrace, floor, ceiling } = HOME;
  const wall = (ax: number, az: number, bx: number, bz: number, y0 = terrace, y1 = ceiling) => world.addBox(ax, y0, az, bx, y1, bz, COVERED, 0, 0, t.y1);
  wall(t.x0, t.z0, x0, t.z1);
  wall(x1, t.z0, t.x1, t.z1);
  wall(x0, t.z0, x1, z0);
  // The window wall is solid but for the doorway.
  wall(x0, z1, DOORWAY.x0, front);
  wall(DOORWAY.x1, z1, x1, front);
  wall(DOORWAY.x0, z1, DOORWAY.x1, front, floor + WINDOWS[1].y1 - 0.65);
  world.addBox(x0, terrace - 1, z0, x1, floor, front, SMALL);
  for (const [ax, bx, d0, d1, top] of FURNITURE) world.addBox(ax, floor, inside(d1), bx, floor + top, inside(d0), SMALL);
  for (const [ax, bx, az, bz, top] of TERRACE) world.addBox(ax, terrace, az, bx, terrace + top, bz, SMALL);
  world.room = { x0, x1, z0, z1: front, y0: terrace - 0.5, y1: ceiling };
}

export function buildColliders(plan: CityPlan): ColliderWorld {
  const world = new ColliderWorld();
  for (const b of plan.buildings) {
    b.tiers.forEach((t, i) => {
      // The tier with the apartment starts above its ceiling; the rest is walls.
      const y0 = b.gap?.tier === i ? b.gap.y1 : t.y0;
      world.addBox(t.x0, y0, t.z0, t.x1, t.y1, t.z1, 0, b.lip, cornice(b));
      if (b.gap?.tier === i) buildHome(world, t);
    });
  }
  for (const r of plan.roofBoxes) world.addBox(r.x0, r.y0, r.z0, r.x1, r.y1, r.z1, PROP);
  for (const p of plan.pads) world.addBox(p.x - PAD, p.roof, p.z - PAD, p.x + PAD, p.y, p.z + PAD, PROP);
  for (const p of plan.pads) {
    // The pilot's side is -X for whoever stands on the pad facing the way it points.
    const [ox, oz] = [-Math.cos(p.turn), Math.sin(p.turn)];
    for (const [out, low] of PAD_STEPS) {
      const [cx, cz] = [p.x + ox * (PAD + out / 2), p.z + oz * (PAD + out / 2)];
      const [hx, hz] = Math.abs(ox) > 0.5 ? [out / 2, 1.2] : [1.2, out / 2];
      world.addBox(cx - hx, p.roof, cz - hz, cx + hx, p.y - (p.y - p.roof) * low, cz + hz, PROP);
    }
  }
  const stack = (s: Spot, boxes: number[][]) => {
    for (const [half, low, high] of boxes) {
      const h = half * s.scale;
      world.addBox(s.x - h, s.y + low * s.scale, s.z - h, s.x + h, s.y + high * s.scale, s.z + h, PROP);
    }
  };
  for (const t of plan.waterTowers) stack(t, TANK);
  for (const m of plan.masts) stack(m, m.hue > 0.5 ? SPIRE : MAST);
  for (const s of plan.slabs) world.addBox(s.x0, 0, s.z0, s.x1, KERB, s.z1, SMALL);
  world.addBox(plan.park.x0, 0, plan.park.z0, plan.park.x1, KERB, plan.park.z1, SMALL);
  world.parkedFrom = world.count;
  for (const c of plan.cars) {
    // Cars only ever point along one of the two axes.
    const across = Math.abs(Math.sin(c.turn)) > 0.5;
    const size = SHAPES[kindOf(c)];
    const hx = across ? size.l : size.w;
    const hz = across ? size.w : size.l;
    world.addBox(c.x - hx, 0, c.z - hz, c.x + hx, size.h, c.z + hz, SMALL);
  }
  world.build(LAND);
  return world;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

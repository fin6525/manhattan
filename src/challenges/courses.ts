import type { Kind } from '../cars/kinds';
import { Building, CityPlan, GRID, NORTH, PARK, WEST } from '../city/layout';
import { Rng } from '../city/rng';

/**
 * Draws up the challenges: pure data, new every time the game loads. Each way
 * of getting about has one of each style.
 *
 *   trial   one far-off finish and no rings on the way: find your own route
 *   run     rings from one part of town to another
 *   loop    rings round a few blocks and back to the start
 */
export type Mode = 'web' | 'car';
export type Style = 'trial' | 'run' | 'loop';
export type Medal = 'gold' | 'silver' | 'bronze';

export interface Ring {
  x: number;
  y: number;
  z: number;
  /** Which way you go through it. */
  yaw: number;
  r: number;
}

export interface Course {
  id: number;
  mode: Mode;
  style: Style;
  name: string;
  start: { x: number; y: number; z: number; yaw: number };
  /** In order. The last one is the finish. */
  rings: Ring[];
  /** Metres along the streets. */
  length: number;
  /** Seconds. Slower than bronze does not count. */
  times: Record<Medal, number>;
  /** The car you are lent if you turn up on foot. */
  lend: Kind;
}

export const STYLE_NAMES: Record<Style, string> = { trial: 'time trial', run: 'ring run', loop: 'loop' };
export const RADIUS = { web: 11, bend: 9.5, street: 8, car: 6.5, finish: { web: 12, car: 8 } };

/** A crossing: avenue number, street number. */
type Node = readonly [c: number, r: number];

const nodeX = (c: number) => WEST + c * GRID.pitchX;
const nodeZ = (r: number) => NORTH + r * GRID.pitchZ;
const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz);

/** The park swallows the middle avenue and the streets that would cross it. */
const isNode = ([c, r]: Node, mode: Mode): boolean => {
  // Webs need buildings on both sides, so they stay off the waterfront roads.
  const rim = mode === 'web' ? 1 : 0;
  if (c < rim || c > GRID.columns - rim || r < rim || r > GRID.rows - rim) return false;
  return !(c > PARK.c0 && c <= PARK.c1 && r > PARK.r0 && r <= PARK.r1);
};
/** Between two neighbouring crossings there is always a road, unless both are on the park's edge and it lies between. */
const isRoad = (a: Node, b: Node, mode: Mode): boolean => {
  if (!isNode(a, mode) || !isNode(b, mode)) return false;
  const inCols = (c: number) => c > PARK.c0 && c <= PARK.c1;
  // The middle avenue ends at the park's north and south sides.
  return !(a[0] === b[0] && inCols(a[0]) && Math.min(a[1], b[1]) >= PARK.r0 && Math.max(a[1], b[1]) <= PARK.r1 + 1);
};

const metres = (path: readonly Node[]) => path.slice(1).reduce((sum, [c, r], i) => sum + Math.abs(c - path[i][0]) * GRID.pitchX + Math.abs(r - path[i][1]) * GRID.pitchZ, 0);

/** A walk through the streets that never crosses itself. */
function wander(rng: Rng, from: Node, dir: Node, target: number, mode: Mode): Node[] | null {
  const path: Node[] = [from];
  const seen = new Set([from.join()]);
  let [dc, dr] = dir;
  // How far to go before the next bend.
  let straight = mode === 'web' ? 2 : 1;
  while (metres(path) < target) {
    const [c, r] = path[path.length - 1];
    const turns: Node[] = [[dr, dc], [-dr, -dc]];
    if (rng.chance(0.5)) turns.reverse();
    const wants: Node[] = straight > 0 || rng.chance(dr !== 0 ? 0.5 : 0.3) ? [[dc, dr], ...turns] : [...turns, [dc, dr]];
    const next = wants.find(([a, b]) => isRoad([c, r], [c + a, r + b], mode) && !seen.has(`${c + a},${r + b}`));
    if (!next) return null;
    if (next[0] !== dc || next[1] !== dr) straight = next[1] !== 0 ? (mode === 'web' ? 2 : 1) : 0;
    else straight--;
    [dc, dr] = next;
    path.push([c + dc, r + dr]);
    seen.add(path[path.length - 1].join());
  }
  return path;
}

/** A block-shaped loop, sometimes with a corner bitten out of it. */
function round(rng: Rng, from: Node, dir: Node, mode: Mode): Node[] | null {
  const long = rng.int(1, 2);
  const tall = rng.int(3, 5);
  const bite: Node = long > 1 && rng.chance(0.65) ? [1, rng.int(1, tall - 2)] : [0, 0];
  const side = rng.chance(0.5) ? 1 : -1;
  // Corners of the loop with `u` along the first road and `v` to one side of it.
  const [lu, lv] = dir[1] !== 0 ? [tall, long] : [long, tall];
  const [bu, bv] = dir[1] !== 0 ? [bite[1], bite[0]] : [bite[0], bite[1]];
  const corners: Node[] = bite[0] ? [[0, 0], [lu, 0], [lu, lv - bv], [lu - bu, lv - bv], [lu - bu, lv], [0, lv], [0, 0]] : [[0, 0], [lu, 0], [lu, lv], [0, lv], [0, 0]];
  const at = ([u, v]: Node): Node => (dir[1] !== 0 ? [from[0] + v * side, from[1] + u * dir[1]] : [from[0] + u * dir[0], from[1] + v * side]);
  const path: Node[] = [from];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [at(corners[i - 1]), at(corners[i])];
    const steps = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    for (let s = 1; s <= steps; s++) {
      const n: Node = [a[0] + (Math.sign(b[0] - a[0]) * s), a[1] + (Math.sign(b[1] - a[1]) * s)];
      if (!isRoad(path[path.length - 1], n, mode)) return null;
      path.push(n);
    }
  }
  return path;
}

/** Heights of the walls round a spot: a ring hangs between them, never above. */
function wallsNear(plan: CityPlan, x: number, z: number): number {
  const heights: number[] = [];
  for (const b of plan.buildings) {
    const t = b.tiers[0];
    const d = Math.hypot(Math.max(t.x0 - x, 0, x - t.x1), Math.max(t.z0 - z, 0, z - t.z1));
    if (d < 45) heights.push(b.tiers[b.tiers.length - 1].y1);
  }
  heights.sort((a, b) => a - b);
  return heights.length ? heights[Math.floor(heights.length * 0.55)] : 20;
}

/** Rings along a path: one at every bend and more on long straights. */
function hang(rng: Rng, plan: CityPlan, path: readonly Node[], mode: Mode, skip: number, end: { x: number; z: number } | null): Ring[] {
  const rings: Ring[] = [];
  let since = -skip;
  const gap = mode === 'web' ? 118 : 140;
  let height = 0;
  const put = (x: number, z: number, dx: number, dz: number, bend: boolean, last: boolean) => {
    const r = last ? RADIUS.finish[mode] : mode === 'web' && bend ? RADIUS.bend : mode === 'web' && dx !== 0 ? RADIUS.street : RADIUS[mode];
    let y = r * 0.62;
    if (mode === 'web') {
      const want = Math.min(50, Math.max(24, wallsNear(plan, x, z) * 0.85 + 5)) + rng.range(-6, 7);
      // A steady climb or drop from ring to ring, lower where you have to turn.
      height = height ? Math.min(height + 11, Math.max(height - 13, want)) : want;
      if (bend) height = Math.min(height, 36);
      y = Math.max(r + 3, height);
    } else if (!bend && !last) {
      // Off the middle now and then, so a straight is not just a straight.
      const off = rng.range(-1, 1) * (dz !== 0 ? 5.5 : 0.6);
      x += dz !== 0 ? off : 0;
      z += dx !== 0 ? off : 0;
    }
    rings.push({ x, y, z, yaw: yawOf(dx, dz), r });
    since = 0;
  };
  for (let i = 1; i < path.length; i++) {
    const [[ac, ar], [bc, br]] = [path[i - 1], path[i]];
    const [ax, az, bx, bz] = [nodeX(ac), nodeZ(ar), nodeX(bc), nodeZ(br)];
    const long = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
    const last = i === path.length - 1;
    if (since + long / 2 > gap) put((ax + bx) / 2, (az + bz) / 2, dx, dz, false, false), (since = long / 2);
    else since += long;
    if (last) {
      if (!end) put(bx, bz, dx, dz, false, true);
      continue;
    }
    const [nc, nr] = path[i + 1];
    const [ex, ez] = [Math.sign(nc - bc), Math.sign(nr - br)];
    if (ex !== dx || ez !== dz) put(bx, bz, dx + ex, dz + ez, true, false);
  }
  if (end) {
    const [[ac, ar], [bc, br]] = path.slice(-2);
    put(end.x, end.z, Math.sign(bc - ac), Math.sign(br - ar), false, true);
  }
  return rings;
}

/** A clear bit of roof beside the first road, to jump from. */
function ledge(plan: CityPlan, x: number, z: number, dz: number): { x: number; y: number; z: number } | null {
  const free = (px: number, pz: number, b: Building) =>
    !plan.roofBoxes.some((q) => px > q.x0 - 2.5 && px < q.x1 + 2.5 && pz > q.z0 - 2.5 && pz < q.z1 + 2.5) &&
    !plan.waterTowers.some((s) => Math.hypot(s.x - px, s.z - pz) < 5) &&
    !plan.pads.some((s) => Math.hypot(s.x - px, s.z - pz) < 13) && b.crown === 'none';
  let best: { x: number; y: number; z: number } | null = null;
  let score = -1;
  for (const b of plan.buildings) {
    const top = b.tiers[b.tiers.length - 1];
    if (top.y1 < 24 || top.y1 > 95 || top.x1 - top.x0 < 9 || top.z1 - top.z0 < 9) continue;
    const left = top.x1 < x;
    const px = left ? top.x1 - 2.4 : top.x0 + 2.4;
    const off = Math.abs(px - x);
    const pz = (top.z0 + top.z1) / 2;
    if (off > 27 || Math.abs(pz - z) > 42 || !free(px, pz, b)) continue;
    const s = 1 - Math.abs(top.y1 - 48) / 90 - off / 90 - Math.max(0, (pz - z) * dz) / 150;
    if (s > score) [best, score] = [{ x: px, y: top.y1, z: pz }, s];
  }
  return best;
}

/** Seconds for each medal. Worked out from how fast a scripted player gets round. */
function timesFor(mode: Mode, style: Style, length: number, rings: readonly Ring[]): Record<Medal, number> {
  let bends = 0;
  for (const g of rings) bends += Math.abs(Math.sin(2 * g.yaw)) > 0.5 ? 1 : 0;
  if (style === 'trial') bends = mode === 'web' ? 1 : 2;
  const gold = mode === 'web' ? 4 + length / 25 + bends * 1.6 : 6 + length / 21 + bends * 1.6;
  const whole = (s: number) => Math.ceil(s);
  return { gold: whole(gold), silver: whole(gold * 1.3 + 2), bronze: whole(gold * 2.1 + 10) };
}

interface Area {
  name: string;
  c: [number, number];
  r: [number, number];
}
/** The first is around home, so there is always something close by. */
const AREAS: Area[] = [
  { name: 'Midtown', c: [3, 7], r: [8, 12] },
  { name: 'Uptown', c: [1, 9], r: [1, 6] },
  { name: 'Downtown', c: [2, 8], r: [17, 24] },
];

function draw(rng: Rng, plan: CityPlan, mode: Mode, style: Style, area: Area): Omit<Course, 'id'> | null {
  const from: Node = [rng.int(...area.c), rng.int(...area.r)];
  const way = rng.chance(0.5) ? 1 : -1;
  // Webs begin on a roof over an avenue, cars on a quiet side street.
  const dir: Node = mode === 'web' ? [0, way] : [way, 0];
  if (!isNode(from, mode)) return null;
  const lend: Kind = rng.pick(['coupe', 'coupe', 'saloon'] as const);
  const base = { mode, style, name: `${area.name} ${STYLE_NAMES[style]}`, lend };

  if (style === 'trial') {
    const goal: Node = [rng.int(mode === 'web' ? 1 : 0, mode === 'web' ? 9 : 10), rng.int(1, 25)];
    if (!isNode(goal, mode)) return null;
    const [w, h] = [Math.abs(goal[0] - from[0]) * GRID.pitchX, Math.abs(goal[1] - from[1]) * GRID.pitchZ];
    const length = w + h;
    if (length < (mode === 'web' ? 700 : 1000) || length > (mode === 'web' ? 1050 : 1500) || w < 140 || h < 200) return null;
    // The cross streets are narrow for swinging: two blocks along one are enough.
    if (mode === 'web' && w > 310) return null;
    const heading = Math.sign(goal[1] - from[1]);
    const x = nodeX(goal[0]);
    const z = nodeZ(goal[1]);
    const start = begin(plan, mode, from, mode === 'web' ? [0, heading] : [Math.sign(goal[0] - from[0]), 0]);
    if (!start) return null;
    const rings: Ring[] = [{ x, z, y: mode === 'web' ? Math.min(44, Math.max(24, wallsNear(plan, x, z) * 0.8)) : RADIUS.finish.car * 0.62, yaw: yawOf(goal[0] - from[0], goal[1] - from[1]), r: RADIUS.finish[mode] }];
    return { ...base, start, rings, length, times: timesFor(mode, style, length, rings) };
  }

  const path = style === 'loop' ? round(rng, from, dir, mode) : wander(rng, from, dir, mode === 'web' ? rng.range(720, 950) : rng.range(1050, 1500), mode);
  if (!path) return null;
  const length = metres(path);
  if (style === 'loop' && (length < 700 || length > 1500)) return null;
  const start = begin(plan, mode, from, dir);
  if (!start) return null;
  // A car loop ends where it began; a web one in the air beside its roof.
  const end = style === 'loop' ? (mode === 'car' ? { x: start.x, z: start.z } : { x: nodeX(from[0]), z: nodeZ(from[1]) }) : null;
  const rings = hang(rng, plan, path, mode, mode === 'web' ? 0 : 45, end);
  if (rings.length < 5 || rings.length > 14) return null;
  return { ...base, start, rings, length, times: timesFor(mode, style, length, rings) };
}

function begin(plan: CityPlan, mode: Mode, [c, r]: Node, [dc, dr]: Node): Course['start'] | null {
  const [x, z] = [nodeX(c), nodeZ(r)];
  if (mode === 'car') {
    if (!isRoad([c, r], [c + dc, r], mode)) return null;
    return { x: x + dc * 38, y: 0, z, yaw: yawOf(dc, 0) };
  }
  const roof = ledge(plan, x, z, dr);
  return roof && { ...roof, yaw: yawOf(0, dr) };
}

const apart = (a: Course['start'], b: Course['start']) => Math.hypot(a.x - b.x, a.z - b.z);

/** Six new challenges. The same number always gives the same six. */
export function drawCourses(plan: CityPlan, seed: number): Course[] {
  const rng = new Rng(seed);
  const shuffled = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const courses: Course[] = [];
  for (const mode of ['web', 'car'] as const) {
    const styles = shuffled(['trial', 'run', 'loop'] as const);
    AREAS.forEach((area, i) => {
      for (let tries = 0; tries < 4000; tries++) {
        const c = draw(rng, plan, mode, styles[i], area);
        if (!c || courses.some((o) => apart(o.start, c.start) < 180)) continue;
        courses.push({ id: courses.length, ...c });
        return;
      }
    });
  }
  return courses;
}

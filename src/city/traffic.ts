import { SHAPES, kindOf } from '../cars/kinds';
import { MovingBoxes } from '../physics/colliders';
import { GRID, NORTH, PARK, Spot, WEST } from './layout';

/** Metres over which a car fades in or out at the ends of its lane. */
export const LANE_FADE = 7;

/** Something in the way that is not one of ours: the player, or a car knocked loose. */
export interface Obstacle {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Speed along Z. */
  vz: number;
}

interface Lane {
  x: number;
  /** 1 = driving south, towards +Z. */
  dir: number;
  /** World Z where the lane begins. */
  from: number;
  length: number;
  /** Cars in it, in driving order. */
  cars: number[];
  /** Obstacles in it this moment: near end, and speed along the lane. */
  blocks: { at: number; v: number }[];
}

/**
 * Cars driving down the avenues. Each keeps its distance from whatever is
 * ahead, brakes for things in the road, and queues behind a crash. At the end
 * of its lane a car goes back to the start.
 */
export class Traffic implements MovingBoxes {
  readonly count: number;
  readonly boxes: Float64Array;
  /** Along Z, with sign. */
  readonly speeds: Float64Array;
  readonly tallest = 2.2;
  /** Per car, for the shader: metres driven past its spot in the plan, and size (0 = hidden). */
  readonly drive: Float32Array;
  /** Cars that have been taken out of the traffic. */
  readonly gone: Uint8Array;
  /** Drivers who have lost patience since the last look. */
  readonly horns: number[] = [];
  time = 0;

  private readonly lanes: Lane[] = [];
  private readonly laneOf: Int16Array;
  private readonly at: Float64Array;
  private readonly pace: Float64Array;
  private readonly wish: Float64Array;
  private readonly wait: Float64Array;
  private readonly start: Float64Array;

  constructor(readonly spots: Spot[]) {
    const n = (this.count = spots.length);
    this.boxes = new Float64Array(n * 6);
    this.speeds = new Float64Array(n);
    this.drive = new Float32Array(n * 2);
    this.gone = new Uint8Array(n);
    this.laneOf = new Int16Array(n);
    this.at = new Float64Array(n);
    this.pace = new Float64Array(n);
    this.wish = new Float64Array(n);
    this.wait = new Float64Array(n);
    this.start = new Float64Array(n);

    const known = new Map<string, number>();
    spots.forEach((s, i) => {
      const avenue = Math.round((s.x - WEST) / GRID.pitchX);
      const lane = s.x - (WEST + avenue * GRID.pitchX);
      let z0 = NORTH;
      let z1 = -NORTH;
      // The middle avenue is cut in two by the park.
      if (avenue > PARK.c0 && avenue <= PARK.c1) {
        if (s.z > NORTH + PARK.r1 * GRID.pitchZ) z0 = NORTH + (PARK.r1 + 1) * GRID.pitchZ;
        else z1 = NORTH + PARK.r0 * GRID.pitchZ;
      }
      const dir = Math.cos(s.turn) > 0 ? 1 : -1;
      const key = `${avenue},${Math.round(lane * 10)},${z0}`;
      let l = known.get(key);
      if (l === undefined) {
        l = this.lanes.length;
        known.set(key, l);
        this.lanes.push({ x: s.x, dir, from: dir > 0 ? z0 : z1, length: z1 - z0, cars: [], blocks: [] });
      }
      this.laneOf[i] = l;
      this.lanes[l].cars.push(i);
      this.at[i] = this.start[i] = (s.z - this.lanes[l].from) * dir;
      this.wish[i] = 9.5 + ((avenue * 7 + Math.round(lane * 3) + 60) % 5) * 1.1 + (s.hue * 13) % 1;
      this.pace[i] = this.wish[i];
      const { w, h } = SHAPES[kindOf(s)];
      this.boxes.set([s.x - w, 0, 0, s.x + w, h, 0], i * 6);
    });
    // Let them find their distances before anyone looks.
    for (let k = 0; k < 200; k++) this.advance(0.1);
    this.horns.length = 0;
  }

  /** World Z of a car right now. */
  z(i: number): number {
    const l = this.lanes[this.laneOf[i]];
    return l.from + this.at[i] * l.dir;
  }

  /** Tells the drivers what else is in the road. Call before `advance`. */
  watchFor(things: readonly Obstacle[]): void {
    for (const l of this.lanes) {
      l.blocks.length = 0;
      for (const o of things) {
        if (o.x1 < l.x - 1.05 || o.x0 > l.x + 1.05) continue;
        const near = ((l.dir > 0 ? o.z0 : o.z1) - l.from) * l.dir;
        const far = ((l.dir > 0 ? o.z1 : o.z0) - l.from) * l.dir;
        if (far < 0 || near > l.length) continue;
        l.blocks.push({ at: near, v: o.vz * l.dir });
      }
    }
  }

  advance(dt: number): void {
    this.time += dt;
    for (const l of this.lanes) {
      const { cars } = l;
      // Nearly in order already: only a car that went back to the start moves far.
      for (let k = 1; k < cars.length; k++) {
        const c = cars[k];
        let j = k - 1;
        while (j >= 0 && this.at[cars[j]] > this.at[c]) {
          cars[j + 1] = cars[j];
          j--;
        }
        cars[j + 1] = c;
      }
      for (let k = cars.length - 1; k >= 0; k--) {
        const i = cars[k];
        if (this.gone[i]) continue;
        const half = SHAPES[kindOf(this.spots[i])].l;
        const v = this.pace[i];
        // The next car ahead, round the loop if need be.
        let gap = 400;
        let ahead = this.wish[i];
        for (let n = 1; n < cars.length; n++) {
          const j = cars[(k + n) % cars.length];
          if (this.gone[j]) continue;
          let d = this.at[j] - this.at[i];
          if (d <= 0) d += l.length;
          gap = d - half - SHAPES[kindOf(this.spots[j])].l;
          ahead = this.pace[j];
          break;
        }
        let blocked = false;
        for (const b of l.blocks) {
          const d = b.at - this.at[i] - half;
          if (d < -half || d > gap) continue;
          gap = d;
          ahead = Math.max(0, b.v);
          blocked = true;
        }
        // Following another car: ease towards a gap that grows with speed.
        const want = 2.2 + Math.max(0, v * 0.95 + (v * (v - ahead)) / 7.6);
        const ease = 2.4 * (1 - Math.pow(v / this.wish[i], 4) - (want / Math.max(gap, 0.4)) ** 2);
        this.pace[i] = Math.max(0, v + Math.max(-12, ease) * dt);
        this.at[i] += this.pace[i] * dt;
        if (this.at[i] >= l.length) this.at[i] -= l.length;
        this.wait[i] = blocked && this.pace[i] < 0.5 ? this.wait[i] + dt : 0;
        if (this.wait[i] > 2.4 + this.spots[i].hue * 5) {
          this.wait[i] = -2 - this.spots[i].hue * 6;
          this.horns.push(i);
        }
      }
    }
    for (let i = 0; i < this.count; i++) this.place(i);
  }

  private place(i: number): void {
    const l = this.lanes[this.laneOf[i]];
    const z = this.z(i);
    const half = SHAPES[kindOf(this.spots[i])].l;
    const edge = Math.min(1, Math.max(0, Math.min(this.at[i], l.length - this.at[i]) / LANE_FADE));
    const size = this.gone[i] ? 0 : edge * edge * (3 - 2 * edge);
    this.drive[i * 2] = this.at[i] - this.start[i];
    this.drive[i * 2 + 1] = size;
    this.speeds[i] = this.gone[i] ? 0 : this.pace[i] * l.dir;
    // Half-faded cars can be walked through; hidden ones are nowhere.
    const solid = size > 0.6 ? 0 : 1e6;
    this.boxes[i * 6 + 2] = z - half + solid;
    this.boxes[i * 6 + 5] = z + half + solid;
  }

  /** Takes a car out of the traffic, because it has become a loose one. */
  take(i: number): void {
    this.gone[i] = 1;
    this.place(i);
  }

  /** Lets a car drive again, from the start of its lane. False while there is no room. */
  giveBack(i: number): boolean {
    const l = this.lanes[this.laneOf[i]];
    for (const j of l.cars) if (!this.gone[j] && (this.at[j] < 16 || this.at[j] > l.length - 14)) return false;
    this.gone[i] = 0;
    this.at[i] = 0;
    this.pace[i] = this.wish[i];
    this.wait[i] = 0;
    this.place(i);
    return true;
  }
}

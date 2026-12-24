import { Vector3 } from 'three';

/**
 * What a box is. Buildings hold webs; props (roof huts, water towers) only block
 * the way; small things (cars) also let the camera see through them. The values
 * are bits, so a ray can skip any mix of them.
 */
export const BUILDING = 0;
export const PROP = 1;
export const SMALL = 2;
/**
 * A stretch of building wall with more building on top of it. Climbable, but it
 * has no roof of its own to stand on or web to.
 */
export const COVERED = 4;
/** Skip mask for rays that only care about buildings. */
export const NOT_BUILDINGS = PROP | SMALL;

export interface RayHit {
  distance: number;
  point: Vector3;
  normal: Vector3;
  box: number;
}

export function makeRayHit(): RayHit {
  return { distance: 0, point: new Vector3(), normal: new Vector3(), box: -1 };
}

/** Boxes that move, such as traffic. Checked one by one, and only near the street. */
export interface MovingBoxes {
  readonly count: number;
  /** Six numbers each, in the same order as the city's own boxes. */
  readonly boxes: Float64Array;
  /** Speed along Z of each, in m/s. */
  readonly speeds: Float64Array;
  /** Nothing in here is taller than this. */
  readonly tallest: number;
}

/** Boxes at any angle, that go wherever they are pushed. */
export interface LooseBodies {
  /** Which one the last test ended on, or -1. */
  hitBody: number;
  /** Highest top under a spot, seen from `fromY`, or -Infinity. */
  topAt(x: number, z: number, fromY: number, margin: number): number;
  /** Pushes a standing circle out. Returns how deep it was, writing `normal` and the top. */
  push(pos: Vector3, radius: number, yLow: number, yHigh: number, normal: Vector3, topOut: { y: number }): number;
  /** How fast it moves at a spot. */
  carry(body: number, at: Vector3, out: Vector3): Vector3;
}

const CELL = 30;
/** Boxes are filed slightly oversized so that inflated ray tests stay correct. */
const FILE_MARGIN = 1;

const bodyNormal = new Vector3();
const bodyTop = { y: 0 };

/**
 * The whole city as axis-aligned boxes in a flat uniform grid.
 *
 * Nothing in the city overhangs, which keeps collision simple and robust:
 * walls are a circle-against-rectangle test seen from above, and floors are a
 * height lookup. There is no physics engine to fight with.
 */
export class ColliderWorld {
  /** Street level is 0; outside the shoreline the floor is the river. */
  readonly waterLevel = -3;

  readonly data: number[] = [];
  readonly flags: number[] = [];
  readonly lips: number[] = [];
  private rims: number[] = [];
  /** Where the wall above a box ends: its own top, except for covered walls. */
  private roofs: number[] = [];

  /** The one place with a ceiling. */
  room: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number } | null = null;
  /** Boxes from this one on, `parked` of them, are the parked cars, in plan order. */
  parkedFrom = 0;

  movers: MovingBoxes | null = null;
  /** Cars that have been knocked loose or driven off. */
  bodies: LooseBodies | null = null;
  /** Which moving box the last floor or wall test ended on, or -1. */
  floorMover = -1;
  wallMover = -1;
  /** The same for loose cars. */
  floorBody = -1;
  wallBody = -1;

  private originX = 0;
  private originZ = 0;
  private nx = 0;
  private nz = 0;
  private cellStart = new Int32Array(0);
  private cellItems = new Int32Array(0);
  private stamps = new Int32Array(0);
  private stamp = 0;

  /** Everything inside this rectangle is dry land. */
  private land = { x0: -1, x1: 1, z0: -1, z1: 1 };

  get count(): number {
    return this.flags.length;
  }

  /** `lip` is the height of the parapet around the top of the box, `rim` how far it juts out. */
  addBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, flag = BUILDING, lip = 0, rim = 0, roof = y1): number {
    this.data.push(x0, y0, z0, x1, y1, z1);
    this.flags.push(flag);
    this.lips.push(lip);
    this.rims.push(rim);
    this.roofs.push(roof);
    return this.flags.length - 1;
  }

  /** Call once, after the last addBox. */
  build(land: { x0: number; x1: number; z0: number; z1: number }): void {
    this.land = land;
    this.originX = land.x0 - CELL;
    this.originZ = land.z0 - CELL;
    this.nx = Math.ceil((land.x1 - land.x0) / CELL) + 2;
    this.nz = Math.ceil((land.z1 - land.z0) / CELL) + 2;

    const counts = new Int32Array(this.nx * this.nz + 1);
    const visit = (cb: (cell: number, box: number) => void) => {
      for (let b = 0; b < this.count; b++) {
        const i = b * 6;
        const cx0 = this.cellX(this.data[i] - FILE_MARGIN);
        const cx1 = this.cellX(this.data[i + 3] + FILE_MARGIN);
        const cz0 = this.cellZ(this.data[i + 2] - FILE_MARGIN);
        const cz1 = this.cellZ(this.data[i + 5] + FILE_MARGIN);
        for (let z = cz0; z <= cz1; z++) for (let x = cx0; x <= cx1; x++) cb(z * this.nx + x, b);
      }
    };
    visit((cell) => counts[cell + 1]++);
    for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
    this.cellStart = counts.slice();
    this.cellItems = new Int32Array(counts[counts.length - 1]);
    const fill = counts.slice();
    visit((cell, box) => {
      this.cellItems[fill[cell]++] = box;
    });
    this.stamps = new Int32Array(this.count);
  }

  private cellX(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.originX) / CELL)));
  }

  private cellZ(z: number): number {
    return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.originZ) / CELL)));
  }

  isLand(x: number, z: number): boolean {
    return x > this.land.x0 && x < this.land.x1 && z > this.land.z0 && z < this.land.z1;
  }

  /** Reads box `b` into a reusable six-number array: x0 y0 z0 x1 y1 z1. */
  readBox(b: number, out: Float64Array): void {
    const i = b * 6;
    for (let k = 0; k < 6; k++) out[k] = this.data[i + k];
  }

  topOf(b: number): number {
    return this.roofs[b];
  }

  /** Takes a box out of the world, or puts it back. For parked cars that drive off. */
  setSolid(b: number, solid: boolean): void {
    const i = b * 6;
    // Sinking it far below the street keeps every other test as it is.
    const sunk = this.data[i + 1] < -500;
    if (solid === !sunk) return;
    const by = solid ? 1000 : -1000;
    this.data[i + 1] += by;
    this.data[i + 4] += by;
  }

  /** True inside the apartment. */
  isIndoors(x: number, y: number, z: number): boolean {
    const r = this.room;
    return r !== null && x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1 && y > r.y0 && y < r.y1;
  }

  /** Lowest underside above a head at `y`, or Infinity in the open. */
  ceilingAt(x: number, z: number, y: number): number {
    const r = this.room;
    // Only the apartment has one, so everywhere else this costs nothing.
    if (!r || x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1 + 0.3 || y < r.y0 || y > r.y1 + 0.5) return Infinity;
    let low = Infinity;
    this.forEachNear(x, z, 0.1, (b) => {
      const d = this.data;
      const i = b * 6;
      if (x > d[i] && x < d[i + 3] && z > d[i + 2] && z < d[i + 5] && d[i + 1] >= y && d[i + 1] < low) low = d[i + 1];
    });
    return low;
  }

  /** How far the cornice of a box juts out. */
  rimOf(b: number): number {
    return this.rims[b];
  }

  isBuilding(b: number): boolean {
    return this.flags[b] === BUILDING;
  }

  /** Visits every box whose grid cells touch the square around (x, z), once each. */
  forEachNear(x: number, z: number, radius: number, cb: (box: number) => void): void {
    const stamp = ++this.stamp;
    const cx0 = this.cellX(x - radius);
    const cx1 = this.cellX(x + radius);
    const cz0 = this.cellZ(z - radius);
    const cz1 = this.cellZ(z + radius);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = cz * this.nx + cx;
        for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) {
          const b = this.cellItems[k];
          if (this.stamps[b] === stamp) continue;
          this.stamps[b] = stamp;
          cb(b);
        }
      }
    }
  }

  /**
   * Nearest box along a ray. `dir` must be unit length. `inflate` grows every
   * box, which turns the ray into a cheap thick ray (used by the camera). Boxes
   * whose flags are in `skip` are ignored.
   */
  raycast(origin: Vector3, dir: Vector3, maxDist: number, hit: RayHit | null, inflate = 0, skip = 0): boolean {
    const stamp = ++this.stamp;
    let best = maxDist;
    let bestBox = -1;
    let bestAxis = 0;

    let cx = Math.floor((origin.x - this.originX) / CELL);
    let cz = Math.floor((origin.z - this.originZ) / CELL);
    const stepX = dir.x > 0 ? 1 : -1;
    const stepZ = dir.z > 0 ? 1 : -1;
    const deltaX = Math.abs(dir.x) > 1e-9 ? CELL / Math.abs(dir.x) : Infinity;
    const deltaZ = Math.abs(dir.z) > 1e-9 ? CELL / Math.abs(dir.z) : Infinity;
    let nextX = deltaX === Infinity ? Infinity : ((cx + (stepX > 0 ? 1 : 0)) * CELL + this.originX - origin.x) / dir.x;
    let nextZ = deltaZ === Infinity ? Infinity : ((cz + (stepZ > 0 ? 1 : 0)) * CELL + this.originZ - origin.z) / dir.z;
    let entered = 0;

    while (entered <= best) {
      if (cx >= 0 && cx < this.nx && cz >= 0 && cz < this.nz) {
        const cell = cz * this.nx + cx;
        for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) {
          const b = this.cellItems[k];
          if (this.stamps[b] === stamp) continue;
          this.stamps[b] = stamp;
          if (this.flags[b] & skip) continue;

          // Slab test, remembering which axis we came in through.
          const i = b * 6;
          let tIn = -Infinity;
          let tOut = Infinity;
          let axis = 0;
          let miss = false;
          for (let a = 0; a < 3; a++) {
            const o = a === 0 ? origin.x : a === 1 ? origin.y : origin.z;
            const d = a === 0 ? dir.x : a === 1 ? dir.y : dir.z;
            const lo = this.data[i + a] - inflate;
            const hi = this.data[i + a + 3] + inflate;
            if (Math.abs(d) < 1e-9) {
              if (o < lo || o > hi) {
                miss = true;
                break;
              }
              continue;
            }
            let t0 = (lo - o) / d;
            let t1 = (hi - o) / d;
            if (t0 > t1) {
              const swap = t0;
              t0 = t1;
              t1 = swap;
            }
            if (t0 > tIn) {
              tIn = t0;
              axis = a;
            }
            if (t1 < tOut) tOut = t1;
          }
          // tIn < 0 means the ray starts inside this box: ignore it.
          if (miss || tIn > tOut || tIn < 0 || tIn >= best) continue;
          best = tIn;
          bestBox = b;
          bestAxis = axis;
        }
      } else if (
        (cx < 0 && stepX < 0) ||
        (cx >= this.nx && stepX > 0) ||
        (cz < 0 && stepZ < 0) ||
        (cz >= this.nz && stepZ > 0)
      ) {
        break;
      }
      if (nextX < nextZ) {
        entered = nextX;
        nextX += deltaX;
        cx += stepX;
      } else {
        entered = nextZ;
        nextZ += deltaZ;
        cz += stepZ;
      }
      if (entered === Infinity) break;
    }

    if (bestBox < 0) return false;
    if (hit) {
      hit.distance = best;
      hit.box = bestBox;
      hit.point.copy(origin).addScaledVector(dir, best);
      hit.normal.set(0, 0, 0);
      const d = bestAxis === 0 ? dir.x : bestAxis === 1 ? dir.y : dir.z;
      hit.normal.setComponent(bestAxis, d > 0 ? -1 : 1);
    }
    return true;
  }

  /**
   * Height of the surface you would stand on at (x, z), looking down from
   * `fromY`. Includes parapets, so a roof edge is a perch slightly above the
   * roof itself. `lipReach` is how far above `fromY` a parapet may be and still
   * count: it is what stops anyone sinking through a roof edge.
   */
  groundAt(x: number, z: number, fromY: number, margin = 0.2, lipReach = 0): number {
    let ground = this.isLand(x, z) ? 0 : this.waterLevel;
    this.floorMover = this.floorBody = -1;
    this.forEachNear(x, z, Math.max(margin, FILE_MARGIN), (b) => {
      const i = b * 6;
      const d = this.data;
      const inX = Math.min(x - d[i], d[i + 3] - x);
      const inZ = Math.min(z - d[i + 2], d[i + 5] - z);
      const edge = Math.min(inX, inZ);
      if (this.flags[b] === COVERED) return;
      const lip = this.lips[b];
      if (edge < -Math.max(margin, this.rims[b])) return;
      let top = d[i + 4];
      if (top > fromY) return;
      // Over the parapet, unless it is out of reach: then the roof beside it.
      if (lip > 0 && edge < 0.5) {
        if (top + lip <= fromY + lipReach) top += lip;
        else if (edge < 0) return;
      }
      if (top > ground) ground = top;
    });
    const m = this.movers;
    if (m && fromY < m.tallest + 2) {
      for (let k = 0, i = 0; k < m.count; k++, i += 6) {
        const d = m.boxes;
        if (z < d[i + 2] - margin || z > d[i + 5] + margin || x < d[i] - margin || x > d[i + 3] + margin) continue;
        if (d[i + 4] <= fromY && d[i + 4] > ground) {
          ground = d[i + 4];
          this.floorMover = k;
        }
      }
    }
    if (this.bodies) {
      const top = this.bodies.topAt(x, z, fromY, margin);
      if (top > ground) {
        ground = top;
        this.floorMover = -1;
        this.floorBody = this.bodies.hitBody;
      }
    }
    return ground;
  }

  /**
   * Pushes a standing circle out of every wall between `yLow` and `yHigh`.
   * Writes the strongest contact normal and returns how many walls touched.
   */
  pushOutOfWalls(pos: Vector3, radius: number, yLow: number, yHigh: number, normal: Vector3, topOut: { y: number }): number {
    let contacts = 0;
    let deepest = 0;
    this.wallMover = this.wallBody = -1;
    const test = (d: ArrayLike<number>, i: number, mover: number, roof: number) => {
      if (d[i + 4] <= yLow || d[i + 1] >= yHigh) return;
      const qx = Math.min(d[i + 3], Math.max(d[i], pos.x));
      const qz = Math.min(d[i + 5], Math.max(d[i + 2], pos.z));
      let nx = pos.x - qx;
      let nz = pos.z - qz;
      let depth: number;
      const dist = Math.hypot(nx, nz);
      if (dist > radius) return;
      if (dist > 1e-6) {
        nx /= dist;
        nz /= dist;
        depth = radius - dist;
      } else {
        // The centre is inside: leave through the nearest side.
        const left = pos.x - d[i];
        const right = d[i + 3] - pos.x;
        const north = pos.z - d[i + 2];
        const south = d[i + 5] - pos.z;
        const m = Math.min(left, right, north, south);
        nx = m === left ? -1 : m === right ? 1 : 0;
        nz = nx !== 0 ? 0 : m === north ? -1 : 1;
        depth = m + radius;
      }
      pos.x += nx * depth;
      pos.z += nz * depth;
      contacts++;
      if (depth >= deepest) {
        deepest = depth;
        normal.set(nx, 0, nz);
        topOut.y = roof;
        this.wallMover = mover;
      }
    };
    this.forEachNear(pos.x, pos.z, radius, (b) => test(this.data, b * 6, -1, this.roofs[b]));
    const m = this.movers;
    if (m && yLow < m.tallest) for (let k = 0; k < m.count; k++) test(m.boxes, k * 6, k, m.boxes[k * 6 + 4]);
    if (this.bodies) {
      const depth = this.bodies.push(pos, radius, yLow, yHigh, bodyNormal, bodyTop);
      if (depth > 0) {
        contacts++;
        if (depth >= deepest) {
          normal.copy(bodyNormal);
          topOut.y = bodyTop.y;
          this.wallMover = -1;
          this.wallBody = this.bodies.hitBody;
        }
      }
    }
    return contacts;
  }
}

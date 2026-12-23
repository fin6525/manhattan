import { Vector3 } from 'three';
import { ColliderWorld, SMALL } from './colliders';
import { clamp, lerp, rightOf, smoothstep } from './math';

export interface Anchor {
  point: Vector3;
  normal: Vector3;
  score: number;
}

export interface AnchorQuery {
  /** Where the web leaves the body. */
  origin: Vector3;
  velocity: Vector3;
  /** Unit vector the camera looks along. */
  view: Vector3;
  /** -1 = pressing A, 1 = pressing D. */
  steer: number;
  maxLength: number;
  /** Side of the last web (-1 left, 1 right); the other side gets a nudge. */
  lastSide: number;
  /** Free height below the player along the path. */
  room: number;
}

/** Points considered per search, kept for the debug view. */
export interface Candidate {
  x: number;
  y: number;
  z: number;
  /** The way the wall faces. */
  nx: number;
  nz: number;
  score: number;
  /** Already checked for a clear line of sight. */
  tried: boolean;
}

/** Keep webs this far in from the edges of a wall. */
const EDGE = 0.7;
const MAX_TRIES = 10;

/**
 * Picks where the next web sticks.
 *
 * Shooting blind rays gives jittery results, so this works the other way round.
 * It first decides where the *ideal* anchor would float in the air: ahead of
 * the player along the direction of travel, and well above. Then every wall in
 * range offers its closest point to that spot, each offer is scored, and the
 * best one with a clear line of sight wins. Because the ideal spot glides along
 * with the player, so does the target, and a sloppy camera still finds a web.
 */
export class AnchorFinder {
  readonly candidates: Candidate[] = [];
  /** Entries of `candidates` in use; the rest are spares, kept to avoid garbage. */
  count = 0;
  /** Where the last search would have liked a web, for the debug view. */
  readonly ideal = new Vector3();

  private climb = 0.7;
  private readonly heading = new Vector3();
  private readonly side = new Vector3();
  private readonly dir = new Vector3();
  private readonly box = new Float64Array(6);

  constructor(private readonly world: ColliderWorld) {}

  find(q: AnchorQuery, out: Anchor): boolean {
    const { origin, velocity, view } = q;
    const speed = Math.hypot(velocity.x, velocity.z);

    // Direction of travel: mostly momentum when fast, mostly camera when slow.
    const viewFlat = Math.hypot(view.x, view.z) || 1;
    const trust = 0.62 * smoothstep(speed, 4, 18);
    this.heading.set(view.x / viewFlat, 0, view.z / viewFlat);
    rightOf(this.heading, this.side);
    const h = this.heading.multiplyScalar(1 - trust);
    if (speed > 0.1) {
      h.x += (velocity.x / speed) * trust;
      h.z += (velocity.z / speed) * trust;
    }
    h.addScaledVector(this.side, q.steer * 0.55);
    h.normalize();
    rightOf(h, this.side);

    // The faster you go, the longer the rope you want. Its slope sets how deep
    // the swing dips: a flat rope far ahead gives a deep U, a steep one overhead
    // gives a shallow skim. Pick the slope from the room there is below.
    const idealLength = clamp(24 + speed * 0.6, 28, q.maxLength * 0.72);
    const slope = lerp(1.02, 0.66, smoothstep(q.room, 14, 60));
    const lead = idealLength * Math.cos(slope);
    const rise = idealLength * Math.sin(slope);
    this.climb = Math.sin(slope);
    this.ideal.set(origin.x + h.x * lead, origin.y + rise, origin.z + h.z * lead);

    this.count = 0;
    this.world.forEachNear(origin.x, origin.z, q.maxLength, (b) => {
      if (!this.world.isBuilding(b)) return;
      const box = this.box;
      this.world.readBox(b, box);
      const x0 = box[0], y0 = box[1], z0 = box[2], x1 = box[3], y1 = box[4], z1 = box[5];
      if (y1 < origin.y + 4) return;
      // Only faces the player is in front of can be hit.
      if (origin.x < x0) this.offer(q, x0, y0, y1, z0, z1, true, -1, idealLength);
      else if (origin.x > x1) this.offer(q, x1, y0, y1, z0, z1, true, 1, idealLength);
      if (origin.z < z0) this.offer(q, z0, y0, y1, x0, x1, false, -1, idealLength);
      else if (origin.z > z1) this.offer(q, z1, y0, y1, x0, x1, false, 1, idealLength);
    });

    // Best first, until one can actually be seen.
    for (let i = 0; i < MAX_TRIES; i++) {
      let best = -1;
      for (let k = 0; k < this.count; k++) {
        const c = this.candidates[k];
        if (!c.tried && (best < 0 || c.score > this.candidates[best].score)) best = k;
      }
      if (best < 0) return false;
      const c = this.candidates[best];
      c.tried = true;
      this.dir.set(c.x - origin.x, c.y - origin.y, c.z - origin.z);
      const dist = this.dir.length();
      this.dir.divideScalar(dist);
      if (this.world.raycast(origin, this.dir, dist - 0.25, null, 0, SMALL)) continue;
      out.point.set(c.x, c.y, c.z);
      out.normal.set(c.nx, 0, c.nz);
      out.score = c.score;
      return true;
    }
    return false;
  }

  /**
   * Offers two points on one wall: the closest to the ideal spot, and a nearer
   * one in case the first is hidden. The wall is the plane `x = plane` (or
   * `z = plane`), from y0 to y1 and from u0 to u1 along the other axis.
   */
  private offer(q: AnchorQuery, plane: number, y0: number, y1: number, u0: number, u1: number, facesX: boolean, sign: number, idealLength: number): void {
    if (u1 - u0 < EDGE * 2 || y1 - y0 < EDGE * 2) return;
    const o = q.origin;
    for (let k = 0; k < 2; k++) {
      const pull = k === 0 ? 1 : 0.5;
      const ix = o.x + (this.ideal.x - o.x) * pull;
      const iy = o.y + (this.ideal.y - o.y) * (k === 0 ? 1 : 0.8);
      const iz = o.z + (this.ideal.z - o.z) * pull;
      const y = clamp(iy, y0 + EDGE, y1 - EDGE);
      const u = clamp(facesX ? iz : ix, u0 + EDGE, u1 - EDGE);
      const x = facesX ? plane : u;
      const z = facesX ? u : plane;
      const score = this.score(q, x, y, z, idealLength);
      if (score <= 0.02) continue;
      const c = (this.candidates[this.count++] ??= { x: 0, y: 0, z: 0, nx: 0, nz: 0, score: 0, tried: false });
      c.x = x;
      c.y = y;
      c.z = z;
      c.nx = facesX ? sign : 0;
      c.nz = facesX ? 0 : sign;
      c.score = score;
      c.tried = false;
    }
  }

  /** 0 = useless, about 1 = perfect. Each factor can veto on its own. */
  private score(q: AnchorQuery, x: number, y: number, z: number, idealLength: number): number {
    const dx = x - q.origin.x;
    const dy = y - q.origin.y;
    const dz = z - q.origin.z;
    const flat = Math.hypot(dx, dz);
    const dist = Math.hypot(flat, dy);
    if (dist > q.maxLength || dist < 6 || dy < 3.5) return 0;

    // Ahead of the player, not behind: this is what makes swings drive forward.
    const ahead = (dx * this.heading.x + dz * this.heading.z) / dist;
    if (ahead < -0.12) return 0;
    const forward = smoothstep(ahead, -0.12, 0.5) * (1 - 0.5 * smoothstep(ahead, 0.85, 1));

    // Steep enough to lift, shallow enough to travel.
    const climb = dy / dist;
    const lift = smoothstep(climb, 0.1, 0.45) * (1 - 0.55 * smoothstep(Math.abs(climb - this.climb), 0.08, 0.45));

    const offLength = (dist - idealLength) / (idealLength * 0.75);
    const reach = Math.exp(-offLength * offLength);

    // A wall dead ahead is a wall you are about to hit.
    const lateral = dx * this.side.x + dz * this.side.z;
    const blocked = 1 - 0.6 * (1 - smoothstep(Math.abs(lateral), 2, 8));

    // Gentle preferences: where you look, where you steer, and the other hand.
    const seen = (dx * q.view.x + dy * (q.view.y + 0.45) + dz * q.view.z) / dist;
    const look = 0.7 + 0.3 * clamp(seen, 0, 1);
    const sideSign = lateral > 0 ? 1 : -1;
    const turn = 1 + 0.4 * q.steer * sideSign;
    const alternate = q.steer === 0 && sideSign === q.lastSide ? 0.93 : 1;

    return forward * lift * reach * blocked * look * turn * alternate;
  }
}

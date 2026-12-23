import { Vector3 } from 'three';
import { SWING } from '../config';
import { approach, clamp, lerp } from './math';

export interface RopeOptions {
  /** Horizontal unit vector at right angles to the direction of travel. */
  side: Vector3;
  /** Horizontal unit vector along the direction of travel. */
  heading: Vector3;
  /** 0 = true pendulum around the anchor, 1 = swing stays in the plane of travel. */
  planeAssist: number;
  /** Share of the speed lost when the rope snaps tight that is given back along the arc. */
  redirect: number;
}

/**
 * A rope that can pull but never push.
 *
 * Each step it does three things:
 *   1. takes up a little slack, down to `slackLimit` of its first length;
 *   2. if the player is past `length`, removes only the part of the velocity
 *      that points away from the anchor (the radial part), which leaves the
 *      motion along the arc untouched: that is all a pendulum is;
 *   3. moves the player back onto the arc, by a limited distance per step.
 *
 * Every time the rope goes from slack to tight it starts soft and stiffens over
 * `catchTime` seconds, paying out a little meanwhile, and it can never pull
 * harder than `maxPull`. That bends the path into an arc instead of snapping it,
 * whatever the speed.
 */
export class Rope {
  active = false;
  /** Where the web is really stuck, on the building. */
  readonly anchor = new Vector3();
  readonly normal = new Vector3();
  /** The anchor as the solver sees it: slid sideways into the plane of travel. */
  readonly pivot = new Vector3();
  length = 0;
  /** Seconds since the web was fired, and since the rope last went tight. */
  age = 0;
  tightAge = 0;
  taut = false;
  /** Pull along the rope in m/s², shown in the drawer. */
  tension = 0;
  private shortest = 0;
  private reel = 0;
  private reelRate = 0;
  private readonly out = new Vector3();
  private readonly tangent = new Vector3();

  attach(anchor: Vector3, normal: Vector3, pos: Vector3): void {
    this.active = true;
    this.anchor.copy(anchor);
    this.normal.copy(normal);
    this.pivot.copy(anchor);
    this.length = Math.max(SWING.minLength, anchor.distanceTo(pos));
    this.shortest = Math.max(SWING.minLength, this.length * SWING.slackLimit);
    this.age = 0;
    this.tightAge = 0;
    this.taut = false;
    this.tension = 0;
    this.reel = 0;
    this.reelRate = 0;
  }

  release(): void {
    this.active = false;
    this.taut = false;
    this.tension = 0;
  }

  /**
   * Takes up slack, then changes the length by `reel` m/s (positive pulls in,
   * negative lets out). Taking up slack is what makes the rope bite early, near
   * the moment the player stops getting closer to the anchor, when there is
   * little outward speed to kill. Taking up all of it would flatten the swing,
   * so it stops at `slackLimit`. The reel itself speeds up and slows down
   * smoothly, or every change would be felt as a yank.
   */
  adjust(pos: Vector3, reel: number, maxLength: number, dt: number): void {
    const dist = pos.distanceTo(this.anchor);
    if (dist < this.length) this.length = Math.max(this.shortest, dist);
    this.reel = approach(this.reel, reel, 85 * dt);
    const next = clamp(this.length - this.reel * dt, SWING.minLength, maxLength);
    this.reelRate = Math.max(0, (this.length - next) / dt);
    this.length = next;
    this.shortest = Math.min(this.shortest, next);
  }

  solve(pos: Vector3, vel: Vector3, opts: RopeOptions, gravity: number, dt: number): void {
    this.age += dt;

    // The rope only reaches a sphere around the anchor. Slicing that sphere with
    // the plane of travel gives a smaller circle, centred on the anchor's
    // projection onto the plane. Swinging on that circle keeps the player over
    // the street instead of being dragged into the wall the web is stuck to.
    const lateral = (this.anchor.x - pos.x) * opts.side.x + (this.anchor.z - pos.z) * opts.side.z;
    const kept = lateral * (1 - opts.planeAssist);
    this.pivot.copy(this.anchor).addScaledVector(opts.side, -(lateral - kept));
    const floor = SWING.minLength * 0.6;
    const radius = Math.sqrt(Math.max(floor * floor, this.length * this.length - lateral * lateral + kept * kept));

    this.out.subVectors(pos, this.pivot);
    const dist = this.out.length();
    if (dist <= radius || dist < 1e-4) {
      // Slack. A moment's slack mid-swing should not make the rope soft again.
      if (dist < radius * 0.985) this.tightAge = 0;
      this.taut = false;
      this.tension *= 1 - Math.min(1, 12 * dt);
      return;
    }
    this.taut = true;
    this.tightAge += dt;
    const n = this.out.divideScalar(dist);
    const firm = this.tightAge / SWING.catchTime;
    const grip = firm >= 1 ? 1 : 1 - Math.exp(-lerp(5, 75, firm * firm) * dt);

    // Velocity: cancel motion away from the pivot, and match the reel if there is one.
    const radial = vel.dot(n);
    const wanted = -Math.min(this.reelRate, 16);
    if (radial > wanted) {
      const before = vel.length();
      vel.addScaledVector(n, -Math.min((radial - wanted) * grip, SWING.maxPull * dt));
      this.tangent.copy(vel).addScaledVector(n, -vel.dot(n));
      let along = this.tangent.length();
      this.tension = (along * along) / radius + Math.max(0, -n.y) * gravity;
      if (along < 0.5) {
        // Hanging dead below the anchor: any direction is "along", so pick forward.
        this.tangent.copy(opts.heading).addScaledVector(n, -opts.heading.dot(n));
        along = this.tangent.length();
      }
      const lost = before - vel.length();
      if (lost > 0 && along > 1e-4) vel.addScaledVector(this.tangent, (lost * opts.redirect) / along);
    }

    // Position: back onto the arc, never more than a small step at a time.
    const over = dist - radius;
    const fix = Math.min(over * grip, 42 * dt);
    pos.addScaledVector(n, -fix);
    if (over - fix > 1e-4) this.length = Math.max(this.length, pos.distanceTo(this.anchor));
  }

  /** Angle past straight-down, measured along `heading`. Negative on the way in. */
  angle(pos: Vector3, heading: Vector3): number {
    const ahead = (pos.x - this.pivot.x) * heading.x + (pos.z - this.pivot.z) * heading.z;
    return Math.atan2(ahead, this.pivot.y - pos.y);
  }
}

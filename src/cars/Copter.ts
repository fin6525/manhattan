import { Quaternion, Vector3 } from 'three';
import { LAND } from '../city/layout';
import type { ColliderWorld } from '../physics/colliders';
import { UP, approach, clamp, lerp, smoothstep } from '../physics/math';
import type { Air } from './kinds';
import type { Poles } from './poles';
import { CAR_GRAVITY, Vehicle } from './Vehicle';

/** Nothing flies higher than this, or further out over the river. */
const CEILING = 430;
const OFFSHORE = 420;
/** Seconds for the rotor to get up to speed, and to run down. */
const SPIN_UP = 1.9;
const SPIN_DOWN = 8;

const lift = new Vector3();
const want = new Vector3();
const fwd = new Vector3();
const side = new Vector3();
const axis = new Vector3();
const step = new Quaternion();

/**
 * A helicopter: the same rigid body as a car, with a rotor instead of wheels.
 * The pilot asks for a speed and a turn; it works out how far to lean to get
 * there, so letting go of everything leaves it hovering on the spot.
 */
export class Copter extends Vehicle {
  readonly air: Air;
  /** Speed of the rotor, 0 to 1. */
  revs = 0;
  /** Angle of the blades, for drawing. */
  blades = 0;
  /** From the skids to whatever is below. */
  height = 0;
  /** How hard the rotor works, 0 to about 1.6, for the sound. */
  load = 0;
  /** Stands on its skids. */
  landed = true;
  /** The tips of the blades, which only count while they turn. */
  private readonly tips: Vector3[] = [];
  private time = 0;

  constructor(paint: number) {
    super('heli', paint);
    const { air, l, w, h } = this.shape;
    this.air = air!;
    const { skids, centre, tail, rotor, mast } = this.air;
    this.span = tail + 0.8;
    const put = (x: number, y: number, z: number) => this.hull.push(new Vector3(x, y - centre, z));
    for (const x of [-skids[0], skids[0]]) for (const z of [-1, 0, 1]) put(x, 0, z * skids[1]);
    for (const x of [-w, w]) for (const [y, z] of [[0.9, 0.9], [1.5, 0.9], [0.9, -0.7], [1.5, -0.7]]) put(x, y, z);
    for (const x of [-0.45, 0.45]) {
      put(x, 0.85, l - 0.3);
      put(x, h - 0.1, 0.9);
      put(x, h, -0.8);
    }
    put(0, 1, l);
    put(0, mast, 0);
    for (const z of [-0.5, -0.75, -1]) put(0, 1.6, tail * z);
    put(0, 2.7, -tail + 0.1);
    put(0, 1.1, -tail + 0.2);
    this.tips.push(...this.hull);
    this.soft = this.hull.length;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      this.tips.push(new Vector3(Math.sin(a) * rotor, mast - centre, Math.cos(a) * rotor));
    }
  }

  protected override feelers(): readonly Vector3[] {
    return this.revs > 0.3 ? this.tips : this.hull;
  }

  /** Stands still on its pad, engine off. */
  park(x: number, y: number, z: number, yaw: number): void {
    this.place(x, y, z, yaw);
    this.revs = 0;
    this.landed = this.asleep = true;
  }

  override step(dt: number, world: ColliderWorld, poles?: Poles): void {
    if (this.asleep) return;
    this.time += dt;
    this.axes();
    const { vel, spin, up } = this;
    const feet = this.pos.y - this.centre;
    const water = !world.isLand(this.pos.x, this.pos.z);
    this.height = feet - (water ? world.waterLevel : world.groundAt(this.pos.x, this.pos.z, this.pos.y, 0));
    this.landed = this.height < 0.14 && up.y > 0.85;
    this.revs = approach(this.revs, this.driven ? 1 : 0, dt / (this.driven ? SPIN_UP : this.wrecked ? 1.5 : SPIN_DOWN));
    this.blades += this.revs * dt * 27;
    vel.y -= CAR_GRAVITY * dt;

    const power = this.driven ? smoothstep(this.revs, 0.7, 1) : 0;
    if (power > 0) this.fly(dt, power);
    else {
      this.load = approach(this.load, 0, dt * 2);
      this.steering = approach(this.steering, 0, dt);
      // The rotor still turning breaks the fall a little, and keeps it the right way up.
      if (!this.landed && !this.towed && !this.wrecked) {
        const k = this.revs * this.revs;
        if (vel.y < 0) vel.y += CAR_GRAVITY * 0.42 * k * dt;
        spin.addScaledVector(axis.crossVectors(up, UP), 7 * k * dt);
      }
      if (this.towed) this.uprightHelp(dt);
      // Set down on something uneven, it settles rather than keeling over.
      else if (!this.wrecked && this.height < 1.6 && up.y > 0.4 && up.y < 0.995) spin.addScaledVector(axis.crossVectors(up, UP), 24 * dt).multiplyScalar(1 - 2.5 * dt);
      const speed = vel.length();
      vel.multiplyScalar(1 - (0.012 + 0.0011 * speed) * dt);
      spin.multiplyScalar(1 - (this.landed ? 3 : 0.35) * dt);
    }

    this.contacts(world);
    if (poles && this.pos.y < 6) this.bumpPoles(poles);
    if (spin.lengthSq() > 49) spin.setLength(7);
    this.pos.addScaledVector(vel, dt);
    const w = spin.length();
    if (w > 1e-5) this.turn.premultiply(step.setFromAxisAngle(axis.copy(spin).divideScalar(w), w * dt)).normalize();
    this.axes();
    this.forwardSpeed = vel.dot(this.ahead);

    const quiet = !this.driven && !this.towed && vel.lengthSq() < 0.03 && spin.lengthSq() < 0.02 && this.revs < 0.01;
    this.still = quiet ? this.still + dt : 0;
    if (this.still > 0.5) {
      this.asleep = true;
      vel.set(0, 0, 0);
      spin.set(0, 0, 0);
    }
  }

  private fly(dt: number, power: number): void {
    const { vel, spin, up, controls: c, air, height } = this;
    const { pace } = air;
    fwd.copy(this.ahead).setY(0);
    if (fwd.lengthSq() < 1e-3) fwd.set(0, 0, 1);
    fwd.normalize();
    side.set(fwd.z, 0, -fwd.x);
    const v = vel.dot(fwd);
    const slip = vel.dot(side);

    // Up and down. Going down slows near the ground, so every landing is a soft one.
    let climb = c.lift > 0 ? c.lift * pace.up : c.lift < 0 ? c.lift * Math.min(pace.down, 1.5 + Math.max(0, height - 0.6) * 0.95) : 0;
    // Flying off without taking off first: it hops clear of the ground by itself.
    if (c.gas !== 0 && c.lift === 0 && height < 2.4) climb = 3.4;
    climb = Math.min(climb, (CEILING - this.pos.y) * 0.4);
    const resting = this.landed && climb <= 0;

    const yawRate = clamp(c.steer, -1, 1) * lerp(1.65, 0.95, smoothstep(Math.abs(v), 6, 42));
    const pace1 = c.gas > 0 ? c.gas * pace.ahead * (1 - 0.3 * this.damage) : c.gas * pace.back;
    // Quick off the mark, and quicker still to stop.
    let push = clamp((pace1 - v) * (c.gas === 0 ? 0.75 : 0.9), -11, c.gas === 0 ? 9 : 10.5);
    let across = clamp(-slip * 1.5 + spin.y * v, -15, 15);
    // Far out over the river it is turned round gently.
    want.set(0, 0, 0);
    const out = (p: number, lo: number, hi: number) => (p > hi + OFFSHORE ? hi + OFFSHORE - p : p < lo - OFFSHORE ? lo - OFFSHORE - p : 0);
    want.x = out(this.pos.x, LAND.x0, LAND.x1);
    want.z = out(this.pos.z, LAND.z0, LAND.z1);
    if (want.x || want.z) want.clampLength(0, 24).addScaledVector(vel, -0.35).setY(0);

    if (resting) push = across = 0;
    // Even at a steady speed it leans into the wind of its own making.
    const wind = resting ? 0 : v * 0.055;
    const lean = lift.copy(fwd).multiplyScalar(push + wind).addScaledVector(side, across).add(want);
    // What the rotor has to do upwards, and what that throws sideways when it leans.
    const hold = resting ? CAR_GRAVITY * 0.35 : CAR_GRAVITY + clamp((climb - vel.y - CAR_GRAVITY * dt) * 3.4, -CAR_GRAVITY * 0.85, 17);
    const tilted = hold / Math.max(0.55, up.y);
    vel.x += lerp(lean.x, up.x * tilted, 0.5) * power * dt;
    vel.z += lerp(lean.z, up.z * tilted, 0.5) * power * dt;
    vel.addScaledVector(fwd, -wind * power * dt);
    vel.y += hold * power * dt;
    this.load = approach(this.load, clamp(hold / CAR_GRAVITY + Math.hypot(push, across) / 28, 0, 1.7) * power, dt * 2.5);

    // Lean to match, with a little unrest in the air.
    const breeze = resting ? 0 : 0.35;
    want.copy(lean).multiplyScalar(0.92);
    want.x += Math.sin(this.time * 0.83) * breeze;
    want.z += Math.sin(this.time * 1.07 + 1) * breeze;
    want.addScaledVector(UP, CAR_GRAVITY).normalize();
    axis.crossVectors(up, want);
    const about = spin.y;
    spin.addScaledVector(axis, 30 * power * dt);
    spin.multiplyScalar(1 - 7.5 * power * dt);
    spin.y = about + ((resting ? 0 : yawRate) - about) * Math.min(1, 4.2 * power * dt);
    this.steering = approach(this.steering, clamp(c.steer, -1, 1) * 0.62, 2.6 * dt);
    // Air drag, for when the pilot lets go.
    vel.multiplyScalar(1 - 0.04 * dt);
  }
}

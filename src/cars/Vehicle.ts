import { Quaternion, Vector3 } from 'three';
import { COVERED, BUILDING, ColliderWorld, PROP } from '../physics/colliders';
import { UP, approach, clamp, lerp, smoothstep } from '../physics/math';
import { Kind, SHAPES, Shape } from './kinds';
import { Pole, Poles } from './poles';

/** Cars fall a little slower than people jump, so that they feel heavy. */
export const CAR_GRAVITY = 17;

export interface Hit {
  /** Where, in the car's own frame, and which way it was pushed. */
  at: Vector3;
  way: Vector3;
  /** Change of speed in m/s. */
  force: number;
  what: 'wall' | 'floor' | 'car';
}

export interface Controls {
  /** -1 = brake or reverse, 1 = full throttle. */
  gas: number;
  steer: number;
  handbrake: boolean;
  /** Helicopters only: -1 = down, 1 = up. */
  lift: number;
}

const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const r1 = new Vector3();
const spin = new Quaternion();

/**
 * One loose car: a rigid box on four springs. It knows the city's walls and
 * floors; crashes between cars are settled by the Fleet.
 */
export class Vehicle {
  readonly shape: Shape;
  /** Centre of mass, `centre` metres above the bottom of the tyres. */
  readonly pos = new Vector3();
  readonly turn = new Quaternion();
  readonly vel = new Vector3();
  /** Radians per second, in world axes. */
  readonly spin = new Vector3();
  readonly centre: number;

  readonly controls: Controls = { gas: 0, steer: 0, handbrake: false, lift: 0 };
  driven = false;
  /** On the end of a web: tyres slide, and it falls the right way up. */
  towed = false;
  asleep = false;
  protected still = 0;

  /** Front left, front right, rear left, rear right. */
  readonly wheels: { x: number; z: number; drop: number; roll: number; grounded: boolean; slip: number }[];
  steering = 0;
  wheelsDown = 0;
  /** 0 = fine, 1 = a wreck. It still drives. */
  damage = 0;
  /** Burnt out: it only rolls from now on. */
  wrecked = false;
  /** Seconds until it blows up, or -1. */
  fuse = -1;
  /** Fastest tyre slide right now, in m/s, for smoke and squeal. */
  slide = 0;
  /** Along the car's nose, in m/s. */
  forwardSpeed = 0;
  /** Seconds it has been lying on its side or roof. */
  private tipped = 0;

  readonly hits: Hit[] = [];

  readonly right = new Vector3();
  readonly up = new Vector3();
  readonly ahead = new Vector3();
  private readonly inertia: Vector3;
  protected readonly hull: Vector3[] = [];
  /** Nothing of it sticks out further than this, seen from above. */
  protected span = 3.6;
  /** Feelers from this one on give way: they push without wrenching the whole thing round. */
  protected soft = Infinity;
  private readonly near: number[] = [];
  private readonly posts: Pole[] = [];

  constructor(readonly kind: Kind, readonly paint: number) {
    const s = (this.shape = SHAPES[kind]);
    this.centre = s.air?.centre ?? Math.min(0.62, s.h * 0.36);
    if (s.air) {
      this.wheels = [];
      this.inertia = new Vector3(4.2, 4.6, 1.5);
      return;
    }
    const x = s.w - 0.13;
    this.wheels = [[x, s.axles[0]], [-x, s.axles[0]], [x, s.axles[1]], [-x, s.axles[1]]].map(([wx, z]) => ({ x: wx, z, drop: 0, roll: 0, grounded: false, slip: 0 }));
    // A box's resistance to turning, a bit larger than life so crashes stay readable.
    const [a, b, c] = [s.w * 2, s.h, s.l * 2];
    this.inertia = new Vector3((b * b + c * c) / 10, (a * a + c * c) / 10.5, (a * a + b * b) / 7);
    const low = s.sill + 0.08 - this.centre;
    const belt = s.h * 0.58 - this.centre;
    for (const y of [low, belt]) {
      for (const z of [-1, -0.5, 0, 0.5, 1]) for (const side of [-1, 1]) this.hull.push(new Vector3(side * s.w * (Math.abs(z) === 1 ? 0.88 : 1), y, z * s.l));
      for (const z of [-1, 1]) this.hull.push(new Vector3(0, y, z * s.l));
    }
    const roof = s.w * s.roof;
    for (const z of [s.cabin[1], (s.cabin[1] + s.cabin[2]) / 2, s.cabin[2]]) for (const side of [-1, 1]) this.hull.push(new Vector3(side * roof, s.h - 0.04 - this.centre, z));
  }

  /** Puts the car on its wheels at a spot. */
  place(x: number, y: number, z: number, yaw: number, vx = 0, vz = 0): void {
    this.pos.set(x, y + this.centre, z);
    this.turn.setFromAxisAngle(UP, yaw);
    this.vel.set(vx, 0, vz);
    this.spin.set(0, 0, 0);
    const v = Math.hypot(vx, vz);
    for (const w of this.wheels) w.drop = 0;
    this.forwardSpeed = v;
    this.wake();
    this.axes();
  }

  wake(): void {
    this.asleep = false;
    this.still = 0;
  }

  get yaw(): number {
    return Math.atan2(this.ahead.x, this.ahead.z);
  }

  axes(): void {
    this.right.set(1, 0, 0).applyQuaternion(this.turn);
    this.up.set(0, 1, 0).applyQuaternion(this.turn);
    this.ahead.set(0, 0, 1).applyQuaternion(this.turn);
  }

  /** From the car's frame (origin on the ground between the wheels) to the world. */
  toWorld(x: number, y: number, z: number, out: Vector3): Vector3 {
    return out.copy(this.pos).addScaledVector(this.right, x).addScaledVector(this.up, y - this.centre).addScaledVector(this.ahead, z);
  }

  /** The same frame, the other way. */
  toLocal(p: Vector3, out: Vector3): Vector3 {
    v3.subVectors(p, this.pos);
    return out.set(v3.dot(this.right), v3.dot(this.up) + this.centre, v3.dot(this.ahead));
  }

  velocityAt(p: Vector3, out: Vector3): Vector3 {
    r1.subVectors(p, this.pos);
    return out.crossVectors(this.spin, r1).add(this.vel);
  }

  /** How easily a push along `n` at `p` moves that point: inverse mass, per kilo. */
  give(p: Vector3, n: Vector3): number {
    r1.subVectors(p, this.pos).cross(n);
    const { inertia: i } = this;
    const [a, b, c] = [r1.dot(this.right), r1.dot(this.up), r1.dot(this.ahead)];
    return 1 + (a * a) / i.x + (b * b) / i.y + (c * c) / i.z;
  }

  /** An impulse per kilo of this car, at a point. */
  shove(p: Vector3, n: Vector3, j: number): void {
    this.vel.addScaledVector(n, j);
    r1.subVectors(p, this.pos).cross(n).multiplyScalar(j);
    const { inertia: i } = this;
    const [a, b, c] = [r1.dot(this.right) / i.x, r1.dot(this.up) / i.y, r1.dot(this.ahead) / i.z];
    this.spin.addScaledVector(this.right, a).addScaledVector(this.up, b).addScaledVector(this.ahead, c);
  }

  /** Hull corners in the world, for the Fleet's car-to-car test. */
  corner(i: number, out: Vector3): Vector3 | null {
    const h = this.hull[i];
    return h ? out.copy(this.pos).addScaledVector(this.right, h.x).addScaledVector(this.up, h.y).addScaledVector(this.ahead, h.z) : null;
  }

  // -------------------------------------------------------------------------

  step(dt: number, world: ColliderWorld, poles?: Poles): void {
    if (this.asleep) return;
    this.axes();
    this.vel.y -= CAR_GRAVITY * dt;
    this.springs(dt, world);
    this.contacts(world);
    if (poles && this.pos.y < 6) this.bumpPoles(poles);

    // Air and rolling drag, and a cap on wild spins.
    const speed = this.vel.length();
    this.vel.multiplyScalar(1 - (0.012 + 0.0011 * speed) * dt);
    this.spin.multiplyScalar(1 - (this.wheelsDown ? 0.9 : 0.25) * dt);
    if (this.spin.lengthSq() > 81) this.spin.setLength(9);
    this.uprightHelp(dt);

    this.pos.addScaledVector(this.vel, dt);
    const w = this.spin.length();
    if (w > 1e-5) this.turn.premultiply(spin.setFromAxisAngle(v1.copy(this.spin).divideScalar(w), w * dt)).normalize();
    this.axes();
    this.forwardSpeed = this.vel.dot(this.ahead);

    const quiet = !this.driven && !this.towed && this.vel.lengthSq() < 0.03 && this.spin.lengthSq() < 0.02;
    this.still = quiet ? this.still + dt : 0;
    if (this.still > 0.5) {
      this.asleep = true;
      this.slide = 0;
      this.vel.set(0, 0, 0);
      this.spin.set(0, 0, 0);
    }
  }

  /** Four springs with tyres on the ends. */
  private springs(dt: number, world: ColliderWorld): void {
    const { shape: s, up, controls: c } = this;
    const speed = Math.abs(this.forwardSpeed);
    const most = lerp(0.62, 0.075, smoothstep(speed, 2, 42));
    const wanted = this.driven ? c.steer * most : 0;
    this.steering = approach(this.steering, wanted, (Math.abs(wanted) < Math.abs(this.steering) ? 4.2 : 2.6) * dt * lerp(1, 0.45, smoothstep(speed, 5, 40)));
    this.wheelsDown = 0;
    this.slide = 0;
    if (up.y < 0.25) {
      for (const w of this.wheels) {
        w.grounded = false;
        w.drop = approach(w.drop, -0.13, dt);
        w.roll += (this.driven ? c.gas * 40 : 0) * dt;
      }
      return;
    }

    // The engine, or the brakes.
    const v = this.forwardSpeed;
    let push = 0;
    let brake = 0;
    if (this.driven) {
      if (c.gas > 0) {
        if (v < -1.5) brake = 13;
        else push = c.gas * Math.min(s.push, s.power / Math.max(4, v)) * (1 - 0.25 * this.damage);
      } else if (c.gas < 0) {
        if (v > 1.5) brake = 13 * -c.gas;
        else push = c.gas * 5.5 * (1 - smoothstep(-v, 6, 11));
      } else brake = 0.9;
    } else brake = this.towed ? 0 : 1.3;

    const stiff = CAR_GRAVITY / 4 / 0.1;
    const damper = 2 * 0.42 * Math.sqrt(stiff / 4);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const front = i < 2;
      this.toWorld(w.x, s.tyre, w.z, v1);
      const floor = world.groundAt(v1.x, v1.z, v1.y + 0.42, 0);
      const squeeze = floor - (v1.y - s.tyre);
      w.grounded = squeeze > -0.1;
      if (!w.grounded) {
        w.drop = approach(w.drop, -0.1, 1.6 * dt);
        w.slip = 0;
        w.roll += (push !== 0 && !front ? Math.sign(push) * 45 : v / s.tyre) * dt;
        continue;
      }
      this.wheelsDown++;
      w.drop = approach(w.drop, clamp(squeeze, -0.1, 0.13), 3.5 * dt);
      const p = v2.set(v1.x, floor, v1.z);
      const at = this.velocityAt(p, new Vector3());
      const load = clamp(stiff * (squeeze + 0.1) - damper * at.y * 4 * 0.25, 0, CAR_GRAVITY * 1.3);
      this.shove(p, UP, load * dt);

      // Which way the tyre points, on the flat.
      const a = front ? this.steering : 0;
      const fwd = v3.copy(this.ahead).multiplyScalar(Math.cos(a)).addScaledVector(this.right, Math.sin(a)).setY(0).normalize().clone();
      const across = new Vector3(fwd.z, 0, -fwd.x);
      const along = at.dot(fwd);
      const side = at.dot(across);
      const locked = c.handbrake && this.driven && !front;
      let grip = s.grip * (this.towed ? 0.12 : 1) * load;
      // What would stop the sideways slip in one step, and what the engine asks for.
      let fx = (-side / dt) * 0.24;
      let fz = (push * (front ? 0.3 : 0.7)) / 2;
      const stop = locked ? 9 : brake * (front ? 1.25 : 0.75);
      if (stop > 0) fz -= clamp((along / dt) * 0.24, -stop / 4, stop / 4);
      if (locked) grip *= 0.62;
      const total = Math.hypot(fx, fz);
      if (total > grip) {
        // Out of grip. Sliding tyres hold less; engine power gives way first.
        const k = (grip * 0.93) / total;
        fx *= k;
        fz *= k;
      }
      w.slip = Math.abs(side) + (locked ? Math.abs(along) * 0.7 : 0);
      this.slide = Math.max(this.slide, load > 0.5 ? w.slip : 0);
      // Pushing nearer the centre of mass keeps the car from rolling over in bends.
      p.y += this.centre * 0.78;
      this.shove(p, across, fx * dt);
      this.shove(p, fwd, fz * dt);
      w.roll += (locked ? 0 : along / s.tyre) * dt;
    }

    // With the handbrake off, a slide is caught a little for you.
    if (this.driven && this.wheelsDown >= 3) {
      const base = s.axles[0] - s.axles[1];
      const ideal = (v * Math.tan(this.steering)) / base;
      const now = this.spin.dot(up);
      const help = c.handbrake ? 0.6 : 3.2;
      if (Math.abs(now) > Math.abs(ideal) || now * ideal < 0) this.spin.addScaledVector(up, clamp((ideal - now) * help * dt, -4 * dt, 4 * dt));
    }
  }

  /** The spots that can touch the city. */
  protected feelers(): readonly Vector3[] {
    return this.hull;
  }

  /** Walls, roofs and floors against the bodywork. */
  protected contacts(world: ColliderWorld): void {
    const { near, span } = this;
    const hull = this.feelers();
    near.length = 0;
    world.forEachNear(this.pos.x, this.pos.z, span, (b) => {
      const d = world.data;
      const i = b * 6;
      if (d[i + 4] < this.pos.y - 3.5 || d[i + 1] > this.pos.y + 3.5) return;
      if (d[i] > this.pos.x + span || d[i + 3] < this.pos.x - span || d[i + 2] > this.pos.z + span || d[i + 5] < this.pos.z - span) return;
      near.push(b);
    });
    const p = v1;
    const fix = new Vector3();
    const n = new Vector3();
    let worst = 0;
    let what: Hit['what'] = 'wall';
    const worstAt = new Vector3();
    const worstWay = new Vector3();
    const falling = this.vel.length();
    for (let k = 0; k < hull.length; k++) {
      const h = hull[k];
      p.copy(this.pos).addScaledVector(this.right, h.x).addScaledVector(this.up, h.y).addScaledVector(this.ahead, h.z);
      // The floor under this corner.
      let deep = (world.isLand(p.x, p.z) ? 0 : -1e3) - p.y;
      n.copy(UP);
      let wall = false;
      for (const b of near) {
        const d = world.data;
        const i = b * 6;
        if (p.x <= d[i] || p.x >= d[i + 3] || p.z <= d[i + 2] || p.z >= d[i + 5]) continue;
        const flag = world.flags[b];
        const lip = world.lips[b];
        let top = d[i + 4];
        const [l, r, u, w] = [p.x - d[i], d[i + 3] - p.x, p.z - d[i + 2], d[i + 5] - p.z];
        const edge = Math.min(l, r, u, w);
        if (p.y > top) {
          // Over the roof: the parapet stops a slow car, a fast one breaks through.
          if (lip > 0 && edge < 0.45 && p.y < top + lip && falling < 10) {
            n.set(edge === l ? 1 : edge === r ? -1 : 0, 0, edge === u ? 1 : edge === w ? -1 : 0);
            deep = 0.45 - edge;
            wall = true;
          }
          continue;
        }
        if (p.y < d[i + 1]) continue;
        const sink = top - p.y;
        // Low things and shallow dips are floors; everything else is a wall.
        if (sink < 0.55 && flag !== COVERED) {
          if (sink > deep) {
            deep = sink;
            n.copy(UP);
            wall = false;
          }
        } else if (flag === BUILDING || flag === COVERED || flag === PROP || edge > 0) {
          top = edge;
          n.set(edge === l ? -1 : edge === r ? 1 : 0, 0, edge === u ? -1 : edge === w ? 1 : 0);
          deep = edge;
          wall = true;
          break;
        }
      }
      if (deep <= 0) continue;
      if (k >= this.soft) p.lerp(this.pos, 0.8);
      const at = this.velocityAt(p, v2);
      const into = -at.dot(n);
      if (into > 0) {
        const give = this.give(p, n);
        const j = (into * (into > 2.5 ? 1.16 : 1)) / give;
        this.shove(p, n, j);
        // Scraping along.
        const slip = v3.copy(at).addScaledVector(n, into).clone();
        const speed = slip.length();
        if (speed > 0.05) {
          slip.divideScalar(speed);
          const rub = this.towed && wall ? 0.04 : wall ? 0.22 : 0.45;
          this.shove(p, slip, -Math.min(rub * j, speed / this.give(p, slip)));
        }
        if (j > worst) {
          worst = j;
          what = wall ? 'wall' : 'floor';
          worstAt.copy(h);
          worstWay.copy(n);
        }
      }
      if (deep > 0.005) fix.addScaledVector(n, Math.max(0, deep * 0.6 - fix.dot(n)));
    }
    if (fix.lengthSq() > 1) fix.setLength(1);
    this.pos.add(fix);
    if (worst > 1.6) this.record(worstAt.setY(worstAt.y + this.centre), worstWay, worst, what);
  }

  /** Posts snap off when hit hard, and stop a slow car. Trees always win. */
  protected bumpPoles(poles: Poles): void {
    const { shape: s } = this;
    for (const post of poles.near(this.pos.x, this.pos.z, this.posts)) {
      const l = this.toLocal(v1.set(post.x, this.pos.y, post.z), v2);
      const [qx, qz] = [clamp(l.x, -s.w, s.w), clamp(l.z, -s.l, s.l)];
      let [nx, nz] = [qx - l.x, qz - l.z];
      let deep = post.r - Math.hypot(nx, nz);
      if (deep <= 0) continue;
      if (nx === 0 && nz === 0) {
        // Already inside the bodywork: out through the nearest side.
        const [side, end] = [s.w - Math.abs(l.x), s.l - Math.abs(l.z)];
        [nx, nz] = side < end ? [-Math.sign(l.x) || 1, 0] : [0, -Math.sign(l.z) || 1];
        deep = Math.min(side, end) + post.r;
      }
      // `n` pushes the car away from the post.
      const n = v3.set(0, 0, 0).addScaledVector(this.right, nx).addScaledVector(this.ahead, nz).setY(0).normalize().clone();
      const p = new Vector3(post.x, this.pos.y - 0.1, post.z);
      const into = -this.velocityAt(p, v2).dot(n);
      const local = new Vector3(qx, s.h * 0.42, qz);
      if (post.kind !== 'tree' && into > 5) {
        const j = Math.min(into * 0.3, 4.5);
        this.shove(p, n, j / this.give(p, n));
        poles.topple(post, this.vel.x, this.vel.z);
        this.record(local, n, 2 + into * 0.16, 'wall');
        continue;
      }
      this.pos.addScaledVector(n, deep * 0.7);
      if (into <= 0) continue;
      const j = (into * (into > 2.5 ? 1.15 : 1)) / this.give(p, n);
      this.shove(p, n, j);
      if (j > 1.6) this.record(local, n, j, 'wall');
    }
  }

  /** Notes a hit for the dents and the sound. `way` is in world axes. */
  record(at: Vector3, way: Vector3, force: number, what: Hit['what']): void {
    if (this.hits.length > 3) return;
    this.hits.push({ at: at.clone(), way: new Vector3(way.dot(this.right), way.dot(this.up), way.dot(this.ahead)), force, what });
    if (force > 3) this.damage = Math.min(1, this.damage + (force - 3) * 0.022);
  }

  /** In the air a car leans back towards its wheels; lying on its roof, it rolls over. */
  protected uprightHelp(dt: number): void {
    const { up } = this;
    if (this.wheelsDown < 2 && (this.towed || this.driven)) {
      v1.crossVectors(up, UP);
      const k = this.towed ? 14 : 3.2;
      this.spin.addScaledVector(v1, k * dt);
      if (this.towed) this.spin.multiplyScalar(1 - 3.2 * dt);
    }
    const lying = up.y < 0.5 && this.vel.lengthSq() < 9 && this.spin.lengthSq() < 4;
    this.tipped = lying && this.driven ? this.tipped + dt : 0;
    if (this.tipped > 0.8) {
      // A helping hand: a hop and half a roll.
      this.tipped = 0;
      this.vel.y = 6.5;
      const s = Math.sign(this.right.y) || 1;
      this.spin.copy(this.ahead).multiplyScalar(-s * 3.4);
    }
  }
}

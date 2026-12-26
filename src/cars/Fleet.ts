import { Vector3 } from 'three';
import { CityPlan, Spot } from '../city/layout';
import { Obstacle, Traffic } from '../city/traffic';
import { ColliderWorld, LooseBodies, SMALL, makeRayHit } from '../physics/colliders';
import { UP, angleDelta, clamp, rightOf, smoothstep, yawForward } from '../physics/math';
import { Copter } from './Copter';
import { Kind, SHAPES, kindOf, liveryOf, paintOf } from './kinds';
import { Pole, Poles } from './poles';
import { CAR_GRAVITY, Vehicle } from './Vehicle';

/** Where a loose one belongs: in the traffic, at the kerb, or on a landing pad. */
type Home = 'traffic' | 'parked' | 'pad';

/** Any car in the city: driving in the traffic, parked, or already loose. */
export interface CarRef {
  from: 'traffic' | 'parked' | 'loose';
  i: number;
}

export interface Loose {
  id: number;
  car: Vehicle;
  /** Where it came from, so that it can go back when nobody looks. */
  spot: Spot;
  from: Home;
  i: number;
  /** Its lights are on: someone is, or was, driving it. */
  lit: boolean;
}

export type FleetEvent =
  | { type: 'crash'; at: Vector3; force: number; mine: boolean }
  /** Something blew up. `mine`: the car the player was sitting in. */
  | { type: 'boom'; at: Vector3; normal: Vector3 | null; mine: boolean }
  | { type: 'splash'; at: Vector3; mine: boolean }
  | { type: 'horn'; at: Vector3 }
  | { type: 'alarm'; id: number }
  | { type: 'delivered' }
  | { type: 'dropped' };

/** What the fleet needs to know about the player. */
export interface Puller {
  pos: Vector3;
  vel: Vector3;
  /** Standing on something. */
  standing: boolean;
  /** Height of the soles. */
  feet: number;
  yaw: number;
}

const MOST = 26;
/** Loose cars this far away go back to where they came from. */
const FORGET = 170;
const REACH = 2.8;
const TOW_RANGE = 150;
/** Helicopters stand up on roofs, further from everything. */
const TOW_FAR = 200;
/** A helicopter left this far behind goes back to its pad. */
const STRAY = 420;
/**
 * A hit that changes a car's speed by this much, in m/s, sets it off: a head-on
 * crash at speed, or a long drop. Another car gives way, so less is enough then,
 * and a battered car needs up to `WORN` less.
 */
const BLOW = { car: 13, wall: 16, floor: 16 };
const WORN = 4;
/** Explosions throw things this far away, and set off cars this close. */
const BLAST = 10;
const CHAIN = 5.4;

/**
 * Every car that is not simply following its lane. Hundreds of cars are cheap
 * instances until something happens to them; then they are taken out of the
 * traffic (or their parking space) and become a Vehicle with real physics. The
 * few helicopters are always loose, asleep on their pads until someone comes.
 */
export class Fleet implements LooseBodies {
  readonly loose: Loose[] = [];
  readonly events: FleetEvent[] = [];
  /** The one the player sits in. */
  mine: Loose | null = null;
  /** The last one the player sat in is never tidied away. */
  private kept: Loose | null = null;
  hitBody = -1;
  /** How much more than any other the car the player sits in can take. */
  tough = 1;

  /** Where the last car the player drove stands. */
  get lastDriven(): { x: number; z: number } | null {
    return this.kept && this.kept.from !== 'pad' ? this.kept.car.pos : null;
  }

  /** The car on the end of the web, and where the web is stuck, in its frame. */
  towing: { item: Loose; at: Vector3; age: number; spot: { at: Vector3; yaw: number } | null; blocked: boolean; over: boolean; stuck: number; hover: number } | null = null;

  onParked: (i: number, on: boolean) => void = () => {};
  readonly poles: Poles;

  private nextId = 1;
  private skip: Vehicle | null = null;
  private steps = 0;
  /** Parked cars and drivers waiting for a quiet moment to come back. */
  private readonly away: { from: Home; i: number }[] = [];
  private readonly obstacles: Obstacle[] = [];
  private readonly parkedGone: Uint8Array;
  private readonly hit = makeRayHit();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();
  private readonly d = new Vector3();
  private readonly n = new Vector3();

  constructor(private readonly world: ColliderWorld, private readonly plan: CityPlan, readonly traffic: Traffic) {
    this.parkedGone = new Uint8Array(plan.cars.length);
    this.poles = new Poles(plan);
    world.bodies = this;
    plan.pads.forEach((_, i) => this.station(i));
  }

  // -------------------------------------------------------------------------
  // Taking cars out, and putting them back
  // -------------------------------------------------------------------------

  /** Puts a helicopter on its pad. */
  private station(i: number): void {
    const spot = this.plan.pads[i];
    const car = new Copter(liveryOf(i));
    car.park(spot.x, spot.y, spot.z, spot.turn);
    this.loose.push({ id: this.nextId++, car, spot, from: 'pad', i, lit: false });
  }

  /** Standing where it belongs, waiting for someone. */
  private atHome(l: Loose): boolean {
    return l.from === 'pad' && l.car.asleep && !l.car.wrecked && Math.hypot(l.car.pos.x - l.spot.x, l.car.pos.z - l.spot.z) < 5 && Math.abs(l.car.pos.y - l.spot.y) < 3;
  }

  /** The helicopters that still fly, for the map. */
  copters(out: { x: number; z: number }[]): { x: number; z: number }[] {
    out.length = 0;
    for (const { car } of this.loose) if (car instanceof Copter && !car.wrecked) out.push(car.pos);
    return out;
  }

  /** Makes a car loose, wherever it is now. */
  free(ref: CarRef): Loose {
    if (ref.from === 'loose') return this.loose.find((l) => l.id === ref.i)!;
    const spot = ref.from === 'traffic' ? this.traffic.spots[ref.i] : this.plan.cars[ref.i];
    const car = new Vehicle(kindOf(spot), paintOf(spot));
    if (ref.from === 'traffic') {
      car.place(spot.x, 0, this.traffic.z(ref.i), spot.turn, 0, this.traffic.speeds[ref.i]);
      this.traffic.take(ref.i);
    } else {
      car.place(spot.x, 0, spot.z, spot.turn);
      this.world.setSolid(this.world.parkedFrom + ref.i, false);
      this.parkedGone[ref.i] = 1;
      this.onParked(ref.i, false);
    }
    const item: Loose = { id: this.nextId++, car, spot, from: ref.from, i: ref.i, lit: ref.from === 'traffic' };
    this.loose.push(item);
    if (this.loose.length > MOST + this.plan.pads.length) this.dropFarthest(car.pos);
    return item;
  }

  private dropFarthest(from: Vector3): void {
    let worst: Loose | null = null;
    let far = 0;
    for (const l of this.loose) {
      if (l === this.mine || l === this.kept || l === this.towing?.item || l.from === 'pad') continue;
      const d = l.car.pos.distanceToSquared(from);
      if (d > far) [worst, far] = [l, d];
    }
    if (worst) this.remove(worst);
  }

  private remove(item: Loose): void {
    const k = this.loose.indexOf(item);
    if (k < 0) return;
    this.loose.splice(k, 1);
    if (this.towing?.item === item) this.towing = null;
    if (this.kept === item) this.kept = null;
    this.away.push({ from: item.from, i: item.i });
  }

  /** Once a frame: tidies up far away, and tells the traffic what is in the road. */
  tend(dt: number, player: Vector3, onFoot: boolean): void {
    for (const l of [...this.loose]) {
      const { pos } = l.car;
      const d = Math.hypot(pos.x - player.x, pos.z - player.z);
      if (pos.y < -2.6) {
        this.events.push({ type: 'splash', at: pos.clone().setY(-3), mine: l === this.mine });
        if (l === this.mine) this.mine = null;
        this.remove(l);
      } else if (d > (l.from === 'pad' && !l.car.wrecked ? STRAY : FORGET) && l !== this.mine && l !== this.kept && l !== this.towing?.item && !this.atHome(l)) this.remove(l);
    }
    if (this.away.length) {
      const next = this.away.shift()!;
      const s = next.from === 'traffic' ? this.traffic.spots[next.i] : next.from === 'pad' ? this.plan.pads[next.i] : this.plan.cars[next.i];
      let back = false;
      if (next.from === 'traffic') back = this.traffic.giveBack(next.i);
      else if (next.from === 'pad') {
        // A new one, when nobody is there to see it arrive and nothing is in its place.
        if (Math.hypot(s.x - player.x, s.z - player.z) > 90 && !this.loose.some((l) => Math.hypot(l.car.pos.x - s.x, l.car.pos.z - s.z) < 10 && l.car.pos.y > s.y - 2)) {
          this.station(next.i);
          back = true;
        }
      }
      else if (Math.hypot(s.x - player.x, s.z - player.z) > FORGET * 0.8 && !this.loose.some((l) => Math.hypot(l.car.pos.x - s.x, l.car.pos.z - s.z) < 6)) {
        this.world.setSolid(this.world.parkedFrom + next.i, true);
        this.parkedGone[next.i] = 0;
        this.onParked(next.i, true);
        back = true;
      }
      if (!back) this.away.push(next);
    }

    this.poles.update(dt, player.x, player.z, FORGET);

    this.obstacles.length = 0;
    for (const { car } of this.loose) {
      if (car.pos.y > 4) continue;
      const ex = Math.abs(car.ahead.x) * car.shape.l + Math.abs(car.right.x) * car.shape.w;
      const ez = Math.abs(car.ahead.z) * car.shape.l + Math.abs(car.right.z) * car.shape.w;
      this.obstacles.push({ x0: car.pos.x - ex, x1: car.pos.x + ex, z0: car.pos.z - ez, z1: car.pos.z + ez, vz: car.vel.z });
    }
    // Drivers also stop for someone in the road.
    if (onFoot && player.y < 2) this.obstacles.push({ x0: player.x - 0.5, x1: player.x + 0.5, z0: player.z - 0.6, z1: player.z + 0.6, vz: 0 });
    this.traffic.watchFor(this.obstacles);
    this.traffic.advance(dt);
    for (const i of this.traffic.horns) this.events.push({ type: 'horn', at: new Vector3(this.traffic.spots[i].x, 1, this.traffic.z(i)) });
    this.traffic.horns.length = 0;
  }

  // -------------------------------------------------------------------------
  // Finding cars
  // -------------------------------------------------------------------------

  /** The car within arm's reach, slow enough to get into. */
  nearest(pos: Vector3, feet: number): CarRef | null {
    let best: CarRef | null = null;
    let near = REACH;
    const look = (from: CarRef['from'], i: number, x0: number, x1: number, z0: number, z1: number, top: number, low = 0) => {
      if (feet > top + 0.4 || feet < low - 1.2) return;
      const d = Math.hypot(Math.max(x0 - pos.x, 0, pos.x - x1), Math.max(z0 - pos.z, 0, pos.z - z1));
      if (d < near) [best, near] = [{ from, i }, d];
    };
    if (feet < 4) {
      const t = this.traffic;
      for (let i = 0; i < t.count; i++) {
        if (t.gone[i] || Math.abs(t.spots[i].x - pos.x) > 4 || Math.abs(t.speeds[i]) > 7.5) continue;
        const k = i * 6;
        look('traffic', i, t.boxes[k], t.boxes[k + 3], t.boxes[k + 2], t.boxes[k + 5], t.boxes[k + 4]);
      }
      const from = this.world.parkedFrom;
      this.world.forEachNear(pos.x, pos.z, 4, (b) => {
        const i = b - from;
        if (i < 0 || i >= this.plan.cars.length || this.parkedGone[i]) return;
        const d = this.world.data;
        const k = b * 6;
        look('parked', i, d[k], d[k + 3], d[k + 2], d[k + 5], d[k + 4]);
      });
    }
    for (const l of this.loose) {
      const { car } = l;
      if (car.wrecked || car.vel.lengthSq() > 56) continue;
      const p = car.toLocal(this.a.copy(pos), this.b);
      const s = car.shape;
      if (p.y < -1.4 || p.y > s.h + 1.6) continue;
      // The one you pulled here beats one that happens to have stopped closer.
      const d = Math.hypot(Math.max(0, Math.abs(p.x) - s.w), Math.max(0, Math.abs(p.z) - s.l)) * 0.45;
      if (d < Math.min(near, REACH * 0.45)) [best, near] = [{ from: 'loose', i: l.id }, d];
    }
    return best;
  }

  /** The middle of a car, for the marker and the web. */
  centreOf(ref: CarRef, out: Vector3): Vector3 | null {
    if (ref.from === 'loose') {
      const l = this.loose.find((q) => q.id === ref.i);
      return l ? out.copy(l.car.pos) : null;
    }
    if (ref.from === 'traffic') {
      if (this.traffic.gone[ref.i]) return null;
      const s = this.traffic.spots[ref.i];
      return out.set(s.x, SHAPES[kindOf(s)].h * 0.5, this.traffic.z(ref.i));
    }
    if (this.parkedGone[ref.i]) return null;
    const s = this.plan.cars[ref.i];
    return out.set(s.x, SHAPES[kindOf(s)].h * 0.5, s.z);
  }

  /** The car nearest to the middle of the view that a web could reach. */
  aim(from: Vector3, view: Vector3): CarRef | null {
    const found: { ref: CarRef; score: number }[] = [];
    let far = TOW_RANGE;
    const look = (ref: CarRef, x: number, y: number, z: number) => {
      const [dx, dy, dz] = [x - from.x, y - from.y, z - from.z];
      const d = Math.hypot(dx, dy, dz);
      if (d > (ref.from === 'loose' ? far : TOW_RANGE) || d < 5.5) return;
      const facing = (dx * view.x + dy * view.y + dz * view.z) / d;
      // A car up close fills more of the view, so it may be further off the middle.
      if (facing < 0.955 - 0.6 / d) return;
      found.push({ ref, score: (1 - facing) * 42 + d * 0.0045 });
    };
    if (from.y < TOW_RANGE) {
      const t = this.traffic;
      for (let i = 0; i < t.count; i++) {
        const x = t.spots[i].x;
        if (t.gone[i] || t.drive[i * 2 + 1] < 0.9 || Math.abs(x - from.x) > TOW_RANGE) continue;
        const z = t.z(i);
        if (Math.abs(z - from.z) < TOW_RANGE) look({ from: 'traffic', i }, x, 0.8, z);
      }
      this.plan.cars.forEach((s, i) => {
        if (!this.parkedGone[i] && Math.abs(s.x - from.x) < TOW_RANGE && Math.abs(s.z - from.z) < TOW_RANGE) look({ from: 'parked', i }, s.x, 0.8, s.z);
      });
    }
    for (const l of this.loose) {
      if (l === this.mine) continue;
      far = l.from === 'pad' ? TOW_FAR : TOW_RANGE;
      look({ from: 'loose', i: l.id }, l.car.pos.x, l.car.pos.y, l.car.pos.z);
    }
    found.sort((p, q) => p.score - q.score);
    for (const f of found.slice(0, 4)) {
      if (!this.centreOf(f.ref, this.a)) continue;
      this.b.subVectors(this.a, from);
      const d = this.b.length();
      if (!this.world.raycast(from, this.b.divideScalar(d), d - 1, null, 0, SMALL)) return f.ref;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Driving
  // -------------------------------------------------------------------------

  enter(ref: CarRef): Loose {
    const item = this.free(ref);
    if (this.towing?.item === item) this.towing = null;
    item.car.towed = false;
    item.car.driven = item.lit = true;
    // Climbing in while it hangs on the web: the rotor catches it before it falls far.
    if (item.car instanceof Copter && item.car.height > 1.5) item.car.revs = Math.max(item.car.revs, 0.9);
    item.car.wake();
    this.mine = this.kept = item;
    return item;
  }

  /** A car of this kind from somewhere out of sight, put down here to be driven. */
  lend(kind: Kind, x: number, z: number, yaw: number): Loose {
    let best = -1;
    let far = 0;
    this.plan.cars.forEach((s, i) => {
      const d = Math.hypot(s.x - x, s.z - z);
      if (this.parkedGone[i] || d <= far || kindOf(s) !== kind) return;
      [best, far] = [i, d];
    });
    const item = this.enter({ from: 'parked', i: best });
    this.put(item, x, z, yaw);
    return item;
  }

  /** Puts a loose car down somewhere else, on its wheels, and clears wrecks out of its way. */
  put(item: Loose, x: number, z: number, yaw: number, speed = 0): void {
    item.car.place(x, 0, z, yaw, Math.sin(yaw) * speed, Math.cos(yaw) * speed);
    for (const l of [...this.loose]) if (l !== item && l.car.pos.y < 6 && Math.hypot(l.car.pos.x - x, l.car.pos.z - z) < 9) this.remove(l);
  }

  /** Steps out: finds a clear spot beside the car and leaves it rolling. True if there was only air to step into. */
  leave(out: Vector3): boolean {
    const item = this.mine;
    if (!item) return false;
    const { car } = item;
    car.driven = false;
    car.controls.lift = 0;
    car.controls.gas = car.controls.steer = 0;
    car.controls.handbrake = item.lit = false;
    this.mine = null;
    const s = car.shape;
    this.skip = car;
    if (car instanceof Copter && car.height > 2.2) {
      // Out of the pilot's door, whatever is below.
      this.skip = null;
      const way = Math.sign(s.seat[0]);
      car.toWorld(way * (s.w + 1), 0.5, 0.5, out);
      this.a.copy(out).setY(out.y + 1);
      this.world.pushOutOfWalls(this.a, 0.42, out.y + 0.1, out.y + 1.8, this.n, { y: 0 });
      out.x = this.a.x;
      out.z = this.a.z;
      return true;
    }
    for (const [x, z] of [[s.w + 0.62, 0.1], [-s.w - 0.62, 0.1], [s.w + 0.62, -1.2], [-s.w - 0.62, -1.2], [0, -s.l - 0.7], [0, s.l + 0.7]]) {
      car.toWorld(x, 0, z, out);
      out.y = this.world.groundAt(out.x, out.z, car.pos.y + 0.7);
      this.a.copy(out).setY(out.y + 1);
      const clear = this.world.pushOutOfWalls(this.a, 0.42, out.y + 0.4, out.y + 1.8, this.n, { y: 0 }) === 0;
      if (clear && Math.abs(out.y - (car.pos.y - car.centre)) < 2.5) {
        this.skip = null;
        return false;
      }
    }
    // Hemmed in on all sides: climb out onto the roof.
    this.skip = null;
    car.toWorld(0, s.h, -0.2, out);
    out.y = Math.max(out.y, this.topAt(out.x, out.z, 1e4, 0));
    return false;
  }

  /** The player is suddenly somewhere else: what they flew does not fall out of the sky. */
  bringHome(): void {
    const item = this.mine;
    if (item?.car instanceof Copter && item.car.height > 2.2) this.remove(item);
    this.mine = item && this.loose.includes(item) ? item : null;
  }

  // -------------------------------------------------------------------------
  // Webs
  // -------------------------------------------------------------------------

  /** Sticks a web to a car. It comes to you by itself. */
  tow(ref: CarRef, me: Puller): Loose {
    this.drop();
    const item = this.free(ref);
    const { car } = item;
    car.towed = true;
    car.wake();
    // The web lands on the side that faces you.
    car.toLocal(me.pos, this.a);
    const s = car.shape;
    const at = new Vector3(clamp(this.a.x, -s.w, s.w) * 0.8, s.h * 0.72, clamp(this.a.z, -s.l, s.l) * 0.62);
    this.towing = { item, at, age: 0, spot: me.standing ? this.landing(me, car) : null, blocked: false, over: false, stuck: 0, hover: 0 };
    if (!this.towing.spot) this.towing.hover = this.openAir(me);
    car.vel.y += 2.4;
    if (item.from === 'parked') this.events.push({ type: 'alarm', id: item.id });
    return item;
  }

  drop(): void {
    if (!this.towing) return;
    this.towing.item.car.towed = false;
    this.towing = null;
    this.events.push({ type: 'dropped' });
  }

  /** World position of the web's far end. */
  webEnd(out: Vector3): Vector3 | null {
    const t = this.towing;
    return t ? t.item.car.toWorld(t.at.x, t.at.y, t.at.z, out) : null;
  }

  /** A flat, empty place near the player that a car fits in, side-on, nearest to where they look. */
  private landing(me: Puller, car: Vehicle): { at: Vector3; yaw: number } | null {
    const { world } = this;
    const { air, w: wide, l: half } = car.shape;
    // A helicopter needs room for its skids. The tail may stick out over an edge, but not into a wall.
    const s = air ? { w: air.skids[0] + 0.1, l: air.skids[1] + 0.35 } : { w: wide, l: half };
    const dir = new Vector3();
    const across = new Vector3();
    for (const reach of [3.2, 4.2, 5.4, 7]) {
      for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.5, -1.5, 2.2, -2.2, Math.PI]) {
        yawForward(me.yaw + off, dir);
        rightOf(dir, across);
        for (const turned of [0, 1]) {
          // First with the doors towards you, then nose-on.
          const [u, v] = turned ? [across, dir] : [dir, across];
          const far = turned ? reach + 1.2 : reach;
          const [cx, cz] = [me.pos.x + dir.x * far, me.pos.z + dir.z * far];
          this.skip = car;
          // You may be up on the parapet, with the roof a step below.
          const floor = world.groundAt(cx, cz, me.feet + 1.4, 0);
          let ok = Math.abs(floor - me.feet) < 2.2;
          for (let i = -1; i <= 1 && ok; i++) {
            for (let j = -2; j <= 2 && ok; j++) {
              const x = cx + u.x * i * (s.w + 0.25) + v.x * j * 0.5 * (s.l + 0.3);
              const z = cz + u.z * i * (s.w + 0.25) + v.z * j * 0.5 * (s.l + 0.3);
              ok = Math.abs(world.groundAt(x, z, floor + 1.4, 0) - floor) < 0.35;
              if (ok) {
                this.a.set(x, floor + 1, z);
                ok = world.pushOutOfWalls(this.a, 0.12, floor + 0.45, floor + 1.6, this.n, { y: 0 }) === 0;
              }
            }
          }
          this.skip = null;
          if (!ok) continue;
          // Either way round will do: take the smaller turn.
          let yaw = Math.atan2(v.x, v.z);
          if (Math.abs(angleDelta(car.yaw, yaw)) > Math.PI / 2) yaw += Math.PI;
          if (air) {
            const fits = (at: number) => [2.6, 3.8, 5, 5.8].every((d) => {
              this.a.set(cx - Math.sin(at) * d, floor + 1.6, cz - Math.cos(at) * d);
              return world.pushOutOfWalls(this.a, 0.45, floor + 1.35, floor + 2.6, this.n, { y: 0 }) === 0;
            });
            if (!fits(yaw)) yaw += Math.PI;
            if (!fits(yaw)) continue;
          }
          return { at: new Vector3(cx, floor + car.centre + 0.25, cz), yaw };
        }
      }
    }
    return null;
  }

  /** With nowhere to put it down, it hangs in the air in front of you, or wherever there is room. As an angle from where you look. */
  private openAir(me: Puller): number {
    const from = this.a.copy(me.pos).setY(me.pos.y + 0.5);
    for (const off of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
      if (!this.world.raycast(from, yawForward(me.yaw + off, this.b), 9, null, 1.2, SMALL)) return off;
    }
    return 0;
  }

  private haul(dt: number, me: Puller): void {
    const t = this.towing!;
    const { car } = t.item;
    t.age += dt;
    const { a: goal, b: gap, c: want } = this;
    if (!t.spot && this.steps % 30 === 0) {
      if (me.standing) t.spot = this.landing(me, car);
      if (!t.spot) t.hover = this.openAir(me);
    }
    const flies = car instanceof Copter;
    if (t.spot && (!me.standing || Math.hypot(t.spot.at.x - me.pos.x, t.spot.at.z - me.pos.z) > 9 || Math.abs(t.spot.at.y - me.feet) > 3)) t.spot = me.standing ? this.landing(me, car) : null;
    if (t.spot) goal.copy(t.spot.at);
    else {
      // A helicopter hangs close enough to climb in.
      yawForward(me.yaw + t.hover, goal).multiplyScalar(flies ? 3.4 : 6.5).add(me.pos);
      goal.y += flies ? 0.3 : 0.4;
    }
    // A helicopter lines itself up before it comes down, or the tail sweeps things off the roof.
    const askew = flies && t.spot ? Math.abs(angleDelta(car.yaw, t.spot.yaw)) : 0;
    if (askew > 0.09) goal.y += 1.9;
    gap.subVectors(goal, car.pos);
    const far = gap.length();
    const flat = Math.hypot(gap.x, gap.z);

    if (this.steps % 5 === 0) {
      t.blocked = far > 2.5 && this.world.raycast(car.pos, this.d.copy(gap).divideScalar(far), far - 0.5, this.hit, 0.75, SMALL);
      this.n.copy(this.hit.normal);
      // High enough to go across, and then down?
      t.over = t.blocked && (car.pos.y > 520 || (flat > 1 && !this.world.raycast(car.pos, this.d.copy(gap).setY(0).divideScalar(flat), flat, null, 0.9, SMALL)));
      // Give up rather than wedge it somewhere for ever.
      t.stuck = car.vel.lengthSq() < 4 && far > 3 ? t.stuck + 1 : 0;
    }
    const lifting = gap.y > 0.9 || t.blocked;
    // Right above it there is only one way to go.
    const above = flat < 1.4 && gap.y < 0;
    if (t.over && gap.y < 0 && !above) want.set(gap.x, 0, gap.z).multiplyScalar(Math.min(30, 2 + flat * 1.6) / flat);
    else if ((t.blocked && !above) || gap.y > Math.max(3, flat * 1.2)) {
      // Straight up the front of the building first, then in over the edge.
      want.set(0, 27, 0);
      if (t.blocked && this.hit.normal.y === 0) want.addScaledVector(this.hit.normal, 2.4);
      else want.addScaledVector(gap.setY(0), 5 / Math.max(5, flat));
    } else {
      const pace = Math.min(flies ? 28 : 36, Math.sqrt(2 * 20 * far) + 1.2);
      want.copy(gap).multiplyScalar(pace / Math.max(far, 0.01));
      if (flat > 6 && gap.y > -4 && lifting) want.y += 5;
    }
    this.d.subVectors(want, car.vel).multiplyScalar(7);
    const flying = lifting || car.pos.y - car.centre > (t.spot ? t.spot.at.y - car.centre : 0) + 1.2 || !t.spot;
    if (!flying) this.d.y = 0;
    this.d.clampLength(0, 78);
    if (flying) this.d.y += CAR_GRAVITY;
    // Most of the pull goes through the middle; the rest tugs where the web sits.
    car.vel.addScaledVector(this.d, dt * 0.86);
    const pull = this.d.length();
    if (pull > 0.1) car.shove(car.toWorld(t.at.x, t.at.y, t.at.z, this.a), this.d.divideScalar(pull), pull * dt * 0.14);
    if (far < 14 && (t.spot || flies)) {
      // Without a place to stand, side-on to you, with the door on your side.
      const off = angleDelta(car.yaw, t.spot?.yaw ?? Math.atan2(car.pos.x - me.pos.x, car.pos.z - me.pos.z) - Math.PI / 2);
      car.spin.y += (off * 9 - car.spin.y * 5) * dt * smoothstep(14 - far, 0, 7) * (flies ? 1.5 : 1);
    }
    car.wake();

    const there = t.spot && flat < 0.45 && Math.abs(goal.y - car.pos.y) < (flies ? 0.5 : 1.1) && askew < 0.09;
    if (there || t.stuck > 26 || (t.spot && t.age > 14)) {
      car.towed = false;
      if (there) {
        car.vel.multiplyScalar(0.25);
        car.spin.multiplyScalar(0.4);
        this.events.push({ type: 'delivered' });
      } else this.events.push({ type: 'dropped' });
      this.towing = null;
    }
  }

  // -------------------------------------------------------------------------
  // One physics step
  // -------------------------------------------------------------------------

  step(dt: number, me: Puller): void {
    this.steps++;
    if (this.towing) this.haul(dt, me);
    for (const l of this.loose) if (!l.car.asleep) this.stir(l, dt);
    for (const l of this.loose) {
      if (l.car.asleep) continue;
      this.skip = l.car;
      l.car.step(dt, this.world, this.poles);
    }
    this.skip = null;
    for (let i = 0; i < this.loose.length; i++) {
      for (let j = i + 1; j < this.loose.length; j++) {
        const [p, q] = [this.loose[i].car, this.loose[j].car];
        if (p.asleep && q.asleep) continue;
        const r = Math.max(p.shape.l, p.shape.air?.tail ?? 0) + Math.max(q.shape.l, q.shape.air?.tail ?? 0) + 0.8;
        if (p.pos.distanceToSquared(q.pos) < r * r) this.collide(p, q);
      }
    }
    for (const l of this.loose) {
      if (!l.car.hits.length) continue;
      const worst = l.car.hits.reduce((m, h) => (h.force > m.force ? h : m));
      if (worst.force > 1.6) {
        const at = l.car.toWorld(worst.at.x, worst.at.y, worst.at.z, new Vector3());
        this.events.push({ type: 'crash', at, force: worst.force, mine: l === this.mine });
        if (l.from === 'parked' && l !== this.mine && worst.force > 2.5) this.events.push({ type: 'alarm', id: l.id });
      }
      if (worst.force > (BLOW[worst.what] - WORN * l.car.damage) * (l === this.mine ? this.tough * (l.car instanceof Copter ? 1.2 : 1) : l.car.towed ? 2 : 1)) this.light(l, 0.05);
    }
    for (const l of [...this.loose]) {
      if (l.car.fuse < 0) continue;
      l.car.fuse -= dt;
      if (l.car.fuse <= 0) this.explode(l);
    }
  }

  // -------------------------------------------------------------------------
  // Explosions
  // -------------------------------------------------------------------------

  private light(l: Loose, seconds: number): void {
    if (!l.car.wrecked && l.car.fuse < 0) l.car.fuse = seconds;
  }

  /** The first car on a line, and how far away it is. Parked ones count as city walls. */
  strike(from: Vector3, dir: Vector3, far: number): { ref: CarRef; distance: number } | null {
    let ref: CarRef | null = null;
    let near = far;
    const slab = (o: number, d: number, lo: number, hi: number, span: [number, number]) => {
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) span[0] = Infinity;
        return;
      }
      const [a, b] = [(lo - o) / d, (hi - o) / d];
      span[0] = Math.max(span[0], Math.min(a, b));
      span[1] = Math.min(span[1], Math.max(a, b));
    };
    const t = this.traffic;
    for (let i = 0; i < t.count; i++) {
      if (t.gone[i] || t.drive[i * 2 + 1] < 0.6 || Math.abs(t.spots[i].x - from.x) > far + 3) continue;
      const k = i * 6;
      const span: [number, number] = [0, near];
      slab(from.x, dir.x, t.boxes[k], t.boxes[k + 3], span);
      slab(from.y, dir.y, t.boxes[k + 1], t.boxes[k + 4], span);
      slab(from.z, dir.z, t.boxes[k + 2], t.boxes[k + 5], span);
      if (span[0] < span[1]) [near, ref] = [span[0], { from: 'traffic', i }];
    }
    for (const l of this.loose) {
      const { car } = l;
      if (l === this.mine || car.pos.distanceTo(from) > far + 6.5) continue;
      const o = car.toLocal(from, this.a);
      const s = car.shape;
      for (const [w, y0, y1, z0, z1] of s.air ? [this.boxOf(s, 0), this.boxOf(s, 1)] : [[s.w, 0, s.h, -s.l, s.l]]) {
        const span: [number, number] = [0, near];
        slab(o.x, dir.dot(car.right), -w, w, span);
        slab(o.y, dir.dot(car.up), y0, y1, span);
        slab(o.z, dir.dot(car.ahead), z0, z1, span);
        if (span[0] < span[1]) [near, ref] = [span[0], { from: 'loose', i: l.id }];
      }
    }
    return ref ? { ref, distance: near } : null;
  }

  /** A parked car, from the number of its box in the city. */
  parkedAt(box: number): CarRef | null {
    const i = box - this.world.parkedFrom;
    return i >= 0 && i < this.plan.cars.length && !this.parkedGone[i] ? { from: 'parked', i } : null;
  }

  /** A rocket arrives. `ref` is the car it hit, if any, `way` how it was flying, and `normal` the wall or floor it hit instead. */
  detonate(at: Vector3, way: Vector3, normal: Vector3 | null, ref: CarRef | null): void {
    const item = ref ? this.free(ref) : null;
    if (item) {
      item.car.vel.addScaledVector(way, 5);
      if (!item.car.wrecked) return this.explode(item);
    }
    this.events.push({ type: 'boom', at: at.clone(), normal, mine: false });
    this.blast(at, null);
  }

  private explode(l: Loose): void {
    const { car } = l;
    const mine = l === this.mine;
    car.wrecked = true;
    l.lit = false;
    car.fuse = -1;
    car.damage = 1;
    car.driven = false;
    car.controls.gas = car.controls.steer = 0;
    car.controls.handbrake = false;
    if (mine) this.mine = null;
    if (this.kept === l) this.kept = null;
    if (this.towing?.item === l) this.drop();
    const at = car.pos.clone();
    car.wake();
    car.vel.multiplyScalar(0.55);
    car.vel.y = Math.max(0, car.vel.y) + 6.5 + Math.random() * 2.5;
    car.spin.x += (Math.random() - 0.5) * 6;
    car.spin.y += (Math.random() - 0.5) * 2;
    car.spin.z += (Math.random() - 0.5) * 6;
    this.events.push({ type: 'boom', at, normal: null, mine });
    this.blast(at, l);
  }

  /** Throws every car nearby, fells posts, and sets off what stands too close. */
  private blast(at: Vector3, source: Loose | null): void {
    const close: { ref: CarRef; d: number }[] = [];
    const look = (ref: CarRef, x: number, z: number) => {
      const d = Math.hypot(x - at.x, 0.7 - at.y, z - at.z);
      if (d < BLAST) close.push({ ref, d });
    };
    if (at.y < BLAST + 2) {
      const t = this.traffic;
      for (let i = 0; i < t.count; i++) if (!t.gone[i] && t.drive[i * 2 + 1] > 0.6 && Math.abs(t.spots[i].x - at.x) < BLAST) look({ from: 'traffic', i }, t.spots[i].x, t.z(i));
      this.plan.cars.forEach((s, i) => !this.parkedGone[i] && Math.abs(s.x - at.x) < BLAST && look({ from: 'parked', i }, s.x, s.z));
    }
    // Never so many that it pushes out the ones already flying.
    close.sort((p, q) => p.d - q.d);
    for (const { ref } of close.slice(0, 9)) this.free(ref);
    for (const l of this.loose) {
      if (l === source) continue;
      const { car } = l;
      const way = new Vector3().subVectors(car.pos, at);
      const d = way.length();
      if (d > BLAST + 1) continue;
      way.y += 1.2 + d * 0.35;
      way.normalize();
      const k = (1 - d / (BLAST + 1)) * Math.sqrt(1300 / car.shape.mass);
      // Off centre, so that it tumbles.
      const p = car.pos.clone().addScaledVector(car.ahead, (Math.random() - 0.5) * 1.6).addScaledVector(UP, -0.35);
      car.wake();
      car.shove(p, way, 13 * k);
      const s = car.shape;
      const side = car.toLocal(at, new Vector3());
      side.set(clamp(side.x, -s.w, s.w), s.h * 0.45, clamp(side.z, -s.l, s.l));
      car.record(side, way.clone(), 9 * k, 'car');
      // Yours is spared, or every bad crash would be the end of it.
      if (d < CHAIN && l !== this.mine) this.light(l, 0.18 + Math.random() * 0.5);
      if (l.from === 'parked' && l !== this.mine) this.events.push({ type: 'alarm', id: l.id });
    }
    const posts = new Set<Pole>();
    for (const dx of [-5, 0, 5]) for (const dz of [-5, 0, 5]) for (const p of this.poles.near(at.x + dx, at.z + dz, [])) posts.add(p);
    if (at.y < 9) {
      for (const p of posts) {
        const [dx, dz] = [p.x - at.x, p.z - at.z];
        const d = Math.hypot(dx, dz);
        if (d < 7 && p.kind !== 'tree') this.poles.topple(p, (dx / (d + 0.1)) * 14, (dz / (d + 0.1)) * 14);
      }
    }
  }

  /** Turns traffic and parked cars that are about to be touched into loose ones. */
  private stir(l: Loose, dt: number): void {
    const { car } = l;
    if (car.pos.y > 5) return;
    const ahead = 0.12 + car.vel.length() * dt * 2;
    const t = this.traffic;
    for (let i = 0; i < t.count; i++) {
      if (t.gone[i] || Math.abs(t.spots[i].x - car.pos.x) > 5.5) continue;
      const k = i * 6;
      if (t.boxes[k + 2] > car.pos.z + 6 || t.boxes[k + 5] < car.pos.z - 6) continue;
      if (this.overlaps(car, t.boxes, k, ahead)) this.free({ from: 'traffic', i });
    }
    const from = this.world.parkedFrom;
    const found: number[] = [];
    this.world.forEachNear(car.pos.x, car.pos.z, 4, (b) => {
      const i = b - from;
      if (i >= 0 && i < this.plan.cars.length && !this.parkedGone[i] && this.overlaps(car, this.world.data, b * 6, ahead)) found.push(i);
    });
    for (const i of found) this.free({ from: 'parked', i });
  }

  /** Seen from above: does a car touch an upright box? */
  private overlaps(car: Vehicle, d: ArrayLike<number>, k: number, grow: number): boolean {
    if (car.pos.y - car.centre > d[k + 4] + 0.3) return false;
    const s = car.shape;
    const [cx, cz] = [(d[k] + d[k + 3]) / 2 - car.pos.x, (d[k + 2] + d[k + 5]) / 2 - car.pos.z];
    const [hx, hz] = [(d[k + 3] - d[k]) / 2, (d[k + 5] - d[k + 2]) / 2];
    // Lying on its side a car covers other ground: allow for its height too.
    const lean = 1 - Math.abs(car.up.y);
    const w = s.w + lean * s.h * 0.5 + grow;
    const l = s.l + grow;
    const len = Math.hypot(car.ahead.x, car.ahead.z);
    const [ax, az] = len > 0.2 ? [car.ahead.x / len, car.ahead.z / len] : [0, 1];
    if (Math.abs(cx) > hx + Math.abs(ax) * l + Math.abs(az) * w) return false;
    if (Math.abs(cz) > hz + Math.abs(az) * l + Math.abs(ax) * w) return false;
    if (Math.abs(cx * ax + cz * az) > l + Math.abs(ax) * hx + Math.abs(az) * hz) return false;
    return Math.abs(cx * az - cz * ax) <= w + Math.abs(az) * hx + Math.abs(ax) * hz;
  }

  /** Two loose cars: corners of each against the body of the other. */
  private collide(p: Vehicle, q: Vehicle): void {
    let worst = 0;
    const at = new Vector3();
    const way = new Vector3();
    const fix = new Vector3();
    for (const [one, two, sign] of [[p, q, 1], [q, p, -1]] as const) {
      const s = two.shape;
      for (let i = 0; ; i++) {
        const c = one.corner(i, this.a);
        if (!c) break;
        const l = two.toLocal(c, this.b);
        if (Math.abs(l.x) >= s.w || Math.abs(l.z) >= s.l || l.y <= 0 || l.y >= s.h) continue;
        // The bonnet and boot are lower than the roof.
        if (l.y > s.h * 0.64 && (l.z > s.cabin[3] || l.z < s.cabin[0])) continue;
        const side = s.w - Math.abs(l.x);
        const end = s.l - Math.abs(l.z);
        const top = s.h - l.y;
        let deep: number;
        if (top < side && top < end && top < 0.4) {
          this.n.copy(two.up);
          deep = top;
        } else if (side < end) {
          this.n.copy(two.right).multiplyScalar(Math.sign(l.x));
          deep = side;
        } else {
          this.n.copy(two.ahead).multiplyScalar(Math.sign(l.z));
          deep = end;
        }
        const n = this.n.multiplyScalar(sign);
        // From here on `n` pushes p away from q.
        if (deep > 0.01) fix.addScaledVector(n, Math.max(0, deep * 0.5 - fix.dot(n)));
        p.velocityAt(c, this.c).sub(q.velocityAt(c, this.d));
        const into = -this.c.dot(n);
        if (into <= 0) continue;
        const [mp, mq] = [p.shape.mass, q.shape.mass];
        const give = p.give(c, n) / mp + q.give(c, n) / mq;
        const j = (into * (into > 2 ? 1.18 : 1)) / give;
        if (into > 0.3) {
          p.wake();
          q.wake();
        }
        p.shove(c, n, j / mp);
        q.shove(c, n, -j / mq);
        const slip = this.c.addScaledVector(n, into);
        const speed = slip.length();
        if (speed > 0.1) {
          slip.divideScalar(speed);
          const rub = Math.min(0.32 * j, speed / (p.give(c, slip) / mp + q.give(c, slip) / mq));
          p.shove(c, slip, -rub / mp);
          q.shove(c, slip, rub / mq);
        }
        if (j > worst) {
          worst = j;
          at.copy(c);
          way.copy(n);
        }
      }
    }
    const total = p.shape.mass + q.shape.mass;
    p.pos.addScaledVector(fix, q.shape.mass / total);
    q.pos.addScaledVector(fix, -p.shape.mass / total);
    if (worst / Math.min(p.shape.mass, q.shape.mass) > 1.6) {
      p.record(p.toLocal(at, new Vector3()), way, worst / p.shape.mass, 'car');
      q.record(q.toLocal(at, new Vector3()), way.negate(), worst / q.shape.mass, 'car');
    }
  }

  // -------------------------------------------------------------------------
  // For the player to stand on and bump into
  // -------------------------------------------------------------------------

  /** A car as two boxes: the body, and the cabin on top. Or a helicopter: the cabin, and the tail. */
  private boxOf(s: Vehicle['shape'], k: number): readonly [number, number, number, number, number] {
    if (s.air) return k === 0 ? [s.w, 0.1, s.h, -1.7, s.l - 0.1] : [0.2, s.air.boom[0], s.air.boom[1], -s.air.tail, -1.7];
    return k === 0 ? [s.w, 0.1, s.h * 0.64, -s.l, s.l] : [s.w * s.roof, s.h * 0.64, s.h, s.cabin[1] - 0.15, s.cabin[2] + 0.2];
  }

  topAt(x: number, z: number, fromY: number, margin: number): number {
    let best = -Infinity;
    this.hitBody = -1;
    for (const l of this.loose) {
      const { car } = l;
      if (car === this.skip || car === this.mine?.car || car.towed) continue;
      const far = car.shape.air ? 6.4 : 3.6;
      if (Math.abs(car.pos.x - x) > far || Math.abs(car.pos.z - z) > far) continue;
      // Straight down through the car, in its own frame.
      const o = car.toLocal(this.c.set(x, car.pos.y + 5, z), this.d);
      const [dx, dy, dz] = [-car.right.y, -car.up.y, -car.ahead.y];
      for (let k = 0; k < 2; k++) {
        const [w, y0, y1, z0, z1] = this.boxOf(car.shape, k);
        let near = -1e9;
        let far = 1e9;
        for (const [p, d, lo, hi] of [[o.x, dx, -w - margin, w + margin], [o.y, dy, y0, y1], [o.z, dz, z0 - margin, z1 + margin]]) {
          if (Math.abs(d) < 1e-6) {
            if (p < lo || p > hi) near = 1e9;
            continue;
          }
          const [a, b] = [(lo - p) / d, (hi - p) / d];
          near = Math.max(near, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
        }
        if (near > far) continue;
        const top = car.pos.y + 5 - near;
        if (top <= fromY && top > best) {
          best = top;
          this.hitBody = this.loose.indexOf(l);
        }
      }
    }
    return best;
  }

  push(pos: Vector3, radius: number, yLow: number, yHigh: number, normal: Vector3, topOut: { y: number }): number {
    let deepest = 0;
    this.hitBody = -1;
    for (const l of this.loose) {
      const { car } = l;
      if (car === this.skip || car === this.mine?.car || car.towed) continue;
      const far = car.shape.air ? 6.8 : 4;
      if (Math.abs(car.pos.x - pos.x) > far || Math.abs(car.pos.z - pos.z) > far || Math.abs(car.pos.y - (yLow + yHigh) / 2) > 4) continue;
      for (let k = 0; k < 2; k++) {
        const [w, y0, y1, z0, z1] = this.boxOf(car.shape, k);
        for (const y of [yLow + 0.02, (yLow + yHigh) / 2, yHigh]) {
          const p = car.toLocal(this.c.set(pos.x, y, pos.z), this.d);
          if (p.y < y0 - 0.02 || p.y > y1) continue;
          const [qx, qz] = [clamp(p.x, -w, w), clamp(p.z, z0, z1)];
          let [nx, nz] = [p.x - qx, p.z - qz];
          let deep: number;
          const dist = Math.hypot(nx, nz);
          if (dist > radius) continue;
          if (dist > 1e-5) {
            nx /= dist;
            nz /= dist;
            deep = radius - dist;
          } else {
            const [side, end] = [w - Math.abs(p.x), Math.min(p.z - z0, z1 - p.z)];
            [nx, nz] = side < end ? [Math.sign(p.x) || 1, 0] : [0, z1 - p.z < p.z - z0 ? 1 : -1];
            deep = Math.min(side, end) + radius;
          }
          this.b.set(0, 0, 0).addScaledVector(car.right, nx).addScaledVector(car.ahead, nz).setY(0);
          if (this.b.lengthSq() < 0.05) continue;
          this.b.normalize();
          pos.addScaledVector(this.b, deep);
          if (deep > deepest) {
            deepest = deep;
            normal.copy(this.b);
            topOut.y = car.pos.y - car.centre + y1;
            this.hitBody = this.loose.indexOf(l);
          }
        }
      }
    }
    return deepest;
  }

  /** How fast the car under someone's feet carries them. */
  carry(body: number, at: Vector3, out: Vector3): Vector3 {
    const l = this.loose[body];
    return l ? l.car.velocityAt(at, out) : out.set(0, 0, 0);
  }
}

import { Quaternion, Vector3 } from 'three';
import { BODY, MOVE, SWING, tuning } from '../config';
import { Anchor, AnchorFinder } from '../physics/anchors';
import { ColliderWorld, NOT_BUILDINGS, SMALL, makeRayHit } from '../physics/colliders';
import { UP, angleDelta, approach, clamp, damp, lerp, rightOf, rotateY, smoothstep, yawForward } from '../physics/math';
import { Rope } from '../physics/rope';

export type MoveState = 'AIR' | 'SWING' | 'ZIP' | 'WALL' | 'GROUND' | 'DRIVE';

export interface PlayerInput {
  /** -1 = A, 1 = D. */
  moveX: number;
  /** -1 = S, 1 = W. */
  moveY: number;
  /** Space is down. */
  web: boolean;
  /** Space went down / came up since the last step. */
  webPressed: boolean;
  webReleased: boolean;
  dive: boolean;
  /** Where the camera looks. */
  yaw: number;
  pitch: number;
}

export type LandingKind = 'soft' | 'heavy' | 'roll';

/** Things that happened during a step, for the visuals to react to. */
export type PlayerEvent =
  | { type: 'attach' }
  | { type: 'release'; quality: number }
  | { type: 'zip' }
  | { type: 'jump' }
  | { type: 'wall' }
  | { type: 'vault' }
  | { type: 'land'; kind: LandingKind; impact: number }
  | { type: 'bump' }
  | { type: 'respawn' };

const POP_TIME = 0.12;

/**
 * Moves the player. Knows nothing about graphics: it reads an input, advances
 * position and velocity by one fixed step, and reports a state and some events.
 */
export class PlayerController {
  /** Hips. */
  readonly pos = new Vector3();
  /** Position one step ago, so rendering can blend between steps. */
  readonly prev = new Vector3();
  readonly vel = new Vector3();
  state: MoveState = 'AIR';

  readonly rope = new Rope();
  /** Where Space would send a web right now: a swing, a ledge to zip to, or nothing. */
  readonly target: Anchor = { point: new Vector3(), normal: new Vector3(), score: 0 };
  targetKind: 'swing' | 'ledge' | 'none' = 'none';

  /** Horizontal direction of travel. */
  readonly heading = new Vector3(0, 0, 1);
  /** Outward direction of the wall being run on. */
  readonly wallNormal = new Vector3();
  /** Where a zip is pulling to, and where its two webs are stuck. */
  readonly zipPoint = new Vector3();
  readonly zipEnds = [new Vector3(), new Vector3()] as const;
  zipKind: 'burst' | 'ledge' = 'burst';
  /** Which way the last (re)start faced. */
  spawnYaw = 0;

  /** Seconds left of a landing recovery, and which one. */
  recovery = 0;
  recoveryKind: LandingKind = 'soft';
  /** Seconds since the feet last left something. */
  airTime = 0;
  stateTime = 0;
  /** -1 = the last web went left, 1 = right. Decides which hand is used. */
  hand = 1;
  onStreet = false;
  /** Head-first, on purpose. */
  diving = false;
  /** Seconds until the feet touch something, while falling. Large when nothing is close. */
  touchdown = 9;
  /** On a web, but with feet on something. */
  footing = false;
  /** In the apartment: no webs, no wall runs, and a ceiling. */
  indoors = false;
  /** At the wheel: which way the car is turned, and its steering, -1 to 1. */
  readonly seat = { turn: new Quaternion(), steer: 0, flying: false };
  /** Where a web is pulling a car from, and with which hand. */
  pulling: Vector3 | null = null;
  pullHand = 1;

  readonly events: PlayerEvent[] = [];
  readonly finder: AnchorFinder;

  private time = 0;
  private steps = 0;
  /** With Space held, webs fire by themselves from this moment on. */
  private autoWebAt = Infinity;
  /** Until then, Space still jumps although the feet have just left an edge. */
  private graceUntil = 0;
  private zipReadyAt = 0;
  private zipsLeft = MOVE.zipCharges;
  private wallReadyAt = 0;
  private pressStartedSwing = false;
  /** Pace a runner has built up to. */
  private pace = 0;
  private planeHold = 0.9;
  private stalled = 0;
  /** The moving car underfoot, or -1. */
  private riding = -1;
  /** The loose car underfoot, or -1. */
  private ridingBody = -1;
  /** Still on the first pass of this swing, before it has come to a stop and turned back. */
  private firstArc = true;
  private readonly pop = new Vector3();
  private popLeft = 0;
  private vaultFrom = new Vector3();
  private vaultTo = new Vector3();
  private vaulting = 0;
  private vaultTime = 0.3;
  /** How far an overhang pushes you out on the way up. */
  private vaultOut = 0;

  private readonly ledges = [0, 1, 2].map(() => ({ at: new Vector3(), score: 0 }));
  private readonly ledgeBox = new Float64Array(6);
  private readonly spawn = new Vector3();
  private readonly chest = new Vector3();
  private readonly view = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly wish = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly normal = new Vector3();
  private readonly top = { y: 0 };
  private readonly spareNormal = new Vector3();
  private readonly spareTop = { y: 0 };
  private readonly hit = makeRayHit();

  constructor(private readonly world: ColliderWorld) {
    this.finder = new AnchorFinder(world);
  }

  /** Puts the player on their feet at a spot, given as the surface height. */
  respawn(x: number, y: number, z: number, yaw: number): void {
    this.spawn.set(x, y, z);
    this.spawnYaw = yaw;
    this.pace = 0;
    this.pos.set(x, this.world.groundAt(x, z, y + 2) + BODY.feet, z);
    this.prev.copy(this.pos);
    this.indoors = this.world.isIndoors(x, this.pos.y, z);
    this.vel.set(0, 0, 0);
    yawForward(yaw, this.heading);
    this.rope.release();
    this.setState('GROUND');
    // Long enough on the ledge to have settled into a crouch.
    this.stateTime = 1;
    this.recovery = 0;
    this.vaulting = 0;
    this.footing = false;
    this.popLeft = 0;
    this.autoWebAt = Infinity;
    this.zipsLeft = MOVE.zipCharges;
    this.events.push({ type: 'respawn' });
  }

  /** Puts the player in mid-air, already moving. */
  launch(x: number, y: number, z: number, yaw: number, speed: number): void {
    const { x: sx, y: sy, z: sz } = this.spawn;
    this.respawn(x, y, z, yaw);
    // The river still sends you to the last place you stood.
    this.spawn.set(sx, sy, sz);
    this.pos.set(x, y, z);
    this.prev.copy(this.pos);
    this.indoors = false;
    this.vel.copy(this.heading).multiplyScalar(speed);
    this.airTime = 0;
    this.setState('AIR');
  }

  /** Height of whatever is on top at a spot, or null over the river. */
  surfaceAt(x: number, z: number): number | null {
    return this.world.isLand(x, z) ? this.world.groundAt(x, z, 2000) : null;
  }

  /** Puts the player on top of whatever stands at a spot. False over the river. */
  teleport(x: number, z: number, yaw: number): boolean {
    const y = this.surfaceAt(x, z);
    if (y === null) return false;
    this.respawn(x, y, z, yaw);
    return true;
  }

  /** 0 to 1 while climbing over a ledge, otherwise null. */
  get vaultProgress(): number | null {
    return this.vaulting > 0 ? clamp(this.vaulting / this.vaultTime, 0, 1) : null;
  }

  /** Outward direction of the ledge being climbed over. */
  get ledgeNormal(): Vector3 {
    return this.normal;
  }

  get speed(): number {
    return this.vel.length();
  }

  /** Height of the feet above street level. */
  get altitude(): number {
    return this.pos.y - BODY.feet;
  }

  // -------------------------------------------------------------------------

  step(dt: number, input: PlayerInput): void {
    this.time += dt;
    this.steps++;
    this.stateTime += dt;
    this.prev.copy(this.pos);
    if (this.state === 'DRIVE') {
      this.targetKind = 'none';
      return;
    }
    this.indoors = this.world.isIndoors(this.pos.x, this.pos.y, this.pos.z);
    this.readInput(input);

    if (this.vaulting > 0) this.vault(dt, input);
    else if (this.state === 'SWING') this.swing(dt, input);
    else if (this.state === 'ZIP') this.zip(dt, input);
    else if (this.state === 'WALL') this.wall(dt, input);
    else if (this.state === 'GROUND') this.ground(dt, input);
    else this.air(dt, input);

    this.diving = this.state === 'AIR' && input.dive && this.vel.y < 4;
    this.touchdown = this.state === 'AIR' && this.vel.y < -6 ? (this.pos.y - BODY.feet - this.floorBelow()) / -this.vel.y : 9;
    this.updateTarget(input);

    const v = this.vel;
    const speed = v.length();
    if (speed > 110) v.multiplyScalar(110 / speed);
    const broken = !Number.isFinite(speed + this.pos.x + this.pos.y + this.pos.z);
    if (broken || this.pos.y < this.world.waterLevel + 0.6 + BODY.feet) {
      this.respawn(this.spawn.x, this.spawn.y, this.spawn.z, this.spawnYaw);
    }
  }

  /** Gets into a car. From now on `ride` says where the player is. */
  sit(): void {
    this.rope.release();
    this.vaulting = 0;
    this.footing = this.diving = this.indoors = false;
    this.recovery = 0;
    this.pace = 0;
    this.touchdown = 9;
    this.targetKind = 'none';
    this.setState('DRIVE');
  }

  /** Where the seat is now, and how it moves. `hips` is a world position. */
  ride(hips: Vector3, vel: Vector3, turn: Quaternion, steer: number, flying = false): void {
    this.prev.copy(this.pos);
    this.pos.copy(hips);
    this.vel.copy(vel);
    this.seat.turn.copy(turn);
    this.seat.steer = steer;
    this.seat.flying = flying;
    this.heading.set(0, 0, 1).applyQuaternion(turn).setY(0);
    if (this.heading.lengthSq() < 1e-3) this.heading.set(0, 0, 1);
    this.heading.normalize();
    this.onStreet = this.pos.y < 2.5;
  }

  /** Steps out onto the surface at `feet`, still moving as fast as the car was. */
  stand(feet: Vector3, vel: Vector3): void {
    this.pos.copy(feet);
    this.pos.y += BODY.feet;
    this.prev.copy(this.pos);
    this.vel.copy(vel).multiplyScalar(0.8);
    const fast = this.vel.length() > 5;
    if (fast) {
      this.pos.y += 0.5;
      this.vel.y = Math.max(this.vel.y, 3);
    }
    this.airTime = 0;
    this.autoWebAt = Infinity;
    this.zipsLeft = MOVE.zipCharges;
    this.setState(fast ? 'AIR' : 'GROUND');
  }

  private setState(state: MoveState): void {
    if (this.state !== state) this.stateTime = 0;
    this.state = state;
  }

  /** Works out camera-relative directions once per step. */
  private readInput(input: PlayerInput): void {
    yawForward(input.yaw, this.forward);
    rightOf(this.forward, this.right);
    const cp = Math.cos(input.pitch);
    this.view.set(this.forward.x * cp, Math.sin(input.pitch), this.forward.z * cp);
    this.wish.set(0, 0, 0).addScaledVector(this.forward, input.moveY).addScaledVector(this.right, input.moveX);
    if (this.wish.lengthSq() > 1) this.wish.normalize();
    this.chest.copy(this.pos);
    this.chest.y += BODY.chest;
  }

  private updateHeading(): void {
    const flat = Math.hypot(this.vel.x, this.vel.z);
    if (flat > 2.5) this.heading.set(this.vel.x / flat, 0, this.vel.z / flat);
  }

  // -------------------------------------------------------------------------
  // Webs
  // -------------------------------------------------------------------------

  private findAnchor(input: PlayerInput): boolean {
    if (this.indoors) return false;
    return this.finder.find(
      {
        origin: this.chest,
        velocity: this.vel,
        view: this.view,
        steer: input.moveX,
        maxLength: tuning.ropeMaxLength,
        lastSide: this.hand,
        room: this.pos.y - BODY.feet - this.floorAhead(),
      },
      this.target,
    );
  }

  /** Keeps the reticle's target fresh while no web is attached. */
  private updateTarget(input: PlayerInput): void {
    if (this.state === 'SWING' || this.state === 'ZIP') {
      this.targetKind = 'none';
      return;
    }
    if (this.steps % 4 !== 0) return;
    this.chest.copy(this.pos);
    this.chest.y += BODY.chest;
    if (this.findAnchor(input)) {
      this.targetKind = 'swing';
    } else if (this.state === 'AIR' && this.findLedge()) {
      this.targetKind = 'ledge';
      this.target.point.copy(this.zipPoint);
      this.target.normal.copy(UP);
    } else {
      this.targetKind = 'none';
    }
  }

  private fireWeb(input: PlayerInput): boolean {
    if (this.findAnchor(input)) {
      this.startSwing(input.webPressed);
      return true;
    }
    if (input.webPressed && this.findLedge()) {
      this.startZip('ledge');
      return true;
    }
    return false;
  }

  private startSwing(pressed: boolean): void {
    const t = this.target;
    this.rope.attach(t.point, t.normal, this.chest);
    this.pressStartedSwing = pressed;
    this.planeHold = 0.9 * clamp(tuning.swingAssist, 0, 1);
    this.firstArc = true;
    this.footing = false;
    this.updateHeading();
    rightOf(this.heading, this.tmp);
    this.tmp2.subVectors(t.point, this.pos);
    this.hand = this.tmp2.dot(this.tmp) >= 0 ? 1 : -1;
    this.setState('SWING');
    this.events.push({ type: 'attach' });
  }

  private letGo(auto: boolean): void {
    const v = this.vel;
    if (this.footing) {
      // Standing on something: just drop the web.
      this.rope.release();
      this.footing = false;
      this.recovery = 0;
      this.setState('GROUND');
      this.events.push({ type: 'release', quality: 0 });
      return;
    }
    const angle = this.rope.angle(this.pos, this.heading);
    const speed = v.length();
    // Best release is on the way up, before the arc goes vertical.
    const quality = clamp(1 - Math.abs(angle - 0.62) / 0.7, 0, 1);
    const strength = tuning.releasePop * clamp(speed / 34, 0.2, 1.2) * (auto ? 0.6 : 1);
    // The pop is spread over a few steps, so it reads as a kick and not a cut.
    const low = this.lowness();
    this.pop.copy(this.heading).multiplyScalar(strength * (1.4 + 2.2 * quality) * lerp(0.6, 1, low));
    this.pop.y = strength * (2.2 + 3.2 * quality) * lerp(0.35, 1, low);
    this.popLeft = POP_TIME;
    this.rope.release();
    this.setState('AIR');
    this.airTime = 0;
    this.zipsLeft = MOVE.zipCharges;
    this.autoWebAt = this.time + (auto ? 0.3 : 0.12);
    this.events.push({ type: 'release', quality: auto ? quality * 0.5 : quality });
  }

  private swing(dt: number, input: PlayerInput): void {
    const { pos, vel, rope } = this;
    const assist = tuning.swingAssist;
    const guided = clamp(assist, 0, 1);
    this.updateHeading();

    // Steering bends the path without costing speed. The camera alone steers a
    // little; W, A and D steer firmly.
    const keyed = Math.max(Math.abs(input.moveX), input.moveY);
    this.tmp.copy(this.forward).multiplyScalar(Math.max(0.4, input.moveY)).addScaledVector(this.right, input.moveX);
    const aim = this.alongWalls(Math.atan2(this.tmp.x, this.tmp.z), guided);
    this.steerVelocity(aim, SWING.turnRate * (0.35 + 0.65 * assist) * (keyed > 0 ? 1 : 0.35), dt);
    this.avoidWalls(guided, input.moveX, dt);

    // Extra pull on the way in digs a deep U. Low down, gravity then eases off on
    // the way out, so each arc gives back a little more than it took. High up it
    // does not, and you settle back into the canyon.
    // Once a held swing turns back it is a plain pendulum, the same both ways.
    const inward = rope.angle(pos, this.heading) < 0;
    if (this.firstArc && !inward && rope.age > 0.5 && vel.y < -0.5) this.firstArc = false;
    const down = this.firstArc ? lerp(1, SWING.downPull, guided) : 1;
    const g = tuning.gravity * (inward ? down * (input.dive ? 1.25 : 1) : lerp(down, this.firstArc ? lerp(1, 0.9, guided) : 1, this.lowness()));
    vel.y -= g * dt;

    // Thrust along the arc, towards where the camera looks.
    const speed = vel.length();
    yawForward(aim, this.tmp);
    this.tmp2.subVectors(pos, rope.pivot).normalize();
    this.tmp.addScaledVector(this.tmp2, -this.tmp.dot(this.tmp2));
    let drive = input.moveY > 0 ? 1 : input.moveY < 0 ? -0.8 : this.firstArc ? 0.45 : 0;
    // Swinging back, W waits instead of braking, so that it pumps the swing.
    if (!this.firstArc && drive > 0 && vel.dot(this.tmp) < 0) drive = 0;
    if (this.footing) {
      drive = 0;
      this.walk(dt, 1);
    }
    const room = 1 - smoothstep(speed, SWING.cruiseLow, SWING.cruiseHigh);
    const height = lerp(0.12, 1, this.lowness());
    vel.addScaledVector(this.tmp, SWING.thrust * assist * drive * (drive > 0 ? room * height : 1) * dt);

    // Damping only bites at speed, so slow swings keep all their energy.
    vel.multiplyScalar(1 - (0.03 + 0.55 * smoothstep(speed, SWING.softCap, SWING.hardCap)) * dt);

    pos.addScaledVector(vel, dt);

    // Rope length. A light reel-in as the web bites gives a lift; S pulls in for
    // height, Shift lets out for a deeper, faster arc.
    rightOf(this.heading, this.right);
    const lateral = (rope.anchor.x - pos.x) * this.right.x + (rope.anchor.z - pos.z) * this.right.z;
    const towards = clamp(input.moveX * Math.sign(lateral), 0, 1);
    // Hanging still, the help fades and you settle under the web itself.
    const settled = this.firstArc ? 0 : 1 - smoothstep(speed, 4, 14);
    this.planeHold = approach(this.planeHold, guided * lerp(lerp(0.9, 0.3, towards), 0.2, settled), lerp(2.2, 0.5, settled) * dt);
    const planeAssist = this.planeHold;
    let reel = 3.4 * guided * this.lowness() * (1 - smoothstep(rope.age, 0.35, 0.9));
    if (input.moveY < 0) reel += 6;
    if (input.dive) reel -= 6;

    // Pull in faster if the bottom of the arc would hit something.
    const kept = lateral * (1 - planeAssist);
    const headroom = Math.max(SWING.minLength * 0.6, rope.anchor.y - this.floorAhead() - BODY.feet - SWING.clearance);
    const longest = Math.sqrt(headroom * headroom + lateral * lateral - kept * kept);
    if (rope.length > longest && rope.anchor.y > pos.y + SWING.minLength) {
      const angle = rope.angle(pos, this.heading);
      const timeLeft = Math.max(0.3, (-angle * rope.length) / Math.max(8, speed));
      reel = Math.max(reel, clamp((rope.length - longest) / timeLeft, 4, 26));
    }
    this.chest.copy(pos);
    this.chest.y += BODY.chest;
    rope.adjust(this.chest, reel, tuning.ropeMaxLength * 1.1, dt);
    rope.solve(
      this.chest,
      vel,
      { side: this.right, heading: this.heading, planeAssist, redirect: rope.tightAge < SWING.catchTime ? 0.45 + 0.35 * guided : 1 },
      tuning.gravity,
      dt,
    );
    pos.copy(this.chest);
    pos.y -= BODY.chest;

    if (this.collide(input)) return;

    // Letting go by itself, for those who like it: pushing on but going nowhere,
    // say against a back wall, kicks free and tries again.
    this.stalled = vel.length() < 2.5 && input.moveY > 0 ? this.stalled + dt : 0;
    if (this.stalled > 0.8 && tuning.autoRelease) {
      this.stalled = 0;
      rope.release();
      vel.addScaledVector(this.forward, 3).setY(12);
      this.setState('AIR');
      this.airTime = 0;
      this.autoWebAt = this.time + 0.35;
      this.events.push({ type: 'jump' });
      return;
    }

    // Letting go.
    const angle = rope.angle(pos, this.heading);
    if (input.webReleased || !input.web) {
      if (this.pressStartedSwing && rope.age < MOVE.tapTime) {
        rope.release();
        if (this.zipsLeft > 0 && this.time > this.zipReadyAt) this.startZip('burst');
        else this.setState('AIR');
      } else {
        this.letGo(false);
      }
      return;
    }
    const spent = rope.age > 0.45 && angle > 0.2 && vel.y < 1.5;
    if (tuning.autoRelease && (spent || angle > SWING.autoReleaseAngle)) this.letGo(true);
  }

  /** 1 deep in the canyon, 0 up at the rooftops. */
  private lowness(): number {
    return 1 - smoothstep(this.pos.y, SWING.comfortLow, SWING.comfortHigh);
  }

  /** What a falling player will land on. */
  private floorBelow(): number {
    return this.world.groundAt(this.pos.x + this.vel.x * 0.25, this.pos.z + this.vel.z * 0.25, this.pos.y);
  }

  /** Highest surface under the next stretch of the path. */
  private floorAhead(): number {
    let floor = this.world.waterLevel;
    const reach = clamp(Math.hypot(this.vel.x, this.vel.z) * 1.1, 6, 40);
    for (let i = 0; i <= 4; i++) {
      const d = (reach * i) / 4;
      floor = Math.max(floor, this.world.groundAt(this.pos.x + this.heading.x * d, this.pos.z + this.heading.z * d, this.pos.y));
    }
    return floor;
  }

  /** Turns horizontal velocity towards a yaw, at most `rate` radians per second. */
  private steerVelocity(yaw: number, rate: number, dt: number): void {
    const flat = Math.hypot(this.vel.x, this.vel.z);
    if (flat < 2.5) return;
    const delta = angleDelta(Math.atan2(this.vel.x, this.vel.z), yaw);
    if (Math.abs(delta) > 2.4) return;
    const ease = smoothstep(Math.abs(delta), 0, 0.35);
    rotateY(this.vel, clamp(delta, -rate * dt * ease, rate * dt * ease));
    this.updateHeading();
  }

  /**
   * Swing assist, part two: a sloppy aim that points into the side of the canyon
   * is read as "along the canyon". Aiming straight at a wall is taken at face
   * value; that becomes a wall run.
   */
  private alongWalls(yaw: number, strength: number): number {
    const flat = Math.hypot(this.vel.x, this.vel.z);
    if (strength <= 0 || flat < 6) return yaw;
    yawForward(yaw, this.tmp);
    const look = clamp(flat * 1.3, 16, 48);
    if (!this.world.raycast(this.pos, this.tmp, look, this.hit, 1.5, NOT_BUILDINGS) || this.hit.normal.y !== 0) return yaw;
    const closing = -this.tmp.dot(this.hit.normal);
    if (closing > 0.82) return yaw;
    const nearness = 1 - this.hit.distance / look;
    this.tmp.addScaledVector(this.hit.normal, (closing + 0.05) * strength * smoothstep(nearness, 0, 0.45));
    return Math.atan2(this.tmp.x, this.tmp.z);
  }

  /**
   * Swing assist, part three: bends a path that is about to clip a wall so it
   * runs alongside, and keeps a little air between the player and the facades.
   */
  private avoidWalls(strength: number, steer: number, dt: number): void {
    const { world, pos, vel, heading, hit, tmp } = this;
    const flat = Math.hypot(vel.x, vel.z);
    if (strength <= 0 || flat < 9) return;
    const look = clamp(flat * 0.8, 10, 36);
    if (world.raycast(pos, heading, look, hit, 0.8, NOT_BUILDINGS) && hit.normal.y === 0) {
      const closing = -heading.dot(hit.normal);
      if (closing < 0.82) {
        tmp.copy(heading).addScaledVector(hit.normal, closing + 0.06);
        const urgency = 1 - hit.distance / look;
        this.steerVelocity(Math.atan2(tmp.x, tmp.z), strength * (0.8 + 5 * urgency), dt);
      }
    }
    const room = 9;
    for (const side of [-1, 1]) {
      if (steer * side > 0.5) continue;
      rightOf(heading, tmp).multiplyScalar(side);
      if (!world.raycast(pos, tmp, room, hit, 0, NOT_BUILDINGS)) continue;
      const drift = vel.dot(tmp);
      const push = strength * (1 - hit.distance / room);
      vel.addScaledVector(tmp, -(push * 13 + Math.max(0, drift) * push * 3) * dt);
    }
  }

  // -------------------------------------------------------------------------
  // Zips
  // -------------------------------------------------------------------------

  /** Looks for a roof edge near the middle of the view. */
  private findLedge(): boolean {
    if (this.indoors) return false;
    const range = tuning.ropeMaxLength;
    const { chest, view, tmp, tmp2, world, ledgeBox: box } = this;
    // Keep the three best, then take the first that is in plain sight.
    const best = this.ledges;
    for (const l of best) l.score = 0;
    world.forEachNear(chest.x, chest.z, range, (b) => {
      if (!world.isBuilding(b)) return;
      world.readBox(b, box);
      const x = clamp(chest.x + view.x * range * 0.5, box[0] + 1, box[3] - 1);
      const z = clamp(chest.z + view.z * range * 0.5, box[2] + 1, box[5] - 1);
      const y = box[4];
      if (y > chest.y + 20 || y < chest.y - 45) return;
      tmp.set(x - chest.x, y - chest.y, z - chest.z);
      const dist = tmp.length();
      if (dist > range || dist < 9) return;
      const facing = tmp.dot(view) / dist;
      if (facing < 0.88) return;
      let score = facing * facing * (1 - (0.5 * dist) / range);
      tmp.set(x, y, z);
      for (const l of best) {
        if (score <= l.score) continue;
        // Slot it in and pass the old one down the list.
        const old = l.score;
        l.score = score;
        score = old;
        tmp2.copy(l.at);
        l.at.copy(tmp);
        tmp.copy(tmp2);
      }
    });
    for (const l of best) {
      if (l.score <= 0) break;
      tmp.copy(l.at).sub(chest);
      tmp.y += 1.2;
      const dist = tmp.length();
      tmp.divideScalar(dist);
      if (world.raycast(chest, tmp, dist - 1.5, null, 0, SMALL)) continue;
      this.zipPoint.copy(l.at);
      return true;
    }
    return false;
  }

  private startZip(kind: 'burst' | 'ledge'): void {
    this.zipKind = kind;
    this.zipReadyAt = this.time + 0.4;
    if (kind === 'burst') {
      this.zipsLeft--;
      // A burst goes where you look, kept close to level.
      const pitch = clamp(Math.asin(clamp(this.view.y, -1, 1)), -0.25, 0.3);
      this.tmp.copy(this.forward).addScaledVector(this.wish, 0.6).setY(0).normalize();
      this.heading.copy(this.tmp);
      this.zipPoint.copy(this.pos).addScaledVector(this.tmp, 46);
      this.zipPoint.y += Math.tan(pitch) * 46 + 7;
    }
    this.placeZipWebs(kind);
    this.setState('ZIP');
    this.events.push({ type: 'zip' });
  }

  /** A zip fires one web from each hand, a little apart. */
  private placeZipWebs(kind: 'burst' | 'ledge'): void {
    const { tmp, tmp2 } = this;
    tmp2.subVectors(this.zipPoint, this.chest).normalize();
    rightOf(this.heading, tmp);
    this.zipEnds.forEach((end, i) => {
      const side = i === 0 ? -1 : 1;
      if (kind === 'ledge') {
        end.copy(this.zipPoint).addScaledVector(tmp, side * 0.7);
        return;
      }
      end.copy(tmp2).addScaledVector(tmp, side * 0.42).addScaledVector(UP, 0.12).normalize();
      const far = this.world.raycast(this.chest, end, 90, this.hit, 0, NOT_BUILDINGS) ? this.hit.distance : 60;
      end.multiplyScalar(far).add(this.chest);
    });
  }

  private zip(dt: number, input: PlayerInput): void {
    const { pos, vel, tmp } = this;
    if (this.zipKind === 'burst') {
      // Lifts slow players to full pace; fast ones only keep what they have.
      const flat = Math.hypot(vel.x, vel.z);
      const speed = Math.max(MOVE.zipSpeed, Math.min(flat, 50));
      tmp.subVectors(this.zipPoint, pos).normalize().multiplyScalar(speed);
      vel.lerp(tmp, damp(13, dt));
      pos.addScaledVector(vel, dt);
      this.updateHeading();
      if (this.collide(input)) return;
      if (this.stateTime > MOVE.zipTime) {
        vel.y = Math.max(vel.y, 2.5);
        this.setState('AIR');
        this.airTime = 0;
      }
      return;
    }

    // Ledge zip: a straight pull that ends standing on the roof edge.
    tmp.copy(this.zipPoint);
    tmp.y += BODY.feet + 0.5;
    tmp.sub(pos);
    const dist = tmp.length();
    const speed = Math.min(MOVE.ledgeZipSpeed, 16 + this.stateTime * 90);
    tmp.divideScalar(dist);
    this.tmp2.copy(tmp).multiplyScalar(speed);
    vel.lerp(this.tmp2, damp(12, dt));
    this.updateHeading();
    if (dist < Math.max(1.6, speed * dt * 2) || this.stateTime > 2.6) {
      // Pushing on? Spring off the edge and keep going. Otherwise perch on it.
      const launch = input.moveY > 0 || input.web;
      tmp.copy(this.heading).multiplyScalar(0.35).add(this.forward).setY(0).normalize();
      vel.copy(tmp).multiplyScalar(launch ? 29 : 2).setY(launch ? 9 : 1);
      this.setState('AIR');
      this.airTime = 0;
      this.autoWebAt = launch ? this.time + 0.35 : Infinity;
      return;
    }
    if (input.dive || (input.webPressed && this.stateTime > 0.15)) {
      this.setState('AIR');
      this.airTime = 0;
      return;
    }
    pos.addScaledVector(vel, dt);
    this.collide(input);
  }

  // -------------------------------------------------------------------------
  // Air
  // -------------------------------------------------------------------------

  private air(dt: number, input: PlayerInput): void {
    const { pos, vel } = this;
    this.airTime += dt;
    this.updateHeading();

    if (input.webPressed && this.time < this.graceUntil) {
      this.jump(input);
    } else if (input.webPressed) {
      if (this.fireWeb(input)) return;
      this.autoWebAt = this.time;
    } else if (input.web && this.time > this.autoWebAt && vel.y < 5 && this.steps % 3 === 0) {
      if (this.fireWeb(input)) return;
    }

    if (this.popLeft > 0) {
      vel.addScaledVector(this.pop, Math.min(dt, this.popLeft) / POP_TIME);
      this.popLeft -= dt;
    }

    // A short hang at the top of each arc, unless diving.
    const hang = input.dive ? 1 : lerp(0.68, 1, smoothstep(Math.abs(vel.y), 1, 10));
    const g = tuning.gravity * hang * (input.dive ? MOVE.diveGravity : 1);
    vel.y -= g * dt;
    if (vel.y < 0) {
      const terminal = input.dive ? MOVE.diveTerminalSpeed : MOVE.terminalSpeed;
      vel.y += ((tuning.gravity * (input.dive ? MOVE.diveGravity : 1)) / (terminal * terminal)) * vel.y * vel.y * dt;
    }
    const flat = Math.hypot(vel.x, vel.z);
    const drag = 1 - (input.dive ? 0.0004 : 0.0012) * flat * dt;
    vel.x *= drag;
    vel.z *= drag;

    // Air steering: turn what you have, and add speed only up to a limit.
    if (this.wish.lengthSq() > 0.01) {
      const along = (vel.x * this.wish.x + vel.z * this.wish.z) / Math.max(1e-3, this.wish.length());
      const yaw = this.alongWalls(Math.atan2(this.wish.x, this.wish.z), 0.8 * clamp(tuning.swingAssist, 0, 1));
      if (along > 0) this.steerVelocity(yaw, MOVE.airTurnRate, dt);
      if (along < MOVE.airTopSpeed) vel.addScaledVector(this.wish, MOVE.airAccel * dt);
    }
    if (input.dive && vel.y < -8) this.bendDive(dt);
    if (!input.dive) this.avoidWalls(0.6 * clamp(tuning.swingAssist, 0, 1), input.moveX, dt);

    pos.addScaledVector(vel, dt);
    this.collide(input);
  }

  /** A dive follows the eyes: the path curves towards the view and keeps its speed. */
  private bendDive(dt: number): void {
    const { vel, tmp } = this;
    const speed = vel.length();
    // Looking ahead is still a dive: it only gets as shallow as 35 degrees.
    const down = clamp(0.95 - Math.asin(clamp(this.view.y, -1, 1)) * 1.1, 0.62, 1.5);
    tmp.copy(this.forward).multiplyScalar(Math.cos(down)).setY(-Math.sin(down));
    const angle = Math.acos(clamp(vel.dot(tmp) / speed, -1, 1));
    if (angle < 0.02 || angle > 1.9) return;
    const share = Math.min(1, (MOVE.diveSteer * smoothstep(speed, 10, 34) * dt) / angle);
    vel.divideScalar(speed).lerp(tmp, share).normalize().multiplyScalar(speed);
  }

  // -------------------------------------------------------------------------
  // Contact
  // -------------------------------------------------------------------------

  /** Resolves walls, ledges and floors after a move. True if the state changed. */
  private collide(input: PlayerInput): boolean {
    const { pos, vel } = this;
    const feet = pos.y - BODY.feet;
    const prevFeet = this.prev.y - BODY.feet;

    // The apartment's ceiling.
    const ceiling = this.world.ceilingAt(pos.x, pos.z, pos.y);
    if (pos.y + BODY.head > ceiling) {
      pos.y = ceiling - BODY.head;
      vel.y = Math.min(vel.y, 0);
    }

    // Floors first: whatever was under the feet a moment ago.
    const held = this.state === 'SWING' && input.web;
    const reach = this.footing ? MOVE.stepUp : this.indoors ? 0.05 : 0.35;
    const ground = this.world.groundAt(pos.x, pos.z, prevFeet + reach, 0.2, 1);
    this.riding = this.world.floorMover;
    this.ridingBody = this.world.floorBody;
    const wasFooting = this.footing;
    this.footing = false;
    if (feet <= ground) {
      const impact = -vel.y;
      pos.y = ground + BODY.feet;
      if (held) {
        // On a web, a roof or a street is something to skim or run along.
        vel.y = Math.max(0, vel.y);
        this.footing = impact > -0.5;
        this.onStreet = ground < 0.5;
        if (!wasFooting && impact > 5) this.events.push({ type: 'land', kind: 'soft', impact });
      } else if (impact >= -0.01) {
        this.land(ground, impact);
        return true;
      }
    }

    const low = pos.y - BODY.feet + (this.footing ? MOVE.stepUp : 0.35);
    const touched = this.world.pushOutOfWalls(pos, BODY.radius, low, pos.y + BODY.head, this.normal, this.top);
    if (!touched) return false;
    if ((this.world.wallMover >= 0 || this.world.wallBody >= 0) && this.bumped()) return !held;
    const into = -vel.dot(this.normal);
    if (into <= 0) return false;

    // Close enough to the top: go over instead of into.
    const rise = this.top.y - (pos.y - BODY.feet);
    if (rise > 0 && rise < MOVE.ledgeReach && vel.y > -14 && into > 2 && !this.indoors && this.startVault(held)) return true;

    const speed = vel.length();
    const headOn = into / Math.max(speed, 1e-3);
    vel.addScaledVector(this.normal, into);
    // Still on a web: feet to the wall, and most of the bump turns into a run up it.
    if (held && headOn >= 0.7 && speed > 4) vel.y = Math.max(vel.y, 0) + into * 0.55;
    if (held || this.indoors || speed < 4 || this.time < this.wallReadyAt || !this.faceWall()) {
      // Slide along, keep most of the speed, and drift off the wall.
      const left = vel.length();
      if (left > 0.5) vel.multiplyScalar(1 + (0.7 * (speed - left)) / left);
      vel.addScaledVector(this.normal, 0.8);
      return false;
    }
    this.startWallRun(speed, headOn);
    return true;
  }

  /** Snaps `normal` to the wall in front; false when it was only a corner. */
  private faceWall(): boolean {
    this.tmp.copy(this.normal).negate();
    if (!this.world.raycast(this.pos, this.tmp, BODY.radius + 0.8, this.hit, 0, NOT_BUILDINGS) || this.hit.normal.y !== 0) return false;
    this.wallNormal.copy(this.hit.normal);
    return true;
  }

  /** Starts a climb onto the ledge at `top`, if there is room to stand on it. */
  private startVault(keepWeb = false, overhang = 0): boolean {
    const { world, vaultTo } = this;
    vaultTo.copy(this.pos).addScaledVector(this.normal, -(BODY.radius + 0.75));
    vaultTo.y = Math.max(this.top.y, world.groundAt(vaultTo.x, vaultTo.z, this.top.y + 1.5)) + BODY.feet;
    // A set-back tower may stand right behind the edge: keep clear of it.
    world.pushOutOfWalls(vaultTo, BODY.radius, vaultTo.y - BODY.feet + 0.35, vaultTo.y + BODY.head, this.spareNormal, this.spareTop);
    if (world.groundAt(vaultTo.x, vaultTo.z, this.top.y + 1.5) < this.top.y - 0.2) return false;
    this.vaultFrom.copy(this.pos);
    this.vaulting = 1e-4;
    this.vaultOut = overhang > 0.1 ? overhang + 0.12 : 0;
    this.vaultTime = 0.26 + 0.1 * Math.max(0, vaultTo.y - this.pos.y);
    if (!keepWeb) this.rope.release();
    this.footing = false;
    this.setState('GROUND');
    this.events.push({ type: 'vault' });
    return true;
  }

  private vault(dt: number, input: PlayerInput): void {
    if (this.rope.active && !input.web) {
      this.rope.release();
      this.events.push({ type: 'release', quality: 0 });
    }
    this.vaulting += dt;
    const t = clamp(this.vaulting / this.vaultTime, 0, 1);
    // Up first, then over.
    this.pos.lerpVectors(this.vaultFrom, this.vaultTo, smoothstep(t, 0.25, 1));
    // Out and round the cornice, if there is one.
    this.pos.addScaledVector(this.normal, this.vaultOut * Math.sin(Math.PI * smoothstep(t, 0, 0.8)));
    this.pos.y = lerp(this.vaultFrom.y, this.vaultTo.y + 0.25, Math.sin((t * Math.PI) / 2));
    if (t < 1) return;
    this.vaulting = 0;
    const flat = Math.hypot(this.vel.x, this.vel.z);
    this.vel.copy(this.normal).multiplyScalar(-Math.max(5, Math.min(flat, 16)));
    this.vel.y = 1.5;
    this.airTime = 0;
    this.graceUntil = this.time + 0.15;
    this.autoWebAt = Infinity;
    if (this.rope.active) {
      // The web came along over the ledge.
      this.chest.copy(this.pos);
      this.chest.y += BODY.chest;
      this.rope.length = Math.max(this.rope.length, this.rope.anchor.distanceTo(this.chest));
      this.pressStartedSwing = false;
      this.setState('SWING');
    } else {
      this.setState('AIR');
    }
  }

  /** Hit by a moving car: up and over the bonnet. False if you ran into it instead. */
  private bumped(): boolean {
    const { vel, world } = this;
    if (world.wallBody >= 0) {
      const car = world.bodies!.carry(world.wallBody, this.pos, this.tmp);
      const closing = car.dot(this.normal);
      if (closing < 3) return false;
      vel.set(vel.x * 0.4 + car.x * 0.8, Math.max(vel.y, 5 + closing * 0.22), vel.z * 0.4 + car.z * 0.8).addScaledVector(this.normal, 2);
      return this.thrown();
    }
    const speed = world.movers!.speeds[world.wallMover];
    if (this.normal.z * speed < 3) return false;
    vel.set(vel.x * 0.5, Math.max(vel.y, 8.5), speed * 0.8);
    return this.thrown();
  }

  /** Caught by an explosion: thrown by `push`, in m/s. */
  blown(push: Vector3): void {
    if (this.state === 'DRIVE' || this.vaulting > 0) return;
    if (this.state === 'WALL') this.leaveWall();
    this.vel.add(push);
    if (this.state === 'GROUND') {
      if (push.length() < 2.5) return;
      this.pos.y += 0.1;
    }
    this.thrown();
  }

  private thrown(): boolean {
    this.events.push({ type: 'bump' });
    if (this.state === 'SWING') return true;
    this.setState('AIR');
    this.airTime = 0;
    this.autoWebAt = Infinity;
    return true;
  }

  private land(ground: number, impact: number): void {
    const { vel } = this;
    const flat = Math.hypot(vel.x, vel.z);
    this.rope.release();
    this.onStreet = ground < 0.5;
    this.zipsLeft = MOVE.zipCharges;
    this.autoWebAt = Infinity;
    vel.y = 0;

    let kind: LandingKind = 'soft';
    if (impact > MOVE.rollLanding || (flat > 17 && impact > 5)) kind = 'roll';
    else if (impact > MOVE.heavyLanding) kind = 'heavy';
    this.recoveryKind = kind;
    this.recovery = kind === 'roll' ? MOVE.rollTime : kind === 'heavy' ? 0.34 : 0;
    if (kind === 'roll') {
      // Some of the fall comes out as forward speed.
      const speed = clamp(flat * 0.92 + impact * 0.12, 9, 32);
      vel.copy(this.heading).multiplyScalar(speed);
    } else if (kind === 'heavy') {
      vel.multiplyScalar(0.45);
    }
    this.setState('GROUND');
    this.events.push({ type: 'land', kind, impact });
  }

  // -------------------------------------------------------------------------
  // Ground
  // -------------------------------------------------------------------------

  private jump(input: PlayerInput): void {
    const { vel } = this;
    const flat = Math.hypot(vel.x, vel.z);
    vel.y = this.indoors ? MOVE.homeJump : MOVE.jumpSpeed + 0.1 * flat;
    if (!this.indoors) {
      vel.addScaledVector(this.wish, 3);
      if (input.moveY > 0) vel.addScaledVector(this.forward, 2);
    }
    this.airTime = 0;
    this.recovery = 0;
    this.graceUntil = 0;
    // Keep holding Space and the first web follows by itself.
    this.autoWebAt = this.indoors ? Infinity : this.time + 0.2;
    this.setState('AIR');
    this.events.push({ type: 'jump' });
  }

  /** Runs the way the keys point, or comes to a stop. */
  private walk(dt: number, control: number, sprint = false): void {
    const { vel, wish } = this;
    const flat = Math.hypot(vel.x, vel.z);
    if (wish.lengthSq() > 0.01) {
      const top = this.indoors ? (sprint ? MOVE.homeSprint : MOVE.homeSpeed) : sprint ? MOVE.sprintSpeed : MOVE.runSpeed;
      const gain = ((MOVE.runSpeed - MOVE.walkSpeed) / MOVE.runUp) * (sprint ? 1.7 : 1);
      // Follow the real speed closely, so that a stumble or a wall starts it over.
      this.pace = Math.min(top, clamp(this.pace, flat, Math.max(MOVE.walkSpeed, flat + 1)) + gain * dt);
      // Extra speed from a landing fades instead of being clipped.
      const pace = Math.max(this.pace, flat - 12 * dt);
      const yaw = Math.atan2(wish.x, wish.z);
      const off = flat > 1.5 ? Math.abs(angleDelta(Math.atan2(vel.x, vel.z), yaw)) : 0;
      if (off > 0.02 && off < 2.3) {
        // A runner curves into a turn, and slows for a sharp one.
        const turn = (MOVE.groundTurnRate * control * dt) / Math.max(1, flat / 7);
        rotateY(vel, clamp(angleDelta(Math.atan2(vel.x, vel.z), yaw), -turn, turn));
        const slow = 1 - Math.min(0.9, off * 1.1) * 1.6 * dt;
        vel.x *= slow;
        vel.z *= slow;
      }
      const step = MOVE.groundAccel * control * dt * (off >= 2.3 ? 1.6 : off > 0.5 ? 0.35 : 1);
      vel.x = approach(vel.x, wish.x * pace, step);
      vel.z = approach(vel.z, wish.z * pace, step);
    } else {
      const slow = flat < 0.3 ? 0 : Math.exp(-MOVE.groundFriction * dt);
      vel.x *= slow;
      vel.z *= slow;
    }
  }

  private ground(dt: number, input: PlayerInput): void {
    const { pos, vel, world } = this;
    const stepUp = this.indoors ? MOVE.homeStep : MOVE.stepUp;
    this.recovery = Math.max(0, this.recovery - dt);
    this.updateHeading();

    const carried = tuning.autoChain && input.web && !this.indoors && this.recovery <= 0 && this.stateTime > 0.3;
    if (input.webPressed || carried) {
      this.jump(input);
      return;
    }

    const flat = Math.hypot(vel.x, vel.z);
    if (this.recovery > 0 && this.recoveryKind === 'roll') {
      vel.multiplyScalar(1 - 0.7 * dt);
      if (this.wish.lengthSq() > 0.01) this.steerVelocity(Math.atan2(this.wish.x, this.wish.z), 2, dt);
    } else {
      this.walk(dt, this.recovery > 0 ? 0.35 : 1, input.dive);
    }
    vel.y = 0;
    pos.addScaledVector(vel, dt);
    // Riding on the roof of a car.
    if (this.riding >= 0) pos.z += world.movers!.speeds[this.riding] * dt;
    if (this.ridingBody >= 0) {
      world.bodies!.carry(this.ridingBody, pos, this.tmp);
      pos.x += this.tmp.x * dt;
      pos.z += this.tmp.z * dt;
    }

    const feet = pos.y - BODY.feet;
    if (world.pushOutOfWalls(pos, BODY.radius, feet + stepUp, pos.y + BODY.head, this.normal, this.top)) {
      if ((world.wallMover >= 0 || world.wallBody >= 0) && this.bumped()) return;
      const into = -vel.dot(this.normal);
      if (into > 0) {
        const rise = this.top.y - feet;
        if (into > 4 && rise < MOVE.ledgeReach && !this.indoors && this.startVault()) return;
        // Run at a wall and you run up it.
        if (into > 5 && !this.indoors && this.faceWall()) {
          vel.y = 9;
          this.startWallRun(vel.length(), 1);
          return;
        }
        vel.addScaledVector(this.normal, into);
      }
    }

    const ground = world.groundAt(pos.x, pos.z, feet + stepUp);
    this.riding = world.floorMover;
    this.ridingBody = world.floorBody;
    this.onStreet = ground < 0.5;
    if (feet - ground > 0.7) {
      // Ran off an edge.
      this.setState('AIR');
      this.airTime = 0;
      vel.y = flat > 6 ? 2 : 0;
      this.graceUntil = this.time + 0.12;
      this.autoWebAt = Infinity;
      return;
    }
    pos.y = ground + BODY.feet;
  }

  // -------------------------------------------------------------------------
  // Walls
  // -------------------------------------------------------------------------

  /** Turns an impact into a run: up the wall if head-on, along it if not. */
  private startWallRun(speed: number, headOn: number): void {
    const { vel } = this;
    vel.addScaledVector(this.wallNormal, -vel.dot(this.wallNormal));
    vel.y = Math.max(vel.y * 0.5, 0) + speed * 0.62 * headOn * headOn;
    const now = vel.length();
    const wanted = clamp(speed * 0.86, 8, 30);
    if (now > 1) vel.multiplyScalar(wanted / now);
    this.rope.release();
    this.zipsLeft = MOVE.zipCharges;
    this.autoWebAt = Infinity;
    this.setState('WALL');
    this.events.push({ type: 'wall' });
  }

  private wall(dt: number, input: PlayerInput): void {
    const { pos, vel, world, wallNormal: n } = this;

    const carried = tuning.autoChain && input.web && this.stateTime > 0.7;
    if (input.webPressed || carried) {
      // Kick off, away and up. Hold Space and the next web follows.
      vel.multiplyScalar(0.75);
      vel.addScaledVector(n, 9);
      vel.y = Math.max(vel.y, 0) * 0.5 + 10;
      const out = this.forward.dot(n);
      vel.addScaledVector(this.forward, out > -0.3 ? 6 : 0);
      this.leaveWall();
      this.autoWebAt = this.time + 0.18;
      this.events.push({ type: 'jump' });
      return;
    }
    if (input.dive) {
      vel.addScaledVector(n, 4);
      this.leaveWall();
      return;
    }

    // Keys, projected onto the wall. Looking at the wall, W means up.
    const facing = clamp(-this.view.dot(n), 0, 1);
    this.tmp.copy(this.view).addScaledVector(n, facing).addScaledVector(UP, facing * 1.3).multiplyScalar(input.moveY);
    this.tmp.addScaledVector(this.right, input.moveX);
    this.tmp.addScaledVector(n, -this.tmp.dot(n));
    const wishing = this.tmp.lengthSq() > 0.02;
    const speed = vel.length();

    // A run-up carries on along the wall, then turns into a climb. With no keys
    // you slow down, get a grip and hang there.
    if (wishing) {
      this.tmp.normalize();
      const pace = Math.max(MOVE.climbSpeed, speed - MOVE.wallDrag * dt);
      vel.lerp(this.tmp.multiplyScalar(pace), damp(speed > MOVE.wallRunMin ? 5 : 8, dt));
    } else {
      vel.multiplyScalar(Math.exp(-(speed > MOVE.wallRunMin ? 2 : 6) * dt));
      if (speed < 0.05) vel.set(0, 0, 0);
    }
    vel.addScaledVector(n, -vel.dot(n));
    pos.addScaledVector(vel, dt);
    this.updateHeading();

    // Still a wall here?
    this.tmp.copy(n).negate();
    const probe = this.tmp2.copy(pos);
    probe.y -= BODY.feet * 0.6;
    if (world.raycast(probe, this.tmp, BODY.radius + 1.1, this.hit, 0, NOT_BUILDINGS) && this.hit.normal.y === 0) {
      pos.addScaledVector(n, BODY.radius + 0.02 - this.hit.distance);
      // The top is within reach: hands on the edge and over.
      const roof = world.topOf(this.hit.box);
      const rise = roof - (pos.y - BODY.feet);
      if (vel.y > 0.4 && rise > 0 && rise < MOVE.ledgeReach) {
        this.normal.copy(n);
        this.top.y = roof;
        if (this.startVault(false, world.rimOf(this.hit.box))) return;
      }
    } else {
      this.normal.copy(n);
      const inside = this.tmp2.copy(pos).addScaledVector(n, -(BODY.radius + 0.9));
      const feet = pos.y - BODY.feet;
      const roof = world.groundAt(inside.x, inside.z, feet + MOVE.ledgeReach);
      this.top.y = roof;
      if (roof > feet - 1.8 && roof > 1 && this.startVault()) return;
      // Ran off the side of the building.
      vel.addScaledVector(n, 1.5);
      this.leaveWall();
      return;
    }

    // Another wall in the way: turn onto it or stop.
    if (world.pushOutOfWalls(pos, BODY.radius, pos.y - BODY.feet + 0.35, pos.y + BODY.head, this.normal, this.top)) {
      const into = -vel.dot(this.normal);
      if (into > 1) {
        vel.addScaledVector(this.normal, into);
        if (this.faceWall()) vel.y = Math.max(vel.y, into * 0.5);
      }
    }

    const feet = pos.y - BODY.feet;
    const ground = world.groundAt(pos.x, pos.z, feet + 0.5);
    if (feet <= ground && vel.y <= 0) {
      pos.y = ground + BODY.feet;
      this.land(ground, -vel.y);
    }
  }

  private leaveWall(): void {
    this.setState('AIR');
    this.airTime = 0;
    this.wallReadyAt = this.time + 0.25;
    this.autoWebAt = Infinity;
  }
}

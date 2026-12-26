import * as THREE from 'three';
import { cityLit, ShadeMaps } from '../city/atmosphere';
import { BODY, MOVE } from '../config';
import { angleDelta, clamp, damp, lerp, smoothstep, UP } from '../physics/math';
import { dress, Part, Slot } from './body';
import * as moves from './moves';
import { Outfit } from './outfit';
import { PlayerController, PlayerEvent } from './PlayerController';
import { FORE_GRIP, GRIP, LauncherModel, MUZZLE } from '../rocket/launcher';
import { Flow, JOINTS, Joint, Pose, SEAT, bendArm, fromVector, settle, toVector } from './rig';
import { Scarf } from './Scarf';

type Move = 'ground' | 'perch' | 'roll' | 'air' | 'swing' | 'zip' | 'wallrun' | 'climb' | 'vault' | 'drive';

const DEG = 180 / Math.PI;
const DOWN = new THREE.Vector3(0, -1, 0);

/** Colours that do not depend on the outfit. */
const FIXED: Partial<Record<Slot, number>> = { inner: 0xd9d6cd, sole: 0x2a2622, white: 0xe4e1da, dark: 0x1c1a1a, metal: 0x9a9ca0 };
const ROUGH: Partial<Record<Slot, number>> = { skin: 0.62, lip: 0.55, shoes: 0.6, hair: 0.72, metal: 0.35, white: 0.7, dark: 0.45 };

/** The player's body. Watches what the controller does and moves to match. */
export class Avatar {
  readonly object = new THREE.Group();
  readonly scarf: Scarf;
  /** For the wardrobe: stand still and face this yaw, whatever the game is doing. */
  posing: number | null = null;
  /** Face this way on the ground, whichever way the feet go. Null: the way they go. */
  face: number | null = null;
  readonly launcher: LauncherModel;
  /** What the launcher is pointed at, or null to carry it on the back. */
  target: THREE.Vector3 | null = null;
  /** 0 = on the back, 1 = on the shoulder. */
  raised = 0;
  private readonly aimed = new THREE.Vector3(0, 0, 50);
  private recoil = 0;
  private readonly m1 = new THREE.Matrix4();
  private readonly q2 = new THREE.Quaternion();
  private readonly q3 = new THREE.Quaternion();

  private readonly spinner = new THREE.Group();
  private readonly joints = {} as Record<Joint, THREE.Group>;
  private readonly hands: [THREE.Object3D, THREE.Object3D] = [new THREE.Object3D(), new THREE.Object3D()];
  private readonly materials = {} as Record<Slot, THREE.MeshStandardMaterial>;
  private worn = '';
  private scarfOn = false;
  private packed = false;
  private headless = false;
  private readonly nothing = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

  private readonly pose = new Pose();
  private readonly flow = new Flow();
  private move: Move = 'ground';
  private time = 0;
  private phase = 0;
  private idle = 0;
  private dive = 0;
  private bank = 0;
  private push = 0;
  private turn = 0;
  /** Which way the feet go, seen from the body, in radians. */
  private off = 0;
  private readonly look = { yaw: 0, pitch: 0 };
  /** The knees taking up a landing: distance and speed. */
  private squash = 0;
  private squashRate = 0;
  /** Loose weight that lags behind when the body is thrown about. */
  private readonly trail = new THREE.Vector3();
  private readonly trailRate = new THREE.Vector3();

  /** Turns left in the current flip, and which way it goes. */
  private flip = 0;
  private flipAxis = 0;
  private releases = 0;
  private roll = 0;
  /** How far each arm has been taken over to hold a web. */
  private readonly aims = { L: 0, R: 0 };

  private readonly lastVel = new THREE.Vector3();
  private lastYaw = 0;
  private readonly spinRate = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly offsetRate = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly up = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly facing = new THREE.Quaternion();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  constructor(private readonly maps: ShadeMaps, outfit: Outfit) {
    for (const j of JOINTS) {
      const [parent, x, y, z] = SEAT[j];
      const g = (this.joints[j] = new THREE.Group());
      g.position.set(x, y, z);
      (parent ? this.joints[parent] : this.spinner).add(g);
    }
    this.hands[0].position.y = this.hands[1].position.y = -0.3;
    this.joints.foreL.add(this.hands[0]);
    this.joints.foreR.add(this.hands[1]);
    this.object.add(this.spinner);
    this.scarf = new Scarf(maps);
    this.launcher = new LauncherModel(maps);
    this.wear(outfit);
  }

  /** Changes clothes. Only a new shape rebuilds the body; a new colour is instant. */
  wear(o: Outfit): void {
    this.behead(false);
    const shape = [o.top, o.bottom, o.shoes, o.hat, o.hair, o.extra].join();
    if (shape !== this.worn) {
      this.worn = shape;
      const parts = dress(o);
      for (const part of Object.keys(parts) as Part[]) {
        const joint = this.joints[part];
        for (const old of joint.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh)) {
          old.geometry.dispose();
          joint.remove(old);
        }
        for (const slot of Object.keys(parts[part]) as Slot[]) {
          const mesh = new THREE.Mesh(parts[part][slot], this.material(slot));
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          joint.add(mesh);
        }
      }
    }
    const c = o.colours;
    const tint = (slot: Slot, hex: number, k = 1) => this.material(slot).color.setHex(hex).multiplyScalar(k);
    tint('skin', c.skin);
    tint('lip', c.skin).multiply(new THREE.Color(0.82, 0.55, 0.52));
    tint('top', c.top);
    tint('topDark', c.top, 0.7);
    tint('bottom', c.bottom);
    tint('bottomDark', c.bottom, 0.62);
    tint('shoes', c.shoes);
    tint('hat', c.hat);
    tint('hatDark', c.hat, 0.72);
    tint('hair', c.hair);
    tint('extra', c.extra);
    tint('extraDark', c.extra, 0.66);
    this.scarf.material.color.setHex(c.extra);
    this.scarfOn = o.extra === 'scarf';
    this.packed = o.extra === 'backpack';
  }

  private material(slot: Slot): THREE.MeshStandardMaterial {
    return (this.materials[slot] ??= cityLit(
      new THREE.MeshStandardMaterial({ color: FIXED[slot] ?? 0xffffff, roughness: ROUGH[slot] ?? 0.92, metalness: slot === 'metal' ? 0.8 : 0, side: THREE.DoubleSide }),
      this.maps,
      'cloth',
    ));
  }

  /** In first person the head is where the camera is: it only casts its shadow. */
  behead(on: boolean): void {
    if (on === this.headless) return;
    this.headless = on;
    this.launcher.sight.visible = !on;
    for (const c of this.joints.head.children) {
      if (!(c instanceof THREE.Mesh)) continue;
      if (on) {
        c.userData.skin = c.material;
        c.material = this.nothing;
      } else if (c.userData.skin) c.material = c.userData.skin;
    }
  }

  /** Between the eyes, a little in front of the face. */
  eyes(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, 0.135, 0.085).applyMatrix4(this.joints.head.matrixWorld);
  }

  show(on: boolean): void {
    this.object.visible = on;
    this.scarf.mesh.visible = on && this.scarfOn && !this.headless;
    // In the wardrobe it would only hide the clothes,
    // and at the wheel there is no room for it.
    this.launcher.object.visible = on && this.posing === null && this.move !== 'drive';
  }

  /** Where a rocket leaves the tube, and where the blast behind it goes. */
  muzzle(out: THREE.Vector3, back: THREE.Vector3): THREE.Vector3 {
    this.launcher.object.updateMatrixWorld();
    back.set(0, 0, -0.5).applyMatrix4(this.launcher.object.matrixWorld);
    return out.set(0, 0, MUZZLE + 0.1).applyMatrix4(this.launcher.object.matrixWorld);
  }

  kick(): void {
    this.recoil = 1;
    this.launcher.loaded.visible = false;
  }

  /** Forget the past, after being put somewhere else. */
  cut(): void {
    this.flow.cut();
    this.squash = this.squashRate = this.flip = this.roll = this.dive = this.push = this.turn = this.bank = 0;
    this.trail.set(0, 0, 0);
    this.trailRate.set(0, 0, 0);
    this.spinRate.set(0, 0, 0);
    this.idle = 1;
  }

  /** World position of a hand. `side`: -1 = left of travel, 1 = right. */
  handPosition(side: number, out: THREE.Vector3): THREE.Vector3 {
    return this.hands[side < 0 ? 0 : 1].getWorldPosition(out);
  }

  onEvent(e: PlayerEvent, player: PlayerController): void {
    if (e.type === 'release' && e.quality > 0.5 && player.speed > 24 && this.releases++ % 3 === 0) {
      // Now and then a good release earns a flip.
      this.flip = 1;
      this.flipAxis = (this.flipAxis + 1) % 2;
    } else if (e.type === 'land') {
      this.flip = 0;
      this.roll = e.kind === 'roll' ? 1 : 0;
      // The knees take it: harder landings push the hips down faster.
      this.squashRate = Math.max(this.squashRate, clamp(e.impact * 0.2, 0.5, 4.6));
    } else if (e.type === 'attach' || e.type === 'wall') {
      this.flip = 0;
    } else if (e.type === 'jump') {
      this.squash = 0;
    } else if (e.type === 'respawn') {
      this.cut();
    }
  }

  /** `yaw` and `pitch` are where the camera looks. */
  update(dt: number, p: PlayerController, at: THREE.Vector3, yaw = 0, pitch = 0): void {
    if (dt <= 0) return;
    this.time += dt;
    const speed = p.vel.length();
    const flat = Math.hypot(p.vel.x, p.vel.z);
    const next = this.choose(p, speed, flat);
    const changed = next !== this.move;
    if (changed && next === 'climb') this.phase = 0.05;
    this.move = next;

    this.sense(dt, p, speed, flat, yaw, pitch);
    this.fill(dt, p, speed, flat);
    this.sway();
    const out = this.flow.apply(dt, this.pose, changed, next === 'roll' || next === 'vault' ? 1.7 : 1);
    for (const j of JOINTS) this.joints[j].quaternion.copy(out.turn[j]);
    this.joints.hips.position.copy(out.hip);

    this.orient(dt, p, speed, flat);
    this.object.position.copy(at).add(this.offset);
    this.spin(dt, p);
    this.turnToAim(dt, p);
    this.object.updateMatrixWorld(true);
    this.pointArms(p, dt);
    this.carry(p);

    if (this.scarfOn) {
      this.joints.chest.getWorldPosition(this.tmp);
      this.joints.chest.getWorldQuaternion(this.q);
      this.scarf.update(dt, this.tmp, this.q, p.vel);
    }
  }

  private choose(p: PlayerController, speed: number, flat: number): Move {
    if (this.posing !== null) return 'ground';
    if (p.vaultProgress !== null) return 'vault';
    switch (p.state) {
      case 'DRIVE':
        return 'drive';
      case 'SWING':
        return p.footing ? 'ground' : 'swing';
      case 'ZIP':
        return 'zip';
      case 'WALL':
        // A little slack between the two, so that it cannot flicker.
        return speed > MOVE.wallRunMin + (this.move === 'wallrun' ? -1.5 : 0.5) ? 'wallrun' : 'climb';
      case 'GROUND':
        if (p.recovery > 0 && p.recoveryKind === 'roll') return 'roll';
        return flat < 0.4 && this.idle > 0.9 && p.altitude > 12 && !p.onStreet && !p.indoors && !p.pulling ? 'perch' : 'ground';
      default:
        return this.flip > 0.12 ? 'roll' : 'air';
    }
  }

  /** Slow-moving impressions of what is going on, which the movements read. */
  private sense(dt: number, p: PlayerController, speed: number, flat: number, yaw: number, pitch: number): void {
    const ease = (from: number, to: number, rate: number) => lerp(from, to, damp(rate, dt));
    this.idle = p.state === 'GROUND' && flat < 0.4 && this.posing === null ? this.idle + dt : 0;

    // Acceleration as the body feels it, from the change of speed.
    const accel = this.tmp.subVectors(p.vel, this.lastVel).divideScalar(Math.max(dt, 0.008)).clampLength(0, 90);
    this.lastVel.copy(p.vel);
    const heading = Math.atan2(p.heading.x, p.heading.z);
    const rate = clamp(angleDelta(this.lastYaw, heading) / Math.max(dt, 0.008), -6, 6);
    this.lastYaw = heading;
    const forward = accel.x * p.heading.x + accel.z * p.heading.z;
    this.push = ease(this.push, p.state === 'GROUND' || p.footing ? clamp(forward / 14, -1, 1) : 0, 9);
    this.turn = ease(this.turn, clamp((rate * flat) / 26, -1, 1), 8);
    this.side.crossVectors(UP, p.heading);
    this.bank = ease(this.bank, clamp((accel.dot(this.side) / 22) * 0.7 + rate * 0.22, -1, 1), 4);

    // Loose limbs trail behind the acceleration, on a springy lead.
    this.q.copy(this.object.quaternion).invert();
    const pull = accel.applyQuaternion(this.q).multiplyScalar(-0.42).clampLength(0, 22);
    const k = 95;
    const steps = Math.max(1, Math.ceil(dt / 0.012));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.trailRate.addScaledVector(this.tmp2.subVectors(pull, this.trail), k * h).multiplyScalar(Math.max(0, 1 - 9 * h));
      this.trail.addScaledVector(this.trailRate, h);
      // Knees: a damped spring that a landing kicks.
      this.squashRate += (-150 * this.squash - 19 * this.squashRate) * h;
      this.squash += this.squashRate * h;
    }
    this.trail.clampLength(0, 26);
    this.squash = clamp(this.squash, -0.02, 0.42);

    // The dive takes over half a second to fold into, and less to come out of.
    const diving = p.state === 'AIR' && ((p.diving && p.vel.y < 0) || (p.vel.y < -34 && flat < speed * 0.5));
    const soon = 1 - smoothstep(p.touchdown, 0.3, 0.75);
    const goal = diving ? 1 - soon : 0;
    this.dive += clamp(goal - this.dive, -dt / 0.36, dt / 0.62);

    // Walking sideways or backwards while facing something.
    const facing = this.face !== null && (p.state === 'GROUND' || p.footing) ? this.face : heading;
    const off = flat > 0.3 ? angleDelta(facing, heading) : 0;
    this.off += angleDelta(this.off, off) * damp(10, dt);

    // Eyes: towards the camera's target, as far as a neck goes.
    const body = this.posing ?? facing;
    let dy = angleDelta(body, this.posing === null ? yaw : body) * DEG;
    if (Math.abs(dy) > 125) dy = 0;
    this.look.yaw = ease(this.look.yaw, clamp(dy, -68, 68), 6);
    this.look.pitch = ease(this.look.pitch, this.posing === null ? clamp(-pitch * DEG * 0.6, -24, 26) : 0, 6);
  }

  /** Fills in the pose for the current movement. */
  private fill(dt: number, p: PlayerController, speed: number, flat: number): void {
    const { pose, look, time } = this;
    switch (this.move) {
      case 'vault':
        return moves.vault(pose, p.vaultProgress ?? 1);
      case 'roll':
        return moves.tuck(pose);
      case 'zip':
        return moves.zip(pose, time);
      case 'drive':
        return (p.seat.flying ? moves.fly : moves.drive)(pose, p.seat.steer, time, look.yaw, look.pitch);
      case 'perch':
        return moves.perch(pose, time, look.yaw, look.pitch);
      case 'swing':
        return moves.swing(pose, p.rope.angle(p.pos, p.heading), speed, time, look.yaw, look.pitch);
      case 'climb': {
        this.phase = (this.phase + (speed * dt) / moves.CLIMB_CYCLE) % 1;
        this.side.crossVectors(UP, this.tmp.copy(p.wallNormal).negate());
        const s = Math.max(speed, 0.6);
        const settledUp = speed < 0.3 ? 1 : p.vel.y / s;
        return moves.climb(pose, this.phase, speed, p.vel.dot(this.side) / s, settledUp, time, look.yaw * 0.6, look.pitch);
      }
      case 'air':
        return moves.air(pose, { rise: p.vel.y, speed, dive: this.dive, brace: 1 - smoothstep(p.touchdown, 0.12, 0.6), time, bank: this.bank });
      default: {
        const posing = this.posing !== null;
        const v = posing ? 0 : this.move === 'wallrun' ? speed : flat;
        this.phase = (this.phase + v * dt * moves.strideRate(v)) % 1;
        const wall = this.move === 'wallrun';
        return moves.ground(pose, {
          speed: v, phase: this.phase, time,
          squash: wall ? 0 : Math.max(0, this.squash),
          push: wall || posing ? 0 : this.push,
          turn: wall || posing ? 0 : this.turn,
          lookYaw: wall ? 0 : look.yaw, lookPitch: wall ? 0 : look.pitch,
          wayX: wall || posing ? 0 : Math.sin(this.off), wayZ: wall || posing ? 1 : Math.cos(this.off),
        });
      }
    }
  }

  /** Lets the limbs trail behind sudden changes of speed. */
  private sway(): void {
    if (this.move !== 'air' && this.move !== 'swing' && this.move !== 'zip') return;
    const { pose, trail } = this;
    const k = 1 - this.dive * 0.9;
    const x = -trail.z * k;
    const z = trail.x * k;
    pose.add('legL', x, 0, z);
    pose.add('legR', x * 0.86, 0, z);
    pose.add('shinL', Math.max(0, x) * 0.7);
    pose.add('shinR', Math.max(0, x) * 0.8);
    pose.add('armL', x * 0.6, 0, z * 0.6 - trail.y * 0.8);
    pose.add('armR', x * 0.6, 0, z * 0.6 + trail.y * 0.8);
    pose.add('spine', -x * 0.25, 0, -z * 0.25);
    pose.add('head', x * 0.2);
  }

  /** Turns the whole body to suit the movement. */
  private orient(dt: number, p: PlayerController, speed: number, flat: number): void {
    if (this.move === 'drive' && this.posing === null) {
      // Strapped in: turns exactly with the car.
      this.object.quaternion.slerp(p.seat.turn, p.stateTime > 0.4 ? 1 : damp(12, dt));
      this.offset.multiplyScalar(1 - damp(12, dt));
      this.spinRate.set(0, 0, 0);
      this.offsetRate.set(0, 0, 0);
      return;
    }
    const { up, fwd, tmp } = this;
    /** Stiffness of the turn: low is heavy and slow, high is quick. */
    let k = 13;
    const offset = this.tmp2.set(0, 0, 0);
    fwd.copy(p.heading);
    up.copy(UP);
    let bank = 0;

    if (this.posing !== null) {
      fwd.set(Math.sin(this.posing), 0, Math.cos(this.posing));
      k = 16;
    } else if (this.move === 'ground' && this.face !== null) {
      fwd.set(Math.sin(this.face), 0, Math.cos(this.face));
    } else if (this.move === 'vault') {
      fwd.copy(p.ledgeNormal).negate();
      k = 16;
    } else if (this.move === 'swing') {
      // Hang along the rope, a little behind it when it whips round.
      tmp.subVectors(p.rope.anchor, p.pos).normalize();
      up.lerp(tmp, 0.72).normalize();
      if (speed > 3) fwd.copy(p.vel).divideScalar(speed).lerp(p.heading, 0.35);
      bank = clamp(p.vel.dot(this.side.crossVectors(UP, p.heading)) * 0.02, -0.3, 0.3);
      k = 9;
    } else if (this.move === 'zip') {
      // Flat out, belly down.
      up.copy(p.vel).normalize().addScaledVector(UP, 0.25).normalize();
      fwd.set(0, -1, 0);
      k = 17;
    } else if (this.move === 'wallrun') {
      // Feet on the wall, leaning out from it.
      const n = p.wallNormal;
      const climbing = clamp(p.vel.y / Math.max(speed, 1), 0, 1);
      up.copy(n).addScaledVector(UP, lerp(0.75, 0.95, climbing)).normalize();
      fwd.copy(p.vel).divideScalar(Math.max(speed, 1));
      offset.copy(n).multiplyScalar(BODY.feet * Math.max(0, up.dot(n)) - BODY.radius + 0.02);
      k = 14;
    } else if (this.move === 'climb') {
      const n = p.wallNormal;
      fwd.copy(n).negate();
      // Lean into the way you go along the wall.
      this.side.crossVectors(UP, fwd);
      up.addScaledVector(this.side, clamp(p.vel.dot(this.side) * 0.045, -0.2, 0.2)).normalize();
      offset.copy(n).multiplyScalar(moves.CLIMB_GAP - BODY.radius - 0.02);
      k = 13;
    } else if (this.move === 'air' || (this.move === 'roll' && p.state === 'AIR')) {
      // Upright, tipping forward as the fall speeds up.
      const drop = -p.vel.y;
      const tip = lerp(0.1, 1.15, smoothstep(drop, 3, 32)) * lerp(0.55, 1, smoothstep(flat, 2, 14)) * (1 - smoothstep(0.75 - p.touchdown, 0, 0.5));
      // Diving, the head leads along the path. Always tip forwards, never over backwards.
      const path = Math.atan2(Math.max(flat, 0.5), p.vel.y);
      const angle = lerp(tip, path, smoothstep(this.dive, 0, 1));
      up.copy(UP).multiplyScalar(Math.cos(angle)).addScaledVector(p.heading, Math.sin(angle));
      fwd.copy(p.heading).multiplyScalar(Math.cos(angle)).addScaledVector(UP, -Math.sin(angle));
      bank = this.bank * lerp(0.35, 0.55, this.dive);
      k = lerp(6.5, 8, this.dive) + 6 * (1 - smoothstep(p.touchdown, 0.1, 0.7));
    }
    if (bank !== 0) up.addScaledVector(this.side.crossVectors(UP, p.heading), bank);

    // Build an upright frame from up and forward.
    this.side.crossVectors(up, fwd);
    if (this.side.lengthSq() < 1e-4) this.side.crossVectors(up, p.heading);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    up.normalize();
    fwd.crossVectors(this.side, up);
    this.basis.makeBasis(this.side, up, fwd);
    this.facing.setFromRotationMatrix(this.basis);

    // The body has weight: it swings round on a spring and keeps its spin.
    const gap = toVector(this.q.copy(this.facing).invert().premultiply(this.object.quaternion), this.tmp);
    settle(gap, this.spinRate, k, dt);
    this.object.quaternion.copy(fromVector(gap, this.q)).multiply(this.facing).normalize();
    this.offset.sub(offset);
    settle(this.offset, this.offsetRate, 16, dt);
    this.offset.add(offset);
  }

  /** Flips after a good release, and shoulder rolls out of a fast landing. */
  private spin(dt: number, p: PlayerController): void {
    this.flip = p.state === 'AIR' ? Math.max(0, this.flip - dt / 0.72) : 0;
    this.roll = p.state === 'GROUND' ? Math.max(0, this.roll - dt / MOVE.rollTime) : 0;
    const eased = (t: number) => (1 - t) * (1 - t) * (3 - 2 * (1 - t)) * Math.PI * 2;
    this.spinner.rotation.set(0, 0, 0);
    this.spinner.position.set(0, 0, 0);
    if (this.flip > 0) {
      const a = eased(this.flip);
      if (this.flipAxis === 0) this.spinner.rotation.x = a;
      else this.spinner.rotation.set(a, a * 0.5 * (p.hand > 0 ? 1 : -1), 0);
    } else if (this.roll > 0) {
      this.spinner.rotation.x = eased(this.roll);
      this.spinner.position.y = -0.42 * Math.min(1, Math.sin(this.roll * Math.PI) * 2.4);
    }
  }

  /** Twists the waist so that the shoulders face what the launcher points at. */
  private turnToAim(dt: number, p: PlayerController): void {
    if (this.target) this.aimed.copy(this.target);
    // Drawn a little quicker than it is put away.
    this.raised = clamp(this.raised + (this.target ? dt / 0.2 : -dt / 0.34), 0, 1);
    this.recoil *= Math.exp(-7 * dt);
    if (this.recoil < 0.4) this.launcher.loaded.visible = true;
    if (this.raised <= 0) return;
    const k = smoothstep(this.raised, 0, 1);
    this.tmp.subVectors(this.aimed, this.object.position);
    const flat = Math.hypot(this.tmp.x, this.tmp.z);
    this.fwd.set(0, 0, 1).applyQuaternion(this.object.quaternion);
    const loose = p.state === 'SWING' || p.state === 'WALL' ? 0.6 : 1;
    const yaw = flat > 0.5 ? clamp(angleDelta(Math.atan2(this.fwd.x, this.fwd.z), Math.atan2(this.tmp.x, this.tmp.z)) * DEG, -95, 95) * k * loose : 0;
    const pitch = -clamp(Math.atan2(this.tmp.y, flat) * DEG, -50, 60) * k * loose;
    const twist = (j: Joint, x: number, y: number) => this.joints[j].quaternion.multiply(this.q.setFromEuler(this.e.set(x / DEG, y / DEG, 0, 'YXZ')));
    twist('spine', pitch * 0.12, yaw * 0.4);
    twist('chest', pitch * 0.25 - this.recoil * 7, yaw * 0.42);
    twist('head', pitch * 0.2, yaw * 0.12);
  }

  /** The launcher: slung across the back, or on the right shoulder with both hands on it. */
  private carry(p: PlayerController): void {
    const { launcher, joints, m1, q, q2 } = this;
    const { object } = launcher;
    const k = smoothstep(this.raised, 0, 1);
    const chest = joints.chest.matrixWorld;
    joints.chest.getWorldQuaternion(q2);
    // On the back: muzzle over the right shoulder, grips out to the side.
    this.fwd.set(-0.5, 0.866, 0);
    this.up.set(0.866, 0.5, 0);
    this.side.crossVectors(this.up, this.fwd);
    object.quaternion.copy(q2).multiply(q.setFromRotationMatrix(m1.makeBasis(this.side, this.up, this.fwd)));
    object.position.set(0.05, 0.02, this.packed ? -0.36 : -0.215).addScaledVector(this.fwd, -0.12).applyMatrix4(chest);
    if (k <= 0) return;
    const at = this.tmp2.set(-0.176, 0.272, 0.02).applyMatrix4(chest);
    const way = this.fwd.subVectors(this.aimed, at);
    if (way.lengthSq() < 4) way.set(0, 0, 1).applyQuaternion(q2);
    way.normalize();
    this.side.crossVectors(UP, way);
    if (this.side.lengthSq() < 0.01) this.side.set(1, 0, 0).applyQuaternion(q2);
    this.side.normalize();
    this.up.crossVectors(way, this.side);
    q.setFromRotationMatrix(m1.makeBasis(this.side, this.up, way));
    q.multiply(this.q3.setFromAxisAngle(this.tmp.set(1, 0, 0), -this.recoil * 0.13));
    object.quaternion.slerp(q, k);
    // Over the shoulder, not through it.
    object.position.lerp(at, k).addScaledVector(this.up, Math.sin(k * Math.PI) * 0.16).addScaledVector(way, -this.recoil * 0.13 * k);
    object.updateMatrixWorld(true);
    for (const s of ['R', 'L'] as const) {
      const mine = s === 'L' ? -1 : 1;
      const busy = (p.state === 'SWING' && p.hand === mine) || (p.pulling && p.pullHand === mine);
      if (busy) continue;
      this.hold(s, this.tmp.copy(s === 'R' ? GRIP : FORE_GRIP).applyMatrix4(object.matrixWorld), smoothstep(this.raised, s === 'R' ? 0 : 0.35, 1));
    }
  }

  /** Puts a palm at a spot in the world. */
  private hold(s: 'L' | 'R', at: THREE.Vector3, amount: number): void {
    const arm = this.joints[`arm${s}`];
    arm.getWorldPosition(this.tmp2);
    this.joints.chest.getWorldQuaternion(this.q).invert();
    const to = at.sub(this.tmp2).applyQuaternion(this.q);
    bendArm(to, this.tmp2.set(s === 'L' ? 0.5 : -0.75, -1, -0.1), this.q, this.q2);
    arm.quaternion.slerp(this.q, amount);
    this.joints[`fore${s}`].quaternion.slerp(this.q2, amount);
    arm.updateMatrixWorld(true);
  }

  /** Points each hand at the web it holds: one to swing on, one to pull a car with. */
  private pointArms(p: PlayerController, dt: number): void {
    const swinging = p.state === 'SWING' && p.rope.active;
    for (const s of ['L', 'R'] as const) {
      const mine = s === 'L' ? -1 : 1;
      const end = swinging && p.hand === mine ? p.rope.anchor : p.pulling && p.pullHand === mine ? p.pulling : null;
      this.aims[s] = lerp(this.aims[s], end ? 1 : 0, damp(end ? 18 : 10, dt));
      if (end && this.aims[s] > 0.01) this.pointArm(s, end, this.aims[s], end === p.rope.anchor ? clamp(p.rope.tension * 0.02, 0, 6) : 16);
    }
  }

  private pointArm(s: 'L' | 'R', end: THREE.Vector3, amount: number, bend: number): void {
    // Character's left is +X, which is the left of travel.
    const arm = this.joints[`arm${s}`];
    arm.getWorldPosition(this.tmp);
    this.tmp.subVectors(end, this.tmp).normalize();
    this.joints.chest.getWorldQuaternion(this.q).invert();
    this.tmp.applyQuaternion(this.q);
    this.q.setFromUnitVectors(DOWN, this.tmp);
    arm.quaternion.slerp(this.q, amount);
    // The elbow gives a little as the web takes the weight.
    this.q.setFromEuler(this.e.set((-8 - bend) / DEG, 0, 0));
    this.joints[`fore${s}`].quaternion.slerp(this.q, amount);
    arm.updateMatrixWorld(true);
  }
}

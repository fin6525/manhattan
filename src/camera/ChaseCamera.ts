import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { BODY, MOVE, tuning } from '../config';
import { ColliderWorld, SMALL, makeRayHit } from '../physics/colliders';
import { UP, angleDelta, clamp, damp, lerp, rightOf, smoothstep, yawForward } from '../physics/math';
import { PlayerController } from '../player/PlayerController';

/**
 * Follows from behind. The mouse sets the direction; everything else (lag, pull
 * back, widening view, banking) comes from how the player is moving. In first
 * person it sits in the player's head instead, on foot and at the wheel; swinging
 * and climbing always go back to the view from behind.
 */
export class ChaseCamera {
  readonly camera = new PerspectiveCamera(tuning.fov, 1, 0.12, 5200);
  yaw = 0;
  pitch = -0.1;
  /** Distance from the camera to the player's chest. */
  gap = 5;
  /** The player wants first person wherever it is possible. */
  first = false;
  /** 0 = behind the player, 1 = in their head. */
  inside = 0;
  /** Where the eyes are, and how the car around them is turned. Set before `update`. */
  readonly eyes = new Vector3();
  car: Quaternion | null = null;
  private wasFacing = 0;
  private wasDriving = false;
  private readonly tilt = new Quaternion();
  private readonly q = new Quaternion();
  private readonly q2 = new Quaternion();

  private idle = 0;
  private boom = 4.5;
  private open = 1;
  private bank = 0;
  private tip = 0;
  private kick = 0;
  private shake = 0;
  private time = 0;
  private lastHeading = 0;
  private turn = 0;

  private readonly pivot = new Vector3();
  private readonly chest = new Vector3();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly want = new Vector3();
  private readonly ray = new Vector3();
  private readonly hit = makeRayHit();

  constructor(private readonly world: ColliderWorld) {}

  /** Jumps straight to the player, with no easing. */
  snap(at: Vector3, yaw: number): void {
    this.yaw = yaw;
    this.pitch = -0.1;
    this.pivot.copy(at);
    this.idle = 0;
    this.open = 1;
    this.bank = this.tip = this.kick = this.shake = this.turn = 0;
    this.lastHeading = this.wasFacing = yaw;
    this.tilt.identity();
  }

  /** Turns the view. Pixels of mouse travel. */
  look(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.yaw -= dx * tuning.mouseSensitivity;
    this.pitch = clamp(this.pitch - dy * tuning.mouseSensitivity * (tuning.invertY ? -1 : 1), -1.35, 1.1);
    this.idle = 0;
  }

  landed(impact: number): void {
    this.shake = Math.max(this.shake, clamp((impact - 9) / 38, 0, 0.7));
  }

  zipped(): void {
    this.kick = 1;
  }

  update(dt: number, p: PlayerController, at: Vector3): void {
    this.time += dt;
    this.idle += dt;
    const { camera, world, pivot, dir, right, want, chest } = this;
    const speed = p.speed;
    const flat = Math.hypot(p.vel.x, p.vel.z);
    const airborne = p.state === 'SWING' || p.state === 'AIR' || p.state === 'ZIP';
    const driving = p.state === 'DRIVE';
    const flying = driving && p.seat.flying;
    const rolling = p.state === 'GROUND' && p.recovery > 0 && p.recoveryKind === 'roll';
    const hop = p.state === 'AIR' && this.inside > 0 && !p.diving && p.airTime < 1.5;
    const within = this.first && (driving || (p.state === 'GROUND' && !rolling) || p.footing || hop) && p.vaultProgress === null;
    this.inside = clamp(this.inside + (within ? dt : -dt) / 0.3, 0, 1);
    const inside = smoothstep(this.inside, 0, 1);

    // Hands off the mouse, the view drifts round to the direction of travel, or
    // to the line of the street if that is close. Swings steer towards the view,
    // so this alone keeps you in the canyon, even playing from the keyboard only.
    const facing = Math.atan2(p.heading.x, p.heading.z);
    if (driving && within) {
      // Turns with the car, and looks ahead again when the mouse rests.
      if (this.wasDriving) this.yaw += angleDelta(this.wasFacing, facing);
      if (this.idle > 1.1 && (flat > 2 || flying)) {
        const ease = smoothstep(this.idle, 1.1, 2);
        this.yaw += angleDelta(this.yaw, facing) * damp(3 * ease, dt);
        this.pitch += (-0.05 - this.pitch) * damp(2 * ease, dt);
      }
    } else if (driving) {
      // Behind the car as soon as the mouse rests, and looking back when reversing.
      const along = p.vel.x * p.heading.x + p.vel.z * p.heading.z;
      if (this.idle > 0.7 && (flat > 1.5 || flying)) {
        const goal = Math.atan2(p.heading.x, p.heading.z) + (along < -2 && !flying ? Math.PI : 0);
        const ease = smoothstep(this.idle, 0.7, 1.5);
        this.yaw += angleDelta(this.yaw, goal) * damp(3.4 * ease * (flying ? 0.75 : smoothstep(flat, 1, 7)), dt);
        this.pitch += ((flying ? -0.2 : -0.13) - this.pitch) * damp(1.6 * ease, dt);
      }
    } else if (this.idle > 0.8 && flat > 8 && p.state !== 'WALL') {
      const ease = smoothstep(this.idle, 0.8, 2) * (airborne ? 1.5 : 0.9);
      let goal = Math.atan2(p.heading.x, p.heading.z);
      const street = Math.round(goal / (Math.PI / 2)) * (Math.PI / 2);
      const off = angleDelta(goal, street);
      if (airborne) goal += off * 0.9 * (1 - smoothstep(Math.abs(off), 0.2, 0.5));
      const delta = angleDelta(this.yaw, goal);
      if (Math.abs(delta) < 2.6) this.yaw += delta * damp(ease, dt);
      this.pitch += (-0.1 - this.pitch) * damp(ease * 0.45, dt);
    }

    this.wasFacing = facing;
    this.wasDriving = driving;

    // The pivot trails the player a little, so speed is something you can see.
    chest.copy(at);
    chest.y += flying ? 1.5 : driving ? 0.95 : BODY.chest;
    pivot.x = lerp(pivot.x, chest.x, damp(15, dt));
    pivot.z = lerp(pivot.z, chest.z, damp(15, dt));
    // Arriving on a roof from below, catch up fast, or the parapet hides the player.
    const grounded = p.state === 'GROUND' || driving;
    pivot.y = lerp(pivot.y, chest.y, damp(!grounded ? 19 : chest.y > pivot.y ? 30 : 12, dt));
    this.ray.subVectors(pivot, chest);
    const lag = this.ray.length();
    if (lag > 2.4) pivot.copy(chest).addScaledVector(this.ray, 2.4 / lag);

    // Tip down into falls and up out of swings.
    const tip = grounded || within ? 0 : clamp(p.vel.y * 0.0055, -0.24, 0.1);
    this.tip = lerp(this.tip, tip, damp(2.4, dt));
    const pitch = clamp(this.pitch + this.tip, -1.45, 1.2);
    yawForward(this.yaw, dir);
    rightOf(dir, right);
    dir.multiplyScalar(Math.cos(pitch));
    dir.y = Math.sin(pitch);

    // Pull back as speed builds.
    // Closer in near the ground, where trees and walls would be in between.
    const room = flying ? at.y - world.groundAt(at.x, at.z, at.y) : 0;
    const boom = flying ? 10 + 4 * smoothstep(room, 3, 14) + 4 * smoothstep(speed, 10, 50) : driving ? 6.6 + 1.6 * smoothstep(speed, 8, 45) : p.indoors ? 3.1 : 4.2 + 2.3 * smoothstep(speed, 6, 55) + (p.state === 'SWING' ? 0.4 : 0);
    this.boom = lerp(this.boom, boom, damp(3, dt));
    want.copy(pivot).addScaledVector(dir, -this.boom);
    // Sit a little high, so the player is below the middle and the way ahead is clear.
    want.y += p.indoors ? 0.42 : 0.55 + this.boom * 0.045;
    if (grounded && pitch < 0.05) want.y = Math.max(want.y, chest.y + (p.indoors ? 0.6 : 1));

    // Push in when something is in the way: at once going in, gently coming out.
    this.ray.subVectors(want, chest);
    const reach = this.ray.length();
    this.ray.divideScalar(reach);
    let open = 1;
    if (world.raycast(chest, this.ray, reach + 0.2, this.hit, 0.28, SMALL)) open = clamp((this.hit.distance - 0.1) / reach, 0.06, 1);
    this.open = open < this.open ? lerp(this.open, open, damp(38, dt)) : lerp(this.open, open, damp(4.5, dt));
    if (this.open > open + 0.04) this.open = open + 0.04;
    camera.position.copy(chest).addScaledVector(this.ray, reach * this.open);
    camera.position.y = Math.max(camera.position.y, world.groundAt(camera.position.x, camera.position.z, camera.position.y + 1.2) + 0.3);
    if (inside > 0) camera.position.lerp(this.eyes, inside);
    this.gap = camera.position.distanceTo(chest);

    // Shake from hard landings, and a tremor at very high speed.
    this.shake = Math.max(0, this.shake - dt * 1.9);
    const tremor = this.shake * this.shake * 0.5 + 0.018 * smoothstep(speed, 46, 80);
    const t = this.time * 34;
    const jitter = tremor * (1 - 0.7 * inside);
    camera.position.addScaledVector(right, Math.sin(t * 1.1) * jitter);
    camera.position.y += Math.sin(t * 1.37 + 1) * jitter;

    // Bank into turns, and lean towards the web.
    const headingYaw = Math.atan2(p.heading.x, p.heading.z);
    const rate = flat > 6 ? clamp(angleDelta(this.lastHeading, headingYaw) / Math.max(dt, 1e-3), -3, 3) : 0;
    this.lastHeading = headingYaw;
    this.turn = lerp(this.turn, rate, damp(7, dt));
    let bank = -this.turn * 0.05 * smoothstep(flat, 8, 30);
    if (p.state === 'SWING') {
      this.ray.subVectors(p.rope.anchor, p.pos).normalize();
      bank += this.ray.dot(right) * 0.07;
    } else if (p.state === 'WALL') {
      bank += p.wallNormal.dot(right) * 0.12;
    }
    this.bank = lerp(this.bank, clamp(bank, -0.17, 0.17), damp(4, dt));

    camera.up.copy(UP).addScaledVector(right, this.bank * (1 - inside));
    if (inside > 0 && this.car) {
      // The view leans and pitches with the car, but not with every pebble.
      this.q.setFromAxisAngle(UP, facing).invert();
      this.q.premultiply(this.car);
      this.tilt.slerp(this.q, damp(16, dt));
      // A helicopter leans a lot; all of it would be too much of a good thing.
      this.q2.identity().slerp(this.tilt, inside * (flying ? 0.7 : 1));
      camera.up.applyQuaternion(this.q2);
      dir.applyQuaternion(this.q2);
    } else this.tilt.identity();
    camera.lookAt(this.ray.copy(camera.position).add(dir));

    // A wider view as you speed up is most of the sensation of speed.
    this.kick = Math.max(0, this.kick - dt * 2.6);
    const wide = 25 * smoothstep(speed, 13, MOVE.diveTerminalSpeed * 0.78) * (1 - 0.35 * inside) + 7 * this.kick;
    // Close enough to see your own hands on the wheel.
    camera.near = lerp(0.12, 0.07, inside);
    // Held upright, a phone would show a slit: open up until the sides are wide enough.
    const upright = (2 * Math.atan(0.47 / camera.aspect) * 180) / Math.PI;
    const fov = Math.min(118, Math.max(tuning.fov, Math.min(92, upright)) + wide);
    camera.fov = lerp(camera.fov, fov, damp(5, dt));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}

import { PerspectiveCamera, Vector3 } from 'three';
import { BODY, MOVE, tuning } from '../config';
import { ColliderWorld, SMALL, makeRayHit } from '../physics/colliders';
import { UP, angleDelta, clamp, damp, lerp, rightOf, smoothstep, yawForward } from '../physics/math';
import { PlayerController } from '../player/PlayerController';

/**
 * Follows from behind. The mouse sets the direction; everything else (lag, pull
 * back, widening view, banking) comes from how the player is moving.
 */
export class ChaseCamera {
  readonly camera = new PerspectiveCamera(tuning.fov, 1, 0.12, 5200);
  yaw = 0;
  pitch = -0.1;
  /** Distance from the camera to the player's chest. */
  gap = 5;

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
    this.lastHeading = yaw;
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

    // Hands off the mouse, the view drifts round to the direction of travel, or
    // to the line of the street if that is close. Swings steer towards the view,
    // so this alone keeps you in the canyon, even playing from the keyboard only.
    if (driving) {
      // Behind the car as soon as the mouse rests, and looking back when reversing.
      const along = p.vel.x * p.heading.x + p.vel.z * p.heading.z;
      if (this.idle > 0.7 && flat > 1.5) {
        const goal = Math.atan2(p.heading.x, p.heading.z) + (along < -2 ? Math.PI : 0);
        const ease = smoothstep(this.idle, 0.7, 1.5);
        this.yaw += angleDelta(this.yaw, goal) * damp(3.4 * ease * smoothstep(flat, 1, 7), dt);
        this.pitch += (-0.13 - this.pitch) * damp(1.6 * ease, dt);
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

    // The pivot trails the player a little, so speed is something you can see.
    chest.copy(at);
    chest.y += driving ? 0.95 : BODY.chest;
    pivot.x = lerp(pivot.x, chest.x, damp(15, dt));
    pivot.z = lerp(pivot.z, chest.z, damp(15, dt));
    // Arriving on a roof from below, catch up fast, or the parapet hides the player.
    const grounded = p.state === 'GROUND' || driving;
    pivot.y = lerp(pivot.y, chest.y, damp(!grounded ? 19 : chest.y > pivot.y ? 30 : 12, dt));
    this.ray.subVectors(pivot, chest);
    const lag = this.ray.length();
    if (lag > 2.4) pivot.copy(chest).addScaledVector(this.ray, 2.4 / lag);

    // Tip down into falls and up out of swings.
    const tip = grounded ? 0 : clamp(p.vel.y * 0.0055, -0.24, 0.1);
    this.tip = lerp(this.tip, tip, damp(2.4, dt));
    const pitch = clamp(this.pitch + this.tip, -1.45, 1.2);
    yawForward(this.yaw, dir);
    rightOf(dir, right);
    dir.multiplyScalar(Math.cos(pitch));
    dir.y = Math.sin(pitch);

    // Pull back as speed builds.
    const boom = driving ? 6.6 + 1.6 * smoothstep(speed, 8, 45) : p.indoors ? 3.1 : 4.2 + 2.3 * smoothstep(speed, 6, 55) + (p.state === 'SWING' ? 0.4 : 0);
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
    this.gap = camera.position.distanceTo(chest);

    // Shake from hard landings, and a tremor at very high speed.
    this.shake = Math.max(0, this.shake - dt * 1.9);
    const tremor = this.shake * this.shake * 0.5 + 0.018 * smoothstep(speed, 46, 80);
    const t = this.time * 34;
    camera.position.addScaledVector(right, Math.sin(t * 1.1) * tremor);
    camera.position.y += Math.sin(t * 1.37 + 1) * tremor;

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

    camera.up.copy(UP).addScaledVector(right, this.bank);
    camera.lookAt(this.ray.copy(camera.position).add(dir));

    // A wider view as you speed up is most of the sensation of speed.
    this.kick = Math.max(0, this.kick - dt * 2.6);
    const wide = 25 * smoothstep(speed, 13, MOVE.diveTerminalSpeed * 0.78) + 7 * this.kick;
    // Held upright, a phone would show a slit: open up until the sides are wide enough.
    const upright = (2 * Math.atan(0.47 / camera.aspect) * 180) / Math.PI;
    const fov = Math.min(118, Math.max(tuning.fov, Math.min(92, upright)) + wide);
    camera.fov = lerp(camera.fov, fov, damp(5, dt));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}

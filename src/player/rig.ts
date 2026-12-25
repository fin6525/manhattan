import { Matrix4, Quaternion, Vector3 } from 'three';
import { clamp } from '../physics/math';

/**
 * The skeleton and the maths that moves it: poses, limbs that reach for a point,
 * and springs that carry momentum from one movement into the next.
 *
 * Facing +Z with +Y up, the left side is +X. A negative X rotation swings an arm
 * or thigh forward, a positive X bends a knee, a negative X bends an elbow.
 */

export const JOINTS = ['hips', 'spine', 'chest', 'head', 'armL', 'foreL', 'armR', 'foreR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR'] as const;
export type Joint = (typeof JOINTS)[number];
export type Side = 'L' | 'R';

/** Where each joint sits on its parent. */
export const SEAT: Record<Joint, readonly [parent: Joint | null, x: number, y: number, z: number]> = {
  hips: [null, 0, 0, 0],
  spine: ['hips', 0, 0.06, 0], chest: ['spine', 0, 0.17, 0], head: ['chest', 0, 0.3, 0],
  armL: ['chest', 0.172, 0.165, 0], foreL: ['armL', 0, -0.28, 0], armR: ['chest', -0.172, 0.165, 0], foreR: ['armR', 0, -0.28, 0],
  legL: ['hips', 0.092, -0.05, 0], shinL: ['legL', 0, -0.42, 0], footL: ['shinL', 0, -0.4, 0],
  legR: ['hips', -0.092, -0.05, 0], shinR: ['legR', 0, -0.42, 0], footR: ['shinR', 0, -0.4, 0],
};
export const LIMB = { thigh: 0.42, shin: 0.4, upper: 0.28, fore: 0.3 };
/** Height of the ankle joint above the sole. */
export const ANKLE = 0.07;

const RAD = Math.PI / 180;
const X = new Vector3(1, 0, 0);

/** A full set of joint rotations, plus where the hips are. */
export class Pose {
  readonly turn = {} as Record<Joint, Quaternion>;
  readonly hip = new Vector3();

  constructor() {
    for (const j of JOINTS) this.turn[j] = new Quaternion();
  }

  copy(p: Pose): this {
    for (const j of JOINTS) this.turn[j].copy(p.turn[j]);
    this.hip.copy(p.hip);
    return this;
  }

  /** Angles in degrees, applied in the order X, Y, Z. */
  set(j: Joint, x: number, y = 0, z = 0): void {
    euler(this.turn[j], x, y, z);
  }

  /** Rotates a joint a little further, in its own frame. */
  add(j: Joint, x: number, y = 0, z = 0): void {
    this.turn[j].multiply(euler(tmpQ, x, y, z));
  }

  /** Leans towards another pose. */
  blend(p: Pose, t: number): this {
    if (t <= 0) return this;
    for (const j of JOINTS) this.turn[j].slerp(p.turn[j], Math.min(1, t));
    this.hip.lerp(p.hip, Math.min(1, t));
    return this;
  }
}

const tmpQ = new Quaternion();
const qx = new Quaternion();
const qy = new Quaternion();
const qz = new Quaternion();
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

function euler(q: Quaternion, x: number, y: number, z: number): Quaternion {
  return q.copy(qx.setFromAxisAngle(X, x * RAD)).multiply(qy.setFromAxisAngle(Y, y * RAD)).multiply(qz.setFromAxisAngle(Z, z * RAD));
}

// ---------------------------------------------------------------------------
// Limbs that reach for a point
// ---------------------------------------------------------------------------

const toTarget = new Vector3();
const bx = new Vector3();
const by = new Vector3();
const bz = new Vector3();
const basis = new Matrix4();
const frame = new Quaternion();
const back = new Quaternion();
const at = new Vector3();

/** Two bones from the origin to `to`. `front` is the side a knee points to. */
function reach(to: Vector3, front: Vector3, a: number, b: number, bend: 1 | -1, upper: Quaternion, lower: Quaternion, give = 0): void {
  let d = clamp(to.length(), Math.abs(a - b) + 0.06, a + b + give);
  // A limb straightens more and more slowly, instead of locking with a snap.
  const most = (a + b) * 0.998;
  const easy = most - give;
  if (give > 0 && d > easy) d = easy + give * (1 - Math.exp((easy - d) / give));
  d = Math.min(d, most);
  by.copy(to).normalize().negate();
  bz.copy(front).addScaledVector(by, -front.dot(by));
  if (bz.lengthSq() < 1e-6) bz.set(0, 0.01, 1);
  bz.normalize();
  bx.crossVectors(by, bz);
  basis.makeBasis(bx, by, bz);
  const hipAngle = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
  const kneeAngle = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
  upper.setFromRotationMatrix(basis).multiply(tmpQ.setFromAxisAngle(X, -bend * hipAngle));
  lower.setFromAxisAngle(X, bend * kneeAngle);
}

/** An arm from its shoulder to `to`, with the elbow towards `elbow`, both in the chest's frame. */
export function bendArm(to: Vector3, elbow: Vector3, upper: Quaternion, fore: Quaternion): void {
  reach(to, front.copy(elbow).negate(), LIMB.upper, LIMB.fore, -1, upper, fore);
}

const front = new Vector3();

/**
 * Puts an ankle at a point in the body's frame. `pitch` points the toes down and
 * `yaw` turns them out, in degrees, measured against the body and not the shin.
 */
export function placeFoot(p: Pose, side: Side, x: number, y: number, z: number, pitch: number, yaw = 0, kneeOut = 0): void {
  const s = side === 'L' ? 1 : -1;
  const seat = SEAT[`leg${side}`];
  back.copy(p.turn.hips).invert();
  toTarget.set(x, y, z).sub(p.hip).applyQuaternion(back).sub(at.set(seat[1], seat[2], seat[3]));
  front.set(s * kneeOut, 0, 1).applyQuaternion(back);
  const thigh = p.turn[`leg${side}`];
  const shin = p.turn[`shin${side}`];
  reach(toTarget, front, LIMB.thigh, LIMB.shin, 1, thigh, shin, 0.045);
  // Undo everything above the ankle, then set the foot as wanted.
  frame.copy(p.turn.hips).multiply(thigh).multiply(shin).invert();
  p.turn[`foot${side}`].copy(frame).multiply(euler(tmpQ, 0, s * yaw, 0)).multiply(euler(qz, pitch, 0, 0));
}

/** Puts a palm at a point in the body's frame, with the elbow towards `elbow`. */
export function placeHand(p: Pose, side: Side, x: number, y: number, z: number, elbow: Vector3): void {
  const seat = SEAT[`arm${side}`];
  // Down the chain from the hips to the shoulder.
  frame.copy(p.turn.hips);
  at.set(0, SEAT.spine[2], 0).applyQuaternion(frame).add(p.hip);
  frame.multiply(p.turn.spine);
  at.add(front.set(0, SEAT.chest[2], 0).applyQuaternion(frame));
  frame.multiply(p.turn.chest);
  at.add(front.set(seat[1], seat[2], seat[3]).applyQuaternion(frame));
  back.copy(frame).invert();
  toTarget.set(x, y, z).sub(at).applyQuaternion(back);
  front.copy(elbow).negate().applyQuaternion(back);
  reach(toTarget, front, LIMB.upper, LIMB.fore, -1, p.turn[`arm${side}`], p.turn[`fore${side}`]);
}

// ---------------------------------------------------------------------------
// Springs
// ---------------------------------------------------------------------------

/** One step of a spring that settles without overshoot. Exact, so any `dt` is safe. */
export function settle(x: Vector3, v: Vector3, k: number, dt: number): void {
  const e = Math.exp(-k * dt);
  const jx = v.x + x.x * k;
  const jy = v.y + x.y * k;
  const jz = v.z + x.z * k;
  x.set((x.x + jx * dt) * e, (x.y + jy * dt) * e, (x.z + jz * dt) * e);
  v.set((v.x - jx * k * dt) * e, (v.y - jy * k * dt) * e, (v.z - jz * k * dt) * e);
}

/** A rotation as an axis scaled by its angle, the short way round. */
export function toVector(q: Quaternion, out: Vector3): Vector3 {
  const s = q.w < 0 ? -1 : 1;
  const len = Math.hypot(q.x, q.y, q.z);
  if (len < 1e-7) return out.set(0, 0, 0);
  const angle = 2 * Math.atan2(len, q.w * s);
  return out.set(q.x, q.y, q.z).multiplyScalar((s * angle) / len);
}

export function fromVector(v: Vector3, out: Quaternion): Quaternion {
  const angle = v.length();
  if (angle < 1e-7) return out.identity();
  const k = Math.sin(angle / 2) / angle;
  return out.set(v.x * k, v.y * k, v.z * k, Math.cos(angle / 2));
}

/** How quickly each joint lets go of the old movement. Hands and feet follow last. */
const LAG: Record<Joint, number> = {
  hips: 15, spine: 14, chest: 13, head: 11, armL: 11, foreL: 9, armR: 11, foreR: 9, legL: 14, shinL: 12, footL: 11, legR: 14, shinR: 12, footR: 11,
};

/**
 * Turns a sequence of movements that know nothing of each other into one motion.
 * When the movement changes, the gap between the old pose and the new one, and
 * the speed the joints had, are kept and then eased away. The new movement is
 * live from the first frame, so nothing freezes, snaps or slides.
 */
export class Flow {
  readonly out = new Pose();
  private readonly last = new Pose();
  private readonly gap = {} as Record<Joint, Vector3>;
  private readonly rate = {} as Record<Joint, Vector3>;
  private readonly speed = {} as Record<Joint, Vector3>;
  private readonly hipGap = new Vector3();
  private readonly hipRate = new Vector3();
  private readonly hipSpeed = new Vector3();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private fresh = true;

  constructor() {
    for (const j of JOINTS) {
      this.gap[j] = new Vector3();
      this.rate[j] = new Vector3();
      this.speed[j] = new Vector3();
    }
  }

  /** Forget the past: the next pose is taken as it is. */
  cut(): void {
    this.fresh = true;
  }

  apply(dt: number, pose: Pose, changed: boolean, haste = 1): Pose {
    const { out, last, q, v } = this;
    if (dt <= 0) return out;
    if (this.fresh) {
      for (const j of JOINTS) {
        this.gap[j].set(0, 0, 0);
        this.rate[j].set(0, 0, 0);
      }
      this.hipGap.set(0, 0, 0);
      this.hipRate.set(0, 0, 0);
    } else if (changed) {
      for (const j of JOINTS) {
        toVector(q.copy(pose.turn[j]).invert().premultiply(out.turn[j]), this.gap[j]);
        this.rate[j].copy(this.speed[j]).multiplyScalar(0.6).clampLength(0, 9);
      }
      this.hipGap.subVectors(out.hip, pose.hip);
      this.hipRate.copy(this.hipSpeed).multiplyScalar(0.6).clampLength(0, 2);
    }
    last.copy(out);
    for (const j of JOINTS) {
      settle(this.gap[j], this.rate[j], LAG[j] * haste, dt);
      out.turn[j].copy(fromVector(this.gap[j], q)).multiply(pose.turn[j]).normalize();
    }
    settle(this.hipGap, this.hipRate, 15 * haste, dt);
    out.hip.copy(pose.hip).add(this.hipGap);
    if (this.fresh) last.copy(out);
    this.fresh = false;
    for (const j of JOINTS) {
      toVector(q.copy(last.turn[j]).invert().premultiply(out.turn[j]), v).divideScalar(Math.max(dt, 0.004));
      this.speed[j].lerp(v, 0.6);
    }
    this.hipSpeed.lerp(v.subVectors(out.hip, last.hip).divideScalar(Math.max(dt, 0.004)), 0.6);
    return out;
  }
}

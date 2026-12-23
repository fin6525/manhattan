import { Vector3 } from 'three';

export const UP = new Vector3(0, 1, 0);

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 0 below `a`, 1 above `b`, with an eased ramp between. */
export function smoothstep(x: number, a: number, b: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Blend factor for "close `rate` of the gap per second", independent of frame rate. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

export function approach(x: number, target: number, step: number): number {
  return x < target ? Math.min(target, x + step) : Math.max(target, x - step);
}

/** Horizontal unit vector for a camera yaw. Yaw 0 looks downtown (+Z). */
export function yawForward(yaw: number, out: Vector3): Vector3 {
  return out.set(Math.sin(yaw), 0, Math.cos(yaw));
}

/** The direction to your right when facing along horizontal `forward`. */
export function rightOf(forward: Vector3, out: Vector3): Vector3 {
  return out.set(-forward.z, 0, forward.x);
}

/** Signed difference between two angles, in -PI..PI. */
export function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Rotates the horizontal part of `v` around the vertical axis. */
export function rotateY(v: Vector3, angle: number): void {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = v.x * c + v.z * s;
  v.z = v.z * c - v.x * s;
  v.x = x;
}

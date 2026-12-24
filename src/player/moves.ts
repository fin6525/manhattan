import { Vector3 } from 'three';
import { BODY } from '../config';
import { clamp, lerp, smoothstep } from '../physics/math';
import { ANKLE, Joint, Pose, Side, placeFoot, placeHand } from './rig';

/**
 * What the body does in each kind of movement. Every function fills in a whole
 * pose from a few numbers: speed, phase, how far into a dive. Nothing here
 * remembers anything, and changes between movements are smoothed in rig.ts.
 */

type Angles = readonly [x: number, y: number, z: number];
type Key = Partial<Record<Joint, Angles>> & { drop?: number };

const KEYS = {
  perch: {
    drop: 0.46, spine: [28, 0, 0], chest: [14, 0, 0], head: [-32, 0, 0],
    armL: [-46, 0, 12], foreL: [-34, 0, 0], armR: [-42, 0, -16], foreR: [-48, 0, 0],
    legL: [-112, 0, 20], shinL: [128, 0, 0], footL: [-16, 0, 0], legR: [-106, 0, -24], shinR: [127, 0, 0], footR: [-20, 0, 0],
  },
  rise: {
    spine: [-5, 0, 0], chest: [-6, 0, 0], head: [2, 0, 0],
    armL: [-96, 0, 26], foreL: [-42, 0, 0], armR: [22, 0, -36], foreR: [-42, 0, 0],
    legL: [-62, 0, 5], shinL: [78, 0, 0], footL: [24, 0, 0], legR: [14, 0, -5], shinR: [30, 0, 0], footR: [36, 0, 0],
  },
  float: {
    spine: [6, 0, 0], chest: [2, 0, 0], head: [-6, 0, 0],
    armL: [-28, 0, 52], foreL: [-46, 0, 0], armR: [-20, 0, -58], foreR: [-40, 0, 0],
    legL: [-46, 0, 9], shinL: [62, 0, 0], footL: [26, 0, 0], legR: [-14, 0, -8], shinR: [48, 0, 0], footR: [28, 0, 0],
  },
  // Belly to the wind, arched, arms and shins pushed up by the air.
  free: {
    spine: [-13, 0, 0], chest: [-13, 0, 0], head: [-24, 0, 0],
    armL: [16, 0, 92], foreL: [-62, 0, 0], armR: [16, 0, -92], foreR: [-62, 0, 0],
    legL: [6, 0, 19], shinL: [46, 0, 0], footL: [26, 0, 0], legR: [6, 0, -19], shinR: [46, 0, 0], footR: [26, 0, 0],
  },
  // Legs down and a little bent, arms out, ready for the ground.
  brace: {
    spine: [10, 0, 0], chest: [4, 0, 0], head: [16, 0, 0],
    armL: [-22, 0, 58], foreL: [-34, 0, 0], armR: [-22, 0, -58], foreR: [-34, 0, 0],
    legL: [-34, 0, 7], shinL: [40, 0, 0], footL: [6, 0, 0], legR: [-22, 0, -7], shinR: [34, 0, 0], footR: [8, 0, 0],
  },
  // Folding at the waist: how every dive starts.
  pike: {
    spine: [34, 0, 0], chest: [22, 0, 0], head: [10, 0, 0],
    armL: [-138, 0, 16], foreL: [-10, 0, 0], armR: [-138, 0, -16], foreR: [-10, 0, 0],
    legL: [-44, 0, 3], shinL: [22, 0, 0], footL: [40, 0, 0], legR: [-38, 0, -3], shinR: [30, 0, 0], footR: [40, 0, 0],
  },
  dive: {
    spine: [-5, 0, 0], chest: [-6, 0, 0], head: [-26, 0, 0],
    armL: [20, 0, 17], foreL: [-12, 0, 0], armR: [20, 0, -17], foreR: [-12, 0, 0],
    legL: [5, 0, 3], shinL: [5, 0, 0], footL: [46, 0, 0], legR: [1, 0, -3], shinR: [10, 0, 0], footR: [46, 0, 0],
  },
  swingBack: {
    spine: [-16, 0, 0], chest: [-10, 0, 0], head: [12, 0, 0],
    armL: [34, 0, 34], foreL: [-30, 0, 0], armR: [34, 0, -34], foreR: [-30, 0, 0],
    legL: [24, 0, 5], shinL: [44, 0, 0], footL: [34, 0, 0], legR: [4, 0, -5], shinR: [74, 0, 0], footR: [34, 0, 0],
  },
  swingLow: {
    spine: [4, 0, 0], chest: [3, 0, 0], head: [2, 0, 0],
    armL: [-6, 0, 48], foreL: [-30, 0, 0], armR: [-6, 0, -48], foreR: [-30, 0, 0],
    legL: [-34, 0, 4], shinL: [18, 0, 0], footL: [30, 0, 0], legR: [-14, 0, -5], shinR: [30, 0, 0], footR: [30, 0, 0],
  },
  swingUp: {
    spine: [20, 0, 0], chest: [10, 0, 0], head: [-8, 0, 0],
    armL: [-50, 0, 42], foreL: [-28, 0, 0], armR: [-50, 0, -42], foreR: [-28, 0, 0],
    legL: [-92, 0, 6], shinL: [40, 0, 0], footL: [28, 0, 0], legR: [-68, 0, -8], shinR: [74, 0, 0], footR: [28, 0, 0],
  },
  hang: {
    spine: [2, 0, 0], chest: [0, 0, 0], head: [-4, 0, 0],
    armL: [4, 0, 14], foreL: [-18, 0, 0], armR: [4, 0, -14], foreR: [-18, 0, 0],
    legL: [-8, 0, 4], shinL: [16, 0, 0], footL: [34, 0, 0], legR: [-20, 0, -5], shinR: [36, 0, 0], footR: [32, 0, 0],
  },
  zip: {
    spine: [-8, 0, 0], chest: [-6, 0, 0], head: [-44, 0, 0],
    armL: [-166, 0, 8], foreL: [-8, 0, 0], armR: [-166, 0, -8], foreR: [-8, 0, 0],
    legL: [12, 0, 3], shinL: [16, 0, 0], footL: [46, 0, 0], legR: [-26, 0, -4], shinR: [66, 0, 0], footR: [40, 0, 0],
  },
  tuck: {
    drop: 0.3, spine: [42, 0, 0], chest: [30, 0, 0], head: [34, 0, 0],
    armL: [-74, 0, 6], foreL: [-104, 0, 0], armR: [-74, 0, -6], foreR: [-104, 0, 0],
    legL: [-126, 0, 8], shinL: [132, 0, 0], legR: [-122, 0, -8], shinR: [136, 0, 0],
  },
  // Over a ledge: hands on top, press down, knee through, stand.
  haul: {
    spine: [6, 0, 0], chest: [-6, 0, 0], head: [-18, 0, 0],
    armL: [-150, 0, 10], foreL: [-34, 0, 0], armR: [-150, 0, -10], foreR: [-34, 0, 0],
    legL: [-46, 0, 8], shinL: [84, 0, 0], footL: [10, 0, 0], legR: [-8, 0, -6], shinR: [40, 0, 0], footR: [26, 0, 0],
  },
  press: {
    spine: [40, 0, 0], chest: [14, 0, 0], head: [-36, 0, 0],
    armL: [-34, 0, 12], foreL: [-10, 0, 0], armR: [-34, 0, -12], foreR: [-10, 0, 0],
    legL: [-116, 0, 12], shinL: [118, 0, 0], footL: [-6, 0, 0], legR: [-10, 0, -8], shinR: [58, 0, 0], footR: [36, 0, 0],
  },
  step: {
    spine: [26, 0, 0], chest: [6, 0, 0], head: [-18, 0, 0],
    armL: [18, 0, 18], foreL: [-46, 0, 0], armR: [-38, 0, -14], foreR: [-52, 0, 0],
    legL: [-62, 0, 6], shinL: [70, 0, 0], footL: [-4, 0, 0], legR: [16, 0, -5], shinR: [52, 0, 0], footR: [30, 0, 0],
  },
} satisfies Record<string, Key>;
type KeyName = keyof typeof KEYS;

const baked = {} as Record<KeyName, Pose>;
for (const name of Object.keys(KEYS) as KeyName[]) {
  const pose = (baked[name] = new Pose());
  const key = KEYS[name] as Key;
  for (const j of Object.keys(key) as (Joint | 'drop')[]) if (j !== 'drop') pose.set(j, ...key[j]!);
  pose.hip.y = -(key.drop ?? 0);
}

const elbow = new Vector3();
const FLOOR = -BODY.feet + ANKLE;
const SIDES: readonly Side[] = ['L', 'R'];

/** A slow, never quite repeating wobble between -1 and 1. */
const drift = (t: number, seed: number) => (Math.sin(t + seed * 5.1) + Math.sin(t * 1.63 + seed * 2.3) * 0.7 + Math.sin(t * 2.71 + seed) * 0.4) / 2.1;

/** Reads a small table of values against speed. */
const SPEEDS = [0, 1.5, 3.5, 8, 13, 22];
function at(v: number, row: readonly number[]): number {
  let i = 0;
  while (i < SPEEDS.length - 2 && v > SPEEDS[i + 1]) i++;
  const t = clamp((v - SPEEDS[i]) / (SPEEDS[i + 1] - SPEEDS[i]), 0, 1);
  return lerp(row[i], row[i + 1], t);
}

const GAIT = {
  /** Metres covered by a left and a right step together. */
  cycle: [0.95, 1.2, 2.1, 3.9, 5.3, 7.6],
  /** Share of the cycle a foot is on the ground. Under a half there is a moment of flight. */
  duty: [0.64, 0.6, 0.38, 0.215, 0.155, 0.11],
  /** How much of a step is ahead of the body. */
  ahead: [0.5, 0.5, 0.45, 0.4, 0.38, 0.36],
  lift: [0.05, 0.08, 0.2, 0.42, 0.52, 0.55],
  crouch: [0.012, 0.03, 0.05, 0.066, 0.075, 0.075],
  bob: [0.004, 0.016, 0.034, 0.04, 0.04, 0.035],
  lean: [0, 2.5, 7, 12, 17, 20],
  arms: [3, 21, 32, 46, 58, 62],
  elbow: [16, 22, 62, 88, 96, 98],
  twist: [1, 6, 9, 13, 15, 15],
  width: [0.1, 0.07, 0.055, 0.045, 0.04, 0.04],
} as const;

/** How far the walk moves on per metre travelled, in cycles. */
export const strideRate = (v: number): number => 1 / at(v, GAIT.cycle);

export interface GroundState {
  speed: number;
  /** 0 to 1, once per left-right pair of steps. */
  phase: number;
  time: number;
  /** How far a landing has pushed the hips down, in metres. */
  squash: number;
  /** Speeding up or slowing down, and turning, each about -1 to 1. */
  push: number;
  turn: number;
  /** Where the eyes go, relative to the body, in degrees. */
  lookYaw: number;
  lookPitch: number;
}

/** Standing, walking, jogging and sprinting are one continuous movement. */
export function ground(p: Pose, g: GroundState): void {
  const v = g.speed;
  const go = smoothstep(v, 0.05, 1.3);
  const w = g.phase * Math.PI * 2;
  const duty = at(v, GAIT.duty);
  const span = at(v, GAIT.cycle) * duty * go;
  const ahead = at(v, GAIT.ahead);
  const running = smoothstep(v, 2, 4.5);
  const idle = 1 - go;
  const breath = Math.sin(g.time * 1.7);
  const shift = Math.sin(g.time * 0.42) * idle;

  // Hips: vault over the standing leg in a walk, sink onto it in a run.
  const middle = Math.cos(2 * (w - duty * Math.PI));
  const bob = lerp(middle, -middle, running) * at(v, GAIT.bob) * go;
  const lean = at(v, GAIT.lean) + g.push * lerp(6, 11, running) + g.squash * 55;
  const twist = at(v, GAIT.twist);
  p.hip.set(shift * 0.022 + Math.sin(w - duty * Math.PI + Math.PI / 2) * 0.012 * go * (1 - running * 0.6), -at(v, GAIT.crouch) + bob - g.squash - Math.abs(shift) * 0.006, lean * 0.0024 - g.squash * 0.28);
  // The pelvis swings with the leg that goes forward, the shoulders against it.
  const swing = Math.cos(w);
  p.set('hips', lean * 0.42, -swing * twist * 0.6, -g.turn * 9 + shift * 2.2 + Math.sin(w - duty * Math.PI + Math.PI / 2) * 3.2 * go);
  p.set('spine', lean * 0.38 + breath * 0.5 * idle, swing * twist * 0.75, -g.turn * 5 - shift * 2.6);
  p.set('chest', lean * 0.2 - 1 + breath * 1.1, swing * twist * 0.85 + g.lookYaw * 0.18, -Math.sin(w - duty * Math.PI + Math.PI / 2) * 2.4 * go);
  p.set('head', -lean * 0.82 + g.lookPitch, g.lookYaw * 0.72 - swing * twist * 0.9, g.turn * 8);

  for (const side of SIDES) {
    const s = side === 'L' ? 1 : -1;
    const f = (((g.phase + (s > 0 ? 0 : 0.5)) % 1) + 1) % 1;
    const start = span * ahead;
    const end = start - span;
    const off = lerp(26, 52, running) * go;
    let z: number;
    let y: number;
    let pitch: number;
    if (f < duty) {
      // On the ground: carried back at exactly the speed of the ground. The heel
      // strikes first, then leaves first.
      const t = f / duty;
      z = lerp(start, end, t);
      const heel = smoothstep(t, 0.52, 1);
      pitch = off * heel * heel - lerp(17, 4, running) * go * (1 - smoothstep(t, 0, 0.18));
    } else {
      // Through the air, leaving and arriving at ground speed.
      const t = (f - duty) / (1 - duty);
      const slope = (-span / duty) * (1 - duty);
      const t2 = t * t;
      const t3 = t2 * t;
      const soft = lerp(0.8, 0.45, running);
      z = (2 * t3 - 3 * t2 + 1) * end + (t3 - 2 * t2 + t) * slope * soft + (-2 * t3 + 3 * t2) * start + (t3 - t2) * slope * soft;
      pitch = lerp(off, -lerp(17, 4, running) * go, smoothstep(t, 0.05, lerp(0.6, 0.85, running))) + running * 22 * Math.sin(Math.PI * Math.min(1, t * 1.7)) * (t < 0.59 ? 1 : 0);
    }
    const t = f < duty ? 0 : (f - duty) / (1 - duty);
    // Up on the toes the ankle rises; in the air the foot is carried high.
    y = Math.max(0, Math.sin((Math.max(0, pitch) * Math.PI) / 180)) * 0.135 * (1 - smoothstep(t, 0, 0.5));
    y += at(v, GAIT.lift) * go * Math.sin(Math.PI * Math.pow(t, lerp(0.75, 0.86, running)));
    const wide = at(v, GAIT.width) + g.squash * 0.16;
    placeFoot(p, side, s * wide, FLOOR + y, z - 0.012 + idle * s * 0.035 - g.push * 0.03, pitch, lerp(9, 4, go) + g.squash * 14, 0.1 + g.squash * 0.9);

    // Arms go against the legs, bent more the faster it gets.
    const arm = Math.cos(w + (s > 0 ? 0 : Math.PI) - 0.25) * at(v, GAIT.arms);
    const bend = at(v, GAIT.elbow);
    const loose = idle * (2 * drift(g.time * 0.5, s));
    p.set(`arm${side}`, arm + lerp(3, -6, running) + loose - g.squash * 70 - g.push * 4, 0, s * (lerp(8, 13, running) + g.squash * 58));
    p.set(`fore${side}`, -bend - Math.max(0, -arm) * lerp(0.25, 0.3, running) + loose * 0.7 - g.squash * 40, 0, -s * lerp(2, 22, running));
  }
}

export interface AirState {
  /** Vertical speed, and total. */
  rise: number;
  speed: number;
  /** 0 = upright, 1 = fully into a head-first dive. */
  dive: number;
  /** 1 just before touching down. */
  brace: number;
  time: number;
  /** -1 to 1: rolling into a turn. */
  bank: number;
}

/** Jumping, floating, falling and diving. */
export function air(p: Pose, a: AirState): void {
  p.copy(baked.float);
  p.blend(baked.rise, smoothstep(a.rise, 0, 8));
  p.blend(baked.free, smoothstep(-a.rise, 9, 27));

  // The wind works on whatever sticks out.
  const wind = smoothstep(a.speed, 12, 55) * (1 - a.dive * 0.72);
  const t = a.time * lerp(5, 11, wind);
  for (const side of SIDES) {
    const s = side === 'L' ? 1 : -1;
    p.add(`arm${side}`, drift(t, s) * 7 * wind - a.bank * s * 16, 0, drift(t * 0.8, s + 2) * 6 * wind);
    p.add(`fore${side}`, drift(t * 1.2, s + 4) * 9 * wind);
    p.add(`leg${side}`, drift(t * 0.7, s + 6) * 5 * wind + a.bank * s * 9);
    p.add(`shin${side}`, drift(t, s + 8) * 8 * wind);
  }

  if (a.dive > 0) {
    // Fold first, then lengthen into the dive.
    const fold = Math.sin(Math.PI * clamp(a.dive, 0, 1)) ** 1.4;
    p.blend(baked.dive, smoothstep(a.dive, 0.25, 1));
    p.blend(baked.pike, fold * 0.85);
    const kick = Math.sin(a.time * 7.5) * 4 * a.dive;
    p.add('legL', kick);
    p.add('legR', -kick);
    // A dropped shoulder steers.
    p.add('chest', 0, a.bank * 18 * a.dive, a.bank * 10 * a.dive);
    p.add('armL', 0, 0, Math.max(0, a.bank) * 34 * a.dive);
    p.add('armR', 0, 0, Math.min(0, a.bank) * 34 * a.dive);
  }
  p.blend(baked.brace, a.brace);
}

/** `angle` runs from about -1 (coming down) through 0 (the bottom) to 1 (rising). */
export function swing(p: Pose, angle: number, speed: number, time: number, lookYaw: number, lookPitch: number): void {
  p.copy(baked.swingLow);
  p.blend(baked.swingBack, smoothstep(-angle, 0.02, 0.8));
  p.blend(baked.swingUp, smoothstep(angle, 0.05, 0.95));
  const calm = 1 - smoothstep(speed, 4, 15);
  p.blend(baked.hang, calm);
  const w = lerp(5, 2.2, calm);
  for (const side of SIDES) {
    const s = side === 'L' ? 1 : -1;
    p.add(`leg${side}`, drift(time * w * 0.6, s) * 4, 0, 0);
    p.add(`shin${side}`, drift(time * w * 0.8, s + 3) * 6);
    p.add(`arm${side}`, drift(time * w * 0.5, s + 5) * 5);
  }
  p.add('head', lookPitch * 0.7, lookYaw * 0.7);
}

export function zip(p: Pose, time: number): void {
  p.copy(baked.zip);
  const k = Math.sin(time * 9) * 5;
  p.add('legL', k);
  p.add('legR', -k);
}

export const perch = (p: Pose, time: number, lookYaw: number, lookPitch: number): void => {
  p.copy(baked.perch);
  p.add('chest', Math.sin(time * 1.7) * 1.5, lookYaw * 0.15);
  p.add('head', lookPitch * 0.8, lookYaw * 0.7);
};

export const tuck = (p: Pose): void => void p.copy(baked.tuck);

/** Sitting at the wheel, both hands on the rim. `steer` is -1 to 1, right to left. */
export function drive(p: Pose, steer: number, time: number, lookYaw: number, lookPitch: number): void {
  p.hip.set(0, 0, 0);
  p.set('hips', -14, 0, 0);
  p.set('spine', 4 + Math.sin(time * 1.6) * 0.5, 0, steer * 3);
  p.set('chest', 5, steer * 5, 0);
  p.set('head', 4 + lookPitch * 0.6, lookYaw * 0.55, 0);
  for (const side of SIDES) {
    const s = side === 'L' ? 1 : -1;
    // The hands go round with the rim, 0.17 m from its middle.
    const a = s * 1.25 + steer * 1.5;
    const reach = 0.165;
    elbow.set(s * 0.6, -1, -0.15);
    placeHand(p, side, Math.sin(a) * reach, 0.32 + Math.cos(a) * reach * 0.91, 0.5 - Math.cos(a) * reach * 0.4, elbow);
    p.set(`leg${side}`, -70, s * -4, s * 5);
    p.set(`shin${side}`, 52);
    p.set(`foot${side}`, 6);
  }
}

/** Over a ledge, `t` from 0 to 1. */
export function vault(p: Pose, t: number): void {
  p.copy(baked.haul).blend(baked.press, smoothstep(t, 0.05, 0.5)).blend(baked.step, smoothstep(t, 0.55, 1));
}

/** Metres climbed in one left-right cycle. */
export const CLIMB_CYCLE = 1.3;
/** Distance from the hips to the wall while climbing. */
export const CLIMB_GAP = 0.36;

/**
 * Hand over hand. The body faces the wall (+Z). Each hand and foot grips a fixed
 * point while the body moves past it, then lets go and reaches for the next one,
 * always the hand on one side together with the opposite foot.
 */
export function climb(p: Pose, phase: number, speed: number, along: number, upward: number, time: number, lookYaw: number, lookPitch: number): void {
  const moving = smoothstep(speed, 0.1, 1.6);
  const w = phase * Math.PI * 2;
  // The body surges with every pull, and swings across to the holding hand.
  const pull = Math.sin(w * 2 - 0.6) * 0.035 * moving;
  const sway = Math.sin(w) * moving;
  const breath = Math.sin(time * 1.7);
  p.hip.set(sway * 0.05 * upward, pull + breath * 0.004, 0.0);
  p.set('hips', 7, sway * 8, sway * 5);
  p.set('spine', 5, sway * 4, -sway * 5);
  p.set('chest', -4 + breath, -sway * 9, -sway * 6);
  p.set('head', -24 * (0.35 + 0.65 * Math.abs(upward)) + lookPitch * 0.5, lookYaw * 0.6 + sway * 5, 0);

  // A grip carries the body exactly as far as the hand moves against it.
  const grip = 0.5;
  const span = (grip * CLIMB_CYCLE) / 2;
  for (const side of SIDES) {
    const s = side === 'L' ? 1 : -1;
    const step = (offset: number) => {
      const f = (((phase + offset) % 1) + 1) % 1;
      if (f < grip) return { at: lerp(1, -1, f / grip), away: 0 };
      const t = (f - grip) / (1 - grip);
      return { at: lerp(-1, 1, t * t * (3 - 2 * t)), away: Math.sin(Math.PI * t) };
    };
    const h = step(s > 0 ? 0 : 0.5);
    const f = step(s > 0 ? 0.55 : 0.05);
    const wall = CLIMB_GAP;
    elbow.set(s * 0.75, -0.7, -0.55).normalize();
    placeHand(p, side, s * 0.235 + h.at * span * 0.9 * along, 0.62 + h.at * span * upward, wall - 0.035 - h.away * 0.13 * moving, elbow);
    placeFoot(p, side, s * 0.17 + f.at * span * 0.8 * along + f.away * s * 0.03, -0.53 + s * 0.03 + f.at * span * upward, wall - 0.215 - f.away * 0.1 * moving, -28 + f.away * 24, 24, 0.75);
  }
}

import { Vector3 } from 'three';
import type { CityPlan } from '../city/layout';
import { Course, Medal, Ring, drawCourses } from './courses';

export type ChallengeEvent =
  | { type: 'tick'; left: number }
  | { type: 'go' }
  | { type: 'ring'; ring: Ring; last: boolean }
  | { type: 'won'; course: Course; medal: Medal; time: number }
  | { type: 'lost'; course: Course; why: 'time' | 'quit' };

export const MEDALS: readonly Medal[] = ['gold', 'silver', 'bronze'];

/** How close you must be to a start to begin it. */
const REACH = { web: 2.6, car: 5 };
/** After a failed go, E takes you back to the start for this long. */
const OFFER = 10;

/**
 * The rules: standing at a start, counting down, going through rings in order
 * against the clock. Knows nothing about graphics. What has been won is only
 * remembered here, so everything is back, and new, when the game loads again.
 */
export class Challenges {
  readonly events: ChallengeEvent[] = [];
  /** Those not won yet. */
  readonly open: Course[];
  readonly total: number;
  current: Course | null = null;
  phase: 'idle' | 'count' | 'go' = 'idle';
  /** Seconds to go while counting down, seconds gone while racing. */
  clock = 0;
  /** Number of the ring to go through next. */
  next = 0;
  /** In a car in a web challenge, or on foot in a car one: rings do not count. */
  wrongWay = false;
  /** The one just lost, while it can be tried again with one key. */
  again: Course | null = null;
  private offer = 0;
  private readonly a = new Vector3();
  private readonly b = new Vector3();

  constructor(plan: CityPlan, seed: number) {
    this.open = drawCourses(plan, seed);
    this.total = this.open.length;
  }

  get busy(): boolean {
    return this.phase !== 'idle';
  }

  get target(): Ring | null {
    return this.current?.rings[this.next] ?? null;
  }

  /** The best medal still in reach, and its time. */
  get chance(): { medal: Medal; time: number } {
    const { times } = this.current!;
    const now = this.phase === 'go' ? this.clock : 0;
    const medal = MEDALS.find((m) => now <= times[m]) ?? 'bronze';
    return { medal, time: times[medal] };
  }

  /** Where to put someone back who missed a ring: the last one, or the start. */
  get back(): { x: number; y: number; z: number; yaw: number; flying: boolean } | null {
    const { current: c, next } = this;
    if (!c || this.phase !== 'go') return null;
    if (next === 0) return { ...c.start, flying: false };
    const last = c.rings[next - 1];
    const to = c.rings[next];
    return { x: last.x, y: last.y, z: last.z, yaw: Math.atan2(to.x - last.x, to.z - last.z), flying: c.mode === 'web' };
  }

  /** The start marker someone is standing in. `feet` is the height of their soles, or of their car. */
  startAt(x: number, feet: number, z: number): Course | null {
    if (this.busy) return null;
    return this.open.find((c) => Math.hypot(c.start.x - x, c.start.z - z) < REACH[c.mode] && Math.abs(c.start.y - feet) < 2.5) ?? null;
  }

  begin(course: Course): void {
    this.current = course;
    this.phase = 'count';
    this.clock = 3;
    this.next = 0;
    this.again = null;
    this.wrongWay = false;
    this.events.push({ type: 'tick', left: 3 });
  }

  quit(): void {
    if (this.busy) this.lose('quit');
  }

  private lose(why: 'time' | 'quit'): void {
    const course = this.current!;
    this.stop();
    this.again = course;
    this.offer = OFFER;
    this.events.push({ type: 'lost', course, why });
  }

  private stop(): void {
    this.current = null;
    this.phase = 'idle';
    this.next = 0;
    this.wrongWay = false;
  }

  /** One physics step, from `from` to `to`. */
  step(dt: number, from: Vector3, to: Vector3, driving: boolean): void {
    if (this.phase === 'idle') {
      if (this.again && (this.offer -= dt) <= 0) this.again = null;
      return;
    }
    const course = this.current!;
    if (this.phase === 'count') {
      const before = Math.ceil(this.clock);
      this.clock -= dt;
      if (this.clock <= 0) {
        this.phase = 'go';
        this.clock = 0;
        this.events.push({ type: 'go' });
      } else if (Math.ceil(this.clock) < before) this.events.push({ type: 'tick', left: Math.ceil(this.clock) });
      return;
    }
    this.clock += dt;
    this.wrongWay = driving !== (course.mode === 'car');
    const ring = course.rings[this.next];
    if (!this.wrongWay && this.through(ring, from, to, course.mode === 'car')) {
      this.next++;
      const last = this.next === course.rings.length;
      this.events.push({ type: 'ring', ring, last });
      if (last) {
        const time = this.clock;
        const medal = MEDALS.find((m) => time <= course.times[m]);
        if (!medal) return this.lose('time');
        this.stop();
        this.open.splice(this.open.indexOf(course), 1);
        this.events.push({ type: 'won', course, medal, time });
        return;
      }
    }
    if (this.clock > course.times.bronze) this.lose('time');
  }

  /** Did this step touch the ring? Measured to the nearest point of the step, so speed cannot skip it. */
  private through(ring: Ring, from: Vector3, to: Vector3, flat: boolean): boolean {
    const step = this.a.subVectors(to, from);
    const off = this.b.set(ring.x - from.x, ring.y - from.y, ring.z - from.z);
    if (flat) step.y = off.y = 0;
    // A reset is not a flight through the ring.
    if (step.lengthSq() > 25) return false;
    const t = Math.min(1, Math.max(0, off.dot(step) / Math.max(step.lengthSq(), 1e-9)));
    return off.addScaledVector(step, -t).lengthSq() < (ring.r + 1.2) ** 2;
  }
}

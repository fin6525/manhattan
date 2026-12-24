import type { CityPlan } from '../city/layout';

export interface Pole {
  kind: 'lamp' | 'signal' | 'tree';
  /** Its number in the plan. */
  i: number;
  x: number;
  z: number;
  r: number;
  /** 0 = standing. Radians once it topples, away from the car that hit it. */
  lean: number;
  rate: number;
  dx: number;
  dz: number;
}

const CELL = 12;
/** Lying on the ground, propped up a little by its arm. */
const FLAT = 1.5;

/** Lamp posts, traffic lights and tree trunks: thin things that only cars bump into. */
export class Poles {
  /** Called while a pole is on its way down, and when it is put back up. */
  onLean: (p: Pole) => void = () => {};
  private readonly cells = new Map<number, Pole[]>();
  private falling: Pole[] = [];

  constructor(plan: CityPlan) {
    const add = (kind: Pole['kind'], spots: { x: number; z: number; scale: number }[], r: number) =>
      spots.forEach((s, i) => {
        const p: Pole = { kind, i, x: s.x, z: s.z, r: r * s.scale, lean: 0, rate: 0, dx: 0, dz: 1 };
        const k = this.key(s.x, s.z);
        const list = this.cells.get(k);
        if (list) list.push(p);
        else this.cells.set(k, [p]);
      });
    add('lamp', plan.lamps, 0.14);
    add('signal', plan.signals, 0.13);
    add('tree', plan.trees, 0.2);
  }

  private key(x: number, z: number): number {
    return Math.floor(x / CELL) * 4096 + Math.floor(z / CELL);
  }

  /** Standing poles near a spot. */
  near(x: number, z: number, out: Pole[]): Pole[] {
    out.length = 0;
    for (const ax of [-4, 4]) {
      for (const az of [-4, 4]) {
        for (const p of this.cells.get(this.key(x + ax, z + az)) ?? []) if (p.lean === 0 && !out.includes(p)) out.push(p);
      }
    }
    return out;
  }

  topple(p: Pole, vx: number, vz: number): void {
    const v = Math.hypot(vx, vz) || 1;
    p.dx = vx / v;
    p.dz = vz / v;
    p.lean = 0.02;
    p.rate = 0.7 + v * 0.05;
    this.falling.push(p);
  }

  /** Lets toppled poles fall, and puts them back up once nobody is near. */
  update(dt: number, x: number, z: number, forget: number): void {
    this.falling = this.falling.filter((p) => {
      if (Math.hypot(p.x - x, p.z - z) > forget) {
        p.lean = p.rate = 0;
        this.onLean(p);
        return false;
      }
      if (p.lean >= FLAT && Math.abs(p.rate) < 0.05) return true;
      p.rate += 3.4 * Math.sin(p.lean) * dt;
      p.lean += p.rate * dt;
      if (p.lean > FLAT) {
        p.lean = FLAT;
        p.rate = p.rate > 0.5 ? -p.rate * 0.22 : 0;
      }
      this.onLean(p);
      return true;
    });
  }
}

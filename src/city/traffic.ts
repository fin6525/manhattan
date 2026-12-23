import { MovingBoxes } from '../physics/colliders';
import { GRID, NORTH, PARK, Spot, WEST, carSize } from './layout';

/** Metres over which a car fades in or out at the ends of its lane. */
export const LANE_FADE = 7;

/**
 * Cars driving down the avenues. Every car in a lane keeps the same speed and
 * goes round in a loop: off the far end and back in at the start. That makes
 * its position a formula of the time, which the vertex shader works out for
 * drawing and this class works out for collisions and sound.
 */
export class Traffic implements MovingBoxes {
  readonly count: number;
  readonly boxes: Float64Array;
  readonly speeds: Float64Array;
  readonly tallest = 2.2;
  /** Per car: distance along the lane at time 0, lane length, speed. */
  readonly lanes: Float32Array;
  time = 0;

  constructor(readonly spots: Spot[]) {
    this.count = spots.length;
    this.boxes = new Float64Array(this.count * 6);
    this.speeds = new Float64Array(this.count);
    this.lanes = new Float32Array(this.count * 3);
    spots.forEach((s, i) => {
      const avenue = Math.round((s.x - WEST) / GRID.pitchX);
      const lane = s.x - (WEST + avenue * GRID.pitchX);
      let z0 = NORTH;
      let z1 = -NORTH;
      // The middle avenue is cut in two by the park.
      if (avenue > PARK.c0 && avenue <= PARK.c1) {
        if (s.z > NORTH + PARK.r1 * GRID.pitchZ) z0 = NORTH + (PARK.r1 + 1) * GRID.pitchZ;
        else z1 = NORTH + PARK.r0 * GRID.pitchZ;
      }
      const south = Math.cos(s.turn) > 0;
      const speed = 9.5 + ((avenue * 7 + Math.round(lane * 3) + 60) % 5) * 1.1;
      this.lanes.set([south ? s.z - z0 : z1 - s.z, z1 - z0, speed], i * 3);
      this.speeds[i] = south ? speed : -speed;
      const { w, l, h } = carSize(s);
      this.boxes.set([s.x - w, 0, s.z - l, s.x + w, h, s.z + l], i * 6);
    });
    this.advance(0);
  }

  /** Metres car `i` has moved from its spot, the way it faces. */
  private shift(i: number): number {
    const at = this.lanes[i * 3];
    const length = this.lanes[i * 3 + 1];
    return ((at + this.time * this.lanes[i * 3 + 2]) % length) - at;
  }

  /** World Z of a car right now. */
  z(i: number): number {
    return this.spots[i].z + Math.sign(this.speeds[i]) * this.shift(i);
  }

  advance(dt: number): void {
    this.time += dt;
    for (let i = 0; i < this.count; i++) {
      const z = this.z(i);
      const l = carSize(this.spots[i]).l;
      this.boxes[i * 6 + 2] = z - l;
      this.boxes[i * 6 + 5] = z + l;
    }
  }
}

import * as THREE from 'three';
import { damp, smoothstep } from '../physics/math';
import type { Challenges } from './Challenges';
import type { Course, Mode, Ring } from './courses';

/** Colours of the two kinds of challenge, in the city and on the maps. */
export const TINT: Record<Mode, string> = { web: '#38b6ff', car: '#cf7bff' };
export const RING_TINT = '#ffb02e';

const TAU = Math.PI * 2;
const ABOVE = new THREE.Color(1, 1, 1);

/** Unlit and never fogged: these are signs, not things in the city. */
const paint = (extra: THREE.MeshBasicMaterialParameters = {}) =>
  new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide, ...extra });

/** A wall of light, open at both ends, that fades out towards the top. */
function beam(sides: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, sides, 1, true).translate(0, 0.5, 0);
  const p = g.getAttribute('position');
  const c = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) c.set([1, 1, 1, p.getY(i) > 0.5 ? 0 : 1], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(c, 4));
  return g;
}

/** A hoop of radius 1, chequered if it is the finish. */
function hoop(finish: boolean, thick: number): THREE.BufferGeometry {
  const around = 72;
  const g = new THREE.TorusGeometry(1, thick, 8, around).toNonIndexed();
  const p = g.getAttribute('position');
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const [x, y] = [0, 1].map((k) => (p.getComponent(i, k) + p.getComponent(i + 1, k) + p.getComponent(i + 2, k)) / 3);
    const dark = finish && Math.floor(((Math.atan2(y, x) + TAU) / TAU) * 24) % 2 === 1;
    for (let k = 0; k < 3; k++) {
      // A little darker towards the outside, or it would look flat.
      const lit = 1 - 0.38 * smoothstep(Math.hypot(p.getX(i + k), p.getY(i + k)), 1 - thick * 0.4, 1 + thick);
      c.set(dark ? [0.03, 0.04, 0.05] : [lit, lit, lit], (i + k) * 3);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Three arrowheads in a row, pointing along +X. */
function chevrons(): THREE.BufferGeometry {
  const at: number[] = [];
  for (const x of [-0.95, 0, 0.95]) {
    const [a, b] = [0.62, 0.42];
    for (const s of [1, -1]) {
      const q = [[x + a, 0], [x, s], [x - b, s], [x + a - b, 0]];
      for (const i of [0, 1, 2, 0, 2, 3]) at.push(q[i][0], q[i][1], 0);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
}

/** One hoop: a solid picture, and a faint one that shows through buildings. */
class Hoop {
  readonly group = new THREE.Group();
  private readonly solid: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly ghost: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  constructor(private readonly shapes: readonly THREE.BufferGeometry[]) {
    this.solid = new THREE.Mesh(shapes[0], paint({ vertexColors: true }));
    this.ghost = new THREE.Mesh(shapes[0], paint({ depthFunc: THREE.GreaterDepth }));
    this.ghost.renderOrder = 7;
    this.solid.renderOrder = 8;
    this.group.add(this.solid, this.ghost);
    this.group.visible = false;
  }

  show(ring: Ring, last: boolean, colour: string, strength: number, size = 1, far = false): void {
    const { solid, ghost, group } = this;
    group.visible = strength > 0.01;
    group.position.set(ring.x, ring.y, ring.z);
    group.rotation.y = ring.yaw;
    group.scale.setScalar(ring.r * size);
    solid.geometry = ghost.geometry = this.shapes[(last ? 2 : 0) + (far ? 1 : 0)];
    solid.material.color.set(last ? '#ffffff' : colour);
    ghost.material.color.set(last ? '#ffffff' : colour);
    solid.material.opacity = strength;
    ghost.material.opacity = strength * 0.3;
  }
}

interface Marker {
  course: Course;
  group: THREE.Group;
  pad: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  pillar: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  sign: THREE.Object3D;
  shown: number;
}

/**
 * Everything of the challenges that stands in the city: a pillar of light at
 * each start, and during a challenge the next two hoops.
 */
export class RingView {
  readonly group = new THREE.Group();
  /** Plain and finish, each also with a thicker rim for when it is far away. */
  private readonly shapes = [hoop(false, 0.05), hoop(false, 0.1), hoop(true, 0.05), hoop(true, 0.1)];
  private readonly next = new Hoop(this.shapes);
  private readonly after = new Hoop(this.shapes);
  private readonly burst = new Hoop(this.shapes);
  private readonly arrow = new THREE.Mesh(chevrons(), paint({ color: RING_TINT }));
  private readonly markers: Marker[];
  private passed: { ring: Ring; last: boolean; age: number } | null = null;
  private time = 0;
  /** Eased, so that a new hoop grows in. */
  private grown = 0;
  private seen: Ring | null = null;

  constructor(private readonly challenges: Challenges) {
    const wall = beam(40);
    const wheel = new THREE.TorusGeometry(0.62, 0.075, 8, 36);
    const spoke = new THREE.BoxGeometry(0.62, 0.13, 0.06).translate(0.31, 0, 0);
    this.markers = challenges.open.map((course) => {
      const colour = TINT[course.mode];
      const group = new THREE.Group();
      const { x, y, z } = course.start;
      group.position.set(x, y + 0.04, z);
      const pad = new THREE.Mesh(wall, paint({ color: colour, vertexColors: true }));
      const pillar = new THREE.Mesh(wall, paint({ color: colour, vertexColors: true }));
      const wide = course.mode === 'web' ? 1.7 : 3.4;
      pad.scale.set(wide, course.mode === 'web' ? 1.5 : 1.9, wide);
      pillar.scale.set(0.5, 380, 0.5);
      // A hoop over the web ones, a steering wheel over the car ones.
      const sign = new THREE.Group();
      const flat = paint({ color: colour, opacity: 0.95, side: THREE.FrontSide, depthWrite: true });
      sign.add(new THREE.Mesh(wheel, flat));
      if (course.mode === 'car') for (const turn of [0, Math.PI, -Math.PI / 2]) {
        const s = new THREE.Mesh(spoke, flat);
        s.rotation.z = turn;
        sign.add(s);
      }
      sign.position.y = course.mode === 'web' ? 2.9 : 3.6;
      sign.scale.setScalar(course.mode === 'web' ? 0.8 : 1.2);
      group.add(pad, pillar, sign);
      this.group.add(group);
      return { course, group, pad, pillar, sign, shown: 0 };
    });
    this.arrow.renderOrder = 8;
    this.group.add(this.next.group, this.after.group, this.burst.group, this.arrow);
  }

  /** Someone went through a hoop: it flies apart. */
  pass(ring: Ring, last: boolean): void {
    this.passed = { ring, last, age: 0 };
  }

  update(dt: number, eye: THREE.Vector3): void {
    const { challenges } = this;
    this.time += dt;
    for (const m of this.markers) {
      const on = !challenges.busy && challenges.open.includes(m.course);
      m.shown += ((on ? 1 : 0) - m.shown) * damp(7, dt);
      m.group.visible = m.shown > 0.02;
      if (!m.group.visible) continue;
      const d = Math.hypot(eye.x - m.group.position.x, eye.z - m.group.position.z);
      const beat = 0.85 + 0.15 * Math.sin(this.time * 2.6);
      m.pad.material.opacity = 0.6 * m.shown * beat;
      // From afar a beacon as wide as it needs to be; close by it gets out of the way.
      const wide = Math.max(0.3, d * 0.0042);
      m.pillar.scale.x = m.pillar.scale.z = wide;
      m.pillar.material.opacity = 0.75 * m.shown * Math.min(1, Math.max(0.12, (d - 8) / 40));
      m.sign.rotation.y = this.time * 1.3;
      m.sign.visible = m.shown > 0.5 && d > 9;
    }

    const course = challenges.current;
    const ring = challenges.target;
    if (ring !== this.seen) {
      this.seen = ring;
      this.grown = 0;
    }
    this.grown += (1 - this.grown) * damp(9, dt);
    this.next.group.visible = this.after.group.visible = this.arrow.visible = false;
    if (course && ring) {
      const i = challenges.next;
      const last = i === course.rings.length - 1;
      const beat = 1 + 0.025 * Math.sin(this.time * 5);
      this.next.show(ring, last, RING_TINT, 0.98, (0.72 + 0.28 * this.grown) * beat, Math.hypot(ring.x - eye.x, ring.z - eye.z) > 110);
      if (last && course.style === 'trial') this.farHoop(ring, eye);
      const then = course.rings[i + 1];
      if (then) {
        this.after.show(then, i + 1 === course.rings.length - 1, RING_TINT, 0.36);
        this.pointOn(ring, then, eye);
      }
    }
    if (this.passed) {
      const p = this.passed;
      p.age += dt / 0.45;
      this.burst.show(p.ring, p.last, '#ffffff', Math.max(0, 1 - p.age) * 0.9, 1 + p.age * 0.45);
      if (p.age >= 1) this.passed = null;
    }
  }

  /** A finish can be a kilometre away: never drawn so small that it cannot be seen. */
  private farHoop(ring: Ring, eye: THREE.Vector3): void {
    const d = Math.hypot(ring.x - eye.x, ring.y - eye.y, ring.z - eye.z);
    if (d > 350) this.next.group.scale.multiplyScalar(d / 350);
  }

  /** The arrows inside a hoop show which way it goes on from there. */
  private pointOn(ring: Ring, then: Ring, eye: THREE.Vector3): void {
    const { arrow } = this;
    arrow.position.set(ring.x, ring.y + (ring.y < ring.r ? 1.2 : 0), ring.z);
    const [dx, dy, dz] = [then.x - ring.x, then.y - ring.y, then.z - ring.z];
    const flat = Math.hypot(dx, dz);
    const way = Math.atan2(dx, dz);
    let bend = way - ring.yaw;
    bend = Math.atan2(Math.sin(bend), Math.cos(bend));
    // Straight on needs no arrow.
    arrow.visible = Math.abs(bend) > 0.3;
    const facing = Math.sin(ring.yaw) * (ring.x - eye.x) + Math.cos(ring.yaw) * (ring.z - eye.z) > 0 ? 1 : -1;
    arrow.rotation.set(0, ring.yaw + Math.PI, 0);
    const angle = (bend > 0 ? Math.PI : 0) + (bend > 0 ? -1 : 1) * Math.atan2(dy, flat);
    arrow.rotateZ(angle);
    arrow.scale.setScalar(ring.r * 0.24);
    arrow.material.color.set(RING_TINT).lerp(ABOVE, 0.25 + 0.25 * Math.sin(this.time * 8));
    arrow.material.opacity = 0.85 * this.grown * (facing > 0 ? 1 : 0.4);
  }
}

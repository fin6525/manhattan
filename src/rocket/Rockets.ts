import * as THREE from 'three';
import { ShadeMaps, cityLit } from '../city/atmosphere';
import type { CarRef, Fleet } from '../cars/Fleet';
import { ColliderWorld, makeRayHit } from '../physics/colliders';
import { rocketModel } from './launcher';

const MOST = 8;
const START = 34;
const TOP = 105;
const PUSH = 190;
const LIFE = 5;

interface Rocket {
  mesh: THREE.Group;
  flame: THREE.Mesh;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  age: number;
  live: boolean;
  /** Metres since the last puff of smoke. */
  gap: number;
}

export interface Impact {
  at: THREE.Vector3;
  way: THREE.Vector3;
  /** What it hit: a wall's or floor's direction, or null for a car or thin air. */
  normal: THREE.Vector3 | null;
  ref: CarRef | null;
}

/** Rockets on their way. They fly straight, speeding up, until something is in the way. */
export class Rockets {
  readonly group = new THREE.Group();
  readonly impacts: Impact[] = [];
  /** Asked for smoke along the path: place, and the rocket's direction. */
  onTrail: (at: THREE.Vector3, dir: THREE.Vector3) => void = () => {};
  private readonly pool: Rocket[] = [];
  private readonly hit = makeRayHit();
  private readonly tmp = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3(0, 0, 1);

  constructor(private readonly world: ColliderWorld, private readonly fleet: Fleet, maps: ShadeMaps) {
    const geometry = rocketModel();
    const material = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }), maps, 'cloth');
    const fire = new THREE.ConeGeometry(0.05, 0.85, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.66);
    for (let i = 0; i < MOST; i++) {
      const mesh = new THREE.Group();
      const flame = new THREE.Mesh(fire, new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 4.2, 1.1), fog: false, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
      mesh.add(new THREE.Mesh(geometry, material), flame);
      mesh.visible = false;
      this.group.add(mesh);
      this.pool.push({ mesh, flame, pos: new THREE.Vector3(), prev: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), speed: 0, age: 0, live: false, gap: 0 });
    }
  }

  get flying(): boolean {
    return this.pool.some((r) => r.live);
  }

  fire(from: THREE.Vector3, dir: THREE.Vector3, carry: number): void {
    const r = this.pool.find((q) => !q.live) ?? this.pool.reduce((a, b) => (a.age > b.age ? a : b));
    r.live = r.mesh.visible = true;
    r.age = r.gap = 0;
    r.pos.copy(from);
    r.prev.copy(from);
    r.dir.copy(dir).normalize();
    r.speed = START + Math.max(0, carry);
    r.mesh.quaternion.setFromUnitVectors(this.ahead, r.dir);
  }

  /** One physics step. */
  step(dt: number): void {
    const { world, hit, tmp } = this;
    for (const r of this.pool) {
      if (!r.live) continue;
      r.age += dt;
      r.speed = Math.min(TOP, r.speed + PUSH * dt);
      r.prev.copy(r.pos);
      const far = r.speed * dt;
      let stop = far;
      let normal: THREE.Vector3 | null = null;
      let ref: CarRef | null = null;
      if (world.raycast(r.pos, r.dir, far + 0.3, hit, 0.05)) {
        stop = Math.max(0, hit.distance - 0.05);
        ref = this.fleet.parkedAt(hit.box);
        normal = ref ? null : hit.normal.clone();
      }
      const car = this.fleet.strike(r.pos, r.dir, stop);
      if (car) {
        stop = car.distance;
        ref = car.ref;
        normal = null;
      }
      tmp.copy(r.pos).addScaledVector(r.dir, stop);
      // Streets and rooftops are heights, not walls.
      const floor = world.groundAt(tmp.x, tmp.z, r.pos.y + 0.4);
      const landed = tmp.y < floor + 0.06;
      if (landed) {
        const drop = r.pos.y - tmp.y;
        if (drop > 1e-4) tmp.lerpVectors(r.pos, tmp, Math.min(1, Math.max(0, (r.pos.y - floor - 0.06) / drop)));
        normal = new THREE.Vector3(0, 1, 0);
        ref = null;
      }
      r.pos.copy(tmp);
      if (landed || normal || ref || r.age > LIFE) {
        r.live = r.mesh.visible = false;
        this.impacts.push({ at: r.pos.clone(), way: r.dir.clone(), normal, ref });
        continue;
      }
      r.gap += stop;
      while (r.gap > 0.9) {
        r.gap -= 0.9;
        this.onTrail(tmp.copy(r.pos).addScaledVector(r.dir, -0.5 - r.gap), r.dir);
      }
    }
  }

  /** `blend` is how far the picture is into the current step. */
  update(blend: number, time: number): void {
    for (const r of this.pool) {
      if (!r.live) continue;
      r.mesh.position.lerpVectors(r.prev, r.pos, blend);
      r.mesh.rotateZ(0.16);
      r.flame.scale.set(1, 1, 0.75 + 0.35 * Math.sin(time * 91) * Math.sin(time * 57));
    }
  }

  clear(): void {
    for (const r of this.pool) r.live = r.mesh.visible = false;
    this.impacts.length = 0;
  }
}

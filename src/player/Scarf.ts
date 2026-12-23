import * as THREE from 'three';
import { cityLit, ShadeMaps } from '../city/atmosphere';

const POINTS = 9;
const SEGMENT = 0.115;

/**
 * A ribbon that trails from the neck: a chain of points that remember where
 * they were (Verlet), kept at fixed spacing and pushed by the wind of moving.
 */
export class Scarf {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshStandardMaterial;
  private readonly now: THREE.Vector3[] = [];
  private readonly was: THREE.Vector3[] = [];
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly root = new THREE.Vector3();
  private readonly flow = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly unturn = new THREE.Quaternion();
  private time = 0;
  private fresh = true;

  constructor(maps: ShadeMaps) {
    for (let i = 0; i < POINTS; i++) {
      this.now.push(new THREE.Vector3());
      this.was.push(new THREE.Vector3());
    }
    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.normal = new THREE.BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const idx: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) {
      idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    g.setAttribute('position', this.position);
    g.setAttribute('normal', this.normal);
    g.setIndex(idx);
    this.material = cityLit(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), maps, 'cloth');
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }

  /** `chest` and `turn` place the knot at the back of the neck. */
  update(dt: number, chest: THREE.Vector3, turn: THREE.Quaternion, velocity: THREE.Vector3): void {
    this.time += dt;
    const root = this.root.set(0.045, 0.235, -0.085).applyQuaternion(turn).add(chest);
    this.unturn.copy(turn).invert();
    if (this.fresh || root.distanceToSquared(this.now[0]) > 36) {
      this.fresh = false;
      for (let i = 0; i < POINTS; i++) {
        this.now[i].copy(root).y -= i * SEGMENT;
        this.was[i].copy(this.now[i]);
      }
    }
    const steps = Math.min(4, Math.max(1, Math.round(dt / 0.008)));
    const h = Math.min(dt, 0.05) / steps;
    const speed = velocity.length();
    for (let s = 0; s < steps; s++) {
      this.now[0].lerp(root, 1 / (steps - s));
      this.was[0].copy(this.now[0]);
      for (let i = 1; i < POINTS; i++) {
        const p = this.now[i];
        const w = this.was[i];
        // Still air drags the ribbon back; a ripple runs down it with speed.
        this.flow.subVectors(p, w).multiplyScalar(0.94).clampLength(0, speed * h * 1.25 + 0.025);
        w.copy(p);
        p.add(this.flow);
        const flutter = Math.sin(this.time * (9 + speed * 0.35) - i * 0.95) * (0.6 + speed * 0.11);
        p.y += (-7 + flutter * 1.5) * h * h * 6;
        this.across.set(-velocity.z, 0, velocity.x);
        if (speed > 1) p.addScaledVector(this.across, (flutter * h * h * 4) / speed);
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < POINTS; i++) {
          this.along.subVectors(this.now[i], this.now[i - 1]);
          const d = this.along.length() || 1e-4;
          const p = this.now[i].copy(this.now[i - 1]).addScaledVector(this.along, SEGMENT / d);
          // Lie against the back instead of passing through the body.
          this.along.subVectors(p, chest).applyQuaternion(this.unturn);
          const back = this.along.y > -0.02 ? -0.135 : -0.15;
          if (this.along.z > back && Math.abs(this.along.x) < 0.26 && this.along.y > -1) {
            this.along.z = back;
            p.copy(this.along.applyQuaternion(turn)).add(chest);
          }
        }
      }
    }

    // Lay the ribbon flat across the direction it streams in.
    for (let i = 0; i < POINTS; i++) {
      const a = this.now[Math.max(0, i - 1)];
      const b = this.now[Math.min(POINTS - 1, i + 1)];
      this.along.subVectors(b, a).normalize();
      this.across.set(1, 0, 0).applyQuaternion(turn);
      this.across.addScaledVector(this.along, -this.across.dot(this.along)).normalize();
      this.n.crossVectors(this.along, this.across);
      const half = 0.04 + 0.03 * Math.min(1, i / 4);
      const p = this.now[i];
      this.position.setXYZ(i * 2, p.x - this.across.x * half, p.y - this.across.y * half, p.z - this.across.z * half);
      this.position.setXYZ(i * 2 + 1, p.x + this.across.x * half, p.y + this.across.y * half, p.z + this.across.z * half);
      this.normal.setXYZ(i * 2, this.n.x, this.n.y, this.n.z);
      this.normal.setXYZ(i * 2 + 1, this.n.x, this.n.y, this.n.z);
    }
    this.position.needsUpdate = true;
    this.normal.needsUpdate = true;
  }
}

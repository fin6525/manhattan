import * as THREE from 'three';
import { inTheAir } from '../city/atmosphere';
import { clamp, damp, smoothstep } from '../physics/math';

const RINGS = 26;
const SIDES = 5;
const POOL = 6;

/** One web: a thin five-sided tube, re-laid along its curve every frame. */
class Strand {
  readonly mesh: THREE.Mesh;
  state: 'free' | 'held' | 'loose' = 'free';
  age = 0;
  readonly from = new THREE.Vector3();
  readonly to = new THREE.Vector3();
  readonly drift = new THREE.Vector3();
  private slack = 0;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly position: THREE.BufferAttribute;
  private readonly axis = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  constructor() {
    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(RINGS * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.position);
    const idx: number[] = [];
    for (let r = 0; r < RINGS - 1; r++) {
      for (let s = 0; s < SIDES; s++) {
        const a = r * SIDES + s;
        const b = r * SIDES + ((s + 1) % SIDES);
        idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    }
    g.setIndex(idx);
    this.material = inTheAir(new THREE.MeshBasicMaterial({ color: 0xf4f6f8, transparent: true, side: THREE.DoubleSide }));
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  start(from: THREE.Vector3, to: THREE.Vector3): void {
    this.state = 'held';
    this.age = 0;
    this.slack = 0;
    this.from.copy(from);
    this.to.copy(to);
    this.mesh.visible = true;
    this.material.opacity = 1;
  }

  letGo(velocity: THREE.Vector3): void {
    if (this.state !== 'held') return;
    this.state = 'loose';
    this.age = 0;
    this.drift.copy(velocity).multiplyScalar(0.35);
  }

  /** `pixel` is the size of one screen pixel at one metre, `slack` in metres. */
  update(dt: number, eye: THREE.Vector3, pixel: number, slack: number): void {
    if (this.state === 'free') return;
    this.age += dt;
    let reach = 1;
    let wiggle = 0;
    if (this.state === 'held') {
      const length = this.from.distanceTo(this.to);
      reach = clamp(this.age / (0.03 + length / 900), 0, 1);
      wiggle = 0.34 * Math.exp(-this.age * 10) * Math.min(1, length / 25);
      this.slack += (slack - this.slack) * damp(14, dt);
    } else {
      // The hand end falls away and the strand fades.
      this.drift.y -= 14 * dt;
      this.drift.multiplyScalar(1 - 1.6 * dt);
      this.from.addScaledVector(this.drift, dt);
      this.slack += 5 * dt;
      this.material.opacity = 1 - smoothstep(this.age, 0.05, 0.5);
      if (this.age > 0.5) {
        this.state = 'free';
        this.mesh.visible = false;
        return;
      }
    }

    this.axis.subVectors(this.to, this.from);
    const length = this.axis.length() || 1;
    this.axis.divideScalar(length);
    this.u.set(0, 1, 0).addScaledVector(this.axis, -this.axis.y);
    if (this.u.lengthSq() < 1e-3) this.u.set(1, 0, 0);
    this.u.normalize();
    this.v.crossVectors(this.axis, this.u);

    for (let r = 0; r < RINGS; r++) {
      const s = r / (RINGS - 1);
      const p = this.p.copy(this.from).addScaledVector(this.axis, length * s * reach);
      const belly = 4 * s * (1 - s);
      p.y -= belly * this.slack;
      const wave = wiggle * Math.sqrt(belly);
      p.addScaledVector(this.v, wave * Math.sin(s * 21 - this.age * 70));
      p.addScaledVector(this.u, wave * Math.cos(s * 21 - this.age * 70));
      // Never thinner than about two pixels, so it cannot flicker away, and never
      // a fat bar when it brushes past the lens.
      const away = p.distanceTo(eye);
      const radius = Math.max(Math.min(0.013, away * 0.003), away * pixel * 0.95);
      for (let k = 0; k < SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        const cu = Math.cos(a) * radius;
        const cv = Math.sin(a) * radius;
        this.position.setXYZ(
          r * SIDES + k,
          p.x + this.u.x * cu + this.v.x * cv,
          p.y + this.u.y * cu + this.v.y * cv,
          p.z + this.u.z * cu + this.v.z * cv,
        );
      }
    }
    this.position.needsUpdate = true;
  }
}

/** The burst of threads where a web hits the wall. */
function splatGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const line = (x0: number, y0: number, x1: number, y1: number, w0: number, w1: number) => {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const nx = -(y1 - y0) / l;
    const ny = (x1 - x0) / l;
    const b = pos.length / 3;
    pos.push(x0 + nx * w0, y0 + ny * w0, 0, x0 - nx * w0, y0 - ny * w0, 0, x1 - nx * w1, y1 - ny * w1, 0, x1 + nx * w1, y1 + ny * w1, 0);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const spokes = 9;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + (i % 2) * 0.16;
    const reach = 0.52 + 0.4 * ((i * 7) % 5) * 0.25;
    line(0, 0, Math.cos(a) * reach, Math.sin(a) * reach, 0.045, 0.008);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

interface Splat {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  age: number;
}

/** All the webs on screen: the one in use, two for a zip, and old ones fading. */
export class WebLines {
  readonly group = new THREE.Group();
  private readonly strands: Strand[] = [];
  private readonly splats: Splat[] = [];
  private nextSplat = 0;
  private readonly look = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < POOL; i++) {
      const s = new Strand();
      this.strands.push(s);
      this.group.add(s.mesh);
    }
    const geometry = splatGeometry();
    for (let i = 0; i < POOL; i++) {
      const material = inTheAir(new THREE.MeshBasicMaterial({
        color: 0xf4f6f8, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      this.group.add(mesh);
      this.splats.push({ mesh, age: 99 });
    }
  }

  /** Fires a web and returns a handle; pass `normal` when it lands on a wall. */
  fire(from: THREE.Vector3, to: THREE.Vector3, normal: THREE.Vector3 | null): Strand {
    const s = this.strands.find((k) => k.state === 'free') ?? this.strands.reduce((a, b) => (a.state === 'loose' && a.age > b.age ? a : b));
    s.start(from, to);
    if (normal) {
      const splat = this.splats[this.nextSplat++ % POOL];
      splat.age = 0;
      splat.mesh.visible = true;
      splat.mesh.position.copy(to).addScaledVector(normal, 0.05);
      splat.mesh.lookAt(this.look.copy(splat.mesh.position).add(normal));
      splat.mesh.rotateZ(this.nextSplat * 1.7);
    }
    return s;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, height: number, slack: number): void {
    const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, height);
    for (const s of this.strands) s.update(dt, camera.position, pixel, s.state === 'held' ? slack : 0);
    for (const s of this.splats) {
      if (!s.mesh.visible) continue;
      s.age += dt;
      const grow = 1 - Math.exp(-Math.max(0, s.age - 0.05) * 40);
      // Hold a readable size from far away.
      const far = Math.max(1, s.mesh.position.distanceTo(camera.position) * pixel * 18);
      s.mesh.scale.setScalar(Math.max(0.001, grow * Math.min(3, far)));
      s.mesh.material.opacity = 0.95 * (1 - smoothstep(s.age, 1.4, 2.6));
      if (s.age > 2.6) s.mesh.visible = false;
    }
  }
}

export type WebStrand = Strand;

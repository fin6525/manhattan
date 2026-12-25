import * as THREE from 'three';
import { Bit, Bits } from '../cars/effects';
import { LIGHT } from '../city/daylight';

const MARKS = 28;

/** The picture of an explosion: fireball, smoke, debris, a flash of light and a scorch mark. */
export class Explosions {
  readonly mesh: THREE.InstancedMesh;
  private next = 0;
  /** Seconds left, and strength, of the two flashes the shaders know about. */
  private readonly flashes = [{ age: 9, power: 0 }, { age: 9, power: 0 }];
  /** Wrecks and craters that go on smoking for a while. */
  private readonly embers: { at: THREE.Vector3; left: number; due: number }[] = [];
  private readonly q = new THREE.Quaternion();

  constructor(private readonly bits: Bits) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
        vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy * 2.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          varying vec2 vAt;
          void main() {
            float a = atan(vAt.y, vAt.x);
            float r = length(vAt) * (1.0 + 0.16 * sin(a * 5.0 + 1.0) + 0.1 * sin(a * 11.0) + 0.07 * sin(a * 23.0 + 2.0));
            float dark = smoothstep(1.0, 0.25, r) * 0.82;
            if (dark < 0.01) discard;
            gl_FragColor = vec4(vec3(0.008), dark);
          }`,
      }),
      MARKS,
    );
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** `normal` is the wall or floor it went off against; `carry` moves the smoke along with a wreck. */
  burst(at: THREE.Vector3, normal: THREE.Vector3 | null, floor: number, eye: THREE.Vector3): void {
    const { bits } = this;
    const n = normal ?? new THREE.Vector3(0, 1, 0);
    const [x, y, z] = [at.x + n.x * 0.5, at.y + n.y * 0.5, at.z + n.z * 0.5];
    const near = eye.distanceTo(at);
    // Fewer pieces far away, where nobody can count them.
    const k = near < 90 ? 1 : 0.55;
    const many = (count: number, make: (i: number) => void) => {
      for (let i = 0; i < count * k; i++) make(i);
    };
    const near1 = () => (Math.random() - 0.5) * 2.2;
    many(20, () => bits.puff(Bit.Soot, x + near1(), y + 0.8, z + near1(), n.x * 4, 5, n.z * 4, 4.4, 0.05 + Math.random() * 0.08, 0.75 + Math.random() * 0.6));
    many(30, () => bits.puff(Bit.Fire, x + near1(), y + near1() * 0.6, z + near1(), n.x * 6, 3 + n.y * 2.5, n.z * 6, 8, Math.random(), 0.5 + Math.random() * 0.75));
    many(14, () => bits.puff(Bit.Fire, x + near1() * 0.6, y + 0.6, z + near1() * 0.6, n.x * 3, 7.5, n.z * 3, 3.6, Math.random(), 0.7 + Math.random() * 0.6));
    many(44, () => bits.puff(Bit.Spark, x, y, z, n.x * 9, 9 + n.y * 3, n.z * 9, 13, 0.5, 1.7));
    many(20, () => bits.puff(Bit.Chunk, x, y, z, n.x * 6, 8 + n.y * 2, n.z * 6, 8, Math.random(), 0.5 + Math.random() * 1.1));
    // Dust runs out over the ground.
    if (at.y - floor < 3) {
      many(18, (i) => {
        const a = (i / 18) * Math.PI * 2;
        bits.puff(Bit.Dust, at.x + Math.cos(a), floor + 0.3, at.z + Math.sin(a), Math.cos(a) * 13, 0.7, Math.sin(a) * 13, 1.2, 0.34, 1.5);
      });
      this.mark(new THREE.Vector3(at.x, floor + 0.03, at.z), new THREE.Vector3(0, 1, 0), 6.4);
    }
    if (normal && Math.abs(normal.y) < 0.5) this.mark(at.clone().addScaledVector(normal, 0.03), normal, 5.2);
    this.embers.push({ at: new THREE.Vector3(at.x, Math.max(floor, at.y - 1), at.z), left: normal && Math.abs(normal.y) < 0.5 ? 2.5 : 7, due: 0 });
    if (this.embers.length > 10) this.embers.shift();

    const slot = this.flashes[0].age > this.flashes[1].age ? 0 : 1;
    this.flashes[slot] = { age: 0, power: 1 };
    LIGHT.cityFlash.value[slot].set(x, y + 1.2, z, 0);
  }

  private mark(at: THREE.Vector3, normal: THREE.Vector3, size: number): void {
    const s = size * (0.85 + Math.random() * 0.3);
    this.q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.random() * 6.28));
    this.mesh.setMatrixAt(this.next, new THREE.Matrix4().compose(at, this.q, new THREE.Vector3(s, s, s)));
    this.next = (this.next + 1) % MARKS;
    this.mesh.count = Math.max(this.mesh.count, this.next || MARKS);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Smoke behind a rocket. */
  trail(at: THREE.Vector3, dir: THREE.Vector3): void {
    this.bits.puff(Bit.Smoke, at.x, at.y, at.z, -dir.x * 2, 0.2 - dir.y * 2, -dir.z * 2, 0.5, 0.62, 0.62);
    if (Math.random() < 0.6) this.bits.puff(Bit.Fire, at.x, at.y, at.z, 0, 0, 0, 0.5, Math.random(), 0.16);
  }

  /** The blast out of the back of the tube. */
  backblast(at: THREE.Vector3, dir: THREE.Vector3): void {
    for (let i = 0; i < 7; i++) this.bits.puff(Bit.Smoke, at.x, at.y, at.z, -dir.x * 8, 0.4 - dir.y * 8, -dir.z * 8, 1.6, 0.6, 0.36);
    for (let i = 0; i < 3; i++) this.bits.puff(Bit.Fire, at.x, at.y, at.z, -dir.x * 11, -dir.y * 11, -dir.z * 11, 1, Math.random(), 0.09);
  }

  update(dt: number): void {
    this.flashes.forEach((f, i) => {
      f.age += dt;
      const w = f.age > 1.3 ? 0 : f.power * (800 * Math.exp(-f.age * 14) + 300 * Math.exp(-f.age * 3.2) * (0.8 + 0.2 * Math.sin(f.age * 60)));
      LIGHT.cityFlash.value[i].w = w < 1 ? 0 : w;
    });
    for (const e of this.embers) {
      e.left -= dt;
      e.due -= dt;
      if (e.due > 0) continue;
      e.due = 0.09 + Math.random() * 0.1;
      const r = () => (Math.random() - 0.5) * 1.4;
      this.bits.puff(Bit.Soot, e.at.x + r(), e.at.y + 0.4, e.at.z + r(), 0.3, 2, 0.1, 0.5, 0.07, 0.42);
    }
    while (this.embers.length && this.embers[0].left <= 0) this.embers.shift();
  }
}

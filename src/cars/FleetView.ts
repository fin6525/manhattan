import * as THREE from 'three';
import { ShadeMaps, cityLit } from '../city/atmosphere';
import { clamp, lerp, smoothstep } from '../physics/math';
import { ColliderWorld } from '../physics/colliders';
import { Bit, Bits, Skids } from './effects';
import { Fleet, Loose } from './Fleet';
import { Kind } from './kinds';
import { CarModel, carModel, wheelModel } from './model';
import { Hit, Vehicle } from './Vehicle';

/** The meshes of one loose car. Its bodywork is its own, so it can be dented. */
class Shell {
  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly glass: THREE.Mesh;
  private readonly wheels: THREE.Object3D[] = [];
  private readonly bodyStart: Float32Array;
  private readonly glassStart: Float32Array;
  dents = 0;

  constructor(readonly item: Loose, model: CarModel, wheel: THREE.BufferGeometry, paint: THREE.Material, glass: THREE.Material) {
    const { car } = item;
    const own = model.body.clone();
    const c = own.attributes.color;
    const tint = new THREE.Color(car.paint);
    for (let i = 0; i < c.count; i++) if (c.getX(i) === 1 && c.getY(i) === 1 && c.getZ(i) === 1) c.setXYZ(i, tint.r, tint.g, tint.b);
    this.body = new THREE.Mesh(own, paint);
    this.bodyStart = own.attributes.position.array.slice() as Float32Array;

    const pane = model.glass.clone();
    const n = pane.attributes.position.count;
    const rgba = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) rgba.set([0.02, 0.028, 0.036, 0.52], i * 4);
    pane.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
    this.glass = new THREE.Mesh(pane, glass);
    this.glass.renderOrder = 3;
    this.glassStart = pane.attributes.position.array.slice() as Float32Array;
    this.body.castShadow = this.body.receiveShadow = this.glass.castShadow = true;
    // Dents move the metal a little, never far enough to matter for culling.
    own.computeBoundingSphere();
    own.boundingSphere!.radius += 0.5;
    this.group.add(this.body, this.glass);
    for (const w of car.wheels) {
      const steer = new THREE.Group();
      const m = new THREE.Mesh(wheel, paint);
      m.castShadow = m.receiveShadow = true;
      steer.position.set(w.x, car.shape.tyre, w.z);
      steer.add(m);
      this.group.add(steer);
      this.wheels.push(steer);
    }
  }

  dispose(): void {
    this.body.geometry.dispose();
    this.glass.geometry.dispose();
  }

  /** `back` is how much of a physics step to take back, so motion looks smooth. */
  sync(back: number): void {
    const { car } = this.item;
    this.group.quaternion.copy(car.turn);
    this.group.position.copy(car.pos).addScaledVector(car.up, -car.centre).addScaledVector(car.vel, -back);
    car.wheels.forEach((w, i) => {
      const g = this.wheels[i];
      g.position.y = car.shape.tyre + w.drop;
      g.rotation.y = i < 2 ? car.steering : 0;
      g.children[0].rotation.x = w.roll;
    });
  }

  /** Pushes the metal in around a hit. */
  dent(hit: Hit): void {
    const reach = clamp(0.55 + hit.force * 0.05, 0.6, 1.75);
    const deep = clamp((hit.force - 1.6) * 0.027, 0.025, 0.58);
    this.dents++;
    this.press(this.body.geometry, this.bodyStart, hit, reach, deep, false);
    this.press(this.glass.geometry, this.glassStart, hit, reach * 1.15, deep * 0.6, hit.force > 5);
  }

  private press(g: THREE.BufferGeometry, start: Float32Array, hit: Hit, reach: number, deep: number, crack: boolean): void {
    const p = g.attributes.position as THREE.BufferAttribute;
    const c = g.attributes.color as THREE.BufferAttribute;
    const touched: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const d = Math.hypot(x - hit.at.x, (y - hit.at.y) * 0.8, z - hit.at.z);
      if (d > reach) continue;
      const k = 1 - d / reach;
      // Sheet metal folds unevenly. The same spot always gets the same number, so
      // panels that share an edge stay together.
      const [sx, sy, sz] = [start[i * 3], start[i * 3 + 1], start[i * 3 + 2]];
      const rough = Math.sin(sx * 23.1 + sz * 17.7) * Math.sin(sy * 29.3 + sz * 11.9);
      const push = deep * k * (0.85 + 0.36 * rough) * (k > 0.5 ? 1 : k * 2);
      const to = [x + hit.way.x * push, y + hit.way.y * push - deep * k * 0.12, z + hit.way.z * push];
      // Metal only gives so far.
      const moved = Math.hypot(to[0] - sx, to[1] - sy, to[2] - sz);
      const most = 0.66;
      const s = moved > most ? most / moved : 1;
      p.setXYZ(i, sx + (to[0] - sx) * s, sy + (to[1] - sy) * s, sz + (to[2] - sz) * s);
      touched.push(i);
      if (crack && k > 0.25) c.setXYZW(i, 0.42, 0.47, 0.5, 0.62 + 0.3 * Math.abs(rough));
      else if (!crack && c.getX(i) > 1.4 && k > 0.2 && hit.force > 3.5) c.setXYZ(i, 0.05, 0.045, 0.04);
    }
    if (!touched.length) return;
    p.needsUpdate = c.needsUpdate = true;
    // Fresh shading for the bent part only; the rest keeps its smooth curves.
    const old = (g.attributes.normal.array as Float32Array).slice();
    g.computeVertexNormals();
    const n = g.attributes.normal as THREE.BufferAttribute;
    const fresh = new Set(touched);
    for (let i = 0; i < n.count; i++) {
      const bent = fresh.has(i) ? smoothstep(Math.hypot(p.getX(i) - start[i * 3], p.getY(i) - start[i * 3 + 1], p.getZ(i) - start[i * 3 + 2]), 0.004, 0.04) : 0;
      n.setXYZ(i, lerp(old[i * 3], n.getX(i), bent), lerp(old[i * 3 + 1], n.getY(i), bent), lerp(old[i * 3 + 2], n.getZ(i), bent));
    }
    n.needsUpdate = true;
  }
}

/** Draws the loose cars, and everything that flies off them. */
export class FleetView {
  readonly group = new THREE.Group();
  private readonly shells = new Map<number, Shell>();
  private readonly models = new Map<Kind, { car: CarModel; wheel: THREE.BufferGeometry }>();
  private readonly paint: THREE.Material;
  private readonly glass: THREE.Material;
  private readonly bits = new Bits();
  private readonly skids = new Skids();
  private readonly p = new THREE.Vector3();

  constructor(private readonly fleet: Fleet, private readonly world: ColliderWorld, maps: ShadeMaps) {
    this.paint = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.25, side: THREE.DoubleSide }), maps, 'loose-car', {
      detail: 'totalEmissiveRadiance += max(vColor.rgb - 1.4, 0.0) * 0.55; if (max(vColor.r, max(vColor.g, vColor.b)) < 0.1) { roughnessFactor = 0.75; metalnessFactor = 0.0; }',
    });
    this.glass = cityLit(
      new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 0.05, metalness: 0.5, depthWrite: false, side: THREE.DoubleSide }), maps, 'loose-glass',
      { detail: 'if (vColor.a > 0.6) { roughnessFactor = 0.5; metalnessFactor = 0.0; diffuseColor.rgb *= 0.7 + 0.6 * step(0.5, fract(sin(dot(floor(cityPos * 26.0), vec3(12.9, 78.2, 37.7))) * 43758.5)); }' },
    );
    this.group.add(this.bits.mesh, this.skids.mesh);
  }

  /** Builds the car models one by one, so none has to be built mid-game. */
  prepare(kind: Kind): { car: CarModel; wheel: THREE.BufferGeometry } {
    let m = this.models.get(kind);
    if (!m) this.models.set(kind, (m = { car: carModel(kind), wheel: wheelModel(kind) }));
    return m;
  }

  hide(on: boolean): void {
    this.group.visible = !on;
  }

  update(dt: number, back: number): void {
    const { fleet, bits } = this;
    const seen = new Set<number>();
    for (const item of fleet.loose) {
      seen.add(item.id);
      let shell = this.shells.get(item.id);
      if (!shell) {
        const m = this.prepare(item.car.kind);
        shell = new Shell(item, m.car, m.wheel, this.paint, this.glass);
        this.shells.set(item.id, shell);
        this.group.add(shell.group);
      }
      for (const h of item.car.hits) if (h.force > 1.6) this.crash(shell, h);
      item.car.hits.length = 0;
      shell.sync(back);
      this.trail(item.car, item.id, dt);
    }
    for (const [id, shell] of this.shells) {
      if (seen.has(id)) continue;
      this.group.remove(shell.group);
      shell.dispose();
      this.shells.delete(id);
    }
    bits.update(dt, (x, z, y) => this.world.groundAt(x, z, y));
  }

  private crash(shell: Shell, h: Hit): void {
    const { car } = shell.item;
    if (h.what !== 'floor' || h.force > 5) shell.dent(h);
    const at = car.toWorld(h.at.x, h.at.y, h.at.z, this.p);
    const n = Math.min(26, 4 + h.force * 1.6);
    const { vel } = car;
    for (let i = 0; i < n; i++) this.bits.puff(Bit.Spark, at.x, at.y, at.z, vel.x * 0.4, 2.5, vel.z * 0.4, 3 + h.force * 0.4);
    if (h.force > 4.5) for (let i = 0; i < Math.min(24, h.force * 1.5); i++) this.bits.puff(Bit.Glass, at.x, at.y + 0.3, at.z, vel.x * 0.5, 3, vel.z * 0.5, 2.6);
    if (h.force > 3) for (let i = 0; i < 5; i++) this.bits.puff(Bit.Dust, at.x, at.y, at.z, vel.x * 0.2, 0.6, vel.z * 0.2, 1.2, 0.42);
  }

  /** Tyre marks and smoke, and steam from a wrecked engine. */
  private trail(car: Vehicle, id: number, dt: number): void {
    const s = car.shape;
    car.wheels.forEach((w, i) => {
      const sliding = !car.asleep && w.grounded && w.slip > 2.4;
      const at = car.toWorld(w.x, 0, w.z, this.p);
      const floor = w.grounded ? this.world.groundAt(at.x, at.z, at.y + 0.5, 0) : 0;
      this.skids.drag(`${id}.${i}`, sliding, at.x, floor, at.z, clamp(w.slip * 0.07, 0.15, 0.6));
      if (sliding && w.slip > 4 && Math.random() < dt * 26) this.bits.puff(Bit.Smoke, at.x, floor + 0.15, at.z, car.vel.x * 0.25, 0.4, car.vel.z * 0.25, 0.5, 0.62);
    });
    if (car.damage > 0.4 && Math.random() < dt * lerp(4, 20, car.damage)) {
      const at = car.toWorld((Math.random() - 0.5) * s.w, s.h * 0.62, s.l * 0.72, this.p);
      this.bits.puff(Bit.Smoke, at.x, at.y, at.z, car.vel.x * 0.75, 1.3, car.vel.z * 0.75, 0.35, car.damage > 0.75 ? 0.1 : 0.55);
    }
  }

  splash(at: THREE.Vector3): void {
    for (let i = 0; i < 40; i++) this.bits.puff(Bit.Dust, at.x, at.y + 0.3, at.z, 0, 5, 0, 5, 0.8);
  }
}

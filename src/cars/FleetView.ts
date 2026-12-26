import * as THREE from 'three';
import { ShadeMaps, cityLit, inTheAir } from '../city/atmosphere';
import { clamp, lerp, smoothstep } from '../physics/math';
import { LIGHT } from '../city/daylight';
import { ColliderWorld } from '../physics/colliders';
import { Bit, Bits, Skids } from './effects';
import { Copter } from './Copter';
import { Fleet, Loose } from './Fleet';
import { CREAM, TAIL_BLADE, TAIL_HUB, helicopterModel, rotorModel, tailRotorModel } from './helicopter';
import { Kind, SHAPES } from './kinds';
import { CarModel, carModel, wheelModel } from './model';
import { Hit, Vehicle } from './Vehicle';

/** The meshes of one loose car. Its bodywork is its own, so it can be dented. */
class Shell {
  readonly group = new THREE.Group();
  protected readonly body: THREE.Mesh;
  private readonly glass: THREE.Mesh;
  private readonly wheels: THREE.Object3D[] = [];
  private readonly bodyStart: Float32Array;
  private readonly glassStart: Float32Array;
  /** Which corners belong to the lamps, and how bright each is when on. */
  private readonly lamps: { i: number; r: number; g: number; b: number }[] = [];
  private lit = true;
  dents = 0;
  /** Seconds since it burnt out, or -1. */
  burning = -1;

  constructor(readonly item: Loose, model: CarModel, wheel: THREE.BufferGeometry | null, paint: THREE.Material, glass: THREE.Material) {
    const { car } = item;
    const own = model.body.clone();
    const c = own.attributes.color;
    const tint = new THREE.Color(car.paint);
    for (let i = 0; i < c.count; i++) if (c.getX(i) === 1 && c.getY(i) === 1 && c.getZ(i) === 1) c.setXYZ(i, tint.r, tint.g, tint.b);
    for (let i = 0; i < c.count; i++) if (c.getX(i) > 1.4) this.lamps.push({ i, r: c.getX(i), g: c.getY(i), b: c.getZ(i) });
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
    if (wheel) for (const w of car.wheels) {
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

  clear(glass: THREE.Material): void {
    this.glass.material = glass;
    this.glass.castShadow = false;
  }

  /** Switches the lamps that still work on or off. */
  light(on: boolean): void {
    if (on === this.lit) return;
    this.lit = on;
    const c = this.body.geometry.attributes.color as THREE.BufferAttribute;
    const was = on ? 0.3 : 1;
    const k = on ? 1 : 0.3;
    for (const l of this.lamps) if (Math.abs(c.getX(l.i) - l.r * was) < 0.01) c.setXYZ(l.i, l.r * k, l.g * k, l.b * k);
    c.needsUpdate = true;
  }

  /** After an explosion: soot, no glass, and panels bent out of shape. */
  burn(): void {
    this.burning = 0;
    this.light(false);
    this.glass.visible = false;
    const s = this.item.car.shape;
    for (const [x, z] of [[-0.6, 0.6], [0.7, 0.1], [0.1, -0.7], [-0.7, -0.3], [0.3, 0.9]]) {
      this.press(this.body.geometry, this.bodyStart, { at: new THREE.Vector3(x * s.w, s.h * 0.7, z * s.l), way: new THREE.Vector3(x * 0.4, 0.7, z * 0.3), force: 9, what: 'car' }, 1.25, 0.34, false);
    }
    const p = this.body.geometry.attributes.position as THREE.BufferAttribute;
    const c = this.body.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < c.count; i++) {
      const n = 0.5 + 0.5 * Math.sin(p.getX(i) * 9 + p.getZ(i) * 5) * Math.sin(p.getY(i) * 8 - p.getZ(i) * 7);
      // Bare, rusty metal where the paint burnt off, soot everywhere else.
      const rust = n > 0.72 ? 1 : 0;
      c.setXYZ(i, c.getX(i) * 0.05 + 0.012 + rust * 0.07, c.getY(i) * 0.05 + 0.011 + rust * 0.03, c.getZ(i) * 0.05 + 0.011 + rust * 0.015);
    }
    c.needsUpdate = true;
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

interface Rotors {
  main: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  /** What turning blades blur into. */
  blur: THREE.BufferGeometry;
  tailBlur: THREE.BufferGeometry;
}

/** A helicopter: the same dentable shell, with things that turn. */
class Bird extends Shell {
  private readonly main = new THREE.Group();
  private readonly tail = new THREE.Group();
  private readonly haze: THREE.MeshBasicMaterial;

  constructor(item: Loose, model: CarModel, rotors: Rotors, paint: THREE.Material, glass: THREE.Material) {
    super(item, model, null, paint, glass);
    const own = new THREE.Color(item.car.paint);
    if (own.r * 0.3 + own.g * 0.6 + own.b * 0.1 > 0.4) {
      const c = this.body.geometry.attributes.color;
      for (let i = 0; i < c.count; i++) if (Math.abs(c.getX(i) - CREAM[0]) < 1e-4 && Math.abs(c.getZ(i) - CREAM[2]) < 1e-4) c.setXYZ(i, 0.02, 0.06, 0.14);
    }
    const { air } = item.car.shape;
    this.haze = inTheAir(new THREE.MeshBasicMaterial({ color: 0x16181a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    this.main.position.set(0, air!.mast, 0);
    this.tail.position.set(TAIL_HUB.x, TAIL_HUB.y, TAIL_HUB.z);
    for (const [at, blades, blur] of [[this.main, rotors.main, rotors.blur], [this.tail, rotors.tail, rotors.tailBlur]] as const) {
      const solid = new THREE.Mesh(blades, paint);
      solid.castShadow = solid.receiveShadow = true;
      const soft = new THREE.Mesh(blur, this.haze);
      soft.renderOrder = 4;
      at.add(solid, soft);
      this.group.add(at);
    }
  }

  override dispose(): void {
    super.dispose();
    this.haze.dispose();
  }

  override sync(back: number): void {
    super.sync(back);
    const { revs, blades } = this.item.car as Copter;
    this.main.rotation.y = blades;
    this.tail.rotation.x = blades * 4.3;
    this.haze.opacity = 0.2 * revs * revs;
    for (const r of [this.main, this.tail]) r.children[1].visible = revs > 0.15;
  }

  override burn(): void {
    super.burn();
    this.main.visible = this.tail.visible = false;
  }
}

/** Draws the loose cars, and everything that flies off them. */
export class FleetView {
  readonly group = new THREE.Group();
  private readonly shells = new Map<number, Shell>();
  private readonly models = new Map<Kind, { car: CarModel; wheel: THREE.BufferGeometry }>();
  private readonly bird: CarModel = helicopterModel();
  private readonly rotors: Rotors;
  private readonly paint: THREE.Material;
  private readonly glass: THREE.Material;
  private readonly pane: THREE.Material;
  /** Everything small that flies about, also for the rockets. */
  readonly bits = new Bits();
  private readonly skids = new Skids();
  private readonly p = new THREE.Vector3();

  constructor(private readonly fleet: Fleet, private readonly world: ColliderWorld, maps: ShadeMaps) {
    this.paint = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.25, side: THREE.DoubleSide }), maps, 'loose-car', {
      declarations: 'uniform float cityCabin;',
      detail: 'if (cityCabin > 0.0) { if (!gl_FrontFacing && distance(cityPos, cameraPosition) < 2.6) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.077, 0.082), 0.88); roughnessFactor = 0.8; metalnessFactor = 0.0; } if (vColor.r > 1.4 && distance(cityPos, cityHead.xyz) < 1.2) discard; vec3 inward = normalize((vec4(normal, 0.0) * viewMatrix).xyz); totalEmissiveRadiance += (diffuseColor.rgb * 0.3 + 0.016) * cityCabin * smoothstep(2.4, 0.6, distance(cityPos, cameraPosition)) * (0.5 + 0.5 * dot(inward, vec3(0.2, 0.96, 0.2))); } totalEmissiveRadiance += max(vColor.rgb - 1.4, 0.0) * (vColor.b > vColor.r ? 0.12 : 0.55 + 1.5 * cityNight); if (max(vColor.r, max(vColor.g, vColor.b)) < 0.1) { roughnessFactor = 0.75; metalnessFactor = 0.0; }',
    });
    this.glass = cityLit(
      new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 0.05, metalness: 0.5, depthWrite: false, side: THREE.DoubleSide }), maps, 'loose-glass',
      { detail: 'if (vColor.a > 0.6) { roughnessFactor = 0.5; metalnessFactor = 0.0; diffuseColor.rgb *= 0.7 + 0.6 * step(0.5, fract(sin(dot(floor(cityPos * 26.0), vec3(12.9, 78.2, 37.7))) * 43758.5)); }' },
    );
    this.pane = cityLit(
      new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }), maps, 'loose-pane',
      { detail: 'if (vColor.a > 0.6) { diffuseColor.a = 0.5; roughnessFactor = 0.5; diffuseColor.rgb *= 0.7 + 0.6 * step(0.5, fract(sin(dot(floor(cityPos * 26.0), vec3(12.9, 78.2, 37.7))) * 43758.5)); }' },
    );
    this.group.add(this.bits.mesh, this.skids.mesh);
    const reach = SHAPES.heli.air!.rotor;
    this.rotors = {
      main: rotorModel(),
      tail: tailRotorModel(),
      blur: new THREE.RingGeometry(0.5, reach, 40, 1).rotateX(-Math.PI / 2).translate(0, -0.03, 0),
      tailBlur: new THREE.RingGeometry(0.1, TAIL_BLADE, 24, 1).rotateY(Math.PI / 2),
    };
  }

  private shellOf(item: Loose): Shell {
    if (item.car instanceof Copter) return new Bird(item, this.bird, this.rotors, this.paint, this.glass);
    const m = this.prepare(item.car.kind);
    return new Shell(item, m.car, m.wheel, this.paint, this.glass);
  }

  /** Builds the car models one by one, so none has to be built mid-game. */
  prepare(kind: Kind): { car: CarModel; wheel: THREE.BufferGeometry } {
    let m = this.models.get(kind);
    if (!m) this.models.set(kind, (m = { car: carModel(kind), wheel: wheelModel(kind) }));
    return m;
  }

  /** An unseen car, there only while the shaders are built, so that the first crash does not stutter. */
  warmUp(): () => void {
    const m = this.prepare('saloon');
    const item: Loose = { id: 0, car: new Vehicle('saloon', 0xffffff), spot: { x: 0, y: 0, z: 0, turn: 0, scale: 1, hue: 0 }, from: 'parked', i: 0, lit: false };
    const shells: Shell[] = [this.glass, this.pane].map((glass) => new Shell(item, m.car, m.wheel, this.paint, glass));
    shells.push(new Bird({ ...item, car: new Copter(0xffffff) }, this.bird, this.rotors, this.paint, this.glass));
    for (const s of shells) {
      s.group.visible = false;
      this.group.add(s.group);
    }
    return () => {
      for (const s of shells) {
        this.group.remove(s.group);
        s.dispose();
      }
    };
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
        shell = this.shellOf(item);
        this.shells.set(item.id, shell);
        this.group.add(shell.group);
      }
      for (const h of item.car.hits) if (h.force > 1.6) this.crash(shell, h);
      item.car.hits.length = 0;
      shell.sync(back);
      if (item.car.wrecked && shell.burning < 0) shell.burn();
      shell.light(item.lit);
      this.trail(item.car, item.id, dt);
      if (item.car instanceof Copter) this.wash(item.car, dt);
      if (shell.burning >= 0) this.flames(shell, dt);
    }
    for (const [id, shell] of this.shells) {
      if (seen.has(id)) continue;
      this.group.remove(shell.group);
      shell.dispose();
      this.shells.delete(id);
    }
    bits.update(dt, (x, z, y) => this.world.groundAt(x, z, y));

    // The headlights of the car you drive light up whatever is ahead.
    const mine = fleet.mine;
    const night = LIGHT.cityNight.value;
    const head = LIGHT.cityHead.value;
    head.w = mine?.lit ? 11 * smoothstep(night, 0.1, 0.8) : 0;
    if (mine) {
      const { car } = mine;
      const flies = car instanceof Copter;
      const at = (flies ? car.toWorld(0, 0.5, 1.5, this.p) : car.toWorld(0, car.shape.h * 0.46, car.shape.l + 0.1, this.p)).addScaledVector(car.vel, -back);
      head.set(at.x, at.y, at.z, head.w * (flies ? 2.2 : 1));
      // A helicopter's lamp points at the ground ahead, whichever way it leans.
      if (flies) LIGHT.cityHeadWay.value.copy(car.ahead).setY(0).normalize().setY(-0.75).normalize();
      else LIGHT.cityHeadWay.value.copy(car.ahead).addScaledVector(car.up, -0.055).normalize();
    }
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

  /** A burnt-out car burns for a while, then smoulders. */
  private flames(shell: Shell, dt: number): void {
    const { car } = shell.item;
    shell.burning += dt;
    const t = shell.burning;
    const s = car.shape;
    const spot = () => car.toWorld((Math.random() - 0.5) * s.w * 1.5, s.h * (0.45 + Math.random() * 0.35), (Math.random() - 0.45) * s.l * 1.5, this.p);
    const hot = 1 - smoothstep(t, 6, 15);
    if (Math.random() < dt * 34 * hot) {
      const at = spot();
      this.bits.puff(Bit.Fire, at.x, at.y, at.z, car.vel.x * 0.8, 1.2, car.vel.z * 0.8, 0.5, Math.random(), 0.4 + 0.35 * hot);
    }
    if (Math.random() < dt * (11 * hot + 3 * (1 - smoothstep(t, 25, 60)))) {
      const at = spot();
      this.bits.puff(Bit.Soot, at.x, at.y + 0.5, at.z, car.vel.x * 0.6 + 0.3, 1.8, car.vel.z * 0.6, 0.4, 0.06, 0.36 + 0.2 * hot);
    }
  }

  /** Dust and spray thrown outwards by a rotor close to the ground. */
  private wash(car: Copter, dt: number): void {
    const k = car.revs * car.revs * smoothstep(car.height, 11, 1.5);
    if (k < 0.05 || Math.random() > dt * 46 * k) return;
    const a = Math.random() * Math.PI * 2;
    const [x, z] = [Math.sin(a), Math.cos(a)];
    const out = 2.6 + Math.random() * 2.4;
    const { pos } = car;
    const low = pos.y - car.centre - car.height;
    const wet = !this.world.isLand(pos.x, pos.z);
    this.bits.puff(Bit.Dust, pos.x + x * out, low + 0.15, pos.z + z * out, x * 7 * k, 0.5, z * 7 * k, 0.8, wet ? 0.85 : 0.5, 0.5 + 0.5 * k);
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
    if (!car.wrecked && car.damage > 0.4 && Math.random() < dt * lerp(4, 20, car.damage)) {
      const at = s.air ? car.toWorld(0, 2.4, -1.6, this.p) : car.toWorld((Math.random() - 0.5) * s.w, s.h * 0.62, s.l * 0.72, this.p);
      this.bits.puff(Bit.Smoke, at.x, at.y, at.z, car.vel.x * 0.75, 1.3, car.vel.z * 0.75, 0.35, car.damage > 0.75 ? 0.1 : 0.55);
    }
  }

  /** From inside, the glass of your own car is much clearer than it looks from outside. */
  lookOut(on: boolean): void {
    LIGHT.cityCabin.value = on && this.fleet.mine ? 1 - 0.35 * LIGHT.cityNight.value : 0;
    for (const s of this.shells.values()) s.clear(on && s.item === this.fleet.mine ? this.pane : this.glass);
  }

  splash(at: THREE.Vector3): void {
    for (let i = 0; i < 40; i++) this.bits.puff(Bit.Dust, at.x, at.y + 0.3, at.z, 0, 5, 0, 5, 0.8);
  }
}

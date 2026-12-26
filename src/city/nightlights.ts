import * as THREE from 'three';
import type { Fleet } from '../cars/Fleet';
import { Copter } from '../cars/Copter';
import { SHAPES, kindOf } from '../cars/kinds';
import { LAMP_HEAD } from './atmosphere';
import { LIGHT } from './daylight';
import { padLights } from './helipads';
import { CityPlan } from './layout';
import { Traffic } from './traffic';

/** How far away the lights of traffic are drawn. */
const FAR = 460;
const MOST_CARS = 260;

const FOG_VARYING = '#define USE_FOG\n#include <fog_pars_fragment>\n';

/**
 * What bright lights do to the eye and to the road at night: a halo around every
 * street lamp and car light, and a pool of light in front of each moving car.
 */
export class NightLights {
  readonly group = new THREE.Group();
  private readonly halos: THREE.Mesh;
  private readonly spots: THREE.InstancedBufferAttribute;
  private readonly cars: { mesh: THREE.Mesh; place: THREE.InstancedBufferAttribute; way: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute };
  private readonly pools: { mesh: THREE.InstancedMesh };
  private readonly near: { i: number; d: number }[] = [];
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly plan: CityPlan, private readonly traffic: Traffic) {
    // Street lamps first, so that a lamp's number is its place in the plan; then the landing pads.
    const pads = padLights(plan);
    const lamps = plan.lamps.length + pads.length;
    const lampAt = new Float32Array(lamps * 4);
    pads.forEach((l, i) => lampAt.set(l.at, (plan.lamps.length + i) * 4));
    plan.lamps.forEach((s, i) => lampAt.set([s.x + Math.cos(s.turn) * LAMP_HEAD.out, s.y + LAMP_HEAD.up, s.z - Math.sin(s.turn) * LAMP_HEAD.out, 1.5], i * 4));
    this.spots = new THREE.InstancedBufferAttribute(lampAt, 4);
    const lampWay = new THREE.InstancedBufferAttribute(new Float32Array(lamps * 2), 2);
    const lampTint = new THREE.InstancedBufferAttribute(new Float32Array(lamps * 3).map((_, i) => [1, 0.66, 0.34][i % 3]), 3);
    pads.forEach((l, i) => lampTint.array.set(l.tint, (plan.lamps.length + i) * 3));
    this.halos = halo(this.spots, lampWay, lampTint, lamps);

    const n = MOST_CARS * 3;
    const dynamic = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
    const [place, way, tint] = [dynamic(4), dynamic(2), dynamic(3)];
    this.cars = { mesh: halo(place, way, tint, 0), place, way, tint };

    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(
      quad,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        uniforms: { ...LIGHT },
        vertexShader: /* glsl */ `
          varying vec2 vAt;
          varying vec3 vToPoint;
          void main() {
            vec4 w = instanceMatrix * vec4(position, 1.0);
            vAt = vec2(position.x * 2.0, position.z + 0.5);
            vToPoint = w.xyz - cameraPosition;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vAt;
          ${FOG_VARYING}
          void main() {
            // Two overlapping beams that widen and fade with distance.
            float t = vAt.y;
            float wide = 0.2 + 0.75 * t;
            float beams = exp(-pow((vAt.x - 0.2) / wide, 2.0) * 2.4) + exp(-pow((vAt.x + 0.2) / wide, 2.0) * 2.4);
            float along = smoothstep(0.0, 0.12, t) * pow(1.0 - t, 1.5) * smoothstep(1.0, 0.75, abs(vAt.x));
            vec3 c = vec3(1.0, 0.9, 0.72) * 0.11 * beams * along * cityNight * (1.0 - cityFog(vToPoint));
            gl_FragColor = vec4(c, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
      MOST_CARS,
    );
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    this.pools = { mesh };
    this.group.add(this.halos, this.cars.mesh, mesh);
  }

  /** A lamp goes out when its post comes down. */
  setLamp(i: number, on: boolean): void {
    this.spots.setW(i, on ? 1.5 : 0);
    this.spots.needsUpdate = true;
  }

  update(eye: THREE.Vector3, fleet: Fleet): void {
    this.group.visible = LIGHT.cityNight.value > 0.02;
    const pad = LIGHT.cityPad.value;
    pad.w = 0;
    if (!this.group.visible) return;
    let close = 400;
    for (const p of this.plan.pads) {
      const d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      if (d < close) pad.set(p.x, p.y, p.z, 1.15 * LIGHT.cityNight.value * Math.min(1, (400 - (close = d)) / 60));
    }
    const { traffic, near } = this;
    near.length = 0;
    traffic.spots.forEach((s, i) => {
      if (traffic.drive[i * 2 + 1] < 0.4) return;
      const d = Math.hypot(s.x - eye.x, eye.y, traffic.z(i) - eye.z);
      if (d < FAR) near.push({ i, d });
    });
    if (near.length > MOST_CARS) near.sort((a, b) => a.d - b.d).length = MOST_CARS;
    const { place, way, tint, mesh } = this.cars;
    const pool = this.pools.mesh.instanceMatrix.array as Float32Array;
    let n = 0;
    near.forEach(({ i }, k) => {
      const s = traffic.spots[i];
      const { l, w } = SHAPES[kindOf(s)];
      const dir = Math.cos(s.turn) > 0 ? 1 : -1;
      const z = traffic.z(i);
      for (const side of [-1, 1]) {
        place.setXYZW(n, s.x + side * w * 0.68, 0.72, z + dir * (l + 0.06), 0.62);
        way.setXY(n, 0, dir);
        tint.setXYZ(n++, 0.95, 0.88, 0.74);
      }
      place.setXYZW(n, s.x, 0.8, z - dir * (l + 0.06), 0.95);
      way.setXY(n, 0, -dir);
      tint.setXYZ(n++, 0.75, 0.05, 0.02);
      const [across, long] = [6.4, 17];
      // Scale, turn to face the way it drives, and move, written out.
      pool.set([-across * dir, 0, 0, 0, 0, 1, 0, 0, 0, 0, long * dir, 0, s.x, 0.035, z + dir * (l + long / 2 - 0.4), 1], k * 16);
    });
    // Loose cars go wherever they like, so theirs come from the real thing.
    let pools = near.length;
    for (const l of fleet.loose) {
      const { car } = l;
      if (!l.lit || n + 5 > MOST_CARS * 3) continue;
      if (car instanceof Copter) {
        // Red on the left, green on the right, a white flash at the tail and a red beacon on top.
        const t = LIGHT.cityClock.value;
        const flash = t % 1.2 < 0.09 ? 1 : 0;
        const beacon = Math.max(0, Math.sin(t * 5.2)) ** 3;
        for (const [x, y, z, size, r, g, b] of [[0.94, 1.8, -4.13, 0.34, 0.95, 0.06, 0.03], [-0.94, 1.8, -4.13, 0.34, 0.05, 0.9, 0.25], [0, 2.83, -5.68, 0.9 * flash, 0.95, 0.95, 1], [0, 2.53, -1.35, 0.95 * beacon, 0.95, 0.07, 0.03], [0, 0.6, 1.42, 0.7, 0.95, 0.9, 0.78]]) {
          const at = car.toWorld(x, y, z, this.tmp);
          place.setXYZW(n, at.x, at.y, at.z, size);
          way.setXY(n, 0, 0);
          tint.setXYZ(n++, r, g, b);
        }
        continue;
      }
      const { l: long, w, h } = car.shape;
      const flat = Math.hypot(car.ahead.x, car.ahead.z) || 1;
      for (const [x, z, size] of [[w * 0.68, long + 0.06, 0.62], [-w * 0.68, long + 0.06, 0.62], [0, -long - 0.06, 0.95]]) {
        const at = car.toWorld(x, h * 0.46, z, this.tmp);
        place.setXYZW(n, at.x, at.y, at.z, size);
        way.setXY(n, (car.ahead.x / flat) * Math.sign(z), (car.ahead.z / flat) * Math.sign(z));
        if (z > 0) tint.setXYZ(n++, 0.95, 0.88, 0.74);
        else tint.setXYZ(n++, 0.75, 0.05, 0.02);
      }
      // Your own car has a real light; the others get the same pool as the traffic.
      if (l === fleet.mine || pools >= MOST_CARS || car.up.y < 0.9 || car.pos.y > 1.2) continue;
      const [ax, az] = [car.ahead.x / flat, car.ahead.z / flat];
      const far = long + 8.1;
      pool.set([-az * 6.4, 0, ax * 6.4, 0, 0, 1, 0, 0, ax * 17, 0, az * 17, 0, car.pos.x + ax * far, 0.035, car.pos.z + az * far, 1], pools++ * 16);
    }
    (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    place.needsUpdate = way.needsUpdate = tint.needsUpdate = true;
    this.pools.mesh.count = pools;
    this.pools.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Soft discs that face the camera. `way` limits them to one side; zero means all round. */
function halo(place: THREE.InstancedBufferAttribute, way: THREE.InstancedBufferAttribute, tint: THREE.InstancedBufferAttribute, count: number): THREE.Mesh {
  const quad = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.attributes.position);
  g.setAttribute('place', place);
  g.setAttribute('way', way);
  g.setAttribute('tint', tint);
  g.instanceCount = count;
  const mesh = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...LIGHT },
      vertexShader: /* glsl */ `
        attribute vec4 place;
        attribute vec2 way;
        attribute vec3 tint;
        uniform float cityNight;
        varying vec2 vAt;
        varying vec3 vToPoint;
        varying vec3 vTint;
        void main() {
          vToPoint = place.xyz - cameraPosition;
          float d = length(vToPoint);
          float seen = dot(way, way) > 0.5 ? smoothstep(0.05, 0.75, dot(normalize(way), -vToPoint.xz / d)) : 1.0;
          vTint = tint * seen * cityNight * smoothstep(1.0, 7.0, d);
          vAt = position.xy;
          vec4 v = viewMatrix * vec4(place.xyz, 1.0);
          // Far lights stay a point of light instead of vanishing between pixels.
          float size = place.w * (seen > 0.0 ? 1.0 : 0.0);
          v.xy += position.xy * (size + (size > 0.0 ? d * 0.0032 : 0.0));
          v.xyz *= 1.0 - min(0.2, 0.9 / d);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        varying vec3 vTint;
        ${FOG_VARYING}
        void main() {
          float r = length(vAt);
          float a = pow(max(0.0, 1.0 - r), 2.6) * 0.42 + smoothstep(0.17, 0.05, r) * 0.9;
          gl_FragColor = vec4(vTint * a * (1.0 - cityFog(vToPoint)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityLit, ShadeMaps } from './atmosphere';
import { CHUNK, chunkOf } from './buildings';
import { PHONE } from '../device';
import { KINDS, kindOf, paintOf } from '../cars/kinds';
import { farCar, streetCar } from '../cars/model';
import { CityPlan, GRID, Spot, WATER_TOWER } from './layout';
import { Rng } from './rng';
import { Traffic } from './traffic';

/**
 * Small repeated things, drawn as instances: water towers, trees, cars, street
 * lamps, traffic lights and spires. Each is a few merged primitives with colours
 * stored per vertex. White parts take the instance's own colour.
 */

type Rgb = [number, number, number];

function part(g: THREE.BufferGeometry, colour: Rgb, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.rotateX(rx);
  out.rotateY(ry);
  out.rotateZ(rz);
  out.translate(x, y, z);
  const n = out.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(colour, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(c, 3));
  out.deleteAttribute('uv');
  return out;
}

/** One geometry from many, with shared corners so the GPU does less work. */
const join = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeVertices(mergeGeometries(parts)!);

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const tube = (r0: number, r1: number, h: number, sides: number) => new THREE.CylinderGeometry(r0, r1, h, sides, 1);

function waterTower(): THREE.BufferGeometry {
  const wood: Rgb = [0.4, 0.28, 0.19];
  const dark: Rgb = [0.24, 0.2, 0.17];
  const r = WATER_TOWER.half;
  const parts = [
    part(tube(r * 0.97, r, 3.8, 12), wood, 0, 5, 0),
    part(new THREE.ConeGeometry(r * 1.12, 1.6, 12), [0.32, 0.27, 0.24], 0, 7.65, 0),
    part(box(r * 2, 0.22, r * 2), dark, 0, 3, 0),
  ];
  for (const h of [3.7, 4.7, 5.7, 6.6]) parts.push(part(tube(r * 1.015, r * 1.015, 0.07, 12), dark, 0, h, 0));
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) parts.push(part(box(0.2, 3, 0.2), dark, x * 1.35, 1.5, z * 1.35));
  for (const a of [0, Math.PI / 2]) {
    parts.push(part(box(0.09, 3.9, 0.09), dark, 0, 1.5, a ? 0 : 1.35, 0, a, 0.78));
    parts.push(part(box(0.09, 3.9, 0.09), dark, a ? 1.35 : 0, 1.5, a ? 0 : -1.35, a ? 0.78 : 0, 0, a ? 0 : 0.78));
  }
  return join(parts);
}

function farWaterTower(): THREE.BufferGeometry {
  const r = WATER_TOWER.half;
  return join([
    part(new THREE.CylinderGeometry(r, r, 3.8, 7, 1, true), [0.36, 0.26, 0.18], 0, 5, 0),
    part(new THREE.ConeGeometry(r * 1.12, 1.6, 7, 1, true), [0.32, 0.27, 0.24], 0, 7.65, 0),
    part(box(r * 1.5, 3, 0.25), [0.24, 0.2, 0.17], 0, 1.6, 0),
    part(box(0.25, 3, r * 1.5), [0.24, 0.2, 0.17], 0, 1.6, 0),
  ]);
}

function spire(): THREE.BufferGeometry {
  const stone: Rgb = [0.6, 0.55, 0.47];
  const metal: Rgb = [0.55, 0.56, 0.58];
  return join([
    part(box(11, 7, 11), stone, 0, 3.5, 0),
    part(box(8, 6, 8), stone, 0, 10, 0),
    part(box(5.4, 5, 5.4), stone, 0, 15.5, 0),
    part(new THREE.CylinderGeometry(0.9, 2.9, 9, 8), metal, 0, 22.5, 0),
    part(new THREE.CylinderGeometry(0.1, 0.55, 19, 6), metal, 0, 36, 0),
    part(new THREE.IcosahedronGeometry(0.4, 0), [6, 0.6, 0.4], 0, 45.6, 0),
  ]);
}

function mast(): THREE.BufferGeometry {
  const metal: Rgb = [0.62, 0.62, 0.63];
  const parts = [part(box(6, 3.4, 6), [0.34, 0.34, 0.35], 0, 1.7, 0), part(new THREE.CylinderGeometry(0.12, 0.42, 27, 6), metal, 0, 16.9, 0)];
  for (const y of [11, 16, 21]) parts.push(part(box(2.2, 0.1, 0.1), metal, 0, y, 0), part(box(0.1, 0.1, 2.2), metal, 0, y + 0.8, 0));
  parts.push(part(new THREE.IcosahedronGeometry(0.42, 0), [6, 0.6, 0.4], 0, 30.6, 0));
  return join(parts);
}

function tree(): THREE.BufferGeometry {
  const rng = new Rng(3);
  const parts: THREE.BufferGeometry[] = [part(tube(0.11, 0.2, 3, 5), [0.3, 0.25, 0.2], 0, 1.5, 0)];
  for (const [x, y, z, r] of [[0, 4.7, 0, 2], [1.1, 4, 0.6, 1.45], [-1, 4.1, -0.7, 1.5], [0.1, 6.1, -0.2, 1.35]]) {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const p = g.attributes.position;
    // Same jitter for shared corners, so the leaf clumps stay closed.
    const seen = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
      if (!seen.has(k)) seen.set(k, rng.range(0.78, 1.18));
      const s = seen.get(k)!;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.86, p.getZ(i) * s);
    }
    const blob = part(g, [1, 1, 1], x, y, z);
    const pos = blob.attributes.position;
    const nor = blob.attributes.normal;
    const col = blob.attributes.color;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      // Round, soft shading for the whole crown; darker underneath.
      v.set(pos.getX(i), pos.getY(i) - 4, pos.getZ(i)).normalize();
      nor.setXYZ(i, v.x, v.y, v.z);
      const shade = 0.5 + 0.5 * THREE.MathUtils.clamp((pos.getY(i) - 2.6) / 3.6, 0, 1);
      col.setXYZ(i, shade, shade, shade);
    }
    parts.push(blob);
  }
  // The fourth colour channel tells the shader which parts are leaves.
  const trunk = parts[0].attributes.position.count;
  const merged = mergeGeometries(parts)!;
  const rgb = merged.attributes.color;
  const rgba = new Float32Array(rgb.count * 4);
  for (let i = 0; i < rgb.count; i++) rgba.set([rgb.getX(i), rgb.getY(i), rgb.getZ(i), i < trunk ? 0 : 1], i * 4);
  merged.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
  return mergeVertices(merged);
}

/** Breaks smooth blobs up into clumps of leaves, with gaps at the outline. */
const LEAF_NOISE = /* glsl */ `
float leafHash(vec3 p) {
  p = fract(p * 0.3183 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float leafNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(leafHash(i), leafHash(i + vec3(1, 0, 0)), f.x), mix(leafHash(i + vec3(0, 1, 0)), leafHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(leafHash(i + vec3(0, 0, 1)), leafHash(i + vec3(1, 0, 1)), f.x), mix(leafHash(i + vec3(0, 1, 1)), leafHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const LEAF_DETAIL = /* glsl */ `
if (vColor.a > 0.5) {
  float clump = leafNoise(cityPos * 2.4) * 0.4 + leafNoise(cityPos * 6.5) * 0.34 + leafNoise(cityPos * 17.0) * 0.26;
  float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
  if (clump < 0.27 + 0.3 * rim * rim) discard;
  diffuseColor.rgb *= 0.2 + 1.65 * clump;
  normal = normalize(normal + (clump - 0.5) * 0.9);
}
`;

function lamp(): THREE.BufferGeometry {
  const c: Rgb = [0.2, 0.22, 0.21];
  return join([
    part(tube(0.07, 0.13, 8.4, 6), c, 0, 4.2, 0),
    part(tube(0.2, 0.26, 0.9, 6), c, 0, 0.45, 0),
    part(box(1.3, 0.08, 0.08), c, 0.6, 8.55, 0, 0, 0, 0.22),
    part(box(1.1, 0.07, 0.07), c, 1.75, 8.78, 0),
    part(box(0.72, 0.13, 0.3), c, 2.5, 8.75, 0),
    part(box(0.5, 0.03, 0.22), [3, 2.3, 1.5], 2.5, 8.67, 0),
  ]);
}

function trafficLight(): THREE.BufferGeometry {
  const c: Rgb = [0.24, 0.26, 0.24];
  const housing: Rgb = [0.78, 0.56, 0.1];
  const parts = [part(tube(0.08, 0.12, 6, 6), c, 0, 3, 0), part(box(5.4, 0.1, 0.1), c, 2.6, 5.9, 0)];
  for (const [x, green] of [[2.6, true], [4.9, true]] as [number, boolean][]) {
    parts.push(part(box(0.36, 1.02, 0.3), housing, x, 5.35, 0));
    for (const s of [-1, 1]) {
      parts.push(part(tube(0.11, 0.11, 0.04, 8), [0.1, 0.03, 0.02], x, 5.68, s * 0.16, Math.PI / 2));
      parts.push(part(tube(0.11, 0.11, 0.04, 8), [0.1, 0.08, 0.02], x, 5.35, s * 0.16, Math.PI / 2));
      parts.push(part(tube(0.11, 0.11, 0.04, 8), green ? [0.5, 5, 2.6] : [0.02, 0.1, 0.06], x, 5.02, s * 0.16, Math.PI / 2));
    }
  }
  return join(parts);
}

/** One storey of a fire escape: landing, railings and a stair up. Faces +Z. */
function fireEscape(): THREE.BufferGeometry {
  const c: Rgb = [1, 1, 1];
  const parts = [part(box(3.5, 0.07, 1.05), c, 0, 0, 0.55)];
  const w = 1.72;
  for (const y of [0.48, 0.95]) {
    parts.push(part(box(w * 2, 0.05, 0.05), c, 0, y, 1.05));
    for (const s of [-1, 1]) parts.push(part(box(0.05, 0.05, 1), c, s * w, y, 0.55));
  }
  for (let i = 0; i <= 8; i++) parts.push(part(box(0.035, 0.95, 0.035), c, -w + (i / 8) * w * 2, 0.48, 1.05));
  // Two stringers and the treads between them.
  for (const z of [0.36, 0.8]) parts.push(part(box(0.05, 3.62, 0.09), c, 0, 1.62, z, 0, 0, -0.5));
  for (let i = 1; i < 11; i++) parts.push(part(box(0.24, 0.03, 0.42), c, -0.84 + (i / 11) * 1.72, (i / 11) * 3.2, 0.58));
  return join(parts);
}

function farFireEscape(): THREE.BufferGeometry {
  const c: Rgb = [1, 1, 1];
  return join([
    part(box(3.5, 0.1, 1.05), c, 0, 0, 0.55),
    part(box(3.5, 0.12, 0.05), c, 0, 0.92, 1.05),
    part(box(0.12, 3.62, 0.4), c, 0, 1.62, 0.58, 0, 0, -0.5),
  ]);
}

function farTree(): THREE.BufferGeometry {
  const g = part(new THREE.IcosahedronGeometry(2.2, 0), [0.74, 0.74, 0.74], 0, 4.5, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const l = Math.hypot(pos.getX(i), pos.getY(i) - 4.5, pos.getZ(i));
    g.attributes.normal.setXYZ(i, pos.getX(i) / l, (pos.getY(i) - 4.5) / l, pos.getZ(i) / l);
  }
  return g;
}

const LEAVES = [0x55652e, 0x66702f, 0x7a7a33, 0x96832f, 0xb07a2a, 0xa65f27, 0x5c6b34, 0x4d5f30];

export interface Props {
  group: THREE.Group;
  /** Skips chunks with nothing to show. */
  update(eye: THREE.Vector3): void;
  /** Shows or hides a parked car, by its number in the plan. */
  showParked(i: number, on: boolean): void;
  /** Tips a lamp post or a traffic light over, by an angle. */
  lean(kind: 'lamp' | 'signal' | 'tree', i: number, dx: number, dz: number, angle: number): void;
}

/** How far away cars are drawn in full. */
const NEAR_CAR = PHONE ? 46 : 62;
/** Most cars of one kind drawn in full at once. */
const POOL = 110;

/** Detailed props are grouped by the block pair, distant ones by the big chunks. */
const FINE = { columns: 1, rows: 2 };

/**
 * Detail is chosen per instance, in the vertex shader: outside its range an
 * instance folds up into a point. The detailed and simple versions of a thing
 * meet at the same distance, so nothing pops or doubles up.
 */
const LOD_VERTEX = /* glsl */ `
#ifdef USE_INSTANCING
  float lodDistance = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition);
  if (lodDistance < LOD_FROM || lodDistance >= LOD_TO) transformed = vec3(0.0);
#endif
`;
/** Traffic: how far each car has driven comes from traffic.ts, frame by frame. */
const DRIVE_VERTEX = /* glsl */ `
  if (axle.x > 0.0) {
    float turned = drive.x / axle.x;
    vec2 spoke = transformed.yz - axle;
    transformed.yz = axle + vec2(spoke.x * cos(turned) - spoke.y * sin(turned), spoke.x * sin(turned) + spoke.y * cos(turned));
  }
  transformed *= drive.y;
  #ifdef SHIFTED
    transformed.z += drive.x;
  #endif
`;
const DRIVE_LOD = /* glsl */ `
  #ifdef SHIFTED
    float lodDistance = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, drive.x, 1.0)).xyz, cameraPosition);
  #else
    float lodDistance = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition);
  #endif
  if (lodDistance < LOD_FROM || lodDistance >= LOD_TO) transformed = vec3(0.0);
`;
/** Only the white parts of a car are painted: lights, tyres and glass keep their own colour. */
const paintOnly = <T extends THREE.Material>(m: T): T => {
  const inner = m.onBeforeCompile;
  m.onBeforeCompile = (shader, gl) => {
    inner.call(m, shader, gl);
    shader.vertexShader = `varying float vLights;\n${shader.vertexShader}`.replace(
      '#include <color_vertex>',
      `#include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        if (abs(color.r - 1.0) + abs(color.g - 1.0) + abs(color.b - 1.0) > 0.01) vColor.xyz = color.xyz;
      #endif`,
    );
  };
  return m;
};
const LAMPLIGHT = /* glsl */ `
#ifdef IS_CAR
  float cityGlow = vLights * (0.55 + 1.5 * cityNight);
#else
  // Street lamps are the only white light among these, and are off by day.
  float cityGlow = step(1.4, min(vColor.r, vColor.g)) > 0.0 ? 0.1 + 2.6 * smoothstep(0.25, 0.75, cityNight) : 0.55 + 0.4 * cityNight;
#endif
totalEmissiveRadiance += max(vColor.rgb - 1.4, 0.0) * cityGlow;
`;
const CAR_LIGHTS = 'varying float vLights;';
/** Car windows are the only bluish black there is: make them shine. */
export const CAR_GLASS = 'if (vColor.b - vColor.r > 0.012 && vColor.b < 0.08) { roughnessFactor = 0.06; metalnessFactor = 0.55; }';

type Finish = 'matte' | 'paint' | 'leaves';

export function buildProps(plan: CityPlan, maps: ShadeMaps, traffic: Traffic): Props {
  const group = new THREE.Group();
  const finish = (kind: Finish, from: number, to: number) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'paint' ? 0.32 : 0.9, metalness: kind === 'paint' ? 0.25 : 0 });
    m.defines = { ...m.defines, LOD_FROM: from.toFixed(1), LOD_TO: to.toFixed(1) };
    if (kind === 'paint') m.defines.IS_CAR = '';
    if (kind === 'paint') return paintOnly(cityLit(m, maps, 'parked', { vertex: `vLights = 0.0;\n${LOD_VERTEX}`, declarations: CAR_LIGHTS, detail: LAMPLIGHT + CAR_GLASS }));
    return kind === 'leaves'
      ? cityLit(m, maps, 'leaves', { vertex: LOD_VERTEX, declarations: LEAF_NOISE, detail: LEAF_DETAIL })
      : cityLit(m, maps, 'prop', { vertex: LOD_VERTEX, detail: LAMPLIGHT });
  };
  const drawn: { mesh: THREE.InstancedMesh; x: number; z: number; from: number; to: number }[] = [];

  const instances = (
    spots: Spot[],
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    size: { columns: number; rows: number },
    from: number,
    to: number,
    colour: ((s: Spot) => number) | undefined,
    stretch: number,
    note?: (s: Spot, mesh: THREE.InstancedMesh, i: number) => void,
  ) => {
    const byChunk = new Map<string, Spot[]>();
    for (const s of spots) {
      const key = chunkOf(s.x, s.z, size);
      const list = byChunk.get(key);
      if (list) list.push(s);
      else byChunk.set(key, [s]);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const at = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    for (const list of byChunk.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      let x = 0;
      let z = 0;
      list.forEach((s, i) => {
        q.setFromAxisAngle(up, s.turn);
        scale.set(s.scale, s.scale * (1 + stretch * (s.hue - 0.5)), s.scale);
        mesh.setMatrixAt(i, m.compose(at.set(s.x, s.y, s.z), q, scale));
        if (colour) mesh.setColorAt(i, tint.setHex(colour(s)));
        note?.(s, mesh, i);
        x += s.x / list.length;
        z += s.z / list.length;
      });
      mesh.receiveShadow = true;
      // Only nearby, detailed props are ever inside the small shadow map.
      mesh.castShadow = from === 0;
      mesh.computeBoundingSphere();
      group.add(mesh);
      // Range is measured from the chunk's middle, so allow for its size.
      const reach = 8 + Math.sqrt(Math.max(...list.map((s) => (s.x - x) ** 2 + (s.z - z) ** 2)));
      drawn.push({ mesh, x, z, from: from - reach, to: to + reach });
    }
  };

  /** Draws `spots` in full up to `range` metres away, then as `simple` up to `farRange`. */
  const place = (
    spots: Spot[],
    geometry: THREE.BufferGeometry,
    kind: Finish,
    range: number,
    opts: { colour?: (s: Spot) => number; stretch?: number; simple?: THREE.BufferGeometry; farRange?: number; drawn?: (s: Spot, mesh: THREE.InstancedMesh, i: number) => void } = {},
  ) => {
    const { colour, stretch = 0, simple, farRange = 0 } = opts;
    // On a phone nobody can see the full version from as far away.
    if (PHONE && range < 500) range *= 0.7;
    instances(spots, geometry, finish(kind, 0, range), range > 500 ? CHUNK : FINE, 0, range, colour, stretch, opts.drawn);
    if (simple) instances(spots, simple, finish(kind === 'leaves' ? 'matte' : kind, range, farRange), CHUNK, range, farRange, colour, stretch, opts.drawn);
  };

  const always = 9999;
  place(plan.waterTowers, waterTower(), 'matte', 220, { simple: farWaterTower(), farRange: always });
  place(plan.masts.filter((s) => s.hue > 0.5), spire(), 'matte', always);
  place(plan.masts.filter((s) => s.hue <= 0.5), mast(), 'matte', always);
  place(plan.trees, tree(), 'leaves', 190, { colour: (s) => LEAVES[Math.floor(s.hue * LEAVES.length)], stretch: 0.4, simple: farTree(), farRange: 1400 });
  const posts = { lamp: new Map<Spot, [THREE.InstancedMesh, number]>(), signal: new Map<Spot, [THREE.InstancedMesh, number]>() };
  place(plan.lamps, lamp(), 'matte', 300, { drawn: (s, mesh, i) => posts.lamp.set(s, [mesh, i]) });
  place(plan.signals, trafficLight(), 'matte', 300, { drawn: (s, mesh, i) => posts.signal.set(s, [mesh, i]) });
  place(plan.escapes, fireEscape(), 'matte', 95, {
    colour: (s) => (s.hue < 0.6 ? 0x23252a : s.hue < 0.85 ? 0x2c3a36 : 0x4a2f28),
    simple: farFireEscape(),
    farRange: 620,
  });
  // Distant parked cars are fixed instances; only vans stand out from the rest there.
  const parked: [THREE.InstancedMesh, number][] = [];
  const spotOf = new Map(plan.cars.map((s, i) => [s, i]));
  const hidden = new Uint8Array(plan.cars.length);
  for (const van of [false, true]) {
    instances(
      plan.cars.filter((s) => (kindOf(s) === 'van') === van), farCar(van ? 'van' : 'saloon'), finish('paint', NEAR_CAR, 1000), CHUNK, NEAR_CAR, 1000, paintOf, 0,
      (s, mesh, i) => (parked[spotOf.get(s)!] = [mesh, i]),
    );
  }

  // Moving cars far away: one strip per avenue, shifted by the vertex shader.
  const strips: { mesh: THREE.InstancedMesh; x: number; reach: number; cars: number[]; drive: THREE.InstancedBufferAttribute }[] = [];
  const driving = <T extends THREE.Material>(m: T): T => {
    const inner = m.onBeforeCompile;
    m.onBeforeCompile = (shader, gl) => {
      inner.call(m, shader, gl);
      shader.vertexShader = `attribute vec2 drive;\nattribute vec2 axle;\n${shader.vertexShader}`;
    };
    return m;
  };
  const shadow = driving(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const shadowInner = shadow.onBeforeCompile;
  shadow.onBeforeCompile = (shader, gl) => {
    shadowInner.call(shadow, shader, gl);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${DRIVE_VERTEX}`);
  };
  shadow.customProgramCacheKey = () => 'city-traffic-shadow';
  const paintFor = (from: number, to: number) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 });
    m.defines = { ...m.defines, LOD_FROM: from.toFixed(1), LOD_TO: to.toFixed(1), IS_CAR: '', ...(from > 0 ? { SHIFTED: '' } : {}) };
    return driving(paintOnly(cityLit(m, maps, 'traffic', { vertex: `vLights = drive.x == 0.0 ? 0.0 : 1.0;\n${DRIVE_VERTEX + DRIVE_LOD}`, declarations: CAR_LIGHTS, detail: LAMPLIGHT + CAR_GLASS })));
  };
  const nearPaint = paintFor(0, NEAR_CAR);
  const farPaint = paintFor(NEAR_CAR, 1000);
  const byStrip = new Map<string, number[]>();
  traffic.spots.forEach((s, i) => {
    const avenue = Math.round(s.x / GRID.pitchX);
    const key = `${kindOf(s) === 'van' ? 'van' : 'saloon'} ${avenue}`;
    const list = byStrip.get(key);
    if (list) list.push(i);
    else byStrip.set(key, [i]);
  });
  const farModels = { van: farCar('van'), saloon: farCar('saloon') };
  for (const [key, list] of byStrip) {
    const [kind, avenue] = key.split(' ') as ['van' | 'saloon', string];
    const model = farModels[kind];
    const g = new THREE.BufferGeometry();
    g.setIndex(model.index);
    for (const [name, a] of Object.entries(model.attributes)) g.setAttribute(name, a);
    const drive = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('drive', drive);
    const mesh = new THREE.InstancedMesh(g, farPaint, list.length);
    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    list.forEach((i, k) => {
      const s = traffic.spots[i];
      mesh.setMatrixAt(k, m.makeRotationY(s.turn).setPosition(s.x, s.y, s.z));
      mesh.setColorAt(k, tint.setHex(paintOf(s)));
    });
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    strips.push({ mesh, x: Number(avenue) * GRID.pitchX, reach: 1000, cars: list, drive });
  }

  // Cars close by, moving or parked, share one pool for each kind, filled anew every frame.
  const pools = new Map(
    KINDS.map((kind) => {
      const g = streetCar(kind);
      const drive = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 2), 2).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('drive', drive);
      const mesh = new THREE.InstancedMesh(g, nearPaint, POOL);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.customDepthMaterial = shadow;
      group.add(mesh);
      return [kind, { mesh, drive }] as const;
    }),
  );
  const near = NEAR_CAR + 3;
  const at = new THREE.Matrix4();
  const tint = new THREE.Color();
  const pool = (s: Spot, z: number, moved: number, size: number) => {
    const { mesh, drive } = pools.get(kindOf(s))!;
    const k = mesh.count;
    if (k >= POOL) return;
    mesh.setMatrixAt(k, at.makeRotationY(s.turn).setPosition(s.x, s.y, z));
    mesh.setColorAt(k, tint.setHex(paintOf(s)));
    // The shift is already in the matrix; the shader still turns the wheels by it.
    drive.setXY(k, moved, size);
    mesh.count++;
  };
  const fillPools = (eye: THREE.Vector3) => {
    for (const p of pools.values()) p.mesh.count = 0;
    if (eye.y < near) {
      const flat = near * near - eye.y * eye.y;
      traffic.spots.forEach((s, i) => {
        const dx = s.x - eye.x;
        if (dx > near || dx < -near || traffic.drive[i * 2 + 1] === 0) return;
        const z = traffic.z(i);
        if (dx * dx + (z - eye.z) ** 2 < flat) pool(s, z, traffic.drive[i * 2], traffic.drive[i * 2 + 1]);
      });
      plan.cars.forEach((s, i) => {
        const dx = s.x - eye.x;
        if (dx > near || dx < -near || hidden[i]) return;
        if (dx * dx + (s.z - eye.z) ** 2 < flat) pool(s, s.z, 0, 1);
      });
    }
    for (const { mesh, drive } of pools.values()) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = drive.needsUpdate = mesh.visible;
    }
  };

  return {
    group,
    update(eye) {
      fillPools(eye);
      for (const s of strips) {
        s.mesh.visible = Math.hypot(s.x - eye.x, eye.y) < s.reach;
        if (!s.mesh.visible) continue;
        s.cars.forEach((i, k) => s.drive.setXY(k, traffic.drive[i * 2], traffic.drive[i * 2 + 1]));
        s.drive.needsUpdate = true;
      }
      for (const d of drawn) {
        const flat = Math.hypot(d.x - eye.x, d.z - eye.z);
        // Height counts too: from a rooftop, the street below may be "far".
        d.mesh.visible = Math.hypot(flat, eye.y) > d.from && flat < d.to;
      }
    },
    lean(kind, i, dx, dz, angle) {
      if (kind === 'tree') return;
      const s = (kind === 'lamp' ? plan.lamps : plan.signals)[i];
      const [mesh, k] = posts[kind].get(s)!;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dz, 0, -dx), angle).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.turn));
      mesh.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(s.scale, s.scale, s.scale)));
      mesh.instanceMatrix.needsUpdate = true;
    },
    showParked(i, on) {
      const s = plan.cars[i];
      const m = new THREE.Matrix4();
      if (on) m.makeRotationY(s.turn).setPosition(s.x, s.y, s.z);
      else m.makeScale(0, 0, 0).setPosition(s.x, -50, s.z);
      hidden[i] = on ? 0 : 1;
      const [mesh, k] = parked[i];
      mesh.setMatrixAt(k, m);
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

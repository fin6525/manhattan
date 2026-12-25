import * as THREE from 'three';
import { HOME_GLSL, SHADE_GLSL, SKY_GLSL, ShadeMaps, cityLit, shadeUniforms } from './atmosphere';
import { LIGHT, START_SUN } from './daylight';
import { DOORWAY, DOOR_HEIGHT, FURNITURE, HOME, LAMPS, TERRACE, WINDOWS } from './home';
import { furnish, plant } from './furniture';
import { Kit, Rgb, rod, slab, turned } from './kit';

/**
 * Turns the room in home.ts into meshes. Its light is worked out once, at load:
 * every corner of every surface looks out in many directions and adds up what it
 * sees of the windows, the sunny floor and the lamps. Only the sunbeams
 * themselves are done live, so that the player's shadow falls through them.
 */
export class Apartment {
  readonly group = new THREE.Group();
  private readonly indoors: THREE.Mesh;
  private readonly leaves: THREE.Group[] = [];
  private open = 0;

  constructor(maps: ShadeMaps) {
    const kit = furnish();
    const g = kit.build();
    g.translate(0, HOME.floor, HOME.z1);
    for (const [name, a] of Object.entries(bake(g, kit.panels))) g.setAttribute(name, a);
    this.indoors = new THREE.Mesh(g, roomMaterial(maps));
    this.indoors.castShadow = this.indoors.receiveShadow = true;
    this.group.add(this.indoors, this.windowsAndDoors(maps), terrace(maps));
  }

  private windowsAndDoors(maps: ShadeMaps): THREE.Group {
    const group = new THREE.Group();
    group.position.set(0, HOME.floor, HOME.z1);
    const glass = glassMaterial();
    const pane = (w: number, h: number, x: number, y: number, z: number, to: THREE.Object3D) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glass);
      m.position.set(x, y, z);
      m.renderOrder = 6;
      to.add(m);
    };
    for (const o of WINDOWS) {
      const foot = o === DOORWAY ? DOOR_HEIGHT : o.y0;
      pane(o.x1 - o.x0, o.y1 - foot, (o.x0 + o.x1) / 2, (foot + o.y1) / 2, 0.16, group);
    }
    // Two steel and glass door leaves that swing out onto the terrace.
    const steel = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }), maps, 'home');
    const w = (DOORWAY.x1 - DOORWAY.x0) / 2 - 0.065;
    const h = DOOR_HEIGHT - 0.02;
    for (const s of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(s * (w + 0.005), 0.01, 0.2);
      const k = new Kit();
      const c: Rgb = [0.035, 0.036, 0.04];
      const mid = (-s * w) / 2;
      for (const x of [-w / 2 + 0.03, w / 2 - 0.03]) k.box(0.06, h, 0.045, 'metal', c, mid + x, h / 2, 0);
      for (const y of [0.05, h - 0.03]) k.box(w, y < 1 ? 0.1 : 0.06, 0.045, 'metal', c, mid, y, 0);
      for (const y of [0.72, 1.4, 2.08]) k.box(w, 0.026, 0.035, 'metal', c, mid, y, 0, 0.5, 0);
      k.box(0.026, h, 0.035, 'metal', c, mid, h / 2, 0, 0.5, 0);
      for (const z of [-0.05, 0.05]) k.add(rod(0.011, 0.34, 8), 'metal', [0.6, 0.42, 0.18], -s * (w - 0.03), 1.06, z);
      const leaf = new THREE.Mesh(k.build(), steel);
      leaf.castShadow = leaf.receiveShadow = true;
      hinge.add(leaf);
      pane(w - 0.1, h - 0.14, mid, h / 2 + 0.02, 0, hinge);
      group.add(hinge);
      this.leaves.push(hinge);
    }
    return group;
  }

  /** `eye` is the camera, `me` the player. */
  update(dt: number, eye: THREE.Vector3, me: THREE.Vector3): void {
    const far = Math.hypot(eye.x, eye.z - HOME.front, eye.y - HOME.floor);
    // It can only be seen through its windows, or from inside.
    this.group.visible = eye.z > HOME.z0 - 1 && far < 900;
    if (!this.group.visible) return;
    const near = Math.abs(me.x) < 2.6 && Math.abs(me.z - HOME.front) < 3.4 && Math.abs(me.y - HOME.floor - 1) < 2.5;
    this.open += ((near ? 1 : 0) - this.open) * (1 - Math.exp(-(near ? 7 : 2.4) * dt));
    this.leaves[0].rotation.y = -this.open * 1.72;
    this.leaves[1].rotation.y = this.open * 1.72;
  }
}

// ---------------------------------------------------------------------------
// The bake
// ---------------------------------------------------------------------------

/** What blocks light: like the furniture's solid boxes, but open underneath where the real thing is. */
function blockers(): Float64Array {
  const low = new Map<number, number>([[4, 0.4], [5, 0.12], [7, 0.7], [8, 0.4], [10, 0.5], [11, 0.33], [12, 0.16], [17, 0.62], [18, 0.62], [19, 0.62], [21, 0.68]]);
  const boxes: number[][] = FURNITURE.map(([x0, x1, d0, d1, top], i) => [x0, low.get(i) ?? 0, d0, x1, top, d1]);
  boxes.push(
    // Sofa back and arms, armchair back, wall shelves, the oven hood, duct and beams.
    [7.5, 0, 2.3, 7.72, 0.88, 4.7], [6.7, 0, 2.3, 7.7, 0.63, 2.5], [6.7, 0, 4.5, 7.7, 0.63, 4.7], [-6.8, 0.3, 1.0, -6.1, 1.0, 1.2],
    [3.2, 1.7, 10.4, 5.2, 1.74, 10.7], [3.2, 2.1, 10.4, 5.2, 2.14, 10.7], [6.15, 1.74, 10.3, 6.8, 1.84, 10.7],
    [-7.8, 3.35, 8.8, 7.8, 3.68, 9.1], [-6.12, 3.76, 0, -5.88, 4.06, 10.7], [-2.12, 3.76, 0, -1.88, 4.06, 10.7], [1.88, 3.76, 0, 2.12, 4.06, 10.7], [5.88, 3.76, 0, 6.12, 4.06, 10.7],
    [-0.35, 2.3, 10.48, 1.35, 2.34, 10.7],
  );
  const out = new Float64Array(boxes.length * 6);
  boxes.forEach(([x0, y0, d0, x1, y1, d1], i) => out.set([x0, HOME.floor + y0, HOME.z1 - d1, x1, HOME.floor + y1, HOME.z1 - d0], i * 6));
  return out;
}

/** Share of the sun that comes through the glass to a point, by the same sum as the shader. */
function sunAt(x: number, y: number, z: number): number {
  const s = (HOME.z1 + 0.16 - z) / START_SUN.z;
  const qx = x + START_SUN.x * s;
  const qy = y + START_SUN.y * s - HOME.floor;
  for (const o of WINDOWS) if (qx > o.x0 && qx < o.x1 && qy > o.y0 && qy < o.y1) return 0.85;
  return 0;
}

/** Directions tried from each spot: many on the walls and floor, where flaws would show, fewer on small things. */
const SAMPLES = { panel: 72, thing: 30 };

/**
 * The light on every corner, in three parts that the shader weighs by the hour:
 * from the lamps, from the sky outside, and bounced off the patch of sun.
 */
function bake(g: THREE.BufferGeometry, panels: readonly (readonly [number, number])[]): Record<'baked' | 'skylit' | 'sunlit', THREE.BufferAttribute> {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const out = new Float32Array(p.count * 3);
  const sky = new Float32Array(p.count * 3);
  const sun = new Float32Array(p.count * 3);
  const boxes = blockers();
  const count = boxes.length / 6;

  /** Distance to the nearest blocker, up to `far`. A box around the start is ignored. */
  const cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number): number => {
    let best = far;
    const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
    for (let b = 0, i = 0; b < count; b++, i += 6) {
      const ax = (boxes[i] - x) * ix;
      const bx = (boxes[i + 3] - x) * ix;
      let near = ax < bx ? ax : bx;
      let end = ax < bx ? bx : ax;
      const ay = (boxes[i + 1] - y) * iy;
      const by = (boxes[i + 4] - y) * iy;
      near = Math.max(near, ay < by ? ay : by);
      end = Math.min(end, ay < by ? by : ay);
      if (near > end) continue;
      const az = (boxes[i + 2] - z) * iz;
      const bz = (boxes[i + 5] - z) * iz;
      near = Math.max(near, az < bz ? az : bz);
      end = Math.min(end, az < bz ? bz : az);
      if (near <= end && near > 0 && near < best) best = near;
    }
    return best;
  };

  // Evenly spread directions, bunched towards the normal, so each counts the same.
  const spread = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const u = (i + 0.5) / n;
      const a = i * 2.399963;
      const r = Math.sqrt(u);
      return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)];
    });
  const [many, few] = [spread(SAMPLES.panel), spread(SAMPLES.thing)];
  const flat = new Uint8Array(p.count);
  for (const [from, to] of panels) flat.fill(1, from, to);
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const seen = new Map<string, number>();
  const E = 1e-6;

  for (let i = 0; i < p.count; i++) {
    nn.fromBufferAttribute(n, i);
    const x = Math.min(HOME.x1 - 0.04, Math.max(HOME.x0 + 0.04, p.getX(i) + nn.x * 0.035));
    const y = Math.min(HOME.ceiling - 0.04, Math.max(HOME.floor + 0.02, p.getY(i) + nn.y * 0.035));
    const z = Math.max(HOME.z0 + 0.04, p.getZ(i) + nn.z * 0.035);
    // Neighbouring corners of small things share one answer.
    const c = flat[i] ? 25 : 11;
    const key = `${flat[i]},${Math.round(x * c)},${Math.round(y * c)},${Math.round(z * c)},${Math.round(nn.x * 2)},${Math.round(nn.y * 2)},${Math.round(nn.z * 2)}`;
    const dirs = flat[i] ? many : few;
    const same = seen.get(key);
    if (same !== undefined) {
      for (const a of [out, sky, sun]) a.copyWithin(i * 3, same * 3, same * 3 + 3);
      continue;
    }
    seen.set(key, i);
    let [red, green, blue] = [0, 0, 0];
    let [skyR, skyG, skyB] = [0, 0, 0];
    let [sunR, sunG, sunB] = [0, 0, 0];
    t.set(Math.abs(nn.y) > 0.9 ? 1 : 0, Math.abs(nn.y) > 0.9 ? 0 : 1, 0).cross(nn).normalize();
    b.crossVectors(nn, t);
    for (const [u, v, w] of dirs) {
      const dx = t.x * u + b.x * v + nn.x * w || E;
      const dy = t.y * u + b.y * v + nn.y * w || E;
      const dz = t.z * u + b.z * v + nn.z * w || E;
      const tx = ((dx > 0 ? HOME.x1 : HOME.x0) - x) / dx;
      const ty = ((dy > 0 ? HOME.ceiling : HOME.floor) - y) / dy;
      const tz = ((dz > 0 ? HOME.z1 : HOME.z0) - z) / dz;
      const wall = Math.max(0, Math.min(tx, ty, tz));
      const hit = cast(x, y, z, dx, dy, dz, wall);
      const [hx, hy, hz] = [x + dx * hit, y + dy * hit, z + dz * hit];
      if (hit === wall && wall === tz && dz > 0 && WINDOWS.some((o) => hx > o.x0 && hx < o.x1 && hy - HOME.floor > o.y0 && hy - HOME.floor < o.y1)) {
        // Evening sky above the skyline, warm stone and haze below it.
        const up = Math.max(0, dy);
        const west = Math.max(0, -dx) ** 2;
        skyR += dy > -0.03 ? 0.62 + 0.7 * west - 0.2 * up : 0.34;
        skyG += dy > -0.03 ? 0.64 + 0.25 * west - 0.06 * up : 0.29;
        skyB += dy > -0.03 ? 0.76 - 0.1 * west + 0.1 * up : 0.27;
        continue;
      }
      // Light that bounces off whatever is there: brightest where the sun lies.
      const sunny = sunAt(hx - dx * 0.02, hy - dy * 0.02, hz - dz * 0.02) > 0 && cast(hx - dx * 0.02, hy - dy * 0.02, hz - dz * 0.02, START_SUN.x, START_SUN.y, START_SUN.z, 30) >= 30 ? 1 : 0;
      const low = hy < HOME.floor + 0.05 ? 1 : 0;
      const lamp = 0.055 + 0.035 * (1 - Math.min(1, Math.abs(hy - HOME.floor - 1.6) / 3));
      red += lamp * 1.25;
      green += lamp * 0.95;
      blue += lamp * 0.68;
      sunR += sunny * (low ? 0.36 : 0.62);
      sunG += sunny * (low ? 0.17 : 0.4);
      sunB += sunny * (low ? 0.07 : 0.22);
    }
    const k = Math.PI / dirs.length;
    [red, green, blue] = [red * k, green * k, blue * k];
    sky.set([skyR * k, skyG * k, skyB * k], i * 3);
    sun.set([sunR * k, sunG * k, sunB * k], i * 3);
    for (const l of LAMPS) {
      const [lx, ly, lz] = [l.x - x, HOME.floor + l.y - y, HOME.z1 - l.d - z];
      const d2 = lx * lx + ly * ly + lz * lz;
      const d = Math.sqrt(d2);
      const facing = (lx * nn.x + ly * nn.y + lz * nn.z) / d;
      if (facing <= 0) continue;
      if (cast(x, y, z, lx / d || E, ly / d || E, lz / d || E, Math.max(0.01, d - 0.24)) < d - 0.24) continue;
      const e = facing / (d2 + 0.05);
      red += l.colour[0] * e;
      green += l.colour[1] * e;
      blue += l.colour[2] * e;
    }
    out.set([red, green, blue], i * 3);
  }
  return { baked: new THREE.BufferAttribute(out, 3), skylit: new THREE.BufferAttribute(sky, 3), sunlit: new THREE.BufferAttribute(sun, 3) };
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

const PATTERNS = /* glsl */ `
float grainHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float grainNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(grainHash(i), grainHash(i + vec2(1, 0)), f.x), mix(grainHash(i + vec2(0, 1)), grainHash(i + vec2(1, 1)), f.x), f.y);
}
// Pattern strength fades before its lines get finer than a pixel.
float fine(vec2 uv) { return 1.0 - smoothstep(0.3, 1.0, max(fwidth(uv.x), fwidth(uv.y))); }

float wood(vec2 uv) {
  float wave = grainNoise(uv * vec2(1.3, 9.0)) * 2.2 + grainNoise(uv * vec2(4.0, 30.0)) * 0.5;
  float rings = 0.5 + 0.5 * sin((uv.y * 34.0 + wave * 3.4));
  float pores = grainNoise(uv * vec2(14.0, 420.0));
  return 0.80 + 0.26 * mix(0.5, rings, fine(uv * 11.0)) + 0.16 * (pores - 0.5) * fine(uv * vec2(14.0, 420.0));
}
/** x: lit face or joint, y: a random number for the brick. */
vec2 bond(vec2 uv, vec2 size, float joint, float offset) {
  vec2 c = uv / size;
  c.x += offset * mod(floor(c.y), 2.0);
  vec2 f = fract(c) * size;
  vec2 e = min(f, size - f);
  float w = max(joint, 0.6 * max(fwidth(uv.x), fwidth(uv.y)));
  return vec2(smoothstep(joint * 0.5, joint * 0.5 + w, min(e.x, e.y)), grainHash(floor(c) + 3.1));
}
/** Made-up abstract prints: a sun, hills, bars and arcs, from one number. */
vec3 print(vec2 uv, float seed) {
  float a = fract(seed * 7.31), b = fract(seed * 13.7), c = fract(seed * 23.9);
  vec3 p0 = mix(vec3(0.80, 0.72, 0.58), vec3(0.70, 0.76, 0.76), a);
  vec3 p1 = mix(vec3(0.70, 0.22, 0.10), vec3(0.08, 0.24, 0.32), step(0.5, b));
  vec3 p2 = mix(vec3(0.82, 0.52, 0.14), vec3(0.16, 0.34, 0.26), step(0.5, c));
  vec3 col = p0;
  float r = distance(uv * vec2(0.8, 1.0), vec2(0.25 + 0.35 * b, 0.62 + 0.12 * c));
  col = mix(col, p2, step(r, 0.17 + 0.07 * a));
  float hill = 0.34 + 0.10 * sin(uv.x * (3.0 + 5.0 * a) + b * 6.0);
  col = mix(col, p1, step(uv.y, hill));
  col = mix(col, p1 * 0.45, step(uv.y, hill - 0.13 - 0.06 * sin(uv.x * 7.0 + c * 6.0)));
  if (c > 0.55) col = mix(col, p1 * 0.6, step(fract(uv.x * 7.0), 0.42) * step(uv.y, 0.35 + 0.4 * grainHash(vec2(floor(uv.x * 7.0), seed))));
  return col * (0.94 + 0.12 * grainNoise(uv * 90.0));
}
`;

function roomMaterial(maps: ShadeMaps): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shadeUniforms(maps));
    shader.vertexShader = `attribute vec2 look;\nattribute vec3 baked;\nattribute vec3 skylit;\nattribute vec3 sunlit;\nuniform vec3 cityAir;\nuniform vec3 cityBeam;\nuniform float cityNight;\nvarying vec2 vLook;\nvarying vec3 vBaked;\nvarying vec2 vAt;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvLook = look; vAt = uv;\nvBaked = baked * (1.0 - 0.25 * cityNight) + skylit * cityAir + sunlit * cityBeam;',
    );
    const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= homeBeam;',
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${SHADE_GLSL}\n${HOME_GLSL}\n${PATTERNS}\nvarying vec2 vLook;\nvarying vec3 vBaked;\nvarying vec2 vAt;`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec3 cityPos = cameraPosition + vToPoint;
        vec3 at = cityPos - vec3(0.0, HOME_FLOOR, HOME_Z1);
        int stuff = int(vLook.x + 0.5);
        float rough = vLook.y;
        float bumpy = 0.0;
        float gleam = 0.0;
        vec3 glow = vec3(0.0);
        if (stuff == 1) {
          diffuseColor.rgb *= wood(vAt);
        } else if (stuff == 2) {
          vec2 w = vAt * 420.0;
          float weave = 0.5 + 0.5 * sin(w.x) * sin(w.y);
          float slub = grainNoise(vAt * vec2(60.0, 11.0)) * 0.5 + grainNoise(vAt * vec2(9.0, 70.0)) * 0.5;
          diffuseColor.rgb *= 0.86 + 0.24 * slub + 0.16 * (weave - 0.5) * fine(w * 0.35);
        } else if (stuff == 3) {
          vec2 q = vec2(at.z, at.y);
          vec2 k = bond(q, vec2(0.225, 0.075), 0.009, 0.5);
          float dirt = grainNoise(q * 1.7) * 0.5 + grainNoise(q * 23.0) * 0.5;
          vec3 brick = diffuseColor.rgb * (0.55 + 0.85 * k.y) * mix(vec3(1.0), vec3(0.86, 0.95, 1.05), fract(k.y * 7.0));
          // Old paint still clings to some of it.
          brick = mix(brick, vec3(0.66, 0.60, 0.54), 0.75 * smoothstep(0.60, 0.74, grainNoise(q * vec2(0.55, 0.8) + 4.0) * 0.7 + 0.3 * dirt));
          diffuseColor.rgb = mix(vec3(0.46, 0.42, 0.37), brick, k.x) * (0.74 + 0.5 * dirt);
          bumpy = k.x;
        } else if (stuff == 4) {
          // Boards run towards the windows, each with its own grain and shade.
          float row = floor(at.x / 0.148);
          vec2 q = vec2(at.z + grainHash(vec2(row, 5.0)) * 2.3, at.x);
          float plank = floor(q.x / 2.1);
          float own = grainHash(vec2(row, plank));
          vec2 f = vec2(fract(q.x / 2.1) * 2.1, fract(at.x / 0.148) * 0.148);
          float px = 0.7 * max(fwidth(at.x), fwidth(at.z));
          float gap = smoothstep(0.0009, 0.0024 + px, min(f.y, 0.148 - f.y)) * smoothstep(0.0009, 0.0024 + px, min(f.x, 2.1 - f.x));
          diffuseColor.rgb *= wood(q + own * 17.0) * (0.74 + 0.5 * own) * mix(0.45, 1.0, gap);
          float worn = grainNoise(at.xz * 1.6) * 0.6 + grainNoise(at.xz * 9.0) * 0.4;
          rough = mix(0.24, 0.46, worn) + 0.1 * (1.0 - gap);
          gleam = 1.0;
        } else if (stuff == 5) {
          vec2 q = abs(vNormal.x) >= 0.0 ? vec2(at.x + at.z, at.y - 0.93) : at.xy;
          vec2 k = bond(q, vec2(0.15, 0.075), 0.004, 0.5);
          diffuseColor.rgb = mix(vec3(0.42, 0.41, 0.38), diffuseColor.rgb * (0.9 + 0.16 * k.y), k.x);
          rough = mix(0.8, 0.13, k.x);
          bumpy = k.x * 0.4;
          gleam = 0.8 * k.x;
        } else if (stuff == 6) {
          float vein = abs(grainNoise(at.xz * 3.1 + grainNoise(at.xz * 7.0) * 1.3) - 0.5);
          diffuseColor.rgb *= 0.78 + 0.26 * smoothstep(0.0, 0.09, vein) + 0.08 * grainNoise(at.xz * 60.0);
          gleam = 0.8;
        } else if (stuff == 7) {
          glow = diffuseColor.rgb;
          diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.7));
        } else if (stuff == 8) {
          // Woven rugs: a border, and rows of diamonds.
          vec2 q = at.xz;
          vec2 d = abs(fract(q * vec2(1.6, 1.6)) - 0.5);
          float diamond = abs(d.x + d.y - 0.42);
          float line = smoothstep(0.02, 0.05, diamond);
          float stripe = step(0.86, fract(q.y * 1.6 + 0.5 * step(0.5, fract(q.x * 0.8))));
          vec3 pale = mix(diffuseColor.rgb, vec3(0.70, 0.62, 0.50), 0.72);
          diffuseColor.rgb = mix(pale, diffuseColor.rgb, line * (1.0 - 0.55 * stripe));
          diffuseColor.rgb *= 0.78 + 0.4 * grainNoise(q * vec2(190.0, 60.0)) * mix(0.7, 1.0, fine(q * 60.0));
        } else if (stuff == 9) {
          diffuseColor.rgb *= 0.94 + 0.1 * grainNoise(vAt * vec2(6.0, 260.0));
          gleam = 0.9;
        } else if (stuff == 10) {
          float rib = smoothstep(0.0, 0.012, abs(vAt.x));
          diffuseColor.rgb *= 0.85 + 0.3 * grainNoise(at.xz * 40.0) + 0.15 * rib;
        } else if (stuff == 11) {
          float seed = vColor.r;
          vec2 q = vAt;
          if (vColor.g > 1.0) {
            // The computer: a dark window with coloured lines of code.
            q = vec2(fract((at.x + 0.2075) / 0.715), clamp((at.y - 0.9125) / 0.415, 0.0, 1.0));
            vec2 c = vec2(q.x * 64.0, q.y * 22.0);
            float len = 6.0 + 34.0 * grainHash(vec2(floor(c.y), 2.0));
            float ind = 3.0 + 4.0 * floor(4.0 * grainHash(vec2(floor(c.y), 9.0)));
            float word = step(0.24, grainHash(vec2(floor(c.x * 0.5), floor(c.y))));
            float ink = step(ind, c.x) * step(c.x, ind + len) * word * step(0.35, fract(c.y)) * step(0.12, grainHash(vec2(floor(c.y), 4.0)));
            vec3 hue = mix(vec3(0.35, 0.75, 0.62), vec3(0.95, 0.62, 0.25), step(0.6, grainHash(vec2(floor(c.x * 0.2), floor(c.y)))));
            glow = vec3(0.014, 0.022, 0.030) + hue * ink * 0.5;
            diffuseColor.rgb = vec3(0.02);
          } else {
            diffuseColor.rgb = print(q, seed);
          }
        } else {
          diffuseColor.rgb *= 0.95 + 0.1 * grainNoise(vec2(at.x + at.z, at.y) * 26.0);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = stuff == 9 ? 0.85 : 0.0;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        if (bumpy > 0.0 || stuff == 3 || stuff == 5) {
          vec3 dx = dFdx(vToPoint), dy = dFdy(vToPoint);
          float h = bumpy * 0.006;
          vec3 wn = normalize(cross(dx, dy));
          vec3 r1 = cross(dy, wn), r2 = cross(wn, dx);
          float det = dot(dx, r1);
          vec3 slope = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          vec3 bent = normalize(abs(det) * wn - slope);
          normal = normalize(mix(normal, (viewMatrix * vec4(bent * sign(dot(wn, -vToPoint)), 0.0)).xyz, 0.85));
        }`,
      )
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glow;')
      .replace(
        '#include <lights_fragment_begin>',
        `vec3 homeNormal = normalize((vec4(nonPerturbedNormal, 0.0) * viewMatrix).xyz);
         float homeBeam = homeSun(cityPos + homeNormal * 0.01) * step(0.0, dot(homeNormal, CITY_SUN));
         ${lights}`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `#include <lights_fragment_maps>
        iblIrradiance = vec3(0.0);
        irradiance = vBaked * 1.6 + cityGlare(cityPos, homeNormal);
        // Reflections: the bright windows, or the dim room.
        vec3 bounced = normalize((vec4(reflect(-geometryViewDir, normal), 0.0) * viewMatrix).xyz);
        radiance = homeMirror(cityPos, bounced, material.roughness, vBaked);
        radiance *= mix(0.35, 1.0, gleam);`,
      );
  };
  m.customProgramCacheKey = () => 'home-room';
  return m;
}

/** Clear glass: nearly invisible face on, a mirror of the evening sky at a slant. */
function glassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: { ...LIGHT },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vN;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vN = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vN;
      ${SKY_GLSL}
      void main() {
        vec3 d = normalize(vWorld - cameraPosition);
        vec3 n = normalize(vN);
        if (dot(n, d) > 0.0) n = -n;
        vec3 r = reflect(d, n);
        float f = 0.05 + 0.95 * pow(1.0 - abs(dot(n, d)), 5.0);
        // From inside, the glass shows the dim room; from outside, the sky.
        float inside = step(cameraPosition.z, ${HOME.front.toFixed(1)});
        vec3 seen = mix(citySky(vec3(r.x, abs(r.y), r.z)) * (r.y < 0.0 ? 0.35 : 1.0), vec3(0.16, 0.11, 0.07), inside);
        gl_FragColor = vec4(seen, clamp(f * mix(1.6, 0.8, inside), 0.03, 0.85));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** The front of the apartment as the terrace sees it, and what stands out there. */
function terrace(maps: ShadeMaps): THREE.Mesh {
  const k = new Kit();
  const stone: Rgb = [0.62, 0.57, 0.48];
  const { x0, x1, floor, ceiling, front } = HOME;
  const xs = [x0, ...WINDOWS.flatMap((o) => [o.x0, o.x1]), x1];
  const wall = (a: number, b: number, y0: number, y1: number) => k.box(b - a, y1 - y0, 0.06, 'plain', stone, (a + b) / 2, (y0 + y1) / 2, front - 0.03, 0.85, 0);
  for (let i = 0; i < xs.length; i += 2) wall(xs[i], xs[i + 1], HOME.terrace, ceiling + 0.05);
  for (const o of WINDOWS) {
    wall(o.x0, o.x1, floor + o.y1, ceiling + 0.05);
    if (o.y0 > 0) {
      wall(o.x0, o.x1, HOME.terrace, floor + o.y0);
      k.box(o.x1 - o.x0 + 0.24, 0.07, 0.16, 'plain', [0.7, 0.66, 0.58], (o.x0 + o.x1) / 2, floor + o.y0 - 0.02, front + 0.05, 0.8, 0.008);
    }
    k.box(o.x1 - o.x0 + 0.34, 0.2, 0.12, 'plain', [0.7, 0.66, 0.58], (o.x0 + o.x1) / 2, floor + o.y1 + 0.1, front + 0.04, 0.8, 0.008);
  }
  k.box(2.9, 0.045, 0.5, 'plain', [0.66, 0.62, 0.55], 0, HOME.terrace + 0.02, front + 0.22, 0.85, 0.01);
  k.box(1.1, 0.02, 0.55, 'plain', [0.23, 0.16, 0.09], 0, HOME.terrace + 0.05, front + 0.3, 1, 0.004);
  // Wall lamps either side of the doors.
  for (const x of [-1.65, 1.65]) {
    k.box(0.12, 0.26, 0.05, 'metal', [0.05, 0.05, 0.055], x, floor + 2.15, front + 0.03, 0.5, 0.006);
    k.add(rod(0.05, 0.2, 14), 'plain', [3.0, 2.4, 1.8], x, floor + 2.15, front + 0.12);
    for (const y of [-0.11, 0.11]) k.add(rod(0.062, 0.02, 14), 'metal', [0.05, 0.05, 0.055], x, floor + 2.15 + y, front + 0.12);
  }
  for (const [i, [ax, bx, az, bz, top]] of TERRACE.entries()) {
    const y = HOME.terrace;
    const [cx, cz] = [(ax + bx) / 2, (az + bz) / 2];
    if (i < 2) {
      // Long planters, with herbs and grasses.
      k.box(bx - ax, top, bz - az, 'wood', [0.36, 0.23, 0.14], cx, y + top / 2, cz, 0.8, 0.012);
      k.box(bx - ax - 0.08, 0.02, bz - az - 0.08, 'plain', [0.05, 0.035, 0.025], cx, y + top + 0.001, cz, 1, 0);
      for (let x = ax + 0.3; x < bx - 0.1; x += 0.52) plant(k, x, y + top - 0.34, cz + 0.06 * Math.sin(x * 9), 0.62 + 0.3 * Math.abs(Math.sin(x * 3)), 13, Math.round(x * 10) + 200, [0.05, 0.035, 0.025]);
    } else if (i === 2) {
      for (let s = 0; s < 5; s++) k.box(bx - ax, 0.03, 0.12, 'wood', [0.42, 0.28, 0.17], cx, y + top - 0.015, az + 0.075 + s * 0.15, 0.7, 0.006);
      for (let s = 0; s < 4; s++) k.add(slab(bx - ax, 0.1, 0.025, 0.006), 'wood', [0.42, 0.28, 0.17], cx, y + top + 0.12 + s * 0.13, az + 0.01 - s * 0.02, -0.14, 0, 0, 0.7);
      for (const x of [ax + 0.1, bx - 0.1]) {
        k.box(0.05, top, 0.05, 'metal', [0.05, 0.05, 0.055], x, y + top / 2, bz - 0.06, 0.5, 0.004);
        k.box(0.05, top + 0.6, 0.05, 'metal', [0.05, 0.05, 0.055], x, y + (top + 0.6) / 2, az, 0.5, 0.004);
      }
    } else {
      k.add(rod((bx - ax) / 2, 0.025, 26), 'metal', [0.08, 0.13, 0.12], cx, y + top, cz, 0, 0, 0, 0.4);
      k.add(rod(0.02, top, 8), 'metal', [0.05, 0.05, 0.055], cx, y + top / 2, cz);
      k.add(rod(0.2, 0.02, 20), 'metal', [0.05, 0.05, 0.055], cx, y + 0.01, cz);
      k.add(turned([[0.001, 0], [0.036, 0], [0.041, 0.08], [0.037, 0.08], [0.033, 0.006]], 14), 'plain', [0.72, 0.36, 0.2], cx + 0.1, y + top + 0.012, cz + 0.05, 0, 0, 0, 0.35);
    }
  }
  // Down on the street: the way in, under a canopy.
  k.at(0, 0.15, -404, 0, () => {
    const brass: Rgb = [0.6, 0.42, 0.18];
    k.box(3.5, 3.5, 0.14, 'plain', [0.3, 0.28, 0.25], 0, 1.75, 0.03, 0.6, 0.02);
    for (const x of [-0.72, 0.72]) {
      k.box(1.36, 2.65, 0.08, 'metal', brass, x, 1.36, 0.1, 0.4, 0.01);
      k.box(1.14, 2.3, 0.1, 'plain', [2.2, 1.9, 1.62], x, 1.42, 0.1, 0.4, 0);
      for (const y of [0.9, 1.7]) k.box(1.16, 0.03, 0.11, 'metal', brass, x, y, 0.1, 0.4, 0);
      k.add(rod(0.02, 0.7, 8), 'metal', brass, x > 0 ? 0.14 : -0.14, 1.15, 0.2);
    }
    k.box(2.9, 0.42, 0.1, 'plain', [2.2, 1.9, 1.62], 0, 3.0, 0.1, 0.4, 0);
    k.box(3.7, 0.16, 3.6, 'plain', [0.05, 0.15, 0.12], 0, 3.62, 1.8, 0.8, 0.03);
    k.box(3.76, 0.05, 3.66, 'metal', brass, 0, 3.55, 1.8, 0.4, 0.01);
    for (const x of [-1.7, 1.7]) {
      k.add(rod(0.035, 3.5, 10), 'metal', brass, x, 1.77, 3.45);
      k.add(turned([[0.2, 0], [0.24, 0.5], [0.22, 0.52], [0.2, 0.45]], 14), 'plain', [0.2, 0.19, 0.18], x * 1.16, 0, 0.5);
      plant(k, x * 1.16, 0.12, 0.5, 1.1, 15, x > 0 ? 401 : 402, [0.2, 0.19, 0.18]);
    }
    for (let x = -1.5; x <= 1.5; x += 0.5) for (let z = 0.5; z < 3.4; z += 0.7) k.add(new THREE.SphereGeometry(0.045, 8, 6), 'plain', [4.6, 3.5, 2.3], x, 3.52, z);
    k.box(1.9, 0.02, 3.3, 'plain', [0.32, 0.06, 0.05], 0, 0.01, 1.85, 1, 0.004);
  });
  // Festoon lights between two poles and the wall.
  const poles: [number, number][] = [[-7.6, -409.7], [7.6, -409.7]];
  const hooks: [number, number][] = [[-7.8, front + 0.05], [0, front + 0.05], [7.8, front + 0.05]];
  const high = floor + 3.95;
  for (const [x, z] of poles) k.add(rod(0.025, 2.9, 8), 'metal', [0.05, 0.05, 0.055], x, HOME.terrace + 1.45, z);
  const strings: [number, number, number, number][] = [
    [hooks[0][0], hooks[0][1], poles[0][0], poles[0][1]], [hooks[1][0], hooks[1][1], poles[0][0], poles[0][1]],
    [hooks[1][0], hooks[1][1], poles[1][0], poles[1][1]], [hooks[2][0], hooks[2][1], poles[1][0], poles[1][1]],
  ];
  for (const [ax, az, bx, bz] of strings) {
    const long = Math.hypot(bx - ax, bz - az);
    const n = Math.round(long / 0.62);
    const spot = (t: number) => new THREE.Vector3(ax + (bx - ax) * t, high + (HOME.terrace + 2.86 - high) * t - 1.4 * t * (1 - t), az + (bz - az) * t);
    for (let i = 0; i < n; i++) {
      const [a, b] = [spot(i / n), spot((i + 1) / n)];
      const d = b.clone().sub(a);
      const wire = rod(0.006, d.length(), 4);
      wire.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
      k.add(wire, 'plain', [0.04, 0.04, 0.045], (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      if (i) k.add(new THREE.SphereGeometry(0.035, 8, 6), 'plain', [4.6, 3.5, 2.3], a.x, a.y - 0.05, a.z);
    }
  }
  const material = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), maps, 'terrace', {
    declarations: PATTERNS,
    surface: /* glsl */ `
      vec2 face = vec2(cityPos.x + cityPos.z, cityPos.y);
      diffuseColor.rgb *= 0.80 + 0.22 * grainNoise(face * 2.3) + 0.18 * grainNoise(face * 31.0);
      // Joints between the blocks of the wall.
      if (abs(cityPos.z - ${HOME.front.toFixed(2)}) < 0.02) {
        vec2 k = bond(vec2(cityPos.x, cityPos.y - ${HOME.terrace.toFixed(2)}), vec2(1.1, 0.55), 0.012, 0.5);
        diffuseColor.rgb *= mix(0.62, 0.92 + 0.14 * k.y, k.x);
      }`,
    detail: 'totalEmissiveRadiance += max(vColor.rgb - 1.4, 0.0) * 0.9;',
  });
  const mesh = new THREE.Mesh(k.build(), material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

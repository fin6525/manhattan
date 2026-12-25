import * as THREE from 'three';
import { cityLit, ShadeMaps } from './atmosphere';
import { QuadBuilder } from './buildings';
import { blockRect, CityPlan, GRID, KERB, LAND, NORTH, PARK, Rect, WEST } from './layout';
import { Rng } from './rng';
import { paintAvenue, paintCrossing, paintPark, paintSidewalk, paintStreet, paintWater, SurfaceMaps } from './textures';

const WHITE = [1, 1, 1] as const;

/** Streets, sidewalks, the park, the rivers and the far shores. */
export function buildGround(plan: CityPlan, maps: ShadeMaps, anisotropy: number): { group: THREE.Group; update(time: number): void } {
  const group = new THREE.Group();
  const add = (q: QuadBuilder, material: THREE.Material) => {
    const mesh = new THREE.Mesh(q.build(), material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  const surface = (s: SurfaceMaps, roughness: number) =>
    cityLit(new THREE.MeshStandardMaterial({ ...s, roughness, vertexColors: true, normalScale: new THREE.Vector2(0.7, 0.7) }), maps);

  const blockX = GRID.pitchX - GRID.avenue;
  const blockZ = GRID.pitchZ - GRID.street;
  const avenues = new QuadBuilder();
  const streets = new QuadBuilder();
  const crossings = new QuadBuilder();
  const inside = (c: number, r: number) => c >= PARK.c0 && c <= PARK.c1 && r >= PARK.r0 && r <= PARK.r1;
  const flat = (q: QuadBuilder, r: Rect, y: number) =>
    q.quad([r.x0, y, r.z1, r.x1, y, r.z1, r.x1, y, r.z0, r.x0, y, r.z0], [0, 1, 0], 0, 0, 1, 1, WHITE);

  for (let c = 0; c <= GRID.columns; c++) {
    const x = WEST + c * GRID.pitchX;
    const road = { x0: x - GRID.avenue / 2, x1: x + GRID.avenue / 2 };
    for (let r = 0; r < GRID.rows; r++) {
      if (inside(c, r) && inside(c - 1, r)) continue;
      const b = blockRect(Math.min(c, GRID.columns - 1), r);
      flat(avenues, { ...road, z0: b.z0, z1: b.z1 }, 0);
    }
    for (let r = 0; r <= GRID.rows; r++) {
      const z = NORTH + r * GRID.pitchZ;
      if (inside(c, r) && inside(c - 1, r - 1) && inside(c, r - 1)) continue;
      flat(crossings, { ...road, z0: z - GRID.street / 2, z1: z + GRID.street / 2 }, 0);
    }
  }
  for (let r = 0; r <= GRID.rows; r++) {
    const z = NORTH + r * GRID.pitchZ;
    for (let c = 0; c < GRID.columns; c++) {
      if (inside(c, r) && inside(c, r - 1)) continue;
      const b = blockRect(c, 0);
      flat(streets, { x0: b.x0, x1: b.x1, z0: z - GRID.street / 2, z1: z + GRID.street / 2 }, 0);
    }
  }
  add(avenues, surface(paintAvenue(GRID.avenue, blockZ, anisotropy), 0.92));
  add(streets, surface(paintStreet(blockX, GRID.street, anisotropy), 0.92));
  add(crossings, surface(paintCrossing(GRID.avenue, GRID.street, anisotropy), 0.92));

  // Sidewalks: a raised slab per block, and the promenade around the island.
  const walks = new QuadBuilder();
  for (const s of plan.slabs) {
    walks.flat(s, KERB, WHITE, 12);
    for (let side = 0; side < 4; side++) walks.side(side, s, 0, KERB, [0, 0, 1, 0.02], [0.7, 0.7, 0.7]);
  }
  for (const p of plan.plazas) walks.flat(p, KERB + 0.02, [1.16, 1.12, 1.04], 7);
  const outer = { x0: WEST - GRID.avenue / 2, x1: -WEST + GRID.avenue / 2, z0: NORTH - GRID.street / 2, z1: -NORTH + GRID.street / 2 };
  walks.flat({ x0: LAND.x0, x1: outer.x0, z0: LAND.z0, z1: LAND.z1 }, KERB, [0.96, 0.95, 0.92], 12);
  walks.flat({ x0: outer.x1, x1: LAND.x1, z0: LAND.z0, z1: LAND.z1 }, KERB, [0.96, 0.95, 0.92], 12);
  walks.flat({ x0: outer.x0, x1: outer.x1, z0: LAND.z0, z1: outer.z0 }, KERB, [0.96, 0.95, 0.92], 12);
  walks.flat({ x0: outer.x0, x1: outer.x1, z0: outer.z1, z1: LAND.z1 }, KERB, [0.96, 0.95, 0.92], 12);
  for (let side = 0; side < 4; side++) walks.side(side, LAND, -6, KERB, [0, 0, 1, 1], [0.42, 0.4, 0.38]);
  add(walks, surface(paintSidewalk(anisotropy), 0.9));

  // Park
  const p = plan.park;
  const lawn = new QuadBuilder();
  lawn.quad([p.x0, KERB, p.z1, p.x1, KERB, p.z1, p.x1, KERB, p.z0, p.x0, KERB, p.z0], [0, 1, 0], 0, 0, 1, 1, WHITE);
  for (let side = 0; side < 4; side++) lawn.side(side, p, 0, KERB, [0, 0, 0.01, 0.01], [1.6, 1.5, 1.6]);
  add(lawn, cityLit(new THREE.MeshStandardMaterial({ map: paintPark(p.x1 - p.x0, p.z1 - p.z0), roughness: 1, vertexColors: true }), maps));

  // Rivers
  const ripples = paintWater();
  const water = cityLit(
    new THREE.MeshStandardMaterial({ color: 0x23363c, roughness: 0.16, metalness: 0.1, normalMap: ripples, normalScale: new THREE.Vector2(0.35, 0.35) }),
    maps,
  );
  const river = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), water);
  const uv = river.geometry.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 420, uv.getY(i) * 420);
  river.position.y = -3;
  group.add(river);

  group.add(farShores(maps));
  return {
    group,
    update(time) {
      ripples.offset.set(time * 0.011, time * 0.017);
    },
  };
}

/** Low, hazy neighbours across the water, and a suspension bridge between. */
function farShores(maps: ShadeMaps): THREE.Mesh {
  const rng = new Rng(97);
  const q = new QuadBuilder();
  for (const side of [-1, 1]) {
    const near = side < 0 ? -1290 : 1260;
    q.box({ x0: Math.min(near, near + side * 1700), x1: Math.max(near, near + side * 1700), z0: -2600, z1: 2600 }, -6, 0.4, [0.36, 0.36, 0.3]);
    for (let i = 0; i < 430; i++) {
      const w = rng.range(18, 60);
      const l = rng.range(18, 60);
      const x = near + side * (rng.range(20, 60) + rng.next() ** 2 * 900);
      const z = rng.range(-2100, 2100);
      const cluster = Math.exp(-(((z - side * 260) / 420) ** 2));
      const h = rng.range(9, 26) + cluster * rng.next() ** 3 * 190;
      const v = rng.range(0.32, 0.56);
      q.box({ x0: x - w / 2, x1: x + w / 2, z0: z - l / 2, z1: z + l / 2 }, 0, h, [v, v * 0.93, v * 0.86]);
    }
  }

  const z = 624;
  const [x0, x1] = [LAND.x1 - 60, 1300];
  const [t0, t1] = [930, 1160];
  const steel: [number, number, number] = [0.3, 0.33, 0.36];
  const stone: [number, number, number] = [0.46, 0.4, 0.33];
  q.box({ x0, x1, z0: z - 9, z1: z + 9 }, 38, 41, steel);
  for (const t of [t0, t1]) {
    for (const s of [-1, 0, 1]) q.box({ x0: t - 5, x1: t + 5, z0: z + s * 11 - 3, z1: z + s * 11 + 3 }, -4, 84, stone);
    q.box({ x0: t - 6, x1: t + 6, z0: z - 15, z1: z + 15 }, 84, 91, stone);
    q.box({ x0: t - 5, x1: t + 5, z0: z - 14, z1: z + 14 }, 32, 38, stone);
  }
  // Main cables as short straight pieces, with hangers down to the deck.
  const cable = (x: number): number => {
    if (x < t0) return 41 + 49 * ((x - x0) / (t0 - x0)) ** 1.7;
    if (x > t1) return 41 + 49 * ((x1 - x) / (x1 - t1)) ** 1.7;
    const m = (x - (t0 + t1) / 2) / ((t1 - t0) / 2);
    return 47 + 43 * m * m;
  };
  for (let x = x0; x < x1; x += 7) {
    for (const s of [-9, 9]) {
      const a = cable(x);
      const b = cable(Math.min(x1, x + 7));
      q.box({ x0: x, x1: x + 7.2, z0: z + s - 0.35, z1: z + s + 0.35 }, Math.min(a, b), Math.max(a, b) + 0.7, steel);
      q.box({ x0: x, x1: x + 0.22, z0: z + s - 0.1, z1: z + s + 0.1 }, 41, Math.max(41, a), steel);
    }
  }
  // A string of lights along each cable.
  for (let x = x0 + 6; x < x1; x += 12) {
    for (const s of [-9, 9]) q.box({ x0: x - 0.45, x1: x + 0.45, z0: z + s - 0.45, z1: z + s + 0.45 }, cable(x) + 0.7, cable(x) + 1.5, [3, 2.5, 1.9]);
  }
  for (const t of [t0, t1]) q.box({ x0: t - 1, x1: t + 1, z0: z - 1, z1: z + 1 }, 91, 93, [5, 0.4, 0.25]);
  const mesh = new THREE.Mesh(
    q.build(),
    cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), maps, 'shore', {
      declarations: 'float shoreHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
      detail: /* glsl */ `
        vec3 lampOn = max(vColor.rgb - 1.4, 0.0);
        if (lampOn.r > 0.0) {
          diffuseColor.rgb = vec3(0.3);
          totalEmissiveRadiance += lampOn * 1.6 * cityNight;
        } else if (cityNight > 0.0 && cityPos.y > 1.0 && abs(cityPos.z - ${z.toFixed(1)}) > 16.0) {
          // Windows over there, a few pixels each, blurring into their average.
          vec3 out0 = normalize((vec4(nonPerturbedNormal, 0.0) * viewMatrix).xyz);
          if (abs(out0.y) < 0.5) {
            vec2 w = vec2((abs(out0.x) > 0.5 ? cityPos.z : cityPos.x) / 4.2, cityPos.y / 3.6);
            float far = smoothstep(0.25, 0.9, max(fwidth(w.x), fwidth(w.y)));
            float r = shoreHash(floor(w) + 3.0);
            vec2 f = abs(fract(w) - 0.5);
            float on = step(1.0 - 0.34 * cityRooms, r) * step(f.x, 0.32) * step(f.y, 0.3);
            totalEmissiveRadiance += mix(vec3(1.0, 0.66, 0.34), vec3(0.85, 0.92, 1.0), step(0.72, fract(r * 57.0))) * 0.55 * mix(on, 0.13 * cityRooms, far);
          }
        }`,
    }),
  );
  mesh.matrixAutoUpdate = false;
  return mesh;
}

import * as THREE from 'three';
import { Building, CityPlan, GRID, NORTH, Rect, Tier, WEST, cornice } from './layout';
import { BuildingMaterial } from './materials';
import { BAY, BAYS, FacadeKind, SHOP } from './textures';

type Colour = readonly [number, number, number];

/** Collects quads and turns them into one geometry. */
export class QuadBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  get empty(): boolean {
    return this.idx.length === 0;
  }

  /**
   * Corners go anticlockwise seen from the front, starting bottom left, and
   * (u0, v0)-(u1, v1) are the texture coordinates of the same rectangle.
   */
  quad(p: number[], n: Colour, u0: number, v0: number, u1: number, v1: number, low: Colour, high: Colour = low): void {
    const base = this.pos.length / 3;
    this.pos.push(...p);
    for (let i = 0; i < 4; i++) this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.col.push(...low, ...low, ...high, ...high);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** One upright side of a box. `side`: 0 = +X, 1 = -X, 2 = +Z, 3 = -Z. */
  side(side: number, r: Rect, y0: number, y1: number, uv: [number, number, number, number], low: Colour, high: Colour = low): void {
    const { x0, x1, z0, z1 } = r;
    const [u0, v0, u1, v1] = uv;
    if (side === 0) this.quad([x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], [1, 0, 0], u0, v0, u1, v1, low, high);
    else if (side === 1) this.quad([x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0], [-1, 0, 0], u0, v0, u1, v1, low, high);
    else if (side === 2) this.quad([x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], [0, 0, 1], u0, v0, u1, v1, low, high);
    else this.quad([x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0], [0, 0, -1], u0, v0, u1, v1, low, high);
  }

  /** A side textured by the metre, with a 4 m tile. */
  plain(side: number, r: Rect, y0: number, y1: number, c: Colour): void {
    const across = side < 2 ? r.z1 - r.z0 : r.x1 - r.x0;
    this.side(side, r, y0, y1, [0, 0, across / 4, (y1 - y0) / 4], c);
  }

  /** Flat top (or underside) with texture coordinates taken from the ground plan. */
  flat(r: Rect, y: number, c: Colour, scale: number, down = false): void {
    const { x0, x1, z0, z1 } = r;
    const [u0, u1, v0, v1] = [x0 / scale, x1 / scale, z0 / scale, z1 / scale];
    if (down) this.quad([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], [0, -1, 0], u0, v0, u1, v1, c);
    else this.quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], [0, 1, 0], u0, v1, u1, v0, c);
  }

  box(r: Rect, y0: number, y1: number, c: Colour, top: Colour = c): void {
    for (let s = 0; s < 4; s++) this.plain(s, r, y0, y1, c);
    this.flat(r, y1, top, 4);
  }

  /**
   * A frame around a rectangle: `out` metres outside it and `inn` metres inside.
   * Used for parapets and cornices, so it has an underside where it overhangs.
   */
  frame(r: Rect, y0: number, y1: number, out: number, inn: number, c: Colour): void {
    const o: Rect = { x0: r.x0 - out, x1: r.x1 + out, z0: r.z0 - out, z1: r.z1 + out };
    const i: Rect = { x0: r.x0 + inn, x1: r.x1 - inn, z0: r.z0 + inn, z1: r.z1 - inn };
    for (let s = 0; s < 4; s++) this.plain(s, o, y0, y1, c);
    // Inner faces look back across the roof.
    this.plain(1, { ...i, x0: i.x1 }, y0, y1, c);
    this.plain(0, { ...i, x1: i.x0 }, y0, y1, c);
    this.plain(3, { ...i, z0: i.z1 }, y0, y1, c);
    this.plain(2, { ...i, z1: i.z0 }, y0, y1, c);
    const strips = (a: Rect, b: Rect, y: number, down: boolean) => {
      this.flat({ x0: a.x0, x1: a.x1, z0: a.z0, z1: b.z0 }, y, c, 4, down);
      this.flat({ x0: a.x0, x1: a.x1, z0: b.z1, z1: a.z1 }, y, c, 4, down);
      this.flat({ x0: a.x0, x1: b.x0, z0: b.z0, z1: b.z1 }, y, c, 4, down);
      this.flat({ x0: b.x1, x1: a.x1, z0: b.z0, z1: b.z1 }, y, c, 4, down);
    };
    strips(o, i, y1, false);
    if (out > 0.02) strips(o, r, y0, true);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** The city is drawn in chunks of a few blocks, so off-screen ones can be skipped. */
export const CHUNK = { columns: 2, rows: 4 };

export function chunkOf(x: number, z: number, size = CHUNK): string {
  const c = Math.floor((x - WEST) / (GRID.pitchX * size.columns));
  const r = Math.floor((z - NORTH) / (GRID.pitchZ * size.rows));
  return `${Math.min(Math.ceil(GRID.columns / size.columns) - 1, Math.max(0, c))},${Math.min(Math.ceil(GRID.rows / size.rows) - 1, Math.max(0, r))}`;
}

const ROOFS: Colour[] = [
  [0.62, 0.6, 0.57],
  [0.42, 0.41, 0.4],
  [0.86, 0.85, 0.83],
  [0.56, 0.5, 0.44],
];

export function buildBuildings(plan: CityPlan, materials: Record<BuildingMaterial, THREE.MeshStandardMaterial>): THREE.Group {
  const chunks = new Map<string, Map<BuildingMaterial, QuadBuilder>>();
  const into = (key: string, m: BuildingMaterial): QuadBuilder => {
    let chunk = chunks.get(key);
    if (!chunk) chunks.set(key, (chunk = new Map()));
    let q = chunk.get(m);
    if (!q) chunk.set(m, (q = new QuadBuilder()));
    return q;
  };

  for (const b of plan.buildings) {
    const base = b.tiers[0];
    const key = chunkOf((base.x0 + base.x1) / 2, (base.z0 + base.z1) / 2);
    addBuilding(b, (m) => into(key, m));
  }
  for (const r of plan.roofBoxes) {
    const key = chunkOf((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    const big = r.y1 - r.y0 > 2.5;
    const v = big ? 0.44 : 0.58;
    into(key, 'trim').box(r, r.y0, r.y1, [v, v * 0.96, v * 0.9], [v * 0.8, v * 0.78, v * 0.74]);
  }

  const group = new THREE.Group();
  for (const [key, chunk] of chunks) {
    for (const [name, q] of chunk) {
      if (q.empty) continue;
      const mesh = new THREE.Mesh(q.build(), materials[name]);
      mesh.name = `${name} ${key}`;
      // Buildings only receive the small shadow map; their own shadows are baked.
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  return group;
}

/** A south wall with a gap at its foot, texture running on unbroken. */
function around(q: QuadBuilder, t: Tier, gap: NonNullable<Building['gap']>, uv: [number, number, number, number], c: Colour): void {
  const u = (x: number) => uv[0] + ((x - t.x0) / (t.x1 - t.x0)) * (uv[2] - uv[0]);
  const v = (y: number) => uv[1] + ((y - t.y0) / (t.y1 - t.y0)) * (uv[3] - uv[1]);
  const piece = (x0: number, x1: number, y0: number, y1: number) => q.side(2, { ...t, x0, x1 }, y0, y1, [u(x0), v(y0), u(x1), v(y1)], c);
  piece(t.x0, gap.x0, t.y0, gap.y1);
  piece(gap.x1, t.x1, t.y0, gap.y1);
  piece(t.x0, t.x1, gap.y1, t.y1);
}

function addBuilding(b: Building, into: (m: BuildingMaterial) => QuadBuilder): void {
  const [r, g, bl] = b.tint;
  const masonry = b.style === 'brick' || b.style === 'limestone' || b.style === 'deco';
  const tint: Colour = [r, g, bl];
  // Soot collects near the street.
  const sooty: Colour = [r * 0.82, g * 0.8, bl * 0.78];
  const stone: Colour = masonry ? [0.56 + r * 0.16, 0.52 + g * 0.16, 0.45 + bl * 0.16] : [0.34 * r + 0.1, 0.34 * g + 0.1, 0.34 * bl + 0.11];
  const height = b.tiers[b.tiers.length - 1].y1;

  b.tiers.forEach((t, i) => {
    const shops = i === 0 && b.shops && masonry && height < 130;
    const bottom = i === 0 ? (shops ? SHOP.height : 0) : t.y0;
    for (let side = 0; side < 4; side++) {
      const across = side < 2 ? t.z1 - t.z0 : t.x1 - t.x0;
      const blank = b.blankSides && side < 2;
      const kind: FacadeKind = blank ? 'blank' : b.style;
      const bay = BAY[kind];
      // Whole numbers of bays and storeys, so windows are never cut in half.
      const cols = Math.max(1, Math.round(across / bay.w));
      const rows = Math.max(1, Math.round((t.y1 - bottom) / bay.h));
      const u = (b.seed % 61) + side * 17;
      const v = (b.seed % 37) + i * 23;
      const uv: [number, number, number, number] = [u / BAYS, v / BAYS, (u + cols) / BAYS, (v + rows) / BAYS];
      if (b.gap?.tier === i && side === 2) around(into(kind), t, b.gap, uv, tint);
      else into(kind).side(side, t, bottom, t.y1, uv, i === 0 ? sooty : tint, tint);
      if (shops) {
        const s = (b.seed + side * 3) % 8;
        if (blank) into('blank').side(side, t, 0, bottom, [0, 0, cols / BAYS, 0.4], sooty);
        else into('shop').side(side, t, 0, bottom, [s / 8, 0, s / 8 + Math.max(1, Math.round((across / SHOP.width) * 8)) / 8, 1], [0.9, 0.88, 0.85]);
      }
    }
    into('roof').flat({ x0: t.x0, x1: t.x1, z0: t.z0, z1: t.z1 }, t.y1, ROOFS[(b.seed + i) % ROOFS.length], 14);

    const trim = into('trim');
    if (masonry) {
      trim.frame(t, t.y1 - 0.9, t.y1 + b.lip, cornice(b), 0.42, stone);
      if (shops) trim.frame(t, SHOP.height - 0.15, SHOP.height + 0.45, 0.22, 0, stone);
    } else {
      trim.frame(t, t.y1 - 0.3, t.y1 + b.lip, cornice(b), 0.36, stone);
    }
  });
}

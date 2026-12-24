import * as THREE from 'three';
import { Rng } from './rng';
import { BRICK_BAY, FacadeStyle, SHOP_FLOOR } from './layout';

/**
 * Every surface in the city is painted here on 2D canvases at load time; there
 * are no image files. A facade is painted on three canvases at once: colour,
 * height (which becomes a normal map, so window reveals catch the light) and a
 * glass mask (which the shader uses for reflections and lit rooms).
 */

export type FacadeKind = FacadeStyle | 'blank';

/** Size of one window bay, in metres. Tiles are BAYS x BAYS of these. */
export const BAY: Record<FacadeKind, { w: number; h: number }> = {
  brick: BRICK_BAY,
  limestone: { w: 3.3, h: 3.6 },
  deco: { w: 2.5, h: 3.7 },
  ribbon: { w: 3.2, h: 3.6 },
  glass: { w: 1.7, h: 3.9 },
  steel: { w: 1.6, h: 3.8 },
  blank: BRICK_BAY,
};
export const BAYS = 4;

export interface SurfaceMaps {
  /** RGB colour, A = glass. */
  map: THREE.Texture;
  normalMap: THREE.Texture;
}

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number, fill: string): Ctx {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  return ctx;
}

const grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;
const rgb = (r: number, g: number, b: number) => `rgb(${r | 0},${g | 0},${b | 0})`;

/** Paints colour, height and glass together, in pixels from the top left. */
class Painter {
  readonly colour: Ctx;
  readonly height: Ctx;
  readonly glass: Ctx;

  constructor(readonly w: number, readonly h: number, base: string, baseHeight = 150) {
    this.colour = canvas(w, h, base);
    this.height = canvas(w, h, grey(baseHeight));
    this.glass = canvas(w, h, '#000');
  }

  rect(x: number, y: number, w: number, h: number, colour: string | null, height?: number, glass?: number): void {
    if (colour) {
      this.colour.fillStyle = colour;
      this.colour.fillRect(x, y, w, h);
    }
    if (height !== undefined) {
      this.height.fillStyle = grey(height);
      this.height.fillRect(x, y, w, h);
    }
    if (glass !== undefined) {
      this.glass.fillStyle = grey(glass * 255);
      this.glass.fillRect(x, y, w, h);
    }
  }

  /** Soft dark smudge, for soot under sills and in corners. Colour only. */
  shade(x: number, y: number, w: number, h: number, alpha: number, down = true): void {
    const g = this.colour.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(down ? 0 : 1, `rgba(20,16,14,${alpha})`);
    g.addColorStop(down ? 1 : 0, 'rgba(20,16,14,0)');
    this.colour.fillStyle = g;
    this.colour.fillRect(x, y, w, h);
  }

  /** `grain` is fine noise, `blotch` is broad weathering; both 0..1. */
  finish(rng: Rng, depth: number, grain: number, blotch: number, anisotropy: number): SurfaceMaps {
    const { w, h } = this;
    const colour = this.colour.getImageData(0, 0, w, h).data;
    const height = this.height.getImageData(0, 0, w, h).data;
    const glass = this.glass.getImageData(0, 0, w, h).data;
    const map = new Uint8Array(w * h * 4);
    const normal = new Uint8Array(w * h * 4);
    const weather = tilingNoise(rng, w, h, 8);
    const at = (x: number, y: number) => height[(((y + h) % h) * w + ((x + w) % w)) * 4];

    for (let y = 0; y < h; y++) {
      // Canvas rows run down, texture rows run up.
      const row = h - 1 - y;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const o = (row * w + x) * 4;
        const isGlass = glass[i] / 255;
        const k = 1 + (rng.next() - 0.5) * grain * (1 - isGlass) + (weather[y * w + x] - 0.5) * blotch * (1 - isGlass);
        map[o] = Math.min(255, colour[i] * k);
        map[o + 1] = Math.min(255, colour[i + 1] * k);
        map[o + 2] = Math.min(255, colour[i + 2] * k);
        map[o + 3] = glass[i];

        const dx = ((at(x + 1, y) - at(x - 1, y)) / 255) * depth;
        const dy = ((at(x, y - 1) - at(x, y + 1)) / 255) * depth;
        const len = Math.hypot(dx, dy, 1);
        normal[o] = (-dx / len) * 127 + 128;
        normal[o + 1] = (-dy / len) * 127 + 128;
        normal[o + 2] = (1 / len) * 127 + 128;
        normal[o + 3] = 255;
      }
    }
    // Safari keeps a painted canvas in memory long after its last use. Not these.
    for (const c of [this.colour.canvas, this.height.canvas]) c.width = c.height = 0;
    return { map: dataTexture(map, w, h, true, anisotropy), normalMap: dataTexture(normal, w, h, false, anisotropy) };
  }
}

function dataTexture(data: Uint8Array, w: number, h: number, srgb: boolean, anisotropy: number): THREE.Texture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Smooth 0..1 noise that repeats at the edges. */
function tilingNoise(rng: Rng, w: number, h: number, cells: number): Float32Array {
  const out = new Float32Array(w * h);
  let amp = 0.6;
  for (let octave = 0; octave < 3; octave++) {
    const n = cells << octave;
    const grid = Float32Array.from({ length: n * n }, () => rng.next());
    for (let y = 0; y < h; y++) {
      const gy = (y / h) * n;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < w; x++) {
        const gx = (x / w) * n;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * n + x0];
        const b = grid[y0 * n + ((x0 + 1) % n)];
        const c = grid[((y0 + 1) % n) * n + x0];
        const d = grid[((y0 + 1) % n) * n + ((x0 + 1) % n)];
        out[y * w + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= 1.05;
  return out;
}

// ---------------------------------------------------------------------------
// Facades
// ---------------------------------------------------------------------------

const SIZE = 512;
const CELL = SIZE / BAYS;

function bricks(p: Painter, rng: Rng, spread: number): void {
  const course = 4;
  for (let row = 0; row < SIZE / course; row++) {
    const y = row * course;
    const offset = row % 2 ? 6 : 0;
    for (let x = -offset; x < SIZE; x += 12) {
      const v = 196 + (rng.next() - 0.5) * spread;
      p.rect(x, y, 11, course - 1, rgb(v, v * 0.97, v * 0.93));
    }
  }
}

/** A double-hung sash window with a stone sill and lintel. */
function sashWindow(p: Painter, rng: Rng, x: number, y: number, w: number, h: number, stone: number): void {
  p.rect(x - 5, y - 11, w + 10, 10, rgb(stone, stone * 0.97, stone * 0.9), 178);
  p.rect(x - 2, y - 1, w + 4, h + 3, '#4a4540', 96);
  p.rect(x, y, w, h, rgb(214, 208, 196), 84);
  const pane = rng.pick(['#46535c', '#3d4a54', '#505a60']);
  const half = (h - 9) / 2;
  p.rect(x + 3, y + 3, w - 6, half, pane, 52, 1);
  p.rect(x + 3, y + 6 + half, w - 6, half, pane, 44, 1);
  // The top of the opening is always in shadow.
  p.shade(x, y, w, 12, 0.55);
  p.rect(x - 7, y + h + 2, w + 14, 6, rgb(stone * 1.04, stone, stone * 0.93), 214);
  p.shade(x - 6, y + h + 8, w + 12, 16, 0.28);
  if (rng.chance(0.22)) {
    // Window air conditioner: no New York wall is complete without them.
    p.rect(x + 7, y + h - 17, w - 14, 17, '#b9b7b0', 236, 0);
    p.rect(x + 10, y + h - 13, w - 20, 9, '#8d8b85', 224);
    p.shade(x + 7, y + h, w - 14, 10, 0.4);
  }
}

function paintBrick(p: Painter, rng: Rng): void {
  bricks(p, rng, 46);
  for (let r = 0; r < BAYS; r++) {
    for (let c = 0; c < BAYS; c++) sashWindow(p, rng, c * CELL + 38, r * CELL + 30, 52, 72, 206);
  }
}

function paintBlank(p: Painter, rng: Rng): void {
  bricks(p, rng, 40);
  // Ghosts of old openings, bricked up in a slightly different batch.
  for (let i = 0; i < 3; i++) {
    const x = rng.int(0, 3) * CELL + 40;
    const y = rng.int(0, 3) * CELL + 30;
    p.colour.fillStyle = 'rgba(120,96,84,0.28)';
    p.colour.fillRect(x, y, 46, 66);
  }
  for (let i = 0; i < 7; i++) p.shade(rng.range(0, SIZE - 30), rng.range(0, SIZE - 180), rng.range(6, 26), 170, 0.16);
}

function paintLimestone(p: Painter, rng: Rng): void {
  // Ashlar: big blocks, fine joints.
  for (let row = 0; row < 32; row++) {
    const y = row * 16;
    for (let x = row % 2 ? -21 : 0; x < SIZE; x += 42.67) {
      const v = 206 + rng.range(-9, 9);
      p.rect(x, y, 42, 15, rgb(v, v * 0.985, v * 0.95));
    }
    p.rect(0, y + 15, SIZE, 1, '#9f988b', 128);
  }
  for (let r = 0; r < BAYS; r++) {
    for (let c = 0; c < BAYS; c++) {
      const x = c * CELL + 26;
      const y = r * CELL + 24;
      // Paired windows under one stone surround.
      p.rect(x - 6, y - 8, 88, 92, '#d8d1c3', 186);
      for (const dx of [0, 40]) {
        p.rect(x + dx, y, 36, 80, '#39352f', 84);
        p.rect(x + dx + 2, y + 2, 32, 76, '#5d5a52', 76);
        p.rect(x + dx + 4, y + 4, 28, 34, '#43505a', 48, 1);
        p.rect(x + dx + 4, y + 41, 28, 34, '#3c4953', 42, 1);
        p.shade(x + dx, y, 36, 14, 0.55);
      }
      p.rect(x - 9, y + 84, 94, 6, '#e2dccf', 222);
      p.shade(x - 6, y + 90, 88, 14, 0.24);
    }
    if (r === 0) {
      // Belt course every fourth floor.
      p.rect(0, 2, SIZE, 7, '#e4ded1', 226);
      p.shade(0, 9, SIZE, 8, 0.36);
    }
  }
}

function paintDeco(p: Painter, rng: Rng): void {
  for (let c = 0; c < BAYS; c++) {
    const x = c * CELL;
    // Recessed strip between two piers, running the full height.
    p.rect(x + 24, 0, 80, SIZE, '#6a5f54', 78);
    p.rect(x + 61, 0, 6, SIZE, '#b8ad9b', 150);
    for (let r = 0; r < BAYS; r++) {
      const y = r * CELL;
      for (const dx of [28, 69]) {
        p.rect(x + dx, y + 8, 31, 74, '#2d2a27', 60);
        p.rect(x + dx + 2, y + 10, 27, 34, '#415059', 36, 1);
        p.rect(x + dx + 2, y + 47, 27, 34, '#394852', 32, 1);
        p.shade(x + dx, y + 8, 31, 10, 0.5);
        // Cast spandrel panel with a chevron.
        p.rect(x + dx, y + 86, 31, 38, '#80715f', 92);
        p.colour.strokeStyle = '#a9977d';
        p.colour.lineWidth = 2.5;
        p.height.strokeStyle = grey(136);
        p.height.lineWidth = 2.5;
        for (let k = 0; k < 3; k++) {
          for (const ctx of [p.colour, p.height]) {
            ctx.beginPath();
            ctx.moveTo(x + dx + 4, y + 116 - k * 9);
            ctx.lineTo(x + dx + 15.5, y + 104 - k * 9);
            ctx.lineTo(x + dx + 27, y + 116 - k * 9);
            ctx.stroke();
          }
        }
      }
    }
    // Pier faces, with a thin flute.
    p.rect(x, 0, 24, SIZE, '#cfc7b8', 206);
    p.rect(x + 104, 0, 24, SIZE, '#cfc7b8', 206);
    p.rect(x + 11, 0, 2, SIZE, '#a59c8c', 168);
    p.rect(x + 115, 0, 2, SIZE, '#a59c8c', 168);
    for (let y = 0; y < SIZE; y += 32) {
      p.rect(x, y, 24, 1, '#aaa292', 182);
      p.rect(x + 104, y, 24, 1, '#aaa292', 182);
    }
  }
  for (let i = 0; i < 10; i++) p.shade(rng.range(0, SIZE - 20), rng.range(0, SIZE - 120), rng.range(5, 14), 120, 0.12);
}

function paintRibbon(p: Painter, rng: Rng): void {
  for (let r = 0; r < BAYS; r++) {
    const y = r * CELL;
    p.rect(0, y, SIZE, 52, '#c9c8c4', 184);
    p.rect(0, y + 25, SIZE, 1, '#a5a49f', 150);
    p.rect(0, y + 52, SIZE, 72, '#2b2f32', 62);
    p.rect(0, y + 124, SIZE, 4, '#dcdbd6', 214);
    p.shade(0, y + 52, SIZE, 14, 0.5);
    for (let c = 0; c < BAYS * 2; c++) {
      const x = c * (CELL / 2);
      p.rect(x + 3, y + 55, CELL / 2 - 6, 66, rng.pick(['#435059', '#3c4952', '#48565e']), 40, 1);
      p.rect(x, y, 1, 52, '#a5a49f', 150);
      p.rect(x - 1.5, y + 52, 3, 72, '#8d9194', 128, 0);
    }
  }
}

function paintGlass(p: Painter, rng: Rng): void {
  for (let r = 0; r < BAYS; r++) {
    const y = r * CELL;
    for (let c = 0; c < BAYS; c++) {
      const x = c * CELL;
      const v = rng.range(0.94, 1.06);
      p.rect(x, y, CELL, 34, rgb(92 * v, 112 * v, 124 * v), 118, 0.72);
      p.rect(x, y + 34, CELL, 94, rgb(74 * v, 96 * v, 110 * v), 118, 1);
      p.rect(x, y, 5, CELL, '#aeb8bd', 214, 0.15);
    }
    p.rect(0, y + 32, SIZE, 4, '#9aa5ab', 176, 0.15);
    p.rect(0, y, SIZE, 5, '#aab4b9', 190, 0.15);
  }
}

function paintSteel(p: Painter, rng: Rng): void {
  for (let r = 0; r < BAYS; r++) {
    const y = r * CELL;
    p.rect(0, y, SIZE, 38, '#8b8178', 96, 0.1);
    p.rect(0, y + 38, SIZE, 90, '#57534d', 70);
    for (let c = 0; c < BAYS; c++) {
      const v = rng.range(0.9, 1.1);
      p.rect(c * CELL + 12, y + 41, CELL - 20, 84, rgb(72 * v, 76 * v, 78 * v), 60, 1);
    }
  }
  for (let c = 0; c < BAYS; c++) {
    // The fins that stripe a sixties office tower.
    p.rect(c * CELL, 0, 9, SIZE, '#a89d92', 255, 0);
    p.rect(c * CELL + 9, 0, 3, SIZE, '#4a4540', 120, 0);
  }
}

/** Ground floors: eight shopfronts in a row, 6 m each. Words only, no brands. */
export const SHOP = { width: 48, height: SHOP_FLOOR };
const SIGNS = ['DELI', 'PIZZA', 'BOOKS', 'BAGELS', 'FLOWERS', 'DINER', 'HARDWARE', 'COFFEE'];

export function paintShops(rng: Rng, anisotropy: number): SurfaceMaps {
  const w = 2048;
  const h = 256;
  const p = new Painter(w, h, '#7c756c', 160);
  const unit = w / SIGNS.length;
  const awnings = ['#7c2f2b', '#2f5a46', '#2d4a66', '#b3862f', '#3b3b3f', '#7a4b2a', '#54617a', '#8a3d2c'];
  SIGNS.forEach((word, i) => {
    const x = i * unit;
    p.rect(x, 0, 14, h, '#9a9184', 206);
    p.rect(x + unit - 14, 0, 14, h, '#9a9184', 206);
    // Shop window and door.
    p.rect(x + 14, 86, unit - 28, h - 86, '#2a2725', 70);
    const door = i % 2 ? x + 20 : x + unit - 76;
    const glassX = i % 2 ? x + 84 : x + 20;
    p.rect(glassX, 92, unit - 104, 122, '#5a5a52', 50, 1);
    p.rect(glassX + (unit - 104) / 2 - 2, 92, 4, 122, '#4a463f', 110, 0);
    p.rect(glassX, 214, unit - 104, 42, rng.pick(['#5b4a3c', '#41504a', '#6a625a']), 120);
    p.rect(door, 92, 56, 164, '#4b443c', 90);
    p.rect(door + 7, 100, 42, 120, '#55564f', 60, 1);
    // Sign band and awning.
    p.rect(x + 14, 18, unit - 28, 40, rng.pick(['#26282b', '#2c3f38', '#4a2a26', '#e8e2d2']), 216);
    const dark = p.colour.getImageData(x + 20, 24, 1, 1).data[0] < 120;
    p.colour.fillStyle = dark ? '#f1e6c8' : '#33302b';
    p.colour.font = '700 30px "Helvetica Neue", Arial, sans-serif';
    p.colour.textAlign = 'center';
    p.colour.textBaseline = 'middle';
    p.colour.fillText(word, x + unit / 2, 39, unit - 50);
    const a = awnings[i];
    for (let s = 0; s < 12; s++) {
      const sw = (unit - 28) / 12;
      p.rect(x + 14 + s * sw, 60, sw + 0.5, 34, s % 2 && i % 3 === 0 ? '#e6dcc6' : a, 245);
    }
    p.shade(x + 14, 94, unit - 28, 26, 0.62);
  });
  p.rect(0, 0, w, 10, '#b0a797', 230);
  p.shade(0, 10, w, 10, 0.4);
  return p.finish(rng, 2.4, 0.12, 0.2, anisotropy);
}

export function paintFacade(kind: FacadeKind, anisotropy: number): SurfaceMaps {
  const rng = new Rng(kind.length * 7919 + kind.charCodeAt(0) * 31);
  const p = new Painter(SIZE, SIZE, '#b8b2a8');
  switch (kind) {
    case 'brick':
      paintBrick(p, rng);
      return p.finish(rng, 2.6, 0.16, 0.3, anisotropy);
    case 'blank':
      paintBlank(p, rng);
      return p.finish(rng, 1.6, 0.16, 0.4, anisotropy);
    case 'limestone':
      paintLimestone(p, rng);
      return p.finish(rng, 2.6, 0.08, 0.26, anisotropy);
    case 'deco':
      paintDeco(p, rng);
      return p.finish(rng, 2.8, 0.08, 0.24, anisotropy);
    case 'ribbon':
      paintRibbon(p, rng);
      return p.finish(rng, 2.4, 0.06, 0.18, anisotropy);
    case 'glass':
      paintGlass(p, rng);
      return p.finish(rng, 1.6, 0.03, 0.06, anisotropy);
    case 'steel':
      paintSteel(p, rng);
      return p.finish(rng, 3, 0.04, 0.1, anisotropy);
  }
}

// ---------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------

/** Asphalt with patches, cracks and tar seams; markings are added by callers. */
function asphalt(rng: Rng, w: number, h: number, pxPerM: number): Painter {
  const p = new Painter(w, h, '#6c6b6c', 128);
  const c = p.colour;
  for (let i = 0; i < 14; i++) {
    const v = rng.int(88, 122);
    c.fillStyle = `rgba(${v},${v},${v + 2},0.6)`;
    c.fillRect(rng.range(0, w), rng.range(0, h), rng.range(1, 5) * pxPerM, rng.range(1, 6) * pxPerM);
  }
  c.strokeStyle = 'rgba(40,40,42,0.55)';
  for (let i = 0; i < 12; i++) {
    c.lineWidth = rng.range(0.6, 2);
    c.beginPath();
    let x = rng.range(0, w);
    let y = rng.range(0, h);
    c.moveTo(x, y);
    for (let k = 0; k < 7; k++) {
      x += rng.range(-1, 1) * pxPerM * 1.4;
      y += rng.range(-1, 1.6) * pxPerM * 1.4;
      c.lineTo(x, y);
    }
    c.stroke();
  }
  return p;
}

const PAINT = 'rgba(226,224,214,0.86)';
const YELLOW = 'rgba(226,170,52,0.9)';

function crosswalk(c: Ctx, x: number, y: number, w: number, h: number, stripe: number, across: boolean): void {
  c.fillStyle = PAINT;
  const length = across ? w : h;
  for (let d = stripe * 0.6; d < length - stripe * 0.5; d += stripe * 2) {
    if (across) c.fillRect(x + d, y, stripe, h);
    else c.fillRect(x, y + d, w, stripe);
  }
}

function manhole(c: Ctx, x: number, y: number, r: number): void {
  c.fillStyle = '#3c3a38';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#726e69';
  c.lineWidth = r * 0.16;
  c.stroke();
}

/** One block of avenue: `width` metres kerb to kerb, `length` along the traffic. */
export function paintAvenue(width: number, length: number, anisotropy: number): SurfaceMaps {
  const rng = new Rng(11);
  const s = 32;
  const w = width * s;
  const h = Math.round(length * s * 0.5) * 2;
  const p = asphalt(rng, w, h, s);
  const c = p.colour;
  // Kerbside bus lane in the city's dusty red.
  c.fillStyle = 'rgba(140,62,48,0.5)';
  c.fillRect(w - 4.6 * s, 5.2 * s, 3.4 * s, h - 10.4 * s);
  c.fillStyle = PAINT;
  for (const lane of [-6.9, -3.4, 0.1, 3.5]) {
    const x = (width / 2 + lane) * s;
    for (let y = 6 * s; y < h - 6 * s; y += 9 * s) c.fillRect(x - 2.5, y, 5, 3 * s);
  }
  c.fillRect((width - 4.75) * s, 5.2 * s, 5, h - 10.4 * s);
  for (const y of [0.9 * s, h - 3.9 * s]) crosswalk(c, 0.6 * s, y, w - 1.2 * s, 3 * s, 0.6 * s, true);
  c.fillStyle = PAINT;
  c.fillRect(1 * s, 4.8 * s, w - 2 * s, 0.42 * s);
  c.fillRect(1 * s, h - 5.2 * s, w - 2 * s, 0.42 * s);
  for (let i = 0; i < 3; i++) manhole(c, rng.range(4, width - 4) * s, rng.range(9, length - 9) * s, 0.42 * s);
  return p.finish(rng, 0.8, 0.22, 0.3, anisotropy);
}

/** One block of cross street, running along the canvas's X axis. */
export function paintStreet(length: number, width: number, anisotropy: number): SurfaceMaps {
  const rng = new Rng(23);
  const s = 20;
  const w = length * s;
  const h = width * s;
  const p = asphalt(rng, w, h, s);
  const c = p.colour;
  for (const x of [0.7 * s, w - 3.7 * s]) crosswalk(c, x, 0.4 * s, 3 * s, h - 0.8 * s, 0.6 * s, false);
  c.fillStyle = PAINT;
  c.fillRect(4.6 * s, 0.6 * s, 0.4 * s, h - 1.2 * s);
  c.fillRect(w - 5 * s, 0.6 * s, 0.4 * s, h - 1.2 * s);
  for (let i = 0; i < 4; i++) manhole(c, rng.range(10, length - 10) * s, (width / 2) * s, 0.4 * s);
  return p.finish(rng, 0.8, 0.22, 0.3, anisotropy);
}

export function paintCrossing(width: number, depth: number, anisotropy: number): SurfaceMaps {
  const rng = new Rng(31);
  const s = 24;
  const p = asphalt(rng, width * s, depth * s, s);
  manhole(p.colour, 6 * s, 5 * s, 0.45 * s);
  // "Don't block the box".
  const c = p.colour;
  c.strokeStyle = YELLOW;
  c.lineWidth = 2;
  c.globalAlpha = 0.4;
  c.beginPath();
  for (let d = 0; d < width + depth; d += 2.4) {
    c.moveTo(d * s, 0);
    c.lineTo((d - depth) * s, depth * s);
    c.moveTo((d - depth) * s, 0);
    c.lineTo(d * s, depth * s);
  }
  c.stroke();
  c.globalAlpha = 1;
  return p.finish(rng, 0.8, 0.22, 0.3, anisotropy);
}

/** Concrete flags, 1.5 m square. The tile is 12 m across. */
export function paintSidewalk(anisotropy: number): SurfaceMaps {
  const rng = new Rng(41);
  const p = new Painter(512, 512, '#a7a299', 160);
  const flag = 64;
  for (let y = 0; y < 512; y += flag) {
    for (let x = 0; x < 512; x += flag) {
      const v = rng.range(156, 180);
      p.rect(x, y, flag - 1.5, flag - 1.5, rgb(v, v * 0.98, v * 0.94), 170);
      p.rect(x + flag - 1.5, y, 1.5, flag, '#6d6861', 96);
      p.rect(x, y + flag - 1.5, flag, 1.5, '#6d6861', 96);
    }
  }
  // Decades of chewing gum.
  p.colour.fillStyle = 'rgba(70,66,62,0.5)';
  for (let i = 0; i < 130; i++) {
    p.colour.beginPath();
    p.colour.arc(rng.range(0, 512), rng.range(0, 512), rng.range(0.7, 2), 0, 7);
    p.colour.fill();
  }
  return p.finish(rng, 1.4, 0.1, 0.24, anisotropy);
}

/** Dressed stone or sheet metal, for cornices, parapets and plant rooms. 4 m tile. */
export function paintStone(anisotropy: number): SurfaceMaps {
  const rng = new Rng(47);
  const p = new Painter(256, 256, '#ded9d0', 170);
  for (let x = 0; x < 256; x += 64) p.rect(x, 0, 1.5, 256, '#a39d92', 118);
  p.rect(0, 0, 256, 1.5, '#a39d92', 118);
  for (let i = 0; i < 12; i++) p.shade(rng.range(0, 240), rng.range(0, 130), rng.range(3, 14), 120, 0.08);
  return p.finish(rng, 1.4, 0.1, 0.14, anisotropy);
}

/** Tar and gravel, seen from above. The tile is 14 m across. */
export function paintRoof(anisotropy: number): SurfaceMaps {
  const rng = new Rng(53);
  const p = new Painter(512, 512, '#a9a59d', 140);
  for (let i = 0; i < 16; i++) {
    const v = rng.int(130, 190);
    p.colour.fillStyle = `rgba(${v},${v - 3},${v - 9},0.35)`;
    p.colour.fillRect(rng.range(0, 460), rng.range(0, 460), rng.range(30, 150), rng.range(30, 150));
  }
  for (let x = 0; x < 512; x += 128) p.rect(x, 0, 3, 512, 'rgba(80,76,70,0.6)', 164);
  return p.finish(rng, 1.2, 0.34, 0.4, anisotropy);
}

/** The whole park as one picture: lawns, paths and a pond. */
export function paintPark(width: number, length: number): THREE.Texture {
  const rng = new Rng(61);
  const s = 4;
  const w = Math.round(width * s);
  const h = Math.round(length * s);
  const c = canvas(w, h, '#5c6b3a');
  const blob = (x: number, y: number, rx: number, ry: number, colour: string, alpha: number) => {
    c.save();
    c.translate(x, y);
    c.scale(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${colour},${alpha})`);
    g.addColorStop(0.6, `rgba(${colour},${alpha * 0.6})`);
    g.addColorStop(1, `rgba(${colour},0)`);
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  };
  blob(w / 2, h / 2, 74 * s, 138 * s, '134,148,76', 0.95);
  for (let i = 0; i < 700; i++) {
    const colour = rng.pick(['112,126,62', '70,84,44', '140,134,72', '126,100,56']);
    blob(rng.range(0, w), rng.range(0, h), rng.range(10, 70), rng.range(10, 70), colour, 0.42);
  }
  // Fallen leaves and worn grass, as fine speckle.
  for (let i = 0; i < 16000; i++) {
    c.fillStyle = rng.pick(['rgba(60,72,36,0.35)', 'rgba(150,140,80,0.28)', 'rgba(170,112,52,0.3)']);
    c.fillRect(rng.range(0, w), rng.range(0, h), rng.range(0.6, 2.2), rng.range(0.6, 2.2));
  }
  // Paths
  c.strokeStyle = '#b7aa8f';
  c.lineCap = 'round';
  const path = (pts: number[][], width: number) => {
    c.lineWidth = width * s;
    c.beginPath();
    c.moveTo(pts[0][0] * w, pts[0][1] * h);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      c.quadraticCurveTo(pts[i][0] * w, pts[i][1] * h, mx * w, my * h);
    }
    const last = pts[pts.length - 1];
    c.lineTo(last[0] * w, last[1] * h);
    c.stroke();
  };
  path([[0, 0.02], [0.18, 0.1], [0.12, 0.3], [0.2, 0.5], [0.1, 0.72], [0.22, 0.9], [0.4, 1]], 5);
  path([[1, 0.05], [0.84, 0.14], [0.9, 0.36], [0.82, 0.56], [0.9, 0.78], [0.76, 0.92], [0.6, 1]], 5);
  path([[0, 0.3], [0.3, 0.24], [0.6, 0.28], [1, 0.22]], 3.2);
  path([[0, 0.78], [0.3, 0.8], [0.62, 0.76], [1, 0.82]], 3.2);
  // Pond
  c.fillStyle = '#4c6a74';
  c.beginPath();
  c.ellipse(w * 0.5, h * 0.12, 46 * s, 20 * s, 0.12, 0, 7);
  c.fill();
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Rippled normals for the rivers. */
export function paintWater(): THREE.Texture {
  const rng = new Rng(71);
  const n = 256;
  const a = tilingNoise(rng, n, n, 12);
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (a[y * n + ((x + 1) % n)] - a[y * n + ((x + n - 1) % n)]) * 5;
      const dy = (a[((y + 1) % n) * n + x] - a[((y + n - 1) % n) * n + x]) * 5;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * n + x) * 4;
      data[o] = (-dx / len) * 127 + 128;
      data[o + 1] = (-dy / len) * 127 + 128;
      data[o + 2] = (1 / len) * 127 + 128;
      data[o + 3] = 255;
    }
  }
  return dataTexture(data, n, n, false, 8);
}

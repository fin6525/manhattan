import * as THREE from 'three';
import { Skin } from '../cars/model';
import type { Rgb } from '../cars/model';
import { ShadeMaps, cityLit } from './atmosphere';
import { CityPlan, PAD, PAD_STEPS, Pad } from './layout';
import { Rng } from './rng';

/** Landing pads: a painted deck on a steel frame, with lights round the edge, steps and a windsock. */

const STEEL: Rgb = [0.3, 0.31, 0.32];
const DARK: Rgb = [0.09, 0.095, 0.1];
const PALE: Rgb = [0.62, 0.62, 0.59];
const YELLOW: Rgb = [0.75, 0.48, 0.06];
const RED: Rgb = [0.6, 0.09, 0.05];
const GREEN: Rgb = [1.5, 3, 1.4];
const LAMPS_PER_SIDE = 4;

/** Pixels per metre of the paint on the deck. */
const FINE = 80;

function deckPaint(anisotropy: number): THREE.CanvasTexture {
  const size = Math.round(PAD * 2 * FINE);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  const rng = new Rng(41);
  c.fillStyle = '#5d6664';
  c.fillRect(0, 0, size, size);
  // Panels, each a little different.
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const v = rng.range(-9, 9);
      c.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v) / 130})`;
      c.fillRect((i * size) / 4, (j * size) / 4, size / 4, size / 4);
    }
  }
  for (let i = 0; i < 5200; i++) {
    c.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    c.fillRect(rng.range(0, size), rng.range(0, size), rng.range(1, 3), rng.range(1, 3));
  }
  c.translate(size / 2, size / 2);
  const m = FINE;
  const ring = (r: number, w: number, colour: string) => {
    c.strokeStyle = colour;
    c.lineWidth = w * m;
    c.beginPath();
    c.arc(0, 0, r * m, 0, Math.PI * 2);
    c.stroke();
  };
  const white = '#dcdad0';
  // Yellow border, white circle, and the letter.
  c.strokeStyle = '#c9942c';
  c.lineWidth = 0.22 * m;
  c.strokeRect((-PAD + 0.45) * m, (-PAD + 0.45) * m, (PAD - 0.45) * 2 * m, (PAD - 0.45) * 2 * m);
  c.fillStyle = 'rgba(28,74,66,0.55)';
  c.beginPath();
  c.arc(0, 0, 4.9 * m, 0, Math.PI * 2);
  c.fill();
  ring(4.9, 0.3, white);
  c.fillStyle = white;
  const [half, tall, bar] = [1.25, 1.95, 0.56];
  c.fillRect(-half * m, -tall * m, bar * m, tall * 2 * m);
  c.fillRect((half - bar) * m, -tall * m, bar * m, tall * 2 * m);
  c.fillRect(-half * m, (-bar / 2) * m, half * 2 * m, bar * m);
  // Which way to face.
  c.beginPath();
  c.moveTo(0, 5.75 * m);
  c.lineTo(-0.42 * m, 5.2 * m);
  c.lineTo(0.42 * m, 5.2 * m);
  c.fill();
  // Scuffs from the skids, and oil.
  c.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 26; i++) {
    const x = (rng.chance(0.5) ? 1 : -1) * rng.range(0.8, 1.15) * m;
    c.strokeStyle = `rgba(46,44,42,${rng.range(0.1, 0.3)})`;
    c.lineWidth = rng.range(2, 6);
    const z = rng.range(-1.6, 0.4) * m;
    c.beginPath();
    c.moveTo(x, z);
    c.lineTo(x + rng.range(-12, 12), z + rng.range(0.4, 1.6) * m);
    c.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const [x, y, r] = [rng.range(-5, 5) * m, rng.range(-5, 5) * m, rng.range(0.15, 0.8) * m];
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(60,56,52,0.4)');
    g.addColorStop(1, 'rgba(60,56,52,0)');
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Bolted seams.
  c.globalCompositeOperation = 'source-over';
  c.strokeStyle = 'rgba(20,24,24,0.35)';
  c.lineWidth = 1.5;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.moveTo((i * size) / 4, -size / 2);
    c.lineTo((i * size) / 4, size / 2);
    c.moveTo(-size / 2, (i * size) / 4);
    c.lineTo(size / 2, (i * size) / 4);
    c.stroke();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** From a pad's own frame to the city's. */
function place(p: Pad, x: number, z: number): [number, number] {
  const [s, c] = [Math.sin(p.turn), Math.cos(p.turn)];
  return [p.x + x * c + z * s, p.z - x * s + z * c];
}

/** The lamps round the edge, in the pad's own frame. */
function edge(): [number, number][] {
  const out: [number, number][] = [];
  const at = PAD - 0.18;
  for (let i = 0; i < LAMPS_PER_SIDE; i++) {
    const t = -at + (i / LAMPS_PER_SIDE) * at * 2;
    out.push([t, -at], [at, t], [-t, at], [-at, -t]);
  }
  return out;
}

const MAST = { x: PAD - 0.35, z: PAD - 0.35, up: 3.4 };

/** What glows on the pads at night: a place, a size and a colour each. */
export function padLights(plan: CityPlan): { at: [number, number, number, number]; tint: [number, number, number] }[] {
  return plan.pads.flatMap((p) => [
    ...edge().map(([x, z]) => {
      const [wx, wz] = place(p, x, z);
      return { at: [wx, p.y + 0.12, wz, 0.42] as [number, number, number, number], tint: [0.12, 0.85, 0.32] as [number, number, number] };
    }),
    { at: [...place(p, MAST.x, MAST.z).flatMap((v, i) => (i ? [p.y + MAST.up + 0.1, v] : [v])), 0.8] as [number, number, number, number], tint: [0.95, 0.09, 0.04] as [number, number, number] },
  ]);
}

export function buildPads(plan: CityPlan, maps: ShadeMaps, anisotropy: number): THREE.Group {
  const group = new THREE.Group();
  const frame = new Skin();
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  const tube = (r: number, h: number, r1 = r, n = 8) => new THREE.CylinderGeometry(r1, r, h, n);
  for (const p of plan.pads) {
    const base = pos.length / 3;
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const [wx, wz] = place(p, x * PAD, z * PAD);
      pos.push(wx, p.y + 0.004, wz);
      uv.push((x + 1) / 2, (1 - z) / 2);
    }
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2);

    const put = (g: THREE.BufferGeometry, c: Rgb, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      // First as it stands in the pad's frame, then out into the city.
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
      frame.add(g, c, p.x, p.y, p.z, 0, p.turn, 0);
    };
    const deep = p.y - p.roof;
    put(box(PAD * 2, 0.24, PAD * 2), PALE, 0, -0.121, 0);
    put(box(PAD * 2 - 0.5, deep, PAD * 2 - 0.5), DARK, 0, -deep / 2 - 0.02, 0);
    for (let i = 0; i <= 6; i++) {
      const t = -PAD + 0.12 + (i / 6) * (PAD - 0.12) * 2;
      for (const s of [-1, 1]) {
        put(box(0.16, deep - 0.24, 0.16), STEEL, t, -0.24 - (deep - 0.24) / 2, s * (PAD - 0.1));
        put(box(0.16, deep - 0.24, 0.16), STEEL, s * (PAD - 0.1), -0.24 - (deep - 0.24) / 2, t);
      }
    }
    for (const [x, z] of edge()) {
      put(tube(0.1, 0.05, 0.085, 10), DARK, x, 0.025, z);
      put(new THREE.SphereGeometry(0.065, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), GREEN, x, 0.05, z);
    }
    // Steps on the side where the pilot gets in.
    PAD_STEPS.forEach(([out, low], i) => {
      const x = -PAD - out + 0.2;
      put(box(0.44, 0.06, 2.4), PALE, x, -deep * low - 0.03, 0);
      put(box(0.05, 0.02, 2.4), YELLOW, x - 0.2, -deep * low + 0.004, 0);
      for (const z of [-1.1, 1.1]) put(box(0.36, deep * (1 - low) - 0.06, 0.08), DARK, x, -deep + (deep * (1 - low) - 0.06) / 2, z);
      if (i) return;
      for (const z of [-1.25, 1.25]) {
        put(tube(0.028, 1.02), YELLOW, -PAD + 0.12, 0.5, z);
        put(tube(0.028, 1.02 + deep * 0.66), YELLOW, -PAD - 0.74, 0.5 - deep * 0.85, z);
        put(tube(0.028, 1.12), YELLOW, -PAD - 0.31, 0.72, z, 0, 0, -0.92);
      }
    });
    // Windsock on a mast, with a red light on top.
    put(tube(0.05, MAST.up, 0.035), PALE, MAST.x, MAST.up / 2, MAST.z);
    put(new THREE.SphereGeometry(0.075, 10, 8), [2.6, 0.14, 0.08], MAST.x, MAST.up + 0.07, MAST.z);
    let [sx, sy] = [MAST.x + 0.14, MAST.up - 0.18];
    for (let i = 0; i < 5; i++) {
      const [r0, r1] = [0.24 - i * 0.026, 0.24 - (i + 1) * 0.026];
      const down = 0.16 + i * 0.09;
      put(tube(r0, 0.36, r1, 12), i % 2 ? [0.78, 0.76, 0.7] : [0.85, 0.24, 0.04], sx + Math.cos(down) * 0.18, sy - Math.sin(down) * 0.18, MAST.z, 0, 0, -Math.PI / 2 - down);
      sx += Math.cos(down) * 0.36;
      sy -= Math.sin(down) * 0.36;
    }
    // Fire box.
    put(box(0.5, 0.62, 0.3), RED, PAD - 0.4, 0.31, -PAD + 0.32);
    put(box(0.36, 0.3, 0.02), [0.7, 0.7, 0.68], PAD - 0.4, 0.38, -PAD + 0.48);
  }

  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  top.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  top.setIndex(idx);
  // At night the deck is floodlit, or nobody would find it.
  const deck = new THREE.Mesh(top, cityLit(new THREE.MeshStandardMaterial({ map: deckPaint(anisotropy), roughness: 0.85, metalness: 0 }), maps, 'pad-deck', {
    detail: 'totalEmissiveRadiance += diffuseColor.rgb * vec3(0.42, 0.38, 0.3) * cityNight;',
  }));
  const steel = new THREE.Mesh(frame.build(), cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide }), maps, 'pad-frame', {
    detail: 'totalEmissiveRadiance += max(vColor.rgb - 1.4, 0.0) * (0.25 + 2.2 * cityNight);',
  }));
  for (const m of [deck, steel]) {
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  steel.castShadow = true;
  return group;
}

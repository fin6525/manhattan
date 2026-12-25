import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ShadeMaps, cityLit } from '../city/atmosphere';

/**
 * The rocket launcher and its rockets: a home-made looking thing of steel tube,
 * painted panels and wooden grips. The tube points along +Z, and the origin is
 * where it rests on the shoulder.
 */

type Rgb = readonly [number, number, number];

const STEEL: Rgb = [0.13, 0.14, 0.15];
const PAINT: Rgb = [0.11, 0.2, 0.21];
const BAND: Rgb = [0.85, 0.36, 0.05];
const WOOD: Rgb = [0.3, 0.16, 0.08];
const PALE: Rgb = [0.72, 0.7, 0.64];

/** Where the hands go and where rockets leave, along the tube. */
export const GRIP = new THREE.Vector3(0, -0.15, 0.2);
export const FORE_GRIP = new THREE.Vector3(0.02, -0.13, 0.46);
export const MUZZLE = 0.74;
const BORE = 0.052;

function paint(g: THREE.BufferGeometry, c: Rgb): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.attributes.position.count;
  out.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => c[i % 3]), 3));
  out.deleteAttribute('uv');
  return out;
}

/** A shape turned on a lathe: radius against distance along the tube. */
const turned = (points: [r: number, z: number][], c: Rgb, sides = 18) =>
  paint(new THREE.LatheGeometry(points.map(([r, z]) => new THREE.Vector2(r, z)), sides).rotateX(Math.PI / 2), c);
const block = (w: number, h: number, d: number, x: number, y: number, z: number, c: Rgb, tilt = 0) => paint(new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z), c);

function rocketParts(z: number): THREE.BufferGeometry[] {
  const parts = [
    // Nose, waist and motor.
    turned([[0.001, 0.34], [0.02, 0.325], [0.044, 0.25], [0.05, 0.2], [0.05, 0.14], [0.034, 0.08]], BAND),
    turned([[0.0345, 0.081], [0.034, -0.22], [0.026, -0.25], [0.001, -0.25]], PALE),
    turned([[0.0355, -0.02], [0.0355, 0.02]], BAND),
  ];
  for (let i = 0; i < 4; i++) parts.push(paint(new THREE.BoxGeometry(0.006, 0.07, 0.12).translate(0, 0.052, -0.19).rotateZ((i * Math.PI) / 2 + Math.PI / 4), STEEL));
  return parts.map((g) => g.translate(0, 0, z));
}

export function rocketModel(): THREE.BufferGeometry {
  return mergeGeometries(rocketParts(0))!;
}

function tube(): THREE.BufferGeometry {
  const r = 0.062;
  const parts = [
    turned([[BORE, -0.42], [BORE, MUZZLE], [r + 0.012, MUZZLE], [r + 0.012, MUZZLE - 0.05], [r, MUZZLE - 0.055], [r, -0.3], [r + 0.004, -0.31], [0.096, -0.44], [0.1, -0.47], [0.09, -0.47], [BORE, -0.36]], STEEL),
    turned([[r + 0.004, 0.02], [r + 0.006, 0.03], [r + 0.006, 0.36], [r + 0.004, 0.37]], PAINT),
    turned([[r + 0.008, 0.31], [r + 0.008, 0.34]], BAND),
    turned([[r + 0.008, 0.05], [r + 0.008, 0.06]], BAND),
    // Shoulder pad, two grips, the trigger guard and a wooden heat guard.
    block(0.1, 0.035, 0.2, 0, -r - 0.012, -0.05, [0.05, 0.05, 0.055]),
    block(0.036, 0.15, 0.048, GRIP.x, GRIP.y, GRIP.z - 0.012, WOOD, 0.22),
    block(0.012, 0.012, 0.1, 0, -0.125, 0.26, STEEL),
    block(0.034, 0.13, 0.042, FORE_GRIP.x - 0.02, FORE_GRIP.y, FORE_GRIP.z, WOOD, -0.1),
    turned([[r + 0.012, -0.24], [r + 0.017, -0.23], [r + 0.017, -0.1], [r + 0.012, -0.09]], WOOD, 14),
    // Sling.
    block(0.016, 0.012, 0.62, -0.02, -r - 0.004, 0.06, WOOD),
  ];
  return mergeGeometries(parts)!;
}

/** A little box to look through, on a stalk to the left of the tube. */
function sight(): THREE.BufferGeometry {
  const r = 0.062;
  return mergeGeometries([
    block(0.012, 0.06, 0.05, 0.03, r + 0.03, 0.2, STEEL),
    block(0.05, 0.05, 0.13, 0.045, r + 0.075, 0.2, STEEL),
    block(0.036, 0.036, 0.006, 0.045, r + 0.077, 0.133, [0.12, 0.3, 0.34]),
  ])!;
}

export class LauncherModel {
  readonly object = new THREE.Group();
  /** The one in the tube, gone for a moment after each shot. */
  readonly loaded: THREE.Mesh;
  /** In first person it would only be a box in the way. */
  readonly sight: THREE.Mesh;

  constructor(maps: ShadeMaps) {
    const material = cityLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.25, side: THREE.DoubleSide }), maps, 'cloth');
    const body = new THREE.Mesh(tube(), material);
    this.loaded = new THREE.Mesh(mergeGeometries(rocketParts(MUZZLE - 0.16))!, material);
    this.sight = new THREE.Mesh(sight(), material);
    for (const m of [body, this.loaded, this.sight]) {
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      this.object.add(m);
    }
  }
}

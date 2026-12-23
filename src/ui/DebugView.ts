import * as THREE from 'three';
import { PlayerController } from '../player/PlayerController';

const MAX = 400;

/**
 * Shows what the web search is thinking. Dots are the wall points it scored,
 * dark red (poor) to green (good). The cross is the ideal spot it was aiming
 * for. While swinging, the lines join player, real anchor and solver pivot.
 */
export class DebugView {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly lines: THREE.LineSegments;
  private readonly colour = new THREE.Color();

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, depthTest: false, fog: false, toneMapped: false }));
    const l = new THREE.BufferGeometry();
    l.setAttribute('position', new THREE.BufferAttribute(new Float32Array(10 * 3), 3));
    this.lines = new THREE.LineSegments(l, new THREE.LineBasicMaterial({ color: 0x5ad1ff, depthTest: false, fog: false, toneMapped: false }));
    this.points.frustumCulled = this.lines.frustumCulled = false;
    this.points.renderOrder = this.lines.renderOrder = 20;
    this.group.add(this.points, this.lines);
    this.group.visible = false;
  }

  update(on: boolean, p: PlayerController): void {
    this.group.visible = on;
    if (!on) return;
    const pos = this.points.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.points.geometry.attributes.color as THREE.BufferAttribute;
    const list = p.finder.candidates;
    const n = Math.min(MAX, p.finder.count);
    let best = 0.05;
    for (let i = 0; i < n; i++) best = Math.max(best, list[i].score);
    for (let i = 0; i < n; i++) {
      const c = list[i];
      pos.setXYZ(i, c.x, c.y, c.z);
      this.colour.setHSL(0.34 * (c.score / best), 0.9, 0.35 + 0.2 * (c.score / best));
      col.setXYZ(i, this.colour.r, this.colour.g, this.colour.b);
    }
    this.points.geometry.setDrawRange(0, n);
    pos.needsUpdate = col.needsUpdate = true;

    const line = this.lines.geometry.attributes.position as THREE.BufferAttribute;
    const i = p.finder.ideal;
    line.setXYZ(0, i.x - 1.5, i.y, i.z);
    line.setXYZ(1, i.x + 1.5, i.y, i.z);
    line.setXYZ(2, i.x, i.y - 1.5, i.z);
    line.setXYZ(3, i.x, i.y + 1.5, i.z);
    line.setXYZ(4, i.x, i.y, i.z - 1.5);
    line.setXYZ(5, i.x, i.y, i.z + 1.5);
    const { pivot, anchor, active } = p.rope;
    line.setXYZ(6, p.pos.x, p.pos.y, p.pos.z);
    line.setXYZ(7, pivot.x, pivot.y, pivot.z);
    line.setXYZ(8, pivot.x, pivot.y, pivot.z);
    line.setXYZ(9, anchor.x, anchor.y, anchor.z);
    this.lines.geometry.setDrawRange(0, active ? 10 : 6);
    line.needsUpdate = true;
  }
}

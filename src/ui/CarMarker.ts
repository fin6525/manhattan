import * as THREE from 'three';
import { damp } from '../physics/math';

/** Four corner brackets round the car that a web would reach. Faces the camera. */
export class CarMarker {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0xffb02e, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  });
  private readonly corners: THREE.Mesh[] = [];
  private readonly at = new THREE.Vector3();
  private shown = 0;
  private pop = 1;

  constructor() {
    const g = new THREE.BufferGeometry();
    const [a, w] = [1, 0.17];
    // An L in the top right corner of a unit square.
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, a, 0, a, a, 0, a, a - w, 0, 0, a - w, 0, a - w, a - w, 0, a, a - w, 0, a, 0, 0, a - w, 0, 0], 3));
    g.setIndex([0, 3, 2, 0, 2, 1, 4, 7, 6, 4, 6, 5]);
    for (const [x, y] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const m = new THREE.Mesh(g, this.material);
      m.scale.set(x, y, 1);
      m.renderOrder = 9;
      this.corners.push(m);
      this.group.add(m);
    }
    this.group.visible = false;
  }

  update(dt: number, target: THREE.Vector3 | null, eye: THREE.PerspectiveCamera, size = 1.5): void {
    this.shown += ((target ? 1 : 0) - this.shown) * damp(target ? 14 : 10, dt);
    this.group.visible = this.shown > 0.02;
    if (!this.group.visible) return;
    if (target) {
      if (target.distanceTo(this.at) > 6) this.pop = 1.5;
      this.at.copy(target);
    }
    this.pop += (1 - this.pop) * damp(11, dt);
    this.group.position.copy(this.at);
    this.group.quaternion.copy(eye.quaternion);
    const d = this.at.distanceTo(eye.position);
    const pixel = Math.tan((eye.fov * Math.PI) / 360);
    // As big as the car, but never too small to see.
    const half = Math.max(size, d * pixel * 0.035) * this.pop;
    const arm = Math.min(half * 0.36, d * pixel * 0.028);
    this.corners.forEach((m, i) => {
      const [x, y] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i];
      m.scale.set(x * arm, y * arm, 1);
      m.position.set(x * (half * 1.25 - arm), y * (half * 0.72 - arm), 0);
    });
    this.material.opacity = 0.92 * this.shown;
  }
}

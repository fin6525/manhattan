import * as THREE from 'three';
import { damp } from '../physics/math';
import { PlayerController } from '../player/PlayerController';

/**
 * Marks where Space would send a web: a ring lying on the wall for a swing, a
 * diamond facing you for a roof edge to zip to. Holds a steady size on screen.
 */
export class Reticle {
  readonly group = new THREE.Group();
  private readonly ring = new THREE.Group();
  private readonly diamond: THREE.Mesh;
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false, toneMapped: false,
  });
  private readonly at = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private pop = 1;
  private shown = 0;
  private kind: PlayerController['targetKind'] = 'none';

  constructor() {
    this.ring.add(new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), this.material));
    this.ring.add(new THREE.Mesh(new THREE.CircleGeometry(0.17, 20), this.material));
    this.diamond = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 4, 1), this.material);
    this.group.add(this.ring, this.diamond);
    this.group.visible = false;
  }

  update(dt: number, p: PlayerController, eye: THREE.Vector3): void {
    const active = p.targetKind !== 'none';
    this.shown += ((active ? 1 : 0) - this.shown) * damp(active ? 16 : 12, dt);
    this.group.visible = this.shown > 0.02;
    if (!this.group.visible) return;

    if (active) {
      // Glide along a wall; jump, with a small pop, to a different one.
      this.look.copy(p.target.point).addScaledVector(p.target.normal, 0.12);
      if (this.look.distanceTo(this.at) > 14 || this.kind !== p.targetKind) {
        this.at.copy(this.look);
        this.pop = 1.7;
      } else {
        this.at.lerp(this.look, damp(20, dt));
      }
      this.kind = p.targetKind;
      this.ring.visible = this.kind === 'swing';
      this.diamond.visible = this.kind === 'ledge';
      this.group.position.copy(this.at);
      if (this.kind === 'swing') this.group.lookAt(this.look.copy(this.at).add(p.target.normal));
      else this.group.lookAt(eye);
    }
    this.pop += (1 - this.pop) * damp(12, dt);
    this.group.scale.setScalar(Math.max(0.35, this.at.distanceTo(eye) * 0.0165) * this.pop);
    this.material.opacity = 0.82 * this.shown;
  }
}

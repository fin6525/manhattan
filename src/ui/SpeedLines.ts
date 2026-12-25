import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../physics/math';
import { PlayerController } from '../player/PlayerController';

/**
 * Air rushing past at speed: fine streaks around the edge of the picture that
 * stream away from the point you are flying towards. Only in the air, so that
 * the ground feels slow and a good swing feels fast.
 */
export class SpeedLines {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly heading = new THREE.Vector3();
  private readonly centre = new THREE.Vector2();
  private run = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: { strength: { value: 0 }, run: { value: 0 }, centre: { value: this.centre }, wide: { value: 1 } },
        vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: /* glsl */ `
          varying vec2 vAt;
          uniform float strength;
          uniform float run;
          uniform float wide;
          uniform vec2 centre;
          float hash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
          // One ring of streaks: each slot around the circle has its own length, pace and moment.
          float streaks(float turn, float r, float slots, float seed) {
            float x = turn * slots;
            float id = floor(x);
            float a = hash(id + seed);
            float b = hash(id * 1.7 + seed + 40.0);
            if (a < 1.0 - 0.62 * strength) return 0.0;
            float head = fract(run * (0.8 + 0.9 * b) + a * 7.0) * 2.1;
            float trail = 0.22 + 0.5 * b * strength;
            float along = smoothstep(head - trail, head, r) * smoothstep(head + 0.03, head, r);
            // Thinner towards the middle, like something seen end on.
            float across = abs(fract(x) - 0.5) * 2.0;
            float width = 0.10 + 0.32 * smoothstep(0.4, 1.5, r) * (0.4 + 0.6 * a);
            return along * smoothstep(width, width * 0.25, across) * (0.4 + 0.6 * b);
          }
          void main() {
            vec2 at = vec2(vAt.x * wide, vAt.y) - centre;
            float turn = atan(at.y, at.x) / 6.2831853 + 0.5;
            float r = length(at) / length(vec2(wide, 1.0)) * 1.42;
            // The middle stays clear, more so the slower you go.
            float edge = length(vec2(vAt.x, vAt.y) * vec2(0.86, 0.94));
            float mask = smoothstep(lerpTo(0.86, 0.52), 1.18, edge);
            float s = streaks(turn, r, 170.0, 3.0) + 0.75 * streaks(turn, r, 290.0, 17.0) + 0.6 * streaks(turn, r, 90.0, 31.0);
            float a = clamp(s, 0.0, 1.0) * mask * (0.35 + 0.65 * strength) * 0.92;
            // A breath of haze right at the rim holds them together.
            a += smoothstep(0.92, 1.3, edge) * strength * strength * 0.07;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vec3(0.94, 0.97, 1.0), a);
          }`.replace('lerpTo(0.86, 0.52)', 'mix(0.8, 0.44, strength)'),
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
  }

  update(dt: number, p: PlayerController, camera: THREE.PerspectiveCamera): void {
    const u = this.mesh.material.uniforms;
    const speed = p.speed;
    const flying = p.state === 'SWING' || p.state === 'ZIP' || p.state === 'AIR';
    const goal = flying ? smoothstep(speed, 17, 52) * (this.calm.matches ? 0.35 : 1) : 0;
    u.strength.value += (goal - u.strength.value) * damp(goal > u.strength.value ? 5 : 7, dt);
    this.mesh.visible = u.strength.value > 0.02;
    if (!this.mesh.visible) return;
    this.run = (this.run + dt * (0.5 + speed * 0.034)) % 1000;
    u.run.value = this.run;
    u.wide.value = camera.aspect;
    // They stream from where the player is heading, as far as that is in the picture.
    this.heading.copy(p.vel).normalize().transformDirection(camera.matrixWorldInverse);
    const ahead = -this.heading.z;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const [x, y] = ahead > 0.25 ? [this.heading.x / ahead / t, this.heading.y / ahead / t] : [0, 0];
    const ease = damp(4, dt);
    this.centre.x += (clamp(x, -0.45, 0.45) - this.centre.x) * ease;
    this.centre.y += (clamp(y, -0.4, 0.4) - this.centre.y) * ease;
  }
}

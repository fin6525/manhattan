import * as THREE from 'three';
import { LIGHT } from './daylight';
import { Spot } from './layout';

const PUFFS = 9;

/**
 * Steam from the street, as every film set in this city has it. Each vent is a
 * handful of soft discs that rise, spread and fade in a loop, moved entirely by
 * the vertex shader.
 */
export class Steam {
  readonly mesh: THREE.Mesh;
  private readonly time = { value: 0 };

  constructor(vents: Spot[]) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    const base = new Float32Array(vents.length * PUFFS * 4);
    const seed = new Float32Array(vents.length * PUFFS * 2);
    vents.forEach((v, i) => {
      for (let k = 0; k < PUFFS; k++) {
        const n = i * PUFFS + k;
        base.set([v.x, v.y, v.z, v.scale], n * 4);
        seed.set([k / PUFFS + v.hue, (v.hue * 57 + k * 0.618) % 1], n * 2);
      }
    });
    g.setAttribute('base', new THREE.InstancedBufferAttribute(base, 4));
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 2));
    g.instanceCount = vents.length * PUFFS;

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...LIGHT, time: this.time },
      vertexShader: /* glsl */ `
        attribute vec4 base;
        attribute vec2 seed;
        uniform float time;
        varying vec2 vAt;
        varying float vFade;
        #include <fog_pars_vertex>
        void main() {
          float life = fract(time * 0.16 + seed.x);
          float spread = mix(0.8, 4.8, sqrt(life)) * base.w;
          vec3 p = base.xyz;
          p.y += life * 9.0 * base.w;
          // The breeze takes it once it is clear of the road.
          p.x += life * life * 2.6 + sin(time * 0.7 + seed.y * 40.0) * 0.35 * life;
          p.z += (seed.y - 0.5) * 1.3 * life;
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          float turn = seed.y * 6.28 + time * (seed.y - 0.5) * 0.6;
          vec2 c = position.xy * spread;
          mvPosition.xy += vec2(c.x * cos(turn) - c.y * sin(turn), c.x * sin(turn) + c.y * cos(turn));
          gl_Position = projectionMatrix * mvPosition;
          vAt = position.xy * 2.0;
          // Fades in, out, and away when the camera is right inside it.
          vFade = smoothstep(0.0, 0.12, life) * (1.0 - life) * smoothstep(3.0, 9.0, -mvPosition.z);
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        varying float vFade;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float r = dot(vAt, vAt);
          float wisps = 0.72 + 0.28 * sin(vAt.x * 5.0 + vAt.y * 3.0) * sin(vAt.y * 6.0 - vAt.x * 2.0);
          float a = smoothstep(1.0, 0.0, r) * wisps * vFade * 0.55;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(0.52, 0.52, 0.56) * cityAir + vec3(0.13, 0.095, 0.06) * cityNight, a);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, citySky(normalize(vToPoint)), cityFog(vToPoint));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    material.defines = { USE_FOG: '' };
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  update(time: number): void {
    this.time.value = time;
  }
}

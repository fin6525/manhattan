import * as THREE from 'three';
import { PHONE } from '../device';
import { HOME, LAMPS, PANE, WINDOWS } from './home';
import { CityPlan, LAND } from './layout';

/**
 * Light and air. Three ideas do most of the work:
 *
 * 1. One GLSL function, `citySky(direction)`, colours the sky, the fog and the
 *    reflections. Far buildings therefore fade into exactly the sky behind them.
 * 2. The city never moves and never overhangs, so its sun shadows can be worked
 *    out once at load: for every square metre of ground, the height above which
 *    you are in sunlight. One texture lookup then replaces city-wide shadow maps.
 * 3. A blurred copy of the roof heights says how deep in a canyon a point is,
 *    which darkens the streets the way real ones are dark.
 */

/**
 * Horizontally the sun sits two steps west for every step south. Whole-number
 * steps let the shadow sweep below walk from texel to texel without blurring.
 */
const SUN_STEP_X = -2;
const SUN_STEP_Z = 1;
const SUN_SLOPE = 0.46;
const SUN_FLAT = Math.hypot(SUN_STEP_X, SUN_STEP_Z);

export const SUN_DIRECTION = new THREE.Vector3(SUN_STEP_X / SUN_FLAT, SUN_SLOPE, SUN_STEP_Z / SUN_FLAT).normalize();

const vec3 = (v: THREE.Vector3) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

export const SKY_GLSL = /* glsl */ `
const vec3 CITY_SUN = ${vec3(SUN_DIRECTION)};

vec3 citySky(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  float side = dot(normalize(d.xz + vec2(1e-5)), normalize(CITY_SUN.xz)) * 0.5 + 0.5;
  vec3 horizon = mix(vec3(0.40, 0.49, 0.64), vec3(1.20, 0.70, 0.35), pow(side, 2.4));
  vec3 middle = mix(vec3(0.27, 0.43, 0.70), vec3(0.74, 0.62, 0.52), side * side * side);
  vec3 zenith = vec3(0.09, 0.22, 0.50);
  vec3 c = mix(horizon, middle, smoothstep(0.0, 0.24, up));
  c = mix(c, zenith, smoothstep(0.10, 0.90, up));
  float glow = max(dot(d, CITY_SUN), 0.0);
  c += vec3(1.0, 0.56, 0.22) * (0.36 * pow(glow, 6.0) + 0.7 * pow(glow, 40.0) + 1.6 * pow(glow, 420.0));
  return c;
}
`;

const FOG_GLSL = /* glsl */ `
// Fog that thins out with height, integrated along the view ray.
float cityFog(vec3 toPoint) {
  const float density = 0.00074;
  const float falloff = 0.0045;
  float dist = length(toPoint);
  float dy = toPoint.y * falloff;
  float path = abs(dy) < 1e-3 ? 1.0 : (1.0 - exp(-dy)) / dy;
  float base = exp(-max(cameraPosition.y, 0.0) * falloff);
  float sunward = max(dot(toPoint / dist, CITY_SUN), 0.0);
  float amount = density * (1.0 + 1.0 * sunward * sunward) * base * dist * path;
  return 1.0 - exp(-amount);
}
`;

/** For hand-written shaders: put this after `gl_FragColor` is set. */
export const FOG_USE = 'gl_FragColor.rgb = mix(gl_FragColor.rgb, citySky(normalize(vToPoint)), cityFog(vToPoint));';

/**
 * Swaps Three's distance fog for ours, in every built-in material at once.
 * Fog is mixed in before tone mapping, so bright haze glows instead of greying.
 * Must run before any material is compiled.
 */
export function installFog(): void {
  const C = THREE.ShaderChunk as Record<string, string>;
  C.fog_pars_vertex = `#ifdef USE_FOG\n  varying vec3 vToPoint;\n#endif`;
  C.fog_vertex = `#ifdef USE_FOG\n  vToPoint = mvPosition.xyz * mat3(viewMatrix);\n#endif`;
  C.fog_pars_fragment = `#ifdef USE_FOG\n  varying vec3 vToPoint;\n${SKY_GLSL}\n${FOG_GLSL}\n#endif`;
  C.fog_fragment = '';
  C.opaque_fragment += /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, citySky(normalize(vToPoint)), cityFog(vToPoint));
#endif
`;
}

// ---------------------------------------------------------------------------
// Baked sun shadows and canyon shade
// ---------------------------------------------------------------------------

const TEXEL = 1;
const AO_TEXEL = 8;

export interface ShadeMaps {
  /** R: height above which the sun is visible. G: distance to what blocks it. B: roof height. */
  sun: THREE.DataTexture;
  /** Average roof height of the surroundings. */
  canyon: THREE.DataTexture;
  rect: THREE.Vector4;
}

export function bakeShade(plan: CityPlan): ShadeMaps {
  const w = Math.ceil((LAND.x1 - LAND.x0) / TEXEL);
  const h = Math.ceil((LAND.z1 - LAND.z0) / TEXEL);
  const roof = new Float32Array(w * h);
  for (const b of plan.buildings) {
    for (const t of b.tiers) {
      const x0 = Math.max(0, Math.round((t.x0 - LAND.x0) / TEXEL));
      const x1 = Math.min(w, Math.round((t.x1 - LAND.x0) / TEXEL));
      const z0 = Math.max(0, Math.round((t.z0 - LAND.z0) / TEXEL));
      const z1 = Math.min(h, Math.round((t.z1 - LAND.z0) / TEXEL));
      for (let z = z0; z < z1; z++) roof.fill(t.y1, z * w + x0, z * w + x1);
    }
  }

  // Sweep away from the sun. Each texel asks its neighbour one step sunward how
  // high the shadow edge is there, and lowers that by the slope of the light.
  const step = SUN_FLAT * TEXEL;
  const drop = step * SUN_SLOPE;
  const edge = new Float32Array(w * h);
  const gap = new Float32Array(w * h);
  const out = new Uint16Array(w * h * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let x = 0; x < w; x++) {
    for (let z = 0; z < h; z++) {
      const i = z * w + x;
      const sx = x + SUN_STEP_X;
      const sz = z + SUN_STEP_Z;
      let height = -50;
      let dist = 200;
      if (sx >= 0 && sz < h) {
        const s = sz * w + sx;
        height = edge[s] - drop;
        dist = gap[s] + step;
      }
      out[i * 4] = half(Math.max(-50, height));
      out[i * 4 + 1] = half(Math.min(dist, 600));
      out[i * 4 + 2] = half(roof[i]);
      if (roof[i] >= height) {
        edge[i] = roof[i];
        gap[i] = 0;
      } else {
        edge[i] = height;
        gap[i] = dist;
      }
    }
  }
  const sun = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  sun.minFilter = sun.magFilter = THREE.LinearFilter;
  sun.needsUpdate = true;

  // Average roof height on a coarse grid, then three box blurs.
  const cw = Math.ceil(w / AO_TEXEL);
  const ch = Math.ceil(h / AO_TEXEL);
  let avg = new Float32Array(cw * ch);
  for (let z = 0; z < ch; z++) {
    for (let x = 0; x < cw; x++) {
      let sum = 0;
      let n = 0;
      for (let k = 0; k < AO_TEXEL; k += 2) {
        for (let j = 0; j < AO_TEXEL; j += 2) {
          const px = x * AO_TEXEL + j;
          const pz = z * AO_TEXEL + k;
          if (px >= w || pz >= h) continue;
          sum += Math.min(roof[pz * w + px], 130);
          n++;
        }
      }
      avg[z * cw + x] = n ? sum / n : 0;
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(cw * ch);
    for (let z = 0; z < ch; z++) {
      for (let x = 0; x < cw; x++) {
        let sum = 0;
        for (let k = -2; k <= 2; k++) {
          for (let j = -2; j <= 2; j++) {
            const px = Math.min(cw - 1, Math.max(0, x + j));
            const pz = Math.min(ch - 1, Math.max(0, z + k));
            sum += avg[pz * cw + px];
          }
        }
        next[z * cw + x] = sum / 25;
      }
    }
    avg = next;
  }
  const canyonData = new Uint16Array(cw * ch * 4);
  for (let i = 0; i < cw * ch; i++) {
    canyonData[i * 4] = half(avg[i]);
    canyonData[i * 4 + 3] = half(1);
  }
  const canyon = new THREE.DataTexture(canyonData, cw, ch, THREE.RGBAFormat, THREE.HalfFloatType);
  canyon.minFilter = canyon.magFilter = THREE.LinearFilter;
  canyon.needsUpdate = true;

  return { sun, canyon, rect: new THREE.Vector4(LAND.x0, LAND.z0, 1 / (w * TEXEL), 1 / (h * TEXEL)) };
}

export const SHADE_GLSL = /* glsl */ `
uniform sampler2D citySunMap;
uniform sampler2D cityCanyonMap;
uniform vec4 cityRect;

vec2 cityUv(vec2 xz) { return (xz - cityRect.xy) * cityRect.zw; }

float citySunTap(vec2 xz, float y) {
  vec2 s = texture2D(citySunMap, cityUv(xz)).rg;
  float soft = 0.5 + s.g * 0.014;
  return smoothstep(-soft, soft, y - s.r);
}

// 1 in sunlight, 0 in the shadow of a building. Shadow edges are drawn as little
// steps along the light's direction; four taps over one step smooth them out.
float citySunlight(vec3 p, vec3 n) {
  if (dot(n, CITY_SUN) <= 0.0) return 0.0;
  vec2 uv = cityUv(p.xz);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  vec2 c = p.xz + n.xz * 1.7;
  float y = p.y + 0.6;
  vec2 along = normalize(CITY_SUN.xz);
  return 0.25 * (citySunTap(c - along * 0.84, y) + citySunTap(c - along * 0.28, y)
               + citySunTap(c + along * 0.28, y) + citySunTap(c + along * 0.84, y));
}

// How much sky a point sees: 1 on the rooftops, under half on a deep street.
float cityOpenness(vec3 p) {
  vec2 uv = cityUv(p.xz);
  float around = texture2D(cityCanyonMap, clamp(uv, 0.0, 1.0)).r;
  float depth = clamp((around * 1.15 - p.y) / 70.0, 0.0, 1.0);
  return mix(1.0, 0.40, depth * (2.0 - depth));
}
`;

const f = (x: number) => x.toFixed(3);

/** The apartment's light, for things that move about in it. Needs SHADE_GLSL. */
export const HOME_GLSL = /* glsl */ `
#define HOME_FLOOR ${f(HOME.floor)}
#define HOME_Z1 ${f(HOME.z1)}
const vec4 HOME_GLASS[3] = vec4[3](${WINDOWS.map((o) => `vec4(${f(o.x0)}, ${f(o.y0)}, ${f(o.x1)}, ${f(o.y1)})`).join(', ')});
const vec3 HOME_LAMP[${LAMPS.length}] = vec3[${LAMPS.length}](${LAMPS.map((l) => `vec3(${f(l.x)}, ${f(HOME.floor + l.y)}, ${f(HOME.z1 - l.d)})`).join(', ')});
const vec3 HOME_LIGHT[${LAMPS.length}] = vec3[${LAMPS.length}](${LAMPS.map((l) => `vec3(${l.colour.map(f).join(', ')})`).join(', ')});

bool atHome(vec3 p) {
  return p.x > ${f(HOME.x0)} && p.x < ${f(HOME.x1)} && p.z > ${f(HOME.z0)} && p.z < ${f(HOME.front - 0.05)} && p.y > ${f(HOME.terrace - 0.3)} && p.y < ${f(HOME.ceiling)};
}
// How much of a soft-edged bar covers a spot; the sun is not a point.
float homeBar(float x, float wide, float soft) { return smoothstep(-soft, soft, wide - abs(x)); }
/** Sunlight through the windows, with the shadows of their bars. */
float homeSun(vec3 p) {
  float s = (HOME_Z1 + 0.16 - p.z) / CITY_SUN.z;
  vec3 q = p + CITY_SUN * s;
  vec2 g = vec2(q.x, q.y - HOME_FLOOR);
  float soft = 0.004 + s * 0.0045;
  float lit = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 w = HOME_GLASS[i];
    float in0 = smoothstep(-soft, soft, g.x - w.x - 0.06) * smoothstep(-soft, soft, w.z - 0.06 - g.x)
              * smoothstep(-soft, soft, g.y - w.y - 0.06) * smoothstep(-soft, soft, w.w - 0.06 - g.y);
    vec2 pane = i == 1 ? vec2(0.625, 0.68) : vec2(${PANE.w.toFixed(4)}, ${PANE.h.toFixed(4)});
    vec2 c = (g - (i == 1 ? vec2(w.x, 0.04) : w.xy)) / pane;
    vec2 bar = (c - floor(c + 0.5)) * pane;
    in0 *= 1.0 - max(homeBar(bar.x, 0.014, soft), homeBar(bar.y, 0.014, soft)) * smoothstep(0.03, 0.012, soft * 0.6);
    lit += in0;
  }
  if (lit < 0.01) return 0.0;
  // The rest of the city may still be in the way outside.
  return lit * 0.85 * citySunTap(q.xz + vec2(0.0, 2.5), q.y + 0.6);
}
/** Lamps, windows and bounced light on a surface facing n. */
vec3 homeGlow(vec3 p, vec3 n) {
  vec3 c = vec3(0.30, 0.235, 0.17) * (0.9 + 0.1 * n.y);
  vec3 out0 = vec3(clamp(p.x, -6.0, 6.0) - p.x, HOME_FLOOR + 1.9 - p.y, HOME_Z1 + 0.6 - p.z);
  float d = length(out0);
  c += vec3(0.82, 0.76, 0.80) * max(0.0, 0.35 + 0.65 * dot(n, out0 / d)) * 5.0 / (4.0 + d * d);
  for (int i = 0; i < ${LAMPS.length}; i++) {
    vec3 l = HOME_LAMP[i] - p;
    float d2 = dot(l, l);
    c += HOME_LIGHT[i] * max(0.0, dot(n, l) / sqrt(d2)) / (d2 + 0.12);
  }
  return c * 1.8;
}
/** What a shiny surface indoors reflects. */
vec3 homeMirror(vec3 p, vec3 d, float rough, vec3 around) {
  vec3 room = around * 0.13 + vec3(0.03, 0.022, 0.015);
  if (d.z <= 0.01) return room;
  vec3 q = p + d * ((HOME_Z1 - p.z) / d.z);
  vec2 g = vec2(q.x, q.y - HOME_FLOOR);
  float soft = 0.02 + rough * rough * 0.9 * distance(q, p);
  float seen = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 w = HOME_GLASS[i];
    seen += smoothstep(-soft, soft, g.x - w.x) * smoothstep(-soft, soft, w.z - g.x) * smoothstep(-soft, soft, g.y - w.y) * smoothstep(-soft, soft, w.w - g.y);
  }
  vec3 outside = d.y > 0.0 ? citySky(normalize(vec3(d.x, max(d.y, 0.05), d.z))) : vec3(0.32, 0.27, 0.24);
  return mix(room, outside, min(seen, 1.0) * 0.9);
}
`;

/** Materials that may be carried into the apartment. */
const CARRIED = new Set(['cloth', 'home', 'loose-car']);

export interface LitOptions {
  /** GLSL placed right after the base texture is read. */
  surface?: string;
  /** GLSL placed after the normal is known, before lighting. */
  detail?: string;
  /** GLSL placed after reflections are read; may edit `radiance`. */
  reflection?: string;
  /** Extra declarations. */
  declarations?: string;
  /** Vertex shader GLSL that may edit `transformed`. */
  vertex?: string;
}

/** Makes a standard material obey the baked city light. */
export function cityLit<T extends THREE.MeshStandardMaterial>(material: T, maps: ShadeMaps, key = 'plain', opts: LitOptions = {}): T {
  const carried = CARRIED.has(key);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.citySunMap = { value: maps.sun };
    shader.uniforms.cityCanyonMap = { value: maps.canyon };
    shader.uniforms.cityRect = { value: maps.rect };
    const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= citySun;',
    );
    if (opts.vertex) shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${opts.vertex}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${SHADE_GLSL}\n${carried ? HOME_GLSL : ''}\n${opts.declarations ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\nvec3 cityPos = cameraPosition + vToPoint;\n${opts.surface ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${opts.detail ?? ''}`)
      .replace(
        '#include <lights_fragment_begin>',
        `vec3 cityNormal = normalize((vec4(nonPerturbedNormal, 0.0) * viewMatrix).xyz);
         float citySun = citySunlight(cityPos, cityNormal);
         float cityOpen = cityOpenness(cityPos + cityNormal * 3.0);
         ${carried ? 'bool home = atHome(cityPos);\nif (home) citySun = homeSun(cityPos) * step(0.0, dot(cityNormal, CITY_SUN));' : ''}
         ${lights}`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
         iblIrradiance *= cityOpen;
         ${opts.reflection ?? 'radiance *= cityOpen;'}
         ${carried ? 'if (home) { iblIrradiance = homeGlow(cityPos, cityNormal); radiance = iblIrradiance * 0.12; }' : ''}`,
      );
  };
  material.customProgramCacheKey = () => `city-${key}`;
  return material;
}

// ---------------------------------------------------------------------------
// Sky dome, sun and image-based light
// ---------------------------------------------------------------------------

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
}
`;

const SKY_FRAGMENT = /* glsl */ `
varying vec3 vDir;
uniform float forLight;
${SKY_GLSL}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.3; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 c = citySky(d);

  // Two layers of thin, wind-stretched cloud, lit from the sun's side.
  if (d.y > 0.01) {
    vec2 p = d.xz / (d.y + 0.16);
    float high = smoothstep(0.52, 0.86, fbm(p * vec2(0.9, 2.3) + 4.0));
    float low = smoothstep(0.56, 0.8, fbm(p * vec2(1.5, 2.6) + 31.0));
    float sunSide = pow(max(dot(d, CITY_SUN), 0.0), 3.0);
    vec3 lit = mix(vec3(0.80, 0.74, 0.80), vec3(1.85, 1.10, 0.62), 0.22 + 0.78 * sunSide);
    float fade = smoothstep(0.02, 0.22, d.y);
    c = mix(c, lit, (0.34 * high + 0.5 * low) * fade);
  }

  if (forLight > 0.5) {
    // What the city itself sends back: warm, dim, a little brighter sunward.
    if (d.y < 0.02) c = mix(c, vec3(0.30, 0.25, 0.21), smoothstep(0.02, -0.12, d.y));
  } else {
    float disc = smoothstep(0.99945, 0.99990, dot(d, CITY_SUN));
    c += vec3(14.0, 9.6, 5.2) * disc;
    if (d.y < 0.0) c = citySky(vec3(d.x, 0.0, d.z));
  }

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface Atmosphere {
  sky: THREE.Mesh;
  sun: THREE.DirectionalLight;
  /** Keeps the small, sharp shadow map centred on the player. */
  follow(target: THREE.Vector3): void;
}

const SHADOW_HALF = 46;
const SHADOW_SIZE = PHONE ? 1024 : 2048;

export function createAtmosphere(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Atmosphere {
  // Only switches the fog code on; the real colours are in the shader above.
  scene.fog = new THREE.FogExp2(0xffffff, 0.001);

  const material = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: { forLight: { value: 1 } },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), material);
  sky.frustumCulled = false;
  sky.renderOrder = -10;

  // Render the sky once into a light probe that every material reflects.
  const probe = new THREE.Scene();
  probe.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(probe, 0, 0.1, 100).texture;
  pmrem.dispose();
  material.uniforms.forLight.value = 0;
  scene.add(sky);

  const sun = new THREE.DirectionalLight(0xffb469, 6.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -SHADOW_HALF;
  cam.right = cam.top = SHADOW_HALF;
  cam.near = 1;
  cam.far = 320;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // Snap the shadow map to whole texels, or shadows shimmer as the player moves.
  const right = new THREE.Vector3().crossVectors(SUN_DIRECTION, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, SUN_DIRECTION).normalize();
  const texel = (SHADOW_HALF * 2) / SHADOW_SIZE;
  const centre = new THREE.Vector3();
  return {
    sky,
    sun,
    follow(target) {
      const a = Math.round(target.dot(right) / texel) * texel;
      const b = Math.round(target.dot(up) / texel) * texel;
      const c = target.dot(SUN_DIRECTION);
      centre.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(SUN_DIRECTION, c);
      sun.target.position.copy(centre);
      sun.position.copy(centre).addScaledVector(SUN_DIRECTION, 160);
      sun.target.updateMatrixWorld();
    },
  };
}

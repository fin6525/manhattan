import * as THREE from 'three';
import { PHONE } from '../device';
import { Daylight, LIGHT } from './daylight';
import { HOME, LAMPS, PANE, WINDOWS } from './home';
import { CityPlan, hasShops, LAND } from './layout';
import { SunMap } from './sunmap';

/**
 * Light and air. Four ideas do most of the work:
 *
 * 1. One GLSL function, `citySky(direction)`, colours the sky, the fog and the
 *    reflections. Far buildings therefore fade into exactly the sky behind them.
 *    Its colours follow the clock (see daylight.ts).
 * 2. The city never moves and never overhangs, so its sun shadows fit in one
 *    picture of the ground: for every square metre, the height above which you
 *    are in sunlight. sunmap.ts redraws it, bit by bit, as the sun moves.
 * 3. A blurred copy of the roof heights says how deep in a canyon a point is,
 *    which darkens the streets the way real ones are dark.
 * 4. A second picture of the ground holds how much light street lamps and shop
 *    windows throw on it. At night that lights the streets, for one lookup.
 */

export const SKY_GLSL = /* glsl */ `
uniform vec3 CITY_SUN;
uniform vec3 citySkySun;
uniform vec3 citySkyTint[8];
uniform vec3 cityAir;
uniform vec3 cityBeam;
uniform float cityNight;

vec3 citySky(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  float side = dot(normalize(d.xz + vec2(1e-5)), normalize(citySkySun.xz)) * 0.5 + 0.5;
  vec3 horizon = mix(citySkyTint[0], citySkyTint[1], pow(side, 2.4));
  vec3 middle = mix(citySkyTint[2], citySkyTint[3], side * side * side);
  vec3 c = mix(horizon, middle, smoothstep(0.0, 0.24, up));
  c = mix(c, citySkyTint[4], smoothstep(0.10, 0.90, up));
  float glow = max(dot(d, citySkySun), 0.0);
  c += citySkyTint[5] * (0.36 * pow(glow, 6.0) + 0.7 * pow(glow, 40.0) + 1.6 * pow(glow, 420.0));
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
  float sunward = max(dot(toPoint / dist, citySkySun), 0.0) * (1.0 - cityNight);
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

/** For materials without lighting of their own: they brighten and darken with the day. */
export function inTheAir<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, LIGHT);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= min(cityAir, vec3(1.0)) + 0.1;');
  };
  material.customProgramCacheKey = () => 'city-air';
  return material;
}

// ---------------------------------------------------------------------------
// Pictures of the ground: roof heights, canyon shade and lamplight
// ---------------------------------------------------------------------------

const TEXEL = 1;
const AO_TEXEL = 8;

/** Metres per texel of the lamplight. */
const LAMP_TEXEL = 2;
/** Where the light of a street lamp hangs, from the foot of its post. */
export const LAMP_HEAD = { out: 2.5, up: 8.6 };

export interface ShadeMaps {
  sun: SunMap;
  roofs: THREE.DataTexture;
  /** R: light from street lamps on the ground. G: light from shop windows. */
  lamps: THREE.DataTexture;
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

  const half = THREE.DataUtils.toHalfFloat;
  const heights = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) heights[i] = half(roof[i]);
  const roofs = new THREE.DataTexture(heights, w, h, THREE.RedFormat, THREE.HalfFloatType);
  roofs.minFilter = roofs.magFilter = THREE.LinearFilter;
  roofs.needsUpdate = true;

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

  return { sun: new SunMap(roofs, w, h, TEXEL), roofs, lamps: bakeLamps(plan, roof, w, h), canyon, rect: new THREE.Vector4(LAND.x0, LAND.z0, 1 / (w * TEXEL), 1 / (h * TEXEL)) };
}

/** Adds up the light of every lamp and every shop front, as seen from the pavement. */
function bakeLamps(plan: CityPlan, roof: Float32Array, w: number, h: number): THREE.DataTexture {
  const lw = Math.ceil(w / LAMP_TEXEL);
  const lh = Math.ceil(h / LAMP_TEXEL);
  const lamp = new Float32Array(lw * lh);
  const shop = new Float32Array(lw * lh);
  const { up, out } = LAMP_HEAD;
  const reach = 30;
  for (const s of plan.lamps) {
    const [x, z] = [s.x + Math.cos(s.turn) * out - LAND.x0, s.z - Math.sin(s.turn) * out - LAND.z0];
    for (let j = Math.max(0, Math.floor((z - reach) / LAMP_TEXEL)); j < Math.min(lh, (z + reach) / LAMP_TEXEL); j++) {
      for (let i = Math.max(0, Math.floor((x - reach) / LAMP_TEXEL)); i < Math.min(lw, (x + reach) / LAMP_TEXEL); i++) {
        const d2 = ((i + 0.5) * LAMP_TEXEL - x) ** 2 + ((j + 0.5) * LAMP_TEXEL - z) ** 2;
        if (d2 < reach * reach) lamp[j * lw + i] += ((up * up) / (d2 + up * up)) ** 1.2 * (1 - d2 / (reach * reach));
      }
    }
  }
  const wide = 9;
  for (const b of plan.buildings) {
    if (!hasShops(b)) continue;
    const t = b.tiers[0];
    for (let j = Math.max(0, Math.floor((t.z0 - wide - LAND.z0) / LAMP_TEXEL)); j < Math.min(lh, (t.z1 + wide - LAND.z0) / LAMP_TEXEL); j++) {
      for (let i = Math.max(0, Math.floor((t.x0 - wide - LAND.x0) / LAMP_TEXEL)); i < Math.min(lw, (t.x1 + wide - LAND.x0) / LAMP_TEXEL); i++) {
        const [x, z] = [(i + 0.5) * LAMP_TEXEL + LAND.x0, (j + 0.5) * LAMP_TEXEL + LAND.z0];
        const [dx, dz] = [Math.max(t.x0 - x, 0, x - t.x1), Math.max(t.z0 - z, 0, z - t.z1)];
        // Walls without windows have no shops either.
        if (b.blankSides && dx > dz) continue;
        const d = Math.hypot(dx, dz);
        if (d < wide) shop[j * lw + i] += (1 - d / wide) ** 2;
      }
    }
  }
  const data = new Uint8Array(lw * lh * 2);
  for (let j = 0; j < lh; j++) {
    for (let i = 0; i < lw; i++) {
      const k = j * lw + i;
      // Light stops at the walls; a little inside them is kept, for smooth lookups along the edge.
      const inside = roof[Math.min(h - 1, j * LAMP_TEXEL) * w + Math.min(w - 1, i * LAMP_TEXEL)] > 3 ? 0.8 : 1;
      const rim = i === 0 || j === 0 || i === lw - 1 || j === lh - 1 ? 0 : 1;
      data[k * 2] = Math.min(255, lamp[k] * 130 * inside * rim);
      data[k * 2 + 1] = Math.min(255, shop[k] * 200 * inside * rim);
    }
  }
  const map = new THREE.DataTexture(data, lw, lh, THREE.RGFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.unpackAlignment = 1;
  map.needsUpdate = true;
  return map;
}

/** What a shader needs before it can use SHADE_GLSL. */
export function shadeUniforms(maps: ShadeMaps): Record<string, THREE.IUniform> {
  return {
    ...LIGHT,
    citySunMap: maps.sun.uniform,
    cityRoofMap: { value: maps.roofs },
    cityCanyonMap: { value: maps.canyon },
    cityLampMap: { value: maps.lamps },
    cityRect: { value: maps.rect },
  };
}

export const SHADE_GLSL = /* glsl */ `
uniform sampler2D citySunMap;
uniform sampler2D cityRoofMap;
uniform sampler2D cityCanyonMap;
uniform sampler2D cityLampMap;
uniform vec4 cityRect;
uniform vec3 citySh[9];
uniform vec3 cityGround;
uniform vec3 cityLamps;
uniform vec3 cityShops;
uniform float cityRooms;
uniform float cityClock;
uniform vec4 cityFlash[2];
uniform vec4 cityHead;
uniform vec3 cityHeadWay;
uniform vec4 cityPad;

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

// Everything the sky and the ground send to a surface facing n.
vec3 citySkylight(vec3 n) {
  vec3 c = citySh[0] * 0.886227;
  c += 1.023328 * (citySh[1] * n.y + citySh[2] * n.z + citySh[3] * n.x);
  c += 0.858086 * (citySh[4] * n.x * n.y + citySh[5] * n.y * n.z + citySh[7] * n.x * n.z);
  c += citySh[6] * (0.743125 * n.z * n.z - 0.247708) + citySh[8] * 0.429043 * (n.x * n.x - n.y * n.y);
  // Eyes get used to the dark.
  return max(c, vec3(0.0)) + vec3(0.11, 0.11, 0.145) * cityNight * (0.75 + 0.25 * n.y);
}

// The sky as something of this roughness reflects it.
vec3 cityAround(vec3 d, float rough) {
  vec3 soft = citySkylight(d) * 0.31831;
  float blur = smoothstep(0.12, 0.8, rough);
  if (blur >= 0.99) return soft;
  vec3 sharp = citySky(vec3(d.x, max(d.y, 0.0), d.z));
  sharp = mix(sharp, cityGround, smoothstep(0.02, -0.12, d.y));
  return mix(sharp, soft, blur);
}

#define HOME_LIGHTS ${(HOME.terrace + 1.8).toFixed(2)}, ${(HOME.front + 1.5).toFixed(2)}
// Street lamps and shop windows, on a surface facing n.
vec3 cityLamplight(vec3 p, vec3 n) {
  if (cityNight <= 0.0) return vec3(0.0);
  if (p.y > 26.0) {
    // The lights on the terrace at home, and what falls out of its windows.
    vec3 q = p - vec3(0.0, HOME_LIGHTS);
    if (abs(q.x) > 14.0 || abs(q.y) > 5.0 || q.z < -2.2 || q.z > 13.0) return vec3(0.0);
    return cityLamps * 0.42 * smoothstep(13.0, 1.0, length(vec2(max(abs(q.x) - 6.0, 0.0), q.z))) * (0.55 + 0.45 * n.y);
  }
  vec2 g = texture2D(cityLampMap, clamp(cityUv(p.xz + n.xz * 1.6), 0.0, 1.0)).rg;
  float face = n.y > 0.0 ? mix(0.5, 1.0, n.y) : mix(0.5, 0.14, -n.y);
  // Above the lamps only what the street throws back up is left.
  float high = mix(0.16, 1.0, smoothstep(12.0, 6.5, p.y)) * smoothstep(26.0, 10.0, p.y);
  return (cityLamps * g.r * high + cityShops * g.g * smoothstep(8.0, 1.5, p.y)) * face;
}

// Explosions, and the headlights of the car you drive.
vec3 cityGlare(vec3 p, vec3 n) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    if (cityFlash[i].w <= 0.0) continue;
    vec3 v = cityFlash[i].xyz - p;
    float d2 = dot(v, v);
    c += vec3(1.0, 0.52, 0.2) * cityFlash[i].w * (0.15 + 0.85 * max(dot(n, v) / sqrt(d2 + 0.01), 0.0)) / (d2 + 9.0);
  }
  if (cityHead.w > 0.0) {
    vec3 v = p - cityHead.xyz;
    float d = length(v);
    v /= max(d, 0.01);
    float cone = smoothstep(0.80, 0.97, dot(v, cityHeadWay)) + 0.25 * smoothstep(0.45, 0.9, dot(v, cityHeadWay));
    c += vec3(1.0, 0.94, 0.82) * cityHead.w * cone * (0.16 + 0.84 * max(dot(n, -v), 0.0)) * smoothstep(75.0, 20.0, d) / (1.0 + 0.012 * d * d);
  }
  if (cityPad.w > 0.0) {
    // Lamps low down round the edge, shining inwards.
    vec3 v = p - cityPad.xyz;
    float far = max(abs(v.x), abs(v.z));
    float lit = smoothstep(11.0, 5.0, far) * smoothstep(8.0, 1.0, v.y) * smoothstep(-0.5, 0.0, v.y);
    c += vec3(1.0, 0.92, 0.76) * cityPad.w * lit * (0.42 + 0.58 * max(0.0, dot(n.xz, v.xz) / max(length(v.xz), 0.4)) - 0.1 * n.y);
  }
  return c;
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
  float s = (HOME_Z1 + 0.16 - p.z) / max(CITY_SUN.z, 0.02);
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
  vec3 c = vec3(0.30, 0.235, 0.17) * (0.9 + 0.1 * n.y) * mix(1.0, 0.6, cityNight);
  vec3 out0 = vec3(clamp(p.x, -6.0, 6.0) - p.x, HOME_FLOOR + 1.9 - p.y, HOME_Z1 + 0.6 - p.z);
  float d = length(out0);
  c += vec3(0.82, 0.76, 0.80) * cityAir * max(0.0, 0.35 + 0.65 * dot(n, out0 / d)) * 5.0 / (4.0 + d * d);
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
  vec3 outside = d.y > 0.0 ? citySky(normalize(vec3(d.x, max(d.y, 0.05), d.z))) : vec3(0.32, 0.27, 0.24) * cityAir + vec3(0.02, 0.013, 0.007) * cityNight;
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
    Object.assign(shader.uniforms, shadeUniforms(maps));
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
         vec3 cityFacing = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
         iblIrradiance = citySkylight(cityFacing) * cityOpen + cityLamplight(cityPos, cityNormal);
         vec3 cityBounce = reflect(-geometryViewDir, normal);
         cityBounce = (vec4(normalize(mix(cityBounce, normal, pow4(material.roughness))), 0.0) * viewMatrix).xyz;
         radiance = cityAround(cityBounce, material.roughness);
         ${opts.reflection ?? 'radiance *= cityOpen;'}
         ${carried ? 'if (home) { iblIrradiance = homeGlow(cityPos, cityNormal); radiance = iblIrradiance * 0.12; }' : ''}
         ${key === 'cloth' ? 'if (!home) iblIrradiance += vec3(0.30, 0.29, 0.34) * cityNight * (0.6 + 0.4 * cityFacing.y);' : ''}
         iblIrradiance += cityGlare(cityPos, cityNormal);`,
      );
  };
  material.customProgramCacheKey = () => `city-${key}`;
  return material;
}

// ---------------------------------------------------------------------------
// Sky dome, sun and moon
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
uniform vec3 moon;
${SKY_GLSL}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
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
  if (d.y < 0.0) d = normalize(vec3(d.x, 0.0, d.z));
  vec3 c = citySky(d);

  float cloud = 0.0;
  vec3 lit = vec3(0.0);
  if (d.y > 0.01) {
    // Two layers of thin, wind-stretched cloud, lit from the sun's side.
    vec2 p = d.xz / (d.y + 0.16);
    float high = smoothstep(0.52, 0.86, fbm(p * vec2(0.9, 2.3) + 4.0));
    float low = smoothstep(0.56, 0.8, fbm(p * vec2(1.5, 2.6) + 31.0));
    float sunSide = pow(max(dot(d, citySkySun), 0.0), 3.0);
    lit = mix(citySkyTint[6], citySkyTint[7], 0.22 + 0.78 * sunSide);
    lit += vec3(0.05, 0.06, 0.09) * cityNight * pow(max(dot(d, moon), 0.0), 8.0);
    cloud = (0.34 * high + 0.5 * low) * smoothstep(0.02, 0.22, d.y);
  }

  if (cityNight > 0.0) {
    float dark = cityNight * cityNight;
    float clear = smoothstep(0.06, 0.45, d.y) * dark;
    vec3 q = d * 120.0;
    vec3 cell = floor(q);
    vec3 r = hash3(cell);
    float star = smoothstep(0.17, 0.02, distance(fract(q), 0.3 + 0.4 * r.yzx)) * step(0.9, r.x);
    c += mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.86, 0.7), r.y) * star * (0.1 + 1.6 * pow(r.z, 5.0)) * clear;
    // A full moon, with its seas.
    float m = dot(d, moon);
    vec3 side = normalize(cross(moon, vec3(0.0, 1.0, 0.0)));
    vec2 face = vec2(dot(d, side), dot(d, cross(side, moon))) / 0.0165;
    float disc = smoothstep(1.0, 0.94, length(face)) * step(0.0, m);
    float seas = 0.62 + 0.38 * smoothstep(0.34, 0.62, fbm(face * 1.4 + 7.0));
    c = mix(c, vec3(1.5, 1.45, 1.32) * seas, disc * dark);
    c += vec3(0.12, 0.14, 0.2) * dark * (0.5 * pow(max(m, 0.0), 60.0) + 1.1 * pow(max(m, 0.0), 900.0)) * (1.0 - disc);
  }

  float disc = smoothstep(0.99945, 0.99990, dot(d, citySkySun)) * step(0.001, d.y);
  c += mix(vec3(7.0, 1.9, 0.35), vec3(14.0, 9.6, 5.2), smoothstep(0.0, 0.4, citySkySun.y)) * disc;
  c = mix(c, lit, cloud);

  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SHADOW_HALF = 46;
const SHADOW_SIZE = PHONE ? 1024 : 2048;
const UP = new THREE.Vector3(0, 1, 0);

/** The sky, the sun or moon that lights the city, and the clock behind both. */
export class Atmosphere {
  readonly day = new Daylight();
  private readonly lamp = new THREE.DirectionalLight(0xffffff, 1);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly centre = new THREE.Vector3();
  private stale = true;

  constructor(private readonly gl: THREE.WebGLRenderer, scene: THREE.Scene, private readonly sunMap: SunMap) {
    // Only switches the fog code on; the real colours are in the shader above.
    scene.fog = new THREE.FogExp2(0xffffff, 0.001);

    const material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: { ...LIGHT, moon: { value: this.day.moon } },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), material);
    sky.frustumCulled = false;
    sky.renderOrder = -10;

    const { lamp } = this;
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    const cam = lamp.shadow.camera;
    cam.left = cam.bottom = -SHADOW_HALF;
    cam.right = cam.top = SHADOW_HALF;
    cam.near = 1;
    cam.far = 320;
    lamp.shadow.bias = -0.0004;
    lamp.shadow.normalBias = 0.04;
    scene.add(sky, lamp, lamp.target);
  }

  /** `hour` is the time to show, and `target` where the sharp shadows are needed. */
  update(hour: number, target: THREE.Vector3): void {
    const { day, lamp, right, up, centre } = this;
    const moved = Math.abs(((hour - day.hour + 36) % 24) - 12);
    if (moved > 0) day.set(hour);
    // Someone turned the clock: do not leave the old shadows up for half a second.
    this.sunMap.update(this.gl, this.stale || moved > 0.04);
    this.stale = false;
    this.gl.toneMappingExposure = day.exposure;
    lamp.color.copy(day.beam);

    // Snap the shadow map to whole texels, or shadows shimmer as the player moves.
    const way = this.sunMap.direction;
    right.crossVectors(way, UP).normalize();
    up.crossVectors(right, way).normalize();
    const texel = (SHADOW_HALF * 2) / SHADOW_SIZE;
    const a = Math.round(target.dot(right) / texel) * texel;
    const b = Math.round(target.dot(up) / texel) * texel;
    centre.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(way, target.dot(way));
    lamp.target.position.copy(centre);
    lamp.position.copy(centre).addScaledVector(way, 160);
    lamp.target.updateMatrixWorld();
  }
}

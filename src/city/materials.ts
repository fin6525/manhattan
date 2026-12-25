import * as THREE from 'three';
import { cityLit, ShadeMaps } from './atmosphere';
import { BAY, BAYS, FacadeKind, paintFacade, paintRoof, paintShops, paintStone } from './textures';
import { Rng } from './rng';

export type BuildingMaterial = FacadeKind | 'shop' | 'roof' | 'trim';

const FACADE_DECLARATIONS = /* glsl */ `
float cityHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float glassAmount, blindAmount, bayFar;
vec2 inBay;
vec3 bayRandom;

// A fake room behind each window: follow the view ray into a box and shade the
// wall, floor or ceiling it lands on. It shifts as you move past, like a real one.
vec3 cityRoom(vec2 at, vec3 into, vec3 rnd, float lit, vec3 bulb) {
  vec2 size = vec2(BAY_W, BAY_H);
  vec2 p = at * size;
  float deep = 3.2 + 2.6 * rnd.y;
  // Never exactly level or square-on, so nothing below divides by zero.
  into = vec3(abs(into.x) < 1e-3 ? 1e-3 : into.x, abs(into.y) < 1e-3 ? 1e-3 : into.y, max(into.z, 1e-2));
  vec3 t = vec3(
    ((into.x > 0.0 ? size.x : 0.0) - p.x) / into.x,
    ((into.y > 0.0 ? size.y : 0.0) - p.y) / into.y,
    deep / into.z);
  float hit = min(t.x, min(t.y, t.z));
  vec3 q = vec3(p, 0.0) + into * hit;
  vec3 paint = mix(vec3(0.62, 0.52, 0.40), vec3(0.50, 0.54, 0.56), rnd.z);
  vec3 c = paint * (hit == t.z ? 0.8 : 0.62);
  if (hit == t.z) {
    // Something dark and low against the back wall.
    float desk = step(q.y, size.y * (0.26 + 0.2 * rnd.x)) * step(0.22, fract(q.x * 0.55 + rnd.y));
    c *= 1.0 - 0.6 * desk;
  } else if (hit == t.y) {
    c = into.y > 0.0 ? vec3(0.8, 0.76, 0.68) : paint * 0.32;
    if (into.y > 0.0) c += lit * 1.6 * step(0.3, fract(q.z * 0.5)) * step(abs(q.x / size.x - 0.5), 0.2);
  }
  float daylight = 0.10 * exp(-q.z * 0.5);
  return c * mix(vec3(0.75, 0.85, 1.0) * daylight * cityAir, bulb * 0.62, lit);
}

// Walks a reflected ray over the baked roof heights. Glass towers then mirror
// the real buildings around them, for a handful of texture reads.
vec4 cityMirror(vec3 p, vec3 d) {
  float t = 5.0;
  float clear = 0.0;
  for (int i = 0; i < 12; i++) {
    vec3 q = p + d * t;
    if (q.y < texture2D(cityRoofMap, cityUv(q.xz)).r) {
      // Close in on the edge that was stepped over.
      float solid = t;
      for (int k = 0; k < 4; k++) {
        float mid = 0.5 * (clear + solid);
        vec3 m = p + d * mid;
        if (m.y < texture2D(cityRoofMap, cityUv(m.xz)).r) { solid = mid; q = m; } else { clear = mid; }
      }
      t = solid;
      vec3 back = -normalize(vec3(d.x, 0.001, d.z));
      float sun = smoothstep(-2.0, 2.0, q.y - texture2D(citySunMap, cityUv(q.xz)).r) * max(dot(back, CITY_SUN), 0.0);
      float storey = 0.82 + 0.18 * step(0.45, fract(q.y / 3.6));
      vec3 wall = vec3(0.42, 0.36, 0.30) * storey * (0.42 * cityAir + 2.3 * sun * cityBeam);
      // Lit windows over there, as a grid of warm spots.
      vec2 bays = vec2((q.x + q.z) / 3.4, q.y / 3.6);
      float on = step(1.0 - 0.42 * cityRooms, cityHash(floor(bays) + 7.7)) * step(0.3, fract(bays.x)) * step(0.45, fract(bays.y));
      wall += vec3(1.0, 0.68, 0.36) * 0.4 * mix(on, 0.18 * cityRooms, smoothstep(40.0, 160.0, t));
      return vec4(mix(wall, citySky(vec3(d.x, 0.02, d.z)), 1.0 - exp(-t * 0.0022)), 1.0);
    }
    clear = t;
    t *= 1.36;
  }
  return vec4(0.0);
}
`;

const FACADE_SURFACE = /* glsl */ `
glassAmount = sampledDiffuseColor.a;
vec2 bay = vMapUv * ${BAYS.toFixed(1)};
vec2 bayId = floor(bay);
inBay = bay - bayId;
bayRandom = vec3(cityHash(bayId), cityHash(bayId + 71.3), cityHash(bayId.yx + 13.7));
// Per-window variety would turn to noise far away, so fade it to the average.
bayFar = smoothstep(0.14, 0.55, max(fwidth(bay.x), fwidth(bay.y)));
blindAmount = BLINDS * glassAmount * (1.0 - bayFar) * step(0.4, bayRandom.y) * step(1.0 - 0.72 * bayRandom.z, inBay.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.60, 0.56, 0.49), blindAmount);
#ifdef CLEAR_GLASS
  // Undo the wall tint on the panes themselves.
  diffuseColor.rgb /= mix(vec3(1.0), max(vColor.rgb, vec3(0.25)), glassAmount);
#endif
`;

const FACADE_DETAIL = /* glsl */ `
float shine = glassAmount * (1.0 - blindAmount * 0.8);
roughnessFactor = mix(roughnessFactor, 0.06, shine);
metalnessFactor = mix(metalnessFactor, GLASS_METAL, shine);
// No two panes hang at quite the same angle.
normal = normalize(normal + (bayRandom - 0.5) * PANE_TILT * shine * (1.0 - bayFar));
// Some rooms already have the lights on.
if (glassAmount > 0.05) {
  // Offices light whole floors at a time; people at home one room each.
  float busy = cityHash(vec2(bayId.y * 1.7 + 3.0, 9.0));
  float share = mix(LIT_ROOMS, mix(NIGHT_ROOMS, mix(0.12, 0.45 + 0.45 * fract(busy * 31.0), step(1.0 - NIGHT_ROOMS, busy)), WHOLE_FLOORS), cityRooms);
  float lit = step(1.0 - share, bayRandom.x);
  vec3 bulb = mix(vec3(1.0, 0.70, 0.40), mix(vec3(1.0, 0.86, 0.66), vec3(0.78, 0.92, 1.0), step(0.7, fract(busy * 7.3))) * 0.8, WHOLE_FLOORS);
  // Now and then someone is watching something.
  bulb = mix(bulb, vec3(0.34, 0.50, 1.0) * (0.75 + 0.25 * sin(cityClock * 7.0 + bayRandom.z * 90.0)), (1.0 - WHOLE_FLOORS) * step(0.94, bayRandom.z) * cityRooms);
  bulb *= mix(1.0, 0.75 + 0.75 * bayRandom.z, cityRooms);
  vec3 room = bulb * share * 0.34;
  if (bayFar < 1.0) {
    vec3 out0 = normalize((vec4(nonPerturbedNormal, 0.0) * viewMatrix).xyz);
    vec3 along = vec3(out0.z, 0.0, -out0.x);
    vec3 ray = normalize(vToPoint);
    room = mix(cityRoom(inBay, vec3(dot(ray, along), ray.y, -dot(ray, out0)), bayRandom, lit, bulb), room, bayFar);
  }
  totalEmissiveRadiance += room * glassAmount * (1.0 - blindAmount * mix(0.75, 0.45, cityNight)) * mix(SEE_THROUGH, 0.95, 0.7 * cityNight);
}
`;

const FACADE_REFLECTION = /* glsl */ `
if (glassAmount > 0.25) {
  vec3 mirrored = normalize((vec4(reflect(-geometryViewDir, normal), 0.0) * viewMatrix).xyz);
  vec4 seen = cityMirror(cityPos + cityNormal * 2.0, mirrored);
  radiance = mix(cityAround(mirrored, material.roughness) * mix(1.0, cityOpen, 0.35), seen.rgb, seen.a);
} else {
  radiance *= cityOpen;
}
`;

interface Look {
  blinds: number;
  metal: number;
  tilt: number;
  lit: number;
  /** Share with the lights on in the middle of the evening. */
  night: number;
  /** 1 where whole floors light up together. */
  office: number;
  /** How much of the room shows through the reflection. */
  see: number;
  /** Keep the wall tint off the glass. */
  clear: boolean;
}

const LOOKS: Record<FacadeKind, Look> = {
  brick: { blinds: 0.85, metal: 0.42, tilt: 0.05, lit: 0.08, night: 0.42, office: 0, see: 0.9, clear: true },
  limestone: { blinds: 0.8, metal: 0.42, tilt: 0.05, lit: 0.08, night: 0.42, office: 0, see: 0.9, clear: true },
  deco: { blinds: 0.7, metal: 0.48, tilt: 0.04, lit: 0.09, night: 0.4, office: 0.35, see: 0.9, clear: true },
  ribbon: { blinds: 0.55, metal: 0.55, tilt: 0.03, lit: 0.09, night: 0.3, office: 1, see: 0.8, clear: true },
  glass: { blinds: 0.14, metal: 0.94, tilt: 0.03, lit: 0.05, night: 0.28, office: 1, see: 0.45, clear: false },
  steel: { blinds: 0.2, metal: 0.9, tilt: 0.024, lit: 0.07, night: 0.32, office: 1, see: 0.55, clear: false },
  blank: { blinds: 0, metal: 0, tilt: 0, lit: 0, night: 0, office: 0, see: 0, clear: false },
};

export function createBuildingMaterials(maps: ShadeMaps, anisotropy: number): Record<BuildingMaterial, THREE.MeshStandardMaterial> {
  const facade = (kind: FacadeKind): THREE.MeshStandardMaterial => {
    const look = LOOKS[kind];
    const m = new THREE.MeshStandardMaterial({
      ...paintFacade(kind, anisotropy),
      vertexColors: true,
      roughness: kind === 'steel' || kind === 'glass' ? 0.45 : 0.86,
      metalness: kind === 'steel' || kind === 'glass' ? 0.35 : 0,
    });
    m.defines = {
      ...m.defines,
      BLINDS: look.blinds.toFixed(3),
      GLASS_METAL: look.metal.toFixed(3),
      PANE_TILT: look.tilt.toFixed(3),
      LIT_ROOMS: look.lit.toFixed(3),
      NIGHT_ROOMS: look.night.toFixed(3),
      WHOLE_FLOORS: look.office.toFixed(3),
      SEE_THROUGH: look.see.toFixed(3),
      BAY_W: BAY[kind].w.toFixed(3),
      BAY_H: BAY[kind].h.toFixed(3),
      ...(look.clear ? { CLEAR_GLASS: '' } : {}),
    };
    return cityLit(m, maps, 'facade', {
      declarations: FACADE_DECLARATIONS,
      surface: FACADE_SURFACE,
      detail: FACADE_DETAIL,
      reflection: FACADE_REFLECTION,
    });
  };

  const shop = new THREE.MeshStandardMaterial({ ...paintShops(new Rng(5), anisotropy), vertexColors: true, roughness: 0.8 });
  cityLit(shop, maps, 'shop', {
    declarations: 'float shopGlass;',
    surface: 'shopGlass = sampledDiffuseColor.a;',
    detail: /* glsl */ `
      roughnessFactor = mix(roughnessFactor, 0.12, shopGlass);
      metalnessFactor = mix(metalnessFactor, 0.35, shopGlass);
      // Goods in the window: brighter near the ceiling, broken up at counter height.
      float shelf = 0.55 + 0.45 * step(0.35, fract(vMapUv.x * 61.0)) * step(0.3, fract(vMapUv.y * 9.0));
      totalEmissiveRadiance += vec3(1.0, 0.68, 0.38) * shopGlass * (0.10 + 0.5 * smoothstep(0.1, 0.62, vMapUv.y) * shelf) * (1.0 + 0.15 * cityNight);`,
  });

  return {
    brick: facade('brick'),
    limestone: facade('limestone'),
    deco: facade('deco'),
    ribbon: facade('ribbon'),
    glass: facade('glass'),
    steel: facade('steel'),
    blank: facade('blank'),
    shop,
    roof: cityLit(new THREE.MeshStandardMaterial({ ...paintRoof(anisotropy), vertexColors: true, roughness: 0.95 }), maps),
    trim: cityLit(new THREE.MeshStandardMaterial({ ...paintStone(anisotropy), vertexColors: true, roughness: 0.82 }), maps),
  };
}

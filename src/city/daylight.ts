import { Color, MathUtils, Vector3, Vector4 } from 'three';

/**
 * The time of day, as numbers. Everything the light depends on is worked out
 * here from the hour, and handed to every shader in the city through one shared
 * set of uniforms.
 */

/** When the game starts: low sun, down the length of the side streets. */
export const START_HOUR = 15.63;
const LATITUDE = MathUtils.degToRad(40.7);
/** A day in early October. */
const TILT = MathUtils.degToRad(-2.02);

/** Where something on the sun's path stands at an hour. +X is east, +Z is south. */
export function skyPath(hour: number, out: Vector3): Vector3 {
  const h = ((hour - 12) / 24) * Math.PI * 2;
  const [cd, sd, cl, sl] = [Math.cos(TILT), Math.sin(TILT), Math.cos(LATITUDE), Math.sin(LATITUDE)];
  return out.set(-cd * Math.sin(h), sl * sd + cl * cd * Math.cos(h), sl * cd * Math.cos(h) - cl * sd).normalize();
}

export const START_SUN = skyPath(START_HOUR, new Vector3());

type Rgb = readonly [number, number, number];
interface Look {
  /** Height of the sun: the sine of its angle above the horizon. */
  up: number;
  /** Sky at the horizon and a little higher, away from the sun and towards it. */
  horizon: Rgb;
  horizonSun: Rgb;
  middle: Rgb;
  middleSun: Rgb;
  zenith: Rgb;
  /** Glow around the sun. */
  halo: Rgb;
  /** Clouds, away from the sun and towards it. */
  cloud: Rgb;
  cloudSun: Rgb;
  /** What the city below sends back up. */
  ground: Rgb;
  /** The sun's own light. */
  beam: Rgb;
  exposure: number;
}

const LOOKS: Look[] = [
  {
    up: -0.3, horizon: [0.05, 0.046, 0.056], horizonSun: [0.056, 0.048, 0.056], middle: [0.014, 0.019, 0.037], middleSun: [0.015, 0.019, 0.037], zenith: [0.004, 0.0065, 0.016],
    halo: [0, 0, 0], cloud: [0.03, 0.028, 0.034], cloudSun: [0.03, 0.028, 0.034], ground: [0.05, 0.038, 0.027], beam: [0, 0, 0], exposure: 1.2,
  },
  {
    up: -0.12, horizon: [0.07, 0.075, 0.13], horizonSun: [0.2, 0.105, 0.11], middle: [0.03, 0.044, 0.1], middleSun: [0.07, 0.06, 0.115], zenith: [0.008, 0.016, 0.05],
    halo: [0.05, 0.02, 0.01], cloud: [0.05, 0.05, 0.08], cloudSun: [0.13, 0.07, 0.08], ground: [0.055, 0.043, 0.036], beam: [0, 0, 0], exposure: 1.1,
  },
  {
    up: -0.02, horizon: [0.15, 0.17, 0.29], horizonSun: [0.92, 0.35, 0.18], middle: [0.095, 0.135, 0.28], middleSun: [0.36, 0.23, 0.29], zenith: [0.024, 0.055, 0.17],
    halo: [0.6, 0.22, 0.07], cloud: [0.22, 0.19, 0.27], cloudSun: [0.95, 0.36, 0.24], ground: [0.1, 0.082, 0.082], beam: [0, 0, 0], exposure: 0.95,
  },
  {
    up: 0.12, horizon: [0.27, 0.32, 0.47], horizonSun: [1.28, 0.55, 0.23], middle: [0.19, 0.29, 0.52], middleSun: [0.66, 0.46, 0.42], zenith: [0.055, 0.13, 0.35],
    halo: [1, 0.45, 0.14], cloud: [0.52, 0.45, 0.55], cloudSun: [1.75, 0.8, 0.42], ground: [0.2, 0.16, 0.145], beam: [5.2, 1.75, 0.36], exposure: 0.84,
  },
  // The start of the game.
  {
    up: 0.418, horizon: [0.4, 0.49, 0.64], horizonSun: [1.2, 0.7, 0.35], middle: [0.27, 0.43, 0.7], middleSun: [0.74, 0.62, 0.52], zenith: [0.09, 0.22, 0.5],
    halo: [1, 0.56, 0.22], cloud: [0.8, 0.74, 0.8], cloudSun: [1.85, 1.1, 0.62], ground: [0.3, 0.25, 0.21], beam: [6.2, 2.83, 0.87], exposure: 0.8,
  },
  {
    up: 0.74, horizon: [0.56, 0.68, 0.84], horizonSun: [0.86, 0.84, 0.8], middle: [0.32, 0.52, 0.82], middleSun: [0.56, 0.67, 0.82], zenith: [0.1, 0.25, 0.56],
    halo: [0.8, 0.72, 0.55], cloud: [1.05, 1.05, 1.08], cloudSun: [1.7, 1.55, 1.35], ground: [0.38, 0.35, 0.31], beam: [6.2, 4.9, 3.5], exposure: 0.74,
  },
];
const START_LOOK = LOOKS[4];

/** Shared by every material: `Object.assign(shader.uniforms, LIGHT)`. */
export const LIGHT = {
  /** Towards the light that casts shadows: the sun by day, the moon by night. */
  CITY_SUN: { value: START_SUN.clone() },
  /** Towards the sun itself, also when it is down. */
  citySkySun: { value: START_SUN.clone() },
  citySkyTint: { value: Array.from({ length: 8 }, () => new Vector3()) },
  /** Light from the whole sky and the ground, as nine numbers per colour. */
  citySh: { value: Array.from({ length: 9 }, () => new Vector3()) },
  cityGround: { value: new Vector3() },
  /** 0 by day, 1 at night. */
  cityNight: { value: 0 },
  /** 0 to 1: how many of the rooms that ever have a light on have it on now. */
  cityRooms: { value: 0 },
  /** Soft light and sunlight, compared with the start of the game. For things drawn without lighting. */
  cityAir: { value: new Vector3(1, 1, 1) },
  cityBeam: { value: new Vector3(1, 1, 1) },
  /** Street lamps and shop windows. */
  cityLamps: { value: new Vector3() },
  cityShops: { value: new Vector3() },
  /** Two explosions at once is plenty: place, and strength. */
  cityFlash: { value: [new Vector4(), new Vector4()] },
  /** The headlights of the car you drive: place and strength, and which way. */
  cityHead: { value: new Vector4() },
  cityHeadWay: { value: new Vector3(0, 0, 1) },
  /** Floodlight on the nearest landing pad: the middle of its deck, and strength. */
  cityPad: { value: new Vector4() },
  /** 1 while the player looks out from inside a car: a faint light in the cabin. */
  cityCabin: { value: 0 },
  /** Seconds, for things that blink. */
  cityClock: { value: 0 },
};

const DIRECTIONS = 160;
const SH_BASIS: number[][] = [];
const SH_WAY: Vector3[] = [];
for (let i = 0; i < DIRECTIONS; i++) {
  const y = 1 - (2 * (i + 0.5)) / DIRECTIONS;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963;
  const d = new Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  SH_WAY.push(d);
  const { x, z } = d;
  SH_BASIS.push([0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]);
}

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Daylight {
  /** 0 to 24. */
  hour = START_HOUR;
  readonly sun = new Vector3();
  readonly moon = new Vector3();
  /** Colour and strength of the light that casts shadows. */
  readonly beam = new Color();
  exposure = 0.8;
  private readonly c = new Vector3();

  constructor() {
    this.set(START_HOUR);
  }

  set(hour: number): void {
    this.hour = ((hour % 24) + 24) % 24;
    const { sun, moon } = this;
    skyPath(this.hour, sun);
    // Full moon: it stands where the sun was twelve hours ago.
    skyPath(this.hour + 12, moon);

    const look = this.read(sun.y);
    const u = LIGHT;
    const tints: Rgb[] = [look.horizon, look.horizonSun, look.middle, look.middleSun, look.zenith, look.halo, look.cloud, look.cloudSun];
    tints.forEach((t, i) => u.citySkyTint.value[i].set(...t));
    u.cityGround.value.set(...look.ground);
    u.citySkySun.value.copy(sun);
    this.exposure = look.exposure;

    // The two never shine at once, so the change of shadows is not seen.
    const byDay = sun.y > -0.01;
    u.CITY_SUN.value.copy(byDay ? sun : moon);
    const rise = byDay ? smooth(sun.y, 0.0, 0.1) : smooth(moon.y, 0.03, 0.3);
    if (byDay) this.beam.setRGB(look.beam[0] * rise, look.beam[1] * rise, look.beam[2] * rise);
    else this.beam.setRGB(0.16 * rise, 0.22 * rise, 0.34 * rise);

    const night = (u.cityNight.value = 1 - smooth(sun.y, -0.1, 0.1));
    u.cityRooms.value = this.rooms() * (1 - smooth(sun.y, -0.02, 0.24));
    u.cityLamps.value.set(1, 0.7, 0.42).multiplyScalar(2.7 * smooth(night, 0.25, 0.75));
    u.cityShops.value.set(1, 0.72, 0.42).multiplyScalar(1.5 * night * (0.35 + 0.65 * smooth(Math.abs(this.hour - 13), 11.4, 9.5)));
    this.gather();
    const lum = (v: Rgb) => v[0] * 0.3 + v[1] * 0.5 + v[2] * 0.2;
    u.cityAir.value.set(...look.middle).multiplyScalar(0.5).add(this.c.set(...look.horizon).multiplyScalar(0.5));
    const start = [0, 1, 2].map((k) => (START_LOOK.middle[k] + START_LOOK.horizon[k]) / 2);
    u.cityAir.value.set(u.cityAir.value.x / start[0], u.cityAir.value.y / start[1], u.cityAir.value.z / start[2]).lerp(this.c.setScalar(lum(look.middle) / lum(START_LOOK.middle)), 0.35);
    // Street light keeps mist and smoke from going black.
    u.cityAir.value.add(this.c.set(0.075, 0.056, 0.04).multiplyScalar(night));
    u.cityBeam.value.set(this.beam.r / START_LOOK.beam[0], this.beam.g / START_LOOK.beam[1], this.beam.b / START_LOOK.beam[2]);
  }

  /** People come home, sit up, go to bed, and get up. */
  private rooms(): number {
    const h = this.hour;
    const late = h < 12 ? h + 24 : h;
    if (late < 16) return 0.6;
    return 0.25 + 0.75 * smooth(late, 16.5, 19.3) - 0.62 * smooth(late, 22.7, 26.5) + 0.3 * smooth(late, 29, 31);
  }

  private read(up: number): Look {
    let i = 0;
    while (i < LOOKS.length - 2 && up > LOOKS[i + 1].up) i++;
    const [a, b] = [LOOKS[i], LOOKS[i + 1]];
    const t = Math.min(1, Math.max(0, (up - a.up) / (b.up - a.up)));
    const out = { up, exposure: a.exposure + (b.exposure - a.exposure) * t } as Record<keyof Look, unknown>;
    for (const k of ['horizon', 'horizonSun', 'middle', 'middleSun', 'zenith', 'halo', 'cloud', 'cloudSun', 'ground', 'beam'] as const) out[k] = a[k].map((v, n) => v + (b[k][n] - v) * t);
    return out as unknown as Look;
  }

  /** The same sum as `citySky` in the shader, averaged over its clouds, with the city below. */
  private sky(d: Vector3, out: Vector3): Vector3 {
    const t = LIGHT.citySkyTint.value;
    const { sun } = this;
    const up = Math.max(0, d.y);
    const flat = Math.hypot(d.x, d.z) || 1;
    const sunFlat = Math.hypot(sun.x, sun.z) || 1;
    const side = Math.max(0, ((d.x * sun.x + d.z * sun.z) / (flat * sunFlat)) * 0.5 + 0.5);
    const glow = Math.max(0, d.dot(sun));
    const [a, b] = [Math.pow(side, 2.4), side * side * side];
    const [m, z] = [smooth(up, 0, 0.24), smooth(up, 0.1, 0.9)];
    const g = 0.36 * glow ** 6 + 0.7 * glow ** 40 + 1.6 * glow ** 420;
    const below = 1 - smooth(d.y, -0.12, 0.02);
    const mist = 0.085 * smooth(d.y, 0.02, 0.22);
    const lit = 0.22 + 0.78 * glow ** 3;
    const at = (k: 'x' | 'y' | 'z') => {
      let c = t[0][k] + (t[1][k] - t[0][k]) * a;
      c += (t[2][k] + (t[3][k] - t[2][k]) * b - c) * m;
      c += (t[4][k] - c) * z;
      c += t[5][k] * g;
      c += (t[6][k] + (t[7][k] - t[6][k]) * lit - c) * mist;
      return c + (LIGHT.cityGround.value[k] - c) * below;
    };
    return out.set(at('x'), at('y'), at('z'));
  }

  private gather(): void {
    const sh = LIGHT.citySh.value;
    for (const v of sh) v.set(0, 0, 0);
    const w = (4 * Math.PI) / DIRECTIONS;
    for (let i = 0; i < DIRECTIONS; i++) {
      this.sky(SH_WAY[i], this.c);
      const basis = SH_BASIS[i];
      for (let k = 0; k < 9; k++) sh[k].addScaledVector(this.c, basis[k] * w);
    }
  }
}

/** 15.63 as 15:37. */
export function clockFace(hour: number): string {
  const m = Math.floor((((hour % 24) + 24) % 24) * 60 + 1e-6);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

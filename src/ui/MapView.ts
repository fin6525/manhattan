import { touching } from '../device';
import type { Challenges } from '../challenges/Challenges';
import { RING_TINT, TINT } from '../challenges/RingView';
import type { Course } from '../challenges/courses';
import { CityPlan, GRID, LAND, NORTH, PARK, Pad, Rect, WEST } from '../city/layout';

/** Pixels per metre of the drawing that both maps are cut from. */
const SCALE = 0.8;
/** Metres from the middle of the mini-map to its edge. */
const MINI_REACH = 210;

export interface Place {
  name: string;
  /** The apartment: go inside, not onto the roof. */
  home?: boolean;
  x: number;
  z: number;
}

export interface MapSubject {
  x: number;
  z: number;
  /** Which way the camera looks. */
  yaw: number;
  /** The car you left somewhere. */
  car: { x: number; z: number } | null;
  copters: readonly { x: number; z: number }[];
}

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/**
 * The mini-map in the corner and the big one that M opens. North is up on both.
 * Clicking either asks the game to put the player there.
 */
export class MapView {
  open = false;
  /** Asked to go somewhere. Returns false if nobody can stand there. */
  onGo: (x: number, z: number) => boolean = () => false;
  onHome: () => void = () => {};
  /** Asked to go to the start of a challenge. */
  onCourse: (course: Course) => void = () => {};
  /** Asked to go to a landing pad. */
  onPad: (pad: Pad) => void = () => {};
  /** Height of the ground or roof at a spot, or null over water. */
  heightAt: (x: number, z: number) => number | null = () => 0;
  onToggle: (open: boolean) => void = () => {};

  private readonly art: HTMLCanvasElement;
  private readonly mini = el<HTMLButtonElement>('minimap');
  private readonly miniCanvas = el<HTMLCanvasElement>('minimap-view');
  private readonly root = el('map');
  private readonly big = el<HTMLCanvasElement>('map-view');
  private readonly about = el('map-about');
  private readonly goButton = el<HTMLButtonElement>('map-go');
  private readonly list = el('map-places');
  private readonly courses = el('map-courses');
  private readonly left = el('map-left');
  private readonly me: MapSubject = { x: 0, z: 0, yaw: 0, car: null, copters: [] };
  private aim: { x: number; z: number; home?: boolean; course?: Course; pad?: Pad } | null = null;
  private clock = 0;
  private readonly home: { x: number; z: number };

  constructor(plan: CityPlan, private readonly challenges: Challenges) {
    this.home = plan.home;
    this.art = drawCity(plan);
    this.mini.addEventListener('click', (e) => {
      // From the keyboard there is no spot to go to, and a finger covers half of
      // this map: open the big one instead.
      if (e.detail === 0 || touching()) return this.onToggle(true);
      const r = this.mini.getBoundingClientRect();
      const k = (MINI_REACH * 2) / r.width;
      this.go(this.me.x + (e.clientX - r.left - r.width / 2) * k, this.me.z + (e.clientY - r.top - r.height / 2) * k);
    });
    el('map-close').addEventListener('click', () => this.onToggle(false));
    this.root.addEventListener('click', (e) => e.target === this.root && this.onToggle(false));
    // A mouse shows what is there before it clicks. A finger picks a spot, can
    // slide to a better one, and then says so with the button.
    for (const type of ['pointerdown', 'pointermove'] as const) this.big.addEventListener(type, (e) => this.point(this.toWorld(e)));
    this.big.addEventListener('pointerleave', () => !touching() && this.point(null));
    this.big.addEventListener('click', (e) => {
      if (touching()) return;
      const { x, z } = this.toWorld(e);
      this.go(x, z);
    });
    this.goButton.addEventListener('click', () => this.aim && this.go(this.aim.x, this.aim.z));
    for (const place of places(plan)) {
      this.list.append(this.entry(place.name, place, () => (place.home ? this.onHome() : this.go(place.x, place.z))));
    }
    for (const pad of plan.pads) el('map-pads').append(this.entry(pad.name, { x: pad.x, z: pad.z, pad }, () => this.onPad(pad)));
    window.addEventListener('resize', () => this.open && this.paint());
  }

  private entry(name: string, at: NonNullable<MapView['aim']>, act: () => void): HTMLLIElement {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', act);
    for (const on of ['pointerenter', 'focus']) button.addEventListener(on, () => !touching() && this.point(at));
    for (const off of ['pointerleave', 'blur']) button.addEventListener(off, () => !touching() && this.point(null));
    item.append(button);
    return item;
  }

  /** What is still to be won. */
  private listCourses(): void {
    const { open, total } = this.challenges;
    this.left.textContent = open.length ? `Challenges, ${open.length} of ${total} left` : 'All challenges done';
    this.courses.replaceChildren(
      ...open.map((course) => {
        const item = this.entry(course.name, { x: course.start.x, z: course.start.z, course }, () => this.onCourse(course));
        const by = document.createElement('span');
        by.textContent = course.mode === 'car' ? 'Car' : 'Web';
        item.firstElementChild!.append(by);
        item.style.setProperty('--tint', TINT[course.mode]);
        return item;
      }),
    );
    // Opened from the Home Screen there is no browser button for this.
    if (!open.length) this.courses.append(this.entry('Reload for six new ones', this.home, () => location.reload()));
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.hidden = !open;
    this.aim = null;
    if (open) {
      this.listCourses();
      this.paint();
      this.describe();
      this.root.querySelector('.legend')!.scrollTop = 0;
      if (!touching()) this.list.querySelector('button')?.focus({ preventScroll: true });
    }
  }

  update(dt: number, me: MapSubject): void {
    Object.assign(this.me, me);
    this.clock += dt;
    if (this.clock < 1 / 30) return;
    this.clock = 0;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(this.miniCanvas.clientWidth * ratio);
    if (size === 0) return;
    if (this.miniCanvas.width !== size) this.miniCanvas.width = this.miniCanvas.height = size;
    const c = this.miniCanvas.getContext('2d')!;
    const reach = MINI_REACH * SCALE;
    c.fillStyle = WATER;
    c.fillRect(0, 0, size, size);
    c.drawImage(this.art, (me.x - LAND.x0) * SCALE - reach, (me.z - LAND.z0) * SCALE - reach, reach * 2, reach * 2, 0, 0, size, size);
    const k = size / (MINI_REACH * 2);
    const pin = (x: number, z: number, home: boolean) => {
      const [dx, dz] = [(x - me.x) * k, (z - me.z) * k];
      if (Math.hypot(dx, dz) < size / 2) dot(c, size / 2 + dx, size / 2 + dz, 5 * ratio, home);
    };
    pin(this.home.x, this.home.z, true);
    if (me.car) pin(me.car.x, me.car.z, false);
    for (const h of me.copters) {
      const [dx, dz] = [(h.x - me.x) * k, (h.z - me.z) * k];
      if (Math.hypot(dx, dz) > 6 * ratio && Math.max(Math.abs(dx), Math.abs(dz)) < size / 2) copter(c, size / 2 + dx, size / 2 + dz, 5.4 * ratio);
    }
    this.pins(c, (x, z) => [size / 2 + (x - me.x) * k, size / 2 + (z - me.z) * k], ratio, size);
    marker(c, size / 2, size / 2, me.yaw, 8.5 * ratio);
  }

  /** Starts, or the way on during a challenge. With `edge`, the next hoop stays in view at the rim. */
  private pins(c: CanvasRenderingContext2D, at: (x: number, z: number) => [number, number], ratio: number, edge = 0): void {
    const { current, next, open } = this.challenges;
    if (!current) {
      // The nearest one always shows, at the rim if need be.
      const far = (o: Course) => Math.hypot(o.start.x - this.me.x, o.start.z - this.me.z);
      const nearest = open.reduce<Course | null>((best, o) => (best && far(best) <= far(o) ? best : o), null);
      for (const o of open) {
        const spot = at(o.start.x, o.start.z);
        disc(c, ...(edge && o === nearest ? hold(spot, edge, 9 * ratio) : spot), 5.2 * ratio, TINT[o.mode]);
      }
      return;
    }
    const ahead = current.rings.slice(next).map((r) => at(r.x, r.z));
    c.beginPath();
    for (const [x, y] of ahead) c.lineTo(x, y);
    c.strokeStyle = RING_TINT;
    c.globalAlpha = 0.55;
    c.lineWidth = 2.5 * ratio;
    c.lineJoin = 'round';
    c.stroke();
    c.globalAlpha = 1;
    for (const [x, y] of ahead.slice(1).reverse()) disc(c, x, y, 3 * ratio, RING_TINT);
    if (!ahead.length) return;
    disc(c, ...(edge ? hold(ahead[0], edge, 11 * ratio) : ahead[0]), 6.4 * ratio, RING_TINT);
  }

  private go(x: number, z: number): void {
    if (!this.onGo(x, z)) {
      this.about.textContent = 'That is the river. Pick a spot on land.';
    }
  }

  private toWorld(e: MouseEvent): { x: number; z: number } {
    const r = this.big.getBoundingClientRect();
    return {
      x: LAND.x0 + ((e.clientX - r.left) / r.width) * (LAND.x1 - LAND.x0),
      z: LAND.z0 + ((e.clientY - r.top) / r.height) * (LAND.z1 - LAND.z0),
    };
  }

  private point(at: MapView['aim']): void {
    this.aim = at;
    this.paint();
    this.describe();
  }

  private describe(): void {
    this.goButton.hidden = !touching();
    this.goButton.disabled = !this.aim || this.heightAt(this.aim.x, this.aim.z) === null;
    if (!this.aim) {
      this.about.textContent = touching() ? 'Tap a spot on the map, or pick a place.' : 'Click anywhere to go there.';
      return;
    }
    if (this.aim.course) {
      const { mode, rings, style } = this.aim.course;
      const way = mode === 'car' ? 'By car. You are lent one if you need it.' : 'On webs, from a roof.';
      this.about.textContent = `${way} ${style === 'trial' ? 'Any route to one finish.' : `${rings.length} rings.`}`;
      return;
    }
    if (this.aim.pad) {
      this.about.textContent = `Landing pad, ${Math.round(this.aim.pad.y)} m up`;
      return;
    }
    if (this.aim.home) {
      this.about.textContent = 'Your apartment';
      return;
    }
    const h = this.heightAt(this.aim.x, this.aim.z);
    this.big.style.cursor = h === null ? 'not-allowed' : 'crosshair';
    this.about.textContent = h === null ? 'River' : h < 1 ? 'Street level' : `Rooftop, ${Math.round(h)} m up`;
  }

  private paint(): void {
    const { big, me } = this;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(big.clientWidth * ratio);
    const h = Math.round(big.clientHeight * ratio);
    if (big.width !== w || big.height !== h) {
      big.width = w;
      big.height = h;
    }
    const c = big.getContext('2d')!;
    const k = w / (LAND.x1 - LAND.x0);
    c.imageSmoothingQuality = 'high';
    c.drawImage(this.art, 0, 0, w, h);
    dot(c, (this.home.x - LAND.x0) * k, (this.home.z - LAND.z0) * k, 6 * ratio, true);
    if (me.car) dot(c, (me.car.x - LAND.x0) * k, (me.car.z - LAND.z0) * k, 6 * ratio, false);
    for (const h of me.copters) copter(c, (h.x - LAND.x0) * k, (h.z - LAND.z0) * k, 6.4 * ratio);
    this.pins(c, (x, z) => [(x - LAND.x0) * k, (z - LAND.z0) * k], ratio);
    marker(c, (me.x - LAND.x0) * k, (me.z - LAND.z0) * k, me.yaw, 9 * ratio);
    if (this.aim) {
      const [x, y] = [(this.aim.x - LAND.x0) * k, (this.aim.z - LAND.z0) * k];
      c.lineWidth = 2 * ratio;
      for (const [r, colour] of [[9, '#0c1114'], [7, '#ffffff']] as const) {
        c.strokeStyle = colour;
        c.beginPath();
        c.arc(x, y, r * ratio, 0, Math.PI * 2);
        c.stroke();
      }
    }
  }
}

const WATER = '#17313c';

/** Home is a green house, your car an orange square. */
function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, home: boolean): void {
  c.beginPath();
  if (home) {
    c.moveTo(x, y - r * 1.25);
    c.lineTo(x + r * 1.15, y - r * 0.15);
    c.lineTo(x + r * 0.8, y - r * 0.15);
    c.lineTo(x + r * 0.8, y + r);
    c.lineTo(x - r * 0.8, y + r);
    c.lineTo(x - r * 0.8, y - r * 0.15);
    c.lineTo(x - r * 1.15, y - r * 0.15);
  } else c.rect(x - r * 0.62, y - r * 0.9, r * 1.24, r * 1.8);
  c.closePath();
  c.fillStyle = home ? '#19a37e' : '#ff7a2e';
  c.strokeStyle = '#ffffff';
  c.lineWidth = r * 0.36;
  c.lineJoin = 'round';
  c.stroke();
  c.fill();
}

/** A helicopter from above: a white disc with a dark H. */
function copter(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = '#ffffff';
  c.strokeStyle = '#0c1114';
  c.lineWidth = r * 0.36;
  c.stroke();
  c.fill();
  c.beginPath();
  const [w, h] = [r * 0.36, r * 0.52];
  for (const side of [-w, w]) {
    c.moveTo(x + side, y - h);
    c.lineTo(x + side, y + h);
  }
  c.moveTo(x - w, y);
  c.lineTo(x + w, y);
  c.lineWidth = r * 0.3;
  c.stroke();
}

/** Keeps a spot inside a square map, `rim` from its edge, in the same direction from the middle. */
function hold([x, y]: [number, number], size: number, rim: number): [number, number] {
  const [dx, dy] = [x - size / 2, y - size / 2];
  const over = Math.max(1, Math.abs(dx) / (size / 2 - rim), Math.abs(dy) / (size / 2 - rim));
  return [size / 2 + dx / over, size / 2 + dy / over];
}

function disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.strokeStyle = '#0c1114';
  c.lineWidth = r * 0.7;
  c.stroke();
  c.fillStyle = colour;
  c.fill();
}

/** An arrowhead that points where the camera looks. */
function marker(c: CanvasRenderingContext2D, x: number, y: number, yaw: number, r: number): void {
  c.save();
  c.translate(x, y);
  // Yaw 0 looks south, which is down on the map.
  c.rotate(Math.PI - yaw);
  c.beginPath();
  c.moveTo(0, -r * 1.25);
  c.lineTo(r * 0.85, r);
  c.lineTo(0, r * 0.5);
  c.lineTo(-r * 0.85, r);
  c.closePath();
  c.fillStyle = '#ffb02e';
  c.strokeStyle = '#0c1114';
  c.lineWidth = r * 0.26;
  c.lineJoin = 'round';
  c.stroke();
  c.fill();
  c.restore();
}

function drawCity(plan: CityPlan): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((LAND.x1 - LAND.x0) * SCALE);
  canvas.height = Math.round((LAND.z1 - LAND.z0) * SCALE);
  const c = canvas.getContext('2d')!;
  c.scale(SCALE, SCALE);
  c.translate(-LAND.x0, -LAND.z0);
  const rect = (r: Rect, colour: string, grow = 0) => {
    c.fillStyle = colour;
    c.fillRect(r.x0 - grow, r.z0 - grow, r.x1 - r.x0 + grow * 2, r.z1 - r.z0 + grow * 2);
  };
  rect(LAND, '#8d9a94');
  // Everything inside the promenade starts as road.
  rect({ x0: WEST - GRID.avenue / 2, x1: -WEST + GRID.avenue / 2, z0: NORTH - GRID.street / 2, z1: -NORTH + GRID.street / 2 }, '#39454a');
  for (const s of plan.slabs) rect(s, '#75827f');
  for (const p of plan.plazas) rect(p, '#9aa59f');
  rect(plan.park, '#4e7650');
  c.fillStyle = '#5f8a5c';
  c.beginPath();
  c.ellipse((plan.park.x0 + plan.park.x1) / 2, (plan.park.z0 + plan.park.z1) / 2, 62, 120, 0, 0, Math.PI * 2);
  c.fill();
  for (const t of plan.trees) {
    if (t.x < plan.park.x0 || t.x > plan.park.x1 || t.z < plan.park.z0 || t.z > plan.park.z1) continue;
    c.fillStyle = t.hue > 0.6 ? '#8a7a3e' : '#3c6242';
    c.beginPath();
    c.arc(t.x, t.z, 3.4 * t.scale, 0, Math.PI * 2);
    c.fill();
  }
  // Roofs: the taller, the paler. A thin shadow to the south-east gives them height.
  for (const b of plan.buildings) {
    for (const t of b.tiers) {
      const lift = Math.min(6, 1 + (t.y1 - t.y0) / 34);
      rect({ x0: t.x0 + lift, x1: t.x1 + lift, z0: t.z0 + lift, z1: t.z1 + lift }, 'rgb(12 17 20 / 0.34)');
    }
    for (const t of b.tiers) {
      const v = Math.min(1, t.y1 / 235);
      const mix = (a: number, z: number) => Math.round(a + (z - a) * v ** 0.75);
      rect(t, `rgb(${mix(104, 247)} ${mix(112, 238)} ${mix(116, 220)})`);
      c.strokeStyle = 'rgb(12 17 20 / 0.4)';
      c.lineWidth = 0.9;
      c.strokeRect(t.x0, t.z0, t.x1 - t.x0, t.z1 - t.z0);
    }
  }
  return canvas;
}

/** Spots worth a visit, found in the plan rather than written down. */
function places(plan: CityPlan): Place[] {
  const middle = (r: Rect) => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 });
  /** The tallest building between two rows of blocks, on a clear bit of its roof. */
  const tallest = (r0: number, r1: number) => {
    const z = (r: number) => NORTH + r * GRID.pitchZ;
    let best = plan.buildings[0];
    let height = 0;
    for (const b of plan.buildings) {
      const top = b.tiers[b.tiers.length - 1];
      if (b.crown !== 'none' || top.z0 < z(r0) || top.z1 > z(r1) || top.y1 <= height) continue;
      best = b;
      height = top.y1;
    }
    const top = best.tiers[best.tiers.length - 1];
    return { x: middle(top).x, z: top.z1 - 0.25 };
  };
  return [
    { name: 'Home', x: plan.home.x, z: plan.home.z, home: true },
    { name: 'Park meadow', ...middle(plan.park) },
    { name: 'Uptown rooftops', ...tallest(0, 2) },
    { name: 'Midtown towers', ...tallest(PARK.r1 + 1, 16) },
    { name: 'Downtown towers', ...tallest(20, GRID.rows) },
    { name: 'West waterfront', x: LAND.x0 + 6, z: 0 },
    { name: 'Bridge view', x: LAND.x1 - 6, z: 560 },
    { name: 'Southern tip', x: 60, z: LAND.z1 - 6 },
  ];
}

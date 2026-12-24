import type { Challenges } from '../challenges/Challenges';
import { Course, Medal } from '../challenges/courses';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const NAMES: Record<Medal, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

/** 83.27 as 1:23.2. Cut off, not rounded, so that it never shows a time that was not reached. */
export function clock(s: number, tenths = true): string {
  const t = Math.floor(s * 10 + 1e-6);
  const whole = Math.floor(t / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}${tenths ? `.${t % 10}` : ''}`;
}

const metres = (d: number) => (d < 995 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);

/** The panel at the top while there is a challenge, and the big words in the middle. */
export class RaceHud {
  private readonly panel = el('race');
  private readonly name = el('race-name');
  private readonly time = el('race-time');
  private readonly ring = el('race-ring');
  private readonly medals = el('race-medals');
  private readonly way = el('race-way');
  private readonly arrow = el('race-arrow');
  private readonly far = el('race-far');
  private readonly banner = el('banner');
  private readonly big = el('banner-big');
  private readonly small = el('banner-small');
  private left = 0;
  private listed = '';

  /** Big words for a while. `look` is a medal, or a style of its own. */
  say(big: string, small: string, look: Medal | 'count' | 'lost', seconds: number): void {
    this.big.textContent = big;
    this.small.textContent = small;
    this.small.hidden = !small;
    this.banner.dataset.look = look;
    this.banner.hidden = false;
    // Starts the little pop again.
    this.big.style.animation = 'none';
    void this.big.offsetWidth;
    this.big.style.animation = '';
    this.left = seconds;
  }

  hush(): void {
    this.left = 0;
    this.banner.hidden = true;
  }

  /** `at` is the start marker you stand in, if any. */
  update(dt: number, c: Challenges, at: Course | null, me: { x: number; y: number; z: number; yaw: number }): void {
    if (this.left > 0 && (this.left -= dt) <= 0) this.banner.hidden = true;
    const course = c.current ?? at;
    this.panel.hidden = !course;
    if (!course) return;
    const racing = c.busy;
    this.text(this.name, course.name);
    this.panel.classList.toggle('racing', racing);
    const now = c.phase === 'go' ? c.clock : 0;
    this.text(this.time, clock(now));
    const count = course.rings.length;
    this.text(this.ring, racing ? (c.wrongWay ? (course.mode === 'car' ? 'Only counts in a car' : 'Only counts on webs') : count === 1 ? 'Reach the finish' : `Ring ${Math.min(c.next + 1, count)} of ${count}`) : `${course.mode === 'car' ? 'By car' : 'On webs'}, ${metres(course.length)}, ${count === 1 ? 'any route' : `${count} rings`}`);
    this.ring.classList.toggle('warn', racing && c.wrongWay);
    this.list(course, racing ? now : 0);
    const to = c.target;
    this.way.hidden = !to || !racing;
    if (to && racing) {
      const [dx, dz] = [to.x - me.x, to.z - me.z];
      // Yaw grows to the left, the page turns to the right.
      this.arrow.style.transform = `rotate(${(me.yaw - Math.atan2(dx, dz)).toFixed(2)}rad)`;
      this.text(this.far, metres(Math.hypot(dx, dz, course.mode === 'web' ? to.y - me.y : 0)));
    }
  }

  private text(node: HTMLElement, words: string): void {
    if (node.textContent !== words) node.textContent = words;
  }

  private list(course: Course, now: number): void {
    const line = course.id + (['gold', 'silver', 'bronze'] as const).map((m) => (now > course.times[m] ? '-' : '+')).join('');
    if (line === this.listed) return;
    this.listed = line;
    this.medals.replaceChildren(
      ...(['gold', 'silver', 'bronze'] as const).map((m) => {
        const item = document.createElement('li');
        item.dataset.medal = m;
        item.classList.toggle('gone', now > course.times[m]);
        item.append(document.createElement('i'), `${NAMES[m]} ${clock(course.times[m], false)}`);
        return item;
      }),
    );
  }
}

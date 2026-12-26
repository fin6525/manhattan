import { clockFace } from '../city/daylight';
import { onTouching, touching } from '../device';
import { PlayerController } from '../player/PlayerController';

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in index.html`);
  return node as T;
};

/** The keys that the hints name, as key codes. */
const CODES: Record<string, string> = { E: 'KeyE', Q: 'KeyQ', R: 'KeyR', X: 'KeyX', F: 'KeyF', V: 'KeyV' };

export type Prompt = 'start' | 'paused' | 'lost' | 'none';

/** Speed, height and state in the corner, and the click-to-play prompt. */
export class Hud {
  onPlay: () => void = () => {};
  onDress: () => void = () => {};
  onMap: () => void = () => {};
  private readonly map = el('show-map');
  private readonly menu = el('menu');
  private readonly speed = el('speed');
  private readonly altitude = el('altitude');
  private readonly state = el('state');
  private readonly prompt = el('prompt');
  private readonly play = el<HTMLButtonElement>('play');
  private readonly note = el('note');
  private readonly rush = el('rush');
  private readonly muted = el('muted');
  private readonly hint = el('hint');
  private readonly clock = el('clock');
  private told = '';
  private hinted = '';
  private dead = false;
  private shown = 0;
  private last = '';

  constructor() {
    this.play.addEventListener('click', () => (this.dead ? location.reload() : this.onPlay()));
    this.prompt.addEventListener('click', (e) => {
      if (e.target === this.prompt && !this.dead && !touching() && !document.body.classList.contains('dressing')) this.onPlay();
    });
    el('dress').addEventListener('click', () => this.onDress());
    this.map.addEventListener('click', () => this.onMap());
    onTouching(() => (this.hinted = '?'));
  }

  setPrompt(prompt: Prompt, note = ''): void {
    this.prompt.hidden = prompt === 'none';
    document.body.classList.toggle('playing', prompt === 'none');
    this.dead = prompt === 'lost';
    this.play.textContent = this.dead ? 'Reload' : prompt === 'paused' ? 'Carry on' : 'Play';
    this.note.textContent = note;
    this.map.hidden = prompt !== 'paused';
    if (prompt !== 'start') document.body.classList.add('started');
    if (prompt === 'none') this.play.blur();
  }

  /** Swaps the main menu for the clothes and back. */
  setDressing(on: boolean): void {
    this.menu.hidden = on;
    document.body.classList.toggle('dressing', on);
    if (!on) el('dress').focus({ preventScroll: true });
  }

  setMuted(muted: boolean): void {
    this.muted.hidden = !muted;
  }

  /** What E and Q would do right now: pairs of a key and a few words. */
  setHints(hints: readonly (readonly [key: string, words: string])[]): void {
    // On a touch screen each one is a button, and the steering has buttons already.
    const touch = touching();
    if (touch) hints = hints.filter(([key]) => CODES[key]);
    const line = hints.map((h) => h.join(' ')).join('|');
    if (line === this.hinted) return;
    this.hinted = line;
    this.hint.replaceChildren(
      ...hints.map(([key, words]) => {
        const item = document.createElement(touch ? 'button' : 'span');
        if (touch) {
          item.dataset.key = CODES[key];
          item.textContent = words;
          return item;
        }
        const cap = document.createElement('kbd');
        cap.textContent = key;
        item.append(cap, ` ${words}`);
        return item;
      }),
    );
    this.hint.hidden = !hints.length;
  }

  update(dt: number, p: PlayerController, hour: number): void {
    // Metres per second to miles per hour. Eased, so the digits can be read.
    this.shown += (p.speed * 2.23694 - this.shown) * Math.min(1, dt * 12);
    const speed = String(Math.round(this.shown));
    const altitude = String(Math.max(0, Math.round(p.altitude)));
    const state = p.indoors ? 'HOME' : p.state === 'GROUND' ? (p.onStreet ? 'STREET' : 'ROOF') : p.state === 'DRIVE' ? (p.seat.flying ? 'FLYING' : 'DRIVING') : p.state;
    const time = clockFace(hour);
    if (time !== this.told) this.clock.textContent = this.told = time;
    const line = `${speed} ${altitude} ${state}`;
    if (line !== this.last) {
      this.last = line;
      this.speed.textContent = speed;
      this.altitude.textContent = altitude;
      if (this.state.textContent !== state) this.state.textContent = state;
    }
    // Edges of the view darken a little at speed.
    this.rush.style.opacity = String(Math.min(1, Math.max(0, (p.speed - 30) / 45)).toFixed(2));
  }
}

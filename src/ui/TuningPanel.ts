import { clockFace } from '../city/daylight';
import { Tuning, tuning } from '../config';

type NumberKey = { [K in keyof Tuning]: Tuning[K] extends number ? K : never }[keyof Tuning];
type FlagKey = { [K in keyof Tuning]: Tuning[K] extends boolean ? K : never }[keyof Tuning];

interface Slider {
  key: NumberKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** How the value reads next to the label. */
  show: (v: number) => string;
}

const SLIDERS: Slider[] = [
  { key: 'hour', label: 'Time of day', min: 0, max: 24, step: 0.05, show: clockFace },
  { key: 'dayLength', label: 'Length of a day', min: 2, max: 60, step: 1, show: (v) => `${v.toFixed(0)} min` },
  { key: 'gravity', label: 'Gravity', min: 5, max: 45, step: 0.5, show: (v) => `${v.toFixed(1)} m/s²` },
  { key: 'ropeMaxLength', label: 'Rope max length', min: 30, max: 140, step: 1, show: (v) => `${v.toFixed(0)} m` },
  { key: 'swingAssist', label: 'Swing assist', min: 0, max: 1.5, step: 0.05, show: (v) => `${Math.round(v * 100)}%` },
  { key: 'fov', label: 'Field of view', min: 45, max: 95, step: 1, show: (v) => `${v.toFixed(0)}°` },
  { key: 'releasePop', label: 'Release pop', min: 0, max: 2.5, step: 0.05, show: (v) => `${Math.round(v * 100)}%` },
  { key: 'volume', label: 'Sound volume', min: 0, max: 1, step: 0.05, show: (v) => (v === 0 ? 'Off' : `${Math.round(v * 100)}%`) },
  { key: 'mouseSensitivity', label: 'Look speed', min: 0.0005, max: 0.006, step: 0.0001, show: (v) => (v * 1000).toFixed(1) },
];

const FLAGS: { key: FlagKey; label: string }[] = [
  { key: 'timePasses', label: 'Time passes by itself' },
  { key: 'firstPerson', label: 'First person on foot and at the controls' },
  { key: 'speedLines', label: 'Speed lines while swinging' },
  { key: 'autoRelease', label: 'Webs let go by themselves' },
  { key: 'autoChain', label: 'Holding Space or Swing fires the next web' },
  { key: 'invertY', label: 'Invert looking up and down' },
];

/** The drawer on the right: live sliders, plus a debug view and frame stats. */
export class TuningPanel {
  open = false;
  debug = false;
  onToggle: (open: boolean) => void = () => {};
  private readonly root = document.getElementById('tuning')!;
  private readonly tab = document.getElementById('tuning-tab') as HTMLButtonElement;
  private readonly body = document.getElementById('tuning-body')!;
  private readonly stats: HTMLElement;
  private readonly defaults: Tuning = { ...tuning };
  private readonly refresh: (() => void)[] = [];
  private frames = 0;
  private clock = 0;
  private showHour = () => {};

  constructor() {
    this.tab.addEventListener('click', () => {
      this.tab.blur();
      this.onToggle(!this.open);
    });
    for (const s of SLIDERS) this.addSlider(s);
    for (const f of FLAGS) this.addFlag(f.label, () => tuning[f.key], (v) => (tuning[f.key] = v));
    this.addFlag('Show web search and rope', () => this.debug, (v) => (this.debug = v));

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'plain';
    reset.textContent = 'Reset values';
    reset.addEventListener('click', () => {
      Object.assign(tuning, this.defaults);
      this.sync();
      reset.blur();
    });
    this.stats = document.createElement('p');
    this.stats.className = 'stats';
    this.body.append(reset, this.stats);
  }

  /** Something else changed a value. */
  sync(): void {
    this.refresh.forEach((r) => r());
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('open', open);
    document.body.classList.toggle('tuned', open);
    this.tab.setAttribute('aria-expanded', String(open));
    this.tab.textContent = open ? 'Close' : 'Tuning';
    this.body.toggleAttribute('inert', !open);
  }

  private addSlider(s: Slider): void {
    const row = document.createElement('label');
    row.className = 'slider';
    const name = document.createElement('span');
    name.textContent = s.label;
    const value = document.createElement('output');
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(s.min);
    input.max = String(s.max);
    input.step = String(s.step);
    const show = () => {
      input.value = String(tuning[s.key]);
      value.textContent = s.show(tuning[s.key]);
      input.style.setProperty('--fill', `${((tuning[s.key] - s.min) / (s.max - s.min)) * 100}%`);
    };
    if (s.key === 'hour') this.showHour = () => document.activeElement !== input && show();
    input.addEventListener('input', () => {
      tuning[s.key] = Number(input.value);
      show();
    });
    // Give the keyboard back to the game once the slider is let go.
    input.addEventListener('pointerup', () => input.blur());
    row.append(name, value, input);
    this.body.append(row);
    this.refresh.push(show);
    show();
  }

  private addFlag(label: string, get: () => boolean, set: (v: boolean) => void): void {
    const row = document.createElement('label');
    row.className = 'flag';
    const input = document.createElement('input');
    input.type = 'checkbox';
    const show = () => (input.checked = get());
    input.addEventListener('change', () => {
      set(input.checked);
      input.blur();
    });
    row.append(input, label);
    this.body.append(row);
    this.refresh.push(show);
    show();
  }

  /** Call once per frame; the text changes twice a second. */
  tick(dt: number, info: () => string): void {
    this.frames++;
    this.clock += dt;
    if (this.clock < 0.5) return;
    if (this.open && tuning.timePasses) this.showHour();
    if (this.open) this.stats.textContent = `${Math.round(this.frames / this.clock)} fps\n${info()}`;
    this.frames = this.clock = 0;
  }
}

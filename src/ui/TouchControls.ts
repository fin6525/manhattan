import { onTouching, touching } from '../device';
import type { Input } from '../player/Input';
import { clamp } from '../physics/math';

const el = (id: string): HTMLElement => document.getElementById(id)!;

/** What the buttons need to know to say what they do. */
export interface TouchState {
  /** What the player is doing, or FLY at the controls of a helicopter. */
  state: string;
  racing: boolean;
  muted: boolean;
  /** The rocket launcher can be fired. */
  armed: boolean;
  first: boolean;
}

/**
 * The on-screen controls. Every button presses a key of the keyboard version, so
 * both play by the same rules. The stick on the left is W A S D; a finger
 * anywhere else turns the view, also one that is holding a button down.
 */
export class TouchControls {
  /** A short tap on the city, in page pixels. */
  onTap: (x: number, y: number) => void = () => {};

  private readonly zone = el('stick-zone');
  private readonly stick = el('stick');
  private readonly knob = el('stick-knob');
  private readonly swing = el('pad-swing');
  private readonly dive = el('pad-dive');
  private readonly horn = el('pad-horn');
  private readonly rocket = el('pad-rocket');
  private readonly sound = el('tool-sound');
  private readonly view = el('tool-view');
  /** The finger on the stick, and the middle of the stick. */
  private thumb: number | null = null;
  private x0 = 0;
  private y0 = 0;
  /** Fingers that turn the view, and the button each may be holding. */
  private readonly fingers = new Map<number, { x: number; y: number; moved: number; since: number; pad: HTMLElement | null }>();
  private shown = '';

  constructor(private readonly input: Input, canvas: HTMLElement) {
    // Stops Safari from zooming, selecting or showing its magnifier.
    for (const node of [canvas, this.zone, el('pads'), el('hint')]) {
      node.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    }
    for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    document.addEventListener('contextmenu', (e) => touching() && e.preventDefault());

    this.zone.addEventListener('pointerdown', (e) => {
      if (this.thumb !== null || e.pointerType !== 'touch') return;
      this.thumb = e.pointerId;
      const r = this.radius;
      const pad = r + 10;
      this.x0 = Math.max(e.clientX, pad);
      this.y0 = Math.min(e.clientY, window.innerHeight - pad);
      this.stick.classList.add('held');
      this.push(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && this.track(e, null));
    for (const pad of document.querySelectorAll<HTMLElement>('#pads [data-key]')) {
      pad.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        this.track(e, pad);
        pad.classList.add('held');
        input.press(pad.dataset.key!, true);
      });
    }
    // The words over the buttons change as you play, so listen on what holds them.
    el('hint').addEventListener('pointerdown', (e) => {
      const pill = (e.target as HTMLElement).closest<HTMLElement>('[data-key]');
      if (!pill || e.pointerType !== 'touch') return;
      this.track(e, null, true);
      this.tap(pill.dataset.key!);
    });
    for (const tool of document.querySelectorAll<HTMLElement>('#tools [data-key]')) tool.addEventListener('click', () => this.tap(tool.dataset.key!));

    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.lift(e, true));
    window.addEventListener('pointercancel', (e) => this.lift(e, false));
    window.addEventListener('blur', () => this.letGo());
    onTouching((on) => !on && this.letGo());
  }

  /** Takes every finger off: a menu has come up. */
  letGo(): void {
    this.rest();
    for (const f of this.fingers.values()) this.release(f.pad);
    this.fingers.clear();
  }

  update({ state, racing, muted, armed, first }: TouchState): void {
    const line = `${state} ${racing} ${muted} ${armed} ${first}`;
    if (line === this.shown) return;
    this.shown = line;
    const driving = state === 'DRIVE';
    this.swing.textContent = driving ? 'Brake' : state === 'FLY' ? 'Up' : 'Swing';
    this.dive.textContent = state === 'FLY' ? 'Down' : state === 'GROUND' ? 'Sprint' : state === 'WALL' ? 'Let go' : 'Dive';
    this.dive.hidden = driving;
    this.horn.hidden = !driving;
    this.rocket.hidden = !armed;
    document.body.classList.toggle('armed', armed);
    this.view.classList.toggle('off', !first);
    this.view.setAttribute('aria-pressed', String(first));
    // R means something else during a challenge, and has its own button then.
    el('tool-home').hidden = racing;
    this.sound.classList.toggle('off', muted);
    this.sound.setAttribute('aria-pressed', String(!muted));
    // A button that went away under a finger is no longer held.
    for (const f of this.fingers.values()) {
      if (f.pad?.hidden) {
        this.release(f.pad);
        f.pad = null;
      }
    }
  }

  private get radius(): number {
    return this.stick.offsetWidth * 0.42;
  }

  private tap(code: string): void {
    this.input.press(code, true);
    this.input.press(code, false);
  }

  private track(e: PointerEvent, pad: HTMLElement | null, still = false): void {
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: still ? 99 : 0, since: e.timeStamp, pad });
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.thumb) return this.push(e.clientX, e.clientY);
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const [dx, dy] = [e.clientX - f.x, e.clientY - f.y];
    f.x = e.clientX;
    f.y = e.clientY;
    f.moved += Math.hypot(dx, dy);
    // A thumb pressing a button always rolls a little; that is not a turn.
    if (f.pad && f.moved < 7) return;
    // A swipe over a third of the screen is about a third of the way round.
    const gain = clamp(2800 / Math.max(window.innerWidth, window.innerHeight), 2.2, 3.4);
    this.input.turn(dx * gain, dy * gain * 0.8);
  }

  private lift(e: PointerEvent, done: boolean): void {
    if (e.pointerId === this.thumb) return this.rest();
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    this.release(f.pad);
    if (done && !f.pad && f.moved < 9 && e.timeStamp - f.since < 280) this.onTap(e.clientX, e.clientY);
  }

  private release(pad: HTMLElement | null): void {
    if (!pad) return;
    pad.classList.remove('held');
    this.input.press(pad.dataset.key!, false);
  }

  /** The stick follows a thumb that slides past its edge, so turning back is always quick. */
  private push(x: number, y: number): void {
    const r = this.radius;
    let [dx, dy] = [x - this.x0, y - this.y0];
    const d = Math.hypot(dx, dy);
    if (d > r) {
      this.x0 += dx * (1 - r / d);
      this.y0 += dy * (1 - r / d);
      dx *= r / d;
      dy *= r / d;
    }
    const box = this.zone.getBoundingClientRect();
    this.stick.style.left = `${this.x0 - box.left}px`;
    this.stick.style.top = `${this.y0 - box.top}px`;
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // Each way on its own, and full before the corner, so a diagonal is as good as W and A together.
    const axis = (v: number) => Math.sign(v) * clamp((Math.abs(v) / r - 0.2) / 0.48, 0, 1);
    this.input.stick.x = axis(dx);
    this.input.stick.y = -axis(dy);
  }

  private rest(): void {
    this.thumb = null;
    this.input.stick.x = this.input.stick.y = 0;
    this.stick.classList.remove('held');
    this.stick.style.left = this.stick.style.top = this.knob.style.transform = '';
  }
}

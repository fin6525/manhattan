import { touching } from '../device';
import { clamp } from '../physics/math';
import { PlayerInput } from './PlayerController';

/** Keys the game uses, so the page never scrolls or shifts focus instead. */
const GAME_KEYS = new Set(['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyR', 'KeyT', 'KeyM', 'KeyN', 'KeyE', 'KeyQ', 'KeyH', 'KeyX', 'KeyF', 'KeyV', 'ShiftLeft', 'ShiftRight', 'Tab']);

/**
 * Keyboard and mouse. Codes, not letters, so any keyboard layout works. The
 * on-screen controls press the same keys through `press`, `stick` and `turn`.
 */
export class Input {
  /** Mouse is captured. */
  locked = false;
  onLock: (locked: boolean) => void = () => {};
  onReset: () => void = () => {};
  onTune: () => void = () => {};
  onMute: () => void = () => {};
  onMap: () => void = () => {};
  /** E: get in or out, open what is in front of you. */
  onUse: () => void = () => {};
  /** X: give up a challenge. */
  onQuit: () => void = () => {};
  /** Q or a click: throw a web at a car. */
  onPull: () => void = () => {};
  /** F or the right mouse button: fire the rocket launcher. */
  onFire: () => void = () => {};
  /** V: first person, or back behind the player. */
  onView: () => void = () => {};
  /** Esc, when there was no captured mouse for the browser to let go of. */
  onEscape: () => void = () => {};

  /** The on-screen stick, -1..1: right and forward. */
  readonly stick = { x: 0, y: 0 };

  /** True while a menu has the keyboard. */
  menus: () => boolean = () => false;

  private readonly down = new Set<string>();
  /** Space presses and releases, in order; each physics step takes one. */
  private readonly webEdges: boolean[] = [];
  private web = false;
  private dx = 0;
  private dy = 0;
  private dragging = false;
  private wantsLock = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseAll());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      // Keys stay down: opening the drawer must not drop the web you hang on.
      this.dragging = false;
      this.onLock(this.locked);
    });
    // Dragging also turns the camera, for when the mouse cannot be captured.
    canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      if (this.locked && e.button === 0) this.onPull();
      if (e.button === 2 && !this.menus()) this.press('KeyF', true);
    });
    window.addEventListener('mouseup', (e) => {
      this.dragging = false;
      if (e.button === 2) this.lift('KeyF');
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked && !this.dragging) return;
      // Some browsers report one huge jump as the pointer locks; ignore those.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Asks the browser to capture the mouse. Must come from a click or a key. */
  async capture(): Promise<boolean> {
    // Phones and tablets have no pointer to capture.
    if (touching() || !this.canvas.requestPointerLock) return false;
    this.wantsLock = true;
    for (let attempt = 0; attempt < 2 && this.wantsLock; attempt++) {
      try {
        await this.canvas.requestPointerLock();
        return true;
      } catch {
        // Chrome refuses for about a second after Esc, so give it one more go.
        if (attempt === 0) await new Promise((done) => setTimeout(done, 1300));
      }
    }
    return false;
  }

  free(): void {
    this.wantsLock = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private key(e: KeyboardEvent, pressed: boolean): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement && e.code !== 'KeyT' && !this.menus()) return;
    // Menus keep their own keys: Space and Tab have work to do there.
    if (this.menus()) {
      if (pressed && !e.repeat && e.code === 'Escape') this.onEscape();
      else if (pressed && !e.repeat && e.code === 'KeyM') this.onMap();
      if (!pressed) this.lift(e.code);
      return;
    }
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.press(e.code, pressed);
  }

  /** A key goes down or up, on a keyboard or on the screen. */
  press(code: string, pressed: boolean): void {
    if (!pressed) return this.lift(code);
    if (this.down.has(code)) return;
    this.down.add(code);
    if (code === 'Space') this.webEdges.push(true);
    if (code === 'KeyR') this.onReset();
    if (code === 'KeyT') this.onTune();
    if (code === 'KeyM') this.onMap();
    if (code === 'KeyN') this.onMute();
    if (code === 'KeyE') this.onUse();
    if (code === 'KeyQ') this.onPull();
    if (code === 'KeyX') this.onQuit();
    if (code === 'KeyF') this.onFire();
    if (code === 'KeyV') this.onView();
    if (code === 'Escape' && !this.locked) this.onEscape();
  }

  /** Turns the view, in pixels of mouse travel. */
  turn(dx: number, dy: number): void {
    this.dx += dx;
    this.dy += dy;
  }

  /** Also for a key let go while a menu was up. */
  private lift(code: string): void {
    if (this.down.delete(code) && code === 'Space') this.webEdges.push(false);
  }

  private releaseAll(): void {
    if (this.down.has('Space')) this.webEdges.push(false);
    this.down.clear();
    this.stick.x = this.stick.y = 0;
    this.dragging = false;
  }

  /** Mouse travel in pixels since the last call. */
  takeLook(): { x: number; y: number } {
    const out = { x: this.dx, y: this.dy };
    this.dx = this.dy = 0;
    return out;
  }

  /** Arrow keys turn the camera too: -1..1 on each axis. */
  arrows(): { x: number; y: number } {
    const on = (code: string) => (this.down.has(code) ? 1 : 0);
    return { x: on('ArrowRight') - on('ArrowLeft'), y: on('ArrowDown') - on('ArrowUp') };
  }

  /** Fire is held down. */
  get firing(): boolean {
    return this.down.has('KeyF');
  }

  get horn(): boolean {
    return this.down.has('KeyH');
  }

  /** Fills `out` for one physics step. */
  sample(out: PlayerInput): void {
    const on = (code: string) => (this.down.has(code) ? 1 : 0);
    out.moveX = clamp(on('KeyD') - on('KeyA') + this.stick.x, -1, 1);
    out.moveY = clamp(on('KeyW') - on('KeyS') + this.stick.y, -1, 1);
    out.dive = this.down.has('ShiftLeft') || this.down.has('ShiftRight');
    out.webPressed = out.webReleased = false;
    if (this.webEdges.length) {
      const next = this.webEdges.shift()!;
      out.webPressed = next && !this.web;
      out.webReleased = !next && this.web;
      this.web = next;
    }
    out.web = this.web;
  }
}

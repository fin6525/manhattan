/** What the game is running on, and whether fingers or keys are steering it right now. */

const touches = navigator.maxTouchPoints > 0;
const shortSide = Math.min(window.screen.width, window.screen.height);

/** A phone or tablet with no mouse attached. iPads call themselves Macs, so the name is no use. */
export const HANDHELD = touches && window.matchMedia('(pointer: coarse)').matches;
/** Small screens draw a little less: less memory, less heat, and nobody can see it. */
export const PHONE = HANDHELD && shortSide < 600;
export const APPLE = HANDHELD && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
/** Opened from the Home Screen, without the browser around it. */
export const STANDALONE = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;

let on = HANDHELD;
const listeners: ((on: boolean) => void)[] = [];

/** True while the on-screen controls are up. */
export const touching = (): boolean => on;

export function onTouching(listener: (on: boolean) => void): void {
  listeners.push(listener);
  listener(on);
}

function set(next: boolean): void {
  if (next === on) return;
  on = next;
  document.body.classList.toggle('touch', on);
  listeners.forEach((l) => l(on));
}

document.body.classList.toggle('touch', on);
// Whatever was used last wins: an iPad can have a keyboard, and a laptop a touch screen.
window.addEventListener('pointerdown', (e) => set(e.pointerType === 'touch'), true);
window.addEventListener('keydown', () => set(false), true);

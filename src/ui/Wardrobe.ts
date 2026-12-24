import { CHOICES, COLOURS, Outfit, Piece, Tint, randomOutfit } from '../player/outfit';

/** What the camera should show: a height above the soles, and how close. */
export interface Framing {
  height: number;
  distance: number;
}

const GROUPS: { title: string; piece?: Piece; tint: Tint; look: Framing }[] = [
  { title: 'Top', piece: 'top', tint: 'top', look: { height: 1.18, distance: 2.9 } },
  { title: 'Bottoms', piece: 'bottom', tint: 'bottom', look: { height: 0.66, distance: 3.1 } },
  { title: 'Shoes', piece: 'shoes', tint: 'shoes', look: { height: 0.3, distance: 2.1 } },
  { title: 'Hat', piece: 'hat', tint: 'hat', look: { height: 1.62, distance: 1.7 } },
  { title: 'Hair', piece: 'hair', tint: 'hair', look: { height: 1.62, distance: 1.7 } },
  { title: 'Extra', piece: 'extra', tint: 'extra', look: { height: 1.2, distance: 2.9 } },
  { title: 'Skin', tint: 'skin', look: { height: 1.6, distance: 1.7 } },
];
const WHOLE: Framing = { height: 0.95, distance: 4.3 };

/** The clothes menu. Plain radio buttons underneath, so it works from the keyboard. */
export class Wardrobe {
  open = false;
  onChange: (outfit: Outfit) => void = () => {};
  onClose: () => void = () => {};
  look = WHOLE;
  /** How far the player has turned the figure, in radians. */
  turn = 0.35;

  private readonly root = document.getElementById('wardrobe')!;
  private readonly body = document.getElementById('wardrobe-body')!;
  private readonly stage = document.getElementById('prompt')!;
  private outfit: Outfit;

  constructor(outfit: Outfit) {
    this.outfit = outfit;
    for (const g of GROUPS) this.addGroup(g);
    document.getElementById('wardrobe-random')!.addEventListener('click', () => {
      this.outfit = randomOutfit();
      this.look = WHOLE;
      this.sync();
      this.onChange(this.outfit);
    });
    document.getElementById('wardrobe-done')!.addEventListener('click', () => this.onClose());

    // Drag anywhere beside the menu to turn the figure round.
    let last: number | null = null;
    this.stage.addEventListener('pointerdown', (e) => {
      if (this.open && !this.root.contains(e.target as Node)) last = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (last === null) return;
      this.turn += (e.clientX - last) * 0.011;
      last = e.clientX;
    });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => (last = null));
    this.sync();
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.root.hidden = !open;
    if (open) {
      this.turn = 0.35;
      this.root.scrollTop = 0;
      this.body.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
    }
    // The whole figure first, whatever has the focus.
    this.look = WHOLE;
  }

  private addGroup({ title, piece, tint, look }: (typeof GROUPS)[number]): void {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    group.append(legend);
    const pick = () => {
      this.look = look;
    };
    group.addEventListener('focusin', pick);
    group.addEventListener('pointerdown', pick);

    const radio = (name: string, value: string, label: string, className: string, set: () => void) => {
      const wrap = document.createElement('label');
      wrap.className = className;
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = value;
      input.addEventListener('change', () => {
        set();
        this.sync();
        this.onChange(this.outfit);
      });
      const text = document.createElement('span');
      text.textContent = label;
      wrap.append(input, text);
      return wrap;
    };
    if (piece) {
      const row = document.createElement('div');
      row.className = 'chips';
      for (const [value, label] of Object.entries(CHOICES[piece])) {
        row.append(radio(`piece-${piece}`, value, label, 'chip', () => (this.outfit = { ...this.outfit, [piece]: value })));
      }
      group.append(row);
    }
    const row = document.createElement('div');
    row.className = 'swatches';
    row.dataset.tint = tint;
    for (const [label, hex] of Object.entries(COLOURS[tint])) {
      const s = radio(`tint-${tint}`, String(hex), `${title}: ${label}`, 'swatch', () => (this.outfit = { ...this.outfit, colours: { ...this.outfit.colours, [tint]: hex } }));
      s.title = label;
      s.style.setProperty('--colour', `#${hex.toString(16).padStart(6, '0')}`);
      row.append(s);
    }
    group.append(row);
    this.body.append(group);
  }

  /** Ticks the boxes that match the outfit, and hides colours for things not worn. */
  private sync(): void {
    for (const input of this.body.querySelectorAll<HTMLInputElement>('input')) {
      const [kind, key] = input.name.split('-');
      input.checked = kind === 'piece' ? this.outfit[key as Piece] === input.value : this.outfit.colours[key as Tint] === Number(input.value);
    }
    for (const row of this.body.querySelectorAll<HTMLElement>('.swatches')) {
      const tint = row.dataset.tint as Tint;
      row.hidden = (tint === 'hat' || tint === 'extra') && this.outfit[tint] === 'none';
    }
  }
}

/** What the player can put on. Pure data: the shapes are in body.ts, the menu in Wardrobe.ts. */

export const CHOICES = {
  top: { tee: 'T-shirt', hoodie: 'Hoodie', jumper: 'Jumper', jacket: 'Jacket' },
  bottom: { jeans: 'Jeans', joggers: 'Joggers', shorts: 'Shorts' },
  shoes: { trainers: 'Trainers', boots: 'Boots' },
  hat: { none: 'None', cap: 'Cap', beanie: 'Beanie' },
  hair: { short: 'Short', curly: 'Curly', long: 'Ponytail', shaved: 'Shaved' },
  extra: { none: 'None', backpack: 'Backpack', scarf: 'Scarf' },
} as const;

export type Piece = keyof typeof CHOICES;

const FABRIC = {
  Black: 0x1d1f23, Grey: 0x7d8288, Cream: 0xe6dfcf, Red: 0xa8322c, Rust: 0xb4622d, Mustard: 0xcf9b2e, Green: 0x4b6b4a, Teal: 0x23686b, Navy: 0x26354f, Plum: 0x6a3f5b,
};
const DENIM = { Indigo: 0x2c3d57, Blue: 0x54718f, Black: 0x202226, Grey: 0x6d7074, Khaki: 0x9c8a66, Olive: 0x575c3e, Burgundy: 0x5e2a30, Cream: 0xd6ccb6 };
const LEATHER = { White: 0xe9e7e1, Black: 0x202123, Grey: 0x85898d, Red: 0xa83a30, Blue: 0x3a5d8c, Green: 0x46694f, Tan: 0xa87443, Brown: 0x5b3b28 };
const HAIR = { Black: 0x1b1715, 'Dark brown': 0x35231a, Brown: 0x5b3a24, Auburn: 0x7c3b20, Blond: 0xb8904f, Grey: 0x8d8d8c, Pink: 0xc0688a, Blue: 0x3d5f92 };
const SKIN = { Deep: 0x4a2c1f, Dark: 0x6d4430, Brown: 0x8f5f42, Tan: 0xb27d5a, Medium: 0xcb9873, Light: 0xe0b393, Pale: 0xf0cdb4 };

export const COLOURS = { top: FABRIC, bottom: DENIM, shoes: LEATHER, hat: FABRIC, hair: HAIR, extra: FABRIC, skin: SKIN } as const;
export type Tint = keyof typeof COLOURS;

export type Outfit = { [K in Piece]: keyof (typeof CHOICES)[K] } & { colours: Record<Tint, number> };

export const DEFAULT_OUTFIT: Outfit = {
  top: 'hoodie', bottom: 'jeans', shoes: 'trainers', hat: 'none', hair: 'short', extra: 'none',
  colours: { top: FABRIC.Rust, bottom: DENIM.Indigo, shoes: LEATHER.White, hat: FABRIC.Navy, hair: HAIR['Dark brown'], extra: FABRIC.Teal, skin: SKIN.Medium },
};

const KEY = 'manhattan-outfit';

/** The outfit from last time. Anything missing or no longer on offer falls back to the default. */
export function loadOutfit(): Outfit {
  const out: Outfit = { ...DEFAULT_OUTFIT, colours: { ...DEFAULT_OUTFIT.colours } };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Outfit>;
    for (const piece of Object.keys(CHOICES) as Piece[]) {
      const v = saved[piece];
      if (typeof v === 'string' && Object.hasOwn(CHOICES[piece], v)) (out as Record<Piece, string>)[piece] = v;
    }
    for (const tint of Object.keys(COLOURS) as Tint[]) {
      const v = saved.colours?.[tint];
      if (typeof v === 'number' && (Object.values(COLOURS[tint]) as number[]).includes(v)) out.colours[tint] = v;
    }
  } catch {
    // Private windows may refuse storage. The default will do.
  }
  return out;
}

export function saveOutfit(outfit: Outfit): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(outfit));
  } catch {
    // Not remembered, but still worn.
  }
}

export function randomOutfit(): Outfit {
  const any = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
  const out = { colours: {} } as Outfit;
  for (const piece of Object.keys(CHOICES) as Piece[]) (out as Record<Piece, string>)[piece] = any(Object.keys(CHOICES[piece]));
  for (const tint of Object.keys(COLOURS) as Tint[]) out.colours[tint] = any(Object.values(COLOURS[tint]) as number[]);
  return out;
}

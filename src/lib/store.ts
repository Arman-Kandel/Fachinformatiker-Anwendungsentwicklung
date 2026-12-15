export type StoreItem = {
  id: string;
  name: string;
  description: string;
  price: number;
  category: 'theme' | 'celebration';
};

export const DEFAULT_THEME_ID = 'theme-classic';
export const DEFAULT_CELEBRATION_ID = 'celebration-coins';
export const DEFAULT_OWNED_STORE_ITEMS = [DEFAULT_THEME_ID, DEFAULT_CELEBRATION_ID];

export const STORE_ITEMS: readonly StoreItem[] = [
  {
    id: DEFAULT_THEME_ID,
    name: 'Klarblau',
    description: 'Das kontrastreiche Standard-Design der Lernplattform.',
    price: 0,
    category: 'theme',
  },
  {
    id: 'theme-forest',
    name: 'Waldgrün',
    description: 'Ruhige Waldtöne für Flächen, Akzente und Lernfortschritt.',
    price: 350,
    category: 'theme',
  },
  {
    id: 'theme-ocean',
    name: 'Tiefsee',
    description: 'Kühle Türkis-Akzente mit einem sanften Meeresverlauf.',
    price: 550,
    category: 'theme',
  },
  {
    id: 'theme-ember',
    name: 'Abendgold',
    description: 'Warme Bernsteinfarben für dein Lern-Cockpit.',
    price: 800,
    category: 'theme',
  },
  {
    id: DEFAULT_CELEBRATION_ID,
    name: 'Münzfunken',
    description: 'Die klassische Münzanimation bei richtigen Antworten.',
    price: 0,
    category: 'celebration',
  },
  {
    id: 'celebration-gold-rain',
    name: 'Münzregen',
    description: 'Mehr sichtbare Münzfunken bei richtigen Antworten.',
    price: 300,
    category: 'celebration',
  },
  {
    id: 'celebration-prism',
    name: 'Prisma',
    description: 'Eine größere, farbenfrohe Feier mit Münzen und Konfetti.',
    price: 500,
    category: 'celebration',
  },
];

export type StorePurchaseResult =
  | { status: 'purchased'; balance: number; ownedItems: string[]; item: StoreItem }
  | { status: 'not-found' | 'already-owned' | 'insufficient-funds' };

export function getStoreItem(itemId: string): StoreItem | undefined {
  return STORE_ITEMS.find((item) => item.id === itemId);
}

export function purchaseStoreItem(
  balance: number,
  ownedItems: readonly string[],
  itemId: string,
): StorePurchaseResult {
  const item = getStoreItem(itemId);
  if (!item) return { status: 'not-found' };
  if (ownedItems.includes(item.id)) return { status: 'already-owned' };
  if (!Number.isSafeInteger(balance) || balance < item.price) return { status: 'insufficient-funds' };

  return {
    status: 'purchased',
    balance: balance - item.price,
    ownedItems: [...new Set([...ownedItems, item.id])],
    item,
  };
}

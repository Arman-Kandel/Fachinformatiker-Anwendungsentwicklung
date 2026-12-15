import { describe, expect, it } from 'vitest';

import { purchaseStoreItem } from '../src/lib/store';

describe('practice store purchases', () => {
  it('deducts the exact price and records an owned item', () => {
    const result = purchaseStoreItem(500, ['theme-classic', 'celebration-coins'], 'theme-forest');

    expect(result).toMatchObject({
      status: 'purchased',
      balance: 150,
      ownedItems: ['theme-classic', 'celebration-coins', 'theme-forest'],
      item: { id: 'theme-forest', price: 350 },
    });
  });

  it('does not charge for unknown, already-owned, or unaffordable items', () => {
    expect(purchaseStoreItem(1_000, [], 'not-a-store-item')).toEqual({ status: 'not-found' });
    expect(purchaseStoreItem(1_000, ['theme-forest'], 'theme-forest')).toEqual({ status: 'already-owned' });
    expect(purchaseStoreItem(349, [], 'theme-forest')).toEqual({ status: 'insufficient-funds' });
    expect(purchaseStoreItem(-1, [], 'theme-forest')).toEqual({ status: 'insufficient-funds' });
  });

  it('does not mutate the supplied inventory', () => {
    const ownedItems = ['theme-classic'];
    purchaseStoreItem(1_000, ownedItems, 'theme-ocean');

    expect(ownedItems).toEqual(['theme-classic']);
  });
});

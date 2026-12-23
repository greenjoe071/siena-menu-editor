import { describe, expect, it } from 'vitest';
import { dish, field, getAt, inParts, setAt } from './menu-fields';

const menu = { title: 'Specials', items: [{ id: 'a', name: 'Pesto', desc: 'Basil' }, { id: 'b', name: 'Tiramisu' }] };

describe('menu fields', () => {
  it('changes one spot and leaves the original alone', () => {
    const next = setAt(menu, ['items', 0, 'desc'], 'Basil, Pine Nuts');
    expect(getAt(next, ['items', 0, 'desc'])).toBe('Basil, Pine Nuts');
    expect(menu.items[0].desc).toBe('Basil');
    expect(next.items[1]).toBe(menu.items[1]);
    expect(Array.isArray(next.items)).toBe(true);
  });
  it('can add a description that was never typed', () => {
    expect(getAt(menu, ['items', 1, 'desc'])).toBe('');
    expect(getAt(setAt(menu, ['items', 1, 'desc'], 'Mascarpone'), ['items', 1, 'desc'])).toBe('Mascarpone');
  });
  it('reads missing parts of a menu as blank', () => {
    expect(field(menu, ['dessert', 'title'], 'x', 'y', 'z').text).toBe('');
  });
  it('splits big menus without splitting a dish or losing one', () => {
    const fields = Array.from({ length: 50 }, (_, i) => dish(menu, ['items', 0], { id: `d${i}`, label: 'Dish', at: 'x' })).flat();
    const parts = inParts([field(menu, ['title'], 't', 'x', 'x'), ...fields], 40);
    expect(parts.flat()).toHaveLength(101);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(40);
      for (const f of p) if (f.dish) expect(p.filter((x) => x.dish === f.dish)).toHaveLength(2);
    }
  });
});

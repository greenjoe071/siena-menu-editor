import { describe, expect, it } from 'vitest';
import { addToDescription, answer, carryAnswers, dishKey, isAnswered } from './menu-notes';

describe('menu notes', () => {
  it('adds words tidily', () => {
    expect(addToDescription('Basil, Garlic, ', 'Pine Nuts')).toBe('Basil, Garlic, Pine Nuts');
    expect(addToDescription('Shrimp, Garlic', 'Linguine', true)).toBe('Linguine, Shrimp, Garlic');
    expect(addToDescription('  ', ' Walnuts, ')).toBe('Walnuts');
    expect(addToDescription('Basil', ' , ')).toBe('Basil');
  });
  it('asks again when the dish is reworded, but not after a one-tap fix', () => {
    const a = dishKey('Pesto', 'Basil'), b = dishKey('Pesto', 'Basil, Pine Nuts');
    const s = answer({}, a, 'nuts');
    expect(isAnswered(s, a, 'nuts')).toBe(true);
    expect(isAnswered(s, b, 'nuts')).toBe(false);
    expect(isAnswered(carryAnswers(s, a, b), b, 'nuts')).toBe(true);
  });
  it('forgets the oldest dishes past the limit', () => {
    let s = {};
    for (let i = 0; i < 205; i++) s = answer(s, 'd' + i, 't');
    expect(isAnswered(s, 'd0', 't')).toBe(false);
    expect(isAnswered(s, 'd204', 't')).toBe(true);
  });
});

// Pieces of the "Check This Menu" button that don't need the screen (Dec 2026,
// Generic Course Menu first): adding an answer to a description, and
// remembering which questions Chef already answered for a dish.
//
// An answer belongs to the exact wording of the dish. Type anything new in it
// and Chef is asked again — on purpose, since this is how a forgotten nut or
// shellfish gets caught.

export type QuestionKind = 'allergy' | 'noodle' | 'missing' | 'mismatch';
export interface MenuQuestion {
  fieldId: string;
  kind: QuestionKind;
  topic: string;                       // what it's about: "tree nuts", "noodle"
  question: string;                    // "Does this have pine nuts?"
  why: string;
  choices: string[];                   // words Chef can tap to add
}

/** The standing question asked about every dish, whatever the AI says. */
export const ALLERGENS: { name: string; choices: string[] }[] = [
  { name: 'Nuts',      choices: ['Almonds', 'Hazelnuts', 'Pecans', 'Pine Nuts', 'Pistachios', 'Walnuts'] },
  { name: 'Peanuts',   choices: ['Peanuts'] },
  { name: 'Shellfish', choices: ['Shrimp', 'Crab', 'Lobster', 'Scallops', 'Clams', 'Mussels'] },
  { name: 'Fish',      choices: ['Anchovies', 'Salmon', 'Tuna'] },
  { name: 'Dairy',     choices: ['Butter', 'Cream', 'Parmesan', 'Mozzarella'] },
  { name: 'Eggs',      choices: ['Egg'] },
  { name: 'Sesame',    choices: ['Sesame'] },
  { name: 'Soy',       choices: ['Soy'] },
];
export const STANDING = 'standing-allergy';

/** "Nut-Free Pesto" and the like: never offered as a one-tap answer, because
 *  it would print an allergy promise nobody checked. */
export const isSafetyClaim = (words: string) =>
  /\bfree\b(?![- ]range)|\bwithout\b|\bsafe\b|^(no|not|non)\b/i.test(words);

/** Add words to a description: noodles go first, everything else at the end. */
export function addToDescription(desc: string, words: string, first = false): string {
  const add = words.trim().replace(/^[\s,]+|[\s,]+$/g, '');
  const have = desc.trim().replace(/[\s,]+$/, '');
  if (!add) return desc;
  if (!have) return add;
  return first ? `${add}, ${have}` : `${have}, ${add}`;
}

export const dishKey = (title: string, desc: string) =>
  `${title}|${desc}`.toLowerCase().replace(/\s+/g, ' ').trim();

export type Answers = Record<string, string[]>;
const MAX_DISHES = 200;

export const isAnswered = (a: Answers, dish: string, topic: string) => !!a[dish]?.includes(topic);

export function answer(a: Answers, dish: string, topic: string): Answers {
  if (isAnswered(a, dish, topic)) return a;
  return trim({ ...a, [dish]: [...(a[dish] ?? []), topic] });
}

/** A one-tap fix changed the wording: keep the answers already given. */
export function carryAnswers(a: Answers, from: string, to: string): Answers {
  if (from === to || !a[from]) return a;
  return trim({ ...a, [to]: Array.from(new Set([...(a[to] ?? []), ...a[from]])) });
}

function trim(a: Answers): Answers {
  const keys = Object.keys(a);
  return keys.length <= MAX_DISHES ? a : Object.fromEntries(keys.slice(-MAX_DISHES).map((k) => [k, a[k]]));
}

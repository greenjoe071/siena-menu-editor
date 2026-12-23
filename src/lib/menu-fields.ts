// What "Check This Menu" reads on each menu (Dec 2026). Every editor builds a
// list of these; the shared check (use-menu-check.ts) does the rest.
//
// ADDING A NEW MENU? Write one list with field() and dish(), then follow any
// existing editor: useMenuCheck + MenuCheckProvider + CheckNotes + CheckBar.
// Joe: every new menu gets this and the note on its starting page.

export type Path = (string | number)[];

export interface CheckField {
  id: string;                  // stable while the menu is open
  label: string;               // tells the AI what it's reading
  path: Path;                  // where the words live in the menu
  text: string;
  at: string;                  // the data-problem spot its notes show under
  say: string;                 // plain name for the pop-up: “Risotto”, Course I
  dish?: string;               // same value on a dish's name + description
  part?: 'name' | 'desc';
  /** all = every question; nuts = only the nuts one (drinks). */
  asks?: 'all' | 'nuts';
  max?: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function getAt(m: unknown, path: Path): string {
  let v: any = m;
  for (const k of path) v = v?.[k];
  return typeof v === 'string' ? v : '';
}

/** A copy of the menu with one spot changed. */
export function setAt<M>(m: M, path: Path, value: string): M {
  if (!path.length) return value as unknown as M;
  const [k, ...rest] = path;
  const copy: any = Array.isArray(m) ? [...m] : { ...(m as any) };
  copy[k] = setAt(copy[k], rest, value);
  return copy;
}

/** One line of text that isn't a dish: only its spelling is checked. Give an
 *  id when the line can move up and down a list. */
export function field(m: unknown, path: Path, label: string, at: string, say: string, id = path.join('.')): CheckField {
  return { id, label, path, text: getAt(m, path), at, say };
}

/** A dish: name + description, checked together. */
export function dish(m: unknown, base: Path, o: {
  id: string; label: string; at: string; say?: string;
  name?: string; desc?: string; max?: number; asks?: 'all' | 'nuts';
}): CheckField[] {
  const name = getAt(m, [...base, o.name ?? 'name']).trim();
  const say = o.say ?? (name ? `\u201c${name}\u201d` : o.label);
  const common = { at: o.at, dish: o.id, asks: o.asks ?? 'all' as const };
  return [
    { ...common, id: `${o.id}.name`, label: `${o.label} name`, part: 'name', path: [...base, o.name ?? 'name'], text: getAt(m, [...base, o.name ?? 'name']), say },
    { ...common, id: `${o.id}.desc`, label: `${o.label} description`, part: 'desc', path: [...base, o.desc ?? 'desc'], text: getAt(m, [...base, o.desc ?? 'desc']), say: `${say} description`, max: o.max },
  ];
}

/** Big menus go to the AI in parts, so a slow one can't time out. A dish is
 *  never split between two parts. */
export function inParts(fields: CheckField[], size = 40): CheckField[][] {
  const out: CheckField[][] = [];
  let cur: CheckField[] = [];
  for (let i = 0; i < fields.length;) {
    let j = i + 1;
    while (fields[i].dish && fields[j]?.dish === fields[i].dish) j++;
    if (cur.length && cur.length + (j - i) > size) { out.push(cur); cur = []; }
    cur.push(...fields.slice(i, j));
    i = j;
  }
  if (cur.length) out.push(cur);
  return out;
}

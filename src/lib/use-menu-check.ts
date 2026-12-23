'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { blocksKind, type Problem, type PopupRequest } from '@/components/ProblemPopup';
import type { MenuNote, NoteActions, SpellSuggestion } from '@/components/MenuNotes';
import { addToDescription, answer, carryAnswers, dishKey, isAnswered, type Answers, type MenuQuestion } from './menu-notes';
import { getAt, inParts, setAt, type CheckField } from './menu-fields';

// ══════════════════════════════════════════════════════════════════════════
// Check This Menu, shared by every editor (Dec 2026; Generic was first).
// ══════════════════════════════════════════════════════════════════════════
// Also runs the "Is this on purpose?" step before Print / Make Active, since
// both ask about the same things. It adds notes, and changes words when Chef
// clicks one. The only thing that blocks is a problem marked `blocks`.

// Which questions Chef already answered, kept in this browser.
const ANSWERS_KEY = 'siena-menu-check-answers';
function readAnswers(): Answers {
  try { return JSON.parse(localStorage.getItem(ANSWERS_KEY) ?? '{}') ?? {}; } catch { return {}; }
}
function writeAnswers(a: Answers) {
  try { localStorage.setItem(ANSWERS_KEY, JSON.stringify(a)); } catch { /* full or blocked — just asked again */ }
}

type AskNote = Extract<MenuNote, { type: 'ask' }>;
type Kind = 'print' | 'publish';
const topicOf = (n: AskNote) => `${n.q.kind}:${n.q.topic}`;
const OFFLINE = 'The spelling check isn\u2019t available right now. Try again in a minute.';
/** Browsers stop trusting a click after about 5 seconds and would silently
 *  block the print tab, so a slow check asks for one more click. */
const CLICK_LASTS = 4000;

function dishWords(fields: CheckField[], dish: string): string {
  const part = (p: string) => fields.find((f) => f.dish === dish && f.part === p)?.text ?? '';
  return dishKey(part('name'), part('desc'));
}

export interface MenuCheckOptions<M> {
  menuName: string;                                 // told to the AI: "Dinner menu"
  menu: M | null;
  setMenu: (m: M) => void;
  menuRef: MutableRefObject<M | null>;              // always the newest words
  fields: (m: M) => CheckField[];
  /** Everything else worth asking about at Print / Make Active. */
  problems: Problem[];
  /** The page-fit answer isn't back yet: keep "on purpose" answers about fit. */
  fitPending?: boolean;
  go: (kind: Kind) => void;
}

export type MenuCheck = ReturnType<typeof useMenuCheck>;

export function useMenuCheck<M>(o: MenuCheckOptions<M>) {
  // Only show the button once the AI key is set up on the server.
  const [on, setOn] = useState(false);
  useEffect(() => { fetch('/api/spellcheck').then((r) => r.json()).then((d) => setOn(!!d.configured)).catch(() => {}); }, []);
  const [busy, setBusy] = useState(false);
  // What the last check found, still waiting for Chef. null = not checked yet.
  const [notes, setNotes] = useState<MenuNote[] | null>(null);
  const [offline, setOffline] = useState('');
  const [popupReq, setPopupReq] = useState<PopupRequest | null>(null);
  // "Yes, on purpose" answers, per action ('print:key' / 'publish:key').
  const [okd, setOkd] = useState<Set<string>>(new Set());

  // The check takes a few seconds and Chef may keep typing. Anything that
  // runs afterwards goes through this, so it never uses the older menu.
  const latest = useRef({ ...o, okd });
  latest.current = { ...o, okd };

  // An "on purpose" answer lasts only while that problem is still there.
  const problemKeys = o.problems.map((p) => p.key).join('\n');
  const loaded = !!o.menu, fitPending = !!o.fitPending;
  useEffect(() => {
    if (!loaded) return;
    const keys = new Set(problemKeys.split('\n'));
    setOkd((prev) => {
      const next = new Set([...prev].filter((k) => {
        const key = k.slice(k.indexOf(':') + 1);
        return keys.has(key) || /^(spell|ask)-/.test(key) || (fitPending && key.startsWith('fit-'));
      }));
      return next.size === prev.size ? prev : next;
    });
  }, [loaded, problemKeys, fitPending]);

  const current = () => { const m = o.menuRef.current; return m ? o.fields(m) : []; };
  const dropNote = (key: string) => setNotes((ns) => ns && ns.filter((n) => n.key !== key));

  /** Change one spot for Chef, keeping the answers already given for the dish. */
  function applyFix(fieldId: string, fix: (t: string) => string) {
    const m = o.menuRef.current;
    const f = current().find((x) => x.id === fieldId);
    if (!m || !f) return;
    const next = setAt(m, f.path, fix(getAt(m, f.path)));
    if (f.dish) writeAnswers(carryAnswers(readAnswers(), dishWords(o.fields(m), f.dish), dishWords(o.fields(next), f.dish)));
    o.menuRef.current = next;
    o.setMenu(next);
  }

  const dishOf = (n: MenuNote) => current().find((f) => f.id === n.fieldId)?.dish;
  const actions: NoteActions = {
    onUse: (n) => { applyFix(n.fieldId, (t) => t.replace(n.s.original, () => n.s.suggestion)); dropNote(n.key); },
    onKeep: (n) => {
      fetch('/api/spellcheck/words', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ word: n.s.original }) }).catch(() => {});
      dropNote(n.key);
    },
    onAdd: (n, words) => {
      const id = dishOf(n);
      const desc = current().find((f) => f.dish === id && f.part === 'desc');
      if (!id || !desc) return null;
      const longer = addToDescription(desc.text, words, n.q.kind === 'noodle');
      if (desc.max && longer.length > desc.max) return 'There\u2019s no room left in this description. Make it shorter, then add this.';
      applyFix(desc.id, () => longer);
      actions.onDismiss(n);
      return null;
    },
    onDismiss: (n) => {
      const id = dishOf(n);
      if (id) writeAnswers(answer(readAnswers(), dishWords(current(), id), topicOf(n)));
      dropNote(n.key);
    },
  };

  type Found = { suggestions: SpellSuggestion[]; questions: MenuQuestion[] };
  async function askAi(fields: CheckField[]): Promise<Found | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 26000);
    try {
      const res = await fetch('/api/spellcheck', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ menu: o.menuName, fields: fields.map(({ id, label, text }) => ({ id, label, text })) }),
      });
      return res.ok ? await res.json() : null;
    } catch { return null; }   // offline or slow — said below the button
    finally { clearTimeout(timer); }
  }

  /** Run the check and put what it finds under each dish. ok = all of it was read. */
  async function run(): Promise<{ found: MenuNote[]; ok: boolean }> {
    const sent = current().filter((f) => f.text.trim());
    const results = await Promise.all(inParts(sent).map(askAi));
    const ok = results.every(Boolean);
    const answers = readAnswers();
    const found: MenuNote[] = [];
    const add = (n: MenuNote) => { if (!found.some((f) => f.key === n.key)) found.push(n); };
    // Skip anything about words Chef changed while the check was running.
    const now = latest.current.menuRef.current;
    const nowFields = now ? o.fields(now) : [];
    const same = (id: string) => nowFields.find((f) => f.id === id)?.text === sent.find((f) => f.id === id)?.text;
    for (const r of results) {
      for (const s of r?.suggestions ?? []) {
        if (same(s.fieldId)) add({ type: 'spell', key: `spell-${s.fieldId}-${s.original}`, fieldId: s.fieldId, s });
      }
      for (const q of r?.questions ?? []) {
        const f = sent.find((x) => x.id === q.fieldId);
        if (!f?.dish || (f.asks === 'nuts' && q.kind !== 'allergy') || !same(f.id)) continue;
        const words = dishWords(sent, f.dish);
        const n: AskNote = { type: 'ask', key: `ask-${f.dish}-${words}-${q.kind}:${q.topic}`, fieldId: q.fieldId, q };
        if (!isAnswered(answers, words, topicOf(n))) add(n);
      }
    }
    // In the order they appear on the menu.
    const at = (n: MenuNote) => sent.findIndex((f) => f.id === n.fieldId);
    found.sort((a, b) => at(a) - at(b));
    setNotes(found);
    setOffline(ok ? '' : found.length ? 'Part of this menu couldn\u2019t be checked. Try again in a minute.' : OFFLINE);
    return { found, ok };
  }

  function asProblems(found: MenuNote[], ok: boolean): Problem[] {
    const fields = current();
    const out = found.map((n): Problem => {
      const f = fields.find((x) => x.id === n.fieldId);
      const where = f?.say ?? 'the menu';
      if (n.type === 'ask') {
        const name = fields.find((x) => x.dish === f?.dish && x.part === 'name')?.say ?? where;
        return { key: n.key, target: f?.at, serious: n.q.kind === 'allergy',
          title: `${n.q.kind === 'allergy' ? 'Nuts: ' : ''}${n.q.question}`, body: `(${name})` };
      }
      return { key: n.key, target: f?.at,
        title: n.s.kind === 'misspelled'
          ? `Spelling: \u201c${n.s.original}\u201d \u2192 \u201c${n.s.suggestion}\u201d?`
          : `Usually written as \u201c${n.s.suggestion}\u201d (you have \u201c${n.s.original}\u201d).`,
        body: `${n.s.why} (In ${where}.)`,
        use: { label: `Use \u201c${n.s.suggestion}\u201d`, run: () => actions.onUse(n) },
        keep: () => actions.onKeep(n) };
    });
    if (!ok) out.push({ key: 'ask-unavailable', title: 'The spelling check isn\u2019t available right now.', body: 'Spelling, missing ingredients and nuts weren\u2019t all checked.' });
    return out;
  }

  /** Print / Make Active: ask about anything worth a second look, then go. */
  async function askOrGo(kind: Kind) {
    if (busy || !o.menuRef.current) return;
    // Doesn't fit / no price: say so right away, before the slower word check.
    const stop = o.problems.filter((p) => blocksKind(p, kind));
    if (stop.length) { setPopupReq({ kind, n: Date.now(), items: stop }); return; }
    const started = Date.now();
    let extra: Problem[] = [];
    if (on) {
      setBusy(true);
      const { found, ok } = await run();
      setBusy(false);
      extra = asProblems(found, ok);
    }
    const l = latest.current;
    const now = l.problems.filter((p) => blocksKind(p, kind));   // Chef kept typing meanwhile
    if (now.length) { setPopupReq({ kind, n: Date.now(), items: now }); return; }
    const pending = [...l.problems, ...extra].filter((p) => !l.okd.has(kind + ':' + p.key));
    const lateClick = kind === 'print' && Date.now() - started > CLICK_LASTS;
    if (pending.length || lateClick) { setPopupReq({ kind, n: Date.now(), items: pending }); return; }
    l.go(kind);
  }
  function confirmed(kind: Kind, items: Problem[]) {
    const stop = latest.current.problems.filter((p) => blocksKind(p, kind));
    if (stop.length) { setPopupReq({ kind, n: Date.now(), items: stop }); return; }
    setOkd((prev) => new Set([...prev, ...items.map((p) => kind + ':' + p.key)]));
    latest.current.go(kind);
  }

  /** The green button. */
  async function check() {
    if (busy) return;
    setBusy(true);
    const { found } = await run();
    setBusy(false);
    if (!found.length) return;
    setTimeout(() => {
      const spots = document.querySelectorAll('[data-note]');
      // Notes in a closed section open it (same signal as the pop-up's Fix It).
      spots.forEach((el) => {
        for (let h = el.closest('[data-reveal]'); h; h = h.parentElement?.closest('[data-reveal]') ?? null) h.dispatchEvent(new CustomEvent('pp-reveal'));
      });
      setTimeout(() => spots[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    }, 50);
  }

  // A note goes away by itself once its dish is gone or the word is retyped.
  const fields = o.menu ? o.fields(o.menu) : [];
  const open = (notes ?? []).filter((n) => {
    const f = fields.find((x) => x.id === n.fieldId);
    return !!f && (n.type !== 'spell' || f.text.includes(n.s.original));
  });

  return {
    on, busy, actions, popupReq, confirmed, askOrGo, check, offline,
    checked: notes !== null, open,
    notesAt: (at: string) => open.filter((n) => fields.find((f) => f.id === n.fieldId)?.at === at),
    /** The whole menu was cleared or swapped. */
    reset: () => { setNotes(null); setOffline(''); },
    /** Dishes known only by their position moved: send their notes along
     *  (null = that dish is gone). Gets the dish part of the id. */
    moveNotes: (to: (dish: string) => string | null) => setNotes((ns) => ns && ns.flatMap((n) => {
      const cut = n.fieldId.lastIndexOf('.');
      const dish = to(n.fieldId.slice(0, cut));
      return dish === null ? [] : [{ ...n, fieldId: dish + n.fieldId.slice(cut) }];
    })),
  };
}

'use client';

import { useState } from 'react';
import { ALLERGENS, type MenuQuestion } from '@/lib/menu-notes';

// What "Check This Menu" found, shown right under the dish it's about
// (Dec 2026, Generic Course Menu first). Red = misspelled or an allergy,
// gold = usually written another way, blue = something may be missing.
// Every note can be answered or waved off; nothing changes without a click.

export interface SpellSuggestion { fieldId: string; original: string; suggestion: string; kind: 'misspelled' | 'style'; why: string }

export type MenuNote =
  | { type: 'spell'; key: string; fieldId: string; s: SpellSuggestion }
  | { type: 'ask'; key: string; fieldId: string; q: MenuQuestion }
  | { type: 'standing'; key: string; fieldId: string };

export interface NoteActions {
  onUse: (n: Extract<MenuNote, { type: 'spell' }>) => void;
  onKeep: (n: Extract<MenuNote, { type: 'spell' }>) => void;
  /** Add words to the dish. Returns a message when they don't fit. */
  onAdd: (n: Exclude<MenuNote, { type: 'spell' }>, words: string) => string | null;
  onDismiss: (n: Exclude<MenuNote, { type: 'spell' }>) => void;
}

const FINE = { allergy: 'No, it doesn\u2019t', noodle: 'Not a pasta', missing: 'Fine as is', mismatch: 'Fine as is' } as const;

export default function MenuNotes({ notes, ...act }: { notes: MenuNote[] } & NoteActions) {
  if (!notes.length) return null;
  return <div className="mn-list">{notes.map((n) => <Note key={n.key} n={n} {...act} />)}</div>;
}

function Note({ n, onUse, onKeep, onAdd, onDismiss }: { n: MenuNote } & NoteActions) {
  if (n.type === 'spell') {
    const bad = n.s.kind === 'misspelled';
    return (
      <div className={`mn ${bad ? 'mn--red' : 'mn--gold'}`} data-note>
        <strong>{bad ? 'Misspelled:' : 'Usually written:'}</strong> {'\u201c'}{n.s.original}{'\u201d'} {'\u2192'} {'\u201c'}{n.s.suggestion}{'\u201d'}. {n.s.why}
        <div className="mn-row">
          <button type="button" className="mn-btn mn-btn--yes" onClick={() => onUse(n)}>Use {'\u201c'}{n.s.suggestion}{'\u201d'}</button>
          <button type="button" className="mn-btn" onClick={() => onKeep(n)}>Keep mine</button>
        </div>
      </div>
    );
  }
  if (n.type === 'ask') {
    const allergy = n.q.kind === 'allergy';
    return (
      <div className={`mn ${allergy ? 'mn--red' : 'mn--blue'}`} data-note>
        {allergy && <strong>Allergy: </strong>}<strong>{n.q.question}</strong> {n.q.why}
        <Choices choices={n.q.choices} onAdd={(w) => onAdd(n, w)}>
          <button type="button" className="mn-btn" onClick={() => onDismiss(n)}>{FINE[n.q.kind]}</button>
        </Choices>
      </div>
    );
  }
  return <Standing onAdd={(w) => onAdd(n, w)} onDone={() => onDismiss(n)} />;
}

/** Asked about every dish, because the AI can't see what's in the pan. */
function Standing({ onAdd, onDone }: { onAdd: (words: string) => string | null; onDone: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const picked = ALLERGENS.find((a) => a.name === open);
  return (
    <div className="mn mn--allergy" data-note>
      <strong>Does this dish have any of these that the description doesn{'\u2019'}t say?</strong>
      <div className="mn-row">
        {ALLERGENS.map((a) => (
          <button key={a.name} type="button" className="mn-btn" aria-pressed={open === a.name}
            onClick={() => setOpen(open === a.name ? null : a.name)}>{a.name}</button>
        ))}
      </div>
      {picked && (
        <div className="mn-sub">
          Tap to add it to the description:
          <Choices key={picked.name} choices={picked.choices} onAdd={(w) => { const no = onAdd(w); if (!no) setOpen(null); return no; }} />
        </div>
      )}
      <div className="mn-row">
        <button type="button" className="mn-btn mn-btn--yes" onClick={onDone}>No, the description says it all</button>
      </div>
    </div>
  );
}

function Choices({ choices, onAdd, children }: { choices: string[]; onAdd: (words: string) => string | null; children?: React.ReactNode }) {
  const [other, setOther] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const add = (w: string) => {
    if (!w.trim()) { setMsg('Type it first.'); return; }
    setMsg(onAdd(w) ?? '');
  };
  return (
    <>
      <div className="mn-row">
        {choices.map((c) => <button key={c} type="button" className="mn-btn mn-btn--add" onClick={() => add(c)}>+ {c}</button>)}
        <button type="button" className="mn-btn" onClick={() => setOther(other === null ? '' : null)}>Something else{'\u2026'}</button>
        {children}
      </div>
      {other !== null && (
        <div className="mn-row">
          <input className="mn-input" autoFocus aria-label="Words to add to the description" value={other} maxLength={60}
            onChange={(e) => { setOther(e.target.value); setMsg(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') add(other); }} />
          <button type="button" className="mn-btn mn-btn--yes" onClick={() => add(other)}>Add</button>
        </div>
      )}
      {msg && <div className="mn-msg" role="alert">{msg}</div>}
    </>
  );
}

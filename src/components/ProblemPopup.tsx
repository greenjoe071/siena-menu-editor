'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// ══════════════════════════════════════════════════════════════════════════
// One big, plain-English pop-up for menu problems (Oct 2026, Generic first).
// ══════════════════════════════════════════════════════════════════════════
// Two moments:
//  • While typing — only "doesn't fit" problems pop up, a moment after Chef
//    stops typing (never mid-word). "Show Me" / "OK". The same problem
//    doesn't pop up again until it's fixed and comes back.
//  • Print / Make Active — "Is this on purpose?" listing everything found:
//    serious things in RED (a blank menu name, an empty course, doesn't
//    fit), the rest in normal text (no price, no description, …).
//    "Fix It" jumps to the first one; "Yes, Print Anyway" / "Yes, Make It
//    Active" goes through (Joe: people must be able to do it their way).
//    Things answered "on purpose" aren't asked again until they change.
//  • The exception (Joe, Dec 2026): a problem marked `blocks` — the menu truly
//    doesn't fit, or a Tuesday–Wednesday price is blank — can't be printed. The
//    pop-up then has no "anyway" button; it lists exactly what to change.
// Every pop-up can be backed out of (✕, click outside, Escape, or Go back).
// Every pop-up says the work is saved (typing always saves).

export interface Problem {
  key: string;        // stable id, e.g. 'no-price', 'course-2-empty'
  title: string;      // "There's no price on this menu."
  body: string;       // "Add one, or leave it off if that's on purpose."
  target?: string;    // data-problem="…" of the field to jump to
  serious?: boolean;  // shown in red
  /** One-click fix shown on the item, e.g. spelling "Use \u201cSautéed\u201d". */
  use?: { label: string; run: () => void };
  /** "Keep mine" — the restaurant spells it this way on purpose. */
  keep?: () => void;
  /** Can't print ('print'), or can't print or go active ('all'), until fixed. */
  blocks?: 'print' | 'all';
  /** Exactly what to change, each with its own spot to jump to. */
  steps?: ProblemStep[];
  stepsTitle?: string;
  /** Another way out, e.g. "Keep every dish as it is" (leaves a section off). */
  choice?: { label: string; note: string; run: () => void };
}
export interface ProblemStep { text: string; target?: string }

export const blocksKind = (p: Problem, kind: string) => p.blocks === 'all' || (p.blocks === 'print' && kind === 'print');

/** 'spell' = the stand-alone Check Spelling button (no print / publish after). */
export interface PopupRequest { kind: 'print' | 'publish' | 'spell'; n: number; items: Problem[] }

const QUIET_MS = 1200;   // wait this long after the last change before popping up

export function flashTarget(target?: string) {
  if (!target) return;
  const el = document.querySelector(`[data-problem="${target}"]`) as HTMLElement | null;
  if (!el) return;
  // Inside a collapsed section (Dinner)? Ask it to open first. A container
  // marked data-reveal listens for 'pp-reveal' and opens itself.
  const holders = [] as HTMLElement[];
  for (let h = el.closest('[data-reveal]') as HTMLElement | null; h; h = h.parentElement?.closest('[data-reveal]') as HTMLElement | null) holders.push(h);
  holders.forEach((h) => h.dispatchEvent(new CustomEvent('pp-reveal')));
  setTimeout(() => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('pp-flash');
    void el.offsetWidth;          // restart the animation
    el.classList.add('pp-flash');
    const input = el.querySelector('input, textarea') as HTMLElement | null;
    setTimeout(() => input?.focus({ preventScroll: true }), 400);
  }, holders.length ? 350 : 0);
}

/** For a collapsible container: open when Fix It points inside it. */
export function useReveal(onReveal: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onReveal);
  cb.current = onReveal;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = () => cb.current();
    el.addEventListener('pp-reveal', h);
    return () => el.removeEventListener('pp-reveal', h);
  }, []);
  return ref;
}

const FEW = 4;

/** What to do about it: the steps, and the other way out when there is one. */
function HowToFix({ p, onGo }: { p: Problem; onGo: (target?: string) => void }) {
  const [all, setAll] = useState(false);
  if (!p.steps?.length && !p.choice && !p.stepsTitle) return null;
  // A long list is hard to take in: the first few, the rest one click away.
  const n = p.steps?.length ?? 0, shown = all || n <= FEW + 1 ? p.steps : p.steps?.slice(0, FEW);
  const steps = (
    <>
      {p.stepsTitle && <div className="pp-steps-title">{p.choice ? `Or make it shorter. ${p.stepsTitle}` : p.stepsTitle}</div>}
      {shown?.map((s, i) => (
        s.target
          ? <button key={i} className="pp-step" onClick={() => onGo(s.target)}>{s.text}<span className="pp-step-go">Show me →</span></button>
          : <div key={i} className="pp-step pp-step--plain">{s.text}</div>
      ))}
      {shown !== p.steps && <button className="pp-more" onClick={() => setAll(true)}>Show the other {n - FEW}</button>}
    </>
  );
  return (
    <div className="pp-how">
      {p.choice && (
        <button className="pp-choice" onClick={() => { p.choice!.run(); onGo(); }}>
          <strong>{p.choice.label}</strong>
          <span>{p.choice.note}</span>
        </button>
      )}
      {steps}
    </div>
  );
}

export default function ProblemPopup({ problems, request, onConfirm }: {
  /** "Doesn't fit" problems — pop up on their own while typing. */
  problems: Problem[];
  /** Set by the editor when Chef clicks Print / Make Active and something's off. */
  request?: PopupRequest | null;
  /** Chef said "yes, on purpose" — go ahead and print / make it active. */
  onConfirm?: (kind: 'print' | 'publish', items: Problem[]) => void;
}) {
  const [auto, setAuto] = useState(false);
  const [ask, setAsk] = useState<PopupRequest | null>(null);
  const [resolved, setResolved] = useState<Set<string>>(new Set());   // items fixed / kept in this pop-up
  const [mounted, setMounted] = useState(false);
  const shownFor = useRef<string>('');   // fit problems already shown (don't nag)
  useEffect(() => setMounted(true), []);

  const sig = problems.map((p) => p.key).sort().join('|');

  useEffect(() => {
    if (!sig) { shownFor.current = ''; setAuto(false); return; }
    const isNew = sig.split('|').some((k) => !shownFor.current.split('|').includes(k));
    if (!isNew) return;
    const t = setTimeout(() => { shownFor.current = sig; setAuto(true); }, QUIET_MS);
    return () => clearTimeout(t);
  }, [sig]);

  useEffect(() => {
    if (request) { shownFor.current = sig; setAuto(false); setResolved(new Set()); setAsk(request); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.n]);

  // Escape backs out of whichever pop-up is open — nothing prints or changes.
  const open = !!ask || (auto && problems.length > 0);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAsk(null); setAuto(false); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);

  if (!mounted) return null;

  // ── Print / Make Active: "Is this on purpose?" — or Check Spelling ───────
  if (ask) {
    const items = ask.items
      .filter((p) => !resolved.has(p.key))
      .sort((a, b) => Number(!!b.serious) - Number(!!a.serious));
    const close = () => setAsk(null);
    // Handling the last item never prints / publishes by itself: the pop-up
    // turns into "All done" and Chef clicks to go ahead (or goes back). That
    // click also runs with the corrected menu, not the one before the fix.
    const done = (key: string) => setResolved(new Set(resolved).add(key));
    const spell = ask.kind === 'spell';
    const allDone = !items.length;
    // Something here can't be printed as it is: no "anyway" button.
    const stop = items.filter((p) => blocksKind(p, ask.kind));
    if (stop.length) return createPortal(
      <div className="pp-overlay" role="alertdialog" aria-modal="true" aria-labelledby="pp-title"
        onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div className="pp-box">
          <button className="pp-close" aria-label="Close" title="Close" onClick={close}>✕</button>
          <div className="pp-icon" aria-hidden="true">✋</div>
          <h2 id="pp-title" className="pp-title">
            {stop.length === 1 ? stop[0].title : ask.kind === 'print' ? 'A few things to fix before printing' : 'A few things to fix first'}
          </h2>
          {stop.map((p) => (
            <div key={p.key}>
              <p className="pp-body">{stop.length > 1 && <strong>{p.title} </strong>}{p.body}</p>
              <HowToFix p={p} onGo={(t) => { close(); flashTarget(t); }} />
            </div>
          ))}
          <p className="pp-saved">✓ Don’t worry — your work is saved. {ask.kind === 'print' ? 'Fix this and Print will work.' : 'Fix this and try again.'}</p>
          <div className="pp-actions">
            {stop[0].target && <button className="pp-primary" onClick={() => { close(); flashTarget(stop[0].target); }}>Fix It</button>}
            <button className={stop[0].target ? 'pp-secondary' : 'pp-primary'} onClick={close}>OK</button>
          </div>
        </div>
      </div>,
      document.body,
    );
    return createPortal(
      <div className="pp-overlay" role="alertdialog" aria-modal="true" aria-labelledby="pp-title"
        onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div className="pp-box">
          <button className="pp-close" aria-label="Close" title="Close" onClick={close}>✕</button>
          <div className="pp-icon" aria-hidden="true">{allDone ? '\u2705' : spell ? '\u{1F4DD}' : '\u270B'}</div>
          <h2 id="pp-title" className="pp-title">
            {spell ? (items.length ? 'Spelling check' : ask.items.length ? 'All done' : 'No spelling problems found') : allDone ? 'All done' : 'Is this on purpose?'}
          </h2>
          {items.length > 0 && (
            <ul className="pp-list">
              {items.map((p) => (
                <li key={p.key} className={p.serious ? 'pp-serious' : undefined}>
                  <strong>{p.title}</strong> {p.body}{p.blocks === 'print' && ' It can become the active menu, but it can’t be printed until it fits.'}
                  {(p.use || p.keep) && (
                    <span className="pp-item-actions">
                      {p.use && <button className="pp-item-use" onClick={() => { p.use!.run(); done(p.key); }}>{p.use.label}</button>}
                      {p.keep && <button className="pp-item-keep" onClick={() => { p.keep!(); done(p.key); }}>Keep mine</button>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="pp-saved">✓ Don’t worry — your work is saved.</p>
          <div className="pp-actions">
            {spell ? (
              <button className="pp-primary" autoFocus onClick={close}>Done</button>
            ) : allDone ? (
              <button className="pp-primary" autoFocus onClick={() => { close(); onConfirm?.(ask.kind as 'print' | 'publish', []); }}>
                {ask.kind === 'print' ? 'Print Menu' : 'Make It Active'}
              </button>
            ) : (
              <>
                <button className="pp-primary" autoFocus onClick={() => { close(); flashTarget(items[0].target); }}>Fix It</button>
                <button className="pp-secondary" onClick={() => { close(); onConfirm?.(ask.kind as 'print' | 'publish', ask.items); }}>
                  {ask.kind === 'print' ? 'Yes, Print Anyway' : 'Yes, Make It Active'}
                </button>
              </>
            )}
          </div>
          {!spell && <button className="pp-back" onClick={close}>← Go back without {ask.kind === 'print' ? 'printing' : 'changing the active menu'}</button>}
        </div>
      </div>,
      document.body,
    );
  }

  // ── While typing: "doesn't fit" ──────────────────────────────────────────
  if (!auto || problems.length === 0) return null;
  const one = problems.length === 1;
  const close = () => setAuto(false);
  return createPortal(
    <div className="pp-overlay" role="alertdialog" aria-modal="true" aria-labelledby="pp-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pp-box">
        <button className="pp-close" aria-label="Close" title="Close" onClick={close}>✕</button>
        <div className="pp-icon" aria-hidden="true">✋</div>
        <h2 id="pp-title" className="pp-title">
          {one ? problems[0].title : `${problems.length} things won’t fit on the menu`}
        </h2>
        {one ? (
          <>
            <p className="pp-body">{problems[0].body}</p>
            <HowToFix p={problems[0]} onGo={(t) => { close(); flashTarget(t); }} />
          </>
        ) : (
          <ul className="pp-list">
            {problems.map((p) => <li key={p.key}><strong>{p.title}</strong> {p.body}<HowToFix p={p} onGo={(t) => { close(); flashTarget(t); }} /></li>)}
          </ul>
        )}
        <p className="pp-saved">✓ Don’t worry — your work is saved.</p>
        <div className="pp-actions">
          {problems[0].target && <button className="pp-primary" autoFocus={!problems[0].steps} onClick={() => { close(); flashTarget(problems[0].target); }}>Show Me</button>}
          <button className={problems[0].target ? 'pp-secondary' : 'pp-primary'} onClick={close}>OK</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Plain note shown right under a field that has a problem. */
export function ProblemNote({ problem }: { problem?: Problem }) {
  if (!problem) return null;
  return <div className="pp-note">✋ {problem.title} {problem.body}</div>;
}

/** Bar at the top of an editor while the menu doesn't fit: same words, same steps. */
export function FitBar({ problems }: { problems: Problem[] }) {
  const p = problems.find((x) => x.key === 'fit-page');
  if (!p) return null;
  return (
    <div className="fit-bar" role="status">
      <strong>✋ {p.title}</strong> {p.body} It can’t be printed until it fits. Your work is saved.
      <details>
        <summary>How to fix it</summary>
        <HowToFix p={p} onGo={flashTarget} />
      </details>
    </div>
  );
}

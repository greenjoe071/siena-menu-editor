'use client';

import { useState, type ReactNode } from 'react';
import { useReveal } from '@/components/ProblemPopup';
import { playfair } from '@/lib/fonts';

// Baretto-style editor pieces (Dec 2026). Every menu's editor uses the big
// section titles that start closed; Monday, Tue–Wed, Weekend and Generic Chef's
// Specials also use the * Raw / undercooked and Up / Down buttons. Styles: "Big closed sections" in
// globals.css (the editor-scroll element needs the `big-sections` class).

/** One closed-by-default section. Pass `show` + `onShow` for an optional one. */
export function BigSection({ title, count, status, problem, show, onShow, openOnShow, children }: {
  title: string;
  count?: string;
  status?: ReactNode;                // small label by the title, e.g. "too long"
  problem?: string;                  // data-problem target for the "Is this on purpose?" pop-up
  show?: boolean;                    // "Show on menu" checkbox (leave out for sections that always print)
  onShow?: (on: boolean) => void;
  openOnShow?: boolean;              // open it when it's switched on (nothing typed in it yet)
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const revealRef = useReveal(() => setOpen(true));
  const off = show === false;
  const isOpen = open && !off;
  const toggle = () => setOpen((o) => !o);

  return (
    <div className="section-block" ref={revealRef} data-reveal data-problem={problem}>
      <div className={`big-head ${off ? 'is-off' : ''}`} onClick={off ? undefined : toggle}>
        <button type="button" className={`big-head-title ${playfair.className}`} aria-expanded={isOpen} disabled={off}>{title}</button>
        {count && <span className="big-head-count">{count}</span>}
        {status}
        {onShow && (
          <label className="big-show" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={!off}
              onChange={(e) => { onShow(e.target.checked); if (openOnShow) setOpen(e.target.checked); }}
            />
            Show on menu
          </label>
        )}
        <span className="big-head-sign" aria-hidden="true">{off ? '' : isOpen ? '\u2212' : '+'}</span>
      </div>
      <div className={`collapsible-content ${isOpen ? 'open' : ''}`}>
        <div className="section-body">{children}</div>
      </div>
    </div>
  );
}

/** The row of buttons under a dish. Leave out `onRaw` / `onMove` / `onTakeOff` to hide those buttons. */
export function DishActs({ raw, onRaw, index = 0, count = 1, onMove, onTakeOff }: {
  raw?: boolean;
  onRaw?: (raw: boolean) => void;
  index?: number;
  count?: number;
  onMove?: (by: -1 | 1) => void;
  onTakeOff?: () => void;            // only for extra choices in a course
}) {
  return (
    <div className="dish-acts">
      {onRaw && (
        <button
          type="button"
          className="dish-act dish-act--raw"
          aria-pressed={!!raw}
          title="Prints a * after the dish name, and the raw-food note at the bottom of the menu"
          onClick={() => onRaw(!raw)}
        >* Raw / undercooked</button>
      )}
      {onMove && (
        <>
          <button type="button" className="dish-act" disabled={index === 0} onClick={() => onMove(-1)}>Up</button>
          <button type="button" className="dish-act" disabled={index === count - 1} onClick={() => onMove(1)}>Down</button>
        </>
      )}
      {onTakeOff && <button type="button" className="dish-act" onClick={onTakeOff}>Take off</button>}
    </div>
  );
}

/** Swap a list item with its neighbour (Up / Down). */
export function moveItem<T>(list: T[], index: number, by: number): T[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

// Same wording as Dinner. Must match RAW_WARNING in render.js of handoff-monday,
// -tueswed, -weekend, -happyhour, -arw, -coursemenu and -privatedining.
export const RAW_WARNING = '* Consuming raw or undercooked beef, poultry, or seafood may increase your risk of foodborne illness, especially if you have certain medical conditions.';
export const RAW_WARNING_MAX = 240;

export function RawNoteField({ value, onChange }: { value: string | undefined; onChange: (v: string) => void }) {
  const text = value ?? RAW_WARNING;
  const cls = text.length > RAW_WARNING_MAX ? 'char-count over' : 'char-count';
  return (
    <div className="field-group" style={{ marginBottom: 0 }}>
      <div className="field-label-row">
        <label>Raw-food note</label>
        <span className={cls}>{text.length}/{RAW_WARNING_MAX}</span>
      </div>
      <textarea rows={3} value={text} placeholder={RAW_WARNING} onChange={(e) => onChange(e.target.value)} />
      <p className="big-note">
        Prints by itself when a dish is marked * Raw / undercooked. If you leave it blank, the standard wording prints.
      </p>
    </div>
  );
}

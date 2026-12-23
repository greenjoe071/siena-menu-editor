'use client';

import { createContext, useContext, type ReactNode } from 'react';
import MenuNotes from './MenuNotes';
import type { MenuCheck } from '@/lib/use-menu-check';

// The on-screen parts of Check This Menu, the same on every editor.

const Ctx = createContext<MenuCheck | null>(null);

export function MenuCheckProvider({ check, children }: { check: MenuCheck; children: ReactNode }) {
  return <Ctx.Provider value={check}>{children}</Ctx.Provider>;
}

/** Notes for one dish or field. `at` = the same spot as its data-problem. */
export function CheckNotes({ at }: { at: string }) {
  const check = useContext(Ctx);
  if (!check) return null;
  return <MenuNotes notes={check.notesAt(at)} {...check.actions} />;
}

/**
 * One slim row above the editor's bottom bar: Check This Menu, plus the
 * editor's own "Make This the Active Menu" button as children. The line under
 * it only appears when there is something to say, to leave room for the dishes.
 */
export function CheckBar({ children, note }: { children?: ReactNode; note?: string }) {
  const check = useContext(Ctx);
  if (!check?.on && !children) return null;
  const { on, busy, checked, open, offline } = check ?? { on: false, busy: false, checked: false, open: [], offline: '' };
  const found = !on || busy || !checked ? ''
    : open.length ? `${open.length} ${open.length === 1 ? 'thing' : 'things'} to look at \u2014 marked under each dish`
    : offline ? '' : 'All done. Please add any nuts the check didn\u2019t ask about.';
  return (
    <div className="check-bar">
      <div className="check-row">
        {on && (
          <button className="btn-check" onClick={check!.check} disabled={busy}
            title="Looks for spelling in English and Italian, missing ingredients, and possible nuts">
            {busy ? 'Checking\u2026' : '\u2713 Check This Menu'}
          </button>
        )}
        {children}
      </div>
      <div className="check-status" aria-live="polite">
        {note && <div className="check-status--off">{note}</div>}
        {offline && <div className="check-status--off">{offline}</div>}
        {found}
      </div>
    </div>
  );
}

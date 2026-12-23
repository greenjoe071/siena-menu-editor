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

/** The big green button. Goes right above the editor's bottom bar. */
export function CheckBar() {
  const check = useContext(Ctx);
  if (!check?.on) return null;
  const { busy, checked, open, offline } = check;
  return (
    <div className="check-bar">
      <button className="btn-check" onClick={check.check} disabled={busy}>
        {busy ? 'Checking\u2026' : '\u2713 Check This Menu'}
      </button>
      <div className="check-status" aria-live="polite">
        {offline && <div className="check-status--off">{offline}</div>}
        {busy ? 'This takes a few seconds.'
          : !checked ? 'Spelling in English and Italian, missing ingredients, and possible nuts'
          : open.length ? `${open.length} ${open.length === 1 ? 'thing' : 'things'} to look at \u2014 marked under each dish`
          : offline ? '' : 'All done. If a dish has nuts the check didn\u2019t ask about, please add them.'}
      </div>
    </div>
  );
}

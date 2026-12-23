'use client';

import { useEffect, useState, type RefObject } from 'react';
import type { Problem, ProblemStep } from '@/components/ProblemPopup';
import type { CheckField } from './menu-fields';
import type { FitReport } from './fit-page';

// Editor side of the "does it really fit?" check (Dec 2026). The live preview
// measures the page (fit-page.ts) and reports here; fitProblems() turns that
// into plain words with a button to every spot that needs a change.
//
// A menu that doesn't fit can't PRINT. Typing still always saves, and it can
// still be made the active menu.

/** The latest report from one preview. null = still measuring. */
export function useFitReport(frame: RefObject<HTMLIFrameElement>): FitReport | null {
  const [report, setReport] = useState<FitReport | null>(null);
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.data?.type !== 'SIENA_FIT' || e.source !== frame.current?.contentWindow) return;
      setReport(e.data.report as FitReport);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frame]);
  return report;
}

const norm = (s: string) => s.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const short = (s: string) => (s.length > 34 ? s.slice(0, 32).trimEnd() + '\u2026' : s);

export function fitProblems(report: FitReport | null, o: {
  fields?: CheckField[];
  /** Plain names for lists (drinks, desserts), by data-list-id. */
  lists?: Record<string, string>;
  /** Plain names for cards, by data-page-id. */
  cards?: Record<string, string>;
  /** A menu with several pages (Dinner): say which one. */
  paged?: boolean;
  /** Only these cards are being printed (default: all). */
  only?: string[];
  /** Chef picks "leave it off". */
  onLeaveOff?: () => void;
  /** Another way out that isn't leaving something off. */
  choice?: Problem['choice'];
} = {}): Problem[] {
  if (!report || report.fits) return [];
  const pages = o.only ? report.pages.filter((p) => o.only!.includes(p)) : report.pages;
  if (!pages.length) return [];

  const steps = report.steps.filter((s) => !s.page || pages.includes(s.page)).map((s): ProblemStep => {
    if (s.kind === 'remove') {
      const n = s.count ?? 1;
      return { text: `Take ${n} ${n === 1 ? 'item' : 'items'} off ${o.lists?.[s.text] ?? 'the longest list'}.` };
    }
    const f = (o.fields ?? []).find((x) => norm(x.text) === s.text);
    const n = s.letters ?? 0;
    return { text: `Shorten ${s.dish ? `the \u201c${s.dish}\u201d description` : f ? f.say : `\u201c${short(s.text)}\u201d`} by about ${n} ${n === 1 ? 'letter' : 'letters'}.`, target: f?.at };
  });

  const many = pages.length > 1 ? 's' : '';
  const what = o.cards ? `The ${listOf(pages.map((p) => o.cards![p] ?? p))} card${many}`
    : o.paged ? `Page${many} ${listOf(pages)}` : 'The menu';
  const lost = report.lost[0] ? `\u201c${short(report.lost[0])}\u201d` : 'the last line';
  const why = report.why.includes('cut') ? `Right now ${lost} would be cut off.`
    : report.why.includes('overlap') ? `Right now ${lost} would print on top of other words.`
    : `Right now part of ${lost} would be cut off.`;

  return [{
    key: 'fit-page', serious: true, blocks: 'print', target: steps.find((s) => s.target)?.target,
    title: `${what} ${many && (o.cards || o.paged) ? 'don\u2019t' : 'doesn\u2019t'} fit yet.`,
    body: why,
    steps,
    stepsTitle: !steps.length ? 'Make a description shorter, or take a dish off.'
      : report.solved ? (steps.length === 1 ? 'This one change makes it fit:' : `These ${steps.length} changes make it fit:`)
      : 'It\u2019s well over. Start with these, and it checks again as you type:',
    choice: report.leaveOff?.length && o.onLeaveOff
      ? { label: 'Keep every dish as it is', note: `Leaves off ${listOf(report.leaveOff)}.`, run: o.onLeaveOff } : o.choice,
  }];
}

export function listOf(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

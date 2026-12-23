'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import { BigSection, DishActs, RawNoteField } from '@/components/BigSection';
import { publishErrorMessage } from '@/lib/publish-error';
import ProblemPopup, { FitBar, type Problem } from '@/components/ProblemPopup';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { fitProblems, useFitReport } from '@/lib/use-fit';
import { ARW_WORDING, type ArwWording } from '@/lib/arw-wording';
import { dish, field, type CheckField } from '@/lib/menu-fields';
import { printProblems } from '@/lib/print-warnings';

// ── Types ─────────────────────────────────────────────────────────────────

interface ArwItem {
  id: string;
  name: string;
  desc: string;
  upcharge: string;
  raw?: boolean;   // raw / undercooked: * after the name + the note at the bottom
}

interface ArwCourse {
  items: ArwItem[];
}

interface ArwCocktail {
  name: string;
  desc: string;
  price: string;
}

interface ArwMenuData {
  subtitle: string;
  cocktail: ArwCocktail;
  courses: {
    antipasti: ArwCourse;
    entree: ArwCourse;
    dolci: ArwCourse;
  };
  wording?: ArwWording;   // lines that used to be locked; missing = the standard wording
  raw_warning?: string;   // blank/missing = the standard wording
}

type ArwStyle = 'classic' | 'left-aligned';
type CourseKey = 'antipasti' | 'entree' | 'dolci';

interface Violation { field: string; rule: string; lines: number | null }
// Per-field notes only ("wraps to 2 lines"). Whether the page really fits is
// measured separately (use-fit.ts); only that can stop a print.
interface ValidateReport { fits: boolean; overflowPx: number; pageFits: boolean; violations: Violation[]; worstField: string | null }

const STYLE_LABEL: Record<ArwStyle, string> = { classic: 'Two-Column Classic', 'left-aligned': 'Left-Aligned' };
const OTHER_STYLE: Record<ArwStyle, ArwStyle> = { classic: 'left-aligned', 'left-aligned': 'classic' };

// ── Char limits (must match BUILD-SPEC.md and arw-schema.ts — paste-safety
//    caps only, validate.js's live line-count check is authoritative) ──────
const L = {
  subtitle:      45,
  name:          40,
  desc:          140,
  upcharge:      3,
  cocktailName:  40,
  cocktailDesc:  140,
  cocktailPrice: 3,
} as const;

const COURSES: { key: CourseKey; numeral: string; title: string }[] = [
  { key: 'antipasti', numeral: 'I',   title: 'Antipasti' },
  { key: 'entree',    numeral: 'II',  title: 'Entrée' },
  { key: 'dolci',     numeral: 'III', title: 'Dolci' },
];

// Words the AI check reads.
function checkFields(m: ArwMenuData): CheckField[] {
  return [
    field(m, ['subtitle'], 'Menu subtitle', 'subtitle', 'the subtitle'),
    ...(m.cocktail.name.trim() ? dish(m, ['cocktail'], { id: 'cocktail', at: 'cocktail', label: 'Drink', max: L.cocktailDesc, asks: 'nuts' }) : []),
    ...COURSES.flatMap((c) => m.courses[c.key].items.flatMap((it, i) => dish(m, ['courses', c.key, 'items', i], {
      id: `dish-${it.id}`, at: `dish-${it.id}`, label: `${c.title} dish`, max: L.desc,
    }))),
    field(m, ['wording', 'dates'], 'Menu dates', 'subtitle', 'the dates'),
    field(m, ['wording', 'charity'], 'Food bank line', 'wording', 'the food bank line'),
    ...(m.wording?.weekly ?? []).map((_, i) => field(m, ['wording', 'weekly', i, 'text'], 'Also at Siena line', 'wording', 'the “Also at Siena” line')),
    field(m, ['wording', 'footnote'], 'Fine print', 'wording', 'the split checks and gratuity line'),
  ];
}

// Text past its usual length. It still saves, and can still print if it fits.
function longChecks(m: ArwMenuData): Problem[] {
  const out: Problem[] = [];
  const add = (key: string, target: string, what: string, text: string, max: number, options: string) => {
    const over = text.length - max;
    if (over > 0) out.push({
      key: `long-${key}`, target, serious: true,
      title: `${what} is ${over} ${over === 1 ? 'letter' : 'letters'} longer than usual.`,
      body: `Text over ${max} letters often doesn’t fit here. ${options}`,
    });
  };
  const desc = (over: number) => `You can shorten it by about ${over} letters, drop an ingredient or two, or leave it if the preview looks right.`;
  const one = (it: { name: string; desc: string }, key: string, target: string, what: string) => {
    add(`${key}-name`, target, `The name of ${what}`, it.name, L.name, 'You can shorten the name, move some words to the description, or leave it if the preview looks right.');
    add(`${key}-desc`, target, `The description of ${what}`, it.desc, L.desc, desc(it.desc.length - L.desc));
  };
  one(m.cocktail, 'cocktail', 'cocktail', 'the featured cocktail');
  for (const c of COURSES) m.courses[c.key].items.forEach((it, i) =>
    one(it, it.id, `dish-${it.id}`, it.name.trim() && it.name.length <= L.name ? `“${it.name.trim()}”` : `${c.title} dish ${i + 1}`));
  return out;
}

// ── Helpers ───────────────────────────────────────────────────────────────

function filterDigits(v: string): string {
  return v.replace(/[^0-9]/g, '');
}

function useDebounce<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function CharCount({ value, max }: { value: string; max: number }) {
  const len = value.length;
  const cls = len > max ? 'char-count over' : len > max * 0.85 ? 'char-count warn' : 'char-count';
  return <span className={cls}>{len}/{max}</span>;
}

// ── Item slot ─────────────────────────────────────────────────────────────

function ItemSlotCard({
  item, index, violations, onChange,
}: {
  item: ArwItem;
  index: number;
  violations: Set<string>;
  onChange: (updated: ArwItem) => void;
}) {
  const isEmpty = !item.name.trim();
  const nameBad = violations.has(`${item.id}-name`);
  const descBad = violations.has(`${item.id}-desc`);

  function clearSlot() {
    if (isEmpty) return;
    if (!confirm(`Remove "${item.name}" from the menu?\n\nThis clears the slot. The dish grid will reflow automatically.`)) return;
    onChange({ ...item, name: '', desc: '', upcharge: '', raw: false });
  }

  return (
    <div className="dish-row" data-problem={`dish-${item.id}`}>
      <div className="dish-row-header">
        <span className="dish-name-preview">
          Slot {index + 1}{isEmpty ? ' — empty' : ''}{item.raw && !isEmpty ? ' *' : ''}
        </span>
        {!isEmpty && (
          <button className="btn-remove-dish" title="Clear this slot" onClick={clearSlot}>×</button>
        )}
      </div>
      <div className="dish-fields">
        <div className="dish-field-row" style={{ alignItems: 'flex-end', gap: '10px' }}>
          <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
            <div className="field-label-row">
              <label>Dish name{nameBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>wraps to 2 lines</span>}</label>
              <CharCount value={item.name} max={L.name} />
            </div>
            <input
              value={item.name}
              onChange={e => onChange({ ...item, name: e.target.value })}
              placeholder="Dish name"
            />
          </div>
          <div className="field-group" style={{ width: '90px', flexShrink: 0, marginBottom: 0 }}>
            <div className="field-label-row">
              <label>+$</label>
              <CharCount value={item.upcharge} max={L.upcharge} />
            </div>
            <input
              value={item.upcharge}
              onChange={e => onChange({ ...item, upcharge: filterDigits(e.target.value) })}
              placeholder="0"
              inputMode="numeric"
            />
          </div>
        </div>
        <div className="field-group" style={{ marginBottom: 0, marginTop: '8px' }}>
          <div className="field-label-row">
            <label>Description{descBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>too long (max 2 lines)</span>}</label>
            <CharCount value={item.desc} max={L.desc} />
          </div>
          <textarea
            rows={2}
            value={item.desc}
            onChange={e => onChange({ ...item, desc: e.target.value })}
            placeholder="Ingredients"
          />
        </div>
        <DishActs raw={item.raw} onRaw={raw => onChange({ ...item, raw })} />
        <CheckNotes at={`dish-${item.id}`} />
      </div>
    </div>
  );
}

function CourseSection({
  courseKey, title, course, violations, onItemChange,
}: {
  courseKey: CourseKey;
  title: string;
  course: ArwCourse;
  violations: Set<string>;
  onItemChange: (courseKey: CourseKey, itemId: string, updated: ArwItem) => void;
}) {
  const filledCount = course.items.filter(it => it.name.trim()).length;
  const hasViolation = course.items.some(it => violations.has(`${it.id}-name`) || violations.has(`${it.id}-desc`));

  return (
    <BigSection
      title={title}
      count={`${filledCount} of ${course.items.length} dishes`}
      status={hasViolation ? <span className="dd-chip dd-chip--bad">needs a fix</span> : undefined}
    >
      <div className="dish-list">
        {course.items.map((item, i) => (
          <ItemSlotCard
            key={item.id}
            item={item}
            index={i}
            violations={violations}
            onChange={updated => onItemChange(courseKey, item.id, updated)}
          />
        ))}
      </div>
    </BigSection>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function ArwEditorPage() {
  const router = useRouter();
  // "Make a Change" (/arw/fix) reuses this exact editor but reads/writes the
  // LIVE menu directly; /arw/edit works on the draft (Oct 2026 — ARW now has
  // the same draft/publish flow as the other menus).
  const pathname = usePathname();
  const isFix = pathname?.endsWith('/fix') ?? false;
  const src = isFix ? 'current' : 'draft';

  // Read ?style= from the plain browser URL on mount (not next/navigation's
  // useSearchParams, which needs a Suspense boundary in the App Router and
  // has no precedent elsewhere in this codebase — usePathname is used
  // instead on every other editor page). After mount, `style` is plain
  // client state — router.replace() below keeps the URL bar in sync for
  // shareability/refresh, but a soft navigation on the same route doesn't
  // remount this component, so re-reading the URL wouldn't pick it up.
  const [style, setStyle] = useState<ArwStyle | null>(null);
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('style');
    setStyle(fromUrl === 'left-aligned' ? 'left-aligned' : 'classic');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apiPath = isFix ? '/api/arw/fix' : '/api/arw/draft';

  const [menu, setMenu]             = useState<ArwMenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg]       = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: 'arw:' + (isFix ? 'fix' : 'draft'), url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const classicRef = useRef<HTMLIFrameElement>(null);
  const leftRef = useRef<HTMLIFrameElement>(null);
  const fits: Record<ArwStyle, ReturnType<typeof useFitReport>> = { classic: useFitReport(classicRef), 'left-aligned': useFitReport(leftRef) };
  const now = style ?? 'classic';
  const other = OTHER_STYLE[now];
  // Only the style on screen is checked: it's the one that prints.
  const fitProbs = menu ? fitProblems(fits[now], {
    fields: checkFields(menu),
    choice: fits[other]?.fits
      ? { label: `Switch to ${STYLE_LABEL[other]}`, note: 'This menu fits that style just as it is.', run: () => switchStyle(other) } : undefined,
  }) : [];
  const check = useMenuCheck({
    menuName: 'Austin Restaurant Weeks menu', menu, setMenu, menuRef, fields: checkFields, fitPending: fits[now] === null,
    problems: menu ? [...fitProbs, ...longChecks(menu), ...printProblems('arw', menu, saveStatus === 'error')] : [],
    go: (kind) => (kind === 'print' ? doPrint() : handlePublish()),
  });
  const [reports, setReports]       = useState<Record<ArwStyle, ValidateReport | null>>({ classic: null, 'left-aligned': null });
  const [cacheBust]                 = useState(() => Date.now());
  // Whether the cocktail block is shown. Kept as its own state instead of
  // deriving from `!!cocktail.name.trim()` — deriving it meant checking the
  // box while the name was empty was a no-op (the derived value never
  // changed), so the box could never be turned on from a cleared state.
  const [cocktailOn, setCocktailOn] = useState(false);

  const iframeRefs: Record<ArwStyle, React.RefObject<HTMLIFrameElement>> = {
    classic: classicRef,
    'left-aligned': leftRef,
  };
  const prevJsonRef    = useRef<string>('');
  // Last non-empty cocktail values, restored when the box is re-checked
  // after being turned off, so unchecking doesn't destroy typed content.
  const lastCocktailRef = useRef<ArwCocktail>({ name: '', desc: '', price: '' });

  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then(data => {
        setMenu(data);
        prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current);
        setCocktailOn(!!data.cocktail?.name?.trim());
        if (data.cocktail?.name?.trim()) lastCocktailRef.current = data.cocktail;
      })
      .catch(() => setSaveStatus('error'));
  }, [apiPath]);

  const debouncedMenu = useDebounce(menu, 800);

  // Server save. Typing always saves; a menu that doesn't fit only blocks printing.
  const saveToServer = useCallback(async (data: ArwMenuData) => {
    const json = JSON.stringify(data);
    if (json === prevJsonRef.current) return;
    prevJsonRef.current = json;
    setSaveStatus('saving');
    setSaveMsg('Saving…');
    try {
      const res = await fetch(apiPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg = body.issues
          ? body.issues.map((i: { message: string }) => i.message).join('; ')
          : (body.error || 'Save failed');
        setSaveStatus('error');
        setSaveMsg(msg);
        return;
      }
      setSaveStatus('saved'); confirmSaved(json);
      setSaveMsg('Saved');
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch {
      setSaveStatus('error');
      setSaveMsg('Network error');
    }
  }, [apiPath]);

  // Per-field notes, reported by both previews (visible + hidden).
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!e.data || e.data.type !== 'SIENA_ARW_VALIDATE_RESULT') return;
      const msgStyle = e.data.style as ArwStyle;
      if (e.source !== iframeRefs[msgStyle]?.current?.contentWindow) return;
      const report = e.data.report as ValidateReport;
      setReports(prev => {
        const next = { ...prev, [msgStyle]: report };
        return next;
      });
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveToServer, style]);

  // Debounce menu edits → push to BOTH iframes for live preview + dual validation
  useEffect(() => {
    if (!debouncedMenu || prevJsonRef.current === '') return;
    saveToServer(debouncedMenu);   // typing always saves; fit is only a warning
    setReports({ classic: null, 'left-aligned': null });
    (['classic', 'left-aligned'] as ArwStyle[]).forEach(s => {
      iframeRefs[s].current?.contentWindow?.postMessage(
        { type: 'SIENA_ARW_UPDATE', payload: debouncedMenu },
        '*'
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedMenu]);

  // ── Mutations ───────────────────────────────────────────────────────────

  function handleItemChange(courseKey: CourseKey, itemId: string, updated: ArwItem) {
    setMenu(m => {
      if (!m) return m;
      const items = m.courses[courseKey].items.map(it => (it.id === itemId ? updated : it));
      return { ...m, courses: { ...m.courses, [courseKey]: { items } } };
    });
  }

  function setWording(change: Partial<ArwWording>) {
    setMenu(m => m && { ...m, wording: { ...m.wording, ...change } });
  }

  function handleCocktailChange(updated: ArwCocktail) {
    lastCocktailRef.current = updated;
    setMenu(m => m && { ...m, cocktail: updated });
  }

  function handleCocktailToggle(checked: boolean) {
    setCocktailOn(checked);
    if (checked) {
      handleCocktailChange(lastCocktailRef.current);
    } else {
      setMenu(m => {
        if (!m) return m;
        lastCocktailRef.current = m.cocktail;
        return { ...m, cocktail: { name: '', desc: '', price: '' } };
      });
    }
  }

  function switchStyle(next: ArwStyle) {
    if (!style || next === style) return;
    setStyle(next);
    router.replace(`${pathname}?style=${next}`, { scroll: false });
  }

  // ── Publish / discard / clear ─────────────────────────────────────────
  const [publishing, setPublishing] = useState(false);

  function askPublish() {
    if (!menu) return;
    const missing: string[] = [];
    for (const c of COURSES) menu.courses[c.key].items.forEach((it, n) => {
      if (!it.name.trim()) missing.push(`${c.title} dish ${n + 1}`);
    });
    if (missing.length) {
      setSaveStatus('error');
      setSaveMsg('Before making this the active menu, give every dish a name: ' + missing.join(', '));
      return;
    }
    check.askOrGo('publish');
  }

  function doPrint() {
    localStorage.setItem('siena-arw-print-data', JSON.stringify(menu));
    window.open(`/arw-print?style=${style}&src=${src}&warned=1`, '_blank');
  }

  async function handlePublish() {
    if (!menu) return;
    setPublishing(true);
    setSaveMsg('Publishing…');
    try {
      await fetch('/api/arw/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
      const res = await fetch('/api/arw/publish', { method: 'POST' });
      if (!res.ok) { setPublishing(false); setSaveStatus('error'); setSaveMsg(await publishErrorMessage(res)); return; }
      window.location.href = '/arw';
    } catch { setPublishing(false); setSaveStatus('error'); setSaveMsg('Network error while publishing'); }
  }

  function handleClearAll() {
    if (!confirm('Clear every dish name, description, and upcharge?\n\nThe subtitle and featured cocktail stay as-is. Your draft saves as you type, even before every dish is filled in.')) return;
    check.reset();
    setMenu(m => {
      if (!m) return m;
      const courses = { ...m.courses };
      for (const c of COURSES) {
        courses[c.key] = { items: m.courses[c.key].items.map(it => ({ ...it, name: '', desc: '', upcharge: '', raw: false })) };
      }
      return { ...m, courses };
    });
  }

  if (!style || !menu) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        Loading menu…
      </div>
    );
  }

  const activeReport = reports[style];
  const weekly = menu.wording?.weekly ?? ARW_WORDING.weekly;
  const otherStyle = OTHER_STYLE[style];
  const violationFields = new Set((activeReport?.violations ?? []).map(v => v.field));
  const subtitleBad = violationFields.has('subtitle');
  const cocktailNameBad = violationFields.has('cocktail-name');
  const cocktailDescBad = violationFields.has('cocktail-desc');
  const cocktailPriceBad = violationFields.has('cocktail-price');
  const saveStatusClass =
    saveStatus === 'saved'  ? 'save-status saved'  :
    saveStatus === 'saving' ? 'save-status saving' :
    saveStatus === 'error' ? 'save-status error'  : 'save-status';

  const needsFix = <span className="dd-chip dd-chip--bad">needs a fix</span>;

  return (
    <MenuCheckProvider check={check}>
    <div className="app">
      {recoveryBanner}
      <ProblemPopup problems={fitProbs} request={check.popupReq} onConfirm={check.confirmed} />

      {/* ── Editor pane ──────────────────────────────────────────── */}
      <div className="editor-pane">
        <div className="editor-header">
          <Link href="/arw" className="btn-back">← Back</Link>
          <h1>Austin Restaurant Weeks</h1>
          <Link href="/" className="btn-home">🏠 Home</Link>
        </div>

        <FitBar problems={fitProbs} />
        <div className="draft-banner fix-banner">
          {isFix
            ? <>✏️ You&rsquo;re editing the <strong>active menu</strong> in <strong>{STYLE_LABEL[style]}</strong>. Every change saves right away — there&rsquo;s no draft and no publish step.</>
            : <>✏️ Editing a draft in <strong>{STYLE_LABEL[style]}</strong>. The active menu is unchanged until you publish.</>}
          {fits[other]?.fits === false && !fitProbs.length && (
            <> Note: <strong>{STYLE_LABEL[otherStyle]}</strong> currently doesn&rsquo;t fit this content — switch to it before printing that style.</>
          )}
        </div>

        <div className="editor-scroll chef-mode big-sections">

          <div className="weekend-instructions" style={{ margin: '12px 0 8px' }}>
            <p>Three fixed courses — 5 Antipasti, 8 Entr&eacute;e, 3 Dolci — plus one featured cocktail. You can edit any dish or clear a slot to remove it, but slots can&rsquo;t be added.</p>
          </div>

          {/* Subtitle */}
          <BigSection title="Top of the Menu" problem="subtitle" status={subtitleBad ? needsFix : undefined}>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Menu subtitle{subtitleBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>wraps to 2 lines</span>}</label>
                <CharCount value={menu.subtitle} max={L.subtitle} />
              </div>
              <input
                value={menu.subtitle}
                onChange={e => setMenu(m => m && { ...m, subtitle: e.target.value })}
                placeholder="Three-Course Prix Fixe Dinner"
              />
            </div>
            <div className="dish-field-row" style={{ gap: '10px', marginTop: '10px' }}>
              <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
                <label>Dates</label>
                <input value={menu.wording?.dates ?? ARW_WORDING.dates} onChange={e => setWording({ dates: e.target.value })} placeholder={ARW_WORDING.dates} />
              </div>
              <div className="field-group" style={{ width: '90px', flexShrink: 0, marginBottom: 0 }}>
                <label>Price $</label>
                <input value={menu.wording?.price ?? ARW_WORDING.price} onChange={e => setWording({ price: filterDigits(e.target.value).slice(0, 3) })} placeholder={ARW_WORDING.price} inputMode="numeric" />
              </div>
            </div>
            <CheckNotes at="subtitle" />
          </BigSection>

          {/* Featured cocktail */}
          <BigSection
            title="Featured Cocktail"
            problem="cocktail"
            status={cocktailNameBad || cocktailDescBad || cocktailPriceBad ? needsFix : undefined}
            show={cocktailOn}
            onShow={handleCocktailToggle}
            openOnShow
          >
            <div className="dish-field-row" style={{ alignItems: 'flex-end', gap: '10px', marginBottom: '10px' }}>
              <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Cocktail name{cocktailNameBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>wraps to 2 lines</span>}</label>
                  <CharCount value={menu.cocktail.name} max={L.cocktailName} />
                </div>
                <input
                  value={menu.cocktail.name}
                  onChange={e => handleCocktailChange({ ...menu.cocktail, name: e.target.value })}
                  placeholder="e.g. The Siena Sunbeam"
                />
              </div>
              <div className="field-group" style={{ width: '90px', flexShrink: 0, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Price{cocktailPriceBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>digits only</span>}</label>
                  <CharCount value={menu.cocktail.price} max={L.cocktailPrice} />
                </div>
                <input
                  value={menu.cocktail.price}
                  onChange={e => handleCocktailChange({ ...menu.cocktail, price: filterDigits(e.target.value) })}
                  placeholder="14"
                  inputMode="numeric"
                />
              </div>
            </div>
            <div className="big-note" style={{ marginTop: '-4px', marginBottom: '10px' }}>
              Price prints as digits only — no $ shown on the menu.
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Description{cocktailDescBad && <span className="dd-chip dd-chip--bad" style={{ marginLeft: '6px' }}>too long (max 2 lines)</span>}</label>
                <CharCount value={menu.cocktail.desc} max={L.cocktailDesc} />
              </div>
              <textarea
                rows={2}
                value={menu.cocktail.desc}
                onChange={e => handleCocktailChange({ ...menu.cocktail, desc: e.target.value })}
                placeholder="Ingredients"
              />
            </div>
            <CheckNotes at="cocktail" />
          </BigSection>

          {COURSES.map(c => (
            <CourseSection
              key={c.key}
              courseKey={c.key}
              title={c.title}
              course={menu.courses[c.key]}
              violations={violationFields}
              onItemChange={handleItemChange}
            />
          ))}

          {/* Lines at the bottom of the page */}
          <BigSection title="Bottom of the Menu" problem="wording">
            <p className="big-note" style={{ marginTop: 0 }}>Clear a line to take it off the menu.</p>
            <div className="field-group">
              <label>Food bank line</label>
              <input value={menu.wording?.charity ?? ARW_WORDING.charity} onChange={e => setWording({ charity: e.target.value })} />
            </div>
            <div className="field-group">
              <label>Also at Siena</label>
              {weekly.map((r, i) => (
                <div key={i} className="dish-field-row" style={{ gap: '10px', marginBottom: '6px' }}>
                  <input aria-label={`Day ${i + 1}`} style={{ width: '90px', flexShrink: 0 }} value={r.day} placeholder={ARW_WORDING.weekly[i]?.day}
                    onChange={e => setWording({ weekly: weekly.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)) })} />
                  <input aria-label={`Special ${i + 1}`} style={{ flex: 1 }} value={r.text} placeholder={ARW_WORDING.weekly[i]?.text}
                    onChange={e => setWording({ weekly: weekly.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                </div>
              ))}
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label>Split checks and gratuity</label>
              <input value={menu.wording?.footnote ?? ARW_WORDING.footnote} onChange={e => setWording({ footnote: e.target.value })} />
            </div>
            <CheckNotes at="wording" />
          </BigSection>

          {/* Raw-food note */}
          <BigSection title="Fine Print" problem="footer">
            <RawNoteField value={menu.raw_warning} onChange={v => setMenu(m => m && { ...m, raw_warning: v })} />
          </BigSection>

        </div>{/* end editor-scroll */}

        <CheckBar>
          {!isFix && (
            <button title="Your draft becomes the active menu. Until then, the active menu stays as it is." className="btn-publish" onClick={askPublish} disabled={publishing || check.busy}>{publishing ? 'Publishing…' : check.busy ? 'Checking…' : 'Make This the Active Menu'}</button>
          )}
        </CheckBar>
        <div className="editor-footer">
          {!isFix && <button className="btn-new-week" onClick={handleClearAll}>Clear All</button>}
          <span className={saveStatusClass} style={{ flex: 1, marginLeft: isFix ? 0 : '8px' }}>
            {saveStatus === 'saved'  ? '✓ Saved' :
             saveStatus === 'saving' ? 'Saving…' :
             saveStatus === 'error'  ? `⚠ ${saveMsg}` :
             'Auto-saves'}
          </span>
          <EarlierVersions
            apiPath={apiPath} previewBase="/arw-preview" isFix={isFix}
            getEditorMenu={() => menuRef.current}
            beforeReload={() => confirmSaved(JSON.stringify(menuRef.current))}
          />
          <button
            className="btn-print"
            disabled={check.busy}
            onClick={() => check.askOrGo('print')}
          >
            {check.busy ? 'Checking…' : 'Print Menu'}
          </button>
        </div>
      </div>

      {/* ── Preview pane ─────────────────────────────────────────── */}
      <div className="preview-pane">
        <div className="preview-toolbar">
          <span>Live preview — {STYLE_LABEL[style]}</span>
          <button
            className="btn-ghost"
            style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.3)', fontSize: '12px', padding: '4px 10px' }}
            onClick={() => switchStyle(otherStyle)}
          >
            ⇄ Switch to {STYLE_LABEL[otherStyle]}
          </button>
        </div>
        <iframe
          ref={iframeRefs.classic}
          src={`/arw-preview?style=classic&src=${src}&v=${cacheBust}`}
          className="preview-iframe"
          title="ARW menu preview — Two-Column Classic"
          style={style !== 'classic' ? { position: 'fixed', top: '-9999px', left: '-9999px', width: '816px', height: '1056px' } : undefined}
        />
        <iframe
          ref={iframeRefs['left-aligned']}
          src={`/arw-preview?style=left-aligned&src=${src}&v=${cacheBust}`}
          className="preview-iframe"
          title="ARW menu preview — Left-Aligned"
          style={style !== 'left-aligned' ? { position: 'fixed', top: '-9999px', left: '-9999px', width: '816px', height: '1056px' } : undefined}
        />
      </div>

    </div>
    </MenuCheckProvider>
  );
}

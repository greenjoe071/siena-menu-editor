'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import { BigSection, DishActs, RawNoteField, moveItem } from '@/components/BigSection';
import ProblemPopup, { ProblemNote, type Problem } from '@/components/ProblemPopup';
import { publishErrorMessage } from '@/lib/publish-error';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { dish, field, type CheckField } from '@/lib/menu-fields';

// Generic 2–4 course menu editor (handoff-coursemenu). Same flow as Tue–Wed:
// /coursemenu/edit edits the draft, /coursemenu/fix (same component) edits the
// live menu. Layout-budget model — the validator in the preview iframe decides
// whether a change fits; nothing saves while it doesn't (BUILD-SPEC §4).

// ── Types ─────────────────────────────────────────────────────────────────

type CourseId = 'course-1' | 'course-2' | 'course-3' | 'course-4';

interface Course {
  id: CourseId;
  title: string;
  desc: string;
  raw?: boolean;   // raw / undercooked: * after the name + the note at the bottom
  more?: Dish[];   // extra choices: 2+ dishes print side by side with “choose one”
}

interface Dish { title: string; desc: string; raw?: boolean }

interface CourseMenuData {
  header: string;
  price: string;
  description: string;
  courses: Course[];
  addon: { title: string; price: string; desc: string };
  footer: { enabled: boolean; policy_line: string };
  raw_warning?: string;   // blank/missing = the standard wording
}

interface ValidateIssue { code: string; section: string | null; message: string }
interface ValidateReport { fits: boolean; issues?: ValidateIssue[]; worstSection?: string | null }

// Paste-safety caps (must match coursemenu-schema.ts — the validator is authoritative)
const L = {
  header:      60,
  price:       3,
  description: 120,
  courseTitle: 60,
  courseDesc:  240,
  addonTitle:  40,
  addonPrice:  3,
  addonDesc:   120,
  policyLine:  300,
} as const;

const ROMAN = ['I', 'II', 'III', 'IV'] as const;
const COUNT_WORDS = ['', '', 'Two', 'Three', 'Four'] as const;
const headerFor = (n: number) => `${COUNT_WORDS[n]} Course Special`;

// Must match coursemenu-schema.ts. 10 dishes is what still fits one page with
// everything switched on and two-line descriptions (measured Dec 2026).
const MAX_CHOICES = 4;
const MAX_DISHES  = 10;

// A course's dishes as one list, and back again.
const dishesOf = (c: Course): Dish[] => [{ title: c.title, desc: c.desc, raw: c.raw }, ...(c.more ?? [])];
function withDishes(c: Course, dishes: Dish[]): Course {
  const [first, ...more] = dishes;
  const { more: _old, ...rest } = c;
  return { ...rest, title: first.title, desc: first.desc, raw: first.raw, ...(more.length ? { more } : {}) };
}
const totalDishes = (m: CourseMenuData) => m.courses.reduce((t, c) => t + dishesOf(c).length, 0);
const dishAt = (course: number, d: number) => `course-${course + 1}-dish-${d + 1}`;

// Removing/adding courses renumbers them; ids always follow position.
function renumber(courses: Course[]): Course[] {
  return courses.map((c, i) => ({ ...c, id: `course-${i + 1}` as CourseId }));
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

function PriceInput({ value, onChange, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="price-input-wrap">
      <span className="price-dollar">$</span>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        maxLength={L.price}
        onChange={e => onChange(filterDigits(e.target.value))}
        placeholder={placeholder}
        style={{ width: '60px' }}
      />
    </div>
  );
}

// ── CourseCard ────────────────────────────────────────────────────────────

// Validator issues -> plain words (Oct 2026: one big pop-up, child-simple).
function plainProblems(issues: ValidateIssue[]): Problem[] {
  return issues.map((i): Problem => {
    const course = /^course-(\d)$/.exec(i.section ?? '');
    switch (i.code) {
      case 'header-wrap':
        return { key: i.code, target: 'hero', title: 'The menu name is too long.', body: 'It has to fit on one line next to the price. Make it shorter.' };
      case 'desc-overflow':
        return { key: i.code, target: 'description', title: 'The line under the menu name is too long.', body: 'It has to fit on one line. Make it shorter.' };
      case 'course-count':
        return { key: i.code, title: 'A menu needs 2 to 4 courses.', body: 'Pick 2, 3, or 4 at the top.' };
      case 'page-overflow':
        return course
          ? { key: i.code, target: i.section!, title: 'The menu is too long for the page.', body: `Shorten the descriptions in Course ${ROMAN[+course[1] - 1]}.` }
          : { key: i.code, target: i.section ?? undefined, title: 'The menu is too long for the page.', body: 'Make a description shorter.' };
      default:
        return { key: i.code, target: i.section ?? undefined, title: 'Something doesn’t fit on the menu.', body: i.message };
    }
  });
}

// Words the AI check reads.
function checkFields(m: CourseMenuData): CheckField[] {
  return [
    field(m, ['header'], 'Menu name at the top', 'hero', 'the menu name'),
    field(m, ['description'], 'One-line description under the menu name', 'description', 'the line under the menu name'),
    ...m.courses.flatMap((c, i) => dishesOf(c).flatMap((_, d, all) => dish(m, d ? ['courses', i, 'more', d - 1] : ['courses', i], {
      id: dishAt(i, d), label: `Course ${ROMAN[i]} dish`, at: dishAt(i, d), say: all.length > 1 ? undefined : `Course ${ROMAN[i]}`, name: 'title', max: L.courseDesc,
    }))),
    field(m, ['addon', 'title'], 'Add-on name', 'addon', 'the add-on'),
    field(m, ['addon', 'desc'], 'Add-on note', 'addon', 'the add-on note'),
  ];
}

// Things worth a second look at Print / Make Active (Oct 2026). Nothing is
// ever blocked — the pop-up asks "Is this on purpose?". serious = red.
function menuChecks(m: CourseMenuData): Problem[] {
  const out: Problem[] = [];
  const has = (v: string) => v.trim() !== '';
  if (!has(m.header)) out.push({ key: 'no-header', target: 'hero', serious: true,
    title: 'The menu has no name at the top.', body: 'The top of the menu will be blank.' });
  m.courses.forEach((c, i) => {
    const n = ROMAN[i];
    const all = dishesOf(c);
    const filled = all.filter(d => has(d.title) || has(d.desc));
    if (!filled.length) {
      out.push({ key: `${c.id}-empty`, target: dishAt(i, 0), serious: true,
        title: `Course ${n} is empty.`, body: `It will print as a lonely “${n}” with nothing under it.` });
      return;
    }
    all.forEach((d, k) => {
      const key = dishAt(i, k), target = key;
      if (!has(d.title) && !has(d.desc)) out.push({ key: `${key}-empty`, target,
        title: `Course ${n} has an empty choice.`, body: 'It won’t print. Fill it in or take it off.' });
      else if (!has(d.title)) out.push({ key: `${key}-no-name`, target, serious: true,
        title: `${all.length > 1 ? `A choice in Course ${n}` : `Course ${n}`} has a description but no dish name.`, body: 'The description will print with no name above it.' });
      else if (!has(d.desc)) out.push({ key: `${key}-no-desc`, target,
        title: `Course ${n} (${d.title.trim()}) has no description.`, body: 'Only the dish name will print.' });
    });
  });
  if (!has(m.price)) out.push({ key: 'no-price', target: 'price',
    title: 'There\u2019s no price on this menu.', body: 'No price will print at the top.' });
  const a = m.addon;
  if (has(a.title) && !has(a.price)) out.push({ key: 'addon-no-price', target: 'addon',
    title: `The add-on \u201c${a.title.trim()}\u201d has no price.`, body: 'It will print without one.' });
  if (!has(a.title) && (has(a.price) || has(a.desc))) out.push({ key: 'addon-no-name', target: 'addon',
    title: 'The add-on has no name.', body: 'Without a name, the add-on won\u2019t print at all.' });
  return out;
}

// One dish. A course's first dish and its extra choices all look the same here.
function DishCard({ dish: d, at, label, index, count, onChange, onMove, onTakeOff }: {
  dish: Dish;
  at: string;
  label: string;
  index: number;
  count: number;
  onChange: (d: Dish) => void;
  onMove: (by: -1 | 1) => void;
  onTakeOff: () => void;
}) {
  const several = count > 1;
  return (
    <div className="dish-row" data-problem={at}>
      <div className="dish-row-header">
        <span className="dish-name-preview">{d.title || label}{d.raw ? ' *' : ''}</span>
      </div>
      <div className="dish-fields">
        <div className="field-group">
          <div className="field-label-row">
            <label>Dish name</label>
            <CharCount value={d.title} max={L.courseTitle} />
          </div>
          <input
            value={d.title}
            maxLength={L.courseTitle}
            onChange={e => onChange({ ...d, title: e.target.value })}
            placeholder="e.g. Risotto ai Funghi"
          />
        </div>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <div className="field-label-row">
            <label>Description (optional)</label>
            <CharCount value={d.desc} max={L.courseDesc} />
          </div>
          <textarea
            rows={2}
            value={d.desc}
            maxLength={L.courseDesc}
            onChange={e => onChange({ ...d, desc: e.target.value })}
            placeholder="Ingredients and preparation"
          />
        </div>
        <DishActs
          raw={d.raw} onRaw={raw => onChange({ ...d, raw })}
          index={index} count={count}
          onMove={several ? onMove : undefined}
          onTakeOff={several ? onTakeOff : undefined}
        />
        <CheckNotes at={at} />
      </div>
    </div>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function CourseMenuEditorPage() {
  const pathname = usePathname();
  const isFix = pathname?.endsWith('/fix') ?? false;
  const apiPath = isFix ? '/api/coursemenu/fix' : '/api/coursemenu/draft';
  const src = isFix ? 'current' : 'draft';

  const [menu, setMenu]             = useState<CourseMenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg]       = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  // Page-fit problem shown in the footer — a warning only; saving never waits on it.
  const [fitMsg, setFitMsg] = useState('');
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: 'coursemenu:' + (isFix ? 'fix' : 'draft'), url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [previewUrl, setPreviewUrl] = useState(`/coursemenu-preview?src=${src}`);
  const [report, setReport]         = useState<ValidateReport | null>(null);
  // Add-on is "on" when it has a title; this keeps the fields open while the
  // title is still blank right after ticking the box.
  const [addonOpen, setAddonOpen]   = useState(false);
  const [everPublished, setEverPublished] = useState(true);
  const iframeRef      = useRef<HTMLIFrameElement>(null);
  const prevJsonRef    = useRef<string>('');

  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then((data: CourseMenuData) => {
        setMenu(data);
        prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current);
      })
      .catch(() => setSaveStatus('error'));
  }, [apiPath]);

  useEffect(() => {
    fetch('/api/coursemenu/status').then(r => r.json()).then(d => setEverPublished(!!d.published)).catch(() => {});
  }, []);

  const debouncedMenu = useDebounce(menu, 800);

  // Server save — only called after validation confirms the page fits
  const saveToServer = useCallback(async (data: CourseMenuData) => {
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
        const msg  = body.issues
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

  // ── Validation listener ─────────────────────────────────────────────────
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!e.data || e.data.type !== 'SIENA_COURSEMENU_VALIDATE_RESULT') return;
      // Only the editor's own preview — not an Earlier Versions preview.
      if (e.source !== iframeRef.current?.contentWindow) return;
      const r = e.data.report as ValidateReport;
      setReport(r);
      setFitMsg(r.fits ? '' : 'Doesn’t fit the page yet — fix the highlighted problem before printing');
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [saveToServer]);

  // Debounce edits → send to iframe for live preview + validation
  useEffect(() => {
    if (!debouncedMenu || prevJsonRef.current === '') return;
    saveToServer(debouncedMenu);   // typing always saves; fit is only a warning
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'SIENA_COURSEMENU_UPDATE', payload: debouncedMenu },
      '*'
    );
  }, [debouncedMenu]);

  // ── Mutations ───────────────────────────────────────────────────────────

  // When the course count changes, swap the header to match — but only if
  // it's still one of the auto-suggested headers (never overwrite typed text).
  function withCourses(m: CourseMenuData, courses: Course[]): CourseMenuData {
    const autoHeader = m.header.trim() === '' || m.header === headerFor(m.courses.length);
    return { ...m, courses: renumber(courses), header: autoHeader ? headerFor(courses.length) : m.header };
  }

  // The 2 / 3 / 4 picker at the top. Going down drops courses off the END
  // (use the arrows first to keep a different one) — confirm if they have text.
  function handleSetCount(target: number) {
    if (!menu || target === menu.courses.length) return;
    if (target < menu.courses.length) {
      const dropped = menu.courses.slice(target).flatMap(dishesOf).filter(d => d.title || d.desc);
      if (dropped.length && !confirm(
        `Switch to ${target} courses?\n\nThis removes ${dropped.map(d => d.title || 'an unnamed dish').join(' and ')} from the end of the menu.`
      )) return;
    }
    setMenu(m => {
      if (!m) return m;
      const courses = m.courses.slice(0, target);
      while (courses.length < target) courses.push({ id: 'course-4', title: '', desc: '' });
      return withCourses(m, courses);
    });
  }

  function handleMoveCourse(index: number, dir: -1 | 1) {
    if (index + dir >= 0 && index + dir < (menu?.courses.length ?? 0)) {
      // The notes travel with their dishes.
      const a = `course-${index + 1}-`, b = `course-${index + dir + 1}-`;
      check.moveNotes(id => id.startsWith(a) ? b + id.slice(a.length) : id.startsWith(b) ? a + id.slice(b.length) : id);
    }
    setMenu(m => m && { ...m, courses: renumber(moveItem(m.courses, index, dir)) });
  }

  // ── Choices inside a course ──
  function setDishes(index: number, change: (dishes: Dish[]) => Dish[]) {
    setMenu(m => m && { ...m, courses: m.courses.map((c, i) => i === index ? withDishes(c, change(dishesOf(c))) : c) });
  }

  function handleAddChoice(index: number) {
    if (!menu || totalDishes(menu) >= MAX_DISHES || dishesOf(menu.courses[index]).length >= MAX_CHOICES) return;
    setDishes(index, ds => [...ds, { title: '', desc: '' }]);
  }

  function handleMoveDish(index: number, d: number, by: -1 | 1) {
    const a = dishAt(index, d), b = dishAt(index, d + by);
    check.moveNotes(id => id === a ? b : id === b ? a : id);
    setDishes(index, ds => moveItem(ds, d, by));
  }

  function handleTakeOff(index: number, d: number) {
    if (!menu) return;
    const all = dishesOf(menu.courses[index]);
    if (all.length < 2) return;
    if ((all[d].title || all[d].desc) && !confirm(`Take ${all[d].title ? `“${all[d].title}”` : 'this dish'} off the menu?`)) return;
    // Notes on the dishes below it move up one.
    check.moveNotes(id => {
      for (let k = d; k < all.length; k++) if (id === dishAt(index, k)) return k === d ? null : dishAt(index, k - 1);
      return id;
    });
    setDishes(index, ds => ds.filter((_, k) => k !== d));
  }

  function handleClearAll() {
    if (!confirm('Clear the menu?\n\nThis blanks the price, description, every dish, and the add-on so you can start fresh. The number of courses and the footer stay.')) return;
    check.reset();
    setMenu(m => m && {
      ...m,
      price: '',
      description: '',
      courses: m.courses.map(c => ({ ...c, title: '', desc: '', raw: false, more: undefined })),
      addon: { title: '', price: '', desc: '' },
    });
  }

  // ── Publish / discard ──────────────────────────────────────────────────
  const [publishing, setPublishing] = useState(false);

  async function doPublish() {
    if (!menu) return;
    setPublishing(true);
    setSaveMsg('Publishing…');
    try {
      await fetch('/api/coursemenu/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
      const res = await fetch('/api/coursemenu/publish', { method: 'POST' });
      if (!res.ok) { setPublishing(false); setSaveStatus('error'); setSaveMsg(await publishErrorMessage(res)); return; }
      window.location.href = '/coursemenu';
    } catch { setPublishing(false); setSaveStatus('error'); setSaveMsg('Network error while publishing'); }
  }

  const issues = report && !report.fits ? report.issues ?? [] : [];
  const flagged = new Set(issues.map(i => i.section));
  const problems = plainProblems(issues);
  const problemFor = (target: string) => problems.find(p => p.target === target);
  const check = useMenuCheck({
    menuName: 'Generic course menu', menu, setMenu, menuRef, fields: checkFields,
    problems: menu ? [...problems.map(p => ({ ...p, key: 'fit-' + p.key, serious: true })), ...menuChecks(menu)] : [],
    go: kind => (kind === 'print' ? doPrint() : doPublish()),
  });

  if (!menu) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        Loading menu…
      </div>
    );
  }

  const showAddon = menu.addon.title !== '' || addonOpen;
  const n = menu.courses.length;
  const total = totalDishes(menu);

  const saveStatusClass =
    saveStatus === 'saved'  ? 'save-status saved'  :
    saveStatus === 'saving' ? 'save-status saving' :
    saveStatus === 'error' ? 'save-status error'  : 'save-status';

  const needsFix = (...sections: string[]) =>
    sections.some(x => flagged.has(x)) ? <span className="dd-chip dd-chip--bad">too long</span> : undefined;

  function doPrint() {
    localStorage.setItem('siena-coursemenu-print-data', JSON.stringify(menu));
    // The pop-up already asked about everything (fit included), so the print
    // page shouldn't ask again.
    window.open(`/coursemenu-print?src=${src}&warned=1&fitwarned=1`, '_blank');
  }

  return (
    <MenuCheckProvider check={check}>
    <div className="app">
      {recoveryBanner}

      {/* ── Editor pane ──────────────────────────────────────────── */}
      <div className="editor-pane">
        <div className="editor-header">
          <Link href="/coursemenu" className="btn-back">← Back</Link>
          <h1>Generic Menu</h1>
          <Link href="/" className="btn-home">🏠 Home</Link>
        </div>

        <ProblemPopup problems={problems} request={check.popupReq} onConfirm={check.confirmed} />

        {isFix && (
          <div className="draft-banner fix-banner">
            ✏️ You&rsquo;re editing the <strong>active menu</strong>. Every change saves right away — there&rsquo;s no draft and no publish step.
          </div>
        )}

        <div className="editor-scroll chef-mode big-sections">

          <p className="big-note" style={{ margin: '0 2px 12px', fontSize: '14px' }}>
            This menu holds up to <strong>{MAX_DISHES} dishes</strong>: 2 to 4 courses, with up to {MAX_CHOICES} choices in each course.
          </p>

          {/* Course count */}
          <div className="page-group">
            <div className="page-group-label">How many courses?</div>
            <div className="course-count-picker" role="radiogroup" aria-label="Number of courses">
              {[2, 3, 4].map(c => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={n === c}
                  className={`course-count-btn ${n === c ? 'active' : ''}`}
                  disabled={c > n && total + (c - n) > MAX_DISHES}
                  onClick={() => handleSetCount(c)}
                >
                  {c} Courses
                </button>
              ))}
            </div>
            {n < 4 && total + (4 - n) > MAX_DISHES && (
              <p className="big-note" style={{ margin: '-6px 2px 14px' }}>To add a course, take a dish off first. The page holds {MAX_DISHES}.</p>
            )}
          </div>

          {/* Header + price + description */}
          <BigSection title="Top of the Menu" status={needsFix('hero', 'description')}>
            <div className="dish-field-row" style={{ alignItems: 'flex-end', marginBottom: '10px' }}>
              <div className="field-group" data-problem="hero" style={{ flex: 1, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Header</label>
                  <CharCount value={menu.header} max={L.header} />
                </div>
                <input
                  value={menu.header}
                  maxLength={L.header}
                  onChange={e => setMenu(m => m && { ...m, header: e.target.value })}
                  placeholder={headerFor(n)}
                />
              </div>
              <div className="field-group" data-problem="price" style={{ width: '100px', flexShrink: 0, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Price</label>
                </div>
                <PriceInput
                  value={menu.price}
                  onChange={v => setMenu(m => m && { ...m, price: v })}
                  placeholder="55"
                />
              </div>
            </div>
            <ProblemNote problem={problemFor('hero')} />
            <CheckNotes at="hero" />
            <div className="field-group" data-problem="description" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>One-line description (optional)</label>
                <CharCount value={menu.description} max={L.description} />
              </div>
              <input
                value={menu.description}
                maxLength={L.description}
                onChange={e => setMenu(m => m && { ...m, description: e.target.value })}
                placeholder="e.g. Available for a limited time"
              />
            </div>
            <ProblemNote problem={problemFor('description')} />
            <CheckNotes at="description" />
          </BigSection>

          {/* Courses */}
          {menu.courses.map((course, i) => {
            const dishes = dishesOf(course);
            const full = total >= MAX_DISHES;
            const courseFull = dishes.length >= MAX_CHOICES;
            return (
              <BigSection
                key={i}
                title={`Course ${ROMAN[i]}`}
                problem={course.id}
                count={dishes.length > 1 ? `${dishes.length} choices` : '1 dish'}
                status={needsFix(course.id)}
              >
                <ProblemNote problem={problemFor(course.id)} />
                <div className="dish-list">
                  {dishes.map((d, k) => (
                    <DishCard
                      key={k}
                      dish={d}
                      at={dishAt(i, k)}
                      label={dishes.length > 1 ? `Choice ${k + 1}` : `Course ${ROMAN[i]} dish`}
                      index={k}
                      count={dishes.length}
                      onChange={next => setDishes(i, ds => ds.map((x, y) => y === k ? next : x))}
                      onMove={by => handleMoveDish(i, k, by)}
                      onTakeOff={() => handleTakeOff(i, k)}
                    />
                  ))}
                </div>
                <button type="button" className="add-choice" disabled={full || courseFull} onClick={() => handleAddChoice(i)}>
                  {courseFull ? `${MAX_CHOICES} choices is the most for one course` : full ? `The menu is full (${MAX_DISHES} dishes)` : '+ Add another choice'}
                </button>
                <p className="big-note">
                  &ldquo;Choose one&rdquo; prints by itself when a course has 2 or more dishes. {total} of {MAX_DISHES} dishes used on this menu.
                </p>
                <div className="course-move">
                  <span style={{ marginRight: 'auto' }}>Move this whole course</span>
                  <button type="button" className="dish-act" disabled={i === 0} onClick={() => handleMoveCourse(i, -1)}>Up</button>
                  <button type="button" className="dish-act" disabled={i === n - 1} onClick={() => handleMoveCourse(i, 1)}>Down</button>
                </div>
              </BigSection>
            );
          })}

          {/* Add-on */}
          <BigSection
            title="Add-On"
            problem="addon"
            status={needsFix('addon')}
            show={showAddon}
            onShow={on => {
              setAddonOpen(on);
              if (!on) setMenu(m => m && { ...m, addon: { title: '', price: '', desc: '' } });
            }}
            openOnShow
          >
            <div className="dish-field-row" style={{ alignItems: 'flex-end', marginBottom: '10px' }}>
              <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Title</label>
                  <CharCount value={menu.addon.title} max={L.addonTitle} />
                </div>
                <input
                  value={menu.addon.title}
                  maxLength={L.addonTitle}
                  onChange={e => setMenu(m => m && { ...m, addon: { ...m.addon, title: e.target.value } })}
                  placeholder="e.g. Wine Pairing"
                />
              </div>
              <div className="field-group" style={{ width: '100px', flexShrink: 0, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Add $</label>
                </div>
                <PriceInput
                  value={menu.addon.price}
                  onChange={v => setMenu(m => m && { ...m, addon: { ...m.addon, price: v } })}
                  placeholder="25"
                />
              </div>
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Note (optional)</label>
                <CharCount value={menu.addon.desc} max={L.addonDesc} />
              </div>
              <input
                value={menu.addon.desc}
                maxLength={L.addonDesc}
                onChange={e => setMenu(m => m && { ...m, addon: { ...m.addon, desc: e.target.value } })}
                placeholder="e.g. Three wines, one per course"
              />
            </div>
            <CheckNotes at="addon" />
          </BigSection>

          {/* Raw-food note — its own section: it still prints when Fine Print is off */}
          <BigSection title="Raw-Food Note" problem="raw-note">
            <RawNoteField value={menu.raw_warning} onChange={v => setMenu(m => m && { ...m, raw_warning: v })} />
          </BigSection>

          {/* Footer */}
          <BigSection
            title="Fine Print"
            problem="footer"
            status={needsFix('footer')}
            show={menu.footer.enabled}
            onShow={on => setMenu(m => m && { ...m, footer: { ...m.footer, enabled: on } })}
          >
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Policy line (HTML: &lt;strong&gt; allowed)</label>
                <CharCount value={menu.footer.policy_line} max={L.policyLine} />
              </div>
              <textarea
                rows={2}
                value={menu.footer.policy_line}
                maxLength={L.policyLine}
                onChange={e => setMenu(m => m && { ...m, footer: { ...m.footer, policy_line: e.target.value } })}
                placeholder="e.g. <strong>No split checks.</strong>"
              />
            </div>
          </BigSection>

        </div>{/* end editor-scroll */}

        {!isFix && (
          <div className="editor-footer editor-footer--publish">
            <span className="publish-hint">You&rsquo;re editing a draft — the active menu is unchanged until you publish.</span>
            <button className="btn-publish" onClick={() => check.askOrGo('publish')} disabled={publishing}>{publishing ? 'Publishing…' : check.busy ? 'Checking…' : 'Make This the Active Menu'}</button>
          </div>
        )}
        <CheckBar />
        <div className="editor-footer">
          {!isFix && <button className="btn-new-week" onClick={handleClearAll}>Clear All</button>}
          <span className={saveStatusClass} style={{ flex: 1, marginLeft: '8px' }}>
            {saveStatus === 'saved'  ? '✓ Saved' :
             saveStatus === 'saving' ? 'Saving…' :
             saveStatus === 'error'  ? `⚠ ${saveMsg}` :
             'Auto-saves as you type'}
          </span>
          <EarlierVersions
            apiPath={apiPath} previewBase="/coursemenu-preview" isFix={isFix}
            getEditorMenu={() => menuRef.current}
            beforeReload={() => confirmSaved(JSON.stringify(menuRef.current))}
          />
          <button
            className="btn-print"
            onClick={() => check.askOrGo('print')}
            disabled={check.busy}
          >
            {check.busy ? 'Checking…' : 'Print Menu'}
          </button>
        </div>
      </div>

      {/* ── Preview pane ─────────────────────────────────────────── */}
      <div className="preview-pane">
        <div className="preview-toolbar">
          <span>Live preview</span>
          <button
            className="btn-ghost"
            style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.3)', fontSize: '12px', padding: '4px 10px' }}
            onClick={() => setPreviewUrl(`/coursemenu-preview?src=${src}&` + Date.now())}
          >
            ↺ Reload from server
          </button>
        </div>
        <iframe
          ref={iframeRef}
          src={previewUrl}
          className="preview-iframe"
          title="Generic menu preview"
        />
      </div>

    </div>
    </MenuCheckProvider>
  );
}

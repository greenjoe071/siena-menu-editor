'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import { BigSection, DishActs, RawNoteField, RAW_WARNING_MAX, moveItem } from '@/components/BigSection';
import ProblemPopup, { type Problem } from '@/components/ProblemPopup';
import { listChecks, duplicateChecks, untitledCheck, tooLongCheck } from '@/lib/menu-checks';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { dish, field, type CheckField } from '@/lib/menu-fields';
import { publishErrorMessage } from '@/lib/publish-error';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from '@hello-pangea/dnd';

// ── Types ─────────────────────────────────────────────────────────────────

interface MondayDish {
  id: string;
  name: string;
  desc: string;
  price?: string;
  raw?: boolean;   // raw / undercooked: * after the name + the note at the bottom
}

interface MondaySection {
  title: string;
  subtitle: string;
  items: MondayDish[];
}

interface WeeklyRow {
  id: string;
  day_label: string;
  headline: string;
  detail: string;
}

interface PastaAddonItem {
  id: string;
  name: string;
  price: string;
  enabled: boolean;
}

interface PastaAddons {
  enabled: boolean;
  label: string;
  items: PastaAddonItem[];
  tail: string;
}

interface MondayMenuData {
  hero: {
    eyebrow_left: string;
    eyebrow_right: string;
    price: string;
    tagline: string;
  };
  sections: {
    'course-1': MondaySection;
    'course-2': MondaySection;
  };
  pasta_addons: PastaAddons;
  weekly: {
    enabled?: boolean;   // false = section off (missing = on)
    rows: WeeklyRow[];
  };
  policy_line: string;
  raw_warning?: string;   // blank/missing = the standard wording
}

type CourseId = 'course-1' | 'course-2';

// ── Character limits (must match BUILD-SPEC.md and monday-schema.ts) ──────

const L = {
  heroEyebrowLeft:  22,
  heroEyebrowRight: 22,
  heroPrice:         3,
  heroTagline:      38,
  sectionTitle:     24,
  sectionSubtitle:  16,
  dishName:         30,
  dishDesc:        140,
  dishPrice:         6,
  addonsLabel:      20,
  addonsItemName:   16,
  addonsItemPrice:   6,
  addonsTail:       48,
  weeklyDayLabel:   14,
  weeklyHeadline:   28,
  weeklyDetail:    130,
  policyLine:      120,
} as const;

// ── Helpers ───────────────────────────────────────────────────────────────

function useDebounce<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

// Page fit, measured by the preview (monday-preview/route.ts). Never blocks.
interface FitReport { fits: boolean; worst: string | null }
function mondayFitProblems(fit: FitReport | null, m: MondayMenuData | null): Problem[] {
  if (!m || !fit || fit.fits) return [];
  const course = fit.worst === 'course-1' || fit.worst === 'course-2' ? fit.worst : null;
  const name = course
    ? m.sections[course].title.trim() || (course === 'course-1' ? 'Course 1' : 'Course 2')
    : fit.worst === 'weekly' ? 'Throughout the Week' : '';
  return [{
    key: 'fit-page', serious: true, target: course ? `section-${course}` : fit.worst ?? undefined,
    title: 'The menu is too long for the page.',
    body: `The bottom will be cut off when it prints. Make something shorter${name ? ` \u2014 ${name} is the biggest part` : ''}.`,
  }];
}

// "Is this on purpose?" items (Oct 2026). A field past its letter limit is
// red too. Nothing blocks.
const has = (v: string | undefined) => !!v && v.trim() !== '';
function mondayChecks(m: MondayMenuData): Problem[] {
  const out: Problem[] = [];
  const h = m.hero;
  out.push(...tooLongCheck(h.eyebrow_left, L.heroEyebrowLeft, 'The left line at the top', 'hero-left', 'hero'));
  out.push(...tooLongCheck(h.eyebrow_right, L.heroEyebrowRight, 'The right line at the top', 'hero-right', 'hero'));
  out.push(...tooLongCheck(h.tagline, L.heroTagline, 'The tagline under the price', 'hero-tagline', 'hero'));
  if (!has(h.price)) out.push({ key: 'no-price', target: 'hero', title: 'There\u2019s no price at the top.', body: 'The big price will print blank.' });
  const names: { name: string; target?: string }[] = [];
  for (const sid of ['course-1', 'course-2'] as const) {
    const sec = m.sections[sid];
    const label = sid === 'course-1' ? 'Course 1' : 'Course 2';
    const tgt = `section-${sid}`;
    out.push(...untitledCheck(sec.title, sec.items.some((d) => has(d.name)), label, sid, tgt));
    out.push(...tooLongCheck(sec.title, L.sectionTitle, `The ${label} title`, `${sid}-title`, tgt));
    out.push(...tooLongCheck(sec.subtitle, L.sectionSubtitle, `The ${label} subtitle`, `${sid}-subtitle`, tgt));
    for (const d of sec.items) {
      const t = `dish-${d.id}`, nm = has(d.name) ? `\u201c${d.name.trim()}\u201d` : `A ${label} dish`;
      out.push(...tooLongCheck(d.name, L.dishName, `The dish name ${nm}`, `${d.id}-name`, t));
      out.push(...tooLongCheck(d.desc, L.dishDesc, `The description of ${nm}`, `${d.id}-desc`, t));
      out.push(...tooLongCheck(d.price, L.dishPrice, `The price of ${nm}`, `${d.id}-price`, t));
      names.push({ name: d.name, target: t });
    }
    // Course dish prices are optional on Monday (prix fixe) — only checked if typed.
    out.push(...listChecks(sec.items.map((d) => ({
      id: d.id, name: d.name, desc: d.desc, wantDesc: true, target: `dish-${d.id}`,
      prices: has(d.price) ? [d.price ?? ''] : [],
    })), sec.title || label, sid));
  }
  const a = m.pasta_addons;
  if (a.enabled) {
    out.push(...tooLongCheck(a.label, L.addonsLabel, 'The pasta add-ons label', 'addons-label', 'pasta-addons'));
    out.push(...tooLongCheck(a.tail, L.addonsTail, 'The pasta add-ons note', 'addons-tail', 'pasta-addons'));
    for (const it of a.items) {
      out.push(...tooLongCheck(it.name, L.addonsItemName, `The add-on \u201c${it.name.trim() || 'item'}\u201d`, `${it.id}-name`, 'pasta-addons'));
      out.push(...tooLongCheck(it.price, L.addonsItemPrice, `The price of add-on \u201c${it.name.trim() || 'item'}\u201d`, `${it.id}-price`, 'pasta-addons'));
    }
    out.push(...listChecks(a.items.filter((i) => i.enabled).map((i) => ({ id: i.id, name: i.name, prices: [i.price], target: 'pasta-addons' })), 'pasta add-ons', 'addons'));
  }
  if (m.weekly.enabled !== false) m.weekly.rows.forEach((r, i) => {
    const t = `weekly-${r.id}`, lab = `weekly special ${i + 1}`;
    out.push(...tooLongCheck(r.day_label, L.weeklyDayLabel, `The day on ${lab}`, `${r.id}-day`, t));
    out.push(...tooLongCheck(r.headline, L.weeklyHeadline, `The headline of ${lab}`, `${r.id}-head`, t));
    out.push(...tooLongCheck(r.detail, L.weeklyDetail, `The details of ${lab}`, `${r.id}-detail`, t));
  });
  out.push(...tooLongCheck(m.policy_line, L.policyLine, 'The footer line', 'policy', 'footer'));
  out.push(...tooLongCheck(m.raw_warning ?? '', RAW_WARNING_MAX, 'The raw-food note', 'raw-warning', 'footer'));
  out.push(...duplicateChecks(names));
  return out;
}

// Words the AI check reads.
function checkFields(m: MondayMenuData): CheckField[] {
  return [
    field(m, ['hero', 'eyebrow_left'], 'Small line at the top left', 'hero', 'the top of the menu'),
    field(m, ['hero', 'eyebrow_right'], 'Small line at the top right', 'hero', 'the top of the menu'),
    field(m, ['hero', 'tagline'], 'Tagline under the price', 'hero', 'the tagline'),
    ...(['course-1', 'course-2'] as const).flatMap((sid, n) => {
      const sec = m.sections[sid], label = sec.title.trim() || `Course ${n + 1}`, at = `section-${sid}`;
      return [
        field(m, ['sections', sid, 'title'], `Course ${n + 1} heading`, at, `the ${label} title`),
        field(m, ['sections', sid, 'subtitle'], `Course ${n + 1} line under the heading`, at, `the ${label} subtitle`),
        ...sec.items.flatMap((d, i) => dish(m, ['sections', sid, 'items', i], {
          id: `dish-${d.id}`, at: `dish-${d.id}`, label: `${label} dish`, max: L.dishDesc,
        })),
      ];
    }),
    ...(m.pasta_addons.enabled ? [
      field(m, ['pasta_addons', 'label'], 'Pasta add-ons heading', 'pasta-addons', 'the pasta add-ons'),
      ...m.pasta_addons.items.flatMap((it, i) => (it.enabled ? [field(m, ['pasta_addons', 'items', i, 'name'], 'Pasta add-on', 'pasta-addons', 'the pasta add-ons', `addon-${it.id}.name`)] : [])),
      field(m, ['pasta_addons', 'tail'], 'Pasta add-ons closing note', 'pasta-addons', 'the pasta add-ons'),
    ] : []),
    ...(m.weekly.enabled === false ? [] : m.weekly.rows.flatMap((r, i) => {
      const say = `the weekly special ${i + 1}`, at = `weekly-${r.id}`, path = ['weekly', 'rows', i];
      return [
        field(m, [...path, 'day_label'], 'Weekly special, day', at, say, `${at}.day`),
        field(m, [...path, 'headline'], 'Weekly special, headline', at, say, `${at}.headline`),
        field(m, [...path, 'detail'], 'Weekly special, details', at, say, `${at}.detail`),
      ];
    })),
  ];
}

function menuHasOverLimit(m: MondayMenuData): boolean {
  if (m.hero.eyebrow_left.length  > L.heroEyebrowLeft)  return true;
  if (m.hero.eyebrow_right.length > L.heroEyebrowRight) return true;
  if (m.hero.price.length         > L.heroPrice)        return true;
  if (m.hero.tagline.length       > L.heroTagline)      return true;
  if (m.policy_line.length        > L.policyLine)       return true;
  for (const sid of ['course-1', 'course-2'] as const) {
    const s = m.sections[sid];
    if (s.title.length    > L.sectionTitle)    return true;
    if (s.subtitle.length > L.sectionSubtitle) return true;
    for (const d of s.items) {
      if (d.name.length          > L.dishName)  return true;
      if (d.desc.length          > L.dishDesc)  return true;
      if ((d.price ?? '').length > L.dishPrice) return true;
    }
  }
  if (m.pasta_addons.label.length > L.addonsLabel) return true;
  if (m.pasta_addons.tail.length  > L.addonsTail)  return true;
  for (const item of m.pasta_addons.items) {
    if (item.name.length  > L.addonsItemName)  return true;
    if (item.price.length > L.addonsItemPrice) return true;
  }
  for (const r of m.weekly.rows) {
    if (r.day_label.length > L.weeklyDayLabel)  return true;
    if (r.headline.length  > L.weeklyHeadline)  return true;
    if (r.detail.length    > L.weeklyDetail)    return true;
  }
  return false;
}

// ── CharCount component ───────────────────────────────────────────────────

function CharCount({ value, max }: { value: string; max: number }) {
  const len = value.length;
  const cls = len > max
    ? 'char-count over'
    : len > max * 0.85
      ? 'char-count warn'
      : 'char-count';
  return <span className={cls}>{len}/{max}</span>;
}

// ── Dish row ──────────────────────────────────────────────────────────────

function MondayDishRow({
  dish, index, count, sectionId, onChange, onMove,
}: {
  dish: MondayDish;
  index: number;
  count: number;
  sectionId: CourseId;
  onChange: (sectionId: CourseId, index: number, updated: MondayDish) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  function set(field: keyof MondayDish, value: string) {
    onChange(sectionId, index, { ...dish, [field]: value });
  }

  return (
    <Draggable draggableId={dish.id} index={index}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          className="dish-row"
          data-problem={`dish-${dish.id}`}
          style={{
            ...provided.draggableProps.style,
            opacity: snapshot.isDragging ? 0.85 : 1,
            boxShadow: snapshot.isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
          }}
        >
          <div className="dish-row-header">
            <span className="drag-handle" {...provided.dragHandleProps} title="Drag to reorder">⠿</span>
            <span className="dish-name-preview">{dish.name || '(unnamed)'}{dish.raw ? ' *' : ''}</span>
          </div>

          <div className="dish-fields">
            <div className="field-group">
              <div className="field-label-row">
                <label>Name</label>
                <CharCount value={dish.name} max={L.dishName} />
              </div>
              <input value={dish.name} onChange={e => set('name', e.target.value)} placeholder="Dish name" />
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <label>Description</label>
                <CharCount value={dish.desc} max={L.dishDesc} />
              </div>
              <textarea rows={2} value={dish.desc} onChange={e => set('desc', e.target.value)} placeholder="Description" />
            </div>

            <div className="field-group price-field">
              <div className="field-label-row">
                <label>Price (optional — leave blank for prix-fixe)</label>
                <CharCount value={dish.price ?? ''} max={L.dishPrice} />
              </div>
              <input
                value={dish.price ?? ''}
                onChange={e => set('price', e.target.value)}
                placeholder="e.g. +8 (blank = no price shown)"
              />
            </div>
            <DishActs
              raw={dish.raw} onRaw={raw => onChange(sectionId, index, { ...dish, raw })}
              index={index} count={count} onMove={by => onMove(sectionId, index, by)}
            />
            <CheckNotes at={`dish-${dish.id}`} />
          </div>
        </div>
      )}
    </Draggable>
  );
}

// ── Course section block ──────────────────────────────────────────────────

function CourseSectionBlock({
  sectionId, section, onChange, onDishChange, onMove,
}: {
  sectionId: CourseId;
  section: MondaySection;
  onChange: (id: CourseId, updated: MondaySection) => void;
  onDishChange: (id: CourseId, index: number, updated: MondayDish) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  return (
    <BigSection
      title={section.title || (sectionId === 'course-1' ? 'Course 1' : 'Course 2')}
      count={`${section.items.length} dishes`} problem={`section-${sectionId}`}
    >
      <div className="field-group">
        <div className="field-label-row">
          <label>Section title</label>
          <CharCount value={section.title} max={L.sectionTitle} />
        </div>
        <input
          value={section.title}
          onChange={e => onChange(sectionId, { ...section, title: e.target.value })}
        />
      </div>

      <div className="field-group">
        <div className="field-label-row">
          <label>Subtitle (e.g. "Choose One")</label>
          <CharCount value={section.subtitle} max={L.sectionSubtitle} />
        </div>
        <input
          value={section.subtitle}
          onChange={e => onChange(sectionId, { ...section, subtitle: e.target.value })}
        />
      </div>
      <CheckNotes at={`section-${sectionId}`} />

      <Droppable droppableId={sectionId} type="dish">
        {(provided) => (
          <div ref={provided.innerRef} {...provided.droppableProps} className="dish-list">
            {section.items.map((dish, i) => (
              <MondayDishRow
                key={dish.id}
                dish={dish}
                index={i}
                count={section.items.length}
                sectionId={sectionId}
                onChange={onDishChange}
                onMove={onMove}
              />
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </BigSection>
  );
}

// ── Pasta add-on item row ────────────────────────────────────────────────

function PastaAddonItemRow({
  item, index, count, onChange, onMove,
}: {
  item: PastaAddonItem;
  index: number;
  count: number;
  onChange: (updated: PastaAddonItem) => void;
  onMove: (by: number) => void;
}) {
  function set(field: keyof PastaAddonItem, value: string | boolean) {
    onChange({ ...item, [field]: value });
  }

  return (
    <div className="dish-row">
      <div className="dish-fields">
        <div className="dish-field-row">
          <div className="field-group">
            <div className="field-label-row">
              <label>Name</label>
              <CharCount value={item.name} max={L.addonsItemName} />
            </div>
            <input value={item.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Chicken" />
          </div>
          <div className="field-group" style={{ flex: '0 0 90px' }}>
            <div className="field-label-row">
              <label>Price (no $)</label>
              <CharCount value={item.price} max={L.addonsItemPrice} />
            </div>
            <input value={item.price} onChange={e => set('price', e.target.value)} placeholder="6.25" />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={item.enabled} onChange={e => set('enabled', e.target.checked)} />
            On
          </label>
        </div>
        <DishActs index={index} count={count} onMove={onMove} />
      </div>
    </div>
  );
}

// ── Pasta add-ons block ──────────────────────────────────────────────────

function PastaAddonsBlock({
  addons, onChange,
}: {
  addons: PastaAddons;
  onChange: (updated: PastaAddons) => void;
}) {
  function setItem(index: number, updated: PastaAddonItem) {
    const items = [...addons.items];
    items[index] = updated;
    onChange({ ...addons, items });
  }

  return (
    <BigSection
      title="Pasta Add-Ons" problem="pasta-addons"
      show={addons.enabled} onShow={on => onChange({ ...addons, enabled: on })}
    >
      <div className="field-group">
        <div className="field-label-row">
          <label>Label</label>
          <CharCount value={addons.label} max={L.addonsLabel} />
        </div>
        <input value={addons.label} onChange={e => onChange({ ...addons, label: e.target.value })} placeholder="Add to any pasta" />
      </div>

      <div className="dish-list">
        {addons.items.map((item, i) => (
          <PastaAddonItemRow
            key={item.id} item={item} index={i} count={addons.items.length}
            onChange={updated => setItem(i, updated)}
            onMove={by => onChange({ ...addons, items: moveItem(addons.items, i, by) })}
          />
        ))}
      </div>

      <div className="field-group">
        <div className="field-label-row">
          <label>Tail (optional closing note)</label>
          <CharCount value={addons.tail} max={L.addonsTail} />
        </div>
        <input
          value={addons.tail}
          onChange={e => onChange({ ...addons, tail: e.target.value })}
          placeholder="— or ask your server for other options."
        />
      </div>
      <CheckNotes at="pasta-addons" />
    </BigSection>
  );
}

// ── Weekly row item ───────────────────────────────────────────────────────

function WeeklyRowItem({
  row, index, count, onChange, onMove,
}: {
  row: WeeklyRow;
  index: number;
  count: number;
  onChange: (index: number, updated: WeeklyRow) => void;
  onMove: (index: number, by: number) => void;
}) {
  function set(field: keyof WeeklyRow, value: string) {
    onChange(index, { ...row, [field]: value });
  }

  return (
    <Draggable draggableId={row.id} index={index}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          className="dish-row"
          data-problem={`weekly-${row.id}`}
          style={{
            ...provided.draggableProps.style,
            opacity: snapshot.isDragging ? 0.85 : 1,
            boxShadow: snapshot.isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
          }}
        >
          <div className="dish-row-header">
            <span className="drag-handle" {...provided.dragHandleProps} title="Drag to reorder">⠿</span>
            <span className="dish-name-preview">
              {row.day_label || '(no day)'} — {row.headline || '(no headline)'}
            </span>
          </div>

          <div className="dish-fields">
            <div className="dish-field-row">
              <div className="field-group" style={{ flex: '0 0 140px' }}>
                <div className="field-label-row">
                  <label>Day label</label>
                  <CharCount value={row.day_label} max={L.weeklyDayLabel} />
                </div>
                <input
                  value={row.day_label}
                  onChange={e => set('day_label', e.target.value)}
                  placeholder="e.g. Tuesdays"
                />
              </div>
              <div className="field-group">
                <div className="field-label-row">
                  <label>Headline</label>
                  <CharCount value={row.headline} max={L.weeklyHeadline} />
                </div>
                <input
                  value={row.headline}
                  onChange={e => set('headline', e.target.value)}
                  placeholder="e.g. Wine Lovers Wednesday"
                />
              </div>
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <label>Detail</label>
                <CharCount value={row.detail} max={L.weeklyDetail} />
              </div>
              <textarea
                rows={3}
                value={row.detail}
                onChange={e => set('detail', e.target.value)}
                placeholder="Description of the special"
              />
            </div>
            <DishActs index={index} count={count} onMove={by => onMove(index, by)} />
            <CheckNotes at={`weekly-${row.id}`} />
          </div>
        </div>
      )}
    </Draggable>
  );
}

// ── Weekly block ──────────────────────────────────────────────────────────

function WeeklyBlock({ weekly, onToggle, onRowChange, onMove }: {
  weekly: MondayMenuData['weekly'];
  onToggle: (on: boolean) => void;
  onRowChange: (index: number, updated: WeeklyRow) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  return (
    <BigSection title="Throughout the Week" problem="weekly" show={weekly.enabled !== false} onShow={onToggle}>
      <Droppable droppableId="weekly-rows" type="weekly-row">
        {(provided) => (
          <div ref={provided.innerRef} {...provided.droppableProps} className="dish-list">
            {weekly.rows.map((row, i) => (
              <WeeklyRowItem
                key={row.id} row={row} index={i} count={weekly.rows.length}
                onChange={onRowChange} onMove={(n, by) => onMove('weekly-rows', n, by)}
              />
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </BigSection>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function MondayEditorPage() {
  // "Fix a Mistake" (/monday/fix) reuses this exact editor — same fields,
  // same validation, same live preview — but reads/writes the LIVE menu
  // directly instead of a draft, and hides the publish/discard footer.
  const pathname = usePathname();
  const isFix = pathname?.endsWith('/fix') ?? false;
  const apiPath = isFix ? '/api/monday/fix' : '/api/monday/draft';

  const [menu, setMenu]           = useState<MondayMenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg]     = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: 'monday:' + (isFix ? 'fix' : 'draft'), url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [fit, setFit] = useState<FitReport | null>(null);
  const check = useMenuCheck({
    menuName: 'Monday specials', menu, setMenu, menuRef, fields: checkFields,
    problems: menu ? [...mondayFitProblems(fit, menu), ...mondayChecks(menu)] : [],
    go: kind => (kind === 'print' ? doPrint() : doPublish()),
  });
  const [previewUrl, setPreviewUrl] = useState(`/monday-preview?src=${isFix ? 'current' : 'draft'}`);
  const iframeRef   = useRef<HTMLIFrameElement>(null);
  const prevJsonRef = useRef<string>('');

  // Load initial data
  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then(data => {
        setMenu(data);
        prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current);
      })
      .catch(() => setSaveStatus('error'));
  }, [apiPath]);

  // Page-fit reports from the live preview
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== iframeRef.current?.contentWindow || e.data?.type !== 'SIENA_MONDAY_FIT') return;
      setFit(e.data.report as FitReport);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Debounced save + live preview update
  const debouncedMenu = useDebounce(menu, 800);

  const saveAndRefresh = useCallback(async (data: MondayMenuData) => {
    const json = JSON.stringify(data);
    if (json === prevJsonRef.current) return;
    prevJsonRef.current = json;

    // Oct 27 2026: a too-long field no longer stops the save (Weekend lost
    // Chef's fixes this way on Oct 22). The field stays red as the warning;
    // only "Make This the Active Menu" requires it to be shortened.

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
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'SIENA_MONDAY_UPDATE', payload: data }, '*'
      );
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch {
      setSaveStatus('error');
      setSaveMsg('Network error');
    }
  }, [apiPath]);

  useEffect(() => {
    if (debouncedMenu && prevJsonRef.current !== '') saveAndRefresh(debouncedMenu);
  }, [debouncedMenu, saveAndRefresh]);

  // ── Mutation helpers ────────────────────────────────────────────────────

  function setHero(field: keyof MondayMenuData['hero'], value: string) {
    setMenu(m => m && { ...m, hero: { ...m.hero, [field]: value } });
  }

  function handleSectionChange(id: CourseId, updated: MondaySection) {
    setMenu(m => m && { ...m, sections: { ...m.sections, [id]: updated } });
  }

  function handleDishChange(id: CourseId, index: number, updated: MondayDish) {
    setMenu(m => {
      if (!m) return m;
      const items = [...m.sections[id].items];
      items[index] = updated;
      return { ...m, sections: { ...m.sections, [id]: { ...m.sections[id], items } } };
    });
  }

  function handlePastaAddonsChange(updated: PastaAddons) {
    setMenu(m => m && { ...m, pasta_addons: updated });
  }

  function handleWeeklyRowChange(index: number, updated: WeeklyRow) {
    setMenu(m => {
      if (!m) return m;
      const rows = [...m.weekly.rows];
      rows[index] = updated;
      return { ...m, weekly: { ...m.weekly, rows } };
    });
  }

  // Up / Down buttons — same move as dragging.
  function handleMove(listId: string, index: number, by: number) {
    setMenu(m => {
      if (!m) return m;
      if (listId === 'weekly-rows') return { ...m, weekly: { ...m.weekly, rows: moveItem(m.weekly.rows, index, by) } };
      const sid = listId as CourseId;
      return { ...m, sections: { ...m.sections, [sid]: { ...m.sections[sid], items: moveItem(m.sections[sid].items, index, by) } } };
    });
  }

  function handleDragEnd(result: DropResult) {
    if (!result.destination) return;
    const { source, destination, type } = result;
    if (source.droppableId !== destination.droppableId) return; // no cross-section moves

    if (type === 'dish') {
      const sectionId = source.droppableId as CourseId;
      setMenu(m => {
        if (!m) return m;
        const items = Array.from(m.sections[sectionId].items);
        const [moved] = items.splice(source.index, 1);
        items.splice(destination.index, 0, moved);
        return { ...m, sections: { ...m.sections, [sectionId]: { ...m.sections[sectionId], items } } };
      });
    } else if (type === 'weekly-row') {
      setMenu(m => {
        if (!m) return m;
        const rows = Array.from(m.weekly.rows);
        const [moved] = rows.splice(source.index, 1);
        rows.splice(destination.index, 0, moved);
        return { ...m, weekly: { ...m.weekly, rows } };
      });
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────

  // ── Publish / discard ──────────────────────────────────────────────────
  const [publishing, setPublishing] = useState(false);

  async function doPublish() {
    if (!menu) return;
    setPublishing(true);
    setSaveMsg('Publishing…');
    try {
      await fetch('/api/monday/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
      const res = await fetch('/api/monday/publish', { method: 'POST' });
      if (!res.ok) { setPublishing(false); setSaveStatus('error'); setSaveMsg(await publishErrorMessage(res)); return; }
      window.location.href = '/monday';
    } catch { setPublishing(false); setSaveStatus('error'); setSaveMsg('Network error while publishing'); }
  }

  function doPrint() {
    if (menu) localStorage.setItem('siena-monday-print-data', JSON.stringify(menu));
    window.open(`/monday-print?src=${isFix ? 'current' : 'draft'}&warned=1&fitwarned=1`, '_blank');
  }

  if (!menu) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        Loading menu…
      </div>
    );
  }

  const saveStatusClass =
    saveStatus === 'saved'  ? 'save-status saved'  :
    saveStatus === 'saving' ? 'save-status saving' :
    saveStatus === 'error'  ? 'save-status error'  : 'save-status';

  return (
    <MenuCheckProvider check={check}>
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="app">
      {recoveryBanner}
      <ProblemPopup problems={mondayFitProblems(fit, menu)} request={check.popupReq} onConfirm={check.confirmed} />

        {/* ── Editor pane ──────────────────────────────────────────── */}
        <div className="editor-pane">
          <div className="editor-header">
            <Link href="/monday" className="btn-back">← Back</Link>
            <h1>Monday $26 Specials</h1>
            <Link href="/" className="btn-home">🏠 Home</Link>
          </div>

          {isFix && (
            <div className="draft-banner fix-banner">
              ✏️ You&rsquo;re editing the <strong>active menu</strong>. Every change saves right away — there&rsquo;s no draft and no publish step.
            </div>
          )}
          <div className="editor-scroll chef-mode big-sections">

            {/* Hero */}
            <BigSection title="Top of the Menu" problem="hero">

              <div className="dish-field-row">
                <div className="field-group">
                  <div className="field-label-row">
                    <label>Left eyebrow</label>
                    <CharCount value={menu.hero.eyebrow_left} max={L.heroEyebrowLeft} />
                  </div>
                  <input value={menu.hero.eyebrow_left} onChange={e => setHero('eyebrow_left', e.target.value)} placeholder="Two Courses" />
                </div>
                <div className="field-group">
                  <div className="field-label-row">
                    <label>Right eyebrow</label>
                    <CharCount value={menu.hero.eyebrow_right} max={L.heroEyebrowRight} />
                  </div>
                  <input value={menu.hero.eyebrow_right} onChange={e => setHero('eyebrow_right', e.target.value)} placeholder="Mondays Only" />
                </div>
              </div>

              <div className="field-group">
                <div className="field-label-row">
                  <label>Price (digits only — the $ is part of the design)</label>
                  <CharCount value={menu.hero.price} max={L.heroPrice} />
                </div>
                <input
                  value={menu.hero.price}
                  onChange={e => setHero('price', e.target.value.replace(/\D/g, ''))}
                  placeholder="26"
                  style={{ width: '80px' }}
                />
              </div>

              <div className="field-group">
                <div className="field-label-row">
                  <label>Tagline</label>
                  <CharCount value={menu.hero.tagline} max={L.heroTagline} />
                </div>
                <input value={menu.hero.tagline} onChange={e => setHero('tagline', e.target.value)} placeholder="e.g. for 26 Years in Austin" />
              </div>
              <CheckNotes at="hero" />
            </BigSection>

            {/* Courses */}
            {(['course-1', 'course-2'] as CourseId[]).map((sid) => (
              <CourseSectionBlock
                key={sid}
                sectionId={sid}
                section={menu.sections[sid]}
                onChange={handleSectionChange}
                onDishChange={handleDishChange}
                onMove={handleMove}
              />
            ))}

            <PastaAddonsBlock addons={menu.pasta_addons} onChange={handlePastaAddonsChange} />

            <WeeklyBlock
              weekly={menu.weekly}
              onToggle={on => setMenu(m => m && { ...m, weekly: { ...m.weekly, enabled: on } })}
              onRowChange={handleWeeklyRowChange}
              onMove={handleMove}
            />

            <BigSection title="Fine Print" problem="footer">
              <div className="field-group">
                <div className="field-label-row">
                  <label>Policy line (HTML: &lt;strong&gt; allowed)</label>
                  <CharCount value={menu.policy_line} max={L.policyLine} />
                </div>
                <textarea
                  rows={2}
                  value={menu.policy_line}
                  onChange={e => setMenu(m => m && { ...m, policy_line: e.target.value })}
                />
              </div>
              <RawNoteField value={menu.raw_warning} onChange={v => setMenu(m => m && { ...m, raw_warning: v })} />
            </BigSection>

          </div>{/* end editor-scroll */}


          {!isFix && (
            <div className="editor-footer editor-footer--publish">
              <span className="publish-hint">You&rsquo;re editing a draft — the active menu is unchanged until you publish.</span>
              <button className="btn-publish" onClick={() => check.askOrGo('publish')} disabled={publishing || check.busy}>{publishing ? 'Publishing…' : check.busy ? 'Checking…' : 'Make This the Active Menu'}</button>
            </div>
          )}
          <CheckBar />
          <div className="editor-footer">
            <span className={saveStatusClass}>{saveMsg || 'Auto-saves as you type'}</span>
            <EarlierVersions
              apiPath={apiPath} previewBase="/monday-preview" isFix={isFix}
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
              onClick={() => setPreviewUrl(`/monday-preview?src=${isFix ? 'current' : 'draft'}&` + Date.now())}
            >
              ↺ Reload from server
            </button>
          </div>
          <iframe
            ref={iframeRef}
            src={previewUrl}
            className="preview-iframe"
            title="Monday menu preview"
          />
        </div>

      </div>
    </DragDropContext>
    </MenuCheckProvider>
  );
}

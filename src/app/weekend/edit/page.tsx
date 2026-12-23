'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import { BigSection, DishActs, RawNoteField, RAW_WARNING_MAX, moveItem } from '@/components/BigSection';
import ProblemPopup, { FitBar, type Problem } from '@/components/ProblemPopup';
import { listChecks, duplicateChecks, untitledCheck, tooLongCheck } from '@/lib/menu-checks';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { fitProblems, listOf, useFitReport } from '@/lib/use-fit';
import { dish, field, type CheckField } from '@/lib/menu-fields';
import { publishErrorMessage } from '@/lib/publish-error';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from '@hello-pangea/dnd';

// ── Types ─────────────────────────────────────────────────────────────────

interface WeekendDish {
  id: string;
  name: string;
  desc: string;
  price: string;   // stored with $ glyph: "$17". Required, non-empty.
  raw?: boolean;   // raw / undercooked: * after the name + the note at the bottom
}

interface WeekendSection {
  title: string;
  items: WeekendDish[];
}

interface WeeklyRow {
  id: string;
  day_label: string;
  headline: string;
  detail: string;
}

interface WeekendDessert {
  title: string;
  name:  string;
  desc:  string;
  price: string;
}

interface WeekendMenuData {
  sections: {
    starters: WeekendSection;
    entrees:  WeekendSection;
  };
  dessert?: WeekendDessert | null;
  weekly: {
    enabled?: boolean;   // false = section off (missing = on)
    rows: WeeklyRow[];
  };
  make_room?: boolean;    // Chef chose to leave things off a full page
  policy_line: string;
  raw_warning?: string;   // blank/missing = the standard wording
}

type SectionId = 'starters' | 'entrees';

// This editor runs two menus with the same design and separate saved data:
// Weekend Specials (/weekend) and Generic Chef's Specials (/chefspecials).
const MENUS = {
  weekend:      { heading: 'Weekend Specials' },
  chefspecials: { heading: 'Generic Chef\u2019s Specials' },
} as const;

// ── Char limits (must match BUILD-SPEC.md and weekend-schema.ts) ──────────
// Horizontal one-line fields: hard caps (turn red + block save when exceeded).
// Descriptions: soft guard only — the auto-fit ladder (settle.js) absorbs
// vertical growth, so descriptions show a counter but are NOT save-blocked.

const L = {
  sectionTitle:    20,
  dishName:        26,   // hard — shares row with inline price
  dishDesc:       180,   // soft guard only
  dishPrice:        8,
  weeklyDayLabel:  14,
  weeklyHeadline:  26,
  weeklyDetail:   110,
  policyLine:     120,
  rawWarning:     RAW_WARNING_MAX,
} as const;

// ── Price helpers ─────────────────────────────────────────────────────────
// Prices are stored WITH the $ glyph ("$17"). PriceInput strips $ for
// display and re-adds it on change.

function filterPrice(v: string): string {
  const digits = v.replace(/[^0-9.]/g, '');
  const parts  = digits.split('.');
  return parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : digits;
}

function stripDollar(v: string): string {
  return v.startsWith('$') ? v.slice(1) : v;
}

// ── ID generation ─────────────────────────────────────────────────────────

function newDishId(): string {
  return 'd-' + Math.random().toString(36).slice(2, 8);
}

// ── Helpers ───────────────────────────────────────────────────────────────

function useDebounce<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

// Hard-capped fields only — descriptions are excluded because they are
// governed by the auto-fit ladder (settle.js), not a hard character cap.
// "Is this on purpose?" items (Oct 2026). A field past its letter limit is a
// red item, e.g. the 30-letter dish name of Oct 22. (A page that doesn't fit
// is separate: use-fit.ts.)
const priceOf = (p: string | undefined) => ((p ?? '').trim() === '$' ? '' : (p ?? ''));   // a new dish starts as "$"
function weekendChecks(m: WeekendMenuData): Problem[] {
  const out: Problem[] = [];
  const names: { name: string; target?: string }[] = [];
  for (const sid of ['starters', 'entrees'] as SectionId[]) {
    const sec = m.sections[sid];
    const label = sid === 'starters' ? 'Starters' : 'Entrees';
    const tgt = `section-${sid}`;
    out.push(...untitledCheck(sec.title, sec.items.some((d) => d.name.trim()), label, sid, tgt));
    out.push(...tooLongCheck(sec.title, L.sectionTitle, `The ${label} title`, `${sid}-title`, tgt));
    for (const d of sec.items) {
      const t = `dish-${d.id}`, nm = d.name.trim() ? `\u201c${d.name.trim()}\u201d` : `A ${label.toLowerCase()} dish`;
      out.push(...tooLongCheck(d.name, L.dishName, `The dish name ${nm}`, `${d.id}-name`, t));
      out.push(...tooLongCheck(d.price, L.dishPrice, `The price of ${nm}`, `${d.id}-price`, t));
      names.push({ name: d.name, target: t });
    }
    out.push(...listChecks(sec.items.map((d) => ({
      id: d.id, name: d.name, desc: d.desc, wantDesc: true, target: `dish-${d.id}`, prices: [priceOf(d.price)],
    })), sec.title || label, sid));
  }
  const ds = m.dessert;
  if (ds) {
    out.push(...untitledCheck(ds.title, !!ds.name.trim(), 'dessert', 'dessert', 'dessert'));
    out.push(...tooLongCheck(ds.title, L.sectionTitle, 'The dessert title', 'dessert-title', 'dessert'));
    out.push(...tooLongCheck(ds.name, L.dishName, 'The dessert name', 'dessert-name', 'dessert'));
    out.push(...tooLongCheck(ds.price, L.dishPrice, 'The dessert price', 'dessert-price', 'dessert'));
    out.push(...listChecks([{ id: 'dessert', name: ds.name, desc: ds.desc, wantDesc: true, target: 'dessert', prices: [priceOf(ds.price)] }], ds.title || 'dessert', 'dessert'));
    names.push({ name: ds.name, target: 'dessert' });
  }
  if (m.weekly.enabled !== false) m.weekly.rows.forEach((r, i) => {
    const t = `weekly-${r.id}`, lab = `weekly special ${i + 1}`;
    out.push(...tooLongCheck(r.day_label, L.weeklyDayLabel, `The day on ${lab}`, `${r.id}-day`, t));
    out.push(...tooLongCheck(r.headline, L.weeklyHeadline, `The headline of ${lab}`, `${r.id}-head`, t));
    out.push(...tooLongCheck(r.detail, L.weeklyDetail, `The details of ${lab}`, `${r.id}-detail`, t));
  });
  out.push(...tooLongCheck(m.policy_line, L.policyLine, 'The footer line', 'policy', 'footer'));
  out.push(...tooLongCheck(m.raw_warning ?? '', L.rawWarning, 'The raw-food note', 'raw-warning', 'footer'));
  out.push(...duplicateChecks(names));
  return out;
}

// Words the AI check reads.
function checkFields(m: WeekendMenuData): CheckField[] {
  return [
    ...(['starters', 'entrees'] as const).flatMap((sid) => {
      const sec = m.sections[sid], label = sid === 'starters' ? 'Starters' : 'Entrees', at = `section-${sid}`;
      return [
        field(m, ['sections', sid, 'title'], `${label} heading`, at, `the ${label} title`),
        ...sec.items.flatMap((d, i) => dish(m, ['sections', sid, 'items', i], {
          id: `dish-${d.id}`, at: `dish-${d.id}`, label: `${label} dish`, max: 400,   // same as weekend-schema.ts
        })),
      ];
    }),
    ...(m.dessert ? [
      field(m, ['dessert', 'title'], 'Dessert heading', 'dessert', 'the dessert title'),
      ...dish(m, ['dessert'], { id: 'dessert-dish', at: 'dessert', label: 'Dessert', max: 400 }),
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

function menuHasHardLimitViolation(m: WeekendMenuData): boolean {
  if (m.policy_line.length   > L.policyLine)   return true;
  if (m.dessert) {
    if (m.dessert.title.length > L.sectionTitle) return true;
    if (m.dessert.name.length  > L.dishName)     return true;
    if (m.dessert.price.length > L.dishPrice)    return true;
  }
  for (const sid of ['starters', 'entrees'] as SectionId[]) {
    const s = m.sections[sid];
    if (s.title.length    > L.sectionTitle)    return true;
    for (const d of s.items) {
      if (d.name.length  > L.dishName)  return true;
      if (d.price.length > L.dishPrice) return true;
    }
  }
  for (const r of m.weekly.rows) {
    if (r.day_label.length > L.weeklyDayLabel)  return true;
    if (r.headline.length  > L.weeklyHeadline)  return true;
    if (r.detail.length    > L.weeklyDetail)    return true;
  }
  return false;
}

function blankDish(): WeekendDish {
  return { id: newDishId(), name: '', desc: '', price: '' };
}

// ── CharCount ─────────────────────────────────────────────────────────────

function CharCount({ value, max }: { value: string; max: number }) {
  const len = value.length;
  const cls = len > max ? 'char-count over' : len > max * 0.85 ? 'char-count warn' : 'char-count';
  return <span className={cls}>{len}/{max}</span>;
}

// ── Price input (auto-$ prefix, numbers only) ─────────────────────────────

function PriceInput({ value, onChange, placeholder = '0.00' }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="price-input-wrap">
      <span className="price-dollar">$</span>
      <input
        type="text"
        inputMode="decimal"
        value={stripDollar(value)}
        onChange={e => { const p = filterPrice(e.target.value); onChange(p ? '$' + p : ''); }}
        placeholder={placeholder}
      />
    </div>
  );
}

// ── Dish card ─────────────────────────────────────────────────────────────

function DishCard({
  dish, index, count, sectionId, canRemove, onChange, onRemove, onMove,
}: {
  dish: WeekendDish;
  index: number;
  count: number;
  sectionId: SectionId;
  canRemove: boolean;
  onChange: (sectionId: SectionId, index: number, updated: WeekendDish) => void;
  onRemove: (sectionId: SectionId, index: number) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  function set(field: keyof WeekendDish, value: string) {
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
            <span className="dish-name-preview">{dish.name || '(new dish)'}{dish.raw ? ' *' : ''}</span>
            <button
              className="btn-remove-dish"
              disabled={!canRemove}
              title={canRemove ? 'Remove dish' : 'Need at least 1 dish'}
              onClick={() => onRemove(sectionId, index)}
            >×</button>
          </div>

          <div className="dish-fields">
            <div className="dish-field-row" style={{ alignItems: 'flex-end' }}>
              <div className="field-group" style={{ flex: 1 }}>
                <div className="field-label-row">
                  <label>Dish name</label>
                  <CharCount value={dish.name} max={L.dishName} />
                </div>
                <input
                  value={dish.name}
                  onChange={e => set('name', e.target.value)}
                  placeholder="e.g. Burrata e Pèsca"
                />
              </div>
              <div className="field-group" style={{ width: '120px', flexShrink: 0, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Price</label>
                  <CharCount value={stripDollar(dish.price)} max={L.dishPrice} />
                </div>
                <PriceInput value={dish.price} onChange={v => set('price', v)} />
              </div>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Description</label>
                <CharCount value={dish.desc} max={L.dishDesc} />
              </div>
              <textarea rows={2} value={dish.desc} onChange={e => set('desc', e.target.value)} placeholder="Ingredients and preparation" />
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

// ── Section block ─────────────────────────────────────────────────────────

function SectionBlock({
  sectionId, section, label, onChange, onDishChange, onAddDish, onRemoveDish, onMove,
}: {
  sectionId: SectionId;
  section: WeekendSection;
  label: string;
  onChange: (id: SectionId, updated: WeekendSection) => void;
  onDishChange: (id: SectionId, index: number, updated: WeekendDish) => void;
  onAddDish: (id: SectionId) => void;
  onRemoveDish: (id: SectionId, index: number) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  const canAdd    = section.items.length < 4;
  const canRemove = section.items.length > 1;

  return (
    <BigSection
      title={section.title || label} problem={`section-${sectionId}`}
      count={`${section.items.length} dish${section.items.length !== 1 ? 'es' : ''}`}
    >
      <div className="field-group" style={{ marginBottom: '12px' }}>
        <div className="field-label-row">
          <label>Section title</label>
          <CharCount value={section.title} max={L.sectionTitle} />
        </div>
        <input value={section.title} onChange={e => onChange(sectionId, { ...section, title: e.target.value })} />
      </div>
      <CheckNotes at={`section-${sectionId}`} />

      <Droppable droppableId={sectionId} type="dish">
        {(provided) => (
          <div ref={provided.innerRef} {...provided.droppableProps} className="dish-list">
            {section.items.map((dish, i) => (
              <DishCard
                key={dish.id}
                dish={dish}
                index={i}
                count={section.items.length}
                sectionId={sectionId}
                canRemove={canRemove}
                onChange={onDishChange}
                onRemove={onRemoveDish}
                onMove={onMove}
              />
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>

      <button className="btn-add-dish" disabled={!canAdd} onClick={() => onAddDish(sectionId)}>
        {canAdd ? '+ Add a dish' : 'Max 4 dishes reached'}
      </button>
    </BigSection>
  );
}

// ── Weekly row item ───────────────────────────────────────────────────────

function WeeklyRowItem({ row, index, count, onChange, onMove }: {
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
            <span className="dish-name-preview">{row.day_label || '(no day)'} — {row.headline || '(no headline)'}</span>
          </div>

          <div className="dish-fields">
            <div className="dish-field-row">
              <div className="field-group" style={{ width: '130px', flexShrink: 0 }}>
                <div className="field-label-row">
                  <label>Day</label>
                  <CharCount value={row.day_label} max={L.weeklyDayLabel} />
                </div>
                <input value={row.day_label} onChange={e => set('day_label', e.target.value)} placeholder="e.g. Mondays" />
              </div>
              <div className="field-group" style={{ flex: 1 }}>
                <div className="field-label-row">
                  <label>Headline</label>
                  <CharCount value={row.headline} max={L.weeklyHeadline} />
                </div>
                <input value={row.headline} onChange={e => set('headline', e.target.value)} placeholder="e.g. $26 for 26 Years" />
              </div>
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label-row">
                <label>Detail</label>
                <CharCount value={row.detail} max={L.weeklyDetail} />
              </div>
              <textarea rows={2} value={row.detail} onChange={e => set('detail', e.target.value)} placeholder="Description of the special" />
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
  weekly: WeekendMenuData['weekly'];
  onToggle: (on: boolean) => void;
  onRowChange: (index: number, updated: WeeklyRow) => void;
  onMove: (listId: string, index: number, by: number) => void;
}) {
  return (
    <BigSection title="Throughout the Week" show={weekly.enabled !== false} onShow={onToggle}>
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

// ── Dessert block ─────────────────────────────────────────────────────────

const DEFAULT_DESSERT: WeekendDessert = { title: 'Dolci', name: '', desc: '', price: '' };

function DessertBlock({ dessert, onChange }: {
  dessert: WeekendDessert | null | undefined;
  onChange: (d: WeekendDessert | null) => void;
}) {
  // Hiding the dessert keeps its wording while the editor is open.
  const kept = useRef(dessert);
  if (dessert) kept.current = dessert;

  function set(field: keyof WeekendDessert, value: string) {
    if (!dessert) return;
    onChange({ ...dessert, [field]: value });
  }

  return (
    <BigSection
      title={(dessert ?? kept.current)?.title || 'Dolci'} problem="dessert" openOnShow
      show={!!dessert} onShow={on => onChange(on ? { ...(kept.current ?? DEFAULT_DESSERT) } : null)}
    >
      {dessert && (
        <div className="dish-row">
          <div className="dish-fields">
            <div className="dish-field-row" style={{ marginBottom: '10px' }}>
              <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Section title</label>
                  <CharCount value={dessert.title} max={L.sectionTitle} />
                </div>
                <input value={dessert.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Dolci" />
              </div>
            </div>
            <div className="field-group">
              <div className="field-label-row">
                <label>Dish name</label>
                <CharCount value={dessert.name} max={L.dishName} />
              </div>
              <input value={dessert.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Torta della Nonna" />
            </div>
            <div className="dish-field-row" style={{ alignItems: 'flex-end' }}>
              <div className="field-group" style={{ width: '120px', flexShrink: 0, marginBottom: 0 }}>
                <div className="field-label-row">
                  <label>Price</label>
                  <CharCount value={stripDollar(dessert.price)} max={L.dishPrice} />
                </div>
                <PriceInput value={dessert.price} onChange={v => set('price', v)} />
              </div>
            </div>
            <div className="field-group" style={{ marginBottom: 0, marginTop: '10px' }}>
              <div className="field-label-row">
                <label>Description</label>
                <CharCount value={dessert.desc} max={L.dishDesc} />
              </div>
              <textarea rows={2} value={dessert.desc} onChange={e => set('desc', e.target.value)} placeholder="e.g. Custard cream and pine nut tart, lemon zest, powdered sugar." />
            </div>
            <CheckNotes at="dessert" />
          </div>
        </div>
      )}
    </BigSection>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function WeekendEditorPage() {
  // "Fix a Mistake" (/weekend/fix) reuses this exact editor — same fields,
  // same validation, same live preview — but reads/writes the LIVE menu
  // directly instead of a draft, and hides the publish/discard/New-Week footer.
  const pathname = usePathname();
  const isFix = pathname?.endsWith('/fix') ?? false;
  const id: keyof typeof MENUS = pathname?.startsWith('/chefspecials') ? 'chefspecials' : 'weekend';
  const M = MENUS[id];
  const apiPath = `/api/${id}/${isFix ? 'fix' : 'draft'}`;

  const [menu, setMenu]             = useState<WeekendMenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg]       = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: id + ':' + (isFix ? 'fix' : 'draft'), url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fit = useFitReport(iframeRef);
  const fitProbs = menu ? fitProblems(fit, {
    fields: checkFields(menu),
    onLeaveOff: () => setMenu(m => m && { ...m, make_room: true }),
  }) : [];
  const check = useMenuCheck({
    menuName: M.heading, menu, setMenu, menuRef, fields: checkFields,
    problems: menu ? [...fitProbs, ...weekendChecks(menu)] : [], fitPending: fit === null,
    go: kind => (kind === 'print' ? doPrint() : doPublish()),
  });
  const [previewUrl, setPreviewUrl] = useState(`/${id}-preview?src=${isFix ? 'current' : 'draft'}`);
  const prevJsonRef  = useRef<string>('');

  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then(data => { setMenu(data); prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current); })
      .catch(() => setSaveStatus('error'));
  }, [apiPath]);

  const debouncedMenu    = useDebounce(menu, 800);
  const previewDebounced = useDebounce(menu, 300);

  useEffect(() => {
    if (previewDebounced && prevJsonRef.current !== '') {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'SIENA_WEEKEND_UPDATE', payload: (previewDebounced) }, '*'
      );
    }
  }, [previewDebounced]);

  const saveAndRefresh = useCallback(async (data: WeekendMenuData) => {
    const json = JSON.stringify(data);
    if (json === prevJsonRef.current) return;
    prevJsonRef.current = json;

    // Oct 27 2026: a too-long field no longer stops the save (that's how
    // Chef's fixes were lost on Oct 22). The field stays red as the warning;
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
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch {
      setSaveStatus('error');
      setSaveMsg('Network error');
    }
  }, [apiPath]);

  useEffect(() => {
    if (debouncedMenu && prevJsonRef.current !== '') saveAndRefresh(debouncedMenu);
  }, [debouncedMenu, saveAndRefresh]);

  // ── Mutations ───────────────────────────────────────────────────────────

  function handleSectionChange(id: SectionId, updated: WeekendSection) {
    setMenu(m => m && { ...m, sections: { ...m.sections, [id]: updated } });
  }

  function handleDishChange(id: SectionId, index: number, updated: WeekendDish) {
    setMenu(m => {
      if (!m) return m;
      const items = [...m.sections[id].items];
      items[index] = updated;
      return { ...m, sections: { ...m.sections, [id]: { ...m.sections[id], items } } };
    });
  }

  function handleAddDish(id: SectionId) {
    setMenu(m => {
      if (!m) return m;
      const s = m.sections[id];
      if (s.items.length >= 4) return m;
      return { ...m, sections: { ...m.sections, [id]: { ...s, items: [...s.items, blankDish()] } } };
    });
  }

  function handleRemoveDish(id: SectionId, index: number) {
    setMenu(m => {
      if (!m) return m;
      const s = m.sections[id];
      if (s.items.length <= 1) return m;
      return { ...m, sections: { ...m.sections, [id]: { ...s, items: s.items.filter((_, i) => i !== index) } } };
    });
  }

  function handleDessertChange(d: WeekendDessert | null) {
    setMenu(m => m && { ...m, dessert: d ?? undefined });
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
      const sid = listId as SectionId;
      return { ...m, sections: { ...m.sections, [sid]: { ...m.sections[sid], items: moveItem(m.sections[sid].items, index, by) } } };
    });
  }

  function handleDragEnd(result: DropResult) {
    if (!result.destination) return;
    const { source, destination, type } = result;
    if (source.droppableId !== destination.droppableId) return;

    if (type === 'dish') {
      const sectionId = source.droppableId as SectionId;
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
      await fetch(`/api/${id}/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
      const res = await fetch(`/api/${id}/publish`, { method: 'POST' });
      if (!res.ok) { setPublishing(false); setSaveStatus('error'); setSaveMsg(await publishErrorMessage(res)); return; }
      window.location.href = `/${id}`;
    } catch { setPublishing(false); setSaveStatus('error'); setSaveMsg('Network error while publishing'); }
  }

  function doPrint() {
    if (menu) localStorage.setItem(`siena-${id}-print-data`, JSON.stringify(menu));
    window.open(`/${id}-print?src=${isFix ? 'current' : 'draft'}&warned=1&fitwarned=1`, '_blank');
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
      <ProblemPopup problems={fitProbs} request={check.popupReq} onConfirm={check.confirmed} />

        {/* ── Editor pane ──────────────────────────────────────────── */}
        <div className="editor-pane">
          <div className="editor-header">
            <Link href={`/${id}`} className="btn-back">← Back</Link>
            <h1>{M.heading}</h1>
            <Link href="/" className="btn-home">🏠 Home</Link>
          </div>

          {saveStatus === 'error' && (
          <div className="overflow-banner">⚠ {saveMsg.startsWith('Before making') ? saveMsg : `Your latest changes are NOT saved — ${saveMsg}`}</div>
        )}
        {isFix && (
            <div className="draft-banner fix-banner">
              ✏️ You&rsquo;re editing the <strong>active menu</strong>. Every change saves right away — there&rsquo;s no draft and no publish step.
            </div>
          )}
          <FitBar problems={fitProbs} />
          {menu.make_room && !!fit?.off?.length && (
            <div className="room-bar">
              ✓ Every dish fits. To make room, this menu leaves off {listOf(fit.off)}.
              <button onClick={() => setMenu(m => m && { ...m, make_room: undefined })}>Put {fit.off.length > 1 ? 'them' : 'it'} back</button>
            </div>
          )}
          <div className="editor-scroll chef-mode big-sections">

            <div className="weekend-instructions" style={{ margin: '12px 0 8px' }}>
              <p>Up to <strong>4 starters</strong> and <strong>4 entrees</strong>. If you need more than that, <strong>call Joe right away.</strong></p>
            </div>

            <SectionBlock
              sectionId="starters" section={menu.sections.starters} label="Starters"
              onChange={handleSectionChange} onDishChange={handleDishChange}
              onAddDish={handleAddDish} onRemoveDish={handleRemoveDish} onMove={handleMove}
            />
            <SectionBlock
              sectionId="entrees" section={menu.sections.entrees} label="Entrees"
              onChange={handleSectionChange} onDishChange={handleDishChange}
              onAddDish={handleAddDish} onRemoveDish={handleRemoveDish} onMove={handleMove}
            />
            <DessertBlock dessert={menu.dessert} onChange={handleDessertChange} />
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


          <CheckBar>
            {!isFix && (
              <button title="Your draft becomes the active menu. Until then, the active menu stays as it is." className="btn-publish" onClick={() => check.askOrGo('publish')} disabled={publishing || check.busy}>{publishing ? 'Publishing…' : check.busy ? 'Checking…' : 'Make This the Active Menu'}</button>
            )}
          </CheckBar>
          <div className="editor-footer">
            <span className={saveStatusClass} style={{ flex: 1, marginLeft: '8px' }}>
              {saveStatus === 'saved'  ? '✓ Saved' :
               saveStatus === 'saving' ? 'Saving…' :
               saveStatus === 'error'  ? `⚠ ${saveMsg}` :
               'Auto-saves'}
            </span>
            <EarlierVersions
              apiPath={apiPath} previewBase={`/${id}-preview`} isFix={isFix}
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
              onClick={() => setPreviewUrl(`/${id}-preview?src=${isFix ? 'current' : 'draft'}&` + Date.now())}
            >
              ↺ Reload from server
            </button>
          </div>
          <iframe
            ref={iframeRef}
            src={previewUrl}
            className="preview-iframe"
            title={`${M.heading} preview`}
          />
        </div>

      </div>
    </DragDropContext>
    </MenuCheckProvider>
  );
}

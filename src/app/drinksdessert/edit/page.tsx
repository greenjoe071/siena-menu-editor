'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import ProblemPopup, { useReveal } from '@/components/ProblemPopup';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { dish, field, type CheckField } from '@/lib/menu-fields';
import { printProblems } from '@/lib/print-warnings';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from '@hello-pangea/dnd';

// ── Types ─────────────────────────────────────────────────────────────────

interface Item {
  id: string;
  name: string;
  price: string;   // stored WITHOUT the $ glyph, e.g. "13.00"
  desc?: string;
  note?: string;
}

type SpritzCategory = 'bright' | 'herbal' | 'earthy';

interface SpritzItem {
  id: string;
  name: string;
  desc: string;
  category: SpritzCategory;
}

interface Spritz {
  price: string;       // single price for the whole page — DOES print with $
  design: 'a' | 'b';
  showNew: boolean;
  tagline: string;      // must stay on one line — see validate.js isTaglineWrapped()
  items: SpritzItem[];
}

interface DrinksDessertMenuData {
  cocktails: Item[];
  spirits: { bourbon: Item[]; scotch: Item[]; beer: Item[] };
  liquori: { tequila: Item[]; gin: Item[]; vodka: Item[]; rum: Item[] };
  spritz: Spritz;
}

// validate.js report shape
interface PageReport {
  id: string; fits: boolean; shrunk: boolean; overflowPx: number; worstList: string | null;
  // Signature Cocktails only — hard caps (max 7 drinks, seed lines + 1)
  itemCount?: number; maxItems?: number; itemCountOk?: boolean;
  lines?: number; lineBudget?: number; lineBudgetOk?: boolean;
}
interface ValidateReport { fits: boolean; pages: PageReport[]; error?: string; }

// ── Static config ─────────────────────────────────────────────────────────

type SpiritKey = 'bourbon' | 'scotch' | 'beer';
type LiquoriKey = 'tequila' | 'gin' | 'vodka' | 'rum';

const SPIRIT_SUBS: { key: SpiritKey; listId: string; title: string }[] = [
  { key: 'bourbon', listId: 'spirits-bourbon', title: 'Rye / Whiskey / Bourbon' },
  { key: 'scotch',  listId: 'spirits-scotch',  title: 'Single Malt Scotch Whisky' },
  { key: 'beer',    listId: 'spirits-beer',    title: 'Bottled Beer' },
];

const LIQUORI_SUBS: { key: LiquoriKey; listId: string; title: string }[] = [
  { key: 'tequila', listId: 'liquori-tequila', title: 'Tequila' },
  { key: 'gin',     listId: 'liquori-gin',     title: 'Gin' },
  { key: 'vodka',   listId: 'liquori-vodka',   title: 'Vodka' },
  { key: 'rum',     listId: 'liquori-rum',     title: 'Rum' },
];

const SPRITZ_CATEGORIES: { key: SpritzCategory; label: string }[] = [
  { key: 'bright', label: 'Bitter & Bright' },
  { key: 'herbal', label: 'Herbal & Aromatic' },
  { key: 'earthy', label: 'Rich & Earthy' },
];

// data-list-id → human label (for the overflow message)
const LIST_LABELS: Record<string, string> = {
  'cocktails': 'Signature Cocktails',
  'spirits-bourbon': 'Rye / Whiskey / Bourbon',
  'spirits-scotch': 'Single Malt Scotch',
  'spirits-beer': 'Bottled Beer',
  'liquori-tequila': 'Tequila',
  'liquori-gin': 'Gin',
  'liquori-vodka': 'Vodka',
  'liquori-rum': 'Rum',
  'spritz-a': 'the spritz list',
  'spritz-b-bright': 'Bitter & Bright',
  'spritz-b-herbal': 'Herbal & Aromatic',
  'spritz-b-earthy': 'Rich & Earthy',
};

const CARD_LABELS: Record<string, string> = {
  cocktails: 'Signature Cocktails', spritz: 'Spritz Menu', spirits: 'Spirits & Beer', liquori: 'Liquori',
};

// Words the AI check reads. Bottles are names only, so just their spelling.
function checkFields(m: DrinksDessertMenuData): CheckField[] {
  const bottles = (group: 'spirits' | 'liquori', key: string, label: string, items: Item[]) => items.map((it, i) =>
    field(m, [group, key, i, 'name'], `${label}, bottle name`, `item-${it.id}`, `“${it.name.trim()}”`, `item-${it.id}.name`));
  return [
    ...m.cocktails.flatMap((it, i) => [
      ...dish(m, ['cocktails', i], { id: `item-${it.id}`, at: `item-${it.id}`, label: 'Drink', max: 200, asks: 'nuts' }),
      field(m, ['cocktails', i, 'note'], 'Drink note', `item-${it.id}`, `the “${it.name.trim()}” note`, `item-${it.id}.note`),
    ]),
    field(m, ['spritz', 'tagline'], 'Spritz tagline', 'spritz-top', 'the spritz tagline'),
    ...m.spritz.items.flatMap((it, i) => dish(m, ['spritz', 'items', i], { id: `item-${it.id}`, at: `item-${it.id}`, label: 'Drink', max: 200, asks: 'nuts' })),
    ...SPIRIT_SUBS.flatMap((s) => bottles('spirits', s.key, s.title, m.spirits[s.key])),
    ...LIQUORI_SUBS.flatMap((s) => bottles('liquori', s.key, s.title, m.liquori[s.key])),
  ];
}

// ── Helpers ───────────────────────────────────────────────────────────────

function useDebounce<T>(value: T, ms: number): T {
  const [d, setD] = useState(value);
  useEffect(() => { const t = setTimeout(() => setD(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return d;
}

function newId(prefix: string): string {
  return prefix + '-' + Math.random().toString(36).slice(2, 7);
}

function filterPrice(v: string): string {
  const cleaned = v.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  return parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : cleaned;
}

// ── Price input ($ shown, not stored) ─────────────────────────────────────

function PriceInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="price-input-wrap" style={{ width: '96px' }}>
      <span className="price-dollar">$</span>
      <input
        type="text"
        inputMode="decimal"
        value={value}
        onChange={e => onChange(filterPrice(e.target.value))}
        placeholder="0.00"
      />
    </div>
  );
}

function CharCount({ value, max }: { value: string; max: number }) {
  const len = value.length;
  const cls = len > max ? 'char-count over' : len > max * 0.85 ? 'char-count warn' : 'char-count';
  return <span className={cls}>{len}/{max}</span>;
}

// ── Editable list (reused by cocktails / spirits / dopa cena) ─────────────

type DescMode = 'none' | 'optional' | 'required';

function ItemRow({
  item, index, descMode, note, onChange, onRemove, namePlaceholder,
}: {
  item: Item;
  index: number;
  descMode: DescMode;
  note: boolean;
  onChange: (updated: Item) => void;
  onRemove: () => void;
  namePlaceholder: string;
}) {
  const [showDesc, setShowDesc] = useState(descMode === 'required' || !!(item.desc && item.desc.length));
  const [showNote, setShowNote] = useState(!!(item.note && item.note.length));

  function set<K extends keyof Item>(k: K, v: Item[K]) { onChange({ ...item, [k]: v }); }

  return (
    <Draggable draggableId={item.id} index={index}>
      {(prov, snap) => (
        <div
          ref={prov.innerRef}
          {...prov.draggableProps}
          className="dish-row"
          data-problem={`item-${item.id}`}
          style={{
            ...prov.draggableProps.style,
            opacity: snap.isDragging ? 0.85 : 1,
            boxShadow: snap.isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
          }}
        >
          <div className="dish-row-header">
            <span className="drag-handle" {...prov.dragHandleProps} title="Drag to reorder">⠿</span>
            <span className="dish-name-preview">{item.name || '(new item)'}</span>
            <button className="btn-remove-dish" title="Remove item" onClick={onRemove}>×</button>
          </div>

          <div className="dish-fields">
            <div className="dish-field-row" style={{ alignItems: 'flex-end', gap: '10px' }}>
              <div className="field-group" style={{ flex: 1, marginBottom: 0 }}>
                <label>Name</label>
                <input value={item.name} onChange={e => set('name', e.target.value)} placeholder={namePlaceholder} />
              </div>
              <div className="field-group" style={{ flexShrink: 0, marginBottom: 0 }}>
                <label>Price</label>
                <PriceInput value={item.price} onChange={v => set('price', v)} />
              </div>
            </div>

            {descMode === 'required' && (
              <div className="field-group" style={{ marginBottom: 0, marginTop: '8px' }}>
                <label>Description</label>
                <textarea rows={2} value={item.desc ?? ''} onChange={e => set('desc', e.target.value)} placeholder="Description" />
              </div>
            )}

            {descMode === 'optional' && (
              <div style={{ marginTop: '8px' }}>
                {showDesc ? (
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <div className="field-label-row">
                      <label>Description (optional)</label>
                      <button className="btn-link-remove" onClick={() => { setShowDesc(false); set('desc', ''); }}>remove</button>
                    </div>
                    <textarea rows={2} value={item.desc ?? ''} onChange={e => set('desc', e.target.value)} placeholder="e.g. Brunello Riserva di Montalcino" />
                  </div>
                ) : (
                  <button className="btn-add-inline" onClick={() => setShowDesc(true)}>+ description</button>
                )}
              </div>
            )}

            {note && (
              <div style={{ marginTop: '8px' }}>
                {showNote ? (
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <div className="field-label-row">
                      <label>Note (optional — small italic line)</label>
                      <button className="btn-link-remove" onClick={() => { setShowNote(false); set('note', ''); }}>remove</button>
                    </div>
                    <input value={item.note ?? ''} onChange={e => set('note', e.target.value)} placeholder="e.g. Add a floater of Grand Marnier — $3.00" />
                  </div>
                ) : (
                  <button className="btn-add-inline" onClick={() => setShowNote(true)}>+ note</button>
                )}
              </div>
            )}
            <CheckNotes at={`item-${item.id}`} />
          </div>
        </div>
      )}
    </Draggable>
  );
}

function EditableList({
  listId, items, descMode, note, addLabel, namePlaceholder, onItemsChange, maxItems, maxLabel,
}: {
  listId: string;
  items: Item[];
  descMode: DescMode;
  note: boolean;
  addLabel: string;
  namePlaceholder: string;
  onItemsChange: (items: Item[]) => void;
  maxItems?: number;      // hide "add" at this count (Cocktails: 7)
  maxLabel?: string;
}) {
  const atMax = maxItems !== undefined && items.length >= maxItems;
  function updateAt(i: number, updated: Item) {
    const next = [...items]; next[i] = updated; onItemsChange(next);
  }
  function removeAt(i: number) { onItemsChange(items.filter((_, idx) => idx !== i)); }
  function add() { if (atMax) return; onItemsChange([...items, { id: newId(listId), name: '', price: '', ...(descMode === 'required' ? { desc: '' } : {}) }]); }

  return (
    <div>
      <Droppable droppableId={listId} type="dd-item">
        {(prov) => (
          <div ref={prov.innerRef} {...prov.droppableProps} className="dish-list">
            {items.map((it, i) => (
              <ItemRow
                key={it.id}
                item={it}
                index={i}
                descMode={descMode}
                note={note}
                namePlaceholder={namePlaceholder}
                onChange={u => updateAt(i, u)}
                onRemove={() => removeAt(i)}
              />
            ))}
            {prov.placeholder}
          </div>
        )}
      </Droppable>
      <button className="btn-add-dish" onClick={add} disabled={atMax}>{atMax ? maxLabel ?? 'List is full' : addLabel}</button>
    </div>
  );
}

// ── Spritz item row/list (name + desc + required category) ────────────────

function SpritzItemRow({
  item, index, onChange, onRemove,
}: {
  item: SpritzItem;
  index: number;
  onChange: (updated: SpritzItem) => void;
  onRemove: () => void;
}) {
  function set<K extends keyof SpritzItem>(k: K, v: SpritzItem[K]) { onChange({ ...item, [k]: v }); }

  return (
    <Draggable draggableId={item.id} index={index}>
      {(prov, snap) => (
        <div
          ref={prov.innerRef}
          {...prov.draggableProps}
          className="dish-row"
          data-problem={`item-${item.id}`}
          style={{
            ...prov.draggableProps.style,
            opacity: snap.isDragging ? 0.85 : 1,
            boxShadow: snap.isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
          }}
        >
          <div className="dish-row-header">
            <span className="drag-handle" {...prov.dragHandleProps} title="Drag to reorder">⠿</span>
            <span className="dish-name-preview">{item.name || '(new spritz)'}</span>
            <button className="btn-remove-dish" title="Remove item" onClick={onRemove}>×</button>
          </div>

          <div className="dish-fields">
            <div className="field-group" style={{ marginBottom: '8px' }}>
              <label>Name</label>
              <input value={item.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Aperol" />
            </div>
            <div className="field-group" style={{ marginBottom: '8px' }}>
              <label>Tasting note</label>
              <textarea rows={2} value={item.desc} onChange={e => set('desc', e.target.value)} placeholder="Short tasting description" />
            </div>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label>Category (used by the grouped design)</label>
              <select className="dd-category-select" value={item.category} onChange={e => set('category', e.target.value as SpritzCategory)}>
                {SPRITZ_CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </div>
            <CheckNotes at={`item-${item.id}`} />
          </div>
        </div>
      )}
    </Draggable>
  );
}

function SpritzEditableList({
  items, onItemsChange,
}: {
  items: SpritzItem[];
  onItemsChange: (items: SpritzItem[]) => void;
}) {
  function updateAt(i: number, updated: SpritzItem) {
    const next = [...items]; next[i] = updated; onItemsChange(next);
  }
  function removeAt(i: number) { onItemsChange(items.filter((_, idx) => idx !== i)); }
  function add() { onItemsChange([...items, { id: newId('spritz'), name: '', desc: '', category: 'bright' }]); }

  return (
    <div>
      <Droppable droppableId="spritz-items" type="dd-item">
        {(prov) => (
          <div ref={prov.innerRef} {...prov.droppableProps} className="dish-list">
            {items.map((it, i) => (
              <SpritzItemRow key={it.id} item={it} index={i} onChange={u => updateAt(i, u)} onRemove={() => removeAt(i)} />
            ))}
            {prov.placeholder}
          </div>
        )}
      </Droppable>
      <button className="btn-add-dish" onClick={add}>+ Add spritz</button>
    </div>
  );
}

// ── Collapsible card panel ────────────────────────────────────────────────

function CardPanel({
  title, pageId, report, defaultOpen, variant, children,
}: {
  title: string; pageId: string; report: ValidateReport | null; defaultOpen?: boolean; variant: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const revealRef = useReveal(() => setOpen(true));
  const pr = report?.pages.find(p => p.id === pageId);
  let status: React.ReactNode = null;
  if (pr) {
    const lineInfo = pr.lineBudget ? ` · ${pr.lines}/${pr.lineBudget} lines` : '';
    if (!pr.fits) status = <span className="dd-chip dd-chip--bad">⚠ too long{lineInfo}</span>;
    else if (pr.shrunk) status = <span className="dd-chip dd-chip--warn">✓ fits (reduced type)</span>;
    else status = <span className="dd-chip dd-chip--ok">✓ fits{lineInfo}</span>;
  }
  return (
    <div className={`section-block section-block--${variant}`} ref={revealRef} data-reveal>
      <div className={`section-block-header section-block-header--${variant}`} onClick={() => setOpen(o => !o)}>
        <span className={`section-toggle ${open ? 'open' : ''}`}>▶</span>
        <span className="section-title-label">{title}</span>
        {status}
      </div>
      <div className={`collapsible-content ${open ? 'open' : ''}`}>
        <div className="section-body">{children}</div>
      </div>
    </div>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function DrinksDessertEditorPage() {
  // No draft/publish flow on this menu (Aug 2026) — /edit and /fix are the
  // same route in practice, both editing the LIVE menu directly via
  // /api/drinksdessert/fix. Every change saves immediately.
  const apiPath = '/api/drinksdessert/fix';
  const landingHref = '/drinksdessert/menu';

  const [menu, setMenu] = useState<DrinksDessertMenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg] = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  // Page-fit problem shown in the footer — a warning only; saving never waits on it.
  const [fitMsg, setFitMsg] = useState('');
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: 'drinksdessert:fix', url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const check = useMenuCheck({
    menuName: 'Drinks menu', menu, setMenu, menuRef, fields: checkFields,
    problems: menu ? printProblems('drinksdessert', menu, saveStatus === 'error') : [],
    go: () => handlePrint(),
  });
  const [report, setReport] = useState<ValidateReport | null>(null);
  const [previewUrl, setPreviewUrl] = useState('/drinksdessert-preview?src=current');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prevJsonRef = useRef<string>('');
  const printSelectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then(data => { setMenu(data); prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current); })
      .catch(() => setSaveStatus('error'));
  }, [apiPath]);

  const debouncedMenu = useDebounce(menu, 500);

  const saveToServer = useCallback(async (data: DrinksDessertMenuData) => {
    const json = JSON.stringify(data);
    if (json === prevJsonRef.current) return;
    prevJsonRef.current = json;
    setSaveStatus('saving'); setSaveMsg('Saving…');
    try {
      const res = await fetch(apiPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg = body.issues ? body.issues.map((i: { message: string }) => i.message).join('; ') : (body.error || 'Save failed');
        setSaveStatus('error'); setSaveMsg(msg); return;
      }
      setSaveStatus('saved'); confirmSaved(json); setSaveMsg('Saved');
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch { setSaveStatus('error'); setSaveMsg('Network error'); }
  }, [apiPath]);

  // Validation result → per-card status + gate the pending save.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!e.data || e.data.type !== 'SIENA_DRINKSDESSERT_VALIDATE_RESULT') return;
      if (e.source !== iframeRef.current?.contentWindow) return;
      const rep = e.data.report as ValidateReport;
      setReport(rep);
      if (rep.fits) {
        setFitMsg('');
      } else {
        const bad = rep.pages.find(p => !p.fits);
        const card = bad ? (CARD_LABELS[bad.id] ?? bad.id) : 'A card';
        if (bad?.id === 'cocktails' && bad.itemCountOk === false) {
          setFitMsg(`${card} holds at most ${bad.maxItems} drinks — remove one to add another.`);
        } else if (bad?.id === 'cocktails' && bad.lineBudgetOk === false) {
          setFitMsg(`${card} is out of room (${bad.lines} of ${bad.lineBudget} lines). Shorten a name, description, or note.`);
        } else if (bad?.worstList === 'spritz-tagline') {
          setFitMsg(`${card} — the tagline line is too long to fit on one line. Shorten it.`);
        } else {
          const worst = bad?.worstList ? LIST_LABELS[bad.worstList] ?? bad.worstList : null;
          setFitMsg(worst
            ? `${card} is too long — ${worst} is the largest section. Remove an item there, or shorten/remove a description.`
            : `${card} is too long — remove an item or shorten a description.`);
        }
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [saveToServer]);

  // Debounced edits → push to preview iframe for render + validate.
  useEffect(() => {
    if (!debouncedMenu || prevJsonRef.current === '') return;
    saveToServer(debouncedMenu);   // typing always saves; fit is only a warning
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'SIENA_DRINKSDESSERT_UPDATE', payload: debouncedMenu }, '*'
    );
  }, [debouncedMenu]);

  function handlePrint() {
    if (!menu) return;
    localStorage.setItem('siena-drinksdessert-print-data', JSON.stringify(menu));
    const q = printSelectRef.current?.value ?? '';
    window.open(`/drinksdessert-print?src=current${q}&warned=1`, '_blank');
  }

  // ── Mutations ─────────────────────────────────────────────────────────────

  function setCocktails(items: Item[]) { setMenu(m => m && { ...m, cocktails: items }); }
  function setSpirits(key: SpiritKey, items: Item[]) { setMenu(m => m && { ...m, spirits: { ...m.spirits, [key]: items } }); }
  function setLiquori(key: LiquoriKey, items: Item[]) { setMenu(m => m && { ...m, liquori: { ...m.liquori, [key]: items } }); }
  function setSpritzItems(items: SpritzItem[]) { setMenu(m => m && { ...m, spritz: { ...m.spritz, items } }); }
  function setSpritzPrice(price: string) { setMenu(m => m && { ...m, spritz: { ...m.spritz, price } }); }
  function setSpritzShowNew(showNew: boolean) { setMenu(m => m && { ...m, spritz: { ...m.spritz, showNew } }); }
  function setSpritzTagline(tagline: string) { setMenu(m => m && { ...m, spritz: { ...m.spritz, tagline } }); }
  function setSpritzDesign(design: 'a' | 'b') {
    setMenu(m => m && { ...m, spritz: { ...m.spritz, design } });
  }

  // Drag reorder within a single list (blocked across lists).
  function handleDragEnd(result: DropResult) {
    if (!result.destination) return;
    const { source, destination } = result;
    if (source.droppableId !== destination.droppableId) return;
    const listId = source.droppableId;

    function reorder<T>(items: T[]): T[] {
      const next = Array.from(items);
      const [moved] = next.splice(source.index, 1);
      next.splice(destination!.index, 0, moved);
      return next;
    }

    if (listId === 'cocktails') setCocktails(reorder(menu!.cocktails));
    else if (listId === 'spritz-items') setSpritzItems(reorder(menu!.spritz.items));
    else {
      const sp = SPIRIT_SUBS.find(s => s.listId === listId);
      if (sp) { setSpirits(sp.key, reorder(menu!.spirits[sp.key])); return; }
      const lq = LIQUORI_SUBS.find(s => s.listId === listId);
      if (lq) setLiquori(lq.key, reorder(menu!.liquori[lq.key]));
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  if (!menu) {
    return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>Loading…</div>;
  }

  const saveStatusClass =
    saveStatus === 'saved' ? 'save-status saved' :
    saveStatus === 'saving' ? 'save-status saving' :
    (saveStatus === 'error' || fitMsg) ? 'save-status error' : 'save-status';

  const anyOverflow = report ? !report.fits : false;
  const taglineWrapped = report?.pages.find(p => p.id === 'spritz')?.worstList === 'spritz-tagline';

  return (
    <MenuCheckProvider check={check}>
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="app">
      {recoveryBanner}
      <ProblemPopup problems={[]} request={check.popupReq} onConfirm={check.confirmed} />
        {/* ── Editor pane ─────────────────────────────────────────── */}
        <div className="editor-pane">
          <div className="editor-header">
            <Link href={landingHref} className="btn-back">← Back</Link>
            <h1>Making a Change</h1>
            <Link href="/" className="btn-home">🏠 Home</Link>
          </div>

          <div className="draft-banner fix-banner">
            ✏️ Every change you make here saves right away — every card must still fit before you can print.
          </div>

          <div className="editor-scroll chef-mode">
            <div className="weekend-instructions" style={{ margin: '12px 0 8px' }}>
              <p>Four cards, printed on <strong>two sheets</strong> (A: Signature Cocktails + Spritz Menu · B: Spirits &amp; Beer + Liquori). Signature Cocktails holds up to 7 drinks, with room for about one extra line of text. Add or remove items freely on Spirits &amp; Beer and Spritz — a card will tell you if it runs out of room. Liquori is a curated top-shelf list; talk to Joe before changing it rather than adding/removing freely.</p>
            </div>

            {/* Cocktails */}
            <div className="page-group">
              <div className="page-group-label">Sheet A · Left card</div>
              <CardPanel title="Signature Cocktails" pageId="cocktails" report={report} variant="cocktails">
                <EditableList
                  listId="cocktails" items={menu.cocktails} descMode="required" note
                  addLabel="+ Add cocktail" namePlaceholder="e.g. Negroni Sbagliato"
                  maxItems={7} maxLabel="7 cocktails is the max — remove one to add another"
                  onItemsChange={setCocktails}
                />
              </CardPanel>
            </div>

            {/* Spritz Menu */}
            <div className="page-group">
              <div className="page-group-label">Sheet A · Right card</div>
              <CardPanel title="Spritz Menu" pageId="spritz" report={report} variant="spritz">
                <label className="dd-shownew-toggle">
                  <input type="checkbox" checked={menu.spritz.showNew} onChange={e => setSpritzShowNew(e.target.checked)} />
                  Show the &ldquo;NEW&rdquo; label
                </label>
                <div className="dd-shownew-hint">Turn this off once the Spritz Menu isn&rsquo;t new anymore — the rest of the card shifts up automatically, no gap left behind.</div>

                <div className="field-group" style={{ maxWidth: '140px', marginBottom: '10px' }}>
                  <label>Price (every spritz)</label>
                  <PriceInput value={menu.spritz.price} onChange={setSpritzPrice} />
                </div>

                <div className="field-group" data-problem="spritz-top" style={{ marginBottom: '14px' }}>
                  <div className="field-label-row">
                    <label>Tagline (must fit on one line)</label>
                    <CharCount value={menu.spritz.tagline} max={90} />
                  </div>
                  <input
                    value={menu.spritz.tagline}
                    onChange={e => setSpritzTagline(e.target.value)}
                    placeholder="e.g. every spritz is topped with prosecco and soda"
                    className={taglineWrapped ? 'dd-input-error' : ''}
                  />
                  {taglineWrapped && (
                    <div className="dd-field-error">⚠ This is too long — it&rsquo;s wrapping to a second line. Shorten it.</div>
                  )}
                  <CheckNotes at="spritz-top" />
                </div>

                <div className="field-group" style={{ marginBottom: '14px' }}>
                  <label>Choose between these two designs</label>
                  <div className="dd-design-toggle">
                    <button
                      type="button"
                      className={`dd-design-toggle-btn ${menu.spritz.design === 'a' ? 'dd-design-toggle-btn--active' : ''}`}
                      onClick={() => setSpritzDesign('a')}
                    >
                      Simple List
                    </button>
                    <button
                      type="button"
                      className={`dd-design-toggle-btn ${menu.spritz.design === 'b' ? 'dd-design-toggle-btn--active' : ''}`}
                      onClick={() => setSpritzDesign('b')}
                    >
                      Grouped by Flavor
                    </button>
                  </div>
                </div>

                <SpritzEditableList items={menu.spritz.items} onItemsChange={setSpritzItems} />
              </CardPanel>
            </div>

            {/* Spirits */}
            <div className="page-group">
              <div className="page-group-label">Sheet B · Left card</div>
              <CardPanel title="Spirits & Beer" pageId="spirits" report={report} variant="spirits">
                {SPIRIT_SUBS.map(sub => (
                  <div key={sub.key} className="dd-subsection">
                    <div className="dd-subsection-title">{sub.title}</div>
                    <EditableList
                      listId={sub.listId} items={menu.spirits[sub.key]} descMode="none" note={false}
                      addLabel="+ Add" namePlaceholder="e.g. Maker's Mark"
                      onItemsChange={items => setSpirits(sub.key, items)}
                    />
                  </div>
                ))}
              </CardPanel>
            </div>

            {/* Liquori */}
            <div className="page-group">
              <div className="page-group-label">Sheet B · Right card</div>
              <CardPanel title="Liquori" pageId="liquori" report={report} variant="liquori">
                <div className="weekend-instructions" style={{ margin: '0 0 10px' }}>
                  <p>Curated top-shelf list — highest price to lowest within each category, trimmed to keep all four roughly even. Treat changes here as a mini re-curation pass, not a routine add/remove.</p>
                </div>
                {LIQUORI_SUBS.map(sub => (
                  <div key={sub.key} className="dd-subsection">
                    <div className="dd-subsection-title">{sub.title}</div>
                    <EditableList
                      listId={sub.listId} items={menu.liquori[sub.key]} descMode="none" note={false}
                      addLabel="+ Add" namePlaceholder="e.g. Don Julio 1942"
                      onItemsChange={items => setLiquori(sub.key, items)}
                    />
                  </div>
                ))}
              </CardPanel>
            </div>
          </div>{/* end editor-scroll */}

          {/* Save status + print control */}
          <CheckBar />
          <div className="editor-footer">
            <span className={saveStatusClass} style={{ flex: 1 }}>
              {saveStatus === 'error' ? `⚠ ${saveMsg}` : fitMsg ? `⚠ ${fitMsg} (your changes are saved)` : (saveMsg || 'Auto-saves as you type')}
            </span>
            <span className="dd-print-label">Print:</span>
            <select ref={printSelectRef} className="dd-print-select" disabled={anyOverflow} defaultValue="">
              <optgroup label="Full menu">
                <option value="">Entire menu (all 4 pages)</option>
              </optgroup>
              <optgroup label="By sheet (2 pages)">
                <option value="&sheet=a">Signature Cocktails &amp; Spritz Menu</option>
                <option value="&sheet=b">Spirits and Beer &amp; Liquori</option>
              </optgroup>
              <optgroup label="Single page">
                <option value="&page=cocktails">Signature Cocktails only</option>
                <option value="&page=spritz">Spritz Menu only</option>
                <option value="&page=spirits">Spirits and Beer only</option>
                <option value="&page=liquori">Liquori only</option>
              </optgroup>
            </select>
            <EarlierVersions
              apiPath={apiPath} previewBase="/drinksdessert-preview" isFix={true}
              getEditorMenu={() => menuRef.current}
              beforeReload={() => confirmSaved(JSON.stringify(menuRef.current))}
            />
            <button className="btn-print" disabled={anyOverflow || check.busy} title={anyOverflow ? 'Fix overflow first' : undefined} onClick={() => check.askOrGo('print')}>{check.busy ? 'Checking…' : 'Print'}</button>
          </div>
        </div>

        {/* ── Preview pane ────────────────────────────────────────── */}
        <div className="preview-pane">
          <div className="preview-toolbar">
            <span>Live preview — 4 cards / 2 sheets</span>
            <button
              className="btn-ghost"
              style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.3)', fontSize: '12px', padding: '4px 10px' }}
              onClick={() => setPreviewUrl('/drinksdessert-preview?src=current&' + Date.now())}
            >
              ↺ Reload from server
            </button>
          </div>
          <iframe ref={iframeRef} src={previewUrl} className="preview-iframe" title="Drinks & Dessert preview" />
        </div>
      </div>
    </DragDropContext>
    </MenuCheckProvider>
  );
}

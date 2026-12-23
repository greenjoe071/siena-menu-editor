'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveSafety } from '@/lib/use-save-safety';
import EarlierVersions from '@/components/EarlierVersions';
import { publishErrorMessage } from '@/lib/publish-error';
import ProblemPopup, { useReveal } from '@/components/ProblemPopup';
import { CheckBar, CheckNotes, MenuCheckProvider } from '@/components/MenuCheck';
import { useMenuCheck } from '@/lib/use-menu-check';
import { dish, field, type CheckField } from '@/lib/menu-fields';
import { printProblems } from '@/lib/print-warnings';

// ── Types ─────────────────────────────────────────────────────────────────

interface HhSpecial  { id: string; price: string; label: string; }
interface SmallPlate { id: string; name: string; price: string; desc: string; }
interface Cocktail   { id: string; name: string; hh_price: string; reg_price: string; desc: string; floater: string; }
interface Wine       { id: string; name: string; glass_price: string; bottle_price: string; }
interface Beer       { id: string; name: string; price: string; }
interface Promo      { eyebrow: string; headline: string; }

interface MenuData {
  hh_specials:  HhSpecial[];
  small_plates: SmallPlate[];
  cocktails:    Cocktail[];
  wines:        Wine[];
  beers:        Beer[];
  promo:        Promo;
}

interface BackupEntry { key: string; ts: number; label: string; }

// ── Helpers ───────────────────────────────────────────────────────────────

function useDebounce<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

// Strip leading $ for display in price inputs; only digits pass through
function stripDollar(v: string) { return v.replace(/^\$/, ''); }
// Reconstruct "$N" from raw digit input
function dollarPrice(raw: string) {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? '$' + digits : '';
}
// Digits + one decimal point (for beer like "6.50", no $ prefix)
function digitsDecimal(v: string) {
  const cleaned = v.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  return parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : cleaned;
}
// Digits only (for wine prices, no $ prefix)
function digitsOnly(v: string) { return v.replace(/[^0-9]/g, ''); }

// Human-readable section names for the validation error banner
const SECTION_NAMES: Record<string, string> = {
  'hh-specials':   'The Specials',
  'small-plates':  'Small Plates',
  'cocktails':     'Signature Cocktails',
  'wines':         'Wine by the Glass',
  'beers':         'Bottled Beer',
};
function sectionLabel(id: string) { return SECTION_NAMES[id] ?? id; }

// Words the AI check reads.
function checkFields(m: MenuData): CheckField[] {
  const names = (key: 'wines' | 'beers', label: string) => m[key].map((it, i) =>
    field(m, [key, i, 'name'], label, `${key}-${it.id}`, `“${it.name.trim()}”`, `${key}-${it.id}.name`));
  return [
    ...m.hh_specials.map((it, i) => field(m, ['hh_specials', i, 'label'], 'Happy hour special', `special-${it.id}`, 'The Specials', `special-${it.id}.label`)),
    ...m.small_plates.flatMap((it, i) => dish(m, ['small_plates', i], { id: `plate-${it.id}`, at: `plate-${it.id}`, label: 'Small plate', max: 240 })),
    ...m.cocktails.flatMap((it, i) => [
      ...dish(m, ['cocktails', i], { id: `cocktail-${it.id}`, at: `cocktail-${it.id}`, label: 'Drink', max: 240, asks: 'nuts' }),
      field(m, ['cocktails', i, 'floater'], 'Drink upgrade', `cocktail-${it.id}`, `the “${it.name.trim()}” floater`, `cocktail-${it.id}.floater`),
    ]),
    ...names('wines', 'Wine name'),
    ...names('beers', 'Beer name'),
    field(m, ['promo', 'eyebrow'], 'Bar promo, small line', 'promo', 'the bar promo'),
    field(m, ['promo', 'headline'], 'Bar promo, headline', 'promo', 'the bar promo'),
  ];
}

// ── Section wrapper ───────────────────────────────────────────────────────

function SectionPanel({ title, note, defaultOpen, children }: {
  title: string; note?: string; defaultOpen?: boolean; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const revealRef = useReveal(() => setOpen(true));
  return (
    <div className="section-block" ref={revealRef} data-reveal>
      <div className="section-block-header" onClick={() => setOpen(o => !o)}>
        <span className={`section-toggle ${open ? 'open' : ''}`}>▶</span>
        <span className="section-title-label">{title}</span>
        {note && <span className="section-note">{note}</span>}
      </div>
      <div className={`collapsible-content ${open ? 'open' : ''}`}>
        <div className="section-body chef-items">
          {children}
        </div>
      </div>
    </div>
  );
}

// ── HH Specials ───────────────────────────────────────────────────────────
// Price stored as "$4", "$10". Label may contain \n for two-line cells
// (e.g. "Bud Light\nMiller Lite"). Textarea handles the newline naturally.

function HhSpecialRow({ item, onChange }: {
  item: HhSpecial;
  onChange: (updated: HhSpecial) => void;
}) {
  return (
    <div className="dish-row" data-problem={`special-${item.id}`}>
      <div className="dish-fields">
        <div className="dish-field-row" style={{ gap: '12px' }}>
          <div className="field-group price-field" style={{ flex: '0 0 88px' }}>
            <label>$ Price</label>
            <input
              value={stripDollar(item.price)}
              maxLength={4}
              onChange={e => onChange({ ...item, price: dollarPrice(e.target.value) })}
              placeholder="10"
            />
          </div>
          <div className="field-group" style={{ flex: 1 }}>
            <label>Label</label>
            <textarea
              value={item.label}
              rows={2}
              maxLength={60}
              onChange={e => onChange({ ...item, label: e.target.value })}
              placeholder={'e.g. Well Drinks\nor two-line label'}
              style={{ resize: 'none', fontFamily: 'inherit', fontSize: 'inherit' }}
            />
          </div>
        </div>
        <CheckNotes at={`special-${item.id}`} />
      </div>
    </div>
  );
}

// ── Small Plates ──────────────────────────────────────────────────────────
// Price stored as "$6". Desc may wrap — no hard cap, page-fit is the limit.

function SmallPlateRow({ item, onChange }: {
  item: SmallPlate;
  onChange: (updated: SmallPlate) => void;
}) {
  return (
    <div className="dish-row" data-problem={`plate-${item.id}`}>
      <div className="dish-row-header">
        <span className="dish-name-preview">{item.name || '(unnamed)'}</span>
      </div>
      <div className="dish-fields">
        <div className="dish-field-row" style={{ gap: '12px' }}>
          <div className="field-group" style={{ flex: 1 }}>
            <label>Name</label>
            <input
              value={item.name}
              maxLength={60}
              onChange={e => onChange({ ...item, name: e.target.value })}
              placeholder="Dish name"
            />
          </div>
          <div className="field-group price-field" style={{ flex: '0 0 88px' }}>
            <label>$ Price</label>
            <input
              value={stripDollar(item.price)}
              maxLength={4}
              onChange={e => onChange({ ...item, price: dollarPrice(e.target.value) })}
              placeholder="8"
            />
          </div>
        </div>
        <div className="field-group">
          <label>Description</label>
          <textarea
            value={item.desc}
            rows={2}
            maxLength={240}
            onChange={e => onChange({ ...item, desc: e.target.value })}
            placeholder="Ingredients description"
            style={{ resize: 'vertical', fontFamily: 'inherit', fontSize: 'inherit' }}
          />
        </div>
        <CheckNotes at={`plate-${item.id}`} />
      </div>
    </div>
  );
}

// ── Cocktails ─────────────────────────────────────────────────────────────
// HH and Reg prices stored as "$10", "$13".
// Floater is a single plain-text string; empty = no floater.

function CocktailRow({ item, onChange }: {
  item: Cocktail;
  onChange: (updated: Cocktail) => void;
}) {
  const hasFloater = item.floater.trim() !== '';
  return (
    <div className="dish-row" data-problem={`cocktail-${item.id}`}>
      <div className="dish-row-header">
        <span className="dish-name-preview">{item.name || '(unnamed)'}</span>
      </div>
      <div className="dish-fields">
        <div className="field-group">
          <label>Name</label>
          <input
            value={item.name}
            maxLength={60}
            onChange={e => onChange({ ...item, name: e.target.value })}
            placeholder="Cocktail name"
          />
        </div>
        <div className="dish-field-row" style={{ gap: '12px' }}>
          <div className="field-group price-field" style={{ flex: 1 }}>
            <label>HH Price $</label>
            <input
              value={stripDollar(item.hh_price)}
              maxLength={4}
              onChange={e => onChange({ ...item, hh_price: dollarPrice(e.target.value) })}
              placeholder="10"
            />
          </div>
          <div className="field-group price-field" style={{ flex: 1 }}>
            <label>Reg Price $</label>
            <input
              value={stripDollar(item.reg_price)}
              maxLength={4}
              onChange={e => onChange({ ...item, reg_price: dollarPrice(e.target.value) })}
              placeholder="13"
            />
          </div>
        </div>
        <div className="field-group">
          <label>Description</label>
          <textarea
            value={item.desc}
            rows={2}
            maxLength={240}
            onChange={e => onChange({ ...item, desc: e.target.value })}
            placeholder="Ingredients description"
            style={{ resize: 'vertical', fontFamily: 'inherit', fontSize: 'inherit' }}
          />
        </div>
        {/* Floater — single text string, template adds the leading "+" */}
        <div className="floater-section">
          <label className="floater-toggle-label">
            <input
              type="checkbox"
              checked={hasFloater}
              onChange={e => onChange({ ...item, floater: e.target.checked ? ' ' : '' })}
            />
            Floater / upgrade option
          </label>
          {hasFloater && (
            <div className="field-group" style={{ marginTop: '8px' }}>
              <label>Floater line (e.g. Grand Marnier or Herradura Reposado floater $3)</label>
              <input
                value={item.floater.trim()}
                maxLength={120}
                onChange={e => onChange({ ...item, floater: e.target.value })}
                placeholder="Grand Marnier or Herradura Reposado floater $3"
              />
            </div>
          )}
        </div>
        <CheckNotes at={`cocktail-${item.id}`} />
      </div>
    </div>
  );
}

// ── Wine ──────────────────────────────────────────────────────────────────
// Prices are digits only (design omits $).

function WineRow({ item, onChange }: {
  item: Wine;
  onChange: (updated: Wine) => void;
}) {
  return (
    <div className="dish-row" data-problem={`wines-${item.id}`}>
      <div className="dish-fields">
        <div className="dish-field-row" style={{ gap: '12px' }}>
          <div className="field-group" style={{ flex: 1 }}>
            <label>Name</label>
            <input
              value={item.name}
              maxLength={60}
              onChange={e => onChange({ ...item, name: e.target.value })}
              placeholder="Wine name"
            />
          </div>
          <div className="field-group price-field" style={{ flex: '0 0 72px' }}>
            <label>Glass</label>
            <input
              value={item.glass_price}
              maxLength={4}
              onChange={e => onChange({ ...item, glass_price: digitsOnly(e.target.value) })}
              placeholder="10"
            />
          </div>
          <div className="field-group price-field" style={{ flex: '0 0 72px' }}>
            <label>Bottle</label>
            <input
              value={item.bottle_price}
              maxLength={4}
              onChange={e => onChange({ ...item, bottle_price: digitsOnly(e.target.value) })}
              placeholder="40"
            />
          </div>
        </div>
        <CheckNotes at={`wines-${item.id}`} />
      </div>
    </div>
  );
}

// ── Beer ──────────────────────────────────────────────────────────────────
// Price is digits+decimal (design omits $), e.g. "6.50".

function BeerRow({ item, onChange }: {
  item: Beer;
  onChange: (updated: Beer) => void;
}) {
  return (
    <div className="dish-row" data-problem={`beers-${item.id}`}>
      <div className="dish-fields">
        <div className="dish-field-row" style={{ gap: '12px' }}>
          <div className="field-group" style={{ flex: 1 }}>
            <label>Name</label>
            <input
              value={item.name}
              maxLength={60}
              onChange={e => onChange({ ...item, name: e.target.value })}
              placeholder="Beer name"
            />
          </div>
          <div className="field-group price-field" style={{ flex: '0 0 88px' }}>
            <label>Price</label>
            <input
              value={item.price}
              maxLength={6}
              onChange={e => onChange({ ...item, price: digitsDecimal(e.target.value) })}
              placeholder="6.50"
            />
          </div>
        </div>
        <CheckNotes at={`beers-${item.id}`} />
      </div>
    </div>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────

export default function HappyhourEditorPage() {
  // "Fix a Mistake" (/happyhour/fix) reuses this exact editor — same fields,
  // same validation, same live preview — but reads/writes the LIVE menu
  // directly instead of a draft, and hides the publish/discard footer.
  const pathname = usePathname();
  const isFix = pathname?.endsWith('/fix') ?? false;
  const apiPath = isFix ? '/api/happyhour/fix' : '/api/happyhour/draft';

  const [menu, setMenu] = useState<MenuData | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveMsg, setSaveMsg] = useState('');
  // Safety net: browser copy, retries, save-on-leave (see use-save-safety.tsx).
  const [loadedJson, setLoadedJson] = useState<string | null>(null);
  // Page-fit problem shown in the footer — a warning only; saving never waits on it.
  const [fitMsg, setFitMsg] = useState('');
  const { confirmSaved, banner: recoveryBanner } = useSaveSafety({
    storageKey: 'happyhour:' + (isFix ? 'fix' : 'draft'), url: apiPath, payload: menu, loadedJson,
    setSaveStatus, setSaveMsg, onRestore: setMenu,
  });
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const check = useMenuCheck({
    menuName: 'Happy hour menu', menu, setMenu, menuRef, fields: checkFields,
    problems: menu ? printProblems('happyhour', menu, saveStatus === 'error') : [],
    go: (kind) => (kind === 'print' ? doPrint() : handlePublish()),
  });
  // null = not yet validated; true = fits; false = overflow
  const [validationFits, setValidationFits] = useState<boolean | null>(null);
  const [worstSection, setWorstSection] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState(`/happyhour-preview?src=${isFix ? 'current' : 'draft'}`);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const prevJsonRef = useRef<string>('');
  // Queue: when user edits, we stash the data here; save fires after validation confirms fit

  // Load initial data
  useEffect(() => {
    fetch(apiPath)
      .then(r => r.json())
      .then(data => { setMenu(data); prevJsonRef.current = JSON.stringify(data); setLoadedJson(prevJsonRef.current); })
      .catch(() => { setSaveStatus('error'); setSaveMsg('Failed to load menu data'); });
  }, [apiPath]);

  // Server save — only called after validation confirms the page fits
  const saveToServer = useCallback(async (data: MenuData) => {
    const json = JSON.stringify(data);
    if (json === prevJsonRef.current) return;
    prevJsonRef.current = json;
    setSaveStatus('saving'); setSaveMsg('Saving…');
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
        setSaveStatus('error'); setSaveMsg(msg); return;
      }
      setSaveStatus('saved'); confirmSaved(json); setSaveMsg('Saved');
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch { setSaveStatus('error'); setSaveMsg('Network error'); }
  }, [apiPath]);

  // Listen for validation results posted back from the preview iframe
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!e.data || e.data.type !== 'SIENA_HAPPYHOUR_VALIDATE_RESULT') return;
      // Only the editor's own preview — not an Earlier Versions preview.
      if (e.source !== iframeRef.current?.contentWindow) return;
      const result = e.data.result as { fits: boolean; worstSection?: string | null; overflowPx?: number };
      setValidationFits(result.fits);
      if (result.fits) {
        setWorstSection(null);
        setFitMsg('');
      } else {
        setWorstSection(result.worstSection ?? null);
        const section = result.worstSection ? sectionLabel(result.worstSection) : 'the page';
        setFitMsg(`Content overflows in "${section}" — try shortening a description`);
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [saveToServer]);

  // Debounce menu edits → send to iframe for live preview + validation
  const debouncedMenu = useDebounce(menu, 600);
  useEffect(() => {
    if (!debouncedMenu || prevJsonRef.current === '') return;
    const json = JSON.stringify(debouncedMenu);
    // Typing always saves; the fit check below is only a warning.
    saveToServer(debouncedMenu);
    // Trigger live preview + validation in the iframe
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'SIENA_HAPPYHOUR_UPDATE', payload: debouncedMenu },
      '*'
    );
  }, [debouncedMenu]);

  // ── Array item updaters ────────────────────────────────────────────────

  function updateArrayItem<T>(key: keyof MenuData, index: number, updated: T) {
    setMenu(m => {
      if (!m) return m;
      const arr = [...(m[key] as T[])];
      arr[index] = updated;
      return { ...m, [key]: arr };
    });
  }

  // ── Render ─────────────────────────────────────────────────────────────

  // ── Publish / discard ──────────────────────────────────────────────────
  const [publishing, setPublishing] = useState(false);

  async function handlePublish() {
    if (!menu) return;
    setPublishing(true);
    setSaveMsg('Publishing…');
    try {
      await fetch('/api/happyhour/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
      const res = await fetch('/api/happyhour/publish', { method: 'POST' });
      if (!res.ok) { setPublishing(false); setSaveStatus('error'); setSaveMsg(await publishErrorMessage(res)); return; }
      window.location.href = '/happyhour';
    } catch { setPublishing(false); setSaveStatus('error'); setSaveMsg('Network error while publishing'); }
  }

  function doPrint() {
    localStorage.setItem('siena-happyhour-print-data', JSON.stringify(menu));
    window.open(`/happyhour-print?src=${isFix ? 'current' : 'draft'}&warned=1`, '_blank');
  }

  if (!menu) {
    return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>Loading…</div>;
  }

  const saveStatusClass =
    saveStatus === 'saved'  ? 'save-status saved'  :
    saveStatus === 'saving' ? 'save-status saving' :
    (saveStatus === 'error' || fitMsg) ? 'save-status error'  : 'save-status';

  const overflowSection = validationFits === false && worstSection ? sectionLabel(worstSection) : null;

  return (
    <MenuCheckProvider check={check}>
    <div className="app">
      {recoveryBanner}
      <ProblemPopup problems={[]} request={check.popupReq} onConfirm={check.confirmed} />
      {/* ── Editor pane ───────────────────────────────────────────── */}
      <div className="editor-pane">
        <div className="editor-header">
          <Link href="/happyhour" className="btn-back">← Back</Link>
          <h1>Happy Hour Menu</h1>
            <Link href="/" className="btn-home">🏠 Home</Link>
        </div>

        {/* Overflow warning banner */}
        {overflowSection && (
          <div style={{
            background: '#7f1d1d', color: '#fecaca', fontSize: '13px',
            padding: '8px 16px', borderBottom: '1px solid #991b1b',
          }}>
            ⚠ Content overflows in <strong>{overflowSection}</strong> — try shortening a description. Your changes are saved — it just won’t print right until it fits.
          </div>
        )}

          {isFix && (
            <div className="draft-banner fix-banner">
              ✏️ You&rsquo;re editing the <strong>active menu</strong>. Every change saves right away — there&rsquo;s no draft and no publish step.
            </div>
          )}
        <div className="editor-scroll chef-mode">

          {/* HH Specials */}
          <div className="page-group">
            <SectionPanel title="The Specials" note="Bar Area Only" defaultOpen>
              {menu.hh_specials.map((item, i) => (
                <HhSpecialRow key={item.id} item={item} onChange={u => updateArrayItem('hh_specials', i, u)} />
              ))}
            </SectionPanel>
          </div>

          {/* Small Plates */}
          <div className="page-group">
            <SectionPanel title="Small Plates">
              {menu.small_plates.map((item, i) => (
                <SmallPlateRow key={item.id} item={item} onChange={u => updateArrayItem('small_plates', i, u)} />
              ))}
            </SectionPanel>
          </div>

          {/* Cocktails */}
          <div className="page-group">
            <SectionPanel title="Signature Cocktails" note="HH · Regular prices">
              {menu.cocktails.map((item, i) => (
                <CocktailRow key={item.id} item={item} onChange={u => updateArrayItem('cocktails', i, u)} />
              ))}
            </SectionPanel>
          </div>

          {/* Wine */}
          <div className="page-group">
            <SectionPanel title="Wine by the Glass" note="Glass · Bottle">
              {menu.wines.map((item, i) => (
                <WineRow key={item.id} item={item} onChange={u => updateArrayItem('wines', i, u)} />
              ))}
            </SectionPanel>
          </div>

          {/* Beer */}
          <div className="page-group">
            <SectionPanel title="Bottled Beer">
              {menu.beers.map((item, i) => (
                <BeerRow key={item.id} item={item} onChange={u => updateArrayItem('beers', i, u)} />
              ))}
            </SectionPanel>
          </div>

          {/* Bar Promo */}
          <div className="page-group">
            <div className="page-group-label">Bar Promo</div>
            <div className="dish-row" data-problem="promo">
              <div className="dish-fields">
                <div className="field-group">
                  <label>Eyebrow (small uppercase line)</label>
                  <input
                    value={menu.promo.eyebrow}
                    maxLength={80}
                    onChange={e => setMenu(m => m && { ...m, promo: { ...m.promo, eyebrow: e.target.value } })}
                    placeholder="e.g. Tuesday Nights at the Bar"
                  />
                </div>
                <div className="field-group">
                  <label>Headline (leading $XX gets gold accent automatically)</label>
                  <input
                    value={menu.promo.headline}
                    maxLength={80}
                    onChange={e => setMenu(m => m && { ...m, promo: { ...m.promo, headline: e.target.value } })}
                    placeholder="e.g. $10 Signature Cocktails"
                  />
                </div>
                <CheckNotes at="promo" />
              </div>
            </div>
          </div>

        </div>


          {!isFix && (
            <div className="editor-footer editor-footer--publish">
              <span className="publish-hint">You&rsquo;re editing a draft — the active menu is unchanged until you publish.</span>
              <button className="btn-publish" onClick={() => check.askOrGo('publish')} disabled={publishing || check.busy}>{publishing ? 'Publishing…' : check.busy ? 'Checking…' : 'Make This the Active Menu'}</button>
            </div>
          )}
        <CheckBar />
        <div className="editor-footer">
          <span className={saveStatusClass}>{saveStatus !== 'error' && fitMsg ? `⚠ ${fitMsg} (your changes are saved)` : (saveMsg || 'Auto-saves as you type')}</span>
          <EarlierVersions
            apiPath={apiPath} previewBase="/happyhour-preview" isFix={isFix}
            getEditorMenu={() => menuRef.current}
            beforeReload={() => confirmSaved(JSON.stringify(menuRef.current))}
          />
          <button
            className="btn-print"
            disabled={validationFits === false || check.busy}
            title={validationFits === false ? 'Fix overflow before printing' : undefined}
            onClick={() => check.askOrGo('print')}
          >
            {check.busy ? 'Checking…' : 'Print Menu'}
          </button>
        </div>
      </div>

      {/* ── Preview pane ──────────────────────────────────────────── */}
      <div className="preview-pane">
        <div className="preview-toolbar">
          <span>Live preview</span>
          {validationFits === false && (
            <span style={{ color: '#fca5a5', fontSize: '12px', marginLeft: '8px' }}>
              ⚠ Overflow
            </span>
          )}
          <button
            className="btn-ghost"
            style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.3)', fontSize: '12px', padding: '4px 10px', marginLeft: 'auto' }}
            onClick={() => setPreviewUrl(`/happyhour-preview?src=${isFix ? 'current' : 'draft'}&` + Date.now())}
          >
            ↺ Reload from server
          </button>
        </div>
        <iframe
          ref={iframeRef}
          src={previewUrl}
          className="preview-iframe"
          title="Happy Hour preview"
        />
      </div>
    </div>
    </MenuCheckProvider>
  );
}

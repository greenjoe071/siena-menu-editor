// ══════════════════════════════════════════════════════════════════════════
// "Does it really fit?" - one check for every menu (Dec 2026).
// ══════════════════════════════════════════════════════════════════════════
// Joe's rule: warnings never block, EXCEPT when a menu truly doesn't fit. If
// words would be cut off, run off the paper, or print on top of each other,
// it can't print until that's fixed, and we say exactly how to fix it.
//
// This looks at where every printed word really lands on the page, after all
// the automatic tightening has run. It is NOT a letter count or a line budget.
// The same code runs in the live preview (so the editor can explain the
// problem) and on the print page (so nothing slips through, wherever Print
// was clicked).
//
// When something doesn't fit, solve() works out how to fix it by trying it on
// the real page: it takes the last line off a description, lets the page
// settle again and re-measures, until everything fits. So "cut 14 letters
// from Gamberoni" has been tested, not guessed.
//
// It finds each menu's own fitting step by itself (Weekend's settle, the
// "Throughout the Week" fill, the drinks and dessert cards). window.SienaFitData
// is the menu being shown, so only words Chef can really edit are suggested.
//
// Kept as a plain string because it is injected into the preview/print pages.
// No backslashes or template placeholders in here, so nothing gets mangled.

export interface FitStep {
  kind: 'shorten' | 'remove';
  /** shorten: the full text as printed. remove: the list's id. */
  text: string;
  /** The dish this text belongs to, when it has one. */
  dish?: string;
  letters?: number;
  count?: number;
  page?: string;
}

export interface FitReport {
  fits: boolean;
  /** 'cut' = runs off the page, 'overlap' = words on top of each other, 'clipped' = text cut inside its own spot. */
  why: string[];
  /** Printed words that would be lost (up to 4). */
  lost: string[];
  /** Tested fixes: doing all of them makes the menu fit. Empty = none found. */
  steps: FitStep[];
  solved: boolean;
  /** data-page-id (or number) of each page that doesn't fit. */
  pages: string[];
  /** Parts that could be left off to keep every dish as typed (null = none, or not enough). */
  leaveOff?: string[] | null;
  /** Drink and dessert cards printing in the slightly smaller type to fit. */
  small?: string[];
  /** The spritz tagline runs onto a second line (looks wrong, still prints). */
  taglineWraps?: boolean;
  /** Weekend / Chef's Specials: parts already left off because Chef chose to. */
  off?: string[];
}

export const FIT_PAGE_JS = `
var SienaFit = (function () {
  var EDGE = 16; // about 1/6 inch: printers can't print closer to the paper's edge than this
  function norm(s) { return String(s).split(String.fromCharCode(160)).join(' ').split(/[ \\n\\t\\r]+/).join(' ').trim(); }
  function cards() { return window.SienaDrinksDessertValidate || window.SienaDessertValidate; }
  // The page's own fitting step, exactly as it runs before printing.
  function refit() {
    if (window.SienaWeekendSettle) window.SienaWeekendSettle.settle();
    if (window.SienaFillPage) window.SienaFillPage.fill();
    if (cards()) cards().validate(document);
  }
  // The same, but straight to its tightest setting: if the menu fits there, the
  // normal step finds a way to fit too. Many times faster than refit().
  function tightest(p) {
    if (cards()) { cards().validatePage(p); return; }
    if (window.SienaWeekendSettle) window.SienaWeekendSettle.settle();
    p.style.removeProperty('--g'); p.style.removeProperty('--d');
    if (getComputedStyle(p).getPropertyValue('--squeeze').trim() === '1') p.style.setProperty('--s', '1');
  }
  // The drinks and dessert holders hide the bottom of a card.
  function holder(p) {
    var c = cards();
    return c && c.CROP_LINE_IN && p.getAttribute('data-page-id') !== 'dolci' ? c.CROP_LINE_IN * 96 : null;
  }
  // Every piece of text in the menu being shown. Fixed headings aren't in it.
  var typed = null;
  function remember(data) {
    typed = {};
    (function walk(o) {
      var name = typeof o.name === 'string' ? o.name : typeof o.title === 'string' ? o.title : typeof o.headline === 'string' ? o.headline : '';
      for (var k in o) {
        var v = o[k];
        if (v && typeof v === 'object') walk(v);
        // Names, headings and prices are a last resort; the raw-food warning is never trimmed.
        else if (typeof v === 'string' && norm(v) && !/warning/.test(k)) typed[norm(v)] = { main: /desc|note|detail/.test(k), dish: /desc|note|detail/.test(k) ? norm(name) : '' };
      }
    })(data || {});
  }
  function pages() {
    return [].slice.call(document.querySelectorAll('.page,.menu-page')).filter(function (p) { return p.getClientRects().length; });
  }
  function pageName(p) { return p.getAttribute('data-page-id') || String(pages().indexOf(p) + 1); }

  // Every line of printed text on a page: where it is and which element owns it.
  function textLines(page) {
    var out = [], w = document.createTreeWalker(page, 4), n;
    while ((n = w.nextNode())) {
      if (!norm(n.nodeValue)) continue;
      var el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName)) continue;
      var cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      var r = document.createRange(); r.selectNodeContents(n);
      [].forEach.call(r.getClientRects(), function (b) {
        if (b.width > 1 && b.height > 1) out.push({ el: el, l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height });
      });
    }
    return out;
  }
  function owner(el) { // the block a piece of text belongs to (a * or a bold word is part of its line)
    while (el.parentElement && getComputedStyle(el).display.indexOf('inline') === 0) el = el.parentElement;
    return el;
  }

  function measure(page) {
    var box = page.getBoundingClientRect(), edge = EDGE, limit = holder(page);
    var bad = 0, why = {}, lost = [], spots = [], lines = textLines(page);
    function hit(kind, line, px) {
      why[kind] = 1; bad += Math.max(1, px); spots.push(line);
      var t = norm(line.el.textContent);
      if (lost.indexOf(t) < 0) lost.push(t);
    }
    lines.forEach(function (x) {
      var bottom = x.b - x.h * 0.12; // ignore the empty space under the letters
      var lim = box.bottom - edge;
      if (limit != null && !x.el.closest('[data-crop-exempt]')) lim = Math.min(lim, box.top + limit);
      if (bottom > lim + 1) hit('cut', x, bottom - lim);
      else if (x.r > box.right + 1 || x.l < box.left - 1) hit('cut', x, 1);
      clippers(x.el, page).some(function (a) {
        var ab = a.getBoundingClientRect();
        if (x.t + x.h * 0.5 > ab.bottom || x.r > ab.right + 3) { hit('clipped', x, 8); return true; }
        return false;
      });
    });
    // Words printing on top of other words.
    lines.forEach(function (x) { x.o = owner(x.el); });
    lines.sort(function (p, q) { return p.t - q.t; });
    for (var i = 0; i < lines.length; i++) for (var j = i + 1; j < lines.length; j++) {
      var p = lines[i], q = lines[j];
      if (q.t > p.b) break;
      if (p.o === q.o || p.o.contains(q.o) || q.o.contains(p.o)) continue;
      var dy = Math.min(p.b - p.h * 0.25, q.b - q.h * 0.25) - Math.max(p.t + p.h * 0.25, q.t + q.h * 0.25);
      var dx = Math.min(p.r, q.r) - Math.max(p.l, q.l);
      if (dy > 1 && dx > 3) {
        hit('overlap', q, dy);
        spots.push(p); // which column is too full? The narrower of the two lines tells.
        if (p.r - p.l < q.r - q.l) spots.splice(spots.indexOf(q), 1); else spots.pop();
      }
    }
    return { fits: bad === 0, bad: bad, why: Object.keys(why), lost: lost, spots: spots };
  }

  // Which ancestors can cut this text off. Looked up once per element: the
  // advice below measures the page dozens of times.
  var clipCache = new WeakMap();
  function clippers(el, page) {
    var list = clipCache.get(el);
    if (list) return list;
    list = [];
    for (var a = el; a && a !== page; a = a.parentElement) {
      var cs = getComputedStyle(a);
      if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') list.push(a);
    }
    clipCache.set(el, list);
    return list;
  }

  // Descriptions (or names) that wrap: taking the last line off gives a line back.
  function wrapped(page) {
    var out = [];
    [].forEach.call(page.querySelectorAll('*'), function (el) {
      if (el.children.length || !el.getClientRects().length) return;
      var n = el.firstChild;
      if (!n || n.nodeType !== 3 || !norm(n.nodeValue)) return;
      if (typed && !typed[norm(el.__was || n.nodeValue)]) return;
      out.push(el);
    });
    return out.map(function (el) {
      var c = cutLine(el); if (!c) return null;
      var info = typed && typed[norm(el.__was || c.was)];
      c.main = !typed || !!(info && info.main); c.dish = info ? info.dish : '';
      // Never suggest gutting a text: more than half gone isn't a trim.
      return norm(c.keep).length < norm(el.__was || c.was).length * 0.45 ? null : c;
    }).filter(Boolean);
  }
  // Where the last printed line starts, as a shorter version of the text.
  function cutLine(el) {
    var n = el.firstChild, s = n.nodeValue, r = document.createRange(), last = null, i;
    r.selectNodeContents(n);
    var rs = [].filter.call(r.getClientRects(), function (b) { return b.width > 1; });
    if (!rs.length) return null;
    var bottomTop = Math.max.apply(null, rs.map(function (b) { return b.top; }));
    var firstTop = Math.min.apply(null, rs.map(function (b) { return b.top; }));
    if (bottomTop - firstTop < 3) { // one line: only a problem when it's too wide for its spot
      if (getComputedStyle(el).overflowX === 'visible' || el.scrollWidth <= el.clientWidth + 3) return null;
      var fitsIn = norm(s).slice(0, Math.max(1, Math.floor(norm(s).length * el.clientWidth / el.scrollWidth) - 1));
      return { el: el, was: s, keep: fitsIn, letters: norm(s).length - fitsIn.length };
    }
    for (i = s.length - 1; i > 0; i--) {
      r.setStart(n, i); r.setEnd(n, i + 1);
      var b = r.getBoundingClientRect();
      if (b.width && b.top < bottomTop - 3) { last = i; break; }
    }
    if (last == null) return null;
    var full = norm(s), keep = norm(s.slice(0, last + 1));
    while (keep && ' ,;&'.indexOf(keep.charAt(keep.length - 1)) >= 0) keep = keep.slice(0, -1);
    return keep.length < 8 ? null : { el: el, was: s, keep: keep, letters: full.length - keep.length };
  }

  function solve(page, ms) {
    var undo = [], steps = [], hidden = [], start = performance.now(), m;
    function late() { return performance.now() - start > ms; } // never make the editor feel stuck
    function look() { tightest(page); return measure(page); }
    m = look();
    function apply(c) {
      var el = c.el;
      if (el.__was == null) { el.__was = c.was; undo.push(el); }
      el.textContent = c.keep;
      var full = norm(el.__was), letters = full.length - norm(c.keep).length;
      var old = steps.filter(function (s) { return s.el === el; })[0];
      if (old) old.letters = letters; else steps.push({ el: el, kind: 'shorten', text: full, dish: c.dish, letters: letters, page: pageName(page) });
      m = look();
    }
    // Several lines too many in one column: a single trim can't show progress, so
    // work through the descriptions above the problem, shortest trims first.
    function columnTrims() {
      for (var pass = 0; pass < 3 && !m.fits && !late(); pass++) {
        var spots = m.spots, did = 0;
        wrapped(page).filter(function (c) {
          var b = c.el.getBoundingClientRect();
          return c.main && spots.some(function (x) { return b.left < x.r && b.right > x.l && b.top < x.b; });
        }).sort(function (a, b) { return a.letters - b.letters; }).forEach(function (c) { if (!m.fits && !late()) { apply(c); did++; } });
        if (!did) break;
      }
    }
    // Descriptions first. Names and headings only when no description helps.
    for (var tier = 0; tier < 2; tier++) {
      if (tier === 1 || m.bad > 60) columnTrims();
      for (var round = 0; round < 6 && !m.fits && !late(); round++) {
      var list = wrapped(page).filter(function (c) { return tier === 1 || c.main; }).sort(function (a, b) { return a.letters - b.letters; });
      var good = [], done = null;
      for (var i = 0; i < list.length && !late(); i++) {
        var c = list[i];
        c.el.textContent = c.keep;
        var t = look();
        c.el.textContent = c.was;
        // One description that fixes it alone beats several small trims.
        if (t.fits) { done = c; break; }
        if (t.bad < m.bad - 1) { c.score = (m.bad - t.bad) / (c.letters + 12); good.push(c); }
      }
      if (done) { apply(done); break; }
      if (!good.length) break;
      // Best ones first, one at a time, only as many as it takes.
      good.sort(function (a, b) { return b.score - a.score; });
      for (var g = 0; g < good.length && !m.fits; g++) {
        var before = m.bad;
        good[g].el.textContent = good[g].keep; var after = look(); good[g].el.textContent = good[g].was;
        if (after.fits || after.bad < before - 1) apply(good[g]);
      }
      }
    }
    // Take back any trim that turned out not to be needed.
    if (m.fits) for (var x = steps.length - 1; x >= 0 && steps.length > 1; x--) {
      var st = steps[x], shortText = st.el.textContent;
      st.el.textContent = st.el.__was;
      if (look().fits) steps.splice(x, 1); else st.el.textContent = shortText;
    }
    m = look();
    // Drinks and dessert lists of one-line items: something has to come off.
    for (var k = 0; k < 12 && cards() && !m.fits && !late(); k++) {
      var pick = null;
      [].forEach.call(page.querySelectorAll('[data-list-id]'), function (l) {
        var kids = [].filter.call(l.children, function (e) { return e.getClientRects().length; });
        if (kids.length < 2) return;
        var last = kids[kids.length - 1], h = l.getBoundingClientRect().height;
        last.style.display = 'none';
        var t = look();
        last.style.display = '';
        // Whichever helps most; when they help the same, the longest list.
        if (t.bad < m.bad && (!pick || t.bad < pick.m.bad - 1 || (Math.abs(t.bad - pick.m.bad) <= 1 && h > pick.h))) pick = { l: l, e: last, m: t, h: h };
      });
      if (!pick) break;
      hidden.push(pick.e); pick.e.style.display = 'none'; m = look();
      var id = pick.l.getAttribute('data-list-id'), s = steps.filter(function (x) { return x.kind === 'remove' && x.text === id; })[0];
      if (s) s.count++; else steps.push({ kind: 'remove', text: id, count: 1, page: pageName(page) });
    }
    var solved = m.fits;
    // Everything back exactly as it was, before the screen ever redraws.
    undo.forEach(function (el) { el.textContent = el.__was; delete el.__was; });
    hidden.forEach(function (e) { e.style.display = ''; });
    refit();
    return { solved: solved, steps: steps.map(function (s) { return { kind: s.kind, text: s.text, dish: s.dish, letters: s.letters, count: s.count, page: s.page }; }) };
  }

  // What could be left off so every dish stays as typed? (Chef's choice, never automatic.)
  function leaveOff(keep) {
    var W = window.SienaWeekendSettle, p = pages()[0], out = null;
    if (!p) return null;
    if (W) {
      if (W.room()) return null;
      W.room(true); refit();
      if (measure(p).fits) out = W.off();
      if (!keep || !out) { W.room(false); refit(); }
      return out;
    }
    if (cards() || p.classList.contains('no-weekly') || !p.querySelector('[class*="weekly"]')) return null;
    p.classList.add('no-weekly'); refit();
    if (measure(p).fits) out = ['the \u201cThroughout the Week\u201d section'];
    if (!keep || !out) { p.classList.remove('no-weekly'); refit(); }
    return out;
  }

  function check(withSteps, ms) {
    var out = { fits: true, why: [], lost: [], steps: [], solved: true, pages: [], small: [] };
    pages().forEach(function (p) {
      if (p.classList.contains('shrink-1pt')) out.small.push(pageName(p));
      var m = measure(p);
      if (m.fits) return;
      out.fits = false; out.pages.push(pageName(p));
      m.why.forEach(function (w) { if (out.why.indexOf(w) < 0) out.why.push(w); });
      out.lost = out.lost.concat(m.lost).slice(0, 4);
      if (withSteps) { var s = solve(p, ms || 900); out.steps = out.steps.concat(s.steps); out.solved = out.solved && s.solved; }
    });
    if (!out.fits && withSteps) out.leaveOff = leaveOff();
    var spritz = document.querySelector('.page[data-page-id="spritz"]');
    if (spritz && cards()) out.taglineWraps = cards().validatePage(spritz).worstList === 'spritz-tagline';
    if (window.SienaWeekendSettle) out.off = window.SienaWeekendSettle.off();
    return out;
  }

  // Live preview: tell the editor after every change.
  var timer = null;
  function report() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      document.fonts.ready.then(function () {
        var rep; try { refit(); rep = check(true); } // refit: the first fitting can run before the fonts are in
        catch (e) { return; }
        window.parent.postMessage({ type: 'SIENA_FIT', report: rep }, '*');
      });
    }, 260);
  }
  if (window.parent !== window) {
    window.addEventListener('message', function (e) { if (e.data && /^SIENA_.*_UPDATE$/.test(e.data.type)) { remember(e.data.payload); report(); } });
    window.addEventListener('load', report);
  }
  if (window.SienaFitData) remember(window.SienaFitData);
  return { check: check, leaveOff: leaveOff, remember: remember, refit: refit };
})();
`;

/** Put the check into a preview page. (Print pages get it from withPrintGuard.) */
export function withFitCheck(html: string, data: unknown): string {
  const json = JSON.stringify(data ?? null).replace(/</g, '\\u003c');
  return html.replace('</head>', () => `<script>window.SienaFitData=${json};${FIT_PAGE_JS}</script></head>`);
}

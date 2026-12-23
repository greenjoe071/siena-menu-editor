/**
 * Siena Weekend Specials — Auto-Fit Ladder ("settle") — v2
 * ========================================================
 *
 * When the content would run past the bottom of the 8.5×11 page, this helper
 * sheds non-essential chrome one step at a time until the page fits.
 *
 * SINCE DEC 2026 steps that remove something need Chef's OK first (see VALVES
 * below), and a page that still doesn't fit can't print (src/lib/fit-page.ts).
 *
 * v2 ladder order (owner-approved Oct 2026 — CHANGED from v1):
 *   1. v-days     — drop the "Thursday ◆ Friday ◆ Saturday" line
 *   2. v-tight    — tighten section / dish spacing
 *   3. v-eyebrow  — drop the "Weekend Specials" eyebrow
 *   4. v-weekly   — drop the weekly specials footer (last resort)
 *
 * The eyebrow moved from first-to-go to third because it now reads
 * "Weekend Specials" and carries real meaning.
 *
 * The page is NEVER hard-blocked. If even step 4 doesn't fit (only possible
 * with the 4+4+dessert maximum AND long descriptions), settle() returns
 * fits:false and the editor should show a SOFT warning ("shorten a
 * description or remove a dish") — not block save.
 *
 * WHERE THIS RUNS:
 *   • The preview iframe — call settle() after EVERY render() (debounced).
 *   • The /print page — call settle() before window.print().
 *   • Auto-runs once on load (after document.fonts.ready) if it finds a .page.
 *
 * NOT in the snapshot test — JSDOM has no layout engine. expected-render.html
 * is the PRE-settle DOM (no v-* classes). That is correct.
 *
 * MEASURE AT .page (scrollHeight > clientHeight). Never .menu-body — it is
 * flex:1 and grows to fill, so it never reports overflow.
 *
 * Usage:
 *   SienaWeekendSettle.settle();          // first .page in document
 *   SienaWeekendSettle.settle(pageEl);    // or a specific .page / root
 *   // → { applied: ['v-days'], fits: true }
 *   // → { applied: [...all], fits: false, overflowPx: 37 }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SienaWeekendSettle = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Dec 2026 (Joe): the page may tighten its spacing on its own, but a line or
  // section only drops off when Chef chose that (make_room, set by render.js as
  // data-room="1", or by the button on the print page).
  var VALVES = ['v-tight', 'v-days', 'v-eyebrow', 'v-weekly', 'v-compact'];
  var DROPS = {
    'v-days':    ['.hero .meta', 'the \u201cThursday, Friday, Saturday\u201d line at the top'],
    'v-eyebrow': ['.hero .eyebrow', 'the \u201cWeekend Specials\u201d line at the top'],
    'v-weekly':  ['.weekly-wrap', 'the \u201cThroughout the Week\u201d section']
  };

  /** Read or set Chef's "leave things off to make room" choice. */
  function room(on) {
    var page = resolvePage();
    if (!page) return false;
    if (on === true) page.setAttribute('data-room', '1');
    if (on === false) page.removeAttribute('data-room');
    return page.getAttribute('data-room') === '1';
  }

  /** What is left off right now, in plain words. */
  function off() {
    var page = resolvePage(), out = [];
    if (!page) return out;
    Object.keys(DROPS).forEach(function (v) {
      if (page.classList.contains(v) && page.querySelector(DROPS[v][0])) out.push(DROPS[v][1]);
    });
    return out;
  }

  // The raw-food note must never be clipped by the printer, so a page that
  // carries it also keeps 0.3in clear at the bottom.
  function fits(page) {
    if (page.scrollHeight > page.clientHeight + 2) return false;
    var note = page.querySelector('.raw-note');
    return !note || note.getBoundingClientRect().bottom <= page.getBoundingClientRect().bottom - 28;
  }

  function resolvePage(target) {
    if (target && target.classList && target.classList.contains('page')) return target;
    var doc =
      (target && target.querySelector && target) ||
      (target && target.ownerDocument) ||
      (typeof document !== 'undefined' ? document : null);
    return doc ? doc.querySelector('.page') : null;
  }

  /** Idempotent: clears previously-applied valves first. */
  function settle(target) {
    var page = resolvePage(target);
    if (!page) return null;
    VALVES.forEach(function (v) { page.classList.remove(v); });
    if (fits(page)) return { applied: [], fits: true };
    var applied = [];
    for (var i = 0; i < VALVES.length; i++) {
      var chosen = page.getAttribute('data-room') === '1';
      if (DROPS[VALVES[i]]) {
        if (!chosen || !page.querySelector(DROPS[VALVES[i]][0])) continue;
        if (VALVES[i] === 'v-weekly' && page.classList.contains('no-weekly')) continue; // already off
      }
      if (VALVES[i] === 'v-compact' && !chosen && !page.querySelector('.raw-note')) continue;
      page.classList.add(VALVES[i]);
      applied.push(VALVES[i]);
      if (fits(page)) return { applied: applied, fits: true };
    }
    return { applied: applied, fits: false, overflowPx: Math.round(page.scrollHeight - page.clientHeight) };
  }

  function autorun() {
    if (typeof document === 'undefined') return;
    var run = function () { setTimeout(function () { settle(); }, 60); };
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(run);
    } else if (document.readyState === 'complete') {
      run();
    } else {
      window.addEventListener('load', run);
    }
  }

  autorun();

  return { settle: settle, room: room, off: off, VALVES: VALVES };
});

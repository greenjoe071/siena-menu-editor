// "Throughout the Week" switched off (Dec 2026, Joe picked option B): the
// menu grows to fill the space the section leaves behind.
//
// How it works: render.js puts `no-weekly` on .page. The template's
// .page.no-weekly rules size everything with calc(small + extra * var(--g)),
// where --g runs 0 (normal size) to 1 (full growth). This script picks the
// largest --g that still fits the sheet with some breathing room, so a week
// with long descriptions simply grows less.
//
// Runs in the browser only (needs real layout), in both the preview and the
// print page, after every render (and after Weekend's settle step).
// `--keep-lines: 1` on .page (Weekend) also sizes descriptions with --d, the
// largest value that doesn't push any description onto an extra line.
export const FILL_PAGE_JS = `
var SienaFillPage = (function () {
  var SHEET = 1056, ROOM = 36, STEP = 0.05;
  // Tue-Wed, Left-Aligned Restaurant Weeks and Generic Course (--squeeze: 1): when the text runs
  // long, tighten the spacing just enough (--s, 0 to 1) to fit the sheet.
  function squeeze(p) {
    if (getComputedStyle(p).getPropertyValue('--squeeze').trim() !== '1') return null;
    for (var s = 0; s <= 1.001; s += STEP) {
      p.style.setProperty('--s', s.toFixed(2));
      var was = p.style.height;
      p.style.height = 'auto';
      var h = p.getBoundingClientRect().height;
      p.style.height = was;
      if (h <= SHEET - 24) break;
    }
    if (s === 0) p.style.removeProperty('--s');
    return null;
  }
  function fill() {
    var p = document.querySelector('.page');
    if (!p) return null;
    p.style.flexShrink = '0'; // a window narrower than the sheet must not squash it while we measure
    p.style.removeProperty('--g'); p.style.removeProperty('--d'); p.style.removeProperty('--s');
    if (!p.classList.contains('no-weekly')) return squeeze(p);
    // Already squeezing to fit (Weekend's v-* steps)? Then there is nothing to fill.
    if (/(^| )v-/.test(p.className)) return 0;
    var descs = [].slice.call(p.querySelectorAll('.dish-desc'));
    function lines() {
      return descs.map(function (el) {
        return Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
      });
    }
    function fits() {
      var was = p.style.height;
      p.style.height = 'auto';
      var h = p.getBoundingClientRect().height;
      p.style.height = was;
      return h <= SHEET - ROOM;
    }
    var keep = getComputedStyle(p).getPropertyValue('--keep-lines').trim() === '1';
    var base = keep ? lines() : null, d = 1;
    if (keep) {
      for (; d > 0; d -= STEP) {
        p.style.setProperty('--d', d.toFixed(2));
        if (lines().every(function (n, i) { return n <= base[i]; })) break;
      }
      d = Math.max(0, d);
    }
    for (var g = 1; g > 0; g -= STEP) {
      p.style.setProperty('--g', g.toFixed(2));
      if (keep) p.style.setProperty('--d', Math.min(g, d).toFixed(2));
      if (fits()) return g;
    }
    p.style.removeProperty('--g'); p.style.removeProperty('--d');
    return 0;
  }
  return { fill: fill };
})();
`;

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readMenuBySrc } from '@/lib/drinksdessert-menu-store';
import { renderDrinksDessertMenu } from '@/lib/render-drinksdessert-server';
import { printWarnings, withPrintGuard } from '@/lib/print-warnings';

export const dynamic = 'force-dynamic';

const HANDOFF = join(process.cwd(), 'handoff-drinksdessert');

const ALLOWED_PAGES = ['cocktails', 'spritz', 'spirits', 'liquori'];

// ?src=current (default) | draft | drinksdessert-published-<ts>
// ?sheet=a | b (omit for both) — print one of the two physical sheets.
// ?page=cocktails|spritz|spirits|liquori — print ONE sheet with the chosen
// card duplicated on BOTH halves (cut down the middle for 2 identical
// copies from a single piece of paper). Takes priority over ?sheet if both
// are given.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const src = url.searchParams.get('src');
  const sheetParam = url.searchParams.get('sheet'); // 'a' | 'b' | null
  const pageParamRaw = url.searchParams.get('page');
  const pageParam = pageParamRaw && ALLOWED_PAGES.includes(pageParamRaw) ? pageParamRaw : null;
  const [data, renderSrc, validateSrc, templateSrc] = await Promise.all([
    readMenuBySrc(src),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'validate.js'), 'utf8'),
    readFile(join(HANDOFF, 'template.html'), 'utf8'),
  ]);

  let html = await renderDrinksDessertMenu(data);
  html = html.replace(/<script src="validate\.js"><\/script>/g, '');

  // render.js permanently removes the cocktail note (.remove()) when empty.
  // The server-side render above used whatever was
  // saved at request time; re-rendering the localStorage bridge payload onto
  // that SAME document can't bring a removed element back. Fix: parse a
  // fresh DOM from the raw template before re-rendering, then swap it in —
  // everything downstream (validate, single-page duplication) keeps
  // operating on the same `document` as before, just with correct content.
  const cleanTemplate = templateSrc.replace(/<script src="validate\.js"><\/script>/g, '');
  const safeTemplate = JSON.stringify(cleanTemplate).replace(/<\/script/gi, '<\\/script');

  // Print script: optionally re-render from localStorage (editor draft), apply
  // the sheet print-scope (both / A / B), run the validator so any auto-shrink
  // matches the preview, then print.
  const printScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${validateSrc}
(function () {
  // ?resethelp=1 — one-click way to reset the "first-run print help" counter
  // on this device (e.g. after testing burns through the first-10 count).
  // Does not print; just resets and shows a confirmation.
  if (new URLSearchParams(location.search).get('resethelp')) {
    localStorage.removeItem('siena-drinksdessert-print-help-count');
    document.body.innerHTML = '<div style="font-family:sans-serif;padding:60px 40px;font-size:20px;color:#3a1a06;">Print tip counter reset — the next 10 prints on this device will show the reminder again. You can close this tab.</div>';
    return;
  }
  var raw = localStorage.getItem('siena-drinksdessert-print-data');
  // Query params (set by the editor and the landing page alike) drive the
  // print scope; the old localStorage scope key is only a fallback for any
  // stale/cached link. ?page= (single card) takes priority over ?sheet=.
  var pageParam  = ${JSON.stringify(pageParam)};
  var sheetParam = ${JSON.stringify(sheetParam)};
  var scope = sheetParam || localStorage.getItem('siena-drinksdessert-print-scope') || 'both';
  if (raw) {
    try {
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      (window.SienaDrinksDessertRender).render(fresh, JSON.parse(raw));
      document.body.innerHTML = fresh.body.innerHTML;
    } catch (_) {}
    localStorage.removeItem('siena-drinksdessert-print-data');
    localStorage.removeItem('siena-drinksdessert-print-scope');
  }

  var SHEET_OF    = { cocktails: 'a', spritz: 'a', spirits: 'b', liquori: 'b' };
  var SIBLING_OF  = { cocktails: 'spritz', spritz: 'cocktails', spirits: 'liquori', liquori: 'spirits' };

  // Keep exactly one physical sheet and make sure it never leaves a trailing
  // blank page behind it. .sheet's default page-break-after:always assumes
  // BOTH sheets print; when only one survives, that sheet's own break must
  // be reset to auto — the template's ":last-child" rule only covers the
  // case where Sheet B is the one left standing, not Sheet A.
  function keepOnlySheet(keepId) {
    ['a', 'b'].forEach(function (id) {
      var el = document.querySelector('[data-sheet-id="' + id + '"]');
      if (!el) return;
      if (id === keepId) el.style.pageBreakAfter = 'auto';
      else el.style.display = 'none';
    });
  }

  // First-run print help: for the first 10 prints, show a reminder to set
  // Margins: None and Scale: 100% (full-bleed 8.5x11 otherwise scales to a
  // corner). After 10 prints it just prints automatically.
  var HELP_KEY = 'siena-drinksdessert-print-help-count';
  function doPrint() { setTimeout(function () { window.print(); }, 200); }
  function showHelp(onContinue) {
    var ov = document.createElement('div');
    ov.className = 'dd-print-help-overlay';
    ov.innerHTML =
      '<div class="dd-print-help-card">' +
        '<div class="dd-print-help-title">Before you print</div>' +
        '<p class="dd-print-help-lead">In the print box that opens next, set these two options so the menu fills the whole page:</p>' +
        '<ol class="dd-print-help-steps">' +
          '<li><strong>Margins</strong> &rarr; <strong>None</strong></li>' +
          '<li><strong>Scale</strong> &rarr; <strong>100%</strong> (or "Default")</li>' +
        '</ol>' +
        '<button class="dd-print-help-btn" type="button">Got it &mdash; open print</button>' +
        '<div class="dd-print-help-foot">This tip shows the first few times only.</div>' +
      '</div>';
    document.body.appendChild(ov);
    ov.querySelector('.dd-print-help-btn').addEventListener('click', function () {
      ov.parentNode && ov.parentNode.removeChild(ov);
      onContinue();
    });
  }

  var V = window.SienaDrinksDessertValidate;
  document.fonts.ready.then(function () {
    V.waitForLayout(document).then(function () {
      V.validate(document); // applies shrink-1pt where needed, matching the preview

      if (pageParam) {
        // Duplicate the chosen card onto its sibling slot (same sheet) so
        // one sheet prints two identical copies, side by side — cloned
        // AFTER validate so it inherits any shrink-1pt already applied.
        var targetPage  = document.querySelector('[data-page-id="' + pageParam + '"]');
        var siblingPage = document.querySelector('[data-page-id="' + SIBLING_OF[pageParam] + '"]');
        if (targetPage && siblingPage) {
          var clone = targetPage.cloneNode(true);
          siblingPage.parentNode.replaceChild(clone, siblingPage);
        }
        keepOnlySheet(SHEET_OF[pageParam]);
      } else if (scope === 'a') {
        keepOnlySheet('a');
      } else if (scope === 'b') {
        keepOnlySheet('b');
      }

      var n = parseInt(localStorage.getItem(HELP_KEY) || '0', 10);
      if (isNaN(n)) n = 0;
      if (n < 10) {
        showHelp(function () { localStorage.setItem(HELP_KEY, String(n + 1)); doPrint(); });
      } else {
        doPrint();
      }
    });
  });
})();
</script>
<style>
  .dd-print-help-overlay {
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(26, 26, 20, 0.55);
    display: flex; align-items: center; justify-content: center;
    font-family: 'Montserrat', system-ui, sans-serif;
  }
  .dd-print-help-card {
    background: #fff; max-width: 380px; width: calc(100% - 40px);
    border-radius: 14px; padding: 26px 26px 20px;
    box-shadow: 0 12px 40px rgba(0,0,0,0.3); text-align: left;
  }
  .dd-print-help-title { font-size: 19px; font-weight: 800; color: #1a3a5c; margin-bottom: 8px; }
  .dd-print-help-lead { font-size: 14px; color: #4a4438; line-height: 1.5; margin-bottom: 12px; }
  .dd-print-help-steps { font-size: 15px; color: #1e1a14; line-height: 1.7; margin: 0 0 18px 20px; }
  .dd-print-help-btn {
    display: block; width: 100%; background: #b8962a; color: #fff;
    font-size: 15px; font-weight: 700; border: none; border-radius: 10px;
    padding: 12px; cursor: pointer;
  }
  .dd-print-help-btn:hover { background: #9a7a20; }
  .dd-print-help-foot { font-size: 11px; color: #8a8474; text-align: center; margin-top: 10px; }
  @media print { .dd-print-help-overlay { display: none !important; } }
</style>`;

  // Function replacer: `$` sequences in the injected JS ("'$' + it.price") must
  // be inserted literally, not interpreted as String.replace patterns.
  html = html.replace('</body>', () => printScript + '\n</body>');

  // Pre-print warnings (missing titles / prices) — see print-warnings.ts
  html = withPrintGuard(html, request.url, printWarnings('drinksdessert', data), { menu: 'drinksdessert', data, home: '/drinksdessert' });

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

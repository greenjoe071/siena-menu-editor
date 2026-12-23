import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderWeekendMenu } from '@/lib/render-weekend-server';
import { printWarnings, withPrintGuard } from '@/lib/print-warnings';
import { FILL_PAGE_JS } from '@/lib/fill-page';
import { withFitCheck } from '@/lib/fit-page';
import type { WeekendMenuData } from '@/lib/weekend-schema';

// Preview + print pages for the two menus that share the Weekend design:
// Weekend Specials and Generic Chef's Specials (Dec 2026). Same template,
// render.js, settle.js and fill step; each menu has its own saved data.

export interface WeekendPageConfig {
  readMenuBySrc: (src: string | null) => Promise<WeekendMenuData>;
  adaptTemplate: (template: string) => string;
  printKey: string;   // localStorage key the editor's Print button writes
  home: string;       // the menu's own page, e.g. /weekend
}

const HANDOFF = join(process.cwd(), 'handoff-weekend');

export function makeWeekendPreview(cfg: WeekendPageConfig) {
  return async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get('src');
  const [data, rawTemplate, renderSrc, settleSrc] = await Promise.all([
    cfg.readMenuBySrc(src),
    readFile(join(HANDOFF, 'template.html'), 'utf8'),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'settle.js'), 'utf8'),
  ]);

  let html = await renderWeekendMenu(data, cfg.adaptTemplate);

  // Inject raw template as a JS string so the message handler can re-render
  // from a fresh DOM on every postMessage. Required because render.js calls
  // section.remove() when dessert is null — once removed from a live DOM,
  // that element can't be re-added by a later render() call.
  //
  // settle.js (SienaWeekendSettle) runs after every render to tighten the
  // page, and to leave things off only when Chef chose that (make_room).
  // It auto-runs once on load via its own autorun(); we also call it after
  // each postMessage update.
  // The template contains <script src="settle.js"></script>. Embedding it
  // raw inside a <script> block would cause the browser's HTML parser to
  // terminate the outer script early. Escape the closing tag so the parser
  // ignores it while JS still produces the correct string at runtime.
  const safeTemplate = JSON.stringify(cfg.adaptTemplate(rawTemplate)).replace(/<\/script/gi, '<\\/script');

  const liveScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${settleSrc}
${FILL_PAGE_JS}
var _R = window.SienaWeekendRender;
var _S = window.SienaWeekendSettle;
document.fonts.ready.then(function() { _S.settle(); SienaFillPage.fill(); });
window.addEventListener('message', function(e) {
  if (e.data && e.data.type === 'SIENA_WEEKEND_UPDATE') {
    try {
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      _R.render(fresh, e.data.payload);
      document.body.innerHTML = fresh.body.innerHTML;
      // Settle after the browser has laid out the new content.
      // Fonts are already loaded after the first render so no need to wait
      // for fonts.ready again — a short delay is enough.
      setTimeout(function() { _S.settle(); SienaFillPage.fill(); }, 30);
    } catch(err) { console.warn('Weekend render error', err); }
  }
});
</script>`;

  // Function replacer: `$` sequences in the injected JS must never be read as
  // String.replace patterns ($', $&…) — that silently corrupts the script.
  html = html.replace('</body>', () => liveScript + '\n</body>');
  html = withFitCheck(html, data);

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  };
}

export function makeWeekendPrint(cfg: WeekendPageConfig) {
  return async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get('src');
  const [data, renderSrc, settleSrc, templateSrc] = await Promise.all([
    cfg.readMenuBySrc(src),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'settle.js'), 'utf8'),
    readFile(join(HANDOFF, 'template.html'), 'utf8'),
  ]);

  let html = await renderWeekendMenu(data, cfg.adaptTemplate);

  // render.js permanently removes the dessert section (section.remove())
  // when data.dessert is absent. The server-side render above ran with
  // whatever was saved at request time — if the chef just added a dessert
  // and printed before the debounced autosave landed, that render already
  // stripped the section from THIS document. Re-rendering the localStorage
  // bridge payload straight onto that same document can never bring it
  // back. Fix: parse a fresh DOM from the raw template before re-rendering,
  // same pattern as weekend-preview/route.ts.
  const safeTemplate = JSON.stringify(cfg.adaptTemplate(templateSrc)).replace(/<\/script/gi, '<\\/script');

  const printScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${settleSrc}
${FILL_PAGE_JS}
(function() {
  var raw = localStorage.getItem('${cfg.printKey}');
  if (raw) {
    try {
      var payload = JSON.parse(raw);
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      (window.SienaWeekendRender || SienaWeekendRender).render(fresh, payload);
      document.body.innerHTML = fresh.body.innerHTML;
    } catch(_) {}
    localStorage.removeItem('${cfg.printKey}');
  }
  document.fonts.ready.then(function() {
    // Settle the page BEFORE printing so the auto-fit ladder removes
    // any chrome that won't fit, then open the print dialog.
    (window.SienaWeekendSettle || SienaWeekendSettle).settle();
    SienaFillPage.fill();
    setTimeout(function() { window.print(); }, 500);
  });
})();
</script>`;

  // Function replacer — see weekend-preview/route.ts.
  html = html.replace('</body>', () => printScript + '\n</body>');

  // Pre-print warnings (missing titles / prices) — see print-warnings.ts
  html = withPrintGuard(html, request.url, printWarnings('weekend', data), { menu: 'weekend', data, home: cfg.home });

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  };
}

/** Weekend prints the template as designed. */
export const WEEKEND_TEMPLATE = (t: string) => t;

/**
 * Generic Chef's Specials: same page, minus the "Weekend Specials" line above
 * the title and the Thursday / Friday / Saturday line under it (Joe, Dec 2026).
 */
export function chefSpecialsTemplate(t: string): string {
  const out = t
    .replace(/[ \t]*<div class="eyebrow">Weekend Specials<\/div>\r?\n/, '')
    .replace(/[ \t]*<div class="meta">Thursday[^\n]*<\/div>\r?\n/, '')
    .replace(/<title>[^<]*<\/title>/, '<title>Siena Ristorante — Chef’s Specials</title>');
  if (/<div class="(eyebrow|meta)">/.test(out)) throw new Error('Chef Specials: the Weekend title block changed — update chefSpecialsTemplate()');
  return out;
}

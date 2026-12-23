import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readMenuBySrc } from '@/lib/arw-menu-store';
import { renderArwMenu, isArwStyle } from '@/lib/render-arw-server';
import { printWarnings, withPrintGuard } from '@/lib/print-warnings';
import { FILL_PAGE_JS } from '@/lib/fill-page';

export const dynamic = 'force-dynamic';

const HANDOFF = join(process.cwd(), 'handoff-arw');

// ?style=classic (default) | left-aligned
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const styleParam = params.get('style');
  const style = isArwStyle(styleParam) ? styleParam : 'classic';

  const [data, renderSrc, validateSrc, templateSrc] = await Promise.all([
    readMenuBySrc(params.get('src')),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'validate.js'), 'utf8'),
    readFile(join(HANDOFF, style === 'classic' ? 'template.html' : 'template-left-aligned.html'), 'utf8'),
  ]);

  let html = await renderArwMenu(data, style);

  // Parse a fresh DOM from the raw template before applying the localStorage
  // payload, then swap it in — the same defensively-correct pattern used by
  // every print route on this project.
  const safeTemplate = JSON.stringify(templateSrc).replace(/<\/script/gi, '<\\/script');

  const printScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${validateSrc}
${FILL_PAGE_JS}
(function () {
  var raw = localStorage.getItem('siena-arw-print-data');
  if (raw) {
    try {
      var payload = JSON.parse(raw);
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      (window.SienaARWRender || SienaARWRender).render(fresh, payload);
      document.body.innerHTML = fresh.body.innerHTML;
    } catch (_) {}
    localStorage.removeItem('siena-arw-print-data');
  }
  var V = window.SienaARWValidate || SienaARWValidate;
  // The menu was just swapped in, so lay it out once: that starts the font
  // downloads fonts.ready then waits for. Measuring any earlier uses stand-in
  // fonts and tightens Left-Aligned too much. fill() starts over each time, so
  // running it again right before printing is safe.
  document.body.getBoundingClientRect();
  document.fonts.ready.then(function () {
    V.waitForLayout(document).then(function () {
      SienaFillPage.fill();
      setTimeout(function () { SienaFillPage.fill(); window.print(); }, 200);
    });
  });
})();
</script>`;

  html = html.replace('</body>', () => printScript + '\n</body>');

  // Pre-print warnings (missing titles / prices) — see print-warnings.ts
  html = withPrintGuard(html, request.url, printWarnings('arw', data), { menu: 'arw', data, home: '/arw', query: `?style=${style}` });

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readMenuBySrc } from '@/lib/coursemenu-menu-store';
import { renderCourseMenu, COURSEMENU_HANDOFF } from '@/lib/render-coursemenu-server';
import { printWarnings, withPrintGuard } from '@/lib/print-warnings';
import { FILL_PAGE_JS } from '@/lib/fill-page';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get('src');
  const [data, renderSrc, templateSrc] = await Promise.all([
    readMenuBySrc(src),
    readFile(join(COURSEMENU_HANDOFF, 'render.js'), 'utf8'),
    readFile(join(COURSEMENU_HANDOFF, 'template.html'), 'utf8'),
  ]);

  let html = await renderCourseMenu(data);

  // The editor hands over its latest (possibly unsaved) data via localStorage;
  // render it into a fresh template since render.js removes nodes.
  const safeTemplate = JSON.stringify(templateSrc).replace(/<\/script/gi, '<\\/script');

  const printScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${FILL_PAGE_JS}
(function() {
  var raw = localStorage.getItem('siena-coursemenu-print-data');
  if (raw) {
    try {
      var payload = JSON.parse(raw);
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      SienaCourseMenuRender.render(fresh, payload);
      document.body.innerHTML = fresh.body.innerHTML;
    } catch(_) {}
    localStorage.removeItem('siena-coursemenu-print-data');
  }
  document.body.getBoundingClientRect(); // lay the new page out so its fonts start loading
  document.fonts.ready.then(function() {
    setTimeout(function() { SienaFillPage.fill(); window.print(); }, 500);
  });
})();
</script>`;

  html = html.replace('</body>', () => printScript + '\n</body>');

  // Pre-print warnings (missing titles / prices) — see print-warnings.ts
  html = withPrintGuard(html, request.url, printWarnings('coursemenu', data), { menu: 'coursemenu', data, home: '/coursemenu' });

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

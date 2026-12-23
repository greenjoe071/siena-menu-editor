import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readMenuBySrc } from '@/lib/monday-menu-store';
import { renderMondayMenu } from '@/lib/render-monday-server';
import { FILL_PAGE_JS } from '@/lib/fill-page';

export const dynamic = 'force-dynamic';

const HANDOFF = join(process.cwd(), 'handoff-monday');

export async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get('src');
  const [data, renderSrc, templateSrc] = await Promise.all([
    readMenuBySrc(src),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'template.html'), 'utf8'),
  ]);

  let html = await renderMondayMenu(data);

  // Keep the sheet at full width when the preview pane is narrower than it
  // (preview only - print is untouched).
  html = html.replace('</head>', '<style>@media screen{.page{flex-shrink:0}}</style></head>');

  // Inject render.js + postMessage listener so the editor can push updated
  // JSON directly into the iframe without a full reload. Each update renders a
  // fresh copy of the template: render.js removes the add-on line when it's
  // off, and only a fresh copy can bring it back.
  const safeTemplate = JSON.stringify(templateSrc).replace(/<\/script/gi, '<\\/script');
  const liveScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${FILL_PAGE_JS}
// Page-fit report for the editor's "too long for the page" pop-up. Counts as
// too long once the footer is within 0.3in of the paper's edge (printers can't
// print there). "worst" = the tallest part someone can shorten.
function _mondayFit() {
  document.fonts.ready.then(function() {
    SienaFillPage.fill();
    var page = document.querySelector('.page'), foot = document.querySelector('.footnotes');
    if (!page || !foot) return;
    var room = page.getBoundingClientRect().bottom - foot.getBoundingClientRect().bottom;
    var worst = null, worstH = 0;
    document.querySelectorAll('.course[data-section-id], .weekly-grid').forEach(function(el) {
      if (!el.children.length) return;
      var top = Infinity, bottom = -Infinity;
      [].forEach.call(el.children, function(k) {
        var r = k.getBoundingClientRect(); top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
      });
      if (bottom - top > worstH) { worstH = bottom - top; worst = el.getAttribute('data-section-id') || 'weekly'; }
    });
    window.parent.postMessage({ type: 'SIENA_MONDAY_FIT', report: { fits: room >= 0.3 * 96, room: Math.round(room), worst: worst } }, '*');
  });
}
_mondayFit();
window.addEventListener('message', function(e) {
  if (e.data && e.data.type === 'SIENA_MONDAY_UPDATE') {
    try {
      var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
      (window.SienaMondayRender || SienaMondayRender).render(fresh, e.data.payload);
      var y = window.scrollY;
      document.body.innerHTML = fresh.body.innerHTML;
      _mondayFit();
      window.scrollTo(0, y);
    } catch(_) {}
  }
});
</script>`;

  html = html.replace('</body>', () => liveScript + '\n</body>');

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readMenuBySrc } from '@/lib/happyhour-menu-store';
import { renderHappyhourMenu } from '@/lib/render-happyhour-server';
import { withFitCheck } from '@/lib/fit-page';

export const dynamic = 'force-dynamic';

const HANDOFF = join(process.cwd(), 'handoff-happyhour');

export async function GET(request: Request) {
  const src = new URL(request.url).searchParams.get('src');
  const [data, renderSrc, templateSrc] = await Promise.all([
    readMenuBySrc(src),
    readFile(join(HANDOFF, 'render.js'), 'utf8'),
    readFile(join(HANDOFF, 'template.html'), 'utf8'),
  ]);

  let html = await renderHappyhourMenu(data);

  // Each update renders a fresh copy of the template, exactly like the print
  // page: render.js removes parts that are blank (a cocktail's "+ floater"
  // line), and only a fresh copy can bring them back. The page-fit report comes
  // from the shared check (src/lib/fit-page.ts).
  const safeTemplate = JSON.stringify(templateSrc).replace(/<\/script/gi, '<\\/script');
  const liveScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
window.addEventListener('message', function(e) {
  if (!e.data || e.data.type !== 'SIENA_HAPPYHOUR_UPDATE') return;
  try {
    var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
    (window.SienaHappyhourRender || SienaHappyhourRender).render(fresh, e.data.payload);
    var y = window.scrollY;
    document.body.innerHTML = fresh.body.innerHTML;
    window.scrollTo(0, y);
  } catch(err) { console.warn('Happy Hour render error', err); }
});
</script>`;

  html = html.replace('</body>', () => liveScript + '\n</body>');

  html = withFitCheck(html, data);

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

import { readMenuBySrc } from '@/lib/tueswed-menu-store';
import { loadTuewedPackage, renderTuewedMenu } from '@/lib/render-tueswed-server';
import { printWarnings, withPrintGuard } from '@/lib/print-warnings';
import { FILL_PAGE_JS } from '@/lib/fill-page';
import type { TuewedMenuData } from '@/lib/tueswed-schema';

export const dynamic = 'force-dynamic';

// ?src=current (default) | draft | published-<ts>
// ?pkg=v3 forces the v3 package (the editor always edits in v3, even while
// the saved copy it opened is still an older v2 menu).
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const data = await readMenuBySrc(params.get('src'));
  const forceV3 = params.get('pkg') === 'v3' && !data.special;
  const pkgData = (forceV3 ? { ...data, special: { label: '', title: '', price: '', desc: '' } } : data) as TuewedMenuData;
  const { template: templateSrc, renderSrc, validateSrc } = await loadTuewedPackage(pkgData);

  let html = await renderTuewedMenu(pkgData);

  // The template's screen body is a flex row, so in a preview pane narrower
  // than 8.5in the .page would SHRINK and the fit check would report false
  // overflow (same gotcha as Private Dining / Generic). Keep the page at full
  // width in the preview only — print is untouched.
  html = html.replace('</head>', '<style>@media screen{.page{flex-shrink:0}}</style></head>');

  // render.js removes optional nodes (add-on, empty description lines) when
  // their data is empty, so every live update re-renders a FRESH copy of the
  // template and swaps it in — a field filled back in must come back.
  const safeTemplate = JSON.stringify(templateSrc).replace(/<\/script/gi, '<\\/script');

  // The green Print button is for the preview opened on its own. Its CSS must
  // live in <head>: live updates replace <body>, and without the CSS the
  // button fell into the layout as a squished column beside the menu. Inside
  // the editor it's hidden — the editor has its own Print Menu button.
  html = html.replace('</head>', () => `<script>if (window.top !== window) document.documentElement.classList.add('in-editor');</script>
<style>
  .preview-print-btn {
    position: fixed;
    bottom: 28px;
    right: 28px;
    background: #059669;
    color: #fff;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 15px;
    font-weight: 700;
    padding: 13px 26px;
    border: none;
    border-radius: 10px;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(5,150,105,0.45);
    transition: background 0.15s, transform 0.1s;
    z-index: 999;
  }
  .preview-print-btn:hover { background: #047857; transform: translateY(-1px); }
  .preview-print-btn:active { transform: translateY(0); }
  @media print { .preview-print-btn { display: none; } }
  .in-editor .preview-print-btn { display: none; }
</style>
</head>`);

  const liveScript = `<script>
var _tpl = ${safeTemplate};
${renderSrc}
${validateSrc}
${FILL_PAGE_JS}
var _tuewedValidateTimer = null;

function _tuewedRunValidate() {
  var Validate = window.SienaTuewedValidate || SienaTuewedValidate;
  Validate.waitForLayout(document).then(function() {
    SienaFillPage.fill();
    var report = Validate.validate(document);
    window.parent.postMessage({ type: 'SIENA_TUESWED_VALIDATE_RESULT', report: report }, '*');
  });
}

function _tuewedApplyUpdate(payload) {
  var fresh = (new DOMParser()).parseFromString(_tpl, 'text/html');
  (window.SienaTuewedRender || SienaTuewedRender).render(fresh, payload);
  var y = window.scrollY;
  var btn = document.querySelector('.preview-print-btn');
  document.body.innerHTML = fresh.body.innerHTML;
  if (btn) document.body.appendChild(btn);
  SienaFillPage.fill();
  window.scrollTo(0, y);
}

window.addEventListener('message', function(e) {
  if (e.data && e.data.type === 'SIENA_TUESWED_UPDATE') {
    try {
      _tuewedApplyUpdate(e.data.payload);
      clearTimeout(_tuewedValidateTimer);
      _tuewedValidateTimer = setTimeout(_tuewedRunValidate, 120);
    } catch(err) { console.warn('render error', err); }
  }
});
// Run initial validation after fonts ready
document.fonts.ready.then(function() { _tuewedRunValidate(); });
</script>
<button class="preview-print-btn" onclick="window.print()">🖨 Print Menu</button>`;

  // Function replacer: `$` in the injected JS must be inserted literally.
  html = html.replace('</body>', () => liveScript + '\n</body>');

  // Pre-print warnings (missing titles / prices) — see print-warnings.ts
  html = withPrintGuard(html, request.url, printWarnings('tueswed', data), { menu: 'tueswed', data, home: '/tueswed' });

  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

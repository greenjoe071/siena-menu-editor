/**
 * Siena Happy Hour Renderer — v2 (layout-budget model)
 *
 * JSON → HTML hydrator. Mutates the template DOM in place. Does NOT
 * regenerate structure or CSS. If this file changes, the snapshot
 * test must still pass.
 *
 * Usage (browser):
 *   const doc = new DOMParser().parseFromString(templateHtml, 'text/html');
 *   SienaHappyhourRender.render(doc, menuData);
 *
 * Usage (node, for tests):
 *   const { JSDOM } = require('jsdom');
 *   const dom = new JSDOM(templateHtml, { runScripts: 'dangerously' });
 *   new dom.window.Function(renderSrc)();
 *   dom.window.SienaHappyhourRender.render(dom.window.document, menuData);
 *
 * Data shape — see menu-data.json:
 *
 *   {
 *     "hh_specials":  [ { "id": "hh-1", "price": "$4",  "label": "Bud Light\nMiller Lite" }, ... 5 ],
 *     "small_plates": [ { "id": "sp-1", "name": "...",  "price": "$6",  "desc": "..." }, ... 10 ],
 *     "cocktails":    [ { "id": "ck-1", "name": "...",  "hh_price": "$10", "reg_price": "$13",
 *                         "desc": "...", "floater": "" }, ... 8 ],
 *     "wines":        [ { "id": "wn-1", "name": "...",  "glass_price": "10", "bottle_price": "40" }, ... 8 ],
 *     "beers":        [ { "id": "br-1", "name": "...",  "price": "6.50" }, ... 10 ],
 *     "promo":        { "eyebrow": "Tuesday Nights at the Bar",
 *                       "headline": "$10 Signature Cocktails" }
 *   }
 *
 * IMPORTANT — v2 model changes from v1:
 *   - Prices are stored as the user sees them (including $ where shown).
 *     "$" is NOT applied by the renderer.
 *   - HH strip labels support newlines (`\n`) which render as <br>.
 *     This is the ONLY way to get a two-line label like "Bud Light /
 *     Miller Lite" — split on \n in your data.
 *   - Cocktail floater is a SINGLE plain-text string (not text+price).
 *     The leading "+" is template chrome. Empty → row removed.
 *   - Promo headline auto-detects EVERY "$XX" or "$XX.XX" token
 *     anywhere in the string and wraps each in <span class="price">
 *     for the gold accent (not just a leading one — e.g. "$5 House
 *     Wines and $10 Premium Wines" gets both prices accented). Pure
 *     text elsewhere renders without the accent. The editor types one
 *     plain string and the visual styling is applied here.
 *   - No per-field character caps in the data model. Validation is
 *     done by `validate.js` against the rendered page height.
 *
 * Cardinality is FIXED per section (5/10/8/8/10). Slots are matched
 * by `id`, so reordering the array has no effect on the printed output.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SienaHappyhourRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isFilled(v) {
    return v != null && String(v).trim() !== '';
  }

  function setText(doc, textId, value) {
    const els = doc.querySelectorAll('[data-text-id="' + textId + '"]');
    for (const el of els) {
      el.textContent = String(value);
    }
  }

  // Set content on a `data-html-id` slot, building DOM nodes rather
  // than assigning innerHTML — this prevents HTML injection from
  // user-supplied text while still allowing newlines (→ <br>) for
  // labels.
  function setLabelLines(doc, htmlId, value) {
    const el = doc.querySelector('[data-html-id="' + htmlId + '"]');
    if (!el) return;
    // Clear
    while (el.firstChild) el.removeChild(el.firstChild);
    const lines = String(value).split('\n');
    lines.forEach((line, i) => {
      if (i > 0) el.appendChild(doc.createElement('br'));
      el.appendChild(doc.createTextNode(line));
    });
  }

  // Promo headline: auto-detect every "$XX" or "$XX.XX" token anywhere
  // in the string and wrap each one in <span class="price"> for the
  // gold accent. Everything between/around tokens is plain text.
  function setPromoHeadline(doc, value) {
    const el = doc.querySelector('[data-html-id="promo-headline"]');
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);

    const str = String(value);
    const re = /\$\d+(?:\.\d+)?/g;
    let lastIndex = 0;
    let m;
    let any = false;
    while ((m = re.exec(str)) !== null) {
      any = true;
      if (m.index > lastIndex) el.appendChild(doc.createTextNode(str.slice(lastIndex, m.index)));
      const priceSpan = doc.createElement('span');
      priceSpan.className = 'price';
      priceSpan.textContent = m[0];
      el.appendChild(priceSpan);
      lastIndex = re.lastIndex;
    }
    if (lastIndex < str.length) el.appendChild(doc.createTextNode(str.slice(lastIndex)));
    if (!any) el.appendChild(doc.createTextNode(str));
  }

  // Same wording as the Dinner menu. Prints only when a dish has raw: true.
  var RAW_WARNING = '* Consuming raw or undercooked beef, poultry, or seafood may increase your risk of foodborne illness, especially if you have certain medical conditions.';

  // Raw / undercooked: * right after the dish name.
  function addStar(doc, textId, item) {
    if (!item || !item.raw || !String(item.name || '').trim() || /\*\s*$/.test(item.name)) return;
    var el = doc.querySelector('[data-text-id="' + textId + '"]');
    if (!el) return;
    el.textContent = String(item.name).trim();
    var star = doc.createElement('span');
    star.className = 'raw-star';
    star.textContent = '*';
    el.appendChild(star);
  }

  // One note at the bottom when any dish is marked. The live preview renders
  // onto the same page again and again, so the old note always goes first.
  function renderRawNote(doc, data, items) {
    var old = doc.querySelector('.raw-note');
    if (old) old.remove();
    if (!items.some(function (d) { return d && d.raw && String(d.name || '').trim(); })) return;
    var note = doc.createElement('div');
    note.className = 'raw-note';
    note.textContent = String(data.raw_warning || '').trim() || RAW_WARNING;
    var policy = doc.querySelector('.footer .policy');
    if (policy) policy.parentNode.insertBefore(note, policy.nextSibling);
  }

  // ── item renderers ────────────────────────────────────────────────

  function renderHhSpecial(doc, item) {
    if (!item || !item.id) return;
    setText(doc, item.id + '-price', isFilled(item.price) ? item.price : '');
    setLabelLines(doc, item.id + '-label', isFilled(item.label) ? item.label : '');
  }

  function renderSmallPlate(doc, item) {
    if (!item || !item.id) return;
    setText(doc, item.id + '-name',  isFilled(item.name)  ? item.name  : '');
    setText(doc, item.id + '-price', isFilled(item.price) ? item.price : '');
    setText(doc, item.id + '-desc',  isFilled(item.desc)  ? item.desc  : '');
    addStar(doc, item.id + '-name', item);
  }

  function renderBeer(doc, item) {
    if (!item || !item.id) return;
    setText(doc, item.id + '-name',  isFilled(item.name)  ? item.name  : '');
    setText(doc, item.id + '-price', isFilled(item.price) ? item.price : '');
  }

  function renderCocktail(doc, item) {
    if (!item || !item.id) return;
    setText(doc, item.id + '-name',      isFilled(item.name)      ? item.name      : '');
    setText(doc, item.id + '-hh-price',  isFilled(item.hh_price)  ? item.hh_price  : '');
    setText(doc, item.id + '-reg-price', isFilled(item.reg_price) ? item.reg_price : '');
    setText(doc, item.id + '-desc',      isFilled(item.desc)      ? item.desc      : '');

    const floater = doc.querySelector('[data-floater-for="' + item.id + '"]');
    if (!floater) return;
    if (!isFilled(item.floater)) {
      floater.remove();
      return;
    }
    setText(doc, item.id + '-floater', item.floater);
  }

  function renderWine(doc, item) {
    if (!item || !item.id) return;
    setText(doc, item.id + '-name',         isFilled(item.name)         ? item.name         : '');
    setText(doc, item.id + '-glass-price',  isFilled(item.glass_price)  ? item.glass_price  : '');
    setText(doc, item.id + '-bottle-price', isFilled(item.bottle_price) ? item.bottle_price : '');
  }

  function renderPromo(doc, promo) {
    if (!promo) return;
    setText(doc, 'promo-eyebrow', isFilled(promo.eyebrow) ? promo.eyebrow : '');
    setPromoHeadline(doc, isFilled(promo.headline) ? promo.headline : '');
    // Both lines blank: take the whole box off, gold lines included.
    const box = doc.querySelector('[data-promo]');
    if (box) box.style.display = isFilled(promo.eyebrow) || isFilled(promo.headline) ? '' : 'none';
  }

  function renderEach(doc, list, renderer) {
    if (!Array.isArray(list)) return;
    for (const item of list) renderer(doc, item);
  }

  function render(doc, data) {
    if (!data) return;
    renderEach(doc, data.hh_specials,  renderHhSpecial);
    renderEach(doc, data.small_plates, renderSmallPlate);
    renderEach(doc, data.cocktails,    renderCocktail);
    renderEach(doc, data.wines,        renderWine);
    renderEach(doc, data.beers,        renderBeer);
    renderPromo(doc, data.promo);
    renderRawNote(doc, data, data.small_plates || []);
  }

  return { render };
});

/**
 * SienaARWRender — UMD renderer for the Austin Restaurant Weeks $50 Dinner Menu.
 * SienaARWRender.render(document, data) — mutates the document in place.
 * Works identically against template.html (Two-Column Classic) and
 * template-left-aligned.html (Left-Aligned) — both share the same data-* hooks,
 * so one dataset renders into whichever style the manager picked.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SienaARWRender = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {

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
    var foot = doc.querySelector('.footnote');
    if (foot) foot.parentNode.insertBefore(note, foot.nextSibling);
  }

  function setText(doc, id, value) {
    var el = doc.querySelector('[data-text-id="' + id + '"]');
    if (el) el.textContent = value || '';
  }

  // Groups an element's rendered words into visual lines via per-word Range
  // measurement (same technique as validate.js's countLines, one level more
  // granular). Requires real layout — under JSDOM getClientRects() returns
  // nothing useful, so this safely no-ops there (see BUILD-SPEC §9).
  function wordLineGroups(el) {
    var textNode = el.firstChild;
    if (!textNode || textNode.nodeType !== 3) return [];
    var doc = el.ownerDocument;
    var text = textNode.textContent;
    var re = /\S+/g;
    var groups = [];
    var m;
    try {
      while ((m = re.exec(text))) {
        var range = doc.createRange();
        range.setStart(textNode, m.index);
        range.setEnd(textNode, m.index + m[0].length);
        var rects = range.getClientRects();
        if (!rects.length) continue;
        var top = rects[0].top;
        if (top === 0 && rects[0].width === 0) continue;
        var last = groups[groups.length - 1];
        if (last && Math.abs(last.top - top) < 1) {
          last.count++;
        } else {
          groups.push({ top: top, count: 1 });
        }
      }
    } catch (e) {
      // No real layout engine available (e.g. JSDOM's Range.getClientRects is
      // not implemented and throws) — skip the orphan-line fix rather than
      // crashing render(). It's a browser-layout-dependent nice-to-have, not
      // core DOM mutation, so a silent no-op here is the correct fallback.
      return [];
    }
    return groups;
  }

  // Prevents an orphaned 1-2 word wrapped line: if the field wraps and the
  // last visual line has fewer than minWords, glues that many trailing words
  // together with U+00A0 so they move as one unit. Guarantees >= minWords on
  // a wrapped line; in narrow columns a whole extra word from above may also
  // ride down with the glued group (more than minWords is possible, fewer never is).
  // Idempotent: always starts from the field's plain-space text.
  function fixOrphans(doc, id, minWords) {
    minWords = minWords || 3;
    var el = doc.querySelector('[data-text-id="' + id + '"]');
    if (!el) return;
    var text = el.textContent;
    if (!text) return;
    var words = text.trim().split(/ +/);
    if (words.length <= minWords) return;
    var groups = wordLineGroups(el);
    if (groups.length < 2) return; // single line (or unmeasurable) — nothing to fix
    var lastCount = groups[groups.length - 1].count;
    if (lastCount >= minWords) return;

    // Try the SMALLEST glue size first (2 words, then 3, up to minWords)
    // rather than always gluing exactly minWords -- gluing more words than
    // necessary widens the unbreakable unit and can drag an extra word down
    // from the line above it, overshooting past minWords for no reason.
    // This is what happened on Casarecce della Nonna's description
    // (reported by Joe, fixed 2026-08-21) -- do not revert to a single glue.
    for (var glueSize = 2; glueSize <= minWords; glueSize++) {
      var glueStart = words.length - glueSize;
      if (glueStart < 0) break;
      var head = words.slice(0, glueStart).join(' ');
      var tail = words.slice(glueStart).join('\u00A0');
      el.textContent = (head ? head + ' ' : '') + tail;
      var newGroups = wordLineGroups(el);
      if (newGroups.length < 2) return; // now fits on one line entirely
      if (newGroups[newGroups.length - 1].count >= minWords) return; // smallest sufficient glue found
    }
    // Nothing smaller worked -- fall back to the full minWords glue.
    var fallbackStart = words.length - minWords;
    var fallbackHead = words.slice(0, fallbackStart).join(' ');
    var fallbackTail = words.slice(fallbackStart).join('\u00A0');
    el.textContent = (fallbackHead ? fallbackHead + ' ' : '') + fallbackTail;
  }

  function fillItems(doc, courseData, ids) {
    var items = (courseData && courseData.items) || [];
    var byId = {};
    items.forEach(function (it) { byId[it.id] = it; });
    ids.forEach(function (id) {
      var d = byId[id] || {};
      setText(doc, id + '-name', d.name);
      addStar(doc, id + '-name', d);
      setText(doc, id + '-desc', d.desc);
      fixOrphans(doc, id + '-desc', 3);
      var upWrap = doc.querySelector('[data-upcharge-wrap="' + id + '"]');
      var upVal = (d.upcharge || '').toString().trim();
      if (upWrap) {
        if (upVal) {
          upWrap.style.display = '';
          setText(doc, id + '-upcharge', upVal);
        } else {
          upWrap.style.display = 'none';
        }
      }
    });
  }

  function fillCocktail(doc, cocktail) {
    cocktail = cocktail || {};
    var block = doc.querySelector('[data-cocktail-block]');
    var name = (cocktail.name || '').toString().trim();
    if (block) block.style.display = name ? '' : 'none';
    if (!name) return;
    setText(doc, 'cocktail-name', cocktail.name);
    setText(doc, 'cocktail-desc', cocktail.desc);
    fixOrphans(doc, 'cocktail-desc', 3);
    var priceWrap = doc.querySelector('[data-cocktail-price-wrap]');
    var priceVal = (cocktail.price || '').toString().trim();
    if (priceWrap) {
      if (priceVal) {
        priceWrap.style.display = '';
        setText(doc, 'cocktail-price', priceVal);
      } else {
        priceWrap.style.display = 'none';
      }
    }
  }

  // cols = max columns the grid uses when the course is at full cardinality.
  // Shrinks to the visible count when fewer items remain; when the visible
  // count exceeds cols with a remainder, the last visible item spans the
  // full row instead of leaving a gap (mirrors the Antipasti "5th item"
  // treatment in the approved design). Templates with no [data-grid] element
  // (e.g. the Left-Aligned single-column style) simply skip the column math —
  // hide/show is all that style needs.
  function layoutCourse(doc, courseKey, cols, ids) {
    var courseEl = doc.querySelector('[data-course-id="' + courseKey + '"]');
    var grid = doc.querySelector('[data-grid="' + courseKey + '"]');
    var visible = [];
    ids.forEach(function (id) {
      var item = doc.querySelector('[data-item-id="' + id + '"]');
      if (!item) return;
      var nameEl = item.querySelector('[data-text-id="' + id + '-name"]');
      var hasName = nameEl && nameEl.textContent.trim().length > 0;
      item.style.display = hasName ? '' : 'none';
      if (grid) item.style.gridColumn = '';
      if (hasName) visible.push(item);
    });
    var n = visible.length;
    if (n === 0) {
      if (courseEl) courseEl.style.display = 'none';
      return;
    }
    if (courseEl) courseEl.style.display = '';
    if (!grid) return;
    var usedCols = Math.min(cols, n);
    grid.style.gridTemplateColumns = 'repeat(' + usedCols + ', 1fr)';
    if (n > cols && n % cols !== 0) {
      visible[n - 1].style.gridColumn = '1 / -1';
    }
  }

  var ANTIPASTI_IDS = ['antipasti-1', 'antipasti-2', 'antipasti-3', 'antipasti-4', 'antipasti-5'];
  var ENTREE_IDS = ['entree-1', 'entree-2', 'entree-3', 'entree-4', 'entree-5', 'entree-6', 'entree-7', 'entree-8'];
  var DOLCI_IDS = ['dolci-1', 'dolci-2', 'dolci-3'];

  // Left-Aligned style only: the page has exactly enough room for a one-line
  // featured-cocktail description. When an editor writes a description long enough
  // to wrap to two lines, the extra ~19px exceeds the .menu-body flex slack, so the
  // course headers tighten (21pt -> 16pt top margin) to give it back. Both cases
  // fit 8.5x11 exactly. No-ops on styles without .menu-body (the Classic template)
  // and under JSDOM, where getClientRects() is meaningless.
  function fitCourseSpacing(doc) {
    if (!doc.querySelector('.menu-body')) return;
    var desc = doc.querySelector('[data-text-id="cocktail-desc"]');
    var cocktail = doc.querySelector('[data-cocktail-block]');
    if (!desc || !cocktail) return;
    var lines = 1;
    try {
      var tops = {}, rects = desc.getClientRects();
      for (var i = 0; i < rects.length; i++) tops[Math.round(rects[i].top)] = 1;
      lines = Math.max(1, Object.keys(tops).length);
    } catch (e) {
      return;
    }
    var wrapped = lines > 1 && cocktail.style.display !== 'none';
    cocktail.style.marginTop = wrapped ? '24.75pt' : '';
    var heads = doc.querySelectorAll('.course-head');
    for (var j = 0; j < heads.length; j++) heads[j].style.marginTop = wrapped ? '16pt' : '';
  }

  // Dec 2026: lines Chef can now change. Missing = leave the template's own
  // wording alone; blank = take that line off the menu.
  function renderWording(doc, w) {
    if (!w) return;
    function one(sel) { return doc.querySelector(sel); }
    function show(el, on) { if (el) el.style.display = on ? '' : 'none'; }
    function dots(s) { return s.trim().replace(/\s*\u00b7\s*/g, ' \u00a0\u00b7\u00a0 '); }
    if (typeof w.dates === 'string' && one('.hero-dates')) one('.hero-dates').textContent = w.dates.trim();
    if (typeof w.price === 'string' && one('.hero-price')) {
      var box = one('.hero-price'), dollar = box.querySelector('.dollar'), p = w.price.trim();
      while (dollar.nextSibling) box.removeChild(dollar.nextSibling);
      show(dollar, p);
      box.appendChild(doc.createTextNode(p));
    }
    if (typeof w.charity === 'string' && one('.ctfb-text')) {
      one('.ctfb-text').textContent = w.charity.trim();
      show(one('.ctfb-row'), w.charity.trim());
    }
    if (Array.isArray(w.weekly) && one('.weekly-body')) {
      var body = one('.weekly-body'), rows = w.weekly.filter(function (r) { return (r.day + r.text).trim(); });
      body.textContent = '';
      rows.forEach(function (r, i) {
        if (i) body.appendChild(doc.createTextNode(' \u00a0\u00b7\u00a0 '));
        var day = doc.createElement('strong');
        day.textContent = r.day.trim();
        body.appendChild(day);
        body.appendChild(doc.createTextNode(' ' + r.text.trim()));
      });
      show(one('.weekly'), rows.length);
    }
    if (typeof w.footnote === 'string' && one('.footnote')) {
      one('.footnote').textContent = dots(w.footnote);
      show(one('.footnote'), w.footnote.trim());
    }
  }

  function render(document, data) {
    data = data || {};
    renderWording(document, data.wording);
    setText(document, 'subtitle', data.subtitle);
    fillCocktail(document, data.cocktail);

    var courses = data.courses || {};
    fillItems(document, courses.antipasti, ANTIPASTI_IDS);
    fillItems(document, courses.entree, ENTREE_IDS);
    fillItems(document, courses.dolci, DOLCI_IDS);

    renderRawNote(document, data, ['antipasti', 'entree', 'dolci'].reduce(function (all, k) {
      return all.concat((courses[k] && courses[k].items) || []);
    }, []));

    layoutCourse(document, 'antipasti', 2, ANTIPASTI_IDS);
    layoutCourse(document, 'entree', 2, ENTREE_IDS);
    layoutCourse(document, 'dolci', 3, DOLCI_IDS);

    fitCourseSpacing(document);
  }

  return {
    render: render,
    ANTIPASTI_IDS: ANTIPASTI_IDS,
    ENTREE_IDS: ENTREE_IDS,
    DOLCI_IDS: DOLCI_IDS
  };
});

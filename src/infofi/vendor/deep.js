/* eslint-disable */
// @ts-nocheck
/* Ported from the Rebrand Part II winner, InfoFi (designs/infofi/deep/deep.js), by docs/infofi-rollout/port-deep.py.
   Edits are mechanical (module wrapper, live data instead of the snapshot, in-app routes); do not edit by hand. */
/* Deep by Seer: contests, the funding tree, the run stepper, the leaderboard. Spec: designs/infofi/SPEC-v4.md §C.1.
   Every number comes from SEER_DATA.deep, the juror-weight market in SEER_DATA.markets, or DEEP_TREE (tree-data.js). */
export function createDeep(env) {
  'use strict';
  var I = env.I, U = window.SeerUI, K = env.K, D = env.D || {};
  var DP = D.deep || {}, esc = U.esc, fmt = U.fmt, doc = document, $ = K.$, $$ = K.$$, isNum = K.isNum;
  var JUROR = '0xc6c82f5ff9b57722f4831d1dbcae3809cf12c0b9';
  var PAGE = env.page;
  // Deep: the ranking's one-line rows, and the line a row grows by for the reader's own figures
  var SLIM = 36, MINE = 20;
  // Deep: what an outcome is called until its market has paid out
  var NO_RESULT = 'no result yet';

  /* ---------- Local chart kit: the SPEC-v5 §F .dv contract. Each app keeps its own copy ---------- */
  var DV = (function () {
    var n = 0;
    function niceStep(max, ticks) { var c = [0.5, 1, 2, 5, 10, 20, 50]; for (var i = 0; i < c.length; i++) if (Math.ceil(max / c[i]) <= ticks) return c[i]; return 100; }
    // Lane per point: the first lane with no earlier point within gap px. Centred lanes run 0, +1, -1, +2, ...
    // ends (optional) makes each mark an interval, so a peak-to-final line never crosses another mark in its lane
    function dodge(xs, gap, centred, ends) {
      ends = ends || xs;
      var idx = xs.map(function (x, i) { return i; }).sort(function (a, b) { return xs[a] - xs[b]; }), last = {}, out = [];
      idx.forEach(function (i) {
        for (var k = 0; k < 400; k++) {
          var lane = centred ? (k % 2 ? (k + 1) / 2 : -k / 2) : k;
          if (last[lane] == null || xs[i] - last[lane] >= gap) { last[lane] = ends[i]; out[i] = lane; break; }
        }
      });
      return out;
    }
    function svg(w, h, body) { return '<svg class="dv-svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true" focusable="false">' + body + '</svg>'; }
    // Points as buttons over the SVG, in keyboard order. o: {label, sheet, act(p), actLabel(p), hot(p, on)}
    function points(plot, pts, o) {
      var g = doc.createElement('div'), tip = doc.createElement('div'), cur = 0;
      g.className = 'dv-pts'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', o.label);
      g.innerHTML = pts.map(function (p, i) {
        return '<button type="button" class="dv-pt' + (p.cls ? ' ' + p.cls : '') + '" style="left:' + p.x.toFixed(1) + 'px;top:' + p.y.toFixed(1) + 'px;--i:' + i + '" tabindex="' + (i ? -1 : 0) + '" aria-label="' + esc(p.aria) + '">' + (p.inner || '') + '</button>';
      }).join('');
      tip.className = 'dv-tip'; tip.setAttribute('role', 'tooltip'); tip.id = 'dv-tip-' + (++n); tip.hidden = true;
      plot.appendChild(g); plot.appendChild(tip);
      var btns = $$('.dv-pt', g);
      function show(i) {
        var p = pts[i];
        tip.innerHTML = p.tip + '<span class="dv-tip-act">' + esc(o.actLabel(p)) + '</span>';
        tip.hidden = false;
        var w = tip.offsetWidth, h = tip.offsetHeight, W = plot.clientWidth;
        var top = p.y - h - 14; if (top < -8) top = p.y + 14;
        tip.style.left = Math.max(0, Math.min(W - w, p.x - w / 2)).toFixed(0) + 'px'; tip.style.top = top.toFixed(0) + 'px';
        btns[i].classList.add('is-hot'); if (o.hot) o.hot(p, true);
      }
      function hide(i) { tip.hidden = true; btns[i].classList.remove('is-hot'); if (o.hot) o.hot(pts[i], false); }
      function go(i) { btns[cur].tabIndex = -1; cur = i; btns[i].tabIndex = 0; btns[i].focus(); }
      btns.forEach(function (b, i) {
        b.addEventListener('pointerenter', function () { show(i); });
        b.addEventListener('pointerleave', function () { if (doc.activeElement !== b) hide(i); });
        b.addEventListener('focus', function () { btns[cur].tabIndex = -1; cur = i; b.tabIndex = 0; show(i); });
        b.addEventListener('blur', function () { hide(i); });
        b.addEventListener('click', function () {
          var p = pts[i];
          if (!K.narrow() || !o.sheet) { o.act(p); return; }
          var sh = $('#' + o.sheet), body = $('[data-dv-body]', sh);
          body.innerHTML = '<div class="dv-sheet-body">' + p.tip + '</div><button type="button" class="ef-btn ef-btn--primary ef-btn--pill dv-sheet-act">' + esc(o.actLabel(p)) + '</button>' + seerLink(p.row && p.row.r && p.row.r.seer, 'ef-btn ef-btn--ghost ef-btn--pill dv-sheet-seer', 'Open on Seer ↗');
          $('.dv-sheet-act', body).addEventListener('click', function () { U.sheet.close(); o.act(p); });
          U.sheet.open($('#' + o.sheet));
        });
        b.addEventListener('keydown', function (e) {
          var k = e.key, j = null;
          if (k === 'ArrowRight' || k === 'ArrowDown') j = Math.min(btns.length - 1, i + 1);
          else if (k === 'ArrowLeft' || k === 'ArrowUp') j = Math.max(0, i - 1);
          else if (k === 'Home') j = 0; else if (k === 'End') j = btns.length - 1;
          else if (k === 'Escape') { hide(i); return; }
          if (j != null) { e.preventDefault(); go(j); }
        });
      });
      return btns;
    }
    // Direct labels beside their point; a label that fits nowhere free is dropped (the tooltip still names it)
    function labels(plot, items, pts, box, extra) {
      box = box || {}; var X0 = box.l || 0, Y0 = box.t || 0, W = box.r || plot.clientWidth, H = box.b || plot.clientHeight, placed = pts.map(function (p) { return { l: p.x - 8, t: p.y - 8, r: p.x + 8, b: p.y + 8 }; }).concat(extra || []);
      items.forEach(function (it) {
        var s = doc.createElement('span');
        s.className = 'dv-label'; s.textContent = it.text; s.setAttribute('aria-hidden', 'true'); plot.appendChild(s);
        var w = s.offsetWidth, h = s.offsetHeight || 16, x = it.x, y = it.y;
        var cand = [[x + 10, y - h / 2], [x - 10 - w, y - h / 2], [x - w / 2, y - 10 - h], [x - w / 2, y + 10], [x + 7, y - 7 - h], [x - 7 - w, y - 7 - h], [x + 7, y + 7], [x - 7 - w, y + 7]];
        var ok = cand.filter(function (c) {
          var r = { l: c[0], t: c[1], r: c[0] + w, b: c[1] + h };
          if (r.l < X0 || r.r > W || r.t < Y0 || r.b > H) return false;
          return !placed.some(function (q) { return r.l < q.r + 2 && r.r > q.l - 2 && r.t < q.b && r.b > q.t; });
        })[0];
        if (!ok) { s.parentNode.removeChild(s); return; }
        s.style.left = ok[0].toFixed(0) + 'px'; s.style.top = ok[1].toFixed(0) + 'px';
        placed.push({ l: ok[0], t: ok[1], r: ok[0] + w, b: ok[1] + h });
      });
    }
    function empty(what) { return '<div class="dv-empty"><p>No ' + esc(what) + ' match.</p><button type="button" class="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm" data-dv-clear>Clear filters</button></div>'; }
    return { niceStep: niceStep, dodge: dodge, svg: svg, points: points, labels: labels, empty: empty };
  })();

  function keyOf(s) { return String(s || '').trim().replace(/^"|"$/g, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/+$/, '').toLowerCase(); }
  function shortName(n) { var p = String(n).split('/'); return p.length === 2 && !/\s/.test(n) ? p[1] : String(n); }
  function pct(v, d) { return isNum(v) ? fmt.pct(v, d != null ? { digits: d } : undefined) : '-'; }
  function usd(v, approx) { return isNum(v) ? (approx ? '≈' : '') + fmt.usd(v) : 'not published'; }
  function n0(v) { return fmt.num(v, 0); }
  // Deep: ref is a row's `seer` (src/utils/seerLinks.ts): its market on Seer, at its outcome
  function seerLink(ref, cls, inner, label) {
    return ref && env.seerHref ? '<a class="' + cls + '" href="' + esc(env.seerHref(ref)) + '" target="_blank" rel="noopener noreferrer"' + (label ? ' aria-label="' + esc(label + ' (opens in a new tab)') + '" title="Open on Seer"' : '') + '>' + inner + '</a>' : '';
  }

  /* ---------- Contests ---------- */
  var ALL = (DP.contests || []).filter(function (c) { return !c.hiddenFromSwitcher; });
  var CONTESTS = ALL.filter(function (c) { return c.status === 'live'; }).concat(ALL.filter(function (c) { return c.status !== 'live'; }));
  function contest(id) { return CONTESTS.filter(function (c) { return c.id === id; })[0] || null; }
  var LIVE = CONTESTS.filter(function (c) { return c.status === 'live'; })[0] || CONTESTS[0];
  var mw = DP.marketWasWrong || {};
  var juror = env.juror || null;

  /* Originality and dependency prices from tree-data.js (window.DEEP_TREE), loaded on the pages that draw them */
  var DT = env.DT || null;
  function treeDate() { return DT && DT.snapshot ? fmt.date(DT.snapshot) : ''; }
  function origRow(r) { return { name: r.repo, key: keyOf(r.repo), value: r.up * 100, down: r.down * 100, seer: r.seer && r.seer.up, seerDown: r.seer && r.seer.down }; }

  /* data(c) -> {rows:[{name,key,value,jury,flag}], kind, valueWord, juryWord, model, source, count} */
  var CACHE = {};
  function data(c) {
    if (CACHE[c.id]) return CACHE[c.id];
    var o = { rows: [], kind: 'none', valueWord: 'market', juryWord: null, model: null, source: '', count: c.outcomeCount || 0 };
    if (c.id === 'round3' && DT && DT.originality) {
      o.kind = 'orig'; o.valueWord = 'original';
      o.rows = DT.originality.map(origRow);
      o.source = 'UP and DOWN prices per repository on OP Mainnet, ' + treeDate();
    } else if (c.id === 'round3') {
      o.kind = 'orig'; o.valueWord = 'original';
      o.rows = (DP.liveContestSample && DP.liveContestSample.top10ByUp || []).map(origRow);
      o.source = 'The "more original" price per repository, the ten highest';
    } else if (c.id === 'round2' && DT && DT.originalityR2) {
      o.kind = 'orig'; o.valueWord = 'original';
      o.rows = DT.originalityR2.map(origRow);
      o.source = 'Last UP and DOWN prices per repository on OP Mainnet, read ' + treeDate();
    } else if (c.id === 'round2-l2' && DT && DT.dependencies && PAGE !== 'run') {
      // Rows are repositories; a run file weighs dependencies, so run.html keeps no rows for this round
      o.kind = 'deps'; o.valueWord = 'largest dependency';
      o.rows = Object.keys(DT.dependencies).filter(function (k) { return DT.dependencies[k].deps.length; }).map(function (k) {
        var e = DT.dependencies[k], top = e.deps[0];
        return { name: tix().by[keyOf(k)] ? tix().by[keyOf(k)].name : k, key: keyOf(k), value: top[1] * 100, flag: shortName(top[0]), deps: e.deps, seer: top[2] };
      });
      o.count = o.rows.length;
      o.source = 'Last price of each repository\'s largest dependency on OP Mainnet, read ' + treeDate();
    } else if (c.id === 'round2-l1' && juror) {
      o.kind = 'weight'; o.juryWord = 'jury'; o.model = juror;
      o.rows = juror.outcomes.filter(function (x) { return !x.isInvalid; }).map(function (x) { return { name: x.name, key: keyOf(x.name), value: x.price, jury: isNum(x.payout) ? x.payout * 100 : null, seer: x.seer }; });
      o.count = o.rows.length;
      o.source = 'Pool prices and resolved payouts of the juror-weight market on OP Mainnet';
    } else if (c.id === 'round1') {
      o.kind = 'weight'; o.juryWord = 'jury';
      o.rows = (mw.round1 && mw.round1.rows || []).map(function (r) { return { name: r.repo, key: keyOf(r.repo), value: r.marketPct, jury: r.resolvedPct, seer: r.seer }; });
      o.source = 'Last pool prices and jury weights for the projects in Round 1';
    } else if (c.id === 'octant') {
      o.kind = 'weight'; o.juryWord = 'jury';
      o.rows = (DP.featuredContest && DP.featuredContest.rows || []).map(function (r) { return { name: r.project, key: keyOf(r.project), value: r.marketPct, jury: r.resolvedPct, sample: r.samplePredictionPct, seer: r.seer }; });
      o.source = 'Last pool prices and the jury\'s final shares';
    } else if (c.id === 'zcash') {
      o.kind = 'odds'; o.valueWord = 'yes';
      o.rows = (mw.zcashGrants && mw.zcashGrants.rows || []).map(function (r) { return { name: r.proposal, key: keyOf(r.proposal), value: r.yesPct, flag: r.result == null ? null : r.result === 'Yes' ? 'funded' : 'not funded', hit: r.marketCalledIt, seer: r.seer }; });
      o.source = 'Final YES prices per proposal and the coinholder result';
    } else if (mw.zcashGrantsByContest && mw.zcashGrantsByContest[c.id]) {
      o.kind = 'odds'; o.valueWord = 'yes';
      o.rows = (mw.zcashGrantsByContest[c.id].rows || []).map(function (r) { return { name: r.proposal, key: keyOf(r.proposal), value: r.yesPct, flag: r.result == null ? null : r.result === 'Yes' ? 'funded' : 'not funded', hit: r.marketCalledIt, seer: r.seer }; });
      o.source = 'YES prices per proposal on OP Mainnet';
    } else if (c.id === 'zcash-nu7') {
      o.kind = 'ballot'; o.valueWord = 'favourite';
      o.rows = (mw.zcashNu7 || []).map(function (q) { var f = q.outcomes.filter(function (x) { return x.outcome === q.favourite; })[0] || {}; return { name: q.topic + ': ' + q.favourite, key: keyOf(q.q), value: f.pricePct, flag: q.favouriteWon == null ? null : q.favouriteWon ? 'favourite won' : 'favourite lost', hit: q.favouriteWon, seer: f.seer || q.seer }; });
      o.source = 'The favourite outcome per ballot question at the close';
    }
    o.rows.sort(function (a, b) { return (b.value || 0) - (a.value || 0); });
    CACHE[c.id] = o;
    return o;
  }
  function statusBadge(c) {
    return c.status === 'live' ? '<span class="ef-badge ef-badge--pos">Live</span>' : '<span class="ef-badge">Ended</span>';
  }
  function unitWord(c) { return /project/.test(c.outcomeUnit || '') ? 'projects' : /proposal/.test(c.outcomeUnit || '') ? 'proposals' : /question|outcome/.test(c.outcomeUnit || '') ? 'outcomes' : 'repositories'; }
  function question(c) {
    if (c.id === 'octant' && DP.featuredContest) return DP.featuredContest.question;
    var t = c.screenTitles && c.screenTitles[c.screenTitles.length - 1];
    var map = {
      round3: 'How much of each repository is its own original work, and how much do its dependencies carry?',
      'round2-l1': 'How much does each repository matter to the Ethereum ecosystem?',
      'round2-l2': 'How much of each repository\'s value do its dependencies carry, one by one?',
      round2: 'How much of each repository is its own original work?',
      round1: 'How much did each repository contribute to Ethereum?',
      zcash: 'Which proposals on Zcash\'s Q3 2026 grants ballot will be approved?',
      'zcash-nu7': 'How will Zcash coinholders answer the five questions on the NU7 ballot?'
    };
    return map[c.id] || t || c.mechanism;
  }

  /* ---------- The funding tree ---------- */
  var SVGNS = 'http://www.w3.org/2000/svg';
  function miniTree(c) {
    var d = data(c), rows = d.rows.slice(0, 6), max = rows.length ? rows[0].value : 1, W = 120, H = 64;
    if (!rows.length) return '<svg class="dp-mini" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" focusable="false"><path class="dp-mini-trunk" d="M8 8V56" stroke-width="3"/><path class="dp-mini-none" d="M8 32H112"/></svg>';
    var step = (H - 8) / rows.length, out = '';
    rows.forEach(function (r, i) {
      var y = 8 + step * (i + 0.5), w = 1 + 3 * r.value / max;
      out += '<path class="dp-mini-br" stroke-width="' + w.toFixed(1) + '" d="M8 ' + (y - step * 0.6).toFixed(1) + 'Q8 ' + y.toFixed(1) + ' 20 ' + y.toFixed(1) + 'H' + (24 + 88 * r.value / max).toFixed(1) + '"/>';
    });
    return '<svg class="dp-mini" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" focusable="false"><path class="dp-mini-trunk" d="M8 2V' + (H - 4) + '" stroke-width="3"/>' + out + '</svg>';
  }

  /* tree(host, c, o) -> {select(i), setYou(map), data}. o: {limit, onSelect, you, search} */
  function tree(host, c, o) {
    o = o || {};
    var d = data(c), limit = o.limit || 25, shown = Math.min(limit, d.rows.length), sel = -1, you = o.you || null, query = '', body = host;
    var orig = d.kind === 'orig', max = 0;
    function calcMax() { max = 0; d.rows.forEach(function (r) { max = Math.max(max, orig ? (r.value || 0) + (r.down || 0) : 0, r.value || 0, r.jury || 0, you && isNum(you[r.key]) ? you[r.key] : 0); }); max = max || 1; }
    calcMax();
    var total = d.rows.reduce(function (t, r) { return t + (r.value || 0); }, 0) || 1;
    if (o.search && d.rows.length > 10) {
      host.innerHTML = '<div class="dp-list-tools"><label class="dp-list-find"><span class="ef-sr-only">Filter ' + esc(unitWord(c)) + '</span><input class="ef-input" type="search" placeholder="Filter ' + esc(unitWord(c)) + '" autocomplete="off" spellcheck="false"></label>' +
        (o.holdings ? '<button type="button" class="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm dp-mine" aria-pressed="false" hidden></button>' : '') + '</div><div></div>';
      body = host.lastChild;
      if (o.holdings) $('.dp-mine', host).addEventListener('click', function () { o.holdings.on = !o.holdings.on; render(); });
      $('input', host).addEventListener('input', function (e) { query = e.target.value.trim().toLowerCase(); render(); });
    }
    // Deep: "Mine" is on, and there is a wallet to go by
    function mineOnly() { return !!o.holdings && o.holdings.on && o.holdings.state !== 'off' && body !== host; }
    // Indices into d.rows that are drawn: the first `shown`, or every match for the filter and "Mine"
    function vis() {
      var out = [], own = mineOnly();
      if (own && o.holdings.state !== 'read') return out;
      d.rows.forEach(function (r, i) { if ((query ? r.name.toLowerCase().indexOf(query) >= 0 : own || i < shown) && (!own || o.holdings.has(r))) out.push(i); });
      return out;
    }
    // Deep: why "Mine" lists nothing. Holdings on their way, or not read, are never called none
    function noneText() {
      var u = esc(unitWord(c)), h = o.holdings, w = h && h.isOld ? 'old trade wallet' : 'trade wallet';
      if (!mineOnly()) return 'No ' + u + ' match "' + esc(query) + '".';
      if (h.state === 'none') return 'You have no ' + w + ' yet, so you hold none of these ' + u + '.';
      if (h.state === 'loading') return '<span class="st-spin" aria-hidden="true"></span>Reading what your ' + w + ' holds…';
      if (h.state === 'failed') return 'What your ' + w + ' holds could not be read. Reload the page to try again.';
      if (h.count) return query ? 'None of the ' + u + ' you hold match "' + esc(query) + '".' : 'What your ' + w + ' holds is not in this ranking.';
      return 'Your ' + w + ' holds none of these ' + u + ' yet.';
    }
    function drawSwitch() {
      var b = $('.dp-mine', host), h = o.holdings;
      if (!b) return;
      b.hidden = h.state === 'off';
      b.setAttribute('aria-pressed', String(h.on));
      b.textContent = 'Mine' + (h.state === 'read' && h.count ? ' · ' + h.count : '');
      b.title = 'Show only the ' + unitWord(c) + ' your ' + (h.isOld ? 'old ' : '') + 'trade wallet holds';
    }
    // Deep: what each row asked for, and the link to its own page (env.asked, env.pageOf). A column shows
    // only where a row of this contest has something in it
    var ask = o.asked || function () { return ''; }, page = o.pageOf || function () { return ''; };
    var hasAsk = d.rows.some(function (r) { return ask(r.name); }), hasPage = false;
    function colsHTML() {
      return hasAsk ? '<div class="dp-cols" aria-hidden="true"><span class="dp-ask">Asked for</span><span class="dp-cols-v">' + esc(d.valueWord.charAt(0).toUpperCase() + d.valueWord.slice(1)) + ' price</span>' + (hasPage ? '<span class="dp-cols-p">Page</span>' : '') + '</div>' : '';
    }
    // On a phone what was asked for stands under the name (item-page.css)
    function rowPx() { return hasAsk && narrowTree() ? 52 : SLIM; }
    function rowHTML(i, k) {
      var r = d.rows[i], w = Math.max(0.6, 100 * (r.value || 0) / max), yv = you && isNum(you[r.key]) ? you[r.key] : null;
      var l2 = orig ? pct(r.value, 0) + ' original, ' + pct(r.down, 0) + ' dependencies' : d.kind === 'odds' ? pct(r.value) + ' yes' + (r.flag ? ' · ' + r.flag : '') : d.kind === 'ballot' ? pct(r.value) + (r.flag ? ' · ' + r.flag : '') : d.kind === 'deps' ? 'largest dependency ' + r.flag + ', ' + pct(r.value) : pct(r.value);
      var mine = mineOf(r);
      var aria = r.name + ', ' + (ask(r.name) ? 'asked for ' + ask(r.name) + ', ' : '') + l2 + (isNum(r.jury) ? ', jury ' + pct(r.jury) : '') + (yv != null ? ', your file ' + pct(yv) : '') + (mine ? ', ' + mine.text : '');
      var bar = orig
        ? '<span class="dp-pair2"><span class="dp-bar" style="width:' + w.toFixed(2) + '%"></span><span class="dp-bar dp-bar--deps" style="width:' + Math.max(0.6, 100 * (r.down || 0) / max).toFixed(2) + '%"></span></span>'
        : '<span class="dp-bar" style="width:' + w.toFixed(2) + '%"></span>';
      // Deep: one line per row (rank, name, a short bar, the prices); a second only for the reader's own figures
      return '<li class="dp-li' + (mine ? ' dp-li--mine' : '') + '" style="--i:' + k + '"><button type="button" class="dp-br' + (r.hit === false ? ' is-miss' : '') + '" data-i="' + i + '" aria-pressed="false" aria-label="' + esc(aria) + '">' +
        '<span class="dp-name"><span class="dp-rank">' + (i + 1) + '</span><span class="dp-nm" title="' + esc(r.name) + '">' + esc(shortName(r.name)) + '</span>' +
        (r.flag ? '<span class="dp-flag' + (r.hit === false ? ' dp-flag--miss' : '') + (d.kind === 'deps' ? ' dp-flag--dep' : '') + '">' + esc(r.flag) + '</span>' : '') + '</span>' +
        (hasAsk ? '<span class="dp-ask"><span class="dp-ask-k">asked </span>' + esc(ask(r.name) || '') + '</span>' : '') +
        '<span class="dp-bars' + (orig ? ' dp-bars--2' : '') + '"><span class="dp-track">' + bar +
        (isNum(r.jury) ? '<span class="dp-bar dp-bar--jury" style="width:' + Math.max(0.6, 100 * r.jury / max).toFixed(2) + '%"></span>' : '') +
        (yv != null ? '<span class="dp-bar dp-bar--you" style="width:' + Math.max(0.6, 100 * yv / max).toFixed(2) + '%"></span>' : '') +
        '</span><span class="dp-val">' + (orig ? esc(pct(r.value, 0)) + '<span class="dp-val-d">' + esc(pct(r.down, 0)) + '</span>' : esc(pct(r.value))) + '</span></span>' + (mine ? mine.html : '') + '</button>' +
        (hasPage ? page(r.name) ? '<a class="dp-page" href="' + esc(page(r.name)) + '" aria-label="' + esc('Read about ' + r.name) + '">Read</a>' : '<span class="dp-page"></span>' : '') +
        seerLink(r.seer, 'dp-seer', U.icon('arrow-up-right', { size: 14 }), 'Open ' + r.name + ' on Seer') + '</li>';
    }
    // Deep: one line per row (SLIM px, deep-app.css .dp-rows--slim); a row with the reader's own
    // figures (env.mine) grows by MINE px for them, so the branches are placed row by row
    function mineOf(r) { return o.mine ? o.mine(r) : null; }
    function woodSVG(ix) {
      var n = ix.length, G = narrowTree() ? 28 : 56, x = 10, s = '', remaining = ix.reduce(function (t, i) { return t + (d.rows[i].value || 0); }, 0), sumAll = remaining || 1, top = 0, at = 0;
      ix.forEach(function (i) {
        var r = d.rows[i], y = at + rowPx() / 2, tw = 2 + 6 * remaining / (query || mineOnly() ? sumAll : total), bw = 1.5 + 4.5 * (r.value || 0) / max;
        s += '<path class="dp-trunk" stroke-width="' + tw.toFixed(1) + '" d="M' + x + ' ' + top + 'V' + (y - 7) + '"/>';
        s += '<path class="dp-branch" data-i="' + i + '" stroke-width="' + bw.toFixed(1) + '" d="M' + x + ' ' + (y - 8) + 'Q' + x + ' ' + y + ' ' + (x + 8) + ' ' + y + 'H' + G + '"/>';
        remaining -= r.value || 0; top = y - 8; at += rowPx() + (mineOf(r) ? MINE : 0);
      });
      var H = Math.max(at, n ? rowPx() : 0) + 4;
      return '<svg class="dp-wood" width="' + G + '" height="' + H + '" viewBox="0 0 ' + G + ' ' + H + '" aria-hidden="true" focusable="false">' + s + '</svg>';
    }
    function narrowTree() { return window.matchMedia('(max-width: 767px)').matches; }
    function render() {
      if (!d.rows.length) {
        body.innerHTML = '<div class="dp-tree dp-tree--empty"><div class="dp-root"><span class="dp-root-dot" aria-hidden="true"></span><span><b>' + esc(c.label) + '</b><span class="dp-root-sub">' + esc(n0(c.outcomeCount)) + ' ' + esc(unitWord(c)) + '</span></span></div>' +
          '<p class="sa-notice">' + U.icon('info', { size: 16 }) + '<span>' + esc(c.label) + ' has ended and its per-' + esc(unitWord(c).replace(/ies$/, 'y').replace(/s$/, '')) + ' prices are not published, so the tree has no branches to draw.</span></p></div>';
        return;
      }
      drawSwitch();
      var ix = vis();
      hasPage = ix.some(function (i) { return page(d.rows[i].name); });
      var part = query || mineOnly(), more = part ? 0 : d.rows.length - shown, fewer = !part && shown > limit && d.rows.length > limit, beyond = Math.max(0, (c.outcomeCount || d.count) - d.rows.length);
      body.innerHTML = '<div class="dp-tree"><div class="dp-root"><span class="dp-root-dot" aria-hidden="true"></span><span><b>' + esc(c.label) + '</b><span class="dp-root-sub">' +
        (isNum(c.volumeUsd) ? usd(c.volumeUsd, c.valuesApproximate) + ' traded · ' : '') + esc(n0(c.outcomeCount || d.count)) + ' ' + esc(unitWord(c)) + '</span></span></div>' +
        (ix.length ? '<div class="dp-branches' + (hasAsk ? ' dp-branches--ask' : '') + (hasPage ? ' dp-branches--page' : '') + '">' + colsHTML() + woodSVG(ix) + '<ol class="dp-rows dp-rows--slim" aria-label="' + esc(c.label + ', ' + d.valueWord + ' per ' + unitWord(c).replace(/ies$/, 'y').replace(/s$/, '')) + '">' + ix.map(rowHTML).join('') + '</ol></div>'
          : '<p class="dp-beyond" role="status">' + noneText() + '</p>') +
        (more > 0 ? '<button type="button" class="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm dp-more" data-more>Show all ' + n0(d.rows.length) + '</button>' : '') +
        (fewer ? '<button type="button" class="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm dp-more" data-fewer>Show fewer</button>' : '') +
        '<p class="dp-beyond">' + (beyond > 0 ? n0(beyond) + ' more ' + esc(unitWord(c)) + ' trade in this contest; their prices are not listed here. ' : '') + 'Source: ' + esc(d.source) + '.</p></div>';
      wire();
      if (sel >= 0) mark(sel);
    }
    function mark(i) {
      $$('.dp-br', body).forEach(function (b) { var on = Number(b.getAttribute('data-i')) === i; b.setAttribute('aria-pressed', String(on)); b.parentNode.classList.toggle('is-on', on); });
      $$('.dp-branch', body).forEach(function (p) { p.classList.toggle('is-on', Number(p.getAttribute('data-i')) === i); });
    }
    function hot(i, on) { var p = $('.dp-branch[data-i="' + i + '"]', body); if (p) p.classList.toggle('is-hot', on); }
    function wire() {
      $$('.dp-br', body).forEach(function (b) {
        var i = Number(b.getAttribute('data-i'));
        b.addEventListener('click', function () { sel = i; mark(i); if (o.onSelect) o.onSelect(d.rows[i], i); });
        b.addEventListener('pointerenter', function () { hot(i, true); });
        b.addEventListener('pointerleave', function () { hot(i, false); });
        b.addEventListener('focus', function () { hot(i, true); });
        b.addEventListener('blur', function () { hot(i, false); });
      });
      var m = $('[data-more]', body);
      if (m) m.addEventListener('click', function () {
        var from = shown; shown = d.rows.length; render();
        var next = $('.dp-br[data-i="' + from + '"]', body); if (next) next.focus();
      });
      // Deep: back to the top rows; the page scrolls with the list, so the button that takes its
      // place ("Show all") stays under the finger rather than the page landing far below the list
      var f = $('[data-fewer]', body);
      if (f) f.addEventListener('click', function () {
        var was = f.getBoundingClientRect().top;
        shown = Math.min(limit, d.rows.length); render();
        var back = $('[data-more]', body);
        if (back) { window.scrollBy(0, back.getBoundingClientRect().top - was); back.focus({ preventScroll: true }); }
      });
    }
    render();
    var lastNarrow = narrowTree();
    env.listen(window, 'resize', function () { var n = narrowTree(); if (n !== lastNarrow) { lastNarrow = n; render(); } });
    return {
      // soft: mark the row without unfolding the list to reach it
      select: function (i, soft) { sel = i; if (i >= shown && !query && !mineOnly() && !soft) { shown = d.rows.length; render(); } else mark(i); },
      setYou: function (map) { you = map; calcMax(); render(); },
      refresh: function () { render(); },
      data: d
    };
  }

  function legend(c, hasYou) {
    var d = data(c);
    var items = ['<span class="dp-leg"><span class="dp-sw"></span>' + esc(d.kind === 'orig' ? 'original (UP price)' : d.kind === 'odds' ? 'market: YES price' : d.kind === 'ballot' ? 'market: the favourite\'s price' : d.kind === 'deps' ? 'largest dependency\'s share' : 'market weight') + '</span>'];
    if (d.kind === 'orig') items.push('<span class="dp-leg"><span class="dp-sw dp-sw--deps"></span>dependencies (DOWN price)</span>');
    if (d.juryWord) items.push('<span class="dp-leg"><span class="dp-sw dp-sw--jury"></span>jury weight</span>');
    if (hasYou) items.push('<span class="dp-leg"><span class="dp-sw dp-sw--you"></span>your file</span>');
    return '<div class="dp-legend">' + items.join('') + '</div>';
  }

  /* ---------- Funding tree: Ethereum → repositories (Round 2 · L1) → original | dependencies (originality) → each dependency (Round 2 · L2) ---------- */
  var TIX = null;
  function tix() {
    if (TIX) return TIX;
    var by = {}, l1 = [], other = null, c1 = contest('round2-l1');
    function node(name) {
      var k = keyOf(name);
      if (!by[k]) by[k] = { key: k, name: String(name), l1j: null, l1: null, r3: null, r2: null, deps: null };
      else if (by[k].name === k && String(name) !== k) by[k].name = String(name);
      return by[k];
    }
    if (c1) data(c1).rows.forEach(function (r) {
      if (/^other repositories/i.test(r.name)) { other = isNum(r.jury) ? r.jury : null; return; }
      var n = node(r.name); n.l1s = r.seer; n.l1j = isNum(r.jury) ? r.jury : null; n.l1 = isNum(r.value) ? r.value : null; l1.push(n);
    });
    if (DT) {
      (DT.originality || []).forEach(function (x) { node(x.repo).r3 = { up: x.up * 100, down: x.down * 100, seer: x.seer && x.seer.up }; });
      (DT.originalityR2 || []).forEach(function (x) { node(x.repo).r2 = { up: x.up * 100, down: x.down * 100, seer: x.seer && x.seer.up }; });
      Object.keys(DT.dependencies || {}).forEach(function (k) { node(k).deps = DT.dependencies[k].deps.map(function (d) { return { key: keyOf(d[0]), name: d[0], v: d[1] * 100, seer: d[2] }; }); });
    }
    l1.sort(function (a, b) { return (b.l1j || 0) - (a.l1j || 0); });
    var names = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
    TIX = { by: by, l1: l1, other: other, names: names, c1: c1, rest: c1 ? Math.max(0, c1.outcomeCount - l1.length) : 0 };
    return TIX;
  }
  function share(v) { return !isNum(v) ? '-' : v >= 10 ? pct(v, 0) : v >= 1 ? pct(v, 1) : v >= 0.1 ? pct(v, 2) : '<0.1%'; }

  var CHEV = '<svg class="ft-go" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
  var PICTO = [
    '<svg class="ft-pi" viewBox="0 0 52 32" aria-hidden="true" focusable="false"><rect class="ft-pi-port" x="7" y="9" width="3" height="14" rx="1.5"/><path class="ft-pi-a" stroke-width="5" d="M10 12C26 12 26 5 44 5"/><path class="ft-pi-b" stroke-width="3" d="M10 16.5C26 16.5 26 16 44 16"/><path class="ft-pi-b" stroke-width="1.5" d="M10 20C26 20 26 27 44 27"/></svg>',
    '<svg class="ft-pi" viewBox="0 0 52 32" aria-hidden="true" focusable="false"><rect class="ft-pi-o" x="4" y="10" width="34" height="12" rx="2"/><rect class="ft-pi-d" x="40" y="10" width="8" height="12" rx="2"/></svg>',
    '<svg class="ft-pi" viewBox="0 0 52 32" aria-hidden="true" focusable="false"><rect class="ft-pi-dport" x="7" y="9" width="3" height="14" rx="1.5"/><path class="ft-pi-c" stroke-width="5" d="M10 12C26 12 26 5 42 5"/><path class="ft-pi-c" stroke-width="2.5" d="M10 16C26 16 26 16 42 16"/><path class="ft-pi-c" stroke-width="1" d="M10 19.5C26 19.5 26 27 42 27"/><circle class="ft-pi-cd" cx="46" cy="5" r="3"/><circle class="ft-pi-cd" cx="46" cy="16" r="2.5"/><circle class="ft-pi-cd" cx="46" cy="27" r="2"/></svg>'
  ];

  /* fundTree(host, o) -> {open(key), focus(level)}. o: {orig: 'r3'|'r2', focus: 0-3, start: key, onOpen(key), onLeaf(name)} */
  var FT_N = 0;
  function fundTree(host, o) {
    o = o || {};
    var X = tix(), ok = o.orig === 'r2' ? 'r2' : 'r3', uid = 'ft' + (++FT_N);
    var origC = contest(ok === 'r2' ? 'round2' : 'round3'), l2C = contest('round2-l2');
    var start = keyOf(o.start || 'ethereum/go-ethereum');
    var path = [X.by[start] ? start : X.l1[0] && X.l1[0].key], open1 = false, open3 = false, lvl = o.focus || 0, focusId = null, els = {}, M = null, lastW = 0;
    if (!path[0]) { host.hidden = true; return null; }
    var steps = [[1, 'Which repos matter', X.c1 ? X.c1.label : 'Round 2 · L1'], [2, 'How original is each', origC ? origC.label : 'Originality'], [3, 'Who gets the rest', l2C ? l2C.label : 'Round 2 · L2']];
    host.innerHTML = '<div class="ft">' +
      '<ol class="ft-steps">' + steps.map(function (s, i) {
        return '<li><button type="button" class="ft-step" data-lvl="' + s[0] + '" aria-pressed="false">' + PICTO[i] + '<span class="ft-step-t"><span class="ft-step-n">' + s[0] + '</span>' + esc(s[1]) + '</span><span class="ft-step-s">' + esc(s[2]) + '</span></button></li>';
      }).join('') + '</ol>' +
      '<div class="ft-bar"><nav class="ft-crumbs" aria-label="Path in the tree"><ol></ol></nav>' +
      '<label class="ft-find"><span class="ef-sr-only">Find a repository</span><input class="ef-input" type="search" list="' + uid + '-names" placeholder="Find a repository" autocomplete="off" spellcheck="false"></label></div>' +
      '<p class="ft-msg" role="status"></p>' +
      '<div class="ft-canvas" role="group" aria-label="Funding tree. Arrow keys move between nodes, Enter opens one, Escape goes up."><div class="ft-heads" aria-hidden="true"></div><svg class="ft-links" aria-hidden="true" focusable="false"></svg><div class="ft-nodes"></div></div>' +
      '<p class="ft-seer"></p>' +
      '<p class="ft-key"><span class="ft-k"><span class="ft-k-sw" aria-hidden="true"></span>line width: share</span><span class="ft-k"><span class="ft-k-sw is-orig" aria-hidden="true"></span>original</span><span class="ft-k"><span class="ft-k-sw is-deps" aria-hidden="true"></span>dependencies</span>' + (DT ? '<span>prices read ' + esc(treeDate()) + '</span>' : '') + '</p>' +
      '<datalist id="' + uid + '-names">' + X.names.map(function (n) { return '<option value="' + esc(n.name) + '"></option>'; }).join('') + '</datalist></div>';
    var canvas = $('.ft-canvas', host), svg = $('.ft-links', host), box = $('.ft-nodes', host), heads = $('.ft-heads', host), crumbs = $('.ft-crumbs ol', host), seerLine = $('.ft-seer', host), q = $('.ft-find input', host), msg = $('.ft-msg', host);
    var tip = window.ChartKit ? window.ChartKit.tip(canvas) : null;

    function cur() { return path[path.length - 1]; }
    function par() { return path.length > 1 ? path[path.length - 2] : null; }
    function nameOf(k, f) { return X.by[k] ? X.by[k].name : f || k; }
    function canOpen(k, notK) { var n = X.by[k]; return !!n && k !== notK && !!(n.deps || n[ok]); }
    // The top n, plus any entry keep() holds (so every way down the tree stays drawn); the rest fold into "N more"
    function pick(list, n, keep, all) {
      var shown = [], rest = [];
      list.forEach(function (x, i) { (all || i < n || keep(x) ? shown : rest).push(x); });
      return { shown: shown, rest: rest };
    }
    function sum(xs) { return xs.reduce(function (t, x) { return t + (isNum(x.v) ? x.v : 0); }, 0); }

    function model() {
      var ck = cur(), c = X.by[ck], pk = par(), p = pk ? X.by[pk] : null, N = [];
      var top = p ? { id: 'n:' + pk, lvl: 0, kind: 'repo', key: pk, label: shortName(p.name), full: p.name, up: true, from: ['s:' + pk] } : { id: 'root', lvl: 0, kind: 'root', label: 'Ethereum', full: 'Ethereum' };
      N.push(top);
      var list = p ? (p.deps || []).map(function (d) { return { key: d.key, name: nameOf(d.key, d.name), v: d.v }; })
        : X.l1.map(function (n) { return { key: n.key, name: n.name, v: n.l1j, mkt: n.l1 }; });
      if (!list.some(function (x) { return x.key === ck; })) list.push({ key: ck, name: c.name, v: null, out: true });
      var p1 = pick(list, 8, function (x) { return x.key === ck || (p && canOpen(x.key, pk)); }, open1);
      p1.shown.forEach(function (x) {
        N.push({ id: 's:' + x.key, lvl: 1, kind: 'repo', key: x.key, label: shortName(x.name), full: x.name, v: x.v, mkt: x.mkt, out: x.out, on: x.key === ck, go: x.key !== ck && (p ? canOpen(x.key, pk) : true), parent: top.id, from: ['n:' + x.key, pk ? 'c:' + pk + ':' + x.key : ''] });
      });
      var restV = sum(p1.rest) + (!p && !open1 && isNum(X.other) ? X.other : 0), restN = p1.rest.length + (!p && !open1 ? X.rest : 0);
      if (p1.rest.length) N.push({ id: 's:+more', lvl: 1, kind: 'more', label: '+' + n0(restN) + ' more', v: restV, n: restN, parent: top.id });
      if (!p && open1 && isNum(X.other) && X.rest) N.push({ id: 's:+other', lvl: 1, kind: 'other', label: n0(X.rest) + ' other repositories', v: X.other, parent: top.id });
      var sel = 's:' + ck, og = c[ok];
      N.push({ id: 'o:' + ck, lvl: 2, kind: 'orig', key: ck, label: 'Original', v: og ? og.up : null, parent: sel });
      N.push({ id: 'd:' + ck, lvl: 2, kind: 'deps', key: ck, label: 'Dependencies', v: og ? og.down : null, parent: sel });
      if (c.deps && c.deps.length) {
        var p3 = pick(c.deps, 8, function (d) { return canOpen(d.key, ck); }, open3);
        p3.shown.forEach(function (d) {
          var nm = nameOf(d.key, d.name);
          N.push({ id: 'c:' + ck + ':' + d.key, lvl: 3, kind: 'dep', key: d.key, label: shortName(nm), full: nm, raw: d.name, v: d.v, go: canOpen(d.key, ck), self: d.key === ck, parent: 'd:' + ck, from: ['s:' + d.key] });
        });
        if (p3.rest.length) N.push({ id: 'c:' + ck + ':+more', lvl: 3, kind: 'more', label: '+' + n0(p3.rest.length) + ' more', v: sum(p3.rest), n: p3.rest.length, parent: 'd:' + ck });
      } else N.push({ id: 'c:' + ck + ':none', lvl: 3, kind: 'none', label: 'No dependency market', parent: 'd:' + ck });
      var by = {}; N.forEach(function (n) { by[n.id] = n; });
      return { N: N, by: by, sel: sel };
    }

    // Link widths per sibling group: one px-per-point scale, capped by the widest link and the parent's port
    function widths(N, maxW, port) {
      var groups = {};
      N.forEach(function (n) { if (n.parent) groups[n.parent] = (groups[n.parent] || []).concat([n]); });
      Object.keys(groups).forEach(function (g) {
        var kids = groups[g], mx = 0, s = 0;
        kids.forEach(function (n) { if (isNum(n.v)) { mx = Math.max(mx, n.v); s += n.v; } });
        var k = mx ? Math.min(maxW / mx, port / s) : 0;
        kids.forEach(function (n) { n.w = isNum(n.v) && n.v > 0 ? Math.max(1.25, n.v * k) : 1; });
      });
      return groups;
    }
    function layoutWide(N, W) {
      var NH = 30, TOP = 30, w0 = 112, w1 = Math.round(Math.max(170, Math.min(240, W * 0.22))), w2 = 140, w3 = Math.round(Math.max(180, Math.min(250, W * 0.24)));
      var g = Math.max(36, (W - w0 - w1 - w2 - w3) / 3), xs = [0, w0 + g, w0 + w1 + 2 * g, w0 + w1 + w2 + 3 * g], ws = [w0, w1, w2, w3];
      var groups = widths(N, 30, 150);
      function stack(list, y) { list.forEach(function (n) { var rh = Math.max(36, n.w + 10); n.x = xs[n.lvl]; n.wd = ws[n.lvl]; n.h = NH; n.cy = y + rh / 2; y += rh; }); return y; }
      var l1 = N.filter(function (n) { return n.lvl === 1; }), b1 = stack(l1, TOP), s = M.by[M.sel];
      var o2 = M.by['o:' + cur()], d2 = M.by['d:' + cur()];
      var c2 = Math.max(TOP + 26, s.cy);
      [o2, d2].forEach(function (n, i) { n.x = xs[2]; n.wd = ws[2]; n.h = 34; n.cy = c2 + (i ? 24 : -24); });
      if (o2.cy - 20 < TOP) { o2.cy = TOP + 20; d2.cy = o2.cy + 48; }
      var l3 = N.filter(function (n) { return n.lvl === 3; }), h3 = l3.reduce(function (t, n) { return t + Math.max(36, n.w + 10); }, 0), b3 = stack(l3, Math.max(TOP, d2.cy - h3 / 2));
      var r = N[0], kids0 = groups[r.id] || [], port0 = kids0.reduce(function (t, n) { return t + n.w; }, 0);
      r.x = 0; r.wd = w0; r.h = Math.max(NH, Math.min(port0 + 8, 160)); r.cy = Math.min((TOP + b1) / 2, TOP + Math.max(80, r.h / 2 + 40));
      N.forEach(function (n) { if (n.lvl !== 0 && n.lvl !== 2) n.h = NH; n.y = n.cy - n.h / 2; });
      heads.innerHTML = [par() ? 'Repository' : '', par() ? 'Its dependencies' : 'Repositories', 'Original or not', 'Dependencies'].map(function (t, i) { return t ? '<span class="ft-head" data-lvl="' + i + '" style="left:' + xs[i].toFixed(0) + 'px;width:' + ws[i] + 'px">' + esc(t) + '</span>' : ''; }).join('');
      return { H: Math.max(b1, b3, d2.cy + 24, r.y + r.h) + 12, groups: groups, wide: true };
    }
    function layoutNarrow(N, W) {
      var IND = 20, NH = 32, RH = 38, y = 0, order = [];
      var groups = widths(N, 10, 40);
      N.forEach(function (n) {
        if (n.lvl === 0 || n.lvl === 1) order.push(n);
        if (n.id === M.sel) N.forEach(function (m) { if (m.lvl === 2) { order.push(m); if (m.kind === 'deps') N.forEach(function (k) { if (k.lvl === 3) order.push(k); }); } });
      });
      order.forEach(function (n) { n.x = n.lvl * IND; n.wd = W - n.x; n.h = NH; n.y = y + (RH - NH) / 2; n.cy = n.y + NH / 2; y += RH; });
      heads.innerHTML = '';
      return { H: y + 4, groups: groups, wide: false };
    }
    function linksSVG(N, L) {
      var s = '';
      Object.keys(L.groups).forEach(function (pid) {
        var p = M.by[pid], kids = L.groups[pid], tot = kids.reduce(function (t, n) { return t + n.w; }, 0), at = 0;
        var band = L.wide ? tot : Math.min(tot, 12), f = tot ? band / tot : 1;
        if (L.wide) s += '<rect class="ft-port' + (p.lvl === 2 ? ' is-deps' : '') + '" data-lvl="' + kids[0].lvl + '" x="' + (p.x + p.wd - 1.5).toFixed(1) + '" y="' + (p.cy - tot / 2).toFixed(1) + '" width="3" height="' + Math.max(2, tot).toFixed(1) + '" rx="1.5"/>';
        kids.forEach(function (n) {
          var mid = (at + n.w / 2) * f, cls = 'ft-link' + (n.on ? ' is-on' : '') + (n.kind === 'orig' ? ' is-orig' : n.kind === 'deps' ? ' is-deps' : n.lvl === 3 ? ' is-dep' : '') + (n.kind === 'more' || n.kind === 'other' ? ' is-more' : '') + (n.kind === 'none' || !isNum(n.v) ? ' is-none' : '');
          var d;
          if (L.wide) { var x1 = p.x + p.wd, y1 = p.cy - tot / 2 + mid, x2 = n.x, y2 = n.cy, xm = (x1 + x2) / 2; d = 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'C' + xm.toFixed(1) + ' ' + y1.toFixed(1) + ' ' + xm.toFixed(1) + ' ' + y2.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1); }
          else { var sx = p.x + 7 + mid, sy = p.y + p.h, cx = n.x, cy = n.cy; d = 'M' + sx.toFixed(1) + ' ' + sy.toFixed(1) + 'C' + sx.toFixed(1) + ' ' + cy.toFixed(1) + ' ' + sx.toFixed(1) + ' ' + cy.toFixed(1) + ' ' + cx.toFixed(1) + ' ' + cy.toFixed(1); }
          s += '<path class="' + cls + '" data-lvl="' + n.lvl + '" stroke-width="' + n.w.toFixed(2) + '" d="' + d + '"/>';
          at += n.w;
        });
      });
      return s;
    }
    function valText(n) {
      if (n.lvl === 0) return '';
      if (n.kind === 'orig' || n.kind === 'deps') return isNum(n.v) ? pct(n.v, 0) : 'not priced';
      if (n.kind === 'none') return '';
      return share(n.v);
    }
    function aria(n) {
      var pn = par() ? shortName(nameOf(par())) : null, cn = shortName(nameOf(cur()));
      if (n.kind === 'root') return 'Ethereum, the root';
      if (n.lvl === 0) return n.full + '. Go up to it';
      if (n.kind === 'more') return n.label + ', ' + share(n.v) + ' combined. Show them';
      if (n.kind === 'other') return n.label + ', jury weight ' + share(n.v) + ' combined';
      if (n.kind === 'orig') return cn + ': original work, ' + valText(n);
      if (n.kind === 'deps') return cn + ': carried by dependencies, ' + valText(n);
      if (n.kind === 'none') return cn + ' has no dependency market';
      var what = n.lvl === 1 && !pn ? (n.out ? 'not in ' + (X.c1 ? X.c1.label : 'Round 2 · L1') : 'jury weight ' + share(n.v)) : share(n.v) + ' of ' + (n.lvl === 1 ? pn : cn) + '\'s dependency credit';
      return n.full + ', ' + what + (n.on ? ', selected' : n.go ? '. Open it' : '');
    }
    function tipHTML(n) {
      var pn = par() ? shortName(nameOf(par())) : null, cn = shortName(nameOf(cur())), h = '<span class="dv-tip-h">' + esc(n.full || n.label) + '</span>';
      if (n.kind === 'root') return h + '<span>' + esc(n0(X.c1 ? X.c1.outcomeCount : X.l1.length)) + ' repositories share the funding</span>';
      if (n.kind === 'more') return h + '<span><b>' + esc(share(n.v)) + '</b> <span class="ck-k">combined</span></span>';
      if (n.kind === 'other') return h + '<span><span class="ck-k">jury</span> <b>' + esc(share(n.v)) + '</b> combined, no market of their own</span>';
      if (n.kind === 'orig') return '<span class="dv-tip-h">' + esc(cn) + ': original work</span><span><b>' + esc(valText(n)) + '</b> <span class="ck-k">UP price · ' + esc(origC ? origC.label : '') + '</span></span><span class="ck-k">UP and DOWN are separate prices</span>';
      if (n.kind === 'deps') return '<span class="dv-tip-h">' + esc(cn) + ': dependencies</span><span><b>' + esc(valText(n)) + '</b> <span class="ck-k">DOWN price · ' + esc(origC ? origC.label : '') + '</span></span>';
      if (n.kind === 'none') return '<span class="dv-tip-h">' + esc(cn) + '</span><span class="ck-k">No ' + esc(l2C ? l2C.label : 'Round 2 · L2') + ' market</span>';
      if (n.lvl === 0) return h + '<span class="ck-k">Go up</span>';
      if (n.lvl === 1 && !pn) {
        var t = X.by[n.key];
        return h + (n.out ? '<span class="ck-k">Not in ' + esc(X.c1 ? X.c1.label : 'Round 2 · L1') + '</span>' : '<span><span class="ck-k">jury</span> <b>' + esc(share(n.v)) + '</b> · <span class="ck-k">market</span> <b>' + esc(share(n.mkt)) + '</b></span>') +
          (t && t[ok] ? '<span><b>' + esc(pct(t[ok].up, 0)) + '</b> <span class="ck-k">original</span></span>' : '');
      }
      return h + '<span><b>' + esc(share(n.v)) + '</b> <span class="ck-k">of ' + esc(n.lvl === 1 ? pn : cn) + '\'s dependency credit</span></span>' +
        (n.on ? '' : n.go ? '<span class="ck-k">Opens its own tree</span>' : n.self ? '<span class="ck-k">The repository itself</span>' : '<span class="ck-k">No tree of its own here</span>');
    }
    function nodeClass(n) {
      return 'ft-node is-' + n.kind + (n.on ? ' is-on' : '') + (n.go || n.up || n.kind === 'more' ? ' is-act' : '') + (n.lvl === 3 && n.go ? ' is-go' : '');
    }

    function render(anim) {
      var W = canvas.clientWidth; if (!W) return;
      lastW = W;
      var hadFocus = canvas.contains(doc.activeElement), old = {};
      Object.keys(els).forEach(function (k) { old[k] = { x: els[k]._x, y: els[k]._y }; });
      M = model();
      var L = W < 640 ? layoutNarrow(M.N, W) : layoutWide(M.N, W);
      canvas.classList.toggle('is-narrow', !L.wide);
      var next = {}, motion = anim && !K.rm() && !!box.animate;
      if (!M.by[focusId]) focusId = M.sel;
      M.N.forEach(function (n) {
        var el = els[n.id];
        if (!el) { el = doc.createElement('button'); el.type = 'button'; el.setAttribute('data-id', n.id); }
        el.className = nodeClass(n); el.setAttribute('data-lvl', n.lvl);
        el.innerHTML = (n.up ? CHEV.replace('ft-go', 'ft-go ft-up') : '') + '<span class="ft-nm">' + esc(n.label) + '</span>' + (valText(n) ? '<span class="ft-v">' + esc(valText(n)) + '</span>' : '') + (n.go && (n.lvl === 3 || par()) ? CHEV : '');
        el.setAttribute('aria-label', aria(n));
        if (n.on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
        el.tabIndex = n.id === focusId ? 0 : -1;
        el.style.cssText = 'left:' + n.x.toFixed(1) + 'px;top:' + n.y.toFixed(1) + 'px;width:' + n.wd.toFixed(1) + 'px;height:' + n.h.toFixed(1) + 'px;--l:' + n.lvl;
        el._n = n; next[n.id] = el;
        box.appendChild(el);
      });
      Object.keys(els).forEach(function (k) {
        if (next[k]) return;
        var gone = els[k]; gone.tabIndex = -1; gone.style.pointerEvents = 'none';
        if (motion) gone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).onfinish = function () { if (gone.parentNode) gone.parentNode.removeChild(gone); };
        else box.removeChild(gone);
      });
      els = next;
      svg.setAttribute('width', W); svg.setAttribute('height', L.H); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + L.H);
      svg.innerHTML = linksSVG(M.N, L);
      canvas.style.height = L.H + 'px';
      if (motion) {
        M.N.forEach(function (n, i) {
          var el = els[n.id], from = old[n.id] || (n.from || []).map(function (f) { return old[f]; }).filter(Boolean)[0], p = n.parent && M.by[n.parent];
          var dx, dy, op0 = 1;
          if (from) { dx = from.x - n.x; dy = from.y - n.y; }
          else if (p) { dx = Math.min(0, p.x - n.x) * 0.35; dy = (p.cy - n.cy) * 0.5; op0 = 0; }
          else return;
          if (!dx && !dy && op0 === 1) return;
          el.animate([{ transform: 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)', opacity: op0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: op0 ? 0 : Math.min(i, 14) * 14, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' });
        });
        svg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: 160, easing: 'ease-out', fill: 'backwards' });
      }
      drawCrumbs();
      drawSeer();
      if (hadFocus && els[focusId]) els[focusId].focus({ preventScroll: true });
    }
    // Deep: the open repository's markets on Seer, one per question the tree draws of it
    function drawSeer() {
      var n = X.by[cur()], deps = n.deps && n.deps[0] && n.deps[0].seer;
      var links = [[n.l1s, 'weight'], [n[ok] && n[ok].seer, 'originality'], [deps && { chainId: deps.chainId, id: deps.id }, 'dependencies']]
        .map(function (l) { return seerLink(l[0], 'sa-link', esc(l[1]) + ' ↗'); }).filter(Boolean);
      seerLine.innerHTML = links.length ? '<span>' + esc(shortName(n.name)) + ' on Seer:</span> ' + links.join(' ') : '';
    }
    function drawCrumbs() {
      crumbs.innerHTML = '<li><span class="ft-crumb">Ethereum</span></li>' + path.map(function (k, i) {
        var last = i === path.length - 1;
        return '<li>' + (last ? '<span class="ft-crumb" aria-current="location">' : '<button type="button" class="ft-crumb" data-i="' + i + '">') + esc(shortName(nameOf(k))) + (last ? '</span>' : '</button>') + '</li>';
      }).join('');
    }
    function changed(fid) {
      open3 = false; focusId = fid || 's:' + cur(); msg.textContent = '';
      render(true);
      if (o.onOpen) o.onOpen(cur());
    }
    function goTo(k, quiet) {
      k = keyOf(k); if (!X.by[k]) return false;
      path = [k]; open1 = false;
      if (quiet) { open3 = false; focusId = 's:' + k; render(true); } else changed();
      return true;
    }
    function up() { if (path.length < 2) return; var k = cur(); path.pop(); changed('c:' + cur() + ':' + k); }
    function act(n) {
      if (n.kind === 'more') {
        var first = M.N.filter(function (m) { return m.lvl === n.lvl && m.kind !== 'more'; }).length;
        if (n.lvl === 1) open1 = true; else open3 = true;
        render(true);
        var nx = M.N.filter(function (m) { return m.lvl === n.lvl; })[first];
        if (nx && els[nx.id]) { focusId = nx.id; $$('.ft-node', box).forEach(function (b) { b.tabIndex = -1; }); els[nx.id].tabIndex = 0; els[nx.id].focus({ preventScroll: true }); }
        return;
      }
      if (n.up) { up(); return; }
      if (n.lvl === 1 && n.kind === 'repo' && !n.on && n.go) { path[path.length - 1] = n.key; changed(); return; }
      if (n.lvl === 3 && n.go) {
        var at = path.indexOf(n.key);
        if (at >= 0) path = path.slice(0, at + 1); else path = path.concat([n.key]);
        open1 = false; changed(); return;
      }
      if (n.lvl === 3 && n.kind === 'dep' && o.onLeaf) o.onLeaf(n.raw, cur());
    }
    function showTip(el) {
      if (!tip) return;
      var n = el._n, cr = canvas.getBoundingClientRect(), r = el.getBoundingClientRect();
      tip.show(Math.min(r.right - cr.left - 24, cr.width - 40), r.top - cr.top + 4, tipHTML(n));
    }
    box.addEventListener('click', function (e) { var el = e.target.closest('.ft-node'); if (el && el._n) act(el._n); });
    box.addEventListener('pointerover', function (e) { if (e.pointerType === 'touch') return; var el = e.target.closest('.ft-node'); if (el) showTip(el); });
    box.addEventListener('pointerleave', function () { if (tip) tip.hide(); });
    box.addEventListener('focusin', function (e) {
      var el = e.target.closest('.ft-node'); if (!el) return;
      focusId = el.getAttribute('data-id'); $$('.ft-node', box).forEach(function (b) { b.tabIndex = b === el ? 0 : -1; });
      if (el.matches(':focus-visible')) showTip(el);
    });
    box.addEventListener('focusout', function () { if (tip) tip.hide(); });
    box.addEventListener('keydown', function (e) {
      var el = e.target.closest('.ft-node'); if (!el || !el._n) return;
      var n = el._n, k = e.key, same = M.N.filter(function (m) { return m.lvl === n.lvl; }).sort(function (a, b) { return a.cy - b.cy; }), i = same.indexOf(n), to = null, ck = cur();
      if (k === 'ArrowDown') to = same[Math.min(same.length - 1, i + 1)];
      else if (k === 'ArrowUp') to = same[Math.max(0, i - 1)];
      else if (k === 'Home') to = same[0]; else if (k === 'End') to = same[same.length - 1];
      else if (k === 'ArrowRight') to = n.lvl === 0 ? M.by[M.sel] : n.lvl === 1 ? (n.on ? M.by['o:' + ck] : null) : n.lvl === 2 ? M.N.filter(function (m) { return m.lvl === 3; })[0] : null;
      else if (k === 'ArrowLeft') to = n.lvl === 3 ? M.by['d:' + ck] : n.lvl === 2 ? M.by[M.sel] : n.lvl === 1 ? M.N[0] : null;
      else if (k === 'Escape' && path.length > 1) { e.preventDefault(); up(); return; }
      if (!/^Arrow|^Home$|^End$/.test(k)) return;
      e.preventDefault();
      if (to && els[to.id]) els[to.id].focus();
    });
    crumbs.addEventListener('click', function (e) { var b = e.target.closest('button[data-i]'); if (!b) return; var i = Number(b.getAttribute('data-i')), k = path[i + 1]; path = path.slice(0, i + 1); changed(k ? 'c:' + cur() + ':' + k : null); });
    function find(text) {
      var t = String(text || '').trim().toLowerCase(); if (!t) return;
      var hit = X.names.filter(function (n) { return n.name.toLowerCase() === t || n.key === keyOf(t) || shortName(n.name).toLowerCase() === t; })[0] || X.names.filter(function (n) { return n.name.toLowerCase().indexOf(t) >= 0; })[0];
      if (hit) { q.value = ''; goTo(hit.key); } else msg.textContent = 'No repository matching "' + text + '".';
    }
    q.addEventListener('change', function () { find(q.value); });
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); find(q.value); } });
    function setFocus(l) {
      lvl = l || 0;
      if (lvl) canvas.setAttribute('data-focus', lvl); else canvas.removeAttribute('data-focus');
      $$('.ft-step', host).forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-lvl')) === lvl)); });
    }
    $$('.ft-step', host).forEach(function (b) { b.addEventListener('click', function () { var l = Number(b.getAttribute('data-lvl')); setFocus(lvl === l ? 0 : l); }); });
    setFocus(lvl);
    render(false);
    playOnce(canvas, function (a) { if (a) { play(canvas); setTimeout(function () { canvas.classList.add('is-settled'); }, 1200); } });
    var tm = null;
    env.listen(window, 'resize', function () { clearTimeout(tm); tm = setTimeout(function () { if (canvas.clientWidth !== lastW) render(false); }, 120); });
    return { open: function (k) { if (keyOf(k) !== cur() || path.length > 1) goTo(k, true); }, focus: setFocus, el: host, key: cur };
  }

  /* ---------- Trade model for a contest ---------- */
  function tradeModel(c, row) {
    var d = data(c);
    if (d.model) return d.model;
    var base = { source: 'deep', id: null, chainId: '10', chain: 'OP Mainnet', collateral: (DP.app && DP.app.collateral) || 'sUSDS', liquidityUSD: null, resolved: c.status !== 'live', status: c.status };
    var r = row || d.rows[0];
    // Deep: every outcome says where it is on Seer (`seer`), and `on` what its link calls it
    if (d.kind === 'orig') return Object.assign(base, { title: r.name + ': share of original work', outcomes: [{ name: 'More original', price: r.value, seer: r.seer, on: shortName(r.name) }, { name: 'Less original', price: r.down, seer: r.seerDown, on: shortName(r.name) }] });
    if (d.kind === 'deps') return Object.assign(base, { title: r.name + ': weight of each dependency', outcomes: r.deps.map(function (x) { return { name: x[0], price: x[1] * 100, seer: x[2] }; }) });
    return Object.assign(base, { title: c.label, outcomes: d.rows.map(function (r) { return { name: r.name, price: r.value, seer: r.seer }; }) });
  }


  /* ---------- Second view: Calibration (market weight against jury weight) or Calls (binary results). SPEC-v5 §D.1 ---------- */
  function altKind(c) {
    var d = data(c);
    if (d.kind === 'weight' && d.rows.some(function (r) { return isNum(r.jury) && isNum(r.value); })) return 'cal';
    if ((d.kind === 'odds' || d.kind === 'ballot') && d.rows.some(function (r) { return r.hit != null; })) return 'calls';
    return null;
  }
  function pp(v) { return fmt.num(v, 1) + ' pp'; }
  function singular(w) { return w.replace(/ies$/, 'y').replace(/s$/, ''); }
  function narrowDV() { return window.matchMedia('(max-width: 767px)').matches; }

  function calibration(host, c, act) {
    var d = data(c), ax = c.valuesApproximate ? '≈' : '', unit = unitWord(c), one = singular(unit), dg = d.model ? 1 : 2;
    var rows = d.rows.map(function (r, i) { return { r: r, i: i, diff: r.jury - r.value }; }).filter(function (x) { return isNum(x.r.jury) && isNum(x.r.value); });
    rows.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    var mean = rows.reduce(function (t, x) { return t + Math.abs(x.diff); }, 0) / rows.length, big = rows[0].r;
    var of = Math.max(c.outcomeCount || 0, d.count || 0);
    var scope = rows.length < of ? (c.id === 'round1' ? 'the ' + n0(rows.length) + ' ' + unit + ' with the most jury weight, of ' + n0(of) : n0(rows.length) + ' of ' + n0(of) + ' ' + unit + ' have both a price and a jury weight') : 'all ' + n0(rows.length) + ' ' + unit;
    var fields = c.id === 'round1' ? 'Round 1 results, market weight and jury weight per repository' : c.id === 'octant' ? 'the Octant contest results, market weight and jury weight per project' : 'the juror-weight market, outcome price and payout';
    host.innerHTML = '<figure class="dv dp-cal" role="figure" aria-labelledby="dp-cal-h">' +
      '<div class="dv-head"><h3 class="dv-title" id="dp-cal-h">Market weight against jury weight, one dot per ' + esc(one) + '</h3>' +
      '<p class="dv-sum">On average the market was <b>' + ax + esc(pp(mean)) + '</b> off per ' + esc(one) + ' (' + esc(scope) + '). The largest miss: <b>' + esc(big.name) + '</b>, market ' + ax + esc(pct(big.value, dg)) + ', jury ' + ax + esc(pct(big.jury, dg)) + '.</p></div>' +
      '<ul class="dv-legend"><li><span class="dv-sw" aria-hidden="true"></span>one ' + esc(one) + '</li><li><span class="dv-sw dv-sw--line" aria-hidden="true"></span>market and jury agree</li></ul>' +
      '<div class="dv-plot dp-cal-plot"></div>' +
      '<p class="dv-note">The jury\'s weights settle the market. Being far from the jury is where traders lost money.</p>' +
      '<p class="dv-source">Source: ' + esc(fields) + '. ' + K.snapHTML() + '</p></figure>';
    var plot = $('.dp-cal-plot', host), narrow = narrowDV();
    var S = Math.max(240, Math.min(520, plot.parentNode.clientWidth - (narrow ? 0 : 32))), L = 58, B = 46, T = 10, R = 14, inner = S - L - R;
    var max = 0; rows.forEach(function (x) { max = Math.max(max, x.r.value, x.r.jury); });
    var step = DV.niceStep(max, narrow ? 4 : 6), dom = Math.ceil(max / step) * step || 1;
    function sx(v) { return L + inner * v / dom; } function sy(v) { return T + inner - inner * v / dom; }
    var g = '';
    for (var v = 0; v <= dom + 1e-9; v += step) {
      g += '<line class="dv-grid" x1="' + sx(v) + '" x2="' + sx(v) + '" y1="' + T + '" y2="' + (T + inner) + '"/><line class="dv-grid" x1="' + L + '" x2="' + (L + inner) + '" y1="' + sy(v) + '" y2="' + sy(v) + '"/>';
      g += '<text class="dv-tick" x="' + sx(v) + '" y="' + (T + inner + 18) + '" text-anchor="middle">' + fmt.num(v, step < 1 ? 1 : 0) + '%</text><text class="dv-tick" x="' + (L - 8) + '" y="' + (sy(v) + 4) + '" text-anchor="end">' + fmt.num(v, step < 1 ? 1 : 0) + '%</text>';
    }
    g += '<line class="dv-axis" x1="' + L + '" x2="' + (L + inner) + '" y1="' + (T + inner) + '" y2="' + (T + inner) + '"/><line class="dv-axis" x1="' + L + '" x2="' + L + '" y1="' + T + '" y2="' + (T + inner) + '"/>';
    g += '<line class="dv-ref" x1="' + sx(0) + '" y1="' + sy(0) + '" x2="' + sx(dom) + '" y2="' + sy(dom) + '"/>';
    g += '<text class="dv-corner" x="' + (L + 8) + '" y="' + (T + 16) + '">jury gave more</text><text class="dv-corner" x="' + (L + inner - 8) + '" y="' + (T + inner - 10) + '" text-anchor="end">market gave more</text>';
    g += '<text class="dv-axis-label" x="' + (L + inner / 2) + '" y="' + (T + inner + 40) + '" text-anchor="middle">Market weight, last price %</text>';
    g += '<text class="dv-axis-label" transform="translate(12 ' + (T + inner / 2) + ') rotate(-90)" text-anchor="middle">Jury weight %</text>';
    var H = T + inner + B;
    plot.style.width = S + 'px'; plot.style.height = H + 'px';
    plot.innerHTML = DV.svg(S, H, g);
    var pts = rows.map(function (x) {
      var r = x.r, more = x.diff >= 0 ? 'jury gave ' + pp(Math.abs(x.diff)) + ' more' : 'market gave ' + pp(Math.abs(x.diff)) + ' more';
      return { x: sx(r.value), y: sy(r.jury), row: x, aria: r.name + ': market ' + pct(r.value, dg) + ', jury ' + pct(r.jury, dg) + ', ' + more,
        tip: '<b class="dv-tip-h">' + esc(r.name) + '</b><span>Market ' + ax + esc(pct(r.value, dg)) + ' · jury ' + ax + esc(pct(r.jury, dg)) + '</span><span>' + esc(more.charAt(0).toUpperCase() + more.slice(1)) + '</span>' };
    });
    DV.points(plot, pts, { label: 'Market weight against jury weight, ' + n0(pts.length) + ' ' + unit + ', largest gap first', sheet: 'dp-dv-sheet', act: function (p) { act(p.row.i); }, actLabel: function () { return c.status === 'live' ? 'Trade in the tree →' : 'Show in the tree →'; } });
    DV.labels(plot, pts.slice(0, narrow ? 3 : 6).map(function (p) { return { x: p.x, y: p.y, text: shortName(p.row.r.name) }; }), pts, { l: L + 2, t: T, r: L + inner, b: T + inner }, [{ l: L, t: T, r: L + 110, b: T + 22 }, { l: L + inner - 120, t: T + inner - 26, r: L + inner, b: T + inner }]);
  }

  function calls(host, c, act) {
    // Deep: this contest's own figures, over the rows that have a result
    var d = data(c), zg = mw.zcashGrantsByContest && mw.zcashGrantsByContest[c.id] || {}, isZ = d.kind === 'odds', unit = unitWord(c), one = singular(unit);
    var rows = d.rows.map(function (r, i) { return { r: r, i: i, won: isZ ? r.flag === 'funded' : r.hit === true }; }).filter(function (x) { return isNum(x.r.value) && x.r.hit != null; });
    rows.sort(function (a, b) { return a.r.value - b.r.value; });
    var wonN = rows.filter(function (x) { return x.won; }).length;
    var sum = isZ
      ? 'Called <b>' + n0(rows.length - zg.calledWrongAt50pct) + ' of ' + n0(rows.length) + '</b> right at the 50% line · Brier ' + esc(fmt.num(zg.brierScore, 2)) + ' over the final prices (0 is perfect, always saying 50% gives 0.25).'
      : 'The favourite won <b>' + n0(wonN) + ' of ' + n0(rows.length) + '</b> questions.';
    var open = d.rows.filter(function (r) { return isNum(r.value) && !r.flag; }).length;
    if (open) sum += ' ' + n0(open) + ' without a result yet ' + (open === 1 ? 'is' : 'are') + ' left out.';
    var wonWord = isZ ? 'funded' : 'favourite won', lostWord = isZ ? 'not funded' : 'favourite lost';
    host.innerHTML = '<figure class="dv dp-calls" role="figure" aria-labelledby="dp-calls-h">' +
      '<div class="dv-head"><h3 class="dv-title" id="dp-calls-h">' + (isZ ? 'Final YES price per proposal' : 'The favourite\'s price per question') + '</h3><p class="dv-sum">' + sum + '</p></div>' +
      '<ul class="dv-legend"><li><span class="dv-sw" aria-hidden="true"></span>' + esc(wonWord) + '</li><li><span class="dv-sw dv-sw--hollow" aria-hidden="true"></span>' + esc(lostWord) + '</li><li><span class="dv-sw dv-sw--line" aria-hidden="true"></span>50%</li></ul>' +
      '<div class="dv-plot dp-calls-plot"></div>' +
      '<p class="dv-note">' + (isZ ? 'The coinholder vote settles each market. A price on the wrong side of 50% is where traders lost money.' : 'The coinholder poll settles each question. A favourite that lost is where its traders lost money.') + '</p>' +
      '<p class="dv-source">Source: ' + esc(isZ ? 'each proposal\'s final YES price and whether it was funded' : 'each question\'s favourite, its final price and whether it won') + '. ' + K.snapHTML() + '</p></figure>';
    var plot = $('.dp-calls-plot', host), narrow = narrowDV();
    var W = Math.max(240, plot.parentNode.clientWidth - (narrow ? 0 : 32)), L = 10, R = 14, inner = W - L - R, gap = 13;
    function sx(v) { return L + inner * v / 100; }
    var xs = rows.map(function (x) { return sx(x.r.value); }), lanes = DV.dodge(xs, gap, false), top = Math.max.apply(null, lanes.concat([0]));
    var T = 30, base = T + top * gap + 8, H = base + 52;
    var g = '';
    [0, 25, 50, 75, 100].forEach(function (v) { if (narrow && (v === 25 || v === 75)) return; g += '<line class="dv-grid" x1="' + sx(v) + '" x2="' + sx(v) + '" y1="' + (T - 8) + '" y2="' + (base + 8) + '"/><text class="dv-tick" x="' + sx(v) + '" y="' + (base + 26) + '" text-anchor="' + (v === 0 ? 'start' : v === 100 ? 'end' : 'middle') + '">' + v + '%</text>'; });
    g += '<line class="dv-axis" x1="' + L + '" x2="' + (L + inner) + '" y1="' + (base + 8) + '" y2="' + (base + 8) + '"/><line class="dv-ref" x1="' + sx(50) + '" x2="' + sx(50) + '" y1="' + (T - 22) + '" y2="' + (base + 8) + '"/>';
    if (isZ) g += '<text class="dv-corner" x="' + (sx(50) - 8) + '" y="' + (T - 10) + '" text-anchor="end">← market said no</text><text class="dv-corner" x="' + (sx(50) + 8) + '" y="' + (T - 10) + '">market said yes →</text>';
    g += '<text class="dv-axis-label" x="' + (L + inner / 2) + '" y="' + (base + 46) + '" text-anchor="middle">' + (isZ ? 'Final YES price %' : 'The favourite\'s final price %') + '</text>';
    plot.style.width = W + 'px'; plot.style.height = H + 'px';
    plot.innerHTML = DV.svg(W, H, g);
    var pts = rows.map(function (x, k) {
      var r = x.r, right = isZ ? (r.value >= 50) === x.won : x.won;
      return { x: xs[k], y: base - lanes[k] * gap, row: x, cls: x.won ? '' : 'is-hollow',
        aria: r.name + ': ' + pct(r.value) + (isZ ? ' yes, ' : ', ') + (x.won ? wonWord : lostWord) + (isZ ? ', market ' + (right ? 'called it' : 'missed') : ''),
        tip: '<b class="dv-tip-h">' + esc(r.name) + '</b><span>' + esc(pct(r.value)) + (isZ ? ' yes' : '') + ' · ' + esc(x.won ? wonWord : lostWord) + '</span>' + (isZ ? '<span>' + (right ? 'The market called it' : 'The market missed') + '</span>' : '') };
    });
    DV.points(plot, pts, { label: (isZ ? 'Final YES price per proposal' : 'The favourite\'s price per question') + ', lowest first', sheet: 'dp-dv-sheet', act: function (p) { act(p.row.i); }, actLabel: function () { return 'Show in the tree →'; } });
  }

  /* ---------- Pages ---------- */
  /* The app renders the shell and calls the page function itself (see src/infofi/DeepPage.tsx) */

  function contestCard(c) {
    var d = data(c), live = c.status === 'live';
    var priced = !!d.rows[0];
    var lead = priced ? '<p class="dp-card-lead"><span class="dp-card-k">' + (d.kind === 'orig' ? 'Most original' : d.kind === 'odds' ? 'Highest yes' : d.kind === 'ballot' ? 'Top favourite' : d.kind === 'deps' ? 'Largest dependency share' : 'Leads') + '</span> ' + esc(d.kind === 'deps' ? d.rows[0].flag + ' in ' + shortName(d.rows[0].name) : shortName(d.rows[0].name)) + ' <b>' + esc(d.kind === 'orig' ? pct(d.rows[0].value, 0) : pct(d.rows[0].value)) + '</b></p>' : '<p class="dp-card-lead dp-card-lead--none">' + (live ? 'Live' : 'Ended') + ' · prices not published</p>';
    return '<li class="dp-card' + (live ? ' dp-card--live' : '') + (priced ? '' : ' dp-card--bare') + '"><a class="dp-card-a" href="/contests/' + encodeURIComponent(c.id) + '">' +
      '<span class="dp-card-top">' + statusBadge(c) + (c.valuesApproximate ? '<span class="dp-approx" title="Deep shows these values as approximate">≈ values</span>' : '') + '</span>' +
      (priced ? '<span class="dp-card-tree">' + miniTree(c) + '</span>' : '') +
      '<span class="dp-card-body"><span class="dp-card-title">' + esc(c.label) + '</span>' + lead +
      '<span class="dp-card-meta">' + esc([n0(c.outcomeCount) + ' ' + unitWord(c), isNum(c.volumeUsd) ? usd(c.volumeUsd, c.valuesApproximate) + ' traded' : '', c.leaderboardWallets ? n0(c.leaderboardWallets) + ' wallets' : ''].filter(Boolean).join(' · ')) + '</span></span>' +
      (live ? '<span class="ef-btn ef-btn--secondary ef-btn--pill dp-card-cta" aria-hidden="true">Open the contest</span>' : '<span class="dp-card-go" aria-hidden="true">Open →</span>') +
      '</a></li>';
  }

  function pageIndex() {
    var lb = DP.leaderboard || {};
    var liveCs = CONTESTS.filter(function (c) { return c.status === 'live'; });
    $('#dp-cards-live').innerHTML = liveCs.map(contestCard).join('');
    $('#dp-cards-live').hidden = !liveCs.length;
    var runC = CONTESTS.filter(function (c) { return c.csv && c.status === 'live'; })[0] || null;
    var ft = ixTree();
    ixLeaders(lb);
    ixRun(runC);
    return {
      showRepo: function (key) {
        if (!ft) return;
        ft.open(key);
        requestAnimationFrame(function () { $('#dp-ft').scrollIntoView({ block: 'start' }); });
      }
    };
  }

  function pageEnded() {
    var endedCs = CONTESTS.filter(function (c) { return c.status !== 'live'; });
    $('#dp-cards').innerHTML = endedCs.map(contestCard).join('');
    $('#dp-ix-contests').hidden = !endedCs.length;
    $('#dp-snap').innerHTML = K.snapHTML();
    var showMap = ixMap();
    ixCal();
    return { showMap: showMap };
  }

  /* ---------- Index sections (SPEC-v11 §2): each object plays once when half in view ---------- */
  // Tall objects count as in view once they fill half the viewport
  function playOnce(el, fn) {
    if (!el) return;
    if (K.rm() || !('IntersectionObserver' in window)) { fn(false); return; }
    el.classList.add('is-armed');
    var io = new IntersectionObserver(function (es) {
      var e = es[0];
      if (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= window.innerHeight * 0.5) { io.disconnect(); fn(true); }
    }, { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
    io.observe(el);
  }
  function play(el) { void el.offsetWidth; el.classList.add('is-playing'); }

  function ixTree() {
    var sec = $('#dp-ft'), repo = K.qs('repo');
    if (!DT) { sec.hidden = true; return null; }
    var ft = fundTree($('#dp-ft-host'), { start: repo || null, onOpen: function (k) { setQS({ repo: k }); } });
    if (!ft) { sec.hidden = true; return null; }
    if (repo) requestAnimationFrame(function () { sec.scrollIntoView({ block: 'start' }); });
    return ft;
  }
  // The map is on the Ended contests page; a tile's repository opens in the start page's funding tree
  function ixMap() {
    var sec = $('#dp-map'), host = $('#dp-map-host'), deep = K.qs('view') === 'map', drawn = null, l1 = contest('round2-l1');
    $('#dp-map-line').textContent = [l1 ? l1.label : 'Round 2 · L1', 'Ethereum', l1 ? n0(l1.outcomeCount) + ' repositories' : ''].filter(Boolean).join(' · ');
    function build() { if (!drawn) drawn = repoMap(host, function (k) { env.navigate('/?repo=' + encodeURIComponent(k)); }); }
    function show() { build(); requestAnimationFrame(function () { sec.scrollIntoView({ block: 'start' }); }); }
    if (deep) { show(); return show; }
    if (!('IntersectionObserver' in window)) { build(); return show; }
    var near = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return;
      near.disconnect(); build();
      playOnce(host, function (anim) { if (anim) play(host); });
    }, { rootMargin: '600px 0px' });
    near.observe(sec);
    return show;
  }

  function ixCal() {
    var c = contest('octant'), host = $('#dp-cal-host'), sec = $('#dp-cal');
    if (!c || altKind(c) !== 'cal') { sec.hidden = true; return; }
    var rows = data(c).rows.filter(function (r) { return isNum(r.jury) && isNum(r.value); });
    var mean = rows.reduce(function (t, r) { return t + Math.abs(r.jury - r.value); }, 0) / rows.length;
    $('#dp-cal-line').textContent = c.label + ', ' + n0(rows.length) + ' ' + unitWord(c) + ': mean gap ' + (c.valuesApproximate ? '≈' : '') + pp(mean);
    var lastW = 0;
    function draw() {
      lastW = host.clientWidth;
      calibration(host, c, function () { env.navigate('/contests/' + encodeURIComponent(c.id) + '?view=calibration'); });
      // Each point starts on the diagonal (x + y = the reference line's x1 + y1) and moves to its place
      var ref = $('.dv-ref', host), k = ref ? Number(ref.getAttribute('x1')) + Number(ref.getAttribute('y1')) : 0;
      $$('.dv-pt', host).forEach(function (b) {
        var x = parseFloat(b.style.left), y = parseFloat(b.style.top), t = (k - x - y) / 2;
        b.style.setProperty('--dx', t.toFixed(1) + 'px'); b.style.setProperty('--dy', t.toFixed(1) + 'px');
      });
    }
    draw();
    playOnce(host, function (anim) { if (anim) play(host); });
    var tm = null;
    env.listen(window, 'resize', function () { clearTimeout(tm); tm = setTimeout(function () { if (host.clientWidth !== lastW) draw(); }, 120); });
  }

  function ixLeaders(lb) {
    var rows = (lb.rows || []).slice().sort(function (a, b) { return (b.pnlUsd || 0) - (a.pnlUsd || 0); }).slice(0, 5), list = $('#dp-lb-list');
    if (!rows.length) { $('#dp-lb').hidden = true; return; }
    $('#dp-lb-h').textContent = n0(lb.wallets) + ' wallets, ranked by profit.';
    $('#dp-lb-when').textContent = 'All time, in USD, ' + fmt.date(lb.updatedAt);
    var max = Math.max.apply(null, rows.map(function (r) { return r.pnlUsd || 0; })) || 1;
    list.innerHTML = rows.map(function (r, i) {
      var label = r.label || fmt.address(r.address), isAddr = /^0x/i.test(label);
      var meta = (r.pnlUsd > 0 ? '+' : '') + fmt.usd(r.pnlUsd, { digits: 0 }) + ' · ' + pct(r.roiPct, 0) + ' ROI · ' + n0(r.marketCount) + ' market' + (r.marketCount === 1 ? '' : 's');
      return '<li style="--i:' + i + '"><span class="dp-lbb-who">' + I.identicon(r.address) + '<span class="' + (isAddr ? 'ef-mono ' : '') + 'dp-lbb-name" title="' + esc(r.address) + '">' + esc(label) + '</span></span>' +
        '<span class="dp-lbb-track"><span class="dp-lbb-bar" style="width:' + (100 * Math.max(0, r.pnlUsd) / max).toFixed(1) + '%"></span></span>' +
        '<span class="dp-lbb-v">' + esc(meta) + '</span></li>';
    }).join('');
    $('#dp-lb .dp-sec-more').insertAdjacentHTML('beforeend', K.snapHTML());
    playOnce(list, function (anim) { if (anim) play(list); });
  }

  // The contest's own example file, typed in; each row's bar moves from the market price to the file's number
  function ixRun(c) {
    var sec = $('#dp-run'), box = $('#dp-csv-play');
    if (!c || !c.csv) { sec.hidden = true; return; }
    $('#dp-run-more').setAttribute('href', '/run?id=' + encodeURIComponent(c.id) + '&with=csv');
    $('#dp-run .dp-sec-more').insertAdjacentHTML('beforeend', K.snapHTML());
    var heads = c.csv.headers.split(',').map(function (h) { return h.trim().toLowerCase(); }), vi = heads.indexOf(c.csv.valueColumn), ki = heads.indexOf('repo');
    var price = {}; data(c).rows.forEach(function (r) { price[r.key] = r.value; });
    var lines = [c.csv.headers].concat(c.csv.exampleRows || []), at = 0;
    var html = lines.map(function (ln, i) {
      var delay = at * 30; at += ln.length;
      var code = '<code class="dp-csv-ln" style="--n:' + ln.length + ';--d:' + delay + 'ms">' + esc(ln) + '</code>';
      if (!i) return '<div class="dp-csv-row dp-csv-row--h">' + code + '</div>';
      var cells = splitLine(ln), raw = parseFloat(cells[vi]), you = c.csv.valueColumn === 'percent' ? raw : raw * 100, key = keyOf(cells[ki]), mkt = price[key];
      var name = shortName(key), has = isNum(mkt);
      var aria = name + ': your file ' + pct(you, 0) + (has ? ', market ' + pct(mkt, 0) : ', no market price in this snapshot');
      return '<div class="dp-csv-row">' + code +
        '<span class="dp-csv-bar" role="img" aria-label="' + esc(aria) + '" style="--from:' + ((has ? mkt : 0) / 100).toFixed(4) + ';--to:' + (you / 100).toFixed(4) + ';--d:' + (at * 30) + 'ms">' +
        '<span class="dp-csv-track">' + (has ? '<span class="dp-csv-mkt" style="left:' + mkt.toFixed(2) + '%"></span>' : '') + '<span class="dp-csv-fill"></span></span>' +
        '<span class="dp-csv-v">' + (has ? '<span class="dp-csv-was">market ' + esc(pct(mkt, 0)) + ' →</span> ' : '') + esc(pct(you, 0)) + ' original</span></span></div>';
    }).join('');
    box.innerHTML = '<div class="dp-csv-file" role="button" tabindex="0" aria-label="Replay the example file"><p class="dp-csv-name">deep-' + esc(c.id) + '.csv</p>' + html + '</div>';
    var file = $('.dp-csv-file', box);
    function replay() { if (K.rm() || !file.classList.contains('is-playing')) return; file.classList.remove('is-playing'); play(file); }
    file.addEventListener('click', replay);
    file.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); replay(); } });
    playOnce(file, function (anim) { if (anim) play(file); });
  }

  function setQS(o) {
    try {
      var u = new URL(window.location.href);
      Object.keys(o).forEach(function (k) { if (o[k]) u.searchParams.set(k, o[k]); else u.searchParams.delete(k); });
      history.replaceState(null, '', u);
    } catch (e) { /* file:// may refuse */ }
  }

  // Deep: 'reading' while the pool figures load, 'unread' when a read failed; neither means the contest has none
  function figureWord(c, what) { return c.figureNote === 'reading' ? 'reading ' + what + '…' : c.figureNote === 'unread' ? 'couldn\'t read ' + what : what + ' not published'; }
  function pageContest() {
    var id = env.contestId || '', c = contest(id), notice = $('#dp-notice');
    if (!c) {
      var hidden = (DP.contests || []).filter(function (x) { return x.id === id; })[0];
      c = hidden && hidden.replacedBy ? contest(hidden.replacedBy) : LIVE;
      if (id) { notice.hidden = false; notice.innerHTML = U.icon('info', { size: 16 }) + '<span>' + esc(hidden && hidden.notice ? hidden.notice : 'No contest called "' + id + '".') + ' Showing ' + esc(c.label) + '.</span>'; }
    }
    var d = data(c);
    env.setTitle(c.label + ' · Deep by Seer');
    $('#dp-status').innerHTML = statusBadge(c) + '<span class="if-chain" data-chain="10">OP Mainnet</span><span>' + esc((DP.app && DP.app.collateral) || 'sUSDS') + '</span>';
    $('#dp-h1').textContent = c.label;
    $('#dp-q').textContent = question(c);
    $('#dp-stats').innerHTML = [
      [n0(c.outcomeCount || d.count), unitWord(c)],
      [isNum(c.volumeUsd) ? usd(c.volumeUsd, c.valuesApproximate) : '-', isNum(c.volumeUsd) ? 'traded' : figureWord(c, 'volume')],
      [isNum(c.liquidityUsd) ? usd(c.liquidityUsd, c.valuesApproximate) : '-', isNum(c.liquidityUsd) ? 'in pools' : figureWord(c, 'liquidity')],
      [c.leaderboardWallets ? n0(c.leaderboardWallets) : '-', 'wallets traded it']
    ].map(function (s) { return '<div><dt>' + esc(s[1]) + '</dt><dd>' + esc(s[0]) + '</dd></div>'; }).join('');
    // Deep: only an ended contest has these two; an open one has the app's "Trade with CSV" button instead
    var runA = $('#dp-run');
    if (runA) { if (c.csv) runA.setAttribute('href', '/run?id=' + encodeURIComponent(c.id)); else { runA.setAttribute('href', '/run'); runA.textContent = 'Trade in a live contest →'; /* Deep: the page's new name */ } }
    var dl = $('#dp-csv');
    if (dl) if (c.csv) csvLink(dl, c); else dl.hidden = true;
    if (c.notice) { notice.hidden = false; notice.innerHTML = U.icon('info', { size: 16 }) + '<span>' + esc(c.notice) + '</span>'; }

    $('#dp-legend').innerHTML = legend(c, false);
    $('#dp-hint').textContent = c.status === 'live' ? 'Pick a row to trade it.' : 'Pick a row to see it.';
    var host = $('#dp-tree'), side = $('#dp-side'), sheetBody = $('#dp-sheet-body'), panel = null, ft = null, chart = null;
    var TREE_LVL = { 'round2-l1': 1, round3: 2, round2: 2, 'round2-l2': 3 }, withTree = !!DT && !!TREE_LVL[c.id];
    var row0 = withTree && d.rows.filter(function (r) { return r.key === 'ethereum/go-ethereum'; })[0] || d.rows[0] || null;
    // Deep: the row picked before new data redrew the page
    if (env.picked && env.picked.key) row0 = d.rows.filter(function (r) { return r.key === env.picked.key; })[0] || row0;
    var current = row0, perRepo = d.kind === 'orig' || d.kind === 'deps';
    function mount() {
      var target = K.narrow() ? sheetBody : side, other = target === side ? sheetBody : side;
      other.innerHTML = '';
      if (!d.rows.length) { panel = K.trade(target, d.model || null, {}); target.insertAdjacentHTML('afterbegin', '<div class="sa-notice">' + U.icon('info', { size: 16 }) + '<span>No published prices to trade for ' + esc(c.label) + '.</span></div>'); return; }
      var m = tradeModel(c, current);
      panel = K.trade(target, m, { unit: unitWord(c), outcome: d.kind === 'orig' ? 'More original' : d.kind === 'deps' ? current.deps[0][0] : current && current.name, onPick: function (name) { if (perRepo) return; var i = d.rows.map(function (r) { return r.name; }).indexOf(name); if (i >= 0) t.select(i); } });
      // One market per repository: the picker covers every repository in the round. Deep: an open contest
      // has it whatever its rows are, for the card trades one of them
      if (perRepo || (c.status === 'live' && d.rows.length > 1)) {
        var one = singular(unitWord(c));
        target.insertAdjacentHTML('afterbegin', '<label class="ef-field dp-pick"><span class="ef-field-label">' + esc(one.charAt(0).toUpperCase() + one.slice(1)) + ' · ' + n0(d.rows.length) + '</span><span class="sa-select"><select class="ef-input">' +
          d.rows.map(function (r, i) { return '<option value="' + i + '"' + (r === current ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('') + '</select></span></label>');
        $('.dp-pick select', target).addEventListener('change', function (e) { var i = Number(e.target.value); t.select(i); onPick(d.rows[i], true); if (perRepo) $('.dp-pick select', target).focus({ preventScroll: true }); /* Deep: it was drawn anew */ });
      }
    }
    // quiet: no trade sheet on phones; from: the view that asked, which is already in step
    function onPick(r, quiet, from) {
      current = r;
      if (env.picked) env.picked.key = r.key;
      if (perRepo) mount(); else if (panel) panel.select(r.name);
      var box = $('.dp-pick select', K.narrow() ? sheetBody : side);
      if (box) box.value = String(d.rows.indexOf(r));
      $('#dp-tradebar-label').textContent = (c.status === 'live' ? 'Trade ' : 'Redeem · ') + shortName(r.name);
      if (ft && from !== 'ft') ft.open(r.key);
      if (chart && chart.mark) chart.mark(d.rows.indexOf(r));
      if (!quiet && K.narrow()) U.sheet.open($('#dp-sheet'));
    }
    // Deep: the top 15, then "Show all"; the filter box searches every row
    var t = tree(host, c, { onSelect: function (r) { onPick(r); }, search: true, limit: 15,
      mine: env.mine ? function (r) { return env.mine(c.id, r); } : null, holdings: env.holdings, asked: env.asked, pageOf: env.pageOf });
    if (env.onTree) env.onTree(t);
    if (row0) t.select(d.rows.indexOf(row0), true);
    mount();
    var mq = window.matchMedia('(max-width: 1023px)');
    env.listen(mq, 'change', mount);
    var bar = $('#dp-tradebar');
    if (d.rows.length) { bar.hidden = false; env.tradebar(true); $('#dp-tradebar-label').textContent = (c.status === 'live' ? 'Trade ' : 'Redeem · ') + shortName(row0.name); }
    else { bar.hidden = false; env.tradebar(true); $('#dp-tradebar-label').textContent = c.status === 'live' ? 'Trade' : 'Redeem'; }
    $('#dp-trade-cta').addEventListener('click', function () {
      if (K.narrow()) U.sheet.open($('#dp-sheet')); else if (panel) { side.scrollIntoView({ block: 'nearest', behavior: K.rm() ? 'auto' : 'smooth' }); panel.focus(); }
    });
    $('#dp-trade-cta').textContent = c.status === 'live' ? 'Trade a repository' : 'Redeem a position';
    if (d.kind === 'odds' || d.kind === 'ballot') $('#dp-trade-cta').textContent = c.status === 'live' ? 'Trade an outcome' : 'Redeem a position';

    if (withTree) {
      var fsec = $('#dp-ft');
      fsec.hidden = false;
      ft = fundTree($('#dp-ft-host'), {
        orig: c.id === 'round2' ? 'r2' : 'r3', focus: TREE_LVL[c.id], start: row0 ? row0.key : null,
        onOpen: function (k) { var i = d.rows.map(function (r) { return r.key; }).indexOf(k); if (i >= 0 && d.rows[i] !== current) { t.select(i); onPick(d.rows[i], true, 'ft'); } },
        onLeaf: function (name, owner) { if (d.kind === 'deps' && panel && current && current.key === owner) panel.select(name); }
      });
      if (!ft) fsec.hidden = true;
    }

    // Jury vs market for ended contests with jury weights
    var jv = $('#dp-jury');
    var withJ = d.rows.filter(function (r) { return isNum(r.jury); });
    if (withJ.length) {
      var gaps = withJ.slice().sort(function (a, b) { return Math.abs(b.jury - b.value) - Math.abs(a.jury - a.value); }).slice(0, 5);
      var mx = Math.max.apply(null, gaps.map(function (r) { return Math.max(r.jury, r.value); })) || 1;
      jv.hidden = false;
      jv.innerHTML = '<h2 class="sa-h2">Jury against market</h2><p class="sa-lede">The five widest gaps between the last price and the jury\'s final weight.</p><ul class="dp-pairs">' + gaps.map(function (r) {
        return '<li><span class="dp-pair-name" title="' + esc(r.name) + '">' + esc(shortName(r.name)) + '</span><span class="dp-pair-bars" role="img" aria-label="' + esc('market ' + pct(r.value) + ', jury ' + pct(r.jury)) + '">' +
          '<span class="dp-pair-row"><span class="dp-pair-bar" style="width:' + (100 * r.value / mx).toFixed(1) + '%"></span><span class="dp-pair-v">market ' + esc(pct(r.value)) + '</span></span>' +
          '<span class="dp-pair-row"><span class="dp-pair-bar dp-pair-bar--j" style="width:' + (100 * r.jury / mx).toFixed(1) + '%"></span><span class="dp-pair-v">jury ' + esc(pct(r.jury)) + '</span></span></span></li>';
      }).join('') + '</ul>';
    }
    if (c.id === 'zcash' && mw.zcashGrants && isNum(mw.zcashGrants.calledWrongAt50pct)) {
      var zg = mw.zcashGrants, zn = zg.rows.filter(function (r) { return r.marketCalledIt != null; }).length;
      jv.hidden = false;
      jv.innerHTML = '<h2 class="sa-h2">How the market did</h2><p class="dp-acc"><b>' + n0(zn - zg.calledWrongAt50pct) + ' of ' + n0(zn) + '</b> proposals finished on the right side of 50%. Brier score ' + esc(fmt.num(zg.brierScore, 2)) + ' over the final prices (0 is perfect, always saying 50% gives 0.25).</p>';
    }
    var av = altView(c, d, t, onPick, host);
    chart = splitSection(c, d, function (i, keep) {
      if (av) av.tree();
      t.select(i); onPick(d.rows[i], keep, keep ? 'chart' : null);
      if (!keep && !K.narrow()) { var b = $('.dp-br[data-i="' + i + '"]', host); if (b) b.focus(); }
    });
    if (chart && chart.mark && current) chart.mark(d.rows.indexOf(current));
    var lb = DP.leaderboard && DP.leaderboard.perContest && DP.leaderboard.perContest[c.id];
    $('#dp-links').innerHTML = (lb ? '<a class="sa-link" href="/leaderboard?contest=' + encodeURIComponent(c.id) + '">Top wallets in this contest →</a>' : '') +
      (unitWord(c) === 'repositories' && !withTree ? '<a class="sa-link" href="/ended?view=map">Every repository on the map →</a>' : '') +
      '<a class="sa-link" href="' + env.guideUrl + '" target="_blank" rel="noopener noreferrer">How Deep settles →</a>' + K.snapHTML();
  }


  /* Tree | Calibration (or Calls) toggle on the contest page. ?view=calibration|calls opens the second view */
  function altView(c, d, t, onPick, host) {
    var alt = altKind(c), vt = $('#dp-v-tree'), va = $('#dp-v-alt'), h = $('#dp-tree-h'), view = 'tree', lastW = 0;
    if (!alt) return null;
    var group = $('#dp-view');
    group.hidden = false;
    $('#dp-view-alt').textContent = alt === 'cal' ? 'Calibration' : 'Calls';
    $('#dp-jury').hidden = true;
    function draw() {
      lastW = va.clientWidth;
      (alt === 'cal' ? calibration : calls)(va, c, function (i) {
        api.set('tree'); t.select(i); onPick(d.rows[i]);
        if (!K.narrow()) { var b = $('.dp-br[data-i="' + i + '"]', host); if (b) b.focus(); }
      });
    }
    function apply(v) {
      view = v === 'alt' ? 'alt' : 'tree';
      vt.hidden = view !== 'tree'; va.hidden = view === 'tree';
      // The fixed trade bar would cover the chart's lowest points; the trade sheet comes from a point's sheet instead
      var bar = $('#dp-tradebar'), showBar = view === 'tree' && d.rows.length > 0;
      bar.hidden = !showBar; env.tradebar(showBar);
      h.textContent = view === 'tree' ? 'Ranking' : alt === 'cal' ? 'Market against jury' : 'How the market called it';
      if (view === 'alt') draw();
    }
    var api = U.radios(group, apply);
    var q = K.qs('view');
    if (q === 'calibration' || q === 'calls') api.set('alt');
    var tm = null;
    env.listen(window, 'resize', function () { clearTimeout(tm); tm = setTimeout(function () { if (view === 'alt' && va.clientWidth !== lastW) draw(); }, 120); });
    return { tree: function () { if (view !== 'tree') api.set('tree'); } };
  }

  /* ---------- Contest: the round's split under the tree. act(i) picks d.rows[i] in the tree ---------- */
  function splitSection(c, d, act) {
    var sec = $('#dp-split'), fn = null;
    if (!sec) return;
    if (d.kind === 'weight' && d.rows.length) fn = splitMap;
    else if (d.kind === 'orig' && d.rows.length) fn = splitBars;
    else if (d.kind === 'ballot' && (mw.zcashNu7 || []).length) fn = splitBallot;
    else if (d.kind === 'odds' && d.rows.length) fn = splitCalls;
    if (!fn) return;
    // Shown before drawing: the treemap and the axis measure their width
    sec.hidden = false;
    return fn(sec, c, d, act);
  }
  function onResize(el, fn) {
    var w = el.clientWidth, tmr = null;
    env.listen(window, 'resize', function () { clearTimeout(tmr); tmr = setTimeout(function () { if (el.clientWidth !== w) { w = el.clientWidth; fn(); } }, 120); });
  }
  function secHead(title, line) { return '<h2 class="sa-h2" id="dp-split-h">' + esc(title) + '</h2><p class="dp-sec-line">' + esc(line) + '</p>'; }

  // Weight rounds: the treemap, sized by jury weight when published (else the market price), tinted market against jury
  function splitMap(sec, c, d, act) {
    var hasJ = d.rows.some(function (r) { return isNum(r.jury); }), unit = unitWord(c), of = Math.max(c.outcomeCount || 0, d.count || 0);
    var rows = d.rows.map(function (r, i) { return { r: r, i: i, v: hasJ ? r.jury : r.value }; }).filter(function (x) { return isNum(x.v) && x.v > 0; });
    var other = rows.filter(function (x) { return /^other repositories/i.test(x.r.name); })[0], named = rows.length - (other ? 1 : 0);
    var both = hasJ && rows.some(function (x) { return isNum(x.r.value); });
    var maxGap = rows.reduce(function (m, x) { return isNum(x.r.value) && isNum(x.r.jury) ? Math.max(m, Math.abs(x.r.value - x.r.jury)) : m; }, 0);
    var items = rows.filter(function (x) { return x !== other; }).map(function (x) {
      var r = x.r, it = { key: String(x.i), row: x.i, v: x.v, label: shortName(r.name), value: pct(x.v), aria: r.name + (hasJ ? ', jury ' + pct(r.jury) : '') + ', market ' + pct(r.value) + '. Show in the tree',
        tip: hasJ ? weightTip(r.name, r.jury, r.value) : '<span class="dv-tip-h">' + esc(r.name) + '</span><span><span class="ck-k">market</span> <b>' + esc(pct(r.value)) + '</b></span>' };
      return both ? gapTone(it, r.jury, r.value, maxGap) : it;
    });
    var restN = of - named, rest = other ? other.v : hasJ && restN > 0 ? 100 - rows.reduce(function (t, x) { return t + x.v; }, 0) : 0;
    // Jury weights sum to 100%, so the unlisted remainder is 100 minus the listed ones
    if (rest > 0.05 && restN > 0) items.push({ v: rest, label: n0(restN) + ' other ' + unit, value: pct(rest), cls: 'is-other', aria: n0(restN) + ' other ' + unit + ', jury ' + pct(rest) + ' combined',
      tip: '<span class="dv-tip-h">' + esc(n0(restN) + ' other ' + unit) + '</span><span><span class="ck-k">jury</span> <b>' + esc(pct(rest)) + '</b> combined</span>' });
    items.sort(function (a, b) { return b.v - a.v; });
    sec.innerHTML = secHead('Who gets the funding.', [c.label, n0(named) + ' of ' + n0(of) + ' ' + unit, 'sized by ' + (hasJ ? 'jury weight' : 'market price')].join(' · ')) +
      (both ? '<p class="dp-map-sum">' + keyHTML('gap') + '</p>' : '') + '<div class="dp-tm-wrap"><div class="dp-tm"></div></div>';
    var wrap = $('.dp-tm-wrap', sec), tm = $('.dp-tm', wrap);
    function draw() { var W = tm.clientWidth; paintTiles(tm, items, c.label + ', ' + unit + ' sized by ' + (hasJ ? 'jury weight' : 'market price') + ', largest first', narrowDV() ? Math.round(Math.min(520, Math.max(320, W * 1.1))) : 440); }
    draw();
    tm.addEventListener('click', function (e) { var b = e.target.closest('button.dp-tile'); if (b) act(Number(b.getAttribute('data-key'))); });
    tileTips(wrap, tm);
    playOnce(tm, function (anim) { if (anim) play(tm); });
    onResize(tm, draw);
  }

  // Originality: every repository as one column in rank order, UP (original) under DOWN (dependencies), zoomable on rank
  function splitBars(sec, c, d, act) {
    var rows = d.rows.filter(function (r) { return isNum(r.value) && isNum(r.down); }), n = rows.length, of = Math.max(c.outcomeCount || 0, d.count || 0), uid = 'sb-' + c.id;
    var yMax = Math.max(100, Math.ceil(Math.max.apply(null, rows.map(function (r) { return r.value + r.down; })) / 10) * 10);
    var dated = DT && (c.id === 'round3' || c.id === 'round2') ? 'prices read ' + treeDate() : '';
    sec.innerHTML = secHead('Original against dependencies, every repository.', [n0(n) + ' of ' + n0(of) + ' repositories', 'ranked by original', dated].filter(Boolean).join(' · ')) +
      '<div class="dp-sb-bar"><p class="dp-map-sum"><span class="dp-key"><span class="dp-key-sw is-orig" aria-hidden="true"></span>original (UP)</span><span class="dp-key"><span class="dp-key-sw is-deps" aria-hidden="true"></span>dependencies (DOWN)</span><span class="dp-key dp-key--size">UP and DOWN are separate prices</span></p>' +
      '<label class="dp-sb-find"><span class="ef-sr-only">Find a repository in the chart</span><input class="ef-input" type="search" list="' + uid + '-names" placeholder="Find a repository" autocomplete="off" spellcheck="false"></label></div>' +
      '<div class="dp-sb" role="group" aria-label="' + esc(n0(n) + ' repositories ranked by original share. Left and right arrows move, Enter picks one.') + '"><svg class="dp-sb-svg" aria-hidden="true" focusable="false"></svg></div>' +
      '<datalist id="' + uid + '-names">' + rows.map(function (r) { return '<option value="' + esc(r.name) + '"></option>'; }).join('') + '</datalist>';
    var box = $('.dp-sb', sec), svgEl = $('.dp-sb-svg', box), q = $('.dp-sb-find input', sec);
    // hi: the picked column; dim: whether the other columns fade (a search hit only)
    var L = 40, R = 10, T = 42, B = 28, hi = -1, dim = false, cur = -1, a = 0.5, b = n + 0.5, W = 0, H = 0;
    function sx(r) { return L + (r - a) / (b - a) * (W - L - R); }
    function sy(v) { return T + (H - T - B) * (1 - v / yMax); }
    function draw(na, nb) {
      if (na != null) { a = na; b = nb; }
      W = box.clientWidth; H = narrowDV() ? 240 : 300;
      var cw = (W - L - R) / (b - a), bw = Math.max(1, cw * 0.72), g = '', lab = '';
      [0, 50, 100].concat(yMax > 100 ? [yMax] : []).forEach(function (v) {
        g += '<line class="' + (v === 100 ? 'dv-ref' : 'dv-grid') + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(v).toFixed(1) + '" y2="' + sy(v).toFixed(1) + '"/><text class="dv-tick" x="' + (L - 6) + '" y="' + (sy(v) + 4).toFixed(1) + '" text-anchor="end">' + v + '%</text>';
      });
      var span = b - a, step = [1, 2, 5, 10, 20, 25].filter(function (st) { return span / st <= (narrowDV() ? 5 : 10); })[0] || 25;
      for (var r = Math.max(1, Math.ceil(a / step) * step); r <= Math.min(n, b); r += step) g += '<text class="dv-tick" x="' + sx(r).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + r + '</text>';
      if (a < 1.5) g += '<text class="dv-tick" x="' + sx(1).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">1</text>';
      g += '<line class="dv-axis" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(0) + '" y2="' + sy(0) + '"/>';
      rows.forEach(function (row, k) {
        var rk = k + 1; if (rk < a - 0.5 || rk > b + 0.5) return;
        var x = sx(rk) - bw / 2, y0 = sy(0), y1 = sy(row.value), y2 = sy(row.value + row.down), cls = (k === hi ? ' is-hi' : '') + (k === cur ? ' is-cur' : '') + (dim && hi >= 0 && k !== hi ? ' is-dim' : '');
        g += '<rect class="dp-sb-o' + cls + '" x="' + x.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, y0 - y1).toFixed(1) + '" style="--i:' + Math.min(k, 60) + '"/>' +
          '<rect class="dp-sb-d' + cls + '" x="' + x.toFixed(1) + '" y="' + y2.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, y1 - y2).toFixed(1) + '" style="--i:' + Math.min(k, 60) + '"/>';
        if (cw >= 15) lab += '<text class="dp-sb-l" transform="translate(' + (sx(rk) + 4).toFixed(1) + ' ' + (y0 - 6) + ') rotate(-90)">' + esc(shortName(row.name)) + '</text>';
      });
      if (hi >= 0 && hi + 1 >= a - 0.5 && hi + 1 <= b + 0.5) {
        var hx = Math.max(L + 40, Math.min(W - R - 40, sx(hi + 1)));
        lab += '<text class="dp-sb-hl" x="' + hx.toFixed(1) + '" y="' + (sy(rows[hi].value + rows[hi].down) - 8).toFixed(1) + '" text-anchor="middle">' + esc(shortName(rows[hi].name)) + '</text>';
      }
      svgEl.setAttribute('width', W); svgEl.setAttribute('height', H); svgEl.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      svgEl.innerHTML = g + lab;
    }
    function tipFor(k, px) {
      var r = rows[k];
      tip.show(px, sy(r.value + r.down), '<span class="dv-tip-h">' + (k + 1) + '. ' + esc(r.name) + '</span><span><b>' + esc(pct(r.value, 1)) + '</b> <span class="ck-k">original</span> · <b>' + esc(pct(r.down, 1)) + '</b> <span class="ck-k">dependencies</span></span><span class="ck-k">UP + DOWN = ' + esc(pct(r.value + r.down, 1)) + '</span>');
    }
    function idx(r) { return d.rows.indexOf(rows[r]); }
    function show(k) { cur = k; var rk = k + 1; if (rk < a || rk > b) z.set(Math.max(0.5, rk - (b - a) / 2), Math.min(n + 0.5, rk + (b - a) / 2)); else draw(); tipFor(k, sx(rk)); }
    var z = window.ChartKit ? window.ChartKit.zoom(box, { x0: 0.5, x1: n + 0.5, minSpan: 8, onChange: draw, plot: function () { return { left: L, right: W - R }; } }) : { toX: function (px) { return a + (px - L) / (W - L - R) * (b - a); }, set: draw };
    var tip = window.ChartKit ? window.ChartKit.tip(box) : { show: function () {}, hide: function () {} };
    draw();
    function at(e) { var r = box.getBoundingClientRect(), px = e.clientX - r.left, k = Math.round(z.toX(px)) - 1; return px >= L && px <= W - R && k >= 0 && k < n ? k : -1; }
    var down = null;
    box.addEventListener('pointermove', function (e) { if (e.pointerType === 'touch' || box.classList.contains('is-dragging')) return; var k = at(e); if (k >= 0) tipFor(k, sx(k + 1)); else tip.hide(); });
    box.addEventListener('pointerleave', function () { tip.hide(); });
    box.addEventListener('pointerdown', function (e) { down = e.clientX; });
    box.addEventListener('click', function (e) {
      if (e.target.closest('.ck-bar') || down == null || Math.abs(e.clientX - down) > 4) return;
      var k = at(e); if (k < 0) return;
      hi = k; dim = false; draw(); act(idx(k), true);
      if (e.pointerType === 'touch' || !e.pointerType) tipFor(k, sx(k + 1));
    });
    box.addEventListener('keydown', function (e) {
      var k = e.key, c0 = cur < 0 ? Math.max(0, Math.round(a) - 1) : cur;
      if (k === 'ArrowRight') show(Math.min(n - 1, cur < 0 ? c0 : c0 + 1));
      else if (k === 'ArrowLeft') show(Math.max(0, cur < 0 ? c0 : c0 - 1));
      else if (k === 'Home') show(0); else if (k === 'End') show(n - 1);
      else if ((k === 'Enter' || k === ' ') && cur >= 0) { hi = cur; dim = false; draw(); act(idx(cur), true); }
      else return;
      e.preventDefault();
    });
    box.addEventListener('blur', function () { cur = -1; tip.hide(); draw(); });
    function find(text) {
      var t = String(text || '').trim().toLowerCase(); if (!t) return;
      var k = rows.map(function (r) { return r.name.toLowerCase(); }).indexOf(t);
      if (k < 0) rows.some(function (r, i) { if (r.name.toLowerCase().indexOf(t) >= 0 || shortName(r.name).toLowerCase() === t) { k = i; return true; } return false; });
      if (k < 0) return;
      q.value = ''; hi = k; dim = true;
      var rk = k + 1, half = Math.min(12, n / 2);
      z.set(Math.max(0.5, rk - half), Math.min(n + 0.5, rk + half));
      draw(); act(idx(k), true);
    }
    q.addEventListener('change', function () { find(q.value); });
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); find(q.value); } });
    playOnce(box, function (anim) { if (anim) play(box); });
    onResize(box, function () { draw(); });
    return { mark: function (i) { var k = rows.indexOf(d.rows[i]); if (k === hi) return; hi = k; dim = false; draw(); } };
  }

  // Ballot: each question as one bar split by its options' final prices; the winner is marked
  function splitBallot(sec, c) {
    var qs = mw.zcashNu7 || [], tipBox;
    function fate(o) { return o.won == null ? NO_RESULT : o.won ? 'won' : 'lost'; }
    var open = qs.filter(function (q) { return q.outcomes.every(function (o) { return o.won == null; }); }).length;
    sec.innerHTML = secHead('How each question split.', (open ? [open === qs.length ? 'No final result yet' : n0(open) + ' without a final result yet'] : []).concat([n0(qs.length) + ' questions', open ? 'price per option' : 'final price per option']).join(' · ')) +
      (open === qs.length ? '' : '<p class="dp-map-sum"><span class="dp-key"><span class="dp-key-sw is-won" aria-hidden="true"></span>won</span><span class="dp-key"><span class="dp-key-sw is-lost" aria-hidden="true"></span>lost</span></p>') +
      '<ol class="dp-bal">' + qs.map(function (q) {
        return '<li><p class="dp-bal-q"><span class="dp-bal-k">' + esc(q.q) + '</span> ' + esc(q.topic) + seerLink(q.seer, 'dp-seer dp-seer--q', U.icon('arrow-up-right', { size: 14 }), 'Open ' + q.topic + ' on Seer') + '</p><div class="dp-bal-bar">' + q.outcomes.map(function (o, j) {
          var w = isNum(o.pricePct) ? o.pricePct : 0, txt = w >= 30 ? o.outcome + ' ' + pct(w, 0) : w >= 9 ? pct(w, 0) : '';
          return '<span class="dp-bal-seg' + (o.won ? ' is-won' : '') + '" style="width:' + w.toFixed(2) + '%;--i:' + j + '" tabindex="0" role="img" data-ck="' + esc('<span class="dv-tip-h">' + esc(o.outcome) + '</span><span><b>' + esc(pct(w)) + '</b> · ' + fate(o) + (o.outcome === q.favourite ? ' · favourite' : '') + '</span>') + '" aria-label="' + esc(q.topic + ': ' + o.outcome + ', ' + pct(w) + ', ' + fate(o)) + '">' +
            (o.won ? U.icon('check', { size: 12 }) : '') + (txt ? '<span class="dp-bal-t">' + esc(txt) + '</span>' : '') + '</span>';
        }).join('') + '</div></li>';
      }).join('') + '</ol>';
    tipBox = $('.dp-bal', sec);
    playOnce(tipBox, function (anim) { if (anim) play(tipBox); });
    if (!window.ChartKit) return;
    var tip = window.ChartKit.tip(tipBox);
    function show(seg, x, y) { tip.show(x, y, seg.getAttribute('data-ck')); }
    tipBox.addEventListener('pointermove', function (e) { if (e.pointerType === 'touch') return; var s = e.target.closest('.dp-bal-seg'), r = tipBox.getBoundingClientRect(); if (s) show(s, e.clientX - r.left, e.clientY - r.top); else tip.hide(); });
    tipBox.addEventListener('pointerleave', function () { tip.hide(); });
    tipBox.addEventListener('focusin', function (e) { var s = e.target.closest('.dp-bal-seg'); if (!s) return; var r = tipBox.getBoundingClientRect(), b = s.getBoundingClientRect(); show(s, b.left - r.left + Math.min(b.width / 2, 40), b.top - r.top); });
    tipBox.addEventListener('focusout', function () { tip.hide(); });
  }

  // Yes/no rounds: each proposal as a square in a 2 × 2 of the market's side of 50% against the result.
  // Deep: only proposals with a result count as called right or wrong; the others get two boxes of their own
  function splitCalls(sec, c, d, act) {
    var rows = d.rows.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) { return isNum(x.r.value); });
    var done = rows.filter(function (x) { return x.r.flag; }), open = rows.length - done.length;
    function cell(said, res, right) {
      return { said: said, res: res || NO_RESULT, right: right, xs: rows.filter(function (x) { return (x.r.value >= 50 ? 'yes' : 'no') === said && (x.r.flag || null) === res; }) };
    }
    var cells = (done.length ? [cell('yes', 'funded', true), cell('yes', 'not funded', false), cell('no', 'funded', false), cell('no', 'not funded', true)] : [])
      .concat(open ? [cell('yes', null), cell('no', null)] : []);
    var right = cells.filter(function (q) { return q.right; }).reduce(function (t, q) { return t + q.xs.length; }, 0), unit = unitWord(c);
    var line = !done.length ? ['No final result yet', n0(open) + ' ' + (open === 1 ? singular(unit) : unit)]
      : open ? [n0(right) + ' of the ' + n0(done.length) + ' with a result called right at 50%', n0(open) + ' without a result yet']
      : [n0(right) + ' of ' + n0(rows.length) + ' ' + unit + ' called right at 50%'];
    sec.innerHTML = secHead(done.length ? 'The market\'s call against the vote.' : 'The market\'s call before the result.', line.concat(['shade: ' + (open ? '' : 'final ') + 'YES price']).join(' · ')) +
      '<div class="dp-cg">' + cells.map(function (q) {
        return '<div class="dp-cg-cell' + (q.right == null ? '' : q.right ? ' is-right' : ' is-miss') + '"><p class="dp-cg-h"><span>Market ' + (q.said === 'yes' ? '≥' : '<') + ' 50% · ' + esc(q.res) + '</span><b>' + n0(q.xs.length) + '</b></p><div class="dp-cg-sq">' +
          q.xs.sort(function (a, b) { return b.r.value - a.r.value; }).map(function (x) {
            return '<button type="button" class="dp-cg-b" data-i="' + x.i + '" style="--mix:' + Math.round(10 + 0.7 * x.r.value) + '%" aria-label="' + esc(x.r.name + ', ' + pct(x.r.value) + ' yes, ' + q.res + '. Show in the tree') + '"></button>';
          }).join('') + '</div></div>';
      }).join('') + '</div>';
    var box = $('.dp-cg', sec);
    $$('.dp-cg-b', box).forEach(function (b) { b.addEventListener('click', function () { act(Number(b.getAttribute('data-i'))); }); });
    // Deep: the square of the picked row
    var marked = { mark: function (i) { $$('.dp-cg-b', box).forEach(function (b) { if (Number(b.getAttribute('data-i')) === i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }); } };
    if (!window.ChartKit) return marked;
    var tip = window.ChartKit.tip(box);
    function show(b) {
      var r = d.rows[Number(b.getAttribute('data-i'))], br = box.getBoundingClientRect(), q = b.getBoundingClientRect();
      tip.show(q.left - br.left + q.width / 2, q.top - br.top, '<span class="dv-tip-h">' + esc(r.name) + '</span><span><b>' + esc(pct(r.value)) + '</b> <span class="ck-k">yes</span> · ' + esc(r.flag || NO_RESULT) + '</span>');
    }
    box.addEventListener('pointerover', function (e) { if (e.pointerType === 'touch') return; var b = e.target.closest('.dp-cg-b'); if (b) show(b); else tip.hide(); });
    box.addEventListener('pointerleave', function () { tip.hide(); });
    box.addEventListener('focusin', function (e) { var b = e.target.closest('.dp-cg-b'); if (b) show(b); });
    box.addEventListener('focusout', function () { tip.hide(); });
    return marked;
  }

  /* ---------- Repository map: Round 2 L1 weights as a treemap; a repository opens to its Round 3 originality split ---------- */
  function repoIndex() {
    var by = {}, list = [], other = null, l1 = contest('round2-l1'), r1 = contest('round1'), r3 = contest('round3');
    function add(r) {
      if (!by[r.key]) { by[r.key] = { key: r.key, name: r.name, l1: null, l1j: null, r1: null, r1j: null, up: null, down: null }; list.push(by[r.key]); }
      return by[r.key];
    }
    if (l1) data(l1).rows.forEach(function (r) {
      if (/^other repositories/i.test(r.name)) { other = { name: 'Other repositories', jury: r.jury }; return; }
      var n = add(r); n.l1 = isNum(r.value) ? r.value : null; n.l1j = isNum(r.jury) ? r.jury : null;
    });
    if (r1) data(r1).rows.forEach(function (r) { var n = add(r); n.r1 = r.value; n.r1j = r.jury; });
    if (r3) data(r3).rows.forEach(function (r) { var n = add(r); n.up = r.value; n.down = r.down; });
    return { by: by, list: list, other: other, l1: l1, r1: r1, r3: r3 };
  }

  // Squarified treemap: items [{v}] sorted largest first -> [{x, y, w, h}] in the same order
  function squarify(items, W, H) {
    var tot = items.reduce(function (t, it) { return t + it.v; }, 0) || 1, out = [], r = { x: 0, y: 0, w: W, h: H }, row = [];
    var q = items.map(function (it, i) { return { i: i, a: it.v / tot * W * H }; });
    function worst(rw, side) {
      var s = 0, mx = 0, mn = Infinity;
      rw.forEach(function (c) { s += c.a; mx = Math.max(mx, c.a); mn = Math.min(mn, c.a); });
      return Math.max(side * side * mx / (s * s), s * s / (side * side * mn));
    }
    function lay(rw) {
      var s = rw.reduce(function (t, c) { return t + c.a; }, 0);
      if (r.w >= r.h) { var cw = s / r.h, y = r.y; rw.forEach(function (c) { var h = c.a / cw; out[c.i] = { x: r.x, y: y, w: cw, h: h }; y += h; }); r.x += cw; r.w -= cw; }
      else { var rh = s / r.w, x = r.x; rw.forEach(function (c) { var w = c.a / rh; out[c.i] = { x: x, y: r.y, w: w, h: rh }; x += w; }); r.y += rh; r.h -= rh; }
    }
    while (q.length) {
      var side = Math.min(r.w, r.h);
      if (!row.length || worst(row.concat([q[0]]), side) <= worst(row, side)) row.push(q.shift());
      else { lay(row); row = []; }
    }
    if (row.length) lay(row);
    return out;
  }

  // Paints items [{v, label, value, aria, key?, cls?, sub?, tone?, mix?, tip?}] (largest first) into tm as absolute tiles.
  // A tile with key is a button; tone 'up'|'down' tints it by market against jury, mix sets the strength
  function paintTiles(tm, items, label, H) {
    var W = tm.clientWidth, rects = squarify(items, W, H);
    tm.style.height = H + 'px';
    tm._items = items;
    var max = items.reduce(function (m, it) { return it.cls ? m : Math.max(m, it.v); }, 0) || 1;
    tm.innerHTML = '<div class="dp-tm-g" role="group" aria-label="' + esc(label) + '">' + items.map(function (it, i) {
      var r = rects[i], big = r.w >= 48 && r.h >= 34, tall = big && r.h >= 52;
      var mix = isNum(it.mix) ? it.mix : Math.round(12 + 48 * it.v / max);
      var st = 'left:' + r.x.toFixed(1) + 'px;top:' + r.y.toFixed(1) + 'px;width:' + r.w.toFixed(1) + 'px;height:' + r.h.toFixed(1) + 'px;--mix:' + mix + '%;--i:' + i;
      var inner = big ? '<span class="dp-tile-n">' + esc(it.label) + '</span>' + (tall ? '<span class="dp-tile-v">' + esc(it.value) + '</span>' : '') : '';
      var cls = 'dp-tile' + (it.tone ? ' is-' + it.tone : '') + (it.cls ? ' ' + it.cls : '');
      return it.key != null
        ? '<button type="button" class="' + cls + '" style="' + st + '" data-i="' + i + '" data-key="' + esc(it.key) + '" aria-label="' + esc(it.aria) + '">' + inner + '</button>'
        : '<div class="' + cls + '" style="' + st + '" data-i="' + i + '" role="img" aria-label="' + esc(it.aria) + '">' + inner + (it.sub && tall && r.w >= 120 ? '<span class="dp-tile-s">' + esc(it.sub) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }
  // ChartKit readout over the tiles of tm (inside wrap); reads tm._items[i].tip, so it survives repaints
  function tileTips(wrap, tm) {
    if (!window.ChartKit) return;
    var tip = window.ChartKit.tip(wrap);
    function show(el, x, y) { var it = tm._items && tm._items[el.getAttribute('data-i')]; if (it && it.tip) tip.show(x, y, it.tip); else tip.hide(); }
    tm.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      var el = e.target.closest('.dp-tile'), r = wrap.getBoundingClientRect();
      if (el) show(el, e.clientX - r.left, e.clientY - r.top); else tip.hide();
    });
    tm.addEventListener('pointerleave', function () { tip.hide(); });
    tm.addEventListener('focusin', function (e) {
      var el = e.target.closest('.dp-tile'); if (!el) return;
      var r = wrap.getBoundingClientRect(), b = el.getBoundingClientRect();
      show(el, b.left - r.left + Math.min(b.width / 2, 60), b.top - r.top + Math.min(b.height / 2, 28));
    });
    tm.addEventListener('focusout', function () { tip.hide(); });
  }
  function weightTip(name, jury, mkt) {
    return '<span class="dv-tip-h">' + esc(name) + '</span><span><span class="ck-k">jury</span> <b>' + esc(pct(jury)) + '</b> · <span class="ck-k">market</span> <b>' + esc(isNum(mkt) ? pct(mkt) : 'no price') + '</b></span>';
  }
  // Market minus jury, in pp; tone and strength for a tile
  function gapTone(it, jury, mkt, maxGap) {
    if (!isNum(jury) || !isNum(mkt) || mkt === jury) return it;
    var g = mkt - jury;
    it.tone = g > 0 ? 'up' : 'down'; it.mix = Math.round(14 + 30 * Math.min(1, Math.abs(g) / (maxGap || 1)));
    return it;
  }
  function keyHTML(mode) {
    return mode === 'gap'
      ? '<span class="dp-key"><span class="dp-key-sw is-up" aria-hidden="true"></span>market higher</span><span class="dp-key"><span class="dp-key-sw is-down" aria-hidden="true"></span>market lower</span><span class="dp-key dp-key--size">size: jury weight</span>'
      : '<span class="dp-key"><span class="dp-key-sw is-ramp" aria-hidden="true"></span>size and shade: jury weight</span>';
  }

  function repoMap(host, onOpen) {
    var X = repoIndex(), mode = 'share', lastW = 0;
    var l1Label = X.l1 ? X.l1.label : 'Round 2 · L1', named = X.list.filter(function (n) { return isNum(n.l1j) || isNum(n.l1); }).length;
    var total = X.l1 ? X.l1.outcomeCount : named;
    host.innerHTML = '<div class="dp-map-bar"><p class="dp-map-sum" id="dp-map-sum" aria-live="polite"></p>' +
      '<div class="ef-tabs t-tabs" role="radiogroup" aria-label="Colour by" id="dp-map-size"><span class="t-tabs-pill" aria-hidden="true"></span><button type="button" class="t-tab" role="radio" aria-checked="true" data-value="share">Funding</button><button type="button" class="t-tab" role="radio" aria-checked="false" data-value="gap">Market vs jury</button></div></div>' +
      '<div class="dp-map-body"><div class="dp-tm-wrap" id="dp-tm-wrap"><div class="dp-tm" id="dp-tm"></div></div><aside class="dp-map-side" id="dp-map-side" aria-label="Repository"></aside></div>' +
      '<p class="dp-beyond">Source: jury weights and last prices of the ' + esc(l1Label) + ' juror-weight market on OP Mainnet; Round 1 results; Round 3 "more original" prices. ' + K.snapHTML() + '</p>';
    var tm = $('#dp-tm', host), side = $('#dp-map-side', host), sum = $('#dp-map-sum', host), sizeTabs = $('#dp-map-size', host);

    function v(n) { return n.l1j; }
    function factsHTML(n) {
      var rows = [];
      if (isNum(n.l1j) || isNum(n.l1)) rows.push(['round2-l1', l1Label, 'jury ' + pct(n.l1j) + ' · market ' + pct(n.l1)]);
      if (isNum(n.r1) || isNum(n.r1j)) rows.push(['round1', X.r1 ? X.r1.label : 'Round 1', 'jury ' + pct(n.r1j) + ' · market ' + pct(n.r1)]);
      if (isNum(n.up)) rows.push(['round3', X.r3 ? X.r3.label : 'Round 3', pct(n.up, 0) + ' original · ' + pct(n.down, 0) + ' dependencies']);
      return '<dl class="dp-facts">' + rows.map(function (r) { return '<div><dt><a class="sa-link" href="/contests/' + encodeURIComponent(r[0]) + '">' + esc(r[1]) + ' →</a></dt><dd>' + esc(r[2]) + '</dd></div>'; }).join('') + '</dl>';
    }
    function peek(n) {
      if (!n) { side.innerHTML = ''; return; }
      if (n.isOther) { side.innerHTML = '<p class="ef-label">' + esc(l1Label) + '</p><h3 class="dp-map-name">Other repositories</h3><p class="dp-map-note">' + n0(total - named) + ' repositories without their own outcome. Jury weight ' + esc(pct(n.l1j)) + '.</p>'; return; }
      side.innerHTML = '<p class="ef-label">Repository</p><h3 class="dp-map-name" title="' + esc(n.name) + '">' + esc(n.name) + '</h3>' + factsHTML(n) +
        '<button type="button" class="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm" data-open="' + esc(n.key) + '">Open in the tree ↑</button>';
      $('[data-open]', side).addEventListener('click', function () { onOpen(n.key); });
    }
    function draw() {
      lastW = tm.clientWidth;
      var list = X.list.filter(function (n) { return isNum(v(n)) && v(n) > 0; }).sort(function (a, b) { return v(b) - v(a); });
      var maxGap = list.reduce(function (m, n) { return isNum(n.l1) ? Math.max(m, Math.abs(n.l1 - n.l1j)) : m; }, 0);
      var items = list.map(function (n) {
        var g = isNum(n.l1) ? Math.round((n.l1 - n.l1j) * 10) / 10 : null;
        var it = { key: n.key, v: v(n), label: shortName(n.name), value: mode === 'gap' && isNum(g) ? (g > 0 ? '+' : g < 0 ? '−' : '') + fmt.num(Math.abs(g), 1) + ' pp' : pct(v(n)), aria: n.name + ', jury ' + pct(n.l1j) + ', market ' + pct(n.l1) + '. Open in the tree', tip: weightTip(n.name, n.l1j, n.l1) };
        return mode === 'gap' ? gapTone(it, n.l1j, n.l1, maxGap) : it;
      });
      if (X.other && isNum(X.other.jury)) {
        items.push({ key: '', v: X.other.jury, label: 'Other repositories', value: pct(X.other.jury), cls: 'is-other', aria: 'Other repositories, ' + n0(total - named) + ' without their own outcome, jury weight ' + pct(X.other.jury),
          tip: '<span class="dv-tip-h">' + esc(n0(total - named)) + ' other repositories</span><span><span class="ck-k">jury</span> <b>' + esc(pct(X.other.jury)) + '</b> · no market of their own</span>' });
        items.sort(function (a, b) { return b.v - a.v; });
      }
      if (!items.length) { tm.style.height = ''; tm.innerHTML = '<p class="sa-notice">' + U.icon('info', { size: 16 }) + '<span>No ' + esc(l1Label) + ' weights in this snapshot.</span></p>'; return; }
      var W = tm.clientWidth;
      paintTiles(tm, items, 'Repositories in ' + l1Label + ', sized by jury weight' + (mode === 'gap' ? ', coloured by whether the market priced them higher or lower' : '') + ', largest first', narrowDV() ? Math.round(Math.min(560, Math.max(380, W * 1.25))) : 520);
      $$('button.dp-tile', tm).forEach(function (b) {
        var k = b.getAttribute('data-key'), n = k === '' ? null : X.by[k];
        var show = function () { peek(n || { isOther: true, l1j: X.other && X.other.jury }); };
        b.addEventListener('pointerenter', show); b.addEventListener('focus', show);
        b.addEventListener('click', function () { if (n) onOpen(k); });
      });
      sum.innerHTML = keyHTML(mode);
      peek(X.by[items.filter(function (it) { return it.key; })[0].key]);
    }
    U.radios(sizeTabs, function (val) { mode = val; draw(); });
    tileTips($('#dp-tm-wrap', host), tm);
    draw();
    var tmr = null;
    env.listen(window, 'resize', function () { clearTimeout(tmr); tmr = setTimeout(function () { if (!host.hidden && tm.clientWidth !== lastW) draw(); }, 120); });
    return tm;
  }

  /* ---------- Run your model ---------- */
  function splitLine(s) { var out = [], cur = '', q = false; for (var i = 0; i < s.length; i++) { var ch = s[i]; if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out; }
  function parseCSV(text, c) {
    var heads = c.csv.headers.split(',').map(function (h) { return h.trim().toLowerCase(); }), k = heads.length;
    var vi = heads.indexOf(c.csv.valueColumn), ki = ['repo', 'project', 'dependency', 'question'].map(function (h) { return heads.indexOf(h); }).filter(function (x) { return x >= 0; })[0] || 0;
    var lines = String(text).replace(/^﻿/, '').split(/\r?\n/), map = {}, n = 0, m = 0, miss = 0, first = true, shown = {};
    data(c).rows.forEach(function (r) { shown[r.key] = true; });
    for (var li = 0; li < lines.length; li++) {
      var raw = lines[li].trim(); if (!raw) continue;
      var cells = splitLine(raw);
      if (first) { first = false; if (cells.map(function (x) { return x.toLowerCase(); }).join(',') === heads.join(',')) continue; }
      if (cells.length !== k) return { error: 'Expected the columns ' + c.csv.headers + '. Row ' + (li + 1) + ' has ' + cells.length + ' value' + (cells.length === 1 ? '' : 's') + '.' };
      var v = parseFloat(cells[vi]);
      if (!isFinite(v)) return { error: 'Row ' + (li + 1) + ' has "' + cells[vi] + '" where ' + c.csv.valueColumn + ' should be a number.' };
      var pv = c.csv.valueColumn === 'percent' ? v : v * 100, key = keyOf(cells[ki]);
      n++; if (shown[key]) { if (!isNum(map[key])) m++; map[key] = pv; } else miss++;
    }
    if (!n) return { error: 'The file has no rows under the header ' + c.csv.headers + '.' };
    return { map: map, n: n, m: m, miss: miss };
  }

  // Example file: the market's top 10, each nudged off its price so step 2 draws a hollow bar on every row
  function exampleText(c) {
    var heads = c.csv.headers.split(',').map(function (h) { return h.trim().toLowerCase(); }), rows = data(c).rows.slice(0, 10);
    var ki = ['repo', 'project'].map(function (h) { return heads.indexOf(h); }).filter(function (x) { return x >= 0; })[0];
    if (ki == null || !rows.length) return [c.csv.headers].concat(c.csv.exampleRows || []).join('\n');
    var NUDGE = [1.3, 0.75, 1.15, 0.85, 1.4, 0.7, 1.2, 0.9, 1.25, 0.8];
    var out = rows.map(function (r, i) {
      var v = Math.min(99, r.value * NUDGE[i]);
      return heads.map(function (h, j) {
        if (j === ki) return h === 'repo' && !/^https?:/i.test(r.name) ? 'https://github.com/' + r.key : (/,/.test(r.name) ? '"' + r.name + '"' : r.name);
        if (h === c.csv.valueColumn) return c.csv.valueColumn === 'percent' ? v.toFixed(2) : (v / 100).toFixed(4);
        if (h === 'parent') return 'ethereum';
        // Round 2 · L2: each repository's largest dependency, at that dependency's weight
        if (h === 'dependency' && r.deps && r.deps.length) return /^https?:/i.test(r.deps[0][0]) ? r.deps[0][0] : 'https://github.com/' + keyOf(r.deps[0][0]);
        return '';
      });
    });
    // A column the live rows cannot fill: the contest's own example rows, which its upload accepts
    if (out.some(function (cells) { return cells.indexOf('') >= 0; })) return [c.csv.headers].concat(c.csv.exampleRows || []).join('\n');
    return [c.csv.headers].concat(out.map(function (cells) { return cells.join(','); })).join('\n');
  }

  function csvLink(a, c) {
    var text = exampleText(c) + '\n';
    try { a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); } catch (e) { a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(text); }
    a.setAttribute('download', 'deep-' + c.id + '-template.csv');
    a.setAttribute('title', 'Columns: ' + c.csv.headers);
  }

  function pageRun() {
    var withCsv = CONTESTS.filter(function (c) { return c.csv; });
    var id = K.qs('id'), c = withCsv.filter(function (x) { return x.id === id; })[0] || withCsv.filter(function (x) { return x.id === env.firstContest && x.status === 'live'; })[0] || withCsv.filter(function (x) { return x.status === 'live'; })[0] || withCsv[0];
    var strat = DP.strategy || {}, sel = $('#rn-contest'), state = { you: null, step: 1, file: null };
    // Deep: the file read last, held by the page, so that a redraw (new prices landing) does not drop it
    var keep = env.keep || {};
    if (id && c.id !== id) { var nt = $('#rn-notice'); nt.hidden = false; nt.innerHTML = U.icon('info', { size: 16 }) + '<span>' + esc((contest(id) ? contest(id).label + ' takes no prediction file.' : 'No contest called "' + id + '".') + ' Showing ' + c.label + '.') + '</span>'; }
    sel.innerHTML = withCsv.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x === c ? ' selected' : '') + '>' + esc(x.label + (x.status === 'live' ? ' · live' : ' · ended')) + '</option>'; }).join('');
    sel.addEventListener('change', function () {
      c = contest(sel.value); state.you = null; state.file = null; keep.file = null;
      try { var u = new URL(window.location.href); u.searchParams.set('id', c.id); history.replaceState(null, '', u); } catch (e) { /* file:// may refuse */ }
      render();
    });
    var tr = null;
    function setStep(n) {
      state.step = Math.max(state.step, n);
      $$('.rn-step').forEach(function (li) {
        var k = Number(li.getAttribute('data-step'));
        li.classList.toggle('is-done', k < state.step); li.classList.toggle('is-current', k === state.step);
        li.setAttribute('aria-current', k === state.step ? 'step' : 'false');
      });
      $$('.rn-panel').forEach(function (p) { var k = Number(p.getAttribute('data-step')); p.classList.toggle('is-locked', k > state.step); $$('button, input, select, a', p).forEach(function (b) { if (b.hasAttribute('data-always')) return; if (k > state.step) b.setAttribute('disabled', ''); else b.removeAttribute('disabled'); }); });
    }
    function render() {
      state.step = 1;
      var live = c.status === 'live';
      $('#rn-desc').textContent = c.csv.description;
      $('#rn-cols').textContent = c.csv.headers;
      $('#rn-example').innerHTML = I.highlight ? I.highlight(exampleText(c), 'csv') : esc(exampleText(c));
      $('#rn-result').innerHTML = ''; $('#rn-err').hidden = true;
      $('#rn-ended').innerHTML = live ? '' : U.icon('info', { size: 16 }) + '<span>' + esc(c.label) + ' has ended. Your file is drawn against its last prices. Steps 3 and 4 show what a live run does.</span>';
      $('#rn-ended').hidden = live;
      $('#rn-sample').textContent = c.id === 'octant' ? 'Use Deep\'s sample file' : 'Use the example rows';
      tr = tree($('#rn-tree'), c, { limit: 25 });
      $('#rn-legend').innerHTML = legend(c, false);
      $('#rn-gaps').innerHTML = '';
      setStep(1);
    }
    // Deep: the reader's own file goes along to the contest; the example rows are nobody's predictions
    function useFile(name, text, example, again) {
      var res = parseCSV(text, c), err = $('#rn-err');
      if (res.error) { err.hidden = false; err.innerHTML = U.icon('alert', { size: 14 }) + '<span>' + esc(res.error) + '</span>'; $('#rn-result').innerHTML = ''; return; }
      err.hidden = true;
      state.you = res; state.file = example ? null : { name: name, text: text };
      keep.file = { id: c.id, name: name, text: text, example: !!example, step: again ? again.step : Math.max(state.step, 2) };
      $('#rn-result').innerHTML = U.icon('check', { size: 16 }) + '<span><b>' + esc(name) + '</b>: ' + n0(res.n) + ' rows read, ' + n0(res.m) + ' match the ' + esc(unitWord(c)) + ' on the tree' + (res.miss ? ', ' + n0(res.miss) + ' match none of them' : '') + '.</span>';
      tr.setYou(res.map);
      $('#rn-legend').innerHTML = legend(c, true);
      var d = data(c), gaps = d.rows.filter(function (r) { return isNum(res.map[r.key]); }).map(function (r) { return { r: r, g: res.map[r.key] - r.value }; }).sort(function (a, b) { return Math.abs(b.g) - Math.abs(a.g); }).slice(0, 6);
      $('#rn-gaps').innerHTML = gaps.length ? '<h3 class="rn-h3">Where you disagree most</h3><div class="ef-table-wrap"><table class="ef-table ef-table--dense"><caption class="ef-sr-only">Largest gaps between your file and the market</caption><thead><tr><th scope="col">' + esc(unitWord(c).replace(/ies$/, 'y').replace(/s$/, '').replace(/^./, function (x) { return x.toUpperCase(); })) + '</th><th scope="col" class="num">Market</th><th scope="col" class="num">You</th><th scope="col">Your run would</th></tr></thead><tbody>' +
        gaps.map(function (x) { return '<tr><td>' + esc(shortName(x.r.name)) + '</td><td class="num">' + esc(pct(x.r.value)) + '</td><td class="num">' + esc(pct(res.map[x.r.key])) + '</td><td>' + (x.g > 0 ? '<span class="rn-buy">buy</span>' : '<span class="rn-sell">sell</span>') + '</td></tr>'; }).join('') + '</tbody></table></div>'
        : '<p class="sa-notice">' + U.icon('info', { size: 16 }) + '<span>No row matches a priced ' + esc(unitWord(c).replace(/ies$/, 'y').replace(/s$/, '')) + ', so there is nothing to compare.</span></p>';
      setStep(again ? again.step : 2);
      if (!again) $('#rn-panel-2').scrollIntoView({ block: 'start', behavior: K.rm() ? 'auto' : 'smooth' });
    }
    var input = $('#rn-file'), zone = $('#rn-drop');
    function read(f) {
      if (!f) return;
      if (f.size > 1e6) { var err = $('#rn-err'); err.hidden = false; err.innerHTML = U.icon('alert', { size: 14 }) + '<span>That file is over 1 MB. A prediction file is a few kilobytes.</span>'; return; }
      var fr = new FileReader(); fr.onload = function () { useFile(f.name, String(fr.result || '')); }; fr.readAsText(f);
    }
    input.addEventListener('change', function () { read(input.files && input.files[0]); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) { zone.addEventListener(ev, function (e) { e.preventDefault(); zone.classList.add('is-over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { zone.addEventListener(ev, function (e) { e.preventDefault(); zone.classList.remove('is-over'); }); });
    zone.addEventListener('drop', function (e) { read(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
    $('#rn-sample').addEventListener('click', function () {
      if (c.id === 'octant') { var rows = DP.featuredContest && DP.featuredContest.rows || []; useFile('Octant sample (deep.seer.pm)', c.csv.headers + '\n' + rows.map(function (r) { return r.project + ',' + r.samplePredictionPct; }).join('\n'), true); }
      else useFile('Example rows', exampleText(c), true);
    });
    $('#rn-to-3').addEventListener('click', function () { setStep(3); if (keep.file) keep.file.step = 3; $('#rn-panel-3').scrollIntoView({ block: 'start', behavior: K.rm() ? 'auto' : 'smooth' }); });
    // Step 3: the run, as a Concept
    var PLAIN = ['Buy every outcome as a set, then sell what is priced above your number.', 'Spend the proceeds on what is priced below your number.', 'Turn leftover sets back into sUSDS.'];
    $('#rn-strat').innerHTML = PLAIN.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    if (strat.steps && strat.steps.length) $('#rn-strat-tip').setAttribute('data-tip', 'Deep calls the steps: ' + strat.steps.join(', ') + '.');
    $('#rn-wallet').textContent = strat.tradeWallet || '';
    $('#rn-states').innerHTML = (strat.runStates || []).slice(0, 4).map(function (s, i) { return '<li data-k="' + i + '"><span class="rn-dot" aria-hidden="true"></span>' + esc(s) + '</li>'; }).join('');
    $('#rn-errors').innerHTML = (strat.errors || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    $('#rn-go').addEventListener('click', function () { env.runIn(c.id, state.file || undefined); });
    var rd = strat.redeem || {};
    $('#rn-redeem-h').textContent = rd.title || 'Redeem';
    $('#rn-redeem-p').textContent = rd.body || '';
    $('#rn-redeem').textContent = rd.action || 'Redeem';
    $('#rn-redeem').addEventListener('click', function () { env.openContest(c.id); });
    render();
    var kept = keep.file;
    if (kept && kept.id === c.id) useFile(kept.name, kept.text, kept.example, kept);
  }

  /* ---------- Leaderboard ---------- */
  function pageLeaderboard() {
    var lb = DP.leaderboard || {}, state = { sort: 'pnl', contest: K.qs('contest') };
    if (!(lb.perContest && lb.perContest[state.contest])) state.contest = '';
    var SORT = { pnl: 'P/L', volume: 'Volume', roi: 'ROI' };
    $('#lb-copy').textContent = lb.copy || '';
    $('#lb-sort').innerHTML = '<span class="t-tabs-pill" aria-hidden="true"></span>' + (lb.sortOptions || ['pnl']).filter(function (k) { return SORT[k]; }).map(function (s) { return '<button type="button" class="t-tab" role="radio" aria-checked="' + (s === state.sort) + '" data-value="' + s + '">' + esc(SORT[s] || s) + '</button>'; }).join('');
    var cs = $('#lb-contest');
    cs.innerHTML = '<option value="">All contests</option>' + Object.keys(lb.perContest || {}).map(function (k) { var c = (DP.contests || []).filter(function (x) { return x.id === k; })[0]; return '<option value="' + esc(k) + '"' + (k === state.contest ? ' selected' : '') + '>' + esc(c ? c.label : k) + '</option>'; }).join('');
    function walletCell(r) {
      var label = r.label || fmt.address(r.address), isAddr = !r.label || /^0x/i.test(label);
      return '<span class="lb-wallet">' + I.identicon(r.address) + '<span class="' + (isAddr ? 'ef-mono ' : '') + 'ef-truncate" title="' + esc(r.address) + '">' + esc(isAddr ? fmt.address(r.address) : label) + '</span>' + (r.mergedWallets > 1 ? '<span class="lb-merged">' + n0(r.mergedWallets) + ' wallets</span>' : '') + '</span>';
    }
    function val(r, k) { return k === 'pnl' ? r.pnlUsd : k === 'volume' ? r.volumeUsd : k === 'roi' ? r.roiPct : null; }
    function money(p) { return isNum(p) ? (p > 0 ? '+' : '') + fmt.usd(p) : '-'; }
    var counted = false, podium = $('#lb-podium'), table = $('#lb-table');
    // Top three by P/L in the current filter; only wallets with a profit stand on it
    function drawPodium(rows) {
      var top = rows.filter(function (r) { return isNum(r.pnlUsd) && r.pnlUsd > 0; }).sort(function (a, b) { return b.pnlUsd - a.pnlUsd; }).slice(0, 3);
      podium.hidden = !top.length;
      var MEDAL = ['gold', 'silver', 'bronze'];
      podium.innerHTML = top.map(function (r, i) {
        var label = r.label || fmt.address(r.address), isAddr = !r.label || /^0x/i.test(label);
        return '<li class="lb-pod lb-pod--' + MEDAL[i] + '" style="--i:' + i + '"><span class="lb-pod-rank" aria-label="Rank ' + (i + 1) + '">' + (i + 1) + '</span>' +
          '<span class="lb-pod-who">' + I.identicon(r.address) + '<span class="' + (isAddr ? 'ef-mono ' : '') + 'ef-truncate" title="' + esc(r.address) + '">' + esc(isAddr ? fmt.address(r.address) : label) + '</span></span>' +
          '<span class="lb-pod-pnl" data-to="' + r.pnlUsd + '">' + esc(money(r.pnlUsd)) + '</span>' +
          '<span class="lb-pod-meta"><span>' + (isNum(r.roiPct) ? esc(pct(r.roiPct, 0)) : '-') + ' <span class="lb-pod-k">ROI</span></span>' + (isNum(r.marketCount) ? '<span>' + n0(r.marketCount) + ' <span class="lb-pod-k">market' + (r.marketCount === 1 ? '' : 's') + '</span></span>' : '<span>' + esc(fmt.usd(r.volumeUsd)) + ' <span class="lb-pod-k">volume</span></span>') + '</span></li>';
      }).join('');
    }
    // Counts each podium P/L up from zero once, the first time the podium is in view
    function countUp() {
      var els = $$('.lb-pod-pnl', podium), t0 = 0;
      function step(t) {
        if (!t0) t0 = t;
        var k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3);
        els.forEach(function (el) { var to = Number(el.getAttribute('data-to')); el.textContent = k < 1 ? money(to * e) : money(to); });
        if (k < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
    function render() {
      var per = state.contest && lb.perContest[state.contest], rows = per ? per.top3 : (lb.rows || []);
      drawPodium(rows);
      rows = rows.slice().sort(function (a, b) { var x = val(a, state.sort), y = val(b, state.sort); return (isNum(y) ? y : -Infinity) - (isNum(x) ? x : -Infinity); });
      var maxP = rows.reduce(function (m, r) { return isNum(r.pnlUsd) ? Math.max(m, Math.abs(r.pnlUsd)) : m; }, 0) || 1;
      $('#lb-table').innerHTML = '<table class="ef-table"><caption class="ef-sr-only">Deep wallets by ' + esc(SORT[state.sort]) + '</caption><thead><tr><th scope="col" class="num">#</th><th scope="col">Wallet</th>' +
        '<th scope="col" class="num' + (state.sort === 'pnl' ? ' is-sorted' : '') + '">P/L</th><th scope="col" class="num' + (state.sort === 'volume' ? ' is-sorted' : '') + '">Volume</th><th scope="col" class="num' + (state.sort === 'roi' ? ' is-sorted' : '') + '">ROI</th>' +
        (per ? '' : '<th scope="col" class="num">Markets</th>') + '</tr></thead><tbody>' +
        rows.map(function (r, i) {
          var p = r.pnlUsd, w = isNum(p) ? Math.abs(p) / maxP : 0;
          return '<tr style="--i:' + i + '"><td class="num">' + (i + 1) + '</td><td>' + walletCell(r) + '</td><td class="num lb-pl-td ' + (p > 0 ? 'lb-pos' : p < 0 ? 'lb-neg' : '') + '"><span class="lb-pl">' + esc(money(p)) + '<span class="lb-plbar" aria-hidden="true"><i style="--w:' + w.toFixed(4) + '"></i></span></span></td><td class="num">' + (isNum(r.volumeUsd) ? esc(fmt.usd(r.volumeUsd)) : '-') + '</td><td class="num">' + (isNum(r.roiPct) ? esc(pct(r.roiPct)) : '-') + '</td>' +
            (per ? '' : '<td class="num">' + n0(r.marketCount) + '</td>') + '</tr>';
        }).join('') + '</tbody></table>';
      var c = per && (DP.contests || []).filter(function (x) { return x.id === state.contest; })[0];
      $('#lb-note').innerHTML = (per ? esc(n0(per.wallets)) + ' wallets traded ' + esc(c ? c.label : state.contest) + '; the top 3 by P/L are shown. <a class="sa-link" href="/contests/' + encodeURIComponent(state.contest) + '">Open the contest →</a>'
        : 'Showing ' + n0((lb.rows || []).length) + ' of ' + n0(lb.wallets) + ' wallets, all time.') +
        ' ' + K.snapHTML();
    }
    U.radios($('#lb-sort'), function (v) { state.sort = v; render(); });
    playOnce(table, function (anim) { if (anim) play(table); });
    playOnce(podium, function (anim) { if (anim) { play(podium); if (!counted) { counted = true; countUp(); } } });
    cs.addEventListener('change', function () {
      state.contest = cs.value;
      try { var u = new URL(window.location.href); if (state.contest) u.searchParams.set('contest', state.contest); else u.searchParams.delete('contest'); history.replaceState(null, '', u); } catch (e) { /* file:// may refuse */ }
      render();
    });
    render();
  }
  return { pageIndex: pageIndex, pageEnded: pageEnded, pageContest: pageContest, pageRun: pageRun, pageLeaderboard: pageLeaderboard, data: data, exampleText: exampleText, contest: contest, contests: CONTESTS, tree: tree, fundTree: fundTree, legend: legend, miniTree: miniTree, question: question, unitWord: unitWord, statusBadge: statusBadge };
}

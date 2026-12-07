/* eslint-disable */
// @ts-nocheck
/* Ported from the Rebrand Part II winner, InfoFi (design-system/ui.js), by docs/infofi-rollout/port-deep.py.
   Edits are mechanical (module wrapper, live data instead of the snapshot, in-app routes); do not edit by hand. */
/* SeerUI: helpers for EF pages. Classic script, no dependencies: window.SeerUI. Full reference: design-system/README.md.
   Auto-wires on DOMContentLoaded; after injecting HTML call init(container) or the helper for it.
   Data      apps, links, snapshotDate, icons, icon(name, o), categoryIcon(cat), fmt.*, esc
   Theme     theme.get/set/toggle/init/sync/bind; event 'seer:theme' on document whenever html[data-theme] changes
   Controls  tabs(tablist, fn) 'ef:tab'; radios(radiogroup, fn) 'ef:radio'; tooltips(ctx); toast(msg, o); sheet.open/close;
             dropdown(trigger, menu); appSwitcher(o)/mountAppSwitcher(el, o); accordion(ctx); sortable(table) 'ef:sort'
   Feedback  numberPop(el, str); textSwap(el, str); shake(wrap, msg); clearError(wrap); reveal(skel, delay); copy(text, note)
   Charts    charts.sparkline/line/columns (SVG), charts.bars/table (HTML), charts.mount(el, kind, cfg)
   Markets   market.card(m, o), basis, status, statusBadge, verifyBadge, badge, isBinary, invalidRow, quote, STATUS, VERIFY
   Hooks     [data-theme-toggle] [data-tip] [data-tip-passive] [data-sheet-open] [data-sheet-close] [data-copy] [data-snapshot]
             [data-apps] [role=tablist][data-tabs] [role=radiogroup][data-radios] table[data-sortable] */
(function () {
  'use strict';

  var doc = document, root = doc.documentElement;
  var THEME_KEY = 'seer-theme';
  var SNAPSHOT = new Date().toISOString().slice(0, 10);
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cssMs(name, fb) { var v = parseFloat(getComputedStyle(root).getPropertyValue(name)); return isFinite(v) ? v : fb; }
  function reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  var idn = 0; function uid(p) { idn += 1; return (p || 'ef') + '-u' + idn; }

  /* ---------- Apps and links ---------- */
  var APPS = [
    { id: 'home', name: 'Seer', host: 'seer.pm', url: 'https://seer.pm', icon: 'layers', desc: 'The protocol under the apps: markets, Reality.eth answers, Kleros arbitration' },
    { id: 'app', name: 'Seer app', host: 'app.seer.pm', url: 'https://app.seer.pm', icon: 'list', desc: 'Every market on Gnosis, OP Mainnet, Base and Ethereum' },
    { id: 'deep', name: 'Deep', host: 'deep.seer.pm', url: 'https://deep.seer.pm', icon: 'target', desc: 'Prediction contests for agents and quants, in sUSDS on Optimism' },
    { id: 'futarchy', name: 'Futarchy', host: 'futarchy.seer.pm', url: 'https://futarchy.seer.pm', icon: 'landmark', desc: 'Pass and fail pools that inform DAO votes' },
    { id: 'opportunity', name: 'Opportunity Markets', host: 'opportunity.seer.pm', url: 'https://opportunity.seer.pm', icon: 'funnel', desc: 'Submissions priced into a shortlist; the sponsor decides' },
    { id: 'risk', name: 'Implied', host: 'risk.seer.pm', url: 'https://risk.seer.pm', icon: 'gauge', desc: 'Risk pricing: yearly default probability for 33 assets' }
  ];
  var LINKS = {
    docs: 'https://docs.seer.pm',
    x: 'https://x.com/seer_pm',
    discord: 'https://discord.com/invite/rBEB4MYQwV',
    github: 'https://github.com/seer-pm',
    telegram: 'https://t.me/Seerpredictionmarket',
    reality: 'https://reality.eth.limo',
    kleros: 'https://kleros.io'
  };

  /* ---------- Icons: one drawn set (Lucide geometry, ISC), 24 grid, currentColor ---------- */
  var ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    filter: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'chevron-up': '<path d="m18 15-6-6-6 6"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    create: '<path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/><path d="M16 5h6"/><path d="M19 2v6"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
    'arrow-up': '<path d="m5 12 7-7 7 7M12 19V5"/>',
    'arrow-down': '<path d="M12 5v14M19 12l-7 7-7-7"/>',
    'arrow-up-right': '<path d="M7 7h10v10M7 17 17 7"/>',
    external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    apps: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    copy: '<rect width="13" height="13" x="8" y="8" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    sort: '<path d="m21 16-4 4-4-4M17 20V4M3 8l4-4 4 4M7 4v16"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4M12 17h.01"/>',
    'alert-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    verified: '<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/>',
    gavel: '<path d="m14.5 12.5-8 8a2.1 2.1 0 1 1-3-3l8-8M16 16l6-6M8 8l6-6M9 7l8 8M21 11l-8-8"/>',
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
    list: '<path d="M3 6h.01M3 12h.01M3 18h.01M8 6h13M8 12h13M8 18h13"/>',
    layers: '<path d="M12.8 2.2a2 2 0 0 0-1.6 0L2.6 6.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0l8.6-3.9a1 1 0 0 0 0-1.8z"/><path d="m22 17.6-9.2 4.2a2 2 0 0 1-1.6 0L2 17.6M22 12.6l-9.2 4.2a2 2 0 0 1-1.6 0L2 12.6"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    landmark: '<path d="M10 18v-7M11.1 2.2a2 2 0 0 1 1.8 0l7.9 3.9c.5.2.3.9-.2.9H3.5c-.5 0-.7-.7-.2-.9zM14 18v-7M18 18v-7M3 22h18M6 18v-7"/>',
    funnel: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
    vote: '<path d="m9 12 2 2 4-4"/><path d="M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12H5z"/><path d="M22 19H2"/>',
    coins: '<circle cx="8" cy="8" r="6"/><path d="M18.1 10.4A6 6 0 1 1 10.3 18M7 6h1v4M16.7 13.9l.7.7-2.8 2.8"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17c0 .6-.5 1-1 1.2C7.9 18.8 7 20.2 7 22M14 14.7V17c0 .6.5 1 1 1.2 1.1.6 2 2 2 3.8"/><path d="M18 2H6v7a6 6 0 0 0 12 0z"/>',
    flask: '<path d="M10 2v7.5a2 2 0 0 1-.2.9L4.7 20.5a1 1 0 0 0 .9 1.5h12.8a1 1 0 0 0 .9-1.5l-5.1-10.1a2 2 0 0 1-.2-.9V2M8.5 2h7M7 16h10"/>',
    cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M12 3a14 14 0 0 0 0 18 14 14 0 0 0 0-18M3 12h18"/>',
    trending: '<path d="M22 7 13.5 15.5l-5-5L2 17"/><path d="M16 7h6v6"/>',
    branch: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.8 9.8 0 0 1 6.7 2.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.8 9.8 0 0 1-6.7-2.7L3 16M8 16H3v5"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    spinner: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
    scale: '<path d="M12 3v18M5 21h14M3 7h18M6 7l-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>'
  };
  function warn(msg, el) { if (window.console && console.warn) console.warn('SeerUI: ' + msg, el || ''); }
  function icon(name, opts) {
    opts = opts || {};
    if (!ICONS[name]) warn('unknown icon "' + name + '", drew "info"');
    var body = ICONS[name] || ICONS.info;
    var cls = 'ef-icon' + (opts.size === 20 ? ' ef-icon--20' : opts.size === 14 ? ' ef-icon--14' : '') + (opts.className ? ' ' + opts.className : '');
    var style = (opts.size && [14, 16, 20].indexOf(opts.size) < 0 ? 'width:' + opts.size + 'px;height:' + opts.size + 'px;' : '') + (opts.stroke ? 'stroke-width:' + opts.stroke + ';' : '');
    var a11y = opts.label ? ' role="img" aria-label="' + esc(opts.label) + '"' : ' aria-hidden="true" focusable="false"';
    return '<svg class="' + cls + '" viewBox="0 0 24 24"' + (style ? ' style="' + style + '"' : '') + a11y + '>' + body + '</svg>';
  }
  var CATEGORY_ICON = { elections: 'vote', politics: 'landmark', crypto: 'coins', sports: 'trophy', science: 'flask', technology: 'cpu', ai: 'cpu', economy: 'trending', business: 'trending', governance: 'landmark', weather: 'globe', world: 'globe' };
  function categoryIcon(cat) { return CATEGORY_ICON[String(cat || '').toLowerCase()] || 'globe'; }

  /* ---------- Theme ---------- */
  var theme = {
    get: function () {
      var a = root.getAttribute('data-theme');
      if (a === 'light' || a === 'dark') return a;
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    },
    stored: function () { try { var v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'dark' ? v : null; } catch (e) { return null; } },
    // The attribute observer below syncs toggles and fires 'seer:theme', also when another script sets the attribute
    set: function (t, persist) {
      root.setAttribute('data-theme', t);
      if (persist !== false) { try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* storage blocked: theme still applies for this view */ } }
    },
    toggle: function () { theme.set(theme.get() === 'dark' ? 'light' : 'dark'); },
    init: function () { var s = theme.stored(); if (s && !root.hasAttribute('data-theme')) root.setAttribute('data-theme', s); },
    sync: function () {
      var t = theme.get();
      $$('[data-theme-toggle]').forEach(function (b) {
        var next = t === 'dark' ? 'light' : 'dark';
        b.setAttribute('aria-label', 'Switch to ' + next + ' theme');
        b.setAttribute('title', 'Switch to ' + next + ' theme');
        b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon') + (b.hasAttribute('data-theme-label') ? '<span>' + (t === 'dark' ? 'Light' : 'Dark') + '</span>' : '');
      });
    },
    bind: function (ctx) {
      $$('[data-theme-toggle]', ctx).forEach(function (b) {
        if (b._efTheme) return; b._efTheme = true;
        b.addEventListener('click', theme.toggle);
      });
      theme.sync();
    }
  };
  theme.init();
  if (window.MutationObserver) new MutationObserver(function () {
    theme.sync();
    try { doc.dispatchEvent(new CustomEvent('seer:theme', { detail: { theme: theme.get() } })); } catch (e) { /* old browsers */ }
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---------- Formatting ---------- */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function group(v, d) { return Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  var fmt = {
    missing: '-',
    // pct(35.3) -> "35.3%"; pct(0.353, {fraction:true}); under 0.1% prints "<0.1%"
    pct: function (v, o) {
      o = o || {}; if (!isNum(v)) return '-';
      var p = o.fraction ? v * 100 : v, d = o.digits == null ? 1 : o.digits, min = Math.pow(10, -d);
      if (p > 0 && p < min) return '<' + min.toFixed(d) + '%';
      if (p < 100 && p > 100 - min && !o.exact) return '>' + (100 - min).toFixed(d) + '%';
      var s = p.toFixed(d) + '%';
      return o.sign && p > 0 ? '+' + s : s;
    },
    // Probability change in points: "+2.4 pts"
    pts: function (v, digits) { if (!isNum(v)) return '-'; var d = digits == null ? 1 : digits, s = Math.abs(v).toFixed(d); return (v > 0 ? '+' : v < 0 ? '-' : '') + s + ' pts'; },
    // Relative change: "+8.34%"
    change: function (v, digits) { if (!isNum(v)) return '-'; var d = digits == null ? 2 : digits; return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d) + '%'; },
    // usd(27669.19) -> "$27,669"; usd(412.5) -> "$412.50"; usd(30900, {compact:true}) -> "$30.9K"
    usd: function (v, o) {
      o = o || {}; if (!isNum(v)) return '-';
      var neg = v < 0, a = Math.abs(v), s;
      if (o.compact && a >= 1000) {
        var units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
        for (var i = 0; i < units.length; i++) if (a >= units[i][0]) { s = (a / units[i][0]).toFixed(a / units[i][0] >= 100 ? 0 : 1).replace(/\.0$/, '') + units[i][1]; break; }
      } else {
        var d = o.digits != null ? o.digits : a < 1000 ? 2 : 0;
        s = group(a, d);
      }
      return (neg ? '-' : '') + '$' + s;
    },
    // amount(12.4, 'sDAI') -> "12.40 sDAI"
    amount: function (v, unit, digits) { if (!isNum(v)) return '-'; return group(v, digits == null ? 2 : digits) + (unit ? ' ' + unit : ''); },
    // price(0.353, 'sDAI') -> "0.353 sDAI"
    price: function (v, unit, digits) { if (!isNum(v)) return '-'; return v.toFixed(digits == null ? 3 : digits) + (unit ? ' ' + unit : ''); },
    num: function (v, digits) { if (!isNum(v)) return '-'; return group(v, digits || 0); },
    compact: function (v) { if (!isNum(v)) return '-'; var a = Math.abs(v); if (a >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'; if (a >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K'; return String(Math.round(v)); },
    // date('2026-10-24T11:59:00Z') -> "24 Oct 2026, 11:59 UTC"; {time:false} -> "24 Oct 2026"
    date: function (iso, o) {
      o = o || {}; var d = iso instanceof Date ? iso : new Date(iso); if (isNaN(d)) return '-';
      var s = d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
      if (o.time === false) return s;
      return s + ', ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC';
    },
    // Relative within 7 days of now (defaults to the snapshot), absolute after
    relative: function (iso, now) {
      var d = new Date(iso), n = now ? new Date(now) : new Date(SNAPSHOT + 'T17:00:00Z'); if (isNaN(d)) return '-';
      var s = (n - d) / 1000, fut = s < 0; s = Math.abs(s);
      if (s > 7 * 86400) return fmt.date(d, { time: false });
      var v = s < 3600 ? Math.max(1, Math.round(s / 60)) + 'm' : s < 86400 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd';
      return fut ? 'in ' + v : v + ' ago';
    },
    // countdown(ms) -> "3d 4h", "4h 12m", "12m"
    countdown: function (ms) { if (!isNum(ms)) return '-'; if (ms <= 0) return 'Ended'; var m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60; return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + mm + 'm' : mm + 'm'; },
    snapshot: function (iso) { return 'Snapshot ' + fmt.date((iso || SNAPSHOT) + (String(iso || SNAPSHOT).length === 10 ? 'T12:00:00Z' : ''), { time: false }); },
    address: function (a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a; },
    // Seer odds do not sum to 100; normalise only when the user asks
    normalise: function (values) { var s = values.reduce(function (t, v) { return t + (isNum(v) ? v : 0); }, 0); return values.map(function (v) { return isNum(v) && s > 0 ? v / s * 100 : null; }); },
    // Risk: yearly PD from a quarterly PD
    pdYearly: function (q) { return isNum(q) ? 1 - Math.pow(1 - q, 4) : null; }
  };

  /* ---------- Sliding pill (TD 16) shared by tabs() and radios() ---------- */
  function pillMover(bar) {
    var pill = $('.t-tabs-pill', bar);
    return function (el, animate) {
      if (!pill || !el) return;
      var prev = pill.style.transition;
      if (!animate) pill.style.transition = 'none';
      pill.style.transform = 'translateX(' + el.offsetLeft + 'px)'; pill.style.width = el.offsetWidth + 'px';
      if (!animate) { void pill.offsetWidth; pill.style.transition = prev; }
    };
  }

  /* ---------- Tabs: role="tablist" that switches panels (aria-controls) ---------- */
  function tabs(bar, onChange) {
    if (!bar) return null; if (bar._efTabs) return bar._efTabs;
    var list = $$('[role="tab"]', bar), moveTo = pillMover(bar);
    function active() { return list.filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0] || list[0]; }
    function select(tab, focus) {
      list.forEach(function (t) {
        var on = t === tab; t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
        var pid = t.getAttribute('aria-controls'), p = pid && doc.getElementById(pid); if (p) p.hidden = !on;
      });
      moveTo(tab, true); if (focus) tab.focus();
      if (onChange) onChange(tab.getAttribute('data-value') || tab.textContent.trim(), tab);
      bar.dispatchEvent(new CustomEvent('ef:tab', { bubbles: true, detail: { value: tab.getAttribute('data-value') || tab.textContent.trim(), tab: tab } }));
    }
    list.forEach(function (t, i) {
      t.tabIndex = t.getAttribute('aria-selected') === 'true' ? 0 : -1;
      t.addEventListener('click', function () { select(t); });
      t.addEventListener('keydown', function (e) {
        var k = e.key, j = null;
        if (k === 'ArrowRight' || k === 'ArrowDown') j = (i + 1) % list.length;
        else if (k === 'ArrowLeft' || k === 'ArrowUp') j = (i - 1 + list.length) % list.length;
        else if (k === 'Home') j = 0; else if (k === 'End') j = list.length - 1;
        if (j != null) { e.preventDefault(); select(list[j], true); }
      });
    });
    if (active() && active().tabIndex !== 0) active().tabIndex = 0;
    requestAnimationFrame(function () { moveTo(active(), false); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { moveTo(active(), false); });
    window.addEventListener('resize', function () { moveTo(active(), false); });
    bar._efTabs = { select: function (v) { var t = typeof v === 'string' ? list.filter(function (x) { return (x.getAttribute('data-value') || x.textContent.trim()) === v; })[0] : v; if (t) select(t); } };
    return bar._efTabs;
  }

  /* ---------- Radios: role="radiogroup" of [role="radio"] buttons (segmented controls, outcome pickers) ----------
     Roving tabindex, arrows/Home/End move and check, click checks. Delegated on the group, so its
     children can be re-rendered; call .sync() after changing aria-checked or the items yourself. */
  function radios(group, onChange) {
    if (typeof group === 'string') group = $(group);
    if (!group) return null;
    if (group._efRadios) { var L = group._efRadios.listeners; if (onChange && L.indexOf(onChange) < 0) L.push(onChange); group._efRadios.sync(); return group._efRadios; }
    var moveTo = pillMover(group), listeners = onChange ? [onChange] : [];
    function items() { return $$('[role="radio"]', group).filter(function (r) { return !r.disabled && r.getAttribute('aria-disabled') !== 'true'; }); }
    function checked() { return items().filter(function (r) { return r.getAttribute('aria-checked') === 'true'; })[0] || null; }
    function valueOf(r) { return r ? r.getAttribute('data-value') || r.textContent.trim() : null; }
    function sync(animate) {
      var l = items(), c = checked();
      l.forEach(function (r) { r.tabIndex = r === (c || l[0]) ? 0 : -1; if (!r.hasAttribute('aria-checked')) r.setAttribute('aria-checked', 'false'); });
      moveTo(c, !!animate);
    }
    function check(r, focus) {
      if (!r) return;
      var was = checked();
      items().forEach(function (x) { x.setAttribute('aria-checked', x === r ? 'true' : 'false'); });
      sync(true); if (focus) r.focus();
      if (was === r) return;
      var v = valueOf(r);
      listeners.forEach(function (fn) { fn(v, r); });
      group.dispatchEvent(new CustomEvent('ef:radio', { bubbles: true, detail: { value: v, el: r } }));
    }
    group.addEventListener('click', function (e) { var r = e.target.closest('[role="radio"]'); if (r && items().indexOf(r) >= 0) check(r, false); });
    group.addEventListener('keydown', function (e) {
      var l = items(), i = l.indexOf(e.target), k = e.key, j = null; if (i < 0) return;
      if (k === 'ArrowRight' || k === 'ArrowDown') j = (i + 1) % l.length;
      else if (k === 'ArrowLeft' || k === 'ArrowUp') j = (i - 1 + l.length) % l.length;
      else if (k === 'Home') j = 0; else if (k === 'End') j = l.length - 1;
      if (j != null) { e.preventDefault(); check(l[j], true); }
    });
    if (!group.getAttribute('role')) group.setAttribute('role', 'radiogroup');
    requestAnimationFrame(function () { sync(false); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { sync(false); });
    window.addEventListener('resize', function () { sync(false); });
    var api = {
      listeners: listeners,
      value: function () { return valueOf(checked()); },
      set: function (v) { var r = typeof v === 'string' ? items().filter(function (x) { return valueOf(x) === v; })[0] : v; check(r, false); },
      sync: function () { sync(false); }
    };
    sync(false);
    group._efRadios = api;
    return api;
  }

  /* ---------- Tooltip (TD 17): one bubble for every [data-tip] ---------- */
  var tip = null, tipText = null, tipFor = null, tipHide = null;
  function ensureTip() {
    if (tip) return tip;
    tip = doc.createElement('div'); tip.className = 't-tt'; tip.id = 'ef-tooltip'; tip.setAttribute('role', 'tooltip'); tip.setAttribute('data-show', 'false');
    tipText = doc.createElement('span'); tip.appendChild(tipText); doc.body.appendChild(tip);
    tip.addEventListener('pointerenter', function () { clearTimeout(tipHide); });
    tip.addEventListener('pointerleave', hideTipSoon);
    return tip;
  }
  function showTip(el) {
    ensureTip(); clearTimeout(tipHide);
    var showing = tip.getAttribute('data-show') === 'true';
    tipText.textContent = el.getAttribute('data-tip');
    var r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, vw = root.clientWidth;
    var x = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), vw - tw - 8);
    var y = r.top - th - 8; if (y < 8) y = r.bottom + 8;
    if (!showing) { tip.style.transition = 'none'; tip.style.setProperty('--tt-x', x + 'px'); tip.style.setProperty('--tt-y', y + 'px'); void tip.offsetWidth; tip.style.transition = ''; }
    else { tip.style.setProperty('--tt-x', x + 'px'); tip.style.setProperty('--tt-y', y + 'px'); }
    if (tipFor && tipFor !== el) tipFor.removeAttribute('aria-describedby');
    tipFor = el; el.setAttribute('aria-describedby', 'ef-tooltip');
    tip.setAttribute('data-passive', String(el.hasAttribute('data-tip-passive')));
    tip.setAttribute('data-show', 'true');
  }
  function hideTip() { clearTimeout(tipHide); if (!tip) return; tip.setAttribute('data-show', 'false'); if (tipFor) tipFor.removeAttribute('aria-describedby'); tipFor = null; }
  // Grace period so the pointer can cross the 8px gap onto the bubble
  function hideTipSoon() { clearTimeout(tipHide); tipHide = setTimeout(hideTip, 100); }
  /* [data-tip] shows on hover and on focus of the element or its focusable ancestor; it never adds a tab stop.
     [data-tip-passive] is hover-only, for extras whose information is printed elsewhere. */
  function tooltips(ctx) {
    $$('[data-tip]', ctx).forEach(function (el) {
      if (el._efTip) return; el._efTip = true;
      el.addEventListener('pointerenter', function () { showTip(el); });
      el.addEventListener('pointerleave', hideTipSoon);
      if (el.hasAttribute('data-tip-passive')) return;
      var host = el.closest('a[href],button,input,select,textarea,[tabindex]');
      if (!host) { warn('[data-tip] has no focusable host; use a <button> or add data-tip-passive', el); return; }
      host.addEventListener('focus', function () { showTip(el); });
      host.addEventListener('blur', hideTip);
    });
  }

  /* ---------- Toast (TD 22) ---------- */
  // The live region exists from init(), before the first message, so screen readers announce it
  function ensureToasts() {
    var host = $('.ef-toasts');
    if (!host) { host = doc.createElement('div'); host.className = 'ef-toasts'; host.setAttribute('aria-live', 'polite'); host.setAttribute('role', 'status'); doc.body.appendChild(host); }
    return host;
  }
  function toast(message, o) {
    o = o || {};
    var host = ensureToasts();
    var tone = o.tone || 'info';
    var el = doc.createElement('div'); el.className = 'ef-toast t-toast ef-toast--' + tone;
    var ic = tone === 'pos' ? 'check' : tone === 'neg' ? 'alert-circle' : 'info';
    el.innerHTML = '<span class="ef-toast-icon">' + icon(ic) + '</span><div class="ef-toast-body">' + (o.html ? message : esc(message)) + '</div><button type="button" class="ef-icon-btn ef-toast-close" aria-label="Dismiss">' + icon('x') + '</button>';
    host.appendChild(el);
    requestAnimationFrame(function () { requestAnimationFrame(function () { el.classList.add('is-open'); }); });
    var timer = null, left = o.timeout || 4000, started = 0;
    function close() { clearTimeout(timer); el.classList.remove('is-open'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, cssMs('--toast-close', 250) + 30); }
    function run() { started = Date.now(); timer = setTimeout(close, left); }
    function pause() { if (!timer) return; clearTimeout(timer); timer = null; left = Math.max(1500, left - (Date.now() - started)); }
    el.querySelector('.ef-toast-close').addEventListener('click', close);
    if (o.timeout !== 0) {
      run();
      el.addEventListener('pointerenter', pause); el.addEventListener('focusin', pause);
      el.addEventListener('pointerleave', function () { if (!timer && !el.contains(doc.activeElement)) run(); });
      el.addEventListener('focusout', function (e) { if (!timer && !el.contains(e.relatedTarget)) run(); });
    }
    return close;
  }

  /* ---------- Focus trap for sheet and menus ---------- */
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  function trap(el, e) {
    if (e.key !== 'Tab') return;
    var f = $$(FOCUSABLE, el).filter(function (n) { return n.offsetParent !== null; }); if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  /* ---------- Sheet (TD 07 panel reveal) ---------- */
  var scrim = null, openSheetEl = null, sheetReturn = null;
  function ensureScrim() { if (scrim) return scrim; scrim = doc.createElement('div'); scrim.className = 'ef-scrim'; scrim.setAttribute('data-open', 'false'); scrim.addEventListener('click', function () { closeSheet(); }); doc.body.appendChild(scrim); return scrim; }
  function onSheetKey(e) { if (e.key === 'Escape') closeSheet(); else if (openSheetEl) trap(openSheetEl, e); }
  function openSheet(el) {
    if (typeof el === 'string') el = doc.getElementById(el); if (!el) return;
    ensureScrim(); sheetReturn = doc.activeElement; openSheetEl = el;
    el.setAttribute('role', el.getAttribute('role') || 'dialog'); el.setAttribute('aria-modal', 'true'); el.hidden = false;
    requestAnimationFrame(function () { el.setAttribute('data-open', 'true'); scrim.setAttribute('data-open', 'true'); });
    doc.addEventListener('keydown', onSheetKey);
    setTimeout(function () { var f = $(FOCUSABLE, el); if (f) f.focus(); }, 30);
  }
  function closeSheet() {
    var el = openSheetEl; if (!el) return; openSheetEl = null;
    el.setAttribute('data-open', 'false'); if (scrim) scrim.setAttribute('data-open', 'false');
    doc.removeEventListener('keydown', onSheetKey);
    setTimeout(function () { if (el.getAttribute('data-open') === 'false') el.hidden = true; }, cssMs('--panel-close-dur', 350));
    if (sheetReturn && sheetReturn.focus) sheetReturn.focus();
  }

  /* ---------- Dropdown (TD 05) ---------- */
  function dropdown(trigger, menu) {
    if (!trigger || !menu || trigger._efDrop) return; trigger._efDrop = true;
    menu.classList.add('t-dropdown'); trigger.setAttribute('aria-expanded', 'false');
    if (!menu.id) menu.id = uid('menu'); trigger.setAttribute('aria-controls', menu.id);
    var closeTimer = null;
    function isOpen() { return menu.classList.contains('is-open'); }
    function open() { clearTimeout(closeTimer); menu.hidden = false; menu.classList.remove('is-closing'); void menu.offsetWidth; menu.classList.add('is-open'); trigger.setAttribute('aria-expanded', 'true'); doc.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', key); }
    function close(refocus) {
      if (!isOpen()) return; menu.classList.remove('is-open'); menu.classList.add('is-closing'); trigger.setAttribute('aria-expanded', 'false');
      closeTimer = setTimeout(function () { menu.classList.remove('is-closing'); menu.hidden = true; }, cssMs('--dropdown-close-dur', 150));
      doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', key);
      if (refocus) trigger.focus();
    }
    function outside(e) { if (!menu.contains(e.target) && !trigger.contains(e.target)) close(false); }
    function focusOut(e) { var t = e.relatedTarget; if (isOpen() && t && !menu.contains(t) && !trigger.contains(t)) close(false); }
    menu.addEventListener('focusout', focusOut); trigger.addEventListener('focusout', focusOut);
    function key(e) {
      if (e.key === 'Escape') { close(true); return; }
      var items = $$('a,button', menu); var i = items.indexOf(doc.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
    }
    menu.hidden = true;
    trigger.addEventListener('click', function () { if (isOpen()) close(false); else { open(); var f = $('a,button', menu); if (f && trigger.matches(':focus-visible')) f.focus(); } });
    return { open: open, close: close };
  }

  /* ---------- App switcher: all six apps on one base ---------- */
  function appSwitcher(o) {
    o = o || {};
    var cur = o.current || 'app', hrefs = o.hrefs || {}, id = o.id || uid('apps');
    var curApp = APPS.filter(function (a) { return a.id === cur; })[0] || APPS[1];
    var items = APPS.map(function (a) {
      var href = hrefs[a.id] || a.url, isCur = a.id === cur;
      return '<a class="ef-apps-item" href="' + esc(href) + '"' + (isCur ? ' aria-current="page"' : '') + '>' +
        '<span class="ef-apps-tile">' + icon(a.icon) + '</span>' +
        '<span><span class="ef-apps-name">' + esc(a.name) + '</span><br><span class="ef-apps-desc">' + esc(a.desc) + '</span></span>' +
        '<span class="ef-apps-host">' + (isCur ? 'Here' : esc(a.host)) + '</span></a>';
    }).join('');
    return '<div class="ef-apps">' +
      '<button type="button" class="ef-pill-btn" data-apps-trigger aria-label="Seer apps, current: ' + esc(curApp.name) + '">' + icon('apps') + '<span class="ef-hide-sm">' + esc(curApp.name) + '</span>' + icon('chevron-down', { className: 'ef-chev' }) + '</button>' +
      '<div class="ef-apps-menu" id="' + id + '" data-origin="top-right"' + (o.align === 'left' ? ' data-align="left"' : '') + '>' + items +
      '<p class="ef-apps-base">One base under all six: markets on conditional tokens, Reality.eth answers, Kleros arbitration.</p></div></div>';
  }
  function mountAppSwitcher(el, o) {
    if (typeof el === 'string') el = $(el); if (!el) return;
    el.innerHTML = appSwitcher(o);
    dropdown($('[data-apps-trigger]', el), $('.ef-apps-menu', el));
  }

  /* ---------- Accordion (TD 21) ---------- */
  function accordion(ctx) {
    $$('.t-acc', ctx).forEach(function (acc) {
      var head = $('.t-acc-head, .ef-acc-head', acc); if (!head || head._efAcc) return; head._efAcc = true;
      var panel = $('.t-acc-panel', acc); if (panel && !panel.id) panel.id = uid('acc'); if (panel) head.setAttribute('aria-controls', panel.id);
      var open0 = acc.getAttribute('data-open') === 'true';
      head.setAttribute('aria-expanded', String(open0)); if (panel) panel.inert = !open0;
      head.addEventListener('click', function () { var open = acc.getAttribute('data-open') !== 'true'; acc.setAttribute('data-open', String(open)); head.setAttribute('aria-expanded', String(open)); if (panel) panel.inert = !open; });
    });
  }

  /* ---------- Number pop-in (TD 02) and text swap (TD 34) ---------- */
  // will-change rides on .is-animating, so the class comes off when the last digit lands
  function numberPop(group, str) {
    if (!group) return;
    group.classList.add('t-digit-group');
    var prev = group.dataset.value != null ? group.dataset.value : group.textContent.replace(/\s+/g, ''), same = 0;
    while (same < prev.length && same < str.length && prev[same] === str[same]) same++;
    clearTimeout(group._efPop); group.classList.remove('is-animating'); group.textContent = ''; group.dataset.value = str;
    var chars = str.split('');
    chars.forEach(function (ch, i) {
      var s = doc.createElement('span'); s.className = 't-digit'; s.textContent = ch; s.setAttribute('aria-hidden', 'true');
      if (i < same) s.setAttribute('data-same', '');
      if (i === chars.length - 2) s.setAttribute('data-stagger', '1'); else if (i === chars.length - 1) s.setAttribute('data-stagger', '2');
      group.appendChild(s);
    });
    var sr = doc.createElement('span'); sr.className = 'ef-sr-only'; sr.textContent = str; group.appendChild(sr);
    if (reducedMotion()) return;
    void group.offsetHeight; group.classList.add('is-animating');
    group._efPop = setTimeout(function () { group.classList.remove('is-animating'); }, cssMs('--digit-dur', 500) + 2 * cssMs('--digit-stagger', 70) + 20);
  }
  function textSwap(el, next) {
    if (!el) return;
    el.classList.add('t-text-soft');
    var prev = el.dataset.text != null ? el.dataset.text : el.textContent; if (prev === next) return;
    el.dataset.text = next; clearTimeout(el._softTimer);
    if (reducedMotion()) { el.textContent = next; return; }
    var out = doc.createElement('span'); out.className = 't-text-soft-old'; out.setAttribute('aria-hidden', 'true'); out.textContent = prev;
    var inn = doc.createElement('span'); inn.className = 't-text-soft-new'; inn.textContent = next;
    var w0 = el.getBoundingClientRect().width; el.classList.remove('is-swapping'); el.replaceChildren(out, inn);
    var w1 = inn.getBoundingClientRect().width; el.style.width = w0 + 'px'; void el.offsetWidth;
    el.classList.add('is-swapping'); el.style.width = w1 + 'px';
    el._softTimer = setTimeout(function () { el.classList.remove('is-swapping'); el.style.removeProperty('width'); el.textContent = next; }, Math.max(cssMs('--text-soft-dur', 200), cssMs('--text-soft-resize-dur', 240)) + 40);
  }

  /* ---------- Error shake (TD 12) ---------- */
  function shake(wrap, message) {
    if (!wrap) return;
    var input = wrap.classList.contains('t-input') ? wrap : $('.t-input', wrap) || wrap;
    var msg = $('.t-error-msg', wrap);
    clearTimeout(wrap._efClear);
    wrap.classList.add('is-error'); input.classList.add('is-error');
    // Text goes in after the message is visible, so role="alert" announces it
    if (msg && message != null) msg.textContent = message;
    var field = $('input,select,textarea', wrap); if (field) field.setAttribute('aria-invalid', 'true');
    input.classList.remove('is-shaking'); void input.offsetWidth; input.classList.add('is-shaking');
    var shakeMs = cssMs('--shake-dur-a', 80) * 2 + cssMs('--shake-dur-b', 60) * 2;
    setTimeout(function () { input.classList.remove('is-shaking'); }, shakeMs + 20);
    if (field && !field._efShake) {
      field._efShake = true;
      field.addEventListener('input', function () { clearError(wrap); });
    }
  }
  // The message text is emptied after its fade, so aria-describedby stops reading it
  function clearError(wrap) {
    if (!wrap) return;
    var input = wrap.classList.contains('t-input') ? wrap : $('.t-input', wrap) || wrap;
    wrap.classList.remove('is-error'); input.classList.remove('is-error');
    var field = $('input,select,textarea', wrap); if (field) field.removeAttribute('aria-invalid');
    var msg = $('.t-error-msg', wrap); if (!msg) return;
    clearTimeout(wrap._efClear);
    wrap._efClear = setTimeout(function () { if (!wrap.classList.contains('is-error')) msg.textContent = ''; }, cssMs('--revert-dur', 280));
  }

  /* ---------- Skeleton (TD 14) ---------- */
  function reveal(el, delay) {
    if (!el) return;
    var sk = $('.t-skel-skeleton', el); if (sk) sk.classList.add('is-pulsing');
    setTimeout(function () { el.classList.add('is-revealed'); el.setAttribute('aria-busy', 'false'); }, delay == null ? cssMs('--pulse-dur', 1000) * cssMs('--pulse-count', 1) : delay);
  }

  /* ---------- Sortable tables ---------- */
  function sortable(table) {
    if (!table || table._efSort) return; table._efSort = true;
    function sortIcon(th) {
      var btn = $('.ef-sort', th); if (!btn) return;
      var old = $('.ef-sort-ic', btn); if (old) old.parentNode.removeChild(old);
      var d = th.getAttribute('aria-sort');
      btn.insertAdjacentHTML('beforeend', '<span class="ef-sort-ic">' + icon(d === 'ascending' ? 'arrow-up' : d === 'descending' ? 'arrow-down' : 'sort') + '</span>');
    }
    var heads = $$('th[data-sort]', table);
    heads.forEach(sortIcon);
    heads.forEach(function (th) {
      var btn = $('.ef-sort', th); if (!btn) return;
      btn.addEventListener('click', function () {
        var dir = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
        $$('th[aria-sort]', table).forEach(function (o) { if (o !== th) o.removeAttribute('aria-sort'); });
        th.setAttribute('aria-sort', dir);
        heads.forEach(sortIcon);
        var col = Array.prototype.indexOf.call(th.parentNode.children, th), type = th.getAttribute('data-sort');
        var body = table.tBodies[0], rows = Array.prototype.slice.call(body.rows);
        rows.sort(function (a, b) {
          var A = a.cells[col], B = b.cells[col];
          var va = A.getAttribute('data-value') != null ? A.getAttribute('data-value') : A.textContent.trim();
          var vb = B.getAttribute('data-value') != null ? B.getAttribute('data-value') : B.textContent.trim();
          if (type === 'num') { va = parseFloat(va); vb = parseFloat(vb); if (isNaN(va)) va = -Infinity; if (isNaN(vb)) vb = -Infinity; return dir === 'ascending' ? va - vb : vb - va; }
          return dir === 'ascending' ? String(va).localeCompare(vb) : String(vb).localeCompare(va);
        });
        rows.forEach(function (r) { body.appendChild(r); });
        table.dispatchEvent(new CustomEvent('ef:sort', { bubbles: true, detail: { column: col, direction: dir } }));
      });
    });
    var wrap = table.closest('.ef-table-wrap');
    if (wrap) wrap.addEventListener('scroll', function () { wrap.classList.toggle('is-scrolled-x', wrap.scrollLeft > 0); }, { passive: true });
  }

  /* ---------- Charts: SVG strings, axes and labels included ---------- */
  function niceTicks(min, max, n) {
    var span = max - min || 1, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = span / n / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var out = [], v = Math.ceil(min / step) * step; for (; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function r1(n) { return Math.round(n * 10) / 10; }
  function needLabel(o, kind) { if (!o.label) warn('charts.' + kind + ' needs a label: it is the chart\'s text alternative'); }
  function sparkline(values, o) {
    o = o || {}; needLabel(o, 'sparkline'); var w = o.w || 96, h = o.h || 28, v = values.filter(isNum); if (v.length < 2) return '';
    var mn = Math.min.apply(null, v), mx = Math.max.apply(null, v), sp = mx - mn || 1;
    var pts = values.map(function (y, i) { return r1(i / (values.length - 1) * (w - 2) + 1) + ',' + r1(h - 2 - (y - mn) / sp * (h - 4)); }).join(' ');
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img" aria-label="' + esc(o.label || 'Trend') + '"><polyline points="' + pts + '" fill="none" stroke="' + (o.color || 'var(--chart-1)') + '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
  }
  /* line({series:[{label, points:[[x,y],...], color, dash}], w, h, x:{format, ticks}, y:{format, min, max, label},
           band:{y0, y1, label}, markers:[{x, label}], label}) */
  function line(o) {
    o = o || {}; needLabel(o, 'line'); var W = o.w || 640, H = o.h || 260, S = o.series || [];
    var X = o.x || {}, Y = o.y || {};
    var all = []; S.forEach(function (s) { s.points.forEach(function (p) { if (isNum(p[1])) all.push(p); }); });
    if (!all.length) return '<div class="ef-empty"><p class="ef-empty-title">No data for this period</p><p>Try a longer range.</p></div>';
    var xs = all.map(function (p) { return +p[0]; }), ys = all.map(function (p) { return p[1]; });
    var x0 = X.min != null ? X.min : Math.min.apply(null, xs), x1 = X.max != null ? X.max : Math.max.apply(null, xs);
    var y0 = Y.min != null ? Y.min : Math.min.apply(null, ys), y1 = Y.max != null ? Y.max : Math.max.apply(null, ys);
    if (o.band) { y0 = Math.min(y0, o.band.y0, o.band.y1); y1 = Math.max(y1, o.band.y0, o.band.y1); }
    var pad = (y1 - y0) * 0.08 || 1; if (Y.min == null) y0 -= pad; if (Y.max == null) y1 += pad;
    var yt = niceTicks(y0, y1, Y.ticks || 4), yf = Y.format || function (v) { return String(v); };
    var labelW = Math.max.apply(null, yt.map(function (t) { return yf(t).length; })) * 6.6 + 10;
    var direct = o.directLabels !== false && S.length > 1, rightPad = direct ? Math.min(120, Math.max.apply(null, S.map(function (s) { return (s.label || '').length; })) * 6.6 + 14) : 12;
    var L = labelW, R = W - rightPad, T = Y.label ? 26 : 12, B = H - 28;
    function px(x) { return L + (x - x0) / ((x1 - x0) || 1) * (R - L); }
    function py(y) { return B - (y - y0) / ((y1 - y0) || 1) * (B - T); }
    var g = '';
    yt.forEach(function (t) { if (t < y0 || t > y1) return; var yy = r1(py(t)); g += '<line x1="' + L + '" x2="' + R + '" y1="' + yy + '" y2="' + yy + '" stroke="var(--chart-grid)" stroke-width="1"/><text x="' + (L - 8) + '" y="' + (yy + 4) + '" text-anchor="end">' + esc(yf(t)) + '</text>'; });
    var maxT = Math.max(2, Math.min(X.count || 5, Math.floor((R - L) / 60))), xt;
    if (X.ticks) xt = X.ticks;
    else if (X.time) {
      var day = 86400, spanD = (x1 - x0) / day, stepD = [1, 2, 3, 7, 14, 30, 61, 91, 182, 365].filter(function (st) { return spanD / st <= maxT; })[0] || 365;
      xt = []; for (var tk = Math.ceil(x0 / day) * day; tk <= x1; tk += stepD * day) xt.push(tk);
    } else xt = niceTicks(x0, x1, maxT);
    var xf = X.format || function (v) { return String(v); };
    xt.forEach(function (t) { if (t < x0 || t > x1) return; var xx = r1(px(t)); g += '<line x1="' + xx + '" x2="' + xx + '" y1="' + B + '" y2="' + (B + 4) + '" stroke="var(--chart-axis)" stroke-width="1"/><text x="' + xx + '" y="' + (B + 18) + '" text-anchor="middle">' + esc(xf(t)) + '</text>'; });
    g += '<line x1="' + L + '" x2="' + R + '" y1="' + B + '" y2="' + B + '" stroke="var(--chart-axis)" stroke-width="1"/>';
    if (o.band) { var b0 = py(o.band.y0), b1 = py(o.band.y1); g += '<rect x="' + L + '" width="' + r1(R - L) + '" y="' + r1(Math.min(b0, b1)) + '" height="' + r1(Math.abs(b1 - b0)) + '" fill="var(--violet-soft)"/>' + (o.band.label ? '<text x="' + (L + 6) + '" y="' + r1(Math.min(b0, b1) + 13) + '">' + esc(o.band.label) + '</text>' : ''); }
    (o.markers || []).forEach(function (m, mi) {
      var mx = r1(px(+m.x)), right = mx > R - 70;
      g += '<line x1="' + mx + '" x2="' + mx + '" y1="' + T + '" y2="' + B + '" stroke="var(--text-2)" stroke-dasharray="3 3" stroke-width="1"/>' +
        (m.label ? '<text x="' + (right ? mx - 4 : mx + 4) + '" y="' + (T + 10 + (mi % 2) * 13) + '"' + (right ? ' text-anchor="end"' : '') + '>' + esc(m.label) + '</text>' : '');
    });
    var lines = '', ends = [];
    S.forEach(function (s, i) {
      var c = s.color || 'var(--chart-' + (i % 6 + 1) + ')', d = '', started = false;
      s.points.forEach(function (p) { if (!isNum(p[1])) { started = false; return; } d += (started ? 'L' : 'M') + r1(px(+p[0])) + ' ' + r1(py(p[1])); started = true; });
      lines += '<path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="' + (s.width || 1.75) + '"' + (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + ' stroke-linejoin="round" stroke-linecap="round"/>';
      var last = s.points.filter(function (p) { return isNum(p[1]); }).slice(-1)[0];
      if (direct && last) ends.push({ y: py(last[1]), label: s.label, c: c, x: px(+last[0]) });
    });
    ends.sort(function (a, b) { return a.y - b.y; });
    for (var k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    // The end dot carries the series colour; label text stays --text (several series colours are under 4.5:1)
    ends.forEach(function (e) { lines += '<circle cx="' + r1(e.x) + '" cy="' + r1(e.y) + '" r="2.5" fill="' + e.c + '"/><text x="' + (R + 8) + '" y="' + r1(e.y + 4) + '" style="fill:var(--text)">' + esc(e.label) + '</text>'; });
    var ylab = Y.label ? '<text x="0" y="10" text-anchor="start">' + esc(Y.label) + '</text>' : '';
    return '<svg class="ef-chart" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(o.label || 'Chart') + '" style="font:12px var(--font-sans);fill:var(--chart-axis);font-variant-numeric:tabular-nums">' + ylab + g + lines + '</svg>';
  }
  // bars([{label, value, note, color}], {format, max, label}) -> HTML ranked bar list (readable at 390)
  function bars(items, o) {
    o = o || {}; needLabel(o, 'bars'); var f = o.format || function (v) { return fmt.pct(v); };
    var mx = o.max || Math.max.apply(null, items.map(function (i) { return isNum(i.value) ? i.value : 0; })) || 1;
    return '<ol class="ef-hbars" role="list" aria-label="' + esc(o.label || 'Ranked values') + '">' + items.map(function (it, i) {
      var w = isNum(it.value) ? Math.max(0.5, it.value / mx * 100) : 0;
      return '<li class="ef-hbar"><span class="ef-hbar-rank">' + (i + 1) + '</span><span class="ef-hbar-label" title="' + esc(it.label) + '">' + esc(it.label) + (it.note ? ' <span class="ef-hbar-note">' + esc(it.note) + '</span>' : '') + '</span><span class="ef-hbar-val">' + esc(isNum(it.value) ? f(it.value) : '-') + '</span><span class="ef-bar"><i style="--v:' + r1(w) + '%' + (it.color ? ';background:' + it.color : '') + '"></i></span></li>';
    }).join('') + '</ol>';
  }
  // columns([{label, value}], {w, h, format, label}) -> SVG vertical bars with a value axis
  function columns(items, o) {
    o = o || {}; needLabel(o, 'columns'); var W = o.w || 480, H = o.h || 200, f = o.format || function (v) { return String(v); };
    var mx = o.max || Math.max.apply(null, items.map(function (i) { return i.value || 0; })) || 1, yt = niceTicks(0, mx, 4), top = yt[yt.length - 1] || mx;
    var L = Math.max.apply(null, yt.map(function (t) { return f(t).length; })) * 6.6 + 10, B = H - 24, T = 8, bw = (W - L) / items.length;
    var g = yt.map(function (t) { var y = r1(B - t / top * (B - T)); return '<line x1="' + L + '" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="var(--chart-grid)"/><text x="' + (L - 8) + '" y="' + (y + 4) + '" text-anchor="end">' + esc(f(t)) + '</text>'; }).join('');
    var b = items.map(function (it, i) { var h = (it.value || 0) / top * (B - T), x = L + i * bw + bw * 0.18; return '<rect x="' + r1(x) + '" y="' + r1(B - h) + '" width="' + r1(bw * 0.64) + '" height="' + r1(h) + '" rx="2" fill="' + (it.color || 'var(--chart-1)') + '"><title>' + esc(it.label + ': ' + f(it.value)) + '</title></rect><text x="' + r1(x + bw * 0.32) + '" y="' + (B + 16) + '" text-anchor="middle">' + esc(it.label) + '</text>'; }).join('');
    return '<svg class="ef-chart" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(o.label || 'Bar chart') + '" style="font:12px var(--font-sans);fill:var(--chart-axis);font-variant-numeric:tabular-nums">' + g + b + '</svg>';
  }
  /* table(cfg, {maxH}) -> the same data as an .ef-table, for a "View as table" toggle.
     cfg is a line() config ({series, x, y, label}) or {items, format, label} for columns()/bars(). */
  function dataTable(cfg, o) {
    cfg = cfg || {}; o = o || {};
    var head, rows;
    if (cfg.series) {
      var X = cfg.x || {}, Y = cfg.y || {}, xf = X.format || function (v) { return String(v); }, yf = Y.format || function (v) { return String(v); };
      var xs = []; cfg.series.forEach(function (s) { s.points.forEach(function (p) { if (xs.indexOf(+p[0]) < 0) xs.push(+p[0]); }); });
      xs.sort(function (a, b) { return a - b; });
      var maps = cfg.series.map(function (s) { var m = {}; s.points.forEach(function (p) { m[+p[0]] = p[1]; }); return m; });
      head = '<th scope="col">' + esc(X.label || 'Time') + '</th>' + cfg.series.map(function (s) { return '<th scope="col" class="num">' + esc(s.label || '') + '</th>'; }).join('');
      rows = xs.map(function (x) { return '<tr><th scope="row" style="font-weight:400">' + esc(xf(x)) + '</th>' + maps.map(function (m) { return '<td class="num">' + (isNum(m[x]) ? esc(yf(m[x])) : '-') + '</td>'; }).join('') + '</tr>'; });
    } else {
      var items = cfg.items || [], f = cfg.format || function (v) { return String(v); };
      head = '<th scope="col">' + esc(cfg.labelHeader || 'Item') + '</th><th scope="col" class="num">' + esc(cfg.valueHeader || 'Value') + '</th>';
      rows = items.map(function (it) { return '<tr><th scope="row" style="font-weight:400">' + esc(it.label) + '</th><td class="num">' + (isNum(it.value) ? esc(f(it.value)) : '-') + '</td></tr>'; });
    }
    return '<div class="ef-table-wrap" data-max-h style="--max-h:' + (o.maxH || 320) + 'px"><table class="ef-table ef-table--dense"><caption class="ef-sr-only">' + esc(cfg.label || 'Chart data') + '</caption><thead><tr>' + head + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  // mount(el, 'line'|'columns', config): renders at the element's width and re-renders on resize
  function mountChart(el, kind, cfg) {
    if (typeof el === 'string') el = $(el); if (!el) return;
    function draw() { var w = Math.max(280, Math.round(el.clientWidth || 640)); var c = Object.assign({}, cfg, { w: w }); el.innerHTML = kind === 'columns' ? columns(cfg.items, c) : line(c); }
    draw();
    if (window.ResizeObserver) { var last = el.clientWidth; new ResizeObserver(function () { if (Math.abs(el.clientWidth - last) > 4) { last = el.clientWidth; draw(); } }).observe(el); }
  }

  /* ---------- Markets: one basis everywhere, Invalid always present ---------- */
  var STATUS = {
    not_open: { label: 'Trading open', tone: 'violet', tip: 'Trading is open. The Reality.eth question does not accept answers yet.' },
    open: { label: 'Reports open', tone: 'neutral', tip: 'Trading continues and the Reality.eth question accepts answers.' },
    answer_not_final: { label: 'Answered, challenge window', tone: 'warn', tip: 'An answer is posted on Reality.eth. Anyone can challenge it by doubling the bond before the timeout.' },
    in_dispute: { label: 'In dispute (Kleros)', tone: 'warn', tip: 'The answer was escalated to Kleros arbitration.' },
    pending_execution: { label: 'Pending execution', tone: 'warn', tip: 'The answer is final; the payout is waiting to be reported on-chain.' },
    closed: { label: 'Resolved', tone: 'pos', tip: 'The market resolved. Winning outcome tokens redeem for collateral.' },
    invalid: { label: 'Resolved Invalid', tone: 'invalid', tip: 'Resolved Invalid: every outcome token redeems at an equal share.' }
  };
  var VERIFY = {
    verified: { label: 'Verified', tone: 'pos', icon: 'verified', tip: 'Listed on Kleros Curate after review.' },
    verifying: { label: 'Verifying', tone: 'neutral', icon: 'clock', tip: 'Submitted to Kleros Curate; the challenge period is running.' },
    challenged: { label: 'Challenged', tone: 'warn', icon: 'gavel', tip: 'A Curate listing was challenged and awaits a ruling.' },
    not_verified: { label: 'Not verified', tone: 'neutral', icon: 'shield', tip: 'Not reviewed on Kleros Curate. Read the question and resolution rules before trading.' }
  };
  // badge(text, tone, {icon, tip, passive}): with a tip it is a <button> (keyboard reaches the tip); passive keeps a hover-only <span>
  function badge(text, tone, o) {
    o = o || {};
    var cls = 'ef-badge' + (tone && tone !== 'neutral' ? ' ef-badge--' + tone : ''), inner = (o.icon ? icon(o.icon) : '') + esc(text);
    if (o.tip && !o.passive) return '<button type="button" class="' + cls + '" data-tip="' + esc(o.tip) + '">' + inner + '</button>';
    return '<span class="' + cls + '"' + (o.tip ? ' data-tip-passive data-tip="' + esc(o.tip) + '"' : '') + '>' + inner + '</span>';
  }
  function statusOf(m) {
    if (m.status === 'closed' && m.outcomes && m.outcomes.some(function (x) { return x.isInvalid && x.isWinner; })) return STATUS.invalid;
    return STATUS[m.status] || { label: m.statusLabel || m.status, tone: 'neutral' };
  }
  function statusBadge(m, o) { var s = statusOf(m); return badge(s.label, s.tone, { tip: s.tip, passive: o && o.passive }); }
  function verifyBadge(v, o) { var s = VERIFY[v] || VERIFY.not_verified; return badge(s.label, s.tone, { icon: s.icon, tip: s.tip, passive: o && o.passive }); }
  // Prices on one basis. raw: pool price x 100 (default). normalised: rescaled over priced outcomes, on request only.
  function basis(m, normalised) {
    var priced = m.outcomes.filter(function (o) { return !o.isInvalid; });
    var raw = priced.map(function (o) { return o.pricePct; });
    var shown = normalised ? fmt.normalise(raw) : raw;
    var sum = raw.reduce(function (t, v) { return t + (isNum(v) ? v : 0); }, 0);
    return { outcomes: priced.map(function (o, i) { return Object.assign({}, o, { shownPct: shown[i] }); }), invalid: m.outcomes.filter(function (o) { return o.isInvalid; })[0] || null, rawSum: sum, normalised: !!normalised };
  }
  var INVALID_TIP = 'Invalid pays out if the question cannot be answered as asked. It has no pool, so it shows no price.';
  function invalidRow() { return '<div class="ef-orow is-invalid"><span class="ef-orow-name"><span>Invalid</span></span><button type="button" class="ef-orow-pct" data-tip="' + esc(INVALID_TIP) + '"><span class="ef-sr-only">No price</span><span aria-hidden="true">-</span></button></div>'; }
  function isBinary(m) { var n = m.outcomes.filter(function (o) { return !o.isInvalid; }).map(function (o) { return o.name.toLowerCase(); }); return n.length === 2 && n[0] === 'yes' && n[1] === 'no'; }
  /* marketCard(m, {normalised, href, rows, invalid}) -> HTML string. Kit chip labels per type:
     Yes/No markets: Yes and No outcome tokens, each at its own price. Categorical rows: Buy and Sell of
     that outcome's token (Seer has no per-outcome No token). Scalar: UP and DOWN tokens, bounds in units. */
  function marketCard(m, o) {
    o = o || {};
    var b = basis(m, o.normalised), closed = m.status === 'closed', href = o.href || m.appUrl || LINKS.docs, note = '';
    var head = '<div class="ef-mcard-head"><span class="ef-tile" aria-hidden="true">' + icon(categoryIcon((m.displayCategory || '').split(/[ /]/)[0])) + '</span>' +
      '<a class="ef-mcard-title" href="' + esc(href) + '" title="' + esc(m.title) + '">' + esc(m.title) + '</a></div>';
    var body = '';
    var pctTip = b.normalised ? 'Normalised: rescaled so priced outcomes sum to 100%.' : 'Implied, unnormalised: the pool price of this outcome token. Seer odds do not sum to 100%.';
    if (m.parent) body += '<p class="ef-meta" title="' + esc(m.parent.title) + '">' + icon('branch', { size: 14 }) + 'If ' + esc(m.parent.outcomeName) + ' on: ' + '<span class="ef-truncate" style="max-width:170px">' + esc(m.parent.title) + '</span></p>';
    if ((m.type === 'scalar' || isBinary(m)) && !closed) {
      var up = m.type === 'scalar' ? b.outcomes.filter(function (x) { return x.name === 'UP'; })[0] : b.outcomes[0];
      var dn = m.type === 'scalar' ? b.outcomes.filter(function (x) { return x.name === 'DOWN'; })[0] : b.outcomes[1];
      var lu = m.type === 'scalar' ? 'Up' : 'Yes', ld = m.type === 'scalar' ? 'Down' : 'No';
      body += '<div class="ef-big"><button type="button" class="ef-bigbtn ef-bigbtn--primary" data-outcome="' + esc(up.name) + '"><span>' + lu + '</span><span class="ef-num" data-tip-passive data-tip="' + esc(pctTip) + '">' + fmt.pct(up.shownPct) + '</span></button>' +
        '<button type="button" class="ef-bigbtn" data-outcome="' + esc(dn.name) + '"><span>' + ld + '</span><span class="ef-num" data-tip-passive data-tip="' + esc(pctTip) + '">' + fmt.pct(dn.shownPct) + '</span></button></div>';
      if (m.scalar && m.scalar.lowerBound != null) note = '<span>Range ' + fmt.num(m.scalar.lowerBound, m.scalar.lowerBound < 1 ? 1 : 0) + ' to ' + fmt.num(m.scalar.upperBound) + ' ' + esc(m.scalar.unit || '') + '</span>';
    } else {
      var rows = b.outcomes.slice().sort(function (x, y) { return (y.shownPct || -1) - (x.shownPct || -1); });
      var n = o.rows || 2, shown = rows.slice(0, n);
      // Multi-scalar payouts are shares of 1e18, not 0/1 winners: print the resolved share beside the market price
      var shares = closed && m.type === 'multi-scalar' ? m.outcomes.reduce(function (t, x) { return t + (Number(x.payoutNumerator) || 0); }, 0) : 0;
      body += '<div class="ef-mcard-rows">' + shown.map(function (x) {
        var right = closed && shares
          ? '<span class="ef-meta ef-num" title="Resolved share of the payout">Resolved ' + fmt.pct((Number(x.payoutNumerator) || 0) / shares * 100, { digits: 2 }) + '</span>'
          : closed
          ? (x.isWinner ? '<span class="ef-badge ef-badge--pos">' + icon('check') + 'Won</span>' : '')
          : '<span class="ef-orow-picks"><button type="button" class="ef-pick ef-pick--primary" data-outcome="' + esc(x.name) + '" aria-label="Buy ' + esc(x.name) + '">Buy</button><button type="button" class="ef-pick" data-outcome="' + esc(x.name) + '" aria-label="Sell ' + esc(x.name) + '">Sell</button></span>';
        return '<div class="ef-orow' + (x.isWinner && !shares ? ' is-winner' : '') + '"><span class="ef-orow-name" title="' + esc(x.name) + '"><span>' + esc(x.name) + '</span></span><span class="ef-orow-pct" data-tip-passive data-tip="' + esc(pctTip) + '">' + fmt.pct(x.shownPct) + '</span>' + right + '</div>';
      }).join('') + '</div>';
      if (rows.length > n) note = '<a href="' + esc(href) + '">+' + (rows.length - n) + ' more</a>';
    }
    var sumTip = (b.normalised ? 'Normalised view. Raw sum ' : 'Raw sum of implied odds: ') + fmt.pct(b.rawSum) + '. Each outcome has its own pool, so the sum is not 100%.';
    note += (note ? '<span class="ef-meta-dot"></span>' : '') + '<span data-tip-passive data-tip="' + esc(sumTip) + '">Sum ' + fmt.pct(b.rawSum) + '</span>';
    body += '<div class="ef-mcard-note"><span class="ef-meta">' + note + '</span>' +
      (o.invalid !== false && b.invalid ? '<span class="ef-badge ef-badge--invalid" data-tip-passive data-tip="' + esc(INVALID_TIP) + '">Invalid<span class="ef-sr-only">, no price</span><span aria-hidden="true">-</span></span>' : '') + '</div>';
    var vs = VERIFY[m.verification] || VERIFY.not_verified;
    var foot = '<div class="ef-mcard-foot"><span class="ef-meta"><span title="' + esc(fmt.usd(m.volumeUSD)) + ' volume">' + fmt.usd(m.volumeUSD, { compact: true }) + ' Vol.</span><span class="ef-meta-dot"></span><span>' + esc(m.chain) + '</span>' +
      '<span data-tip-passive data-tip="' + esc(vs.label + '. ' + vs.tip) + '" role="img" aria-label="' + esc(vs.label) + '" style="display:inline-flex;color:' + (m.verification === 'verified' ? 'var(--pos)' : 'var(--text-2)') + '">' + icon(vs.icon, { size: 14 }) + '</span></span>' +
      statusBadge(m, { passive: true }) + '<button type="button" class="ef-icon-btn" aria-pressed="false" aria-label="Bookmark market" data-bookmark>' + icon('bookmark', { size: 14 }) + '</button></div>';
    return '<article class="ef-mcard" data-market="' + esc(m.id) + '">' + head + body + foot + '</article>';
  }
  // Demo-wallet quote: price is the outcome token price in collateral (0.353), amount in collateral
  function quote(amount, price) {
    if (!isNum(amount) || !isNum(price) || price <= 0) return null;
    var shares = amount / price;
    return { shares: shares, avgPrice: price, payout: shares, profit: shares - amount, returnPct: (shares - amount) / amount * 100 };
  }

  /* ---------- Copy ---------- */
  function copy(text, note) {
    function done() { toast(note || 'Copied to clipboard', { tone: 'pos' }); }
    try { if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, function () { toast('Copy failed. Select the text and copy it by hand.', { tone: 'neg' }); }); return; } } catch (e) { /* fall through */ }
    var ta = doc.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; doc.body.appendChild(ta); ta.select();
    var ok = false; try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
    doc.body.removeChild(ta); if (ok) done(); else toast('Copy failed. Select the text and copy it by hand.', { tone: 'neg' });
  }

  /* ---------- Auto-wire ---------- */
  var keysBound = false;
  function init(ctx) {
    ensureToasts();
    theme.bind(ctx);
    tooltips(ctx);
    accordion(ctx);
    $$('[role="tablist"][data-tabs]', ctx).forEach(function (b) { tabs(b); });
    $$('[role="radiogroup"][data-radios]', ctx).forEach(function (g) { radios(g); });
    $$('table[data-sortable]', ctx).forEach(sortable);
    $$('[data-apps]', ctx).forEach(function (el) { if (!el._efApps) { el._efApps = true; mountAppSwitcher(el, { current: el.getAttribute('data-apps'), align: el.getAttribute('data-align') }); } });
    $$('[data-sheet-open]', ctx).forEach(function (b) { if (b._efSheet) return; b._efSheet = true; b.addEventListener('click', function () { var sid = b.getAttribute('data-sheet-open'), scope = b.closest('[data-sheet-scope]'); openSheet((scope && scope.querySelector('#' + sid)) || sid); }); });
    $$('[data-sheet-close]', ctx).forEach(function (b) { if (b._efSheetC) return; b._efSheetC = true; b.addEventListener('click', closeSheet); });
    $$('[data-copy]', ctx).forEach(function (b) { if (b._efCopy) return; b._efCopy = true; b.addEventListener('click', function () { copy(b.getAttribute('data-copy'), b.getAttribute('data-copy-note')); }); });
    $$('[data-snapshot]', ctx).forEach(function (el) { if (!el.textContent.trim()) el.textContent = fmt.snapshot(el.getAttribute('data-snapshot') || SNAPSHOT); });
    if (!keysBound) { keysBound = true; doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideTip(); }); }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { init(); }); else init();

  window.SeerUI = {
    apps: APPS, links: LINKS, snapshotDate: SNAPSHOT,
    icon: icon, icons: Object.keys(ICONS), categoryIcon: categoryIcon,
    theme: theme, fmt: fmt,
    tabs: tabs, radios: radios, tooltips: tooltips, toast: toast,
    sheet: { open: openSheet, close: closeSheet },
    dropdown: dropdown, appSwitcher: appSwitcher, mountAppSwitcher: mountAppSwitcher,
    accordion: accordion, numberPop: numberPop, textSwap: textSwap, shake: shake, clearError: clearError, reveal: reveal, sortable: sortable,
    charts: { sparkline: sparkline, line: line, bars: bars, columns: columns, table: dataTable, mount: mountChart, ticks: niceTicks },
    market: { card: marketCard, basis: basis, status: statusOf, statusBadge: statusBadge, verifyBadge: verifyBadge, badge: badge, isBinary: isBinary, invalidRow: invalidRow, quote: quote, STATUS: STATUS, VERIFY: VERIFY, INVALID_TIP: INVALID_TIP },
    copy: copy, init: init, reducedMotion: reducedMotion, esc: esc
  };
})();

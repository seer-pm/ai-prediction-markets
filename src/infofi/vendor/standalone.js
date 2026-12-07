/* eslint-disable */
// @ts-nocheck
/* Ported from the Rebrand Part II winner, InfoFi (designs/infofi/infofi.js identicon/highlight + designs/infofi/deep/kit.js helpers), by docs/infofi-rollout/port-deep.py.
   Edits are mechanical (module wrapper, live data instead of the snapshot, in-app routes); do not edit by hand. */
import "./ui.js";

/** I and K for createDeep: env = { snapshotLabel, marketHref(chainId, id), trade(el, model, o) } */
export function standalone(env) {
  'use strict';
  var U = window.SeerUI, doc = document, esc = U.esc, fmt = U.fmt;
  var I = { snapshotLabel: env.snapshotLabel }, ROOT = env.root || doc;
  function $(s, c) { return (c || ROOT).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || ROOT).querySelectorAll(s)); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function rm() { return U.reducedMotion(); }
  function qs(k) { try { return new URLSearchParams(window.location.search).get(k) || ''; } catch (e) { return ''; } }
  /* In-page anchor that survives a <base> element */
  function here(id) { return window.location.pathname + window.location.search + '#' + id; }
  function snapHTML() { return '<span class="ef-snap">' + U.icon('clock', { size: 14 }) + esc(env.snapshotLabel || fmt.snapshot()) + '</span>'; }
  function scrollToEl(el) { if (el) el.scrollIntoView({ block: 'start', behavior: rm() ? 'auto' : 'smooth' }); }

  function identicon(addr) {
    var hex = String(addr || '').replace(/^0x/i, ''), cells = '';
    function on(r, c) { var b = parseInt(hex.substr((r * 3 + c + 2) * 2, 2), 16); return isFinite(b) && b % 2 === 0; }
    for (var r = 0; r < 5; r++) for (var c = 0; c < 5; c++) {
      var src = c < 3 ? c : 4 - c;
      if (on(r, src)) cells += '<rect class="on" x="' + (2 + c * 3.2).toFixed(1) + '" y="' + (2 + r * 3.2).toFixed(1) + '" width="3.2" height="3.2"/>';
    }
    return '<svg class="if-ident" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><rect class="bg" width="20" height="20" rx="4"/>' + cells + '</svg>';
  }
  var STR = '"(?:[^"\\\\\\n]|\\\\.)*"', SQ = "'(?:[^'\\\\\\n]|\\\\.)*'", NUM = '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b';
  function rx(src) { return new RegExp(src, 'my'); }
  function attrs(src) { return lex(src, [[rx('[A-Za-z_:][\\w:.-]*'), 'attr'], [rx('='), 'pun'], [rx(STR + '|' + SQ), 'str']]); }
  var LEX = {
    json: [[rx(STR + '(?=\\s*:)'), 'key'], [rx(STR), 'str'], [rx(NUM), 'num'], [rx('\\b(?:true|false|null)\\b'), 'lit'], [rx('[{}\\[\\],:]'), 'pun']],
    js: [[rx('//[^\\n]*'), 'com'], [rx('^>'), 'pmt'], [rx(STR + '(?=\\s*:)'), 'key'], [rx(STR + '|' + SQ), 'str'], [rx('->'), 'pun'],
      [rx('\\b(?:true|false|null|undefined|string|number|boolean)\\b'), 'lit'], [rx('[A-Za-z_$][\\w$]*(?=\\s*:)'), 'key'], [rx('[A-Za-z_$][\\w$]*(?=\\()'), 'fn'],
      [rx('[A-Za-z_$][\\w$]*'), null], [rx(NUM), 'num'], [rx('[{}\\[\\]().,:;=]'), 'pun']],
    shell: [[rx('#[^\\n]*'), 'com'], [rx('^[ \\t]*[A-Za-z][\\w.-]*'), 'cmd'], [rx(SQ + '|' + STR), 'str'], [rx('--?[A-Za-z][\\w-]*'), 'flag'],
      [rx('\\\\$'), 'pun'], [rx('[\\w][\\w.\\/:@%-]*'), null]],
    html: [[rx('<!--[\\s\\S]*?-->'), 'com'],
      [rx('(</?)([A-Za-z][\\w-]*)([^<>]*?)(/?>)'), function (m) { return tok('pun', m[1]) + tok('tag', m[2]) + attrs(m[3]) + tok('pun', m[4]); }]],
    csv: [[rx('^[^\\n]*(?=\\n)'), 'key'], [rx(STR), 'str'], [rx(NUM), 'num'], [rx(','), 'pun'], [rx('[^,\\n"]+'), null]]
  };
  function tok(cls, t) { return cls ? '<span class="if-t-' + cls + '">' + esc(t) + '</span>' : esc(t); }
  function lex(text, rules) {
    var out = '', plain = '', i = 0, n = text.length;
    function flush() { if (plain) { out += esc(plain); plain = ''; } }
    while (i < n) {
      var hit = null;
      for (var r = 0; r < rules.length && !hit; r++) { rules[r][0].lastIndex = i; var m = rules[r][0].exec(text); if (m && m[0].length) hit = [m, rules[r][1]]; }
      if (!hit) { plain += text.charAt(i); i += 1; continue; }
      flush();
      out += typeof hit[1] === 'function' ? hit[1](hit[0]) : tok(hit[1], hit[0][0]);
      i += hit[0][0].length;
    }
    flush();
    return out;
  }
  function highlight(text, lang) { var rules = LEX[lang]; return rules ? lex(String(text), rules) : esc(text); }
  I.identicon = identicon; I.highlight = highlight;
  function narrow() { return window.matchMedia('(max-width: 1023px)').matches; }
  var K = { $: $, $$: $$, isNum: isNum, rm: rm, qs: qs, here: here, snapHTML: snapHTML, scrollToEl: scrollToEl, narrow: narrow,
    marketHref: env.marketHref, byId: function () { return null; }, trade: env.trade };
  return { I: I, K: K };
}

/* eslint-disable */
// @ts-nocheck
/* Ported from the Rebrand Part II winner, InfoFi (designs/infofi/chartkit.js), by docs/infofi-rollout/port-deep.py.
   Edits are mechanical (module wrapper, live data instead of the snapshot, in-app routes); do not edit by hand. */
/* ChartKit: zoom, pan and a hover readout for the site's hand-drawn SVG charts (window.ChartKit).
   A chart keeps drawing itself; the kit owns the visible x-range and calls onChange(a, b) when it moves.

   var z = ChartKit.zoom(box, { x0, x1, minSpan, plot: () => ({ left, right }), onChange: (a, b) => redraw() });
     box: the element that holds the chart (gets the toolbar and the gestures)
     plot(): the plot area's left and right edges in px, relative to box
     z.domain() -> [a, b]; z.set(a, b); z.reset(); z.toX(px) -> data x for a px inside box
   var tip = ChartKit.tip(box); tip.show(px, py, html); tip.hide();

   Gestures: ⌘/Ctrl + wheel or a trackpad pinch zooms at the pointer; drag pans once zoomed; double-click resets;
   two-finger pinch on touch; keys + − 0 when the box has focus; buttons for all three. Plain wheel scrolls the page. */
(function () {
  var doc = document, rmq = window.matchMedia('(prefers-reduced-motion: reduce)');
  var ICON = {
    plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    minus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10"/></svg>',
    reset: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2M3.5 2.8v2.4h2.4"/></svg>'
  };
  var MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  function zoom(box, o) {
    var X0 = o.x0, X1 = o.x1, min = o.minSpan || (X1 - X0) / 40, a = X0, b = X1, raf = 0, anim = 0;
    box.classList.add('ck-box');
    if (!box.hasAttribute('tabindex')) box.tabIndex = 0;
    var bar = doc.createElement('div');
    bar.className = 'ck-bar';
    bar.innerHTML = '<span class="ck-hint" aria-hidden="true">' + (MAC ? '⌘' : 'Ctrl') + ' + scroll to zoom</span>' +
      '<button type="button" class="ck-btn" data-z="in" aria-label="Zoom in">' + ICON.plus + '</button>' +
      '<button type="button" class="ck-btn" data-z="out" aria-label="Zoom out">' + ICON.minus + '</button>' +
      '<button type="button" class="ck-btn" data-z="reset" aria-label="Show the whole range" hidden>' + ICON.reset + '</button>';
    box.appendChild(bar);
    var resetBtn = bar.querySelector('[data-z="reset"]');

    function plot() { var p = o.plot ? o.plot() : null; return p || { left: 0, right: box.clientWidth }; }
    function toX(px) { var p = plot(); return a + (px - p.left) / Math.max(1, p.right - p.left) * (b - a); }
    function clamp(na, nb) {
      var span = Math.max(min, Math.min(X1 - X0, nb - na));
      var c = (na + nb) / 2; na = c - span / 2; nb = c + span / 2;
      if (na < X0) { nb += X0 - na; na = X0; }
      if (nb > X1) { na -= nb - X1; nb = X1; }
      return [Math.max(X0, na), Math.min(X1, nb)];
    }
    function apply(na, nb) {
      var r = clamp(na, nb);
      if (r[0] === a && r[1] === b) return;
      a = r[0]; b = r[1];
      var zoomed = b - a < (X1 - X0) * 0.999;
      box.classList.toggle('is-zoomed', zoomed); resetBtn.hidden = !zoomed;
      if (!raf) raf = requestAnimationFrame(function () { raf = 0; o.onChange(a, b); });
    }
    // Eases to a target range over 220 ms; keeps the anchor point under the pointer still
    function glide(na, nb) {
      cancelAnimationFrame(anim);
      if (rmq.matches) { apply(na, nb); return; }
      var sa = a, sb = b, t0 = 0, r = clamp(na, nb);
      function step(t) { if (!t0) t0 = t; var k = Math.min(1, (t - t0) / 220), e = 1 - Math.pow(1 - k, 3); apply(sa + (r[0] - sa) * e, sb + (r[1] - sb) * e); if (k < 1) anim = requestAnimationFrame(step); }
      anim = requestAnimationFrame(step);
    }
    function zoomAt(x, f, smooth) {
      var na = x - (x - a) * f, nb = x + (b - x) * f;
      if (smooth) glide(na, nb); else apply(na, nb);
    }
    function mid() { return (a + b) / 2; }

    bar.addEventListener('click', function (e) {
      var btn = e.target.closest('.ck-btn'); if (!btn) return;
      var z = btn.getAttribute('data-z');
      if (z === 'in') zoomAt(mid(), 0.5, true); else if (z === 'out') zoomAt(mid(), 2, true); else glide(X0, X1);
    });
    box.addEventListener('wheel', function (e) {
      if (!(e.ctrlKey || e.metaKey)) { box.classList.add('is-hinting'); clearTimeout(box._hint); box._hint = setTimeout(function () { box.classList.remove('is-hinting'); }, 1400); return; }
      e.preventDefault();
      var r = box.getBoundingClientRect();
      zoomAt(toX(e.clientX - r.left), Math.exp(e.deltaY * 0.01), false);
    }, { passive: false });
    box.addEventListener('dblclick', function (e) { if (e.target.closest('.ck-bar')) return; glide(X0, X1); });
    box.addEventListener('keydown', function (e) {
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(mid(), 0.5, true); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAt(mid(), 2, true); }
      else if (e.key === '0') { e.preventDefault(); glide(X0, X1); }
    });

    // Drag pans once zoomed; two touches pinch
    var pts = {}, drag = null, pinch = null;
    box.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.ck-bar, a, button')) return;
      pts[e.pointerId] = e.clientX;
      var ids = Object.keys(pts);
      if (ids.length === 2) { var r = box.getBoundingClientRect(), xa = pts[ids[0]], xb = pts[ids[1]]; pinch = { d: Math.abs(xa - xb) || 1, c: toX((xa + xb) / 2 - r.left), a: a, b: b }; drag = null; }
      else if (b - a < X1 - X0) { drag = { x: e.clientX, a: a, b: b }; box.setPointerCapture(e.pointerId); box.classList.add('is-dragging'); }
    });
    box.addEventListener('pointermove', function (e) {
      if (!(e.pointerId in pts)) return;
      pts[e.pointerId] = e.clientX;
      var p = plot(), w = Math.max(1, p.right - p.left);
      if (pinch) {
        var ids = Object.keys(pts); if (ids.length < 2) return;
        var f = pinch.d / (Math.abs(pts[ids[0]] - pts[ids[1]]) || 1);
        apply(pinch.c - (pinch.c - pinch.a) * f, pinch.c + (pinch.b - pinch.c) * f);
      } else if (drag) {
        var dx = (e.clientX - drag.x) / w * (drag.b - drag.a);
        apply(drag.a - dx, drag.b - dx);
      }
    });
    function up(e) { delete pts[e.pointerId]; if (Object.keys(pts).length < 2) pinch = null; if (!Object.keys(pts).length) { drag = null; box.classList.remove('is-dragging'); } }
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);

    return {
      domain: function () { return [a, b]; },
      set: function (na, nb) { glide(na, nb); },
      reset: function () { glide(X0, X1); },
      toX: toX,
      extent: function (nx0, nx1) { X0 = nx0; X1 = nx1; min = o.minSpan || (X1 - X0) / 40; a = X0; b = X1; box.classList.remove('is-zoomed'); resetBtn.hidden = true; }
    };
  }

  // A floating readout inside box, kept within its edges
  function tip(box) {
    var el = doc.createElement('div');
    el.className = 'ck-tip'; el.setAttribute('aria-hidden', 'true');
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    box.appendChild(el);
    return {
      show: function (px, py, html) {
        el.innerHTML = html; el.classList.add('is-on');
        var w = el.offsetWidth, h = el.offsetHeight, W = box.clientWidth;
        var x = px + 14 + w > W ? px - 14 - w : px + 14, y = Math.max(4, py - h - 10);
        el.style.transform = 'translate(' + Math.round(Math.max(4, x)) + 'px,' + Math.round(y) + 'px)';
      },
      hide: function () { el.classList.remove('is-on'); }
    };
  }

  window.ChartKit = { zoom: zoom, tip: tip };
})();

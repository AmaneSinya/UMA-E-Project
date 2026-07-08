/* 코스 다이어그램 SVG 렌더러
 * 위에서부터: 경사 프로필 / 직선·코너 밴드 / 페이즈 밴드 / 포지션킵·라스트스퍼트 밴드 / 거리 눈금
 */
window.UmaViz = (function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function el(name, attrs, text) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }

  var PHASE_LABEL = { 0: '초반', 1: '중반', 2: '종반', 3: '종반' };
  var PHASE_COLOR = { 0: '#aadef5', 1: '#c9ecb0', 2: '#ffa8c5', 3: '#ffa8c5' };

  function cornerLabel(num, isLast, hasAfter) {
    return '코너' + num;
  }

  function render(container, ctx) {
    container.innerHTML = '';
    var W = 1000, H = 320;
    var padL = 16, padR = 16;
    var plotW = W - padL - padR;
    var dist = ctx.dist;
    var mx = function (m) { return padL + (m / dist) * plotW; };

    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'course-svg' });

    // ----- 1. 경사 프로필 (0~90px) -----
    var slopeTop = 8, slopeH = 82, zeroY = slopeTop + slopeH * 0.62;
    var mPerPx = 0.09; // 고저차 스케일
    // 경사 구간으로부터 고도 곡선 적분
    var pts = [[0, 0]];
    var elev = 0;
    var slopes = (ctx.slopes || []).slice().sort(function (a, b) { return a[1] - b[1]; });
    var cur = 0;
    slopes.forEach(function (s) {
      var pct = s[0], st = s[1], en = s[2];
      if (st > cur) pts.push([st, elev]);
      elev += (en - st) * pct / 100;
      pts.push([en, elev]);
      cur = en;
    });
    if (cur < dist) pts.push([dist, elev]);

    var minE = 0, maxE = 0;
    pts.forEach(function (p) { minE = Math.min(minE, p[1]); maxE = Math.max(maxE, p[1]); });
    var range = Math.max(maxE - minE, 8); // 최소 ±4m 스케일
    var ey = function (e) { return zeroY - (e / range) * slopeH * 0.8; };

    var d = 'M' + mx(0) + ',' + (slopeTop + slopeH) + ' L' + mx(0) + ',' + ey(pts[0][1]);
    pts.forEach(function (p) { d += ' L' + mx(p[0]) + ',' + ey(p[1]); });
    d += ' L' + mx(dist) + ',' + (slopeTop + slopeH) + ' Z';
    svg.appendChild(el('path', { d: d, fill: '#d3f0c2', stroke: 'none' }));
    var line = 'M' + mx(pts[0][0]) + ',' + ey(pts[0][1]);
    pts.forEach(function (p) { line += ' L' + mx(p[0]) + ',' + ey(p[1]); });
    svg.appendChild(el('path', { d: line, fill: 'none', stroke: '#7cc95e', 'stroke-width': 2.5 }));

    // 고도 눈금 (우측)
    [['+4m', ey(4)], ['0m', ey(0)], ['-4m', ey(-4)]].forEach(function (t) {
      svg.appendChild(el('text', { x: W - 4, y: t[1] + 3, 'text-anchor': 'end', class: 'axis-label' }, t[0]));
      svg.appendChild(el('line', { x1: padL, y1: t[1], x2: W - 40, y2: t[1], stroke: '#00000010', 'stroke-width': 1 }));
    });

    // ----- 밴드 공통 -----
    var bandY = slopeTop + slopeH + 14;
    var bandH = 34, gap = 8;

    function band(y, segs) {
      segs.forEach(function (s) {
        svg.appendChild(el('rect', {
          x: mx(s.start), y: y, width: Math.max(mx(s.end) - mx(s.start), 1), height: bandH,
          fill: s.color, rx: 3
        }));
        if (s.label && s.end - s.start > dist * 0.04) {
          svg.appendChild(el('text', {
            x: (mx(s.start) + mx(s.end)) / 2, y: y + bandH / 2 + 4,
            'text-anchor': 'middle', class: 'band-label'
          }, s.label));
        }
        if (s.mark) {
          var xx = mx(s.start);
          svg.appendChild(el('rect', { x: xx - 22, y: y + bandH - 10, width: 44, height: 17, rx: 8, fill: '#6b4a34' }));
          svg.appendChild(el('text', { x: xx, y: y + bandH + 3, 'text-anchor': 'middle', class: 'marker-label' }, String(s.start)));
        }
      });
    }

    // ----- 2. 직선/코너 밴드 -----
    var segs = [];
    var events = [];
    (ctx.corners || []).forEach(function (c) { events.push({ start: c[1], end: c[2], corner: c[0] }); });
    events.sort(function (a, b) { return a.start - b.start; });
    var pos = 0;
    var lastCornerEnd = events.length ? events[events.length - 1].end : 0;
    events.forEach(function (e, i) {
      if (e.start > pos) {
        segs.push({ start: pos, end: e.start, color: '#d9d9d9', label: pos === 0 ? '초기 직선' : '직선', mark: pos > 0 });
      }
      var isFinal = i === events.length - 1;
      segs.push({
        start: e.start, end: e.end, color: isFinal ? '#f7b8ec' : '#f2a6e3',
        label: isFinal ? '최종 코너' : '코너' + e.corner, mark: true
      });
      pos = e.end;
    });
    if (pos < dist) segs.push({ start: pos, end: dist, color: '#c4b2e8', label: '최종 직선', mark: pos > 0 });
    band(bandY, segs);

    // ----- 3. 페이즈 밴드 (초반/중반/종반) -----
    var y2 = bandY + bandH + gap;
    var psegs = [];
    var merged = [];
    (ctx.phases || []).forEach(function (p) {
      var label = PHASE_LABEL[p[0]];
      var last = merged[merged.length - 1];
      if (last && last.label === label) last.end = p[2];
      else merged.push({ label: label, start: p[1], end: p[2], color: PHASE_COLOR[p[0]] });
    });
    merged.forEach(function (m, i) { m.mark = i > 0; psegs.push(m); });
    band(y2, psegs);

    // ----- 4. 포지션킵 / 라스트스퍼트 밴드 -----
    var y3 = y2 + bandH + gap;
    var segs3 = [];
    var pk = ctx.course.posKeepEnd || Math.round(dist * 10 / 24);
    var lastPhase = (ctx.phases || []).filter(function (p) { return p[0] === 3; })[0];
    var ls = lastPhase ? lastPhase[1] : Math.round(dist * 5 / 6);
    segs3.push({ start: 0, end: pk, color: '#f9dd8f', label: '포지션 킵 구간' });
    segs3.push({ start: pk, end: ls, color: '#d9d9d9', label: '', mark: true });
    segs3.push({ start: ls, end: dist, color: '#f5a578', label: '라스트 스퍼트', mark: true });
    band(y3, segs3);

    // ----- 5. 거리 눈금 -----
    var yAxis = y3 + bandH + 18;
    svg.appendChild(el('line', { x1: padL, y1: yAxis, x2: W - padR, y2: yAxis, stroke: '#999', 'stroke-width': 1 }));
    for (var m = 0; m <= dist; m += 200) {
      svg.appendChild(el('line', { x1: mx(m), y1: yAxis - 3, x2: mx(m), y2: yAxis + 3, stroke: '#999' }));
      svg.appendChild(el('text', { x: mx(m), y: yAxis + 15, 'text-anchor': 'middle', class: 'axis-label' }, String(m)));
    }
    svg.appendChild(el('text', { x: padL, y: yAxis + 30, class: 'start-goal start' }, 'START'));
    svg.appendChild(el('text', { x: W - padR, y: yAxis + 30, 'text-anchor': 'end', class: 'start-goal goal' }, 'GOAL'));

    container.appendChild(svg);
  }

  return { render: render };
})();

/* 스킬 조건 파서 + 기댓값 마신이득 추정 엔진
 *
 * 마신이득은 참고값이다: 스킬 효과량 × 유효 지속시간 × 발동 기대율을
 * 코스/설정/각질 기준으로 추정한다 (1마신 = 2.5m).
 */
window.UmaEngine = (function () {
  'use strict';

  var BASHIN_M = 2.5;

  // 각질별 기준 능력치 (참고값 계산용 가정치)
  var BASE_STATS = { speed: 1200, power: 1000, guts: 600, wiz: 1200 };
  function baseStamina(dist) {
    if (dist <= 1400) return 600;
    if (dist <= 1800) return 800;
    if (dist <= 2400) return 1000;
    return 1200;
  }
  var HP_STYLE_COEF = { 1: 0.95, 2: 0.89, 3: 1.0, 4: 0.995 };

  // 각질별 전형적 order_rate 구간 (9인 기준)
  var STYLE_RATE = { 1: [0, 15], 2: [10, 45], 3: [40, 80], 4: [65, 100] };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // ---------- 코스 컨텍스트 ----------
  function buildCtx(courseId, opts) {
    var c = window.UMA_COURSE_DATA.courses[String(courseId)];
    var dist = c.dist;
    var distType = dist <= 1400 ? 1 : (dist <= 1800 ? 2 : (dist <= 2400 ? 3 : 4));
    var corners = c.corners || [];
    var slopes = c.slopes || [];
    var phases = c.phases || [
      [0, 0, dist / 6], [1, dist / 6, dist * 2 / 3],
      [2, dist * 2 / 3, dist * 5 / 6], [3, dist * 5 / 6, dist]
    ];
    return {
      courseId: courseId,
      course: c,
      trackId: c.track,
      dist: dist,
      distType: distType,
      ground: c.ground,                 // 1 잔디 2 더트
      rotation: c.turn,                 // 1 우 2 좌 4 직선
      season: opts.season,              // 1봄 2여름 3가을 4겨울 5초봄
      weather: opts.weather,            // 1맑음 2흐림 3비 4눈
      groundCond: opts.groundCond,      // 1양호 2다소무거움 3무거움 4불량
      corners: corners,
      straights: c.straights || [],
      slopes: slopes,
      phases: phases,
      hasUp: slopes.some(function (s) { return s[0] > 0; }),
      hasDown: slopes.some(function (s) { return s[0] < 0; }),
      cornerNums: corners.map(function (x) { return x[0]; }),
      isBasis: dist % 400 === 0
    };
  }

  // ---------- 조건 항 평가 ----------
  function cmp(op, a, b) {
    switch (op) {
      case '==': return a === b;
      case '!=': return a !== b;
      case '>=': return a >= b;
      case '<=': return a <= b;
      case '>': return a > b;
      case '<': return a < b;
    }
    return false;
  }

  function bin(ok) { return ok ? 1 : 0; }

  // order_rate 범위 [lo,hi]와 각질 구간의 겹침 비율
  function rateProb(lo, hi, style) {
    var r = STYLE_RATE[style] || [10, 60];
    var ov = Math.min(hi, r[1]) - Math.max(lo, r[0]);
    if (ov <= 0) return 0.05;
    return clamp(ov / (r[1] - r[0]), 0.05, 1);
  }

  // ---------- 위치(코너/직선/경사) 구간 판정 ----------
  // 그룹 내 위치·시점 조건은 서로 독립이 아니라 "레이스 진행률 축" 위에서
  // 교차하므로, 먼저 phase/distance_rate/remain_distance로 시간창을 구하고
  // 코너·직선·경사 조건은 그 창과의 실제 겹침 비율로 평가한다.
  function lastByStart(list) {
    if (!list.length) return null;
    var best = list[0];
    for (var i = 1; i < list.length; i++) if (list[i][1] > best[1]) best = list[i];
    return best;
  }

  function segOverlapRatio(segments, win) {
    var lo = win[0], hi = win[1];
    if (hi <= lo || !segments.length) return segments.length ? 0 : 0;
    var total = 0;
    for (var i = 0; i < segments.length; i++) {
      var os = Math.max(segments[i][0], lo), oe = Math.min(segments[i][1], hi);
      if (oe > os) total += (oe - os);
    }
    return clamp(total / (hi - lo), 0, 1);
  }

  function posSegments(type, num, ctx) {
    var segs;
    switch (type) {
      case 'anyStraight': segs = ctx.straights.map(function (s) { return [s[1], s[2]]; }); break;
      case 'anyCorner': segs = ctx.corners.map(function (c) { return [c[1], c[2]]; }); break;
      case 'cornerNum':
        segs = ctx.corners.filter(function (c) { return c[0] === num; }).map(function (c) { return [c[1], c[2]]; });
        break;
      case 'straightFront':
        segs = ctx.straights.filter(function (s) { return s[0] === num; }).map(function (s) { return [s[1], s[2]]; });
        break;
      case 'finalCorner': {
        var fc = lastByStart(ctx.corners);
        segs = fc ? [[fc[1], fc[2]]] : [];
        break;
      }
      case 'finalCornerLaterHalf': {
        var fc2 = lastByStart(ctx.corners);
        segs = fc2 ? [[(fc2[1] + fc2[2]) / 2, fc2[2]]] : [];
        break;
      }
      case 'lastStraight': {
        var ls = lastByStart(ctx.straights);
        segs = ls ? [[ls[1], ls[2]]] : [];
        break;
      }
      case 'upSlope': segs = ctx.slopes.filter(function (s) { return s[0] > 0; }).map(function (s) { return [s[1], s[2]]; }); break;
      case 'downSlope': segs = ctx.slopes.filter(function (s) { return s[0] < 0; }).map(function (s) { return [s[1], s[2]]; }); break;
      case 'anySlope': segs = ctx.slopes.map(function (s) { return [s[1], s[2]]; }); break;
      default: segs = [];
    }
    return segs;
  }

  function posRatio(type, num, ctx, win) {
    return segOverlapRatio(posSegments(type, num, ctx), win);
  }

  // 그룹의 시간창(phase/distance_rate/remain_distance 등)과 위치 조건의
  // 실제 겹치는 구간을 계산해 결정론적 [시작,끝] 트리거 구간을 구한다.
  // 시뮬레이터(sim.js)가 스킬 발동 위치를 스케줄링할 때 사용.
  // 반환: null(불가능) 또는 { lo, hi, others }
  function computeWindow(terms, ctx) {
    var winLo = 0, winHi = ctx.dist;
    var firstHalf = false, laterHalf = false, firstQuarter = false;
    var posTerms = [];
    var others = [];

    for (var i = 0; i < terms.length; i++) {
      var m = terms[i];
      var k = m[0], op = m[1], v = m[2];

      if (k === 'phase' || k === 'phase_random') {
        var pr = ctx.phases.filter(function (x) { return x[0] === v; })[0];
        if (pr) {
          if (op === '==') { winLo = Math.max(winLo, pr[1]); winHi = Math.min(winHi, pr[2]); }
          else if (op === '>=') winLo = Math.max(winLo, pr[1]);
          else if (op === '>') winLo = Math.max(winLo, pr[2]);
          else if (op === '<=') winHi = Math.min(winHi, pr[2]);
          else if (op === '<') winHi = Math.min(winHi, pr[1]);
        }
        continue;
      }
      if (k === 'distance_rate' || k === 'distance_rate_after_random') {
        var dm = v / 100 * ctx.dist;
        if (op === '>=' || op === '>') winLo = Math.max(winLo, dm);
        else if (op === '<=' || op === '<') winHi = Math.min(winHi, dm);
        else { winLo = Math.max(winLo, dm - 15); winHi = Math.min(winHi, dm + 15); }
        continue;
      }
      if (k === 'remain_distance') {
        var rm = ctx.dist - v;
        if (op === '<=' || op === '<') winLo = Math.max(winLo, rm);
        else if (op === '>=' || op === '>') winHi = Math.min(winHi, rm);
        continue;
      }
      if (k === 'is_lastspurt' || k === 'lastspurt') {
        winLo = Math.max(winLo, ctx.course.spurtStart || ctx.dist * 5 / 6);
        continue;
      }
      if (k === 'phase_firsthalf' || k === 'phase_firsthalf_random') { firstHalf = true; continue; }
      if (k === 'phase_firstquarter_random') { firstHalf = true; firstQuarter = true; continue; }
      if (k === 'phase_laterhalf' || k === 'phase_laterhalf_random') { laterHalf = true; continue; }

      if (k === 'corner') {
        posTerms.push(v === 0 ? { type: op === '==' ? 'anyStraight' : 'anyCorner' } : { type: 'cornerNum', num: v });
        continue;
      }
      if (k === 'corner_random' || k === 'phase_corner_random' || k === 'all_corner_random') {
        posTerms.push({ type: 'cornerNum', num: v }); continue;
      }
      if (k === 'is_finalcorner_random') { posTerms.push({ type: 'finalCorner' }); continue; }
      if (k === 'is_finalcorner') { posTerms.push({ type: 'finalCorner' }); continue; }
      if (k === 'is_finalcorner_laterhalf') { posTerms.push({ type: 'finalCornerLaterHalf' }); continue; }
      if (k === 'straight_random' || k === 'phase_straight_random') { posTerms.push({ type: 'anyStraight' }); continue; }
      if (k === 'straight_front_type') { posTerms.push({ type: 'straightFront', num: v }); continue; }
      if (k === 'is_last_straight' || k === 'is_last_straight_onetime' || k === 'last_straight_random') {
        posTerms.push({ type: 'lastStraight' }); continue;
      }
      if (k === 'up_slope_random') { posTerms.push({ type: 'upSlope' }); continue; }
      if (k === 'down_slope_random') { posTerms.push({ type: 'downSlope' }); continue; }
      if (k === 'slope') { posTerms.push({ type: v === 1 ? 'upSlope' : (v === 2 ? 'downSlope' : 'anySlope') }); continue; }

      others.push(m);
    }

    if (winLo >= winHi) return null;
    if (firstHalf) { var mid1 = (winLo + winHi) / 2; winHi = firstQuarter ? winLo + (winHi - winLo) / 4 : mid1; }
    if (laterHalf) { winLo = winLo + (winHi - winLo) / 2; }
    if (winLo >= winHi) return null;

    // 위치 조건들의 실제 겹치는 구간의 교집합(순차적으로 좁혀감)
    for (var pi = 0; pi < posTerms.length; pi++) {
      var segs = posSegments(posTerms[pi].type, posTerms[pi].num, ctx);
      var best = null;
      for (var si = 0; si < segs.length; si++) {
        var os = Math.max(segs[si][0], winLo), oe = Math.min(segs[si][1], winHi);
        if (oe > os && (!best || (oe - os) > (best[1] - best[0]))) best = [os, oe];
      }
      if (!best) return null;
      winLo = best[0]; winHi = best[1];
    }
    if (winLo >= winHi) return null;
    return { lo: winLo, hi: winHi, others: others };
  }

  // 하나의 AND 그룹 평가 → 확률
  function evalGroup(terms, ctx, style) {
    var p = 1;
    var rateLo = 0, rateHi = 100, hasRate = false;
    var winLo = 0, winHi = ctx.dist;
    var firstHalf = false, laterHalf = false, firstQuarter = false;
    var posTerms = [];
    var others = [];

    for (var i = 0; i < terms.length; i++) {
      var m = terms[i];
      var k = m[0], op = m[1], v = m[2];

      // ----- 시간창 조건 (레이스 진행률 축) -----
      if (k === 'phase' || k === 'phase_random') {
        var pr = ctx.phases.filter(function (x) { return x[0] === v; })[0];
        if (pr) {
          if (op === '==') { winLo = Math.max(winLo, pr[1]); winHi = Math.min(winHi, pr[2]); }
          else if (op === '>=') winLo = Math.max(winLo, pr[1]);
          else if (op === '>') winLo = Math.max(winLo, pr[2]);
          else if (op === '<=') winHi = Math.min(winHi, pr[2]);
          else if (op === '<') winHi = Math.min(winHi, pr[1]);
        }
        continue;
      }
      if (k === 'distance_rate' || k === 'distance_rate_after_random') {
        var dm = v / 100 * ctx.dist;
        if (op === '>=' || op === '>') winLo = Math.max(winLo, dm);
        else if (op === '<=' || op === '<') winHi = Math.min(winHi, dm);
        else { winLo = Math.max(winLo, dm - 15); winHi = Math.min(winHi, dm + 15); }
        continue;
      }
      if (k === 'remain_distance') {
        var rm = ctx.dist - v;
        if (op === '<=' || op === '<') winLo = Math.max(winLo, rm);
        else if (op === '>=' || op === '>') winHi = Math.min(winHi, rm);
        continue;
      }
      if (k === 'is_lastspurt' || k === 'lastspurt') {
        winLo = Math.max(winLo, ctx.course.spurtStart || ctx.dist * 5 / 6);
        continue;
      }
      if (k === 'phase_firsthalf' || k === 'phase_firsthalf_random') { firstHalf = true; continue; }
      if (k === 'phase_firstquarter_random') { firstHalf = true; firstQuarter = true; continue; }
      if (k === 'phase_laterhalf' || k === 'phase_laterhalf_random') { laterHalf = true; continue; }

      // ----- 위치 조건 (창과의 겹침 비율로 평가) -----
      if (k === 'corner') {
        posTerms.push(v === 0 ? { type: op === '==' ? 'anyStraight' : 'anyCorner' } : { type: 'cornerNum', num: v });
        continue;
      }
      if (k === 'corner_random' || k === 'phase_corner_random' || k === 'all_corner_random') {
        posTerms.push({ type: 'cornerNum', num: v }); continue;
      }
      if (k === 'is_finalcorner_random') { posTerms.push({ type: 'finalCorner' }); continue; }
      if (k === 'is_finalcorner') { posTerms.push({ type: 'finalCorner' }); continue; }
      if (k === 'is_finalcorner_laterhalf') { posTerms.push({ type: 'finalCornerLaterHalf' }); continue; }
      if (k === 'straight_random' || k === 'phase_straight_random') { posTerms.push({ type: 'anyStraight' }); continue; }
      if (k === 'straight_front_type') { posTerms.push({ type: 'straightFront', num: v }); continue; }
      if (k === 'is_last_straight' || k === 'is_last_straight_onetime' || k === 'last_straight_random') {
        posTerms.push({ type: 'lastStraight' }); continue;
      }
      if (k === 'up_slope_random') { posTerms.push({ type: 'upSlope' }); continue; }
      if (k === 'down_slope_random') { posTerms.push({ type: 'downSlope' }); continue; }
      if (k === 'slope') { posTerms.push({ type: v === 1 ? 'upSlope' : (v === 2 ? 'downSlope' : 'anySlope') }); continue; }

      others.push(m);
    }

    if (winLo >= winHi) return 0;
    if (firstHalf) { var mid1 = (winLo + winHi) / 2; winHi = firstQuarter ? winLo + (winHi - winLo) / 4 : mid1; }
    if (laterHalf) { winLo = winLo + (winHi - winLo) / 2; }
    if (winLo >= winHi) return 0;
    var win = [winLo, winHi];

    for (var pi = 0; pi < posTerms.length; pi++) {
      var ratio = posRatio(posTerms[pi].type, posTerms[pi].num, ctx, win);
      if (ratio <= 0) return 0;
      p *= ratio;
    }

    for (var oi = 0; oi < others.length; oi++) {
      var om = others[oi];
      var ok = om[0], oop = om[1], ov = om[2];
      var tp = null;

      switch (ok) {
        // ----- 코스/설정 고정 조건 -----
        case 'track_id': tp = bin(cmp(oop, ctx.trackId, ov)); break;
        case 'distance_type': tp = bin(cmp(oop, ctx.distType, ov)); break;
        case 'course_distance': case 'distance': tp = bin(cmp(oop, ctx.dist, ov)); break;
        case 'furlong': tp = bin(cmp(oop, Math.round(ctx.dist / 200), ov)); break;
        case 'ground_type': tp = bin(cmp(oop, ctx.ground, ov)); break;
        case 'ground_condition': tp = bin(cmp(oop, ctx.groundCond, ov)); break;
        case 'season': tp = bin(cmp(oop, ctx.season, ov)); break;
        case 'weather': tp = bin(cmp(oop, ctx.weather, ov)); break;
        case 'rotation': tp = bin(cmp(oop, ctx.rotation, ov)); break;
        case 'is_basis_distance': tp = bin(cmp(oop, ctx.isBasis ? 1 : 0, ov)); break;
        case 'is_abroad': tp = bin(cmp(oop, ctx.trackId >= 10200 ? 1 : 0, ov)); break;
        case 'is_dirtgrade': tp = ctx.ground === 2 ? 1 : 0; break;
        case 'grade': tp = 1; break;                       // G1 가정
        case 'always': tp = 1; break;
        case 'fan_count': case 'time': tp = 1; break;
        case 'motivation': tp = 0.7; break;
        case 'post_number': tp = oop === '==' ? 1 / 8 : 0.5; break;
        case 'popularity': tp = (oop === '==' && ov === 1) ? 0.5 : 0.6; break;
        case 'corner_count': tp = bin(ctx.corners.length > 0); break;

        // ----- 각질 -----
        case 'running_style': tp = bin(cmp(oop, style, ov)); break;

        // ----- 순위 조건 (각질 우선순위 기반 확률) -----
        case 'order_rate':
          hasRate = true;
          if (oop === '>=' || oop === '>') rateLo = Math.max(rateLo, ov);
          else if (oop === '<=' || oop === '<') rateHi = Math.min(rateHi, ov);
          else { rateLo = Math.max(rateLo, ov - 6); rateHi = Math.min(rateHi, ov + 6); }
          tp = null; break;
        case 'order':
          hasRate = true;
          if (oop === '==' && ov === 1) { tp = { 1: 0.85, 2: 0.2, 3: 0.05, 4: 0.03 }[style] || 0.2; hasRate = false; }
          else if (oop === '>=' || oop === '>') { rateLo = Math.max(rateLo, (ov - 1) / 9 * 100); tp = null; }
          else { rateHi = Math.min(rateHi, ov / 9 * 100); tp = null; }
          break;

        // ----- 레이스 중 동적 조건 (휴리스틱) -----
        case 'hp_per': tp = clamp(1.25 - ov / 100, 0.3, 1); break;
        case 'random_lot': tp = clamp(ov / 100, 0, 1); break;
        case 'is_badstart': tp = ov === 1 ? 0.15 : 0.85; break;
        case 'temptation_count': tp = ov === 0 ? 0.9 : 0.15; break;
        case 'is_temptation': tp = ov === 0 ? 0.9 : 0.15; break;
        case 'is_overtake': case 'overtake_target_time': case 'change_order_up_middle':
        case 'change_order_up_end_after': case 'change_order_up_finalcorner_after':
        case 'overtake_target_no_order_up_time':
          tp = style >= 3 ? 0.5 : 0.3; break;
        case 'change_order_onetime': tp = 0.45; break;
        case 'is_move_lane': case 'lane_type': case 'is_behind_in': tp = 0.45; break;
        case 'blocked_front': case 'blocked_front_continuetime': case 'blocked_side_continuetime':
        case 'is_surrounded': case 'visiblehorse':
          tp = style === 1 ? 0.1 : 0.35; break;
        case 'near_count': case 'near_infront_count': case 'infront_near_lane_time':
        case 'behind_near_lane_time': case 'behind_near_lane_time_set1': case 'same_skill_horse_count':
          tp = 0.4; break;
        case 'bashin_diff_infront': case 'bashin_diff_behind': case 'distance_diff_top':
        case 'distance_diff_top_float': case 'distance_diff_rate':
          tp = 0.45; break;
        case 'compete_fight_count': tp = 0.3; break;
        case 'is_activate_other_skill_detail': case 'is_activate_any_skill':
        case 'is_activate_heal_skill': case 'is_used_skill_id': case 'is_exist_skill_id':
        case 'is_other_character_activate_advantage_skill':
          tp = 0.7; break;
        default:
          if (ok.indexOf('activate_count') === 0) { tp = 0.7; break; }
          if (ok.indexOf('order_rate_in') === 0) {
            hasRate = true; rateHi = Math.min(rateHi, parseInt(ok.replace(/\D/g, ''), 10)); tp = null; break;
          }
          if (ok.indexOf('order_rate_out') === 0) {
            hasRate = true; rateLo = Math.max(rateLo, parseInt(ok.replace(/\D/g, ''), 10)); tp = null; break;
          }
          if (ok.indexOf('running_style_count') === 0 || ok.indexOf('running_style_temptation') === 0 ||
              ok.indexOf('running_style_equal') === 0 || ok.indexOf('temptation_opponent') === 0) { tp = 0.5; break; }
          if (ok.indexOf('base_') === 0) { tp = 1; break; }  // 육성 완료 가정
          if (ok.indexOf('run_at_full_speed') === 0) { tp = 0.6; break; }
          tp = 0.5;
      }
      if (tp !== null) {
        if (tp === 0) return 0;
        p *= tp;
      }
    }
    if (hasRate) p *= rateProb(rateLo, rateHi, style);
    return p;
  }

  var TERM_RE = /([a-z_0-9]+)(==|!=|>=|<=|>|<)(-?\d+)/g;

  function parseCond(str) {
    if (!str) return [];
    return str.split('@').map(function (grp) {
      var terms = [];
      var m;
      TERM_RE.lastIndex = 0;
      while ((m = TERM_RE.exec(grp)) !== null) terms.push([m[1], m[2], parseInt(m[3], 10)]);
      return terms;
    });
  }

  // 조건 문자열 전체(OR 그룹) 발동 확률
  function evalCond(str, ctx, style) {
    var groups = parseCond(str);
    if (!groups.length) return 1;
    var miss = 1;
    for (var i = 0; i < groups.length; i++) {
      miss *= 1 - evalGroup(groups[i], ctx, style);
    }
    return 1 - miss;
  }

  // 조건이 요구하는 각질 (없으면 0 = 전체)
  function requiredStyle(skill) {
    var styles = {};
    var found = false;
    skill.blocks.forEach(function (b) {
      var m;
      TERM_RE.lastIndex = 0;
      var re = /running_style(==|!=)(\d)/g;
      while ((m = re.exec(b.cond)) !== null) {
        if (m[1] === '==') { styles[m[2]] = true; found = true; }
      }
    });
    if (!found) return 0;
    var keys = Object.keys(styles);
    return keys.length === 1 ? parseInt(keys[0], 10) : 0;
  }

  // 발동 구간 가중치: 종반 발동일수록 순위에 직결
  function phaseWeight(cond) {
    if (/phase(_random)?[=>]=?[23]|is_finalcorner|is_last_straight|remain_distance|is_lastspurt|lastspurt|phase_laterhalf/.test(cond)) return 1.0;
    if (/phase(_random)?==1|phase_firsthalf/.test(cond)) return 0.85;
    if (/phase(_random)?==0|distance_rate<=?[123]\d?&|^accumulatetime/.test(cond)) return 0.7;
    return 0.9;
  }

  // ---------- 효과량 → 마신 ----------
  function abilityBashin(type, value, dur, ctx, style) {
    var dist = ctx.dist;
    var baseSpeed = 20.0 - (dist - 2000) / 1000;
    var durEff = dur > 0 ? (dur / 10000) * (dist / 1000) : (dist / 2) / baseSpeed;
    var x = value / 10000;
    var stamina = baseStamina(dist);

    switch (type) {
      case 27:                              // 목표속도
        return (x * durEff) / BASHIN_M;
      case 22:                              // 현재속도 (자연감속)
        return (x * durEff * 0.8) / BASHIN_M;
      case 30:                              // 현재속도(고정)
        return (x * durEff) / BASHIN_M;
      case 31: {                            // 가속도
        var t = Math.min(durEff, 2.0);
        return (x * t * t) / BASHIN_M;
      }
      case 9: {                             // 체력 회복
        if (x <= 0) return 0;
        var maxHp = dist + 0.8 * (HP_STYLE_COEF[style] || 1) * stamina;
        var healed = x * maxHp;
        var vs = 1.05 * baseSpeed + 0.4;    // 스퍼트 속도 근사
        var hpPerSec = 20 * Math.pow(vs - baseSpeed + 12, 2) / 144;
        var vmin = 0.85 * baseSpeed + 0.001 * Math.sqrt(200 * BASE_STATS.guts);
        var extra = Math.min((healed / hpPerSec) * vs, dist * 0.012 * (x / 0.055));
        var q = clamp((dist - 1400) / 2200, 0.05, 0.6);  // 체력 부족 확률
        return q * extra * (vs / vmin - 1) / BASHIN_M;
      }
      case 1: {                             // 스피드 (패시브)
        var s = BASE_STATS.speed;
        var dv = 0.002 * (Math.sqrt(500 * (s + x)) - Math.sqrt(500 * s));
        var t1 = (dist / 3) / (1.05 * baseSpeed);
        return (dv * t1) / BASHIN_M;
      }
      case 2:                               // 스태미나 (패시브) → 회복 환산
        return abilityBashin(9, (0.8 * x / (dist + 0.8 * stamina)) * 10000, dur, ctx, style);
      case 3:                               // 파워 (패시브)
        return x * 0.0018;
      case 4: case 5:                       // 근성/지능 (패시브)
        return x * 0.0008;
      case 10:                              // 출발 집중
        return 0.02 + x * 0.1;
      case 8: case 13: case 14: case 21: case 28: case 29: case 32:
        return x > 0 ? 0.05 : 0;            // 시야/레인 등 유틸 효과
      default:
        return 0;
    }
  }

  // ---------- 스킬 평가 ----------
  // returns { ok, prob, bashin, perPt, style, debuff }
  function evalSkill(skill, ctx, style) {
    var total = 0;
    var bestProb = 0;
    var anySelf = false;
    var wizRate = clamp((100 - 9000 / BASE_STATS.wiz) / 100, 0.2, 1);

    for (var i = 0; i < skill.blocks.length; i++) {
      var b = skill.blocks[i];
      var p = evalCond(b.cond, ctx, style);
      if (b.pre) p *= evalCond(b.pre, ctx, style);
      if (p <= 0) continue;
      var w = phaseWeight(b.cond);
      var sum = 0;
      for (var j = 0; j < b.ab.length; j++) {
        var ab = b.ab[j];
        if (ab[2] !== 1) continue;          // 자신 대상 효과만 마신 계산
        anySelf = true;
        sum += abilityBashin(ab[0], ab[1], b.dur, ctx, style);
      }
      total += sum * p * w * wizRate;
      bestProb = Math.max(bestProb, p);
    }

    return {
      ok: bestProb > 0,
      prob: bestProb * wizRate,
      bashin: total,
      perPt: skill.cost > 0 ? total / skill.cost * 100 : 0,  // 100pt당 마신
      debuff: !anySelf
    };
  }

  return {
    buildCtx: buildCtx,
    evalSkill: evalSkill,
    requiredStyle: requiredStyle,
    parseCond: parseCond,
    evalGroup: evalGroup,
    evalCond: evalCond,
    computeWindow: computeWindow,
    baseStamina: baseStamina,
    __abilityBashinFallback: abilityBashin
  };
})();

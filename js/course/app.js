/* 코스 스킬 분석기 UI — uma-skill-tools 엔진 (비동기 워커 평가) */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var STYLE_NAMES = { 0: '공용', 1: '도주', 2: '선행', 3: '선입', 4: '추입' };
  var SEASONS = { 1: '봄', 2: '여름', 3: '가을', 4: '겨울', 5: '초봄' };
  var WEATHERS = { 1: '맑음', 2: '흐림', 3: '비', 4: '눈' };
  var GROUND_CONDS = { 1: '양호', 2: '다소 무거움', 3: '무거움', 4: '불량' };
  var GROUND_NAMES = { 1: '잔디', 2: '더트' };
  var INOUT = { 1: '', 2: ' 외측', 3: ' 외→내' };

  var state = {
    courseId: null,
    season: 1,
    weather: 1,
    groundCond: 1,
    styleFilter: 0,        // 0 전체
    sortMode: 'bashin'     // bashin | perPt
  };

  var DATA = window.UMA_COURSE_DATA;
  var SKILLS = window.UMA_SKILL_DATA.skills;
  var CARDS = window.UMA_CARD_DATA.cards;

  Object.keys(SKILLS).forEach(function (sid) { SKILLS[sid].id = sid; });

  // ---------- 셀렉터 구성 ----------
  function initSelectors() {
    var trackSel = $('sel-track'), courseSel = $('sel-course');

    var trackIds = Object.keys(DATA.tracks).filter(function (tid) {
      return Object.keys(DATA.courses).some(function (cid) {
        var c = DATA.courses[cid];
        return String(c.track) === tid && c.corners;
      });
    });
    trackIds.forEach(function (tid) {
      var o = document.createElement('option');
      o.value = tid; o.textContent = DATA.tracks[tid];
      trackSel.appendChild(o);
    });

    function fillCourses() {
      courseSel.innerHTML = '';
      var ids = Object.keys(DATA.courses).filter(function (cid) {
        var c = DATA.courses[cid];
        return String(c.track) === trackSel.value && c.corners;
      }).sort(function (a, b) {
        var ca = DATA.courses[a], cb = DATA.courses[b];
        return ca.ground - cb.ground || ca.dist - cb.dist;
      });
      ids.forEach(function (cid) {
        var c = DATA.courses[cid];
        var o = document.createElement('option');
        o.value = cid;
        o.textContent = c.dist + 'm (' + GROUND_NAMES[c.ground] + ')' + (INOUT[c.inout] || '');
        courseSel.appendChild(o);
      });
      state.courseId = courseSel.value;
    }

    trackSel.value = '10005'; // 나카야마 기본
    fillCourses();
    trackSel.addEventListener('change', function () { fillCourses(); update(); });
    courseSel.addEventListener('change', function () { state.courseId = courseSel.value; update(); });

    function fillOpt(sel, map, key) {
      Object.keys(map).forEach(function (k) {
        var o = document.createElement('option');
        o.value = k; o.textContent = map[k];
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () { state[key] = parseInt(sel.value, 10); update(); });
    }
    fillOpt($('sel-season'), SEASONS, 'season');
    fillOpt($('sel-weather'), WEATHERS, 'weather');
    fillOpt($('sel-ground'), GROUND_CONDS, 'groundCond');

    document.querySelectorAll('#style-tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.styleFilter = parseInt(btn.dataset.style, 10);
        document.querySelectorAll('#style-tabs button').forEach(function (b) { b.classList.toggle('active', b === btn); });
        startSkillEval();
      });
    });
    document.querySelectorAll('#sort-tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.sortMode = btn.dataset.sort;
        document.querySelectorAll('#sort-tabs button').forEach(function (b) { b.classList.toggle('active', b === btn); });
        renderSkillList();   // 재계산 없이 정렬만
      });
    });
  }

  // ---------- 스킬 리스트 (비동기) ----------
  var ctx = null;
  var generation = 0;        // 코스/조건 변경 시 진행 중 평가 결과 무시용 (update()만 증가)
  var skillEvalSeq = 0;      // 스킬 리스트 평가 자체의 최신성 (스타일 탭 전환 포함)
  var lastEntries = [];      // 마지막 렌더 대상 (정렬 토글 재사용)

  function styleForSkill(sk) {
    var req = window.UmaEngine.requiredStyle(sk);
    if (state.styleFilter !== 0) return req !== 0 && req !== state.styleFilter ? null : state.styleFilter;
    return req || 2;
  }

  function startSkillEval() {
    var gen = generation;
    var seq = ++skillEvalSeq;
    var jobs = [];
    var meta = {};

    Object.keys(SKILLS).forEach(function (sid) {
      var sk = SKILLS[sid];
      if (sk.kind !== 'normal') return;
      var style = styleForSkill(sk);
      if (style === null) return;
      var key = window.UmaRaceEngine.jobKey(ctx, sid, style, null);
      meta[key] = { id: sid, sk: sk, req: window.UmaEngine.requiredStyle(sk) };
      jobs.push({ skillId: sid, style: style });
    });

    lastEntries = [];
    var resultMap = {};
    var rendered = 0;
    $('skill-count').textContent = '계산 중… 0/' + jobs.length;

    function collect(pairs) {
      if (gen !== generation || seq !== skillEvalSeq) return;
      pairs.forEach(function (p) { resultMap[p.key] = p.res; });
      rendered += pairs.length;
      $('skill-count').textContent = '계산 중… ' + Math.min(rendered, jobs.length) + '/' + jobs.length;
      buildEntries(resultMap, meta);
      renderSkillList();
    }

    return window.UmaRaceEngine.evalBatch(ctx, jobs, collect).then(function (all) {
      if (gen !== generation || seq !== skillEvalSeq) return;
      buildEntries(all, meta);
      renderSkillList();
      $('skill-count').textContent = lastEntries.length + '개';
      return true;
    }).catch(function (err) {
      $('skill-count').textContent = '오류: ' + (err && err.message ? err.message : '워커 실패');
    });
  }

  function buildEntries(resultMap, meta) {
    var out = [];
    Object.keys(resultMap).forEach(function (key) {
      var m = meta[key];
      var r = resultMap[key];
      if (!m || !r || !r.ok || r.bashin <= 0.005) return;
      out.push({
        id: m.id, sk: m.sk, req: m.req,
        res: {
          bashin: r.bashin, min: r.min || 0, max: r.max || 0, prob: r.prob,
          perPt: m.sk.cost > 0 ? r.bashin / m.sk.cost * 100 : 0
        }
      });
    });
    lastEntries = out;
  }

  function renderSkillList() {
    var list = $('skill-list');
    var entries = lastEntries.slice();
    var key = state.sortMode === 'perPt' ? 'perPt' : 'bashin';
    entries.sort(function (a, b) { return b.res[key] - a.res[key]; });

    list.innerHTML = '';
    var frag = document.createDocumentFragment();
    entries.slice(0, 120).forEach(function (e, i) {
      var row = document.createElement('div');
      row.className = 'skill-row rarity-' + e.sk.rarity;
      var eff = e.res.perPt;
      row.innerHTML =
        '<div class="skill-rank">' + (i + 1) + '</div>' +
        '<div class="skill-main">' +
        '  <div class="skill-name">' + esc(e.sk.name) +
        '    <span class="tag tag-style">' + STYLE_NAMES[e.req] + '</span>' +
        (e.sk.rarity >= 2 ? '<span class="tag tag-gold">금</span>' : '') +
        '  </div>' +
        '  <div class="skill-desc">' + esc((e.sk.desc.split(/\\n|\n/)[0] || '')) + '</div>' +
        '</div>' +
        '<div class="skill-nums">' +
        '  <div class="skill-bashin">' + e.res.bashin.toFixed(2) + '<span class="unit">마신</span></div>' +
        '  <div class="skill-sub">범위 ' + Math.max(e.res.min, 0).toFixed(2) + '~' + e.res.max.toFixed(2) +
        (e.sk.cost ? ' · ' + e.sk.cost + 'pt당 ' + eff.toFixed(2) : '') + '</div>' +
        '  <div class="skill-sub">발동 기대 ' + Math.round(e.res.prob * 100) + '%</div>' +
        '</div>';
      frag.appendChild(row);
    });
    list.appendChild(frag);
  }

  // ---------- 추천 캐릭터 (비동기) ----------
  function cardApt(card, style) {
    if (!card || !card.apt) return null;
    return {
      dist: card.apt[ctx.distType - 1] || 7,
      surf: card.apt[ctx.ground === 2 ? 5 : 4] || 7,
      strategy: card.apt[5 + style] || 7
    };
  }

  function startCharEval() {
    var gen = generation;
    var jobs = [];
    var plan = [];   // 카드별 잡 키 계획

    CARDS.forEach(function (card) {
      var style = card.style >= 1 && card.style <= 4 ? card.style : 2;
      var apt = cardApt(card, style);
      var p = { card: card, style: style, uniqueKey: null, inheritKey: null, heldKeys: [] };

      var uq = SKILLS[String(card.unique)];
      if (uq) {
        p.uniqueKey = window.UmaRaceEngine.jobKey(ctx, String(card.unique), style, apt);
        jobs.push({ skillId: String(card.unique), style: style, apt: apt });
      }
      // 보유 일반 스킬: 캐시 재사용을 위해 기본 적성(S/A/A)으로 평가
      var held = card.innate.concat(card.skills.map(function (s) { return s[0]; }));
      held.forEach(function (sid) {
        var sk = SKILLS[String(sid)];
        if (!sk) return;
        var req = window.UmaEngine.requiredStyle(sk);
        var st = req || style;
        p.heldKeys.push(window.UmaRaceEngine.jobKey(ctx, String(sid), st, null));
        jobs.push({ skillId: String(sid), style: st });
      });
      var inh = SKILLS[String(card.unique + 800000)];
      if (inh) {
        p.inheritKey = window.UmaRaceEngine.jobKey(ctx, String(card.unique + 800000), style, apt);
        p.inheritName = inh.name;
        p.inheritCost = inh.cost;
        jobs.push({ skillId: String(card.unique + 800000), style: style, apt: apt });
      }
      plan.push(p);
    });

    $('runner-list').innerHTML = '<div class="char-row">계산 중…</div>';
    $('inherit-list').innerHTML = '<div class="char-row">계산 중…</div>';

    return window.UmaRaceEngine.evalBatch(ctx, jobs, null).then(function (all) {
      if (gen !== generation) return;
      renderChars(plan, all);
    });
  }

  function renderChars(plan, results) {
    var runner = [];
    var inherit = [];
    var bestByChara = {};

    function bashinOf(key) {
      var r = key && results[key];
      return r && r.ok ? r.bashin : 0;
    }

    plan.forEach(function (p) {
      var uniqueBashin = bashinOf(p.uniqueKey);
      var score = uniqueBashin;
      p.heldKeys.forEach(function (k) { score += bashinOf(k); });

      var entry = { card: p.card, style: p.style, score: score, uniqueBashin: uniqueBashin };
      var prev = bestByChara[p.card.chara];
      if (!prev || entry.score > prev.score) bestByChara[p.card.chara] = entry;

      if (p.inheritKey) {
        inherit.push({
          card: p.card, style: p.style, score: bashinOf(p.inheritKey),
          skillName: p.inheritName, cost: p.inheritCost
        });
      }
    });

    Object.keys(bestByChara).forEach(function (k) { runner.push(bestByChara[k]); });
    runner.sort(function (a, b) { return b.score - a.score; });

    var seen = {};
    inherit = inherit.filter(function (e) {
      if (seen[e.card.unique]) return false;
      seen[e.card.unique] = true;
      return true;
    });
    inherit.sort(function (a, b) { return b.score - a.score; });

    function charRow(rank, card, style, mainVal, subText) {
      return '<div class="char-row">' +
        '<div class="char-rank">' + rank + '</div>' +
        '<img class="char-icon" src="assets/icons/' + card.id + '.png" onerror="this.src=\'assets/icons/' + card.chara + '.png\'" alt="">' +
        '<div class="char-main"><div class="char-name">' + esc(card.name) + '</div>' +
        '<div class="char-sub">' + STYLE_NAMES[style] + ' · ' + esc(subText) + '</div></div>' +
        '<div class="char-score">' + mainVal.toFixed(2) + '<span class="unit">마신</span></div>' +
        '</div>';
    }

    $('runner-list').innerHTML = runner.slice(0, 5).map(function (e, i) {
      return charRow(i + 1, e.card, e.style, e.score, '고유기 ' + e.uniqueBashin.toFixed(2) + '마신 포함 보유스킬 합산');
    }).join('');

    $('inherit-list').innerHTML = inherit.slice(0, 5).map(function (e, i) {
      return charRow(i + 1, e.card, e.style, e.score, e.skillName + (e.cost ? ' (' + e.cost + 'pt)' : ''));
    }).join('');
  }

  // ---------- 공통 ----------
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function update() {
    generation++;
    ctx = window.UmaRaceEngine.buildCtx(state.courseId, state);
    var c = ctx.course;
    $('course-title').textContent =
      DATA.tracks[String(c.track)] + ' ' + c.dist + 'm (' + GROUND_NAMES[c.ground] + ') ' +
      (c.turn === 1 ? '우회전' : c.turn === 2 ? '좌회전' : '직선');
    window.UmaViz.render($('course-canvas'), ctx);
    // 이전 코스/조건의 결과가 새 평가 중에 남아 있지 않도록 즉시 비움
    $('skill-list').innerHTML = '';
    lastEntries = [];
    $('runner-list').innerHTML = '<div class="char-row">대기 중…</div>';
    $('inherit-list').innerHTML = '<div class="char-row">대기 중…</div>';
    // 스킬 리스트 먼저, 완료 후 캐릭터 추천 (워커 경합 방지)
    startSkillEval().then(function (done) {
      if (done) return startCharEval();
    });
  }

  initSelectors();
  update();
})();

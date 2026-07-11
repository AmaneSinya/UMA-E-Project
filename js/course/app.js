/* 코스 스킬 분석기 UI — uma-skill-tools 엔진 (비동기 워커 평가) */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var STYLE_NAMES = { 0: '공용', 1: '도주', 2: '선행', 3: '선입', 4: '추입' };
  // 초봄(5)은 게임 데이터상 존재하지만 모든 스킬이 봄(1)과 동일 판정(season==1@season==5)이라 제외
  var SEASONS = { 1: '봄', 2: '여름', 3: '가을', 4: '겨울' };
  var WEATHERS = { 1: '맑음', 2: '흐림', 3: '비', 4: '눈' };
  var GROUND_CONDS = { 1: '양호', 2: '다습', 3: '포화', 4: '불량' };
  var GROUND_NAMES = { 1: '잔디', 2: '더트' };
  var INOUT = { 1: '', 2: ' 외측', 3: ' 외→내' };

  var state = {
    courseId: null,
    season: 1,
    weather: 1,
    groundCond: 1,
    styleFilter: 0,        // 0 전체
    sortMode: 'bashin',    // bashin | perPt | inherit(계승 추천순 — 계승판 고유기 평가)
    showUnique: true,      // 추천 스킬 목록에 고유기 포함 여부
    searchQuery: ''        // 스킬 이름 검색어
  };

  var DATA = window.UMA_COURSE_DATA;
  var SKILLS = window.UMA_SKILL_DATA.skills;
  var CARDS = window.UMA_CARD_DATA.cards;
  var SOURCES = window.UMA_SKILL_SOURCES || { hints: {}, supports: {} };

  // 검색용 정규화(공백 제거+소문자)와 초성열을 미리 계산해 둔다
  var CHOSUNG = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function normText(s) { return String(s).toLowerCase().replace(/\s+/g, ''); }
  function chosungText(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      out += (c >= 0xAC00 && c <= 0xD7A3) ? CHOSUNG[Math.floor((c - 0xAC00) / 588)] : s[i];
    }
    return out;
  }
  Object.keys(SKILLS).forEach(function (sid) {
    var sk = SKILLS[sid];
    sk.id = sid;
    sk._n = normText(sk.name);
    sk._c = chosungText(sk._n);
  });

  // 캐릭터 이름 + 의상 버전 (의상마다 성능이 다르므로 함께 표기)
  function charLabel(card) {
    return card.outfit ? esc(card.name) + ' <span class="char-outfit">(' + esc(card.outfit) + ')</span>' : esc(card.name);
  }

  // 스킬ID -> 자체 보유 캐릭터 역인덱스 (고유기/육성 습득 스킬). 같은 캐릭터라도
  // 의상이 다르면 별도 트레이너이므로 (캐릭터+의상) 단위로 구분해 보관.
  var CHAR_ROUTE = {};
  (function buildCharRoute() {
    CARDS.forEach(function (card) {
      var sids = {};
      (card.innate || []).forEach(function (s) { sids[String(s)] = 1; });
      (card.skills || []).forEach(function (s) { sids[String(s[0])] = 1; });
      (card.awakened || []).forEach(function (s) { sids[String(s)] = 1; });
      if (card.unique) {
        sids[String(card.unique)] = 1;
        // 계승판(+800000) 고유기도 원본 캐릭터로 연결 (계승 추천순 획득 루트 표시용)
        if (SKILLS[String(card.unique + 800000)]) sids[String(card.unique + 800000)] = 1;
      }
      var key = card.chara + '|' + (card.outfit || '');
      Object.keys(sids).forEach(function (sid) {
        var byOutfit = CHAR_ROUTE[sid] || (CHAR_ROUTE[sid] = {});
        var ex = byOutfit[key];
        // 같은 의상 중복(예: 사전등록판) 은 레어도 높은 카드로 대표
        if (!ex || (card.rarity || 0) > (ex.rarity || 0)) byOutfit[key] = card;
      });
    });
  })();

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

    document.querySelectorAll('#style-tabs button[data-style]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.styleFilter = parseInt(btn.dataset.style, 10);
        document.querySelectorAll('#style-tabs button[data-style]').forEach(function (b) { b.classList.toggle('active', b === btn); });
        startSkillEval();
      });
    });
    document.querySelectorAll('#sort-tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var prev = state.sortMode;
        state.sortMode = btn.dataset.sort;
        document.querySelectorAll('#sort-tabs button').forEach(function (b) { b.classList.toggle('active', b === btn); });
        // 계승 추천순은 평가 대상(계승판 고유기)이 달라 재평가, 그 외에는 정렬만
        if ((prev === 'inherit') !== (state.sortMode === 'inherit')) startSkillEval();
        else renderSkillList();
      });
    });
    $('toggle-unique').addEventListener('click', function () {
      state.showUnique = !state.showUnique;
      $('toggle-unique').classList.toggle('active', state.showUnique);
      renderSkillList();   // 재계산 없이 필터만
    });
    initSearch();
  }

  // ---------- 스킬 이름 검색 + 자동 완성 ----------
  function matchSkill(sk, q) {
    return sk._n.indexOf(q) !== -1 || sk._c.indexOf(q) !== -1;
  }

  function initSearch() {
    var input = $('skill-search');
    var box = $('skill-suggest');
    var items = [];   // 현재 표시 중인 제안 [{name}]
    var idx = -1;     // 키보드 포커스 위치

    function hideSuggest() { box.hidden = true; items = []; idx = -1; }

    function renderSuggest() {
      if (!items.length) { hideSuggest(); return; }
      box.innerHTML = items.map(function (it, i) {
        return '<div class="skill-suggest-item' + (i === idx ? ' active' : '') + '" data-i="' + i + '">' +
          '<span>' + esc(it.name) + '</span>' +
          '<span class="sug-val">' + it.bashin.toFixed(2) + '마신</span></div>';
      }).join('');
      box.hidden = false;
    }

    function updateSuggest() {
      var q = normText(input.value);
      if (!q) { hideSuggest(); return; }
      var best = {};   // 같은 이름(고유기/계승판 등)은 최고 마신이득으로 대표
      lastEntries.forEach(function (e) {
        if (!matchSkill(e.sk, q)) return;
        if (!best[e.sk.name] || e.res.bashin > best[e.sk.name]) best[e.sk.name] = e.res.bashin;
      });
      items = Object.keys(best).map(function (name) { return { name: name, bashin: best[name] }; });
      items.sort(function (a, b) { return b.bashin - a.bashin; });
      items = items.slice(0, 8);
      idx = -1;
      renderSuggest();
    }

    function pick(i) {
      if (i < 0 || i >= items.length) return;
      input.value = items[i].name;
      state.searchQuery = items[i].name;
      hideSuggest();
      renderSkillList();
    }

    input.addEventListener('input', function () {
      state.searchQuery = input.value;
      renderSkillList();
      updateSuggest();
    });
    input.addEventListener('keydown', function (e) {
      if (box.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { updateSuggest(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(idx + 1, items.length - 1); renderSuggest(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(idx - 1, 0); renderSuggest(); }
      else if (e.key === 'Enter') { if (idx >= 0) pick(idx); else hideSuggest(); }
      else if (e.key === 'Escape') { hideSuggest(); }
    });
    input.addEventListener('blur', function () {
      // 제안 클릭(mousedown)이 blur 보다 먼저 처리되도록 지연 후 닫기
      setTimeout(hideSuggest, 150);
    });
    box.addEventListener('mousedown', function (e) {
      var row = e.target.closest('.skill-suggest-item');
      if (!row) return;
      e.preventDefault();   // input blur 방지
      pick(parseInt(row.dataset.i, 10));
    });
  }

  // ---------- 스킬 등급 색상 (일반/강화/진화/각성/패시브) ----------
  function skillCat(sk) {
    if (sk.blocks && sk.blocks.length === 1 && sk.blocks[0].dur === -1) return 'passive';
    if (sk.rarity === 6) return 'awaken';
    if (sk.rarity === 5) return 'pink';
    if (sk.rarity === 2 || sk.rarity === 4) return 'gold';
    return 'normal';
  }

  function skillCatTag(cat) {
    if (cat === 'awaken') return '<span class="tag tag-awaken">각성</span>';
    if (cat === 'pink') return '<span class="tag tag-pink">진화</span>';
    if (cat === 'gold') return '<span class="tag tag-gold">금</span>';
    if (cat === 'passive') return '<span class="tag tag-green">패시브</span>';
    return '';
  }

  // opts: { rank, styleTag, uniqueTag, inheritTag }
  function skillRowInner(sk, res, opts) {
    opts = opts || {};
    var rankHtml = opts.rank != null ? '<div class="skill-rank">' + opts.rank + '</div>' : '';
    var styleTag = opts.styleTag ? '<span class="tag tag-style">' + esc(opts.styleTag) + '</span>' : '';
    var uniqueTag = opts.uniqueTag ? '<span class="tag tag-gold">고유</span>'
      : opts.inheritTag ? '<span class="tag tag-inherit">계승</span>' : '';
    var catTag = (opts.uniqueTag || opts.inheritTag) ? '' : skillCatTag(skillCat(sk));
    var descLine = sk.desc ? '<div class="skill-desc">' + esc(sk.desc.replace(/\\n|\n/g, ' ')) + '</div>' : '';
    var perPt = res.perPt != null ? res.perPt : (sk.cost > 0 ? res.bashin / sk.cost * 100 : 0);
    var costLine = sk.cost ? ' · ' + sk.cost + 'pt당 ' + perPt.toFixed(2) : '';
    return rankHtml +
      '<div class="skill-main">' +
      '  <div class="skill-name">' + esc(sk.name) + styleTag + uniqueTag + catTag + '</div>' +
      descLine +
      '</div>' +
      '<div class="skill-nums">' +
      '  <div class="skill-bashin">' + res.bashin.toFixed(2) + '<span class="unit">마신</span></div>' +
      '  <div class="skill-sub">범위 ' + Math.max(res.min || 0, 0).toFixed(2) + '~' + (res.max || 0).toFixed(2) + costLine + '</div>' +
      '  <div class="skill-sub">발동 기대 ' + Math.round((res.prob || 0) * 100) + '%</div>' +
      '</div>';
  }

  // ---------- 스킬 리스트 (비동기) ----------
  var ctx = null;
  var generation = 0;        // 코스/조건 변경 시 진행 중 평가 결과 무시용 (update()만 증가)
  var skillEvalSeq = 0;      // 스킬 리스트 평가 자체의 최신성 (스타일 탭 전환 포함)
  var lastEntries = [];      // 마지막 렌더 대상 (정렬 토글 재사용)

  // 평가할 각질 목록. 전체 모드에서 각질 무관 스킬은 4개 각질을 모두 평가해
  // 최댓값을 취한다 — 조건이 순위(포지션)에 묶인 스킬(예: 최후방 유지 요구)은
  // 특정 각질에서만 발동하므로 대표 각질 하나로는 0이 되어 목록에서 누락된다.
  function stylesForSkill(sk) {
    var req = window.UmaEngine.requiredStyle(sk);
    if (state.styleFilter !== 0) return req !== 0 && req !== state.styleFilter ? null : [state.styleFilter];
    return req ? [req] : [1, 2, 3, 4];
  }

  function startSkillEval() {
    var gen = generation;
    var seq = ++skillEvalSeq;
    var jobs = [];
    var meta = {};

    // 계승 추천순: 계승판 고유기(kind inherit)만, 그 외: 일반+고유
    var inheritMode = state.sortMode === 'inherit';
    Object.keys(SKILLS).forEach(function (sid) {
      var sk = SKILLS[sid];
      if (inheritMode ? sk.kind !== 'inherit' : (sk.kind !== 'normal' && sk.kind !== 'unique' && sk.kind !== 'awakened')) return;
      var styles = stylesForSkill(sk);
      if (styles === null) return;
      styles.forEach(function (style) {
        var key = window.UmaRaceEngine.jobKey(ctx, sid, style, null);
        meta[key] = { id: sid, sk: sk, req: window.UmaEngine.requiredStyle(sk), unique: sk.kind === 'unique' };
        jobs.push({ skillId: sid, style: style });
      });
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
    var best = {};   // skillId -> entry (같은 스킬을 여러 각질로 평가한 경우 최댓값)
    Object.keys(resultMap).forEach(function (key) {
      var m = meta[key];
      var r = resultMap[key];
      if (!m || !r || !r.ok || r.bashin <= 0.005) return;
      var cur = best[m.id];
      if (cur && cur.res.bashin >= r.bashin) return;
      best[m.id] = {
        id: m.id, sk: m.sk, req: m.req, unique: m.unique,
        res: {
          bashin: r.bashin, min: r.min || 0, max: r.max || 0, prob: r.prob,
          perPt: m.sk.cost > 0 ? r.bashin / m.sk.cost * 100 : 0
        }
      };
    });
    lastEntries = Object.keys(best).map(function (id) { return best[id]; });
  }

  function renderSkillList() {
    var list = $('skill-list');
    var entries = state.showUnique ? lastEntries.slice() : lastEntries.filter(function (e) { return !e.unique; });
    var q = normText(state.searchQuery);
    if (q) entries = entries.filter(function (e) { return matchSkill(e.sk, q); });
    var key = state.sortMode === 'perPt' ? 'perPt' : 'bashin';
    entries.sort(function (a, b) { return b.res[key] - a.res[key]; });

    list.innerHTML = '';
    var frag = document.createDocumentFragment();
    entries.slice(0, 120).forEach(function (e, i) {
      var row = document.createElement('div');
      row.className = 'skill-row skill-row-clickable skill-cat-' + skillCat(e.sk);
      row.dataset.skillId = e.id;
      row.innerHTML = skillRowInner(e.sk, e.res, {
        rank: i + 1, styleTag: STYLE_NAMES[e.req],
        uniqueTag: e.unique, inheritTag: e.sk.kind === 'inherit'
      });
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
      var p = { card: card, style: style, uniqueKey: null, inheritKey: null, heldSkills: [] };

      var uq = SKILLS[String(card.unique)];
      if (uq) {
        p.uniqueKey = window.UmaRaceEngine.jobKey(ctx, String(card.unique), style, apt);
        jobs.push({ skillId: String(card.unique), style: style, apt: apt });
      }
      // 보유 일반 스킬(각성판 포함): 캐시 재사용을 위해 기본 적성(S/A/A)으로 평가
      var held = card.innate.concat(card.skills.map(function (s) { return s[0]; })).concat(card.awakened || []);
      held.forEach(function (sid) {
        var sk = SKILLS[String(sid)];
        if (!sk) return;
        var req = window.UmaEngine.requiredStyle(sk);
        var st = req || style;
        var key = window.UmaRaceEngine.jobKey(ctx, String(sid), st, null);
        p.heldSkills.push({ sid: String(sid), sk: sk, key: key });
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
    function resultOf(key) {
      var r = key && results[key];
      return r && r.ok ? r : { bashin: 0, min: 0, max: 0, prob: 0 };
    }

    plan.forEach(function (p) {
      var uniqueBashin = bashinOf(p.uniqueKey);
      var breakdown = [];
      if (p.uniqueKey) {
        var uq = SKILLS[String(p.card.unique)];
        if (uq) breakdown.push({ sk: uq, res: resultOf(p.uniqueKey), unique: true });
      }
      var score = uniqueBashin;
      p.heldSkills.forEach(function (hs) {
        var r = resultOf(hs.key);
        score += r.bashin;
        breakdown.push({ sk: hs.sk, res: r, unique: false });
      });
      breakdown.sort(function (a, b) { return b.res.bashin - a.res.bashin; });

      var entry = { card: p.card, style: p.style, score: score, uniqueBashin: uniqueBashin, breakdown: breakdown };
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

    function charRow(rank, card, style, mainVal, subText, idx) {
      var clickable = idx != null;
      return '<div class="char-row' + (clickable ? ' char-row-clickable' : '') + '"' +
        (clickable ? ' data-idx="' + idx + '"' : '') + '>' +
        '<div class="char-rank">' + rank + '</div>' +
        '<img class="char-icon" loading="lazy" decoding="async" src="../assets/icons/' + card.id + '.webp" onerror="this.src=\'../assets/icons/' + card.chara + '.webp\'" alt="">' +
        '<div class="char-main"><div class="char-name">' + charLabel(card) + '</div>' +
        '<div class="char-sub">' + STYLE_NAMES[style] + ' · ' + esc(subText) + '</div></div>' +
        '<div class="char-score">' + mainVal.toFixed(2) + '<span class="unit">마신</span></div>' +
        '</div>';
    }

    var runnerTop = runner.slice(0, 30);
    lastRunnerDetail = runnerTop;
    $('runner-list').innerHTML = runnerTop.map(function (e, i) {
      return charRow(i + 1, e.card, e.style, e.score, '고유기 ' + e.uniqueBashin.toFixed(2) + '마신 포함 보유스킬 합산', i);
    }).join('');

    $('inherit-list').innerHTML = inherit.slice(0, 30).map(function (e, i) {
      return charRow(i + 1, e.card, e.style, e.score, e.skillName + (e.cost ? ' (' + e.cost + 'pt)' : ''));
    }).join('');
  }

  // ---------- 캐릭터 스킬 상세 모달 ----------
  var lastRunnerDetail = [];

  function openCharDetail(entry) {
    $('char-detail-title').innerHTML = charLabel(entry.card) +
      '<span class="char-detail-total">' + entry.score.toFixed(2) + '마신</span>';
    var body = $('char-detail-body');
    var rows = entry.breakdown.map(function (b) {
      return '<div class="skill-row skill-row-clickable skill-cat-' + skillCat(b.sk) + '" data-skill-id="' + b.sk.id + '">' +
        skillRowInner(b.sk, b.res, { uniqueTag: b.unique }) +
        '</div>';
    }).join('');
    body.innerHTML = rows || '<div class="char-detail-empty">유효 마신이득 있는 스킬 없음</div>';
    $('char-detail-overlay').classList.remove('hidden');
  }

  function closeCharDetail() {
    $('char-detail-overlay').classList.add('hidden');
    closeSkillSource();   // 짝지어 열린 획득 루트 창도 함께 닫기
  }

  function initCharDetailModal() {
    $('runner-list').addEventListener('click', function (e) {
      var row = e.target.closest('.char-row[data-idx]');
      if (!row) return;
      var entry = lastRunnerDetail[parseInt(row.dataset.idx, 10)];
      if (entry) openCharDetail(entry);
    });
    // 캐릭터 스킬 내역에서 스킬 클릭 → 획득 루트 창을 옆에 함께 표시
    $('char-detail-body').addEventListener('click', function (e) {
      var row = e.target.closest('.skill-row[data-skill-id]');
      if (!row) return;
      openSkillSource(row.dataset.skillId, true);
    });
    $('char-detail-close').addEventListener('click', closeCharDetail);
    $('char-detail-overlay').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeCharDetail();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeCharDetail();
    });
  }

  // ---------- 스킬 획득 루트 모달 ----------
  var SUPPORT_TYPE = {
    speed: '스피드', stamina: '스태미나', power: '파워',
    guts: '근성', wisdom: '현명', friend: '친구', group: '그룹'
  };
  var SUPPORT_RARITY = { 3: 'SSR', 2: 'SR', 1: 'R' };

  function openSkillSource(sid, paired) {
    var sk = SKILLS[sid];
    if (!sk) return;
    // paired: 캐릭터 상세 창에서 열림 → 두 창을 좌우로 나란히 배치
    $('char-detail-overlay').classList.toggle('paired', !!paired);
    $('skill-source-overlay').classList.toggle('paired', !!paired);
    $('skill-source-title').innerHTML = esc(sk.name) + skillCatTag(skillCat(sk));

    // 자체 보유 캐릭터 (캐릭터+의상 단위)
    var byOutfit = CHAR_ROUTE[sid] || {};
    var charCards = Object.keys(byOutfit).map(function (k) { return byOutfit[k]; });
    charCards.sort(function (a, b) {
      return (b.rarity || 0) - (a.rarity || 0) || a.chara - b.chara;
    });
    var charHtml = charCards.map(function (card) {
      return '<div class="source-char">' +
        '<img class="source-char-icon" loading="lazy" decoding="async" src="../assets/icons/' + card.id + '.webp" ' +
        'onerror="this.src=\'../assets/icons/' + card.chara + '.webp\'" alt="">' +
        '<span class="source-char-name">' + charLabel(card) + '</span></div>';
    }).join('');

    // 서포트 카드 힌트
    var supIds = SOURCES.hints[sid] || [];
    var supHtml = supIds.map(function (cid) {
      var m = SOURCES.supports[String(cid)];
      if (!m) return '';
      return '<div class="source-support">' +
        '<span class="source-rarity rarity-' + m.rarity + '">' + (SUPPORT_RARITY[m.rarity] || '') + '</span>' +
        '<span class="tag tag-type tag-type-' + m.type + '">' + (SUPPORT_TYPE[m.type] || '') + '</span>' +
        '<span class="source-support-name">' + esc(m.name) + '</span></div>';
    }).join('');

    var body =
      '<div class="source-section"><div class="source-head">캐릭터 자체 보유 ' +
      '<span class="source-count">' + charCards.length + '</span></div>' +
      (charHtml ? '<div class="source-char-grid">' + charHtml + '</div>'
                : '<div class="char-detail-empty">자체 보유 캐릭터 없음 (공용 스킬)</div>') + '</div>' +
      '<div class="source-section"><div class="source-head">서포트 카드 힌트 ' +
      '<span class="source-count">' + supIds.length + '</span></div>' +
      (supHtml ? '<div class="source-support-list">' + supHtml + '</div>'
               : '<div class="char-detail-empty">힌트 제공 서포트 카드 없음</div>') + '</div>';

    $('skill-source-body').innerHTML = body;
    $('skill-source-overlay').classList.remove('hidden');
  }

  function closeSkillSource() {
    var ov = $('skill-source-overlay');
    ov.classList.add('hidden');
    ov.classList.remove('paired');
    $('char-detail-overlay').classList.remove('paired');
  }

  function initSkillSourceModal() {
    $('skill-list').addEventListener('click', function (e) {
      var row = e.target.closest('.skill-row[data-skill-id]');
      if (!row) return;
      openSkillSource(row.dataset.skillId, false);
    });
    $('skill-source-close').addEventListener('click', closeSkillSource);
    $('skill-source-overlay').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeSkillSource();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSkillSource();
    });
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
    // 사전계산 데이터를 먼저 확보(히트 시 즉시 표시), 그다음 스킬→캐릭터 순 평가
    var myGen = generation;
    var pc = window.UmaPrecomp ? window.UmaPrecomp.load(state.courseId) : Promise.resolve();
    pc.then(function () {
      if (myGen !== generation) return;   // 로딩 중 코스 변경됨
      return startSkillEval().then(function (done) {
        if (done) return startCharEval();
      });
    });
  }

  initSelectors();
  initCharDetailModal();
  initSkillSourceModal();
  update();
})();

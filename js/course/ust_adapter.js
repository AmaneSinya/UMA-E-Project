/* uma-skill-tools 어댑터
 *
 * 계산식 전체를 uma-skill-tools(© pecan, GPL-3.0-or-later)의 RaceSolver로 위임한다.
 * 마신이득 = tools/basinnhyou.ts와 동일한 페어 비교 방식:
 *   같은 시드로 스킬 없음(s1)/있음(s2) 두 러너를 시뮬레이션하고,
 *   s2 완주 시점에 s1을 같은 경과시간까지 진행시켜 (s2.pos - s1.pos) / 2.5.
 * 무작위 요소(구간 속도 난수, 발동 위치 추첨, 掛かり, 내리막 모드, 포지션킵)는
 * 표본 평균으로 집계한다.
 *
 * 워커/메인 어느 쪽에서든 로드 가능 (uma_skill_tools.js 번들 필요).
 */
(function (root) {
  'use strict';

  var DT = 1 / 15;              // 게임과 동일한 15fps 적분
  var BASHIN_M = 2.5;
  var SEED_LO = 0x55b1a390;     // 고정 시드 — 결정론적 결과/캐시 안정성
  var SEED_HI = 0x2f8e01c7;

  // 평가 기준 스탯 (기존 엔진과 동일 가정: 스피드1200/파워1000/근성600/지능1200, 스태미나는 거리별)
  var BASE_STATS = { speed: 1200, power: 1000, guts: 600, wisdom: 1200 };
  function baseStamina(dist) {
    if (dist <= 1400) return 600;
    if (dist <= 1800) return 800;
    if (dist <= 2400) return 1000;
    return 1200;
  }

  var STRATEGY_NAME = { 1: 'Nige', 2: 'Senkou', 3: 'Sasi', 4: 'Oikomi' };
  // 9인 필드 기준 각질별 전형 순위 범위 (order/order_rate 조건 판정용)
  var STYLE_ORDER = { 1: [1, 2], 2: [2, 4], 3: [5, 7], 4: [8, 9] };
  var NUM_UMAS = 9;
  var MOOD = 2; // 절호조

  // 적성 랭크(1=G..8=S) → 문자
  var APT_LETTER = ['G', 'G', 'F', 'E', 'D', 'C', 'B', 'A', 'S'];

  function aptToLetters(apt) {
    apt = apt || {};
    return {
      dist: APT_LETTER[apt.dist] || (typeof apt.dist === 'string' ? apt.dist : 'S'),
      surf: APT_LETTER[apt.surf] || (typeof apt.surf === 'string' ? apt.surf : 'A'),
      strategy: APT_LETTER[apt.strategy] || (typeof apt.strategy === 'string' ? apt.strategy : 'A')
    };
  }

  // 데이터에 없는 코스(신규 경기장)를 앱 자체 코스 DB + umasim 패치로 합성
  function synthCourse(raw, patch) {
    var dist = raw.dist;
    var slopes = ((patch && patch.slopes) || []).map(function (s) {
      return { start: s[1], length: s[2] - s[1], slope: Math.round(s[0] * 10000) };
    }).sort(function (a, b) { return a.start - b.start; });
    return {
      raceTrackId: raw.track,
      distance: dist,
      distanceType: dist <= 1400 ? 1 : dist <= 1800 ? 2 : dist <= 2400 ? 3 : 4,
      surface: raw.ground,
      turn: raw.turn,
      courseSetStatus: ((patch && patch.stats) || raw.stats || []).filter(function (x) { return x > 0; }),
      laneMax: 13500,
      finishTimeMin: patch && patch.ft ? patch.ft[0] * 10000 : 0,
      finishTimeMax: patch && patch.ft ? patch.ft[1] * 10000 : 0,
      corners: (raw.corners || []).map(function (c) { return { start: c[1], length: c[2] - c[1] }; }),
      straights: (raw.straights || []).map(function (s) { return { start: s[1], end: s[2], frontType: s[0] }; }),
      slopes: slopes
    };
  }

  function getCourseObj(UST, courseId, raw, patch) {
    var c = UST.courses[String(courseId)];
    if (c) {
      // getCourse와 동일한 정규화(경사 정렬)
      if (c.slopes && c.slopes.length > 1) {
        c.slopes = c.slopes.slice().sort(function (a, b) { return a.start - b.start; });
      }
      return c;
    }
    return synthCourse(raw, patch);
  }

  function horseDescFor(dist, style, aptLetters) {
    return {
      speed: BASE_STATS.speed,
      stamina: baseStamina(dist),
      power: BASE_STATS.power,
      guts: BASE_STATS.guts,
      wisdom: BASE_STATS.wisdom,
      strategy: STRATEGY_NAME[style] || 'Senkou',
      distanceAptitude: aptLetters.dist,
      surfaceAptitude: aptLetters.surf,
      strategyAptitude: aptLetters.strategy
    };
  }

  function makeBuilder(UST, courseObj, cond, style, aptLetters, nsamples) {
    var order = STYLE_ORDER[style] || [2, 4];
    return new UST.RaceSolverBuilder(nsamples)
      .horse(horseDescFor(courseObj.distance, style, aptLetters))
      .course(courseObj)
      .mood(MOOD)
      .ground(cond.groundCond)     // 1양호 2다소무거움 3무거움 4불량 == GroundCondition enum
      .weather(cond.weather)       // 1맑음.. == Weather enum
      .season(cond.season)         // 1봄.. == Season enum
      .time(2)                     // Midday
      .order(order[0], order[1])
      .numUmas(NUM_UMAS)
      .withActivateCountsAsRandom()
      .useDefaultPacer()
      .seed(SEED_LO, SEED_HI);
  }

  var parserCache = null;
  function parser(UST) {
    return parserCache || (parserCache = UST.getParser());
  }

  // 발동 자체가 불가능한(코스/각질 조건 불일치) 스킬 선별 — basinnhyou와 동일 판정
  function applicability(UST, courseObj, raceParams, horseParams, skillId) {
    var whole = new UST.RegionList();
    whole.push(new UST.Region(0, courseObj.distance));
    var sd;
    try {
      sd = UST.buildSkillData(horseParams, raceParams, courseObj, whole, parser(UST), skillId, 3 /*Any*/);
    } catch (e) {
      return { ok: false, reason: 'parse:' + e.message };
    }
    if (!sd.length || sd.every(function (d) { return !d.regions.length || d.regions[0].start >= 9999; })) {
      return { ok: false, reason: 'no-trigger' };
    }
    return { ok: true };
  }

  /* 단일 스킬 평가.
   * 반환: { ok, bashin(평균), median, min, max, prob, samples } */
  function evalSkill(UST, courseObj, cond, job) {
    var skillId = String(job.skillId);
    if (!UST.skills[skillId]) return { ok: false, bashin: 0, prob: 0, reason: 'unknown-skill' };

    var aptLetters = aptToLetters(job.apt);
    var nsamples = job.nsamples || 12;
    var builder = makeBuilder(UST, courseObj, cond, job.style, aptLetters, nsamples);

    var horseParams = UST.buildBaseStats(builder._horse, MOOD);
    var app = applicability(UST, courseObj, builder._raceParams, horseParams, skillId);
    if (!app.ok) return { ok: false, bashin: 0, prob: 0, reason: app.reason };

    // 지능 발동률 (게임식: max(1 - 90/지능, 0.2)) — 마신 평균과 별도로 표기용
    var wisRate = UST.skills[skillId].wisdomCheck
      ? Math.max(1 - 90 / horseParams.wisdom, 0.2)
      : 1.0;

    var b1 = builder.fork();
    var b2 = b1.fork();
    b1.addSkill(skillId, 2 /*Perspective.Other — 효과 무효화, RNG 동기화 유지*/);
    b2.addSkill(skillId, 1 /*Perspective.Self*/);

    var fired = false;
    b2.onSkillActivate(function (state, id) { if (id === skillId) fired = true; });

    var g1, g2;
    try {
      g1 = b1.build();
      g2 = b2.build();
    } catch (e) {
      return { ok: false, bashin: 0, prob: 0, reason: 'build:' + e.message };
    }

    var dist = courseObj.distance;
    var gains = [];
    var activated = 0;
    try {
      for (var i = 0; i < nsamples; i++) {
        fired = false;
        var s1 = g1.next().value;
        var s2 = g2.next().value;
        while (s2.pos < dist) s2.step(DT);
        while (s1.accumulatetime.t < s2.accumulatetime.t) s1.step(DT);
        gains.push((s2.pos - s1.pos) / BASHIN_M);
        if (fired) activated++;
      }
    } catch (e) {
      return { ok: false, bashin: 0, prob: 0, reason: 'sim:' + e.message };
    }

    gains.sort(function (a, b) { return a - b; });
    var mid = nsamples >> 1;
    var median = nsamples % 2 ? gains[mid] : (gains[mid - 1] + gains[mid]) / 2;
    var mean = gains.reduce(function (a, b) { return a + b; }, 0) / nsamples;

    return {
      ok: true,
      bashin: mean,
      median: median,
      min: gains[0],
      max: gains[nsamples - 1],
      prob: wisRate * (activated / nsamples),
      samples: nsamples
    };
  }

  // 스킬 없는 기준 주행 정보 (검증용)
  function raceInfo(UST, courseObj, cond, style) {
    var builder = makeBuilder(UST, courseObj, cond, style, aptToLetters(null), 1);
    var g = builder.build();
    var s = g.next().value;
    var dist = courseObj.distance;
    while (s.pos < dist) s.step(DT);
    return {
      time: s.accumulatetime.t,
      hpLeft: s.hp && s.hp.hpRemaining !== undefined ? s.hp.hpRemaining : null,
      lastSpurtSpeed: s.lastSpurtSpeed
    };
  }

  root.UstAdapter = {
    getCourseObj: getCourseObj,
    evalSkill: evalSkill,
    raceInfo: raceInfo,
    DT: DT
  };
})(typeof self !== 'undefined' ? self : window);

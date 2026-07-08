/* 사전계산 결과 저장소 (런타임 조회)
 *
 * scripts/precompute_race_data.js 가 만든 data/precomp/<courseId>.js 를 스크립트 태그로
 * 지연 로드하고, race_engine.evalBatch 가 워커에 잡을 넘기기 전에 이곳을 먼저 조회한다.
 * 히트하면 즉시 값을 쓰고, 미스(신규 코스/데이터 누락)만 라이브 계산으로 폴백한다.
 *
 * 저장 구조 (코스 파일):
 *   { v, course, dist, surface,
 *     primary[ground][style][skillId] = [bashin,min,max,prob],   // 스킬 리스트 (적성 SAA)
 *     over[ground][style][season][weather][skillId] = [...],      // 계절/날씨 민감 스킬만
 *     chr[ground][cardId] = { u:[...], i:[...] } }                // 고유/계승 (카드 각질·적성)
 *
 * 조회 분기: 잡에 apt(카드 적성)가 있으면 캐릭터 고유/계승 → skillId 역색인,
 *            없으면 스킬 리스트 → primary/over.
 */
window.UmaPrecomp = (function () {
  'use strict';

  var BASE = '../data/precomp/';
  var store = {};      // courseId -> data(+_skillCharIdx) | null(로드 실패)
  var pending = {};    // courseId -> Promise
  var waiters = {};    // courseId -> [resolve]

  // 카드 → unique/계승 skillId 매핑 (역색인 구성용)
  var CARDS = (window.UMA_CARD_DATA && window.UMA_CARD_DATA.cards) || [];

  // 빌드 산출물이 호출하는 콜백
  window.__UMA_PRECOMP_RECV = function (data) {
    var id = String(data.course);
    // 고유/계승 역색인: skillId -> { ground -> packed }
    var idx = {};
    CARDS.forEach(function (card) {
      var uId = String(card.unique);
      var iId = String(card.unique + 800000);
      Object.keys(data.chr || {}).forEach(function (g) {
        var e = data.chr[g][card.id];
        if (!e) return;
        if (e.hasOwnProperty('u')) (idx[uId] || (idx[uId] = {}))[g] = e.u;
        if (e.hasOwnProperty('i')) (idx[iId] || (idx[iId] = {}))[g] = e.i;
      });
    });
    data._skillCharIdx = idx;
    store[id] = data;
    fire(id);
  };

  function fire(id) {
    var w = waiters[id];
    if (w) { delete waiters[id]; w.forEach(function (fn) { fn(); }); }
  }

  function loadScript(id) {
    return new Promise(function (resolve) {
      (waiters[id] || (waiters[id] = [])).push(resolve);
      var s = document.createElement('script');
      s.src = BASE + id + '.js';
      s.async = true;
      s.onerror = function () {
        if (!store.hasOwnProperty(id)) store[id] = null; // 파일 없음 → 라이브 폴백
        fire(id);
      };
      document.head.appendChild(s);
    });
  }

  // 코스 데이터 확보 (중복 로드 방지). 항상 resolve (미스여도).
  function load(courseId) {
    var id = String(courseId);
    if (store.hasOwnProperty(id)) return Promise.resolve(store[id]);
    if (pending[id]) return pending[id];
    return (pending[id] = loadScript(id).then(function () { return store[id]; }));
  }

  function has(courseId) { return !!store[String(courseId)]; }

  // a === undefined/null: 미계산(라이브 폴백 필요). a === 0: 계산했지만 발동 안 함(no-trigger).
  // a === [bashin,min,max,prob]: 정상 결과. 0 이 falsy 라 truthy 체크로는 구분 안 되므로
  // 호출부는 항상 hasOwnProperty 로 존재 여부를 먼저 확인한다.
  function unpack(a) {
    if (a === undefined || a === null) return null;
    if (a === 0) return { ok: false, bashin: 0, min: 0, max: 0, prob: 0 };
    return { ok: true, bashin: a[0], min: a[1], max: a[2], prob: a[3] };
  }

  // race_engine.evalBatch 용 통합 조회. apt 유무로 분기.
  function get(ctx, skillId, style, apt) {
    var d = store[String(ctx.courseId)];
    if (!d) return null;
    var g = ctx.groundCond;

    if (apt) {  // 캐릭터 고유/계승
      var m = d._skillCharIdx[skillId];
      if (!m || !m.hasOwnProperty(g)) return null;
      return unpack(m[g]);
    }
    // 스킬 리스트: 계절/날씨 오버라이드 우선, 없으면 primary
    var oStyle = d.over && d.over[g] && d.over[g][style];
    var oSeason = oStyle && oStyle[ctx.season];
    var oWeather = oSeason && oSeason[ctx.weather];
    if (oWeather && oWeather.hasOwnProperty(skillId)) return unpack(oWeather[skillId]);
    var pStyle = d.primary && d.primary[g] && d.primary[g][style];
    if (pStyle && pStyle.hasOwnProperty(skillId)) return unpack(pStyle[skillId]);
    return null;
  }

  return { load: load, has: has, get: get };
})();

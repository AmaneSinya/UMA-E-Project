/* 레이스 계산 파사드 — uma-skill-tools 엔진 (워커 풀 + 캐시)
 *
 * 계산식은 전부 uma-skill-tools(© pecan, GPL-3.0-or-later)의 RaceSolver를 사용한다
 * (js/course/vendor/uma_skill_tools.js 번들, js/course/ust_adapter.js 참조).
 * 이 파일은 UI가 쓰는 비동기 배치 API와 결과 캐시만 담당한다.
 *
 * 마신이득 = basinnhyou.ts 방식: 같은 시드로 스킬 없음/있음 페어 시뮬레이션 후
 * 같은 경과시간의 위치차 ÷ 2.5m, 표본 평균. 발동 기대율은 지능 발동률 ×
 * 표본 내 실제 발동 비율.
 */
window.UmaRaceEngine = (function () {
  'use strict';

  var PATCH = window.UMA_UMASIM_PATCH || { courses: {}, skills: {} };

  // ---------- 코스 컨텍스트 (viz용 — 기존 형태 유지) ----------
  function buildCtx(courseId, opts) {
    var ctx = window.UmaEngine.buildCtx(courseId, opts);
    var patch = PATCH.courses[String(courseId)];
    if (patch) {
      if (patch.slopes && patch.slopes.length) ctx.slopes = patch.slopes;
      ctx.ft = patch.ft;
    }
    ctx.hasUp = ctx.slopes.some(function (s) { return s[0] > 0; });
    ctx.hasDown = ctx.slopes.some(function (s) { return s[0] < 0; });
    // 워커에 전달할 코스 합성 재료 (데이터에 없는 신규 코스 대비)
    ctx.courseRaw = ctx.course;
    ctx.coursePatch = patch || null;
    return ctx;
  }

  // ---------- 워커 풀 ----------
  var WORKER_SRC = '../js/course/race_worker.js';
  var pool = null;
  var nextReqId = 1;

  // file:// 로 열면 브라우저가 워커 생성을 차단하므로 메인 스레드에서 계산한다.
  // (?mainthread=1 은 디버그용 강제 폴백)
  var FORCE_MAIN = location.protocol === 'file:' || /[?&]mainthread=1/.test(location.search);

  function makePool() {
    if (FORCE_MAIN) return null;
    var n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    var workers = [];
    for (var i = 0; i < n; i++) {
      var w;
      try {
        w = new Worker(WORKER_SRC);
      } catch (e) {
        // 워커 생성 불가 환경 → 전부 메인 스레드 폴백
        workers.forEach(function (en) { en.worker.terminate(); });
        return null;
      }
      workers.push({ worker: w, pending: {} });
      (function (entry) {
        entry.worker.onmessage = function (e) {
          var msg = e.data;
          if (msg.type === 'progress' || msg.type === 'done') {
            var req = entry.pending[msg.reqId];
            if (!req) return;
            msg.results.forEach(function (r) {
              cache[r.key] = r.res;
              req.received.push(r);
            });
            if (req.onProgress && msg.results.length) req.onProgress(msg.results);
            if (msg.type === 'done') {
              delete entry.pending[msg.reqId];
              req.resolve(req.received);
            }
          } else if (msg.type === 'raceInfo') {
            var rq = entry.pending[msg.reqId];
            if (rq) { delete entry.pending[msg.reqId]; rq.resolve(msg.info); }
          }
        };
        entry.worker.onerror = function (err) {
          Object.keys(entry.pending).forEach(function (id) {
            entry.pending[id].reject(err);
            delete entry.pending[id];
          });
        };
      })(workers[i]);
    }
    return workers;
  }

  function getPool() { return pool || (pool = makePool()); }

  // ---------- 메인 스레드 폴백 ----------
  // 워커를 못 쓰는 환경(file:// 등)에서 번들+어댑터를 페이지에 직접 로드해 계산.
  // ~120ms 단위로 이벤트 루프에 양보해 UI가 굳지 않게 한다.
  var mainEngineReady = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error(src + ' 로드 실패')); };
      document.head.appendChild(s);
    });
  }

  function loadMainEngine() {
    if (mainEngineReady) return mainEngineReady;
    if (window.UmaSkillTools && window.UstAdapter) {
      mainEngineReady = Promise.resolve();
    } else {
      mainEngineReady = loadScript('../js/course/vendor/uma_skill_tools.js')
        .then(function () { return loadScript('../js/course/ust_adapter.js'); });
    }
    return mainEngineReady;
  }

  function mainThreadEval(ctx, jobs, onProgress) {
    return loadMainEngine().then(function () {
      var UST = window.UmaSkillTools;
      var A = window.UstAdapter;
      var courseObj = A.getCourseObj(UST, ctx.courseId, ctx.courseRaw, ctx.coursePatch);
      var cond = { season: ctx.season, weather: ctx.weather, groundCond: ctx.groundCond };
      var i = 0;
      var received = [];
      return new Promise(function (resolve) {
        function tick() {
          var chunk = [];
          var t0 = Date.now();
          while (i < jobs.length && Date.now() - t0 < 120) {
            var j = jobs[i++];
            var res;
            try {
              res = A.evalSkill(UST, courseObj, cond, {
                skillId: String(j.skillId), style: j.style, apt: j.apt || null, nsamples: j.nsamples
              });
            } catch (e) {
              res = { ok: false, bashin: 0, prob: 0, reason: 'main:' + e.message };
            }
            cache[j.key] = res;
            chunk.push({ key: j.key, res: res });
          }
          if (chunk.length) {
            received.push.apply(received, chunk);
            if (onProgress) onProgress(chunk);
          }
          if (i < jobs.length) setTimeout(tick, 0);
          else resolve(received);
        }
        tick();
      });
    });
  }

  // ---------- 캐시 ----------
  // key = courseId|season|weather|groundCond|style|apt|skillId
  var cache = {};

  function condKey(ctx) {
    return ctx.courseId + '|' + ctx.season + '|' + ctx.weather + '|' + ctx.groundCond;
  }

  function aptKey(apt) {
    return apt ? (apt.dist || 'S') + (apt.surf || 'A') + (apt.strategy || 'A') : 'SAA';
  }

  function jobKey(ctx, skillId, style, apt) {
    return condKey(ctx) + '|' + style + '|' + aptKey(apt) + '|' + skillId;
  }

  function clearCache() { cache = {}; }

  /* 배치 평가.
   * jobs: [{skillId, style, apt?:{dist,surf,strategy}(랭크 또는 문자), nsamples?}]
   * onProgress(incremental [{key,res}]) 콜백은 청크 단위로 호출.
   * 반환: Promise<Object key→res> (캐시 포함 전체) */
  function evalBatch(ctx, jobs, onProgress) {
    var out = {};
    var todo = [];
    var seen = {};
    var PC = window.UmaPrecomp;

    jobs.forEach(function (j) {
      var key = jobKey(ctx, j.skillId, j.style, j.apt);
      j.key = key;
      if (cache[key]) { out[key] = cache[key]; return; }
      if (seen[key]) return;
      seen[key] = true;
      // 사전계산 히트 → 라이브 계산 생략
      if (PC && PC.has(ctx.courseId)) {
        var pre = PC.get(ctx, String(j.skillId), j.style, j.apt);
        if (pre) { cache[key] = pre; out[key] = pre; return; }
      }
      todo.push(j);
    });

    if (!todo.length) {
      // 전량 사전계산 히트 — 진행 콜백 규약을 위해 한 번 흘려준다
      if (onProgress) {
        var all = Object.keys(out).map(function (k) { return { key: k, res: out[k] }; });
        if (all.length) onProgress(all);
      }
      return Promise.resolve(out);
    }

    var workers = getPool();
    var promises = [];

    if (!workers) {
      // 워커 불가 환경 → 메인 스레드 폴백
      promises.push(mainThreadEval(ctx, todo, onProgress));
    } else {
      var per = Math.ceil(todo.length / workers.length);
      for (var i = 0; i < workers.length && i * per < todo.length; i++) {
        (function (slice, entry) {
          promises.push(dispatch(entry, ctx, slice, onProgress).catch(function () {
            // 워커가 죽으면(스크립트 로드 실패 등) 해당 몫을 메인 스레드로 재시도
            return mainThreadEval(ctx, slice, onProgress);
          }));
        })(todo.slice(i * per, (i + 1) * per), workers[i]);
      }
    }

    return Promise.all(promises).then(function (parts) {
      parts.forEach(function (rs) {
        rs.forEach(function (r) { out[r.key] = r.res; });
      });
      return out;
    });
  }

  function dispatch(entry, ctx, jobs, onProgress) {
    return new Promise(function (resolve, reject) {
      var reqId = nextReqId++;
      entry.pending[reqId] = { resolve: resolve, reject: reject, onProgress: onProgress, received: [] };
      entry.worker.postMessage({
        type: 'eval',
        reqId: reqId,
        courseId: ctx.courseId,
        courseRaw: ctx.courseRaw,
        coursePatch: ctx.coursePatch,
        cond: { season: ctx.season, weather: ctx.weather, groundCond: ctx.groundCond },
        jobs: jobs.map(function (j) {
          return { key: j.key, skillId: String(j.skillId), style: j.style, apt: j.apt || null, nsamples: j.nsamples };
        })
      });
    });
  }

  // 검증용: 기준 완주 정보
  function raceInfo(ctx, style) {
    var workers = getPool();
    if (!workers) {
      return loadMainEngine().then(function () {
        var A = window.UstAdapter;
        var courseObj = A.getCourseObj(window.UmaSkillTools, ctx.courseId, ctx.courseRaw, ctx.coursePatch);
        return A.raceInfo(window.UmaSkillTools, courseObj,
          { season: ctx.season, weather: ctx.weather, groundCond: ctx.groundCond }, style);
      });
    }
    var entry = workers[0];
    return new Promise(function (resolve, reject) {
      var reqId = nextReqId++;
      entry.pending[reqId] = { resolve: resolve, reject: reject };
      entry.worker.postMessage({
        type: 'raceInfo', reqId: reqId,
        courseId: ctx.courseId, courseRaw: ctx.courseRaw, coursePatch: ctx.coursePatch,
        cond: { season: ctx.season, weather: ctx.weather, groundCond: ctx.groundCond },
        style: style
      });
    });
  }

  return {
    buildCtx: buildCtx,
    evalBatch: evalBatch,
    jobKey: jobKey,
    raceInfo: raceInfo,
    clearCache: clearCache
  };
})();

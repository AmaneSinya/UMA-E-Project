/* 프레임 기반 단일 러너 레이스 시뮬레이터
 *
 * uma.guide 공개 문서와 DB 상수(race_param_groups)를 교차검증해 확인한 공식으로
 * 캐릭터별 실효 스탯(거리/잔디/각질 적성 반영)을 넣고 목표속도-가속도-체력을
 * 프레임 단위로 적분한다. 스킬 있음/없음 두 번 돌려 완주시간 차이를 마신으로 환산한다.
 *
 * 스킬 효과 중 목표속도(27)·현재속도(22)·회복(9) 세 타입은 실제 물리량으로 반영하고,
 * 나머지(가속도 등 소수 타입)는 engine.js의 기존 근사식(abilityBashin)을 그대로 더한다 —
 * 정확한 단위 환산 근거가 없는 타입까지 억지로 물리 모델화하지 않기 위함.
 */
window.UmaSim = (function () {
  'use strict';

  var DT = 0.1;           // 시뮬레이션 스텝(초) — 가감속이 온오프(bang-bang)라 너무 크면 목표속도 주변 진동폭이 부풀려짐
  var BASHIN_M = 2.5;
  var BASE_ACCEL = 0.0006;
  var UPHILL_ACCEL = 0.0004;
  var PHASE_DECEL = [-1.2, -0.8, -1.0, -1.0];

  var HP_STYLE_COEF = { 1: 0.95, 2: 0.89, 3: 1.0, 4: 0.995 };

  // 각질(1~4) x 페이즈(0~3) 가속도/목표속도 보정계수 — umasim constants.kt 수치(사실) 인용
  var PHASE_ACCEL_COEF = {
    1: [1.0, 1.0, 0.996, 0.996],
    2: [0.985, 1.0, 0.996, 0.996],
    3: [0.975, 1.0, 1.0, 1.0],
    4: [0.945, 1.0, 0.997, 0.997]
  };
  var PHASE_SPEED_COEF = {
    1: [1.0, 0.98, 0.962, 0.962],
    2: [0.978, 0.991, 0.975, 0.975],
    3: [0.938, 0.998, 0.994, 0.994],
    4: [0.931, 1.0, 1.0, 1.0]
  };

  // 적성 랭크(1=G ... 7=A, 8=S) → 배율. 용도별로 곡선이 다름(umasim constants.kt).
  var ACCEL_DIST_RATE = [0, 0.4, 0.5, 0.6, 1.0, 1.0, 1.0, 1.0, 1.0];
  var SPURT_DIST_RATE = [0, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1.0, 1.05];
  var GROUND_ACCEL_RATE = [0, 0.1, 0.3, 0.5, 0.7, 0.8, 0.9, 1.0, 1.05];
  var STYLE_WIT_RATE = [0, 0.1, 0.2, 0.4, 0.6, 0.75, 0.85, 1.0, 1.1];

  var GROUND_HP_MOD = {
    1: { 1: 1.0, 2: 1.0, 3: 1.02, 4: 1.02 },
    2: { 1: 1.0, 2: 1.0, 3: 1.01, 4: 1.02 }
  };

  var BASE_STATS = { speed: 1200, power: 1000, guts: 600, wiz: 1200 };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function apt(card, idx) { return (card && card.apt && card.apt[idx]) || 7; } // 미상이면 A 가정

  // card.apt = [distShort,distMile,distMiddle,distLong,groundTurf,groundDirt,styleNige,styleSenko,styleSashi,styleOikomi]
  function effectiveStats(card, ctx, style) {
    var distRank = apt(card, ctx.distType - 1);
    var groundRank = apt(card, ctx.ground === 2 ? 5 : 4);
    var styleRank = apt(card, 5 + style); // 6,7,8,9 -> nige,senko,sashi,oikomi
    return {
      power: BASE_STATS.power,
      speed: BASE_STATS.speed,
      guts: BASE_STATS.guts,
      wiz: BASE_STATS.wiz * STYLE_WIT_RATE[styleRank],
      spurtRate: SPURT_DIST_RATE[distRank],
      distRank: distRank,
      groundRank: groundRank
    };
  }

  function phaseAt(ctx, pos) {
    for (var i = 0; i < ctx.phases.length; i++) {
      if (pos < ctx.phases[i][2]) return ctx.phases[i][0];
    }
    return ctx.phases[ctx.phases.length - 1][0];
  }

  function slopeAt(ctx, pos) {
    for (var i = 0; i < ctx.slopes.length; i++) {
      if (pos >= ctx.slopes[i][1] && pos < ctx.slopes[i][2]) return ctx.slopes[i][0];
    }
    return 0;
  }

  // 스킬 조건 블록들을 실제 코스 좌표의 [시작,끝] 발동 구간 목록으로 변환
  function scheduleEffects(skill, ctx, style) {
    var scheduled = [];
    skill.blocks.forEach(function (b) {
      var groups = window.UmaEngine.parseCond(b.cond);
      var confidence = window.UmaEngine.evalCond(b.cond, ctx, style);
      groups.forEach(function (g) {
        var win = window.UmaEngine.computeWindow(g, ctx);
        if (!win) return;
        // dur(발동 지속시간, 1/10000초)를 대략적 거리로 환산해 창 길이를 캡
        var maxLen = b.dur > 0 ? (b.dur / 10000) * (20.0 - (ctx.dist - 2000) / 1000) : (win.hi - win.lo);
        var hi = Math.min(win.hi, win.lo + Math.max(maxLen, 1));
        b.ab.forEach(function (a) {
          if (a[2] !== 1) return; // 자신 대상 효과만
          scheduled.push({ lo: win.lo, hi: hi, type: a[0], value: a[1] / 10000, confidence: confidence, dur: b.dur });
        });
      });
    });
    return scheduled;
  }

  function activeAt(scheduled, pos, types) {
    var sum = 0;
    for (var i = 0; i < scheduled.length; i++) {
      var e = scheduled[i];
      if (types.indexOf(e.type) < 0) continue;
      if (pos >= e.lo && pos < e.hi) sum += e.value * e.confidence;
    }
    return sum;
  }

  // 회복 스킬(9)은 구간 진입 시 1회 회복량(maxHp 비율)을 적용 — 매 프레임 누적 아님
  function applyHeals(scheduled, prevPos, pos, maxHp) {
    var gained = 0;
    for (var i = 0; i < scheduled.length; i++) {
      var e = scheduled[i];
      if (e.type !== 9 || e.applied) continue;
      if (pos >= e.lo && prevPos < e.hi) { gained += e.value * e.confidence * maxHp; e.applied = true; }
    }
    return gained;
  }

  // 잔여 체력으로 버틸 수 있는 최대 라스트스퍼트 목표속도.
  // 이산 스텝 시뮬레이션으로 이분 탐색하면 DT 격자에 따른 미세한 입력 차이가
  // 임계점 근처에서 과도하게 증폭되는 수치 불안정이 있어(작은 스킬 효과가
  // 거대한 시간차로 튀어나오는 원인이었음), 등속 스퍼트를 가정한 닫힌 형태
  // 방정식(소모 체력 = 잔여거리/속도 × 초당소모)을 직접 풀어 안정적으로 구한다.
  function findSpurtSpeed(ctx, style, eff, hpAtSpurt, remainDist, statusMod) {
    var baseSpeed = 20.0 - (ctx.dist - 2000) / 1000;
    var baseLate = baseSpeed * PHASE_SPEED_COEF[style][2];
    var maxSpurt = (baseLate + 0.01 * baseSpeed) * 1.05 +
      500 * eff.speed * eff.spurtRate * 0.002 +
      Math.pow(450 * eff.guts, 0.597) * 0.0001;
    if (hpAtSpurt <= 0) return baseLate;

    // f(v) = 등속 v로 remainDist를 주파할 때 소모되는 체력 - 보유 체력
    function excessConsumption(v) {
      var time = remainDist / v;
      var consumption = 20 * Math.pow(Math.max(v - baseSpeed + 12, 0), 2) / 144 * statusMod;
      return consumption * time - hpAtSpurt;
    }

    var lo = baseLate, hi = Math.max(maxSpurt, baseLate + 0.01);
    if (excessConsumption(hi) <= 0) return hi; // 최대 스퍼트 속도로도 완주 가능
    for (var i = 0; i < 30; i++) {
      var mid = (lo + hi) / 2;
      if (excessConsumption(mid) <= 0) lo = mid; else hi = mid;
    }
    return lo;
  }

  // 스킬 있음/없음 시뮬레이션 → 완주시간 반환
  function run(ctx, style, eff, scheduled, groundCond) {
    var dist = ctx.dist;
    var baseSpeed = 20.0 - (dist - 2000) / 1000;
    var maxHp = 0.8 * HP_STYLE_COEF[style] * window.UmaEngine.baseStamina(dist) + dist;
    var statusMod = (GROUND_HP_MOD[ctx.ground] || GROUND_HP_MOD[1])[groundCond] || 1.0;

    var pos = 0, speed = baseSpeed * PHASE_SPEED_COEF[style][0] * 0.6, hp = maxHp, t = 0;
    var spurtSpeed = null;

    while (pos < dist) {
      var phase = phaseAt(ctx, pos);
      var slope = slopeAt(ctx, pos);
      var isSpurt = pos >= (ctx.course.spurtStart || dist * 5 / 6);

      var targetSpeed;
      if (isSpurt) {
        if (spurtSpeed === null) {
          spurtSpeed = findSpurtSpeed(ctx, style, eff, hp, dist - pos, statusMod);
        }
        targetSpeed = spurtSpeed;
      } else {
        targetSpeed = baseSpeed * PHASE_SPEED_COEF[style][phase];
      }
      targetSpeed += activeAt(scheduled, pos, [27]);
      targetSpeed += activeAt(scheduled, pos, [22]) * 0.8;

      var accelBase = (slope > 0 ? UPHILL_ACCEL : BASE_ACCEL) * Math.sqrt(500 * eff.power) *
        PHASE_ACCEL_COEF[style][phase] * GROUND_ACCEL_RATE[eff.groundRank] * ACCEL_DIST_RATE[eff.distRank];

      var accel;
      if (speed > targetSpeed) accel = PHASE_DECEL[phase];
      else accel = accelBase;

      speed = clamp(speed + accel * DT, 3.0, 30.0);
      var prevPos = pos;
      pos += speed * DT;

      var hpStatusMod = statusMod * (slope < 0 ? 0.4 : 1.0);
      var consumption = 20 * Math.pow(Math.max(speed - baseSpeed + 12, 0), 2) / 144 * hpStatusMod;
      hp -= consumption * DT;
      hp += applyHeals(scheduled, prevPos, pos, maxHp);
      hp = Math.min(hp, maxHp);

      if (pos >= dist) {
        // 마지막 스텝 내 도착 시점을 보간 — 작은 스킬 효과의 시간차가
        // DT 단위 양자화에 묻히지 않도록 서브스텝 정밀도로 완주시간을 구함
        var frac = speed > 0 ? (dist - prevPos) / (pos - prevPos) : 1;
        t += DT * clamp(frac, 0, 1);
        return t;
      }
      t += DT;
      if (t > 600) return t; // 안전장치
    }
    return t;
  }

  // engine.js의 evalSkill과 동일한 반환 형태를 유지 (app.js 호출부 재사용)
  function evalSkill(skill, ctx, style, card) {
    var eff = effectiveStats(card, ctx, style);
    var wizRate = clamp((100 - 9000 / eff.wiz) / 100, 0.2, 1);

    var scheduled = scheduleEffects(skill, ctx, style).map(function (e) {
      return Object.assign({}, e, { confidence: e.confidence * wizRate });
    });
    var physicsTypes = [27, 22, 9];
    var hasPhysics = scheduled.some(function (e) { return physicsTypes.indexOf(e.type) >= 0; });

    var bashin = 0;
    var bestProb = 0;
    scheduled.forEach(function (e) { bestProb = Math.max(bestProb, e.confidence); });

    if (hasPhysics) {
      var groundCond = ctx.groundCond;
      var tWith = run(ctx, style, eff, scheduled, groundCond);
      var tWithout = run(ctx, style, eff, [], groundCond);
      var avgSpeed = ctx.dist / tWithout;
      bashin += Math.max(0, (tWithout - tWith) * avgSpeed / BASHIN_M);
    }

    // 물리모델화하지 않은 효과 타입(가속도 등 소수)은 engine.js 근사식을 그대로 가산
    var fallbackTypes = { 31: 1, 3: 1, 4: 1, 5: 1, 8: 1, 10: 1, 13: 1, 14: 1, 21: 1, 28: 1, 29: 1, 32: 1, 1: 1, 2: 1 };
    var anySelf = hasPhysics;
    skill.blocks.forEach(function (b) {
      var p = window.UmaEngine.evalCond(b.cond, ctx, style);
      if (p <= 0) return;
      var sum = 0;
      b.ab.forEach(function (a) {
        if (a[2] !== 1 || !fallbackTypes[a[0]]) return;
        anySelf = true;
        sum += window.UmaEngine.__abilityBashinFallback(a[0], a[1], b.dur, ctx, style);
      });
      bashin += sum * p * wizRate;
      bestProb = Math.max(bestProb, p * wizRate);
    });

    return {
      ok: bestProb > 0,
      prob: bestProb,
      bashin: bashin,
      perPt: skill.cost > 0 ? bashin / skill.cost * 100 : 0,
      debuff: !anySelf
    };
  }

  return { evalSkill: evalSkill, effectiveStats: effectiveStats, scheduleEffects: scheduleEffects, run: run };
})();

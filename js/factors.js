// Target-factor definitions and satisfaction evaluation.
//
// Race-name mappings for 별명 인자/히든 인자 are matched by hand against the
// Korean race names in data/uma_races_ko.json (community translations, not
// official localization) — double-check names if a factor never shows as
// satisfied.
//
// Every factor exposes `evaluate(plannedNames)` where plannedNames is a
// Set<string> of race names currently placed anywhere in the calendar.
// It returns { satisfied, have, need, missingPools } used by the description
// panel and by the optimizer to know what still needs to be added.

(function () {
  function poolProgress(pool, min, plannedNames) {
    const have = pool.filter((name) => plannedNames.has(name));
    return { satisfied: have.length >= min, have: have.length, need: min, missing: pool.filter((n) => !plannedNames.has(n)) };
  }

  function makeRacePoolFactor(id, name, category, pool, min) {
    return {
      id,
      name,
      category,
      pool,
      min,
      evaluate(plannedNames) {
        const p = poolProgress(pool, min, plannedNames);
        return { satisfied: p.satisfied, have: p.have, need: p.need, missingPools: [{ pool, min, missing: p.missing }] };
      },
    };
  }

  function makeCrownFactor(id, name, requiredAll, orGroups) {
    return {
      id,
      name,
      category: "nickname",
      requiredAll,
      orGroups,
      evaluate(plannedNames) {
        const missingRequired = requiredAll.filter((n) => !plannedNames.has(n));
        const groupResults = orGroups.map((pool) => poolProgress(pool, 1, plannedNames));
        const satisfied = missingRequired.length === 0 && groupResults.every((g) => g.satisfied);
        const have = requiredAll.length - missingRequired.length + groupResults.filter((g) => g.satisfied).length;
        const need = requiredAll.length + orGroups.length;
        const missingPools = [];
        if (missingRequired.length) missingPools.push({ pool: requiredAll, min: requiredAll.length, missing: missingRequired });
        groupResults.forEach((g, i) => {
          if (!g.satisfied) missingPools.push({ pool: orGroups[i], min: 1, missing: orGroups[i] });
        });
        return { satisfied, have, need, missingPools };
      },
    };
  }

  const NICKNAME_FACTORS = [
    makeCrownFactor(
      "perfect_crown",
      "퍼펙트 크라운",
      ["사츠키상", "도쿄 우준 (일본 더비)", "국화상"],
      [
        ["야요이상", "스프링 스테이크스", "새잎 스테이크스"],
        ["청엽상", "프린시펄 스테이크스"],
        ["고베 신문배", "세인트 라이트 기념"],
      ]
    ),
    makeCrownFactor(
      "perfect_tiara",
      "퍼펙트 티아라",
      ["벚꽃상", "오크스", "추화상"],
      [
        ["필리스 레뷰", "튤립상", "아네모네 스테이크스"],
        ["플로라 스테이크스", "스위트피 스테이크스"],
        ["로즈 스테이크스"],
      ]
    ),
  ];

  function buildG1Factors(races) {
    return races
      .filter((r) => r.grade === "G1")
      .map((r) => makeRacePoolFactor(`g1_${r.race_id}`, r.name, "g1", [r.name], 1));
  }

  const HIDDEN_RACE_POOL_FACTORS = [
    ["sss", "SSS (서머 스프린트 시리즈)", ["하코다테 스프린트 스테이크스", "CBC상", "이비스 서머 대시", "키타큐슈 기념", "킨랜드컵", "센토 스테이크스"], 3],
    ["s2000", "S2000 (서머 2000 시리즈)", ["칠석상", "하코다테 기념", "코쿠라 기념", "삿포로 기념", "니이가타 기념"], 3],
    ["sms", "SMS (서머 마일 시리즈)", ["요나고 스테이크스", "츄쿄 기념", "세키야 기념", "케이세이배 오텀 핸디캡"], 3],
    ["newspaper", "신문 배달원", ["교토 신문배", "고베 신문배", "도쿄 신문배", "츄니치 신문배"], 1],
    ["new_year", "새해 목표는", ["교토 금배", "나카야마 금배"], 1],
    ["wish_upon_a_star", "별에게 소원을", ["아르테미스 스테이크스", "프로시온 스테이크스", "시리우스 스테이크스", "카시오페이아 스테이크스", "안드로메다 스테이크스", "카펠라 스테이크스", "리겔 스테이크스", "베텔게우스 스테이크스", "갤럭시 스테이크스", "폴룩스 스테이크스", "알데바란 스테이크스", "폴라리스 스테이크스", "안타레스 스테이크스"], 3],
    ["jewelry", "쥬얼리", ["오팔 스테이크스", "터키석 스테이크스", "라피스 라줄리 스테이크스", "탄자나이트 스테이크스", "다이아몬드 스테이크스"], 3],
  ];

  // distance -> [G1 race names]; built once and shared (via factors.g1ByDistance)
  // with app.js / optimizer.js / conflicts.js so the mapping has one source.
  function buildG1ByDistance(races) {
    const g1ByDistance = {};
    window.UmaState.DISTANCES.forEach((d) => {
      g1ByDistance[d] = races.filter((r) => r.grade === "G1" && r.distance === d).map((r) => r.name);
    });
    return g1ByDistance;
  }

  function buildHiddenFactors(races, g1ByDistance) {
    const poolFactors = HIDDEN_RACE_POOL_FACTORS.map(([id, name, pool, min]) => makeRacePoolFactor(id, name, "hidden", pool, min));

    const distances = window.UmaState.DISTANCES;
    const allDistanceFactor = {
      id: "all_distance",
      name: "모든 거리 제패",
      category: "hidden",
      evaluate(plannedNames) {
        const missingPools = [];
        let have = 0;
        distances.forEach((d) => {
          const pool = g1ByDistance[d];
          const p = poolProgress(pool, 1, plannedNames);
          if (p.satisfied) have += 1;
          else missingPools.push({ pool, min: 1, missing: p.missing, label: d });
        });
        return { satisfied: have === distances.length, have, need: distances.length, missingPools };
      },
    };

    const winStreakFactor = {
      id: "win_streak",
      name: "연전연승",
      category: "hidden",
      needsSlots: true,
      evaluate(plannedNames, slots) {
        let maxStreak = 0;
        let cur = 0;
        (slots || []).forEach((filled) => {
          cur = filled ? cur + 1 : 0;
          maxStreak = Math.max(maxStreak, cur);
        });
        const satisfied = maxStreak >= 2;
        return { satisfied, have: Math.min(maxStreak, 2), need: 2, missingPools: satisfied ? [] : [{ pool: [], min: 2, missing: [], label: "연속 출전 2회 이상 필요" }] };
      },
    };

    return [...poolFactors, allDistanceFactor, winStreakFactor];
  }

  window.UmaFactors = {
    build(races) {
      const g1ByDistance = buildG1ByDistance(races);
      return {
        nickname: NICKNAME_FACTORS,
        g1: buildG1Factors(races),
        hidden: buildHiddenFactors(races, g1ByDistance),
        g1ByDistance,
      };
    },
  };
})();

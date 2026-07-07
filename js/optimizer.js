// Stability score + rotation optimizer.
//
// Score rule (as specified by the user):
//   - each maximal run of consecutive filled calendar slots costs:
//       length 3      -> -2
//       length 4      -> -5
//       length >= 4   -> -5, then an extra -2 per additional race past 4
//                        (5 -> -7, 6 -> -9, 7 -> -11, ...; uncapped, so
//                        extending an already-long run always costs more)
//     EXCEPT: if every slot from the 3rd slot of the run through its end is
//     a target (locked) race, the run's penalty is waived entirely (0).
//   - every filled slot inside 7월 전반 ~ 8월 후반 (any tier) costs -1

(function () {
  const S = window.UmaState;

  function calcStability(state) {
    const filled = S.filledSlotBooleans(state);
    const slots = state.slots;
    const streaks = [];
    let runStart = null;

    const isTargetSlot = (idx) => {
      const entry = state.calendar[slots[idx].key];
      return Boolean(entry && entry.locked);
    };

    for (let i = 0; i <= filled.length; i++) {
      const isFilled = i < filled.length && filled[i];
      if (isFilled && runStart === null) runStart = i;
      if (!isFilled && runStart !== null) {
        const length = i - runStart;
        if (length >= 3) {
          let exempt = true;
          for (let j = runStart + 2; j < i; j++) {
            if (!isTargetSlot(j)) { exempt = false; break; }
          }
          const penalty = exempt ? 0 : (length >= 4 ? -5 - 2 * (length - 4) : -2);
          streaks.push({ startIdx: runStart, endIdx: i - 1, length, penalty, exempt, startLabel: slots[runStart].label, endLabel: slots[i - 1].label });
        }
        runStart = null;
      }
    }

    let summerCount = 0;
    slots.forEach((s, i) => {
      if (s.isSummer && filled[i]) summerCount++;
    });
    const summerPenalty = -summerCount;
    const streakPenalty = streaks.reduce((sum, s) => sum + s.penalty, 0);

    return { total: streakPenalty + summerPenalty, streaks, summerCount, summerPenalty, streakPenalty };
  }

  // Simulates filling `key` and returns the resulting total stability score.
  function scoreIfFilled(state, key) {
    const prev = state.calendar[key];
    state.calendar[key] = prev || { raceName: "__probe__", locked: false };
    const score = calcStability(state).total;
    if (prev) state.calendar[key] = prev;
    else delete state.calendar[key];
    return score;
  }

  // Number of immediately-adjacent calendar slots (prev/next chronologically)
  // that are already filled. Used to break stability-score ties: a slot with
  // fewer filled neighbors is less likely to turn into a costly 3+ run once
  // later passes (more pool picks, G1 fill, manual edits) add more races.
  function countFilledNeighbors(state, key) {
    const idx = state.slotIndex.get(key);
    let count = 0;
    if (idx > 0 && state.calendar[state.slots[idx - 1].key]) count++;
    if (idx < state.slots.length - 1 && state.calendar[state.slots[idx + 1].key]) count++;
    return count;
  }

  // Among a race's valid, currently-empty slot options, pick the one that
  // keeps the stability score highest. Ties (e.g. a recurring race offered
  // in both 클래식 and 시니어 of the same month, neither currently forming a
  // penalized run) are broken toward whichever slot has fewer already-filled
  // neighbors, since that option is less exposed to becoming a 3+ run once
  // later races get added; only if that also ties do we fall back to
  // earliest chronologically.
  function pickBestSlot(state, raceName, extraExcluded) {
    const options = (state.raceSlotOptions.get(raceName) || []).filter((key) => !state.calendar[key] && !(extraExcluded && extraExcluded.has(key)));
    if (options.length === 0) return null;
    let best = null;
    let bestScore = -Infinity;
    let bestNeighborFill = Infinity;
    options.forEach((key) => {
      const score = scoreIfFilled(state, key);
      const neighborFill = countFilledNeighbors(state, key);
      if (score > bestScore || (score === bestScore && neighborFill < bestNeighborFill)) {
        bestScore = score;
        bestNeighborFill = neighborFill;
        best = key;
      }
    });
    return best;
  }

  // Places `raceName` in its best empty slot. Returns whether it ended up
  // planned (already-planned counts as success). Does not warn on failure;
  // callers decide whether a failure to place this particular race is
  // actually a problem (e.g. it's fine if a pool candidate is skipped
  // because the pool's minimum was already met by other candidates).
  // `plannedSet` is the caller's live Set of planned race names; it is kept
  // in sync here so callers don't rebuild it on every iteration.
  function tryAddRaceBestSlot(state, raceName, plannedSet) {
    if (plannedSet.has(raceName)) return true;
    const key = pickBestSlot(state, raceName);
    if (!key) return false;
    state.calendar[key] = { raceName, locked: false };
    plannedSet.add(raceName);
    return true;
  }

  function addRaceBestSlot(state, raceName, plannedSet, warnings) {
    const added = tryAddRaceBestSlot(state, raceName, plannedSet);
    if (!added) warnings.push(`"${raceName}" 레이스를 배치할 빈 슬롯을 찾지 못했습니다.`);
    return added;
  }

  function clearNonLocked(state) {
    Object.keys(state.calendar).forEach((key) => {
      if (!state.calendar[key].locked) delete state.calendar[key];
    });
  }

  function filteredCategories(state, race) {
    return [race.terrain, race.distance].filter((cat) => !state.filters[cat]);
  }

  function warnIfFiltered(state, raceName, warnings) {
    const race = S.raceByName(state, raceName);
    if (!race) return;
    const categories = filteredCategories(state, race);
    if (categories.length) {
      warnings.push(`목표로 선택한 "${raceName}"은(는) 현재 적성 필터로 제외된 카테고리(${categories.join("/")})에 속합니다.`);
    }
  }

  function isRaceFiltered(state, raceName) {
    const race = S.raceByName(state, raceName);
    return race ? filteredCategories(state, race).length > 0 : false;
  }

  // For a flexible (any-of-these-will-do) requirement, try non-filtered
  // races first and only fall back to filtered-out ones if there's no
  // other way to satisfy the requirement.
  function preferAllowed(state, names) {
    const allowed = names.filter((n) => !isRaceFiltered(state, n));
    const rest = names.filter((n) => isRaceFiltered(state, n));
    return [...allowed, ...rest];
  }

  // Picks whichever of `names` currently has the fewest empty valid slots
  // (and at least one). A race pinned to a single possible slot (e.g. a
  // once-a-career race) needs to claim it before a race that can go in
  // either of two tiers commits to a slot next to it — otherwise the
  // flexible race's "this looks isolated" placement can get boxed in later
  // by the rigid race landing right beside it, turning into a costly 3+ run
  // that a same-score tie-break couldn't have foreseen.
  function pickMostConstrained(state, names) {
    let pick = null;
    let pickOptionCount = Infinity;
    names.forEach((n) => {
      const optionCount = (state.raceSlotOptions.get(n) || []).filter((k) => !state.calendar[k]).length;
      if (optionCount > 0 && optionCount < pickOptionCount) {
        pickOptionCount = optionCount;
        pick = n;
      }
    });
    return pick;
  }

  // Ensures at least one run of exactly length 2 exists, at zero extra
  // stability cost when possible (a length-2 run is free; only length>=3 is
  // penalized), by pairing an unused race next to an already-filled slot.
  function ensureWinStreak(state, plannedSet, warnings) {
    const filled = S.filledSlotBooleans(state);
    for (let i = 0; i < filled.length; i++) {
      if (!filled[i]) continue;
      const neighbors = [i - 1, i + 1];
      for (const n of neighbors) {
        if (n < 0 || n >= filled.length || filled[n]) continue;
        const beyond = n < i ? n - 1 : n + 1;
        if (beyond >= 0 && beyond < filled.length && filled[beyond]) continue; // would create a length-3 run
        const key = state.slots[n].key;
        const candidate = state.races.find((r) => (state.raceSlotOptions.get(r.name) || []).includes(key) && !plannedSet.has(r.name));
        if (candidate) {
          state.calendar[key] = { raceName: candidate.name, locked: false };
          plannedSet.add(candidate.name);
          return true;
        }
      }
    }
    warnings.push("연전연승(연속 출전 2회) 조건을 만족할 빈 슬롯을 찾지 못했습니다.");
    return false;
  }

  function optimizeRotation(state, factors, selectedFactorIds) {
    const warnings = [];
    clearNonLocked(state);

    const selected = [];
    ["nickname", "g1", "hidden"].forEach((cat) => {
      factors[cat].forEach((f) => {
        if (selectedFactorIds.has(f.id)) selected.push(f);
      });
    });

    // Live Set of planned race names, kept in sync by tryAddRaceBestSlot /
    // ensureWinStreak so it's built once instead of per loop iteration.
    const planned = S.plannedRaceNames(state);

    selected.forEach((factor) => {
      if (factor.requiredAll) {
        factor.requiredAll.forEach((raceName) => {
          warnIfFiltered(state, raceName, warnings);
          addRaceBestSlot(state, raceName, planned, warnings);
        });
        factor.orGroups.forEach((pool) => {
          if (pool.some((n) => planned.has(n))) return;
          const pick = preferAllowed(state, pool).find((n) => (state.raceSlotOptions.get(n) || []).some((k) => !state.calendar[k]));
          if (pick) {
            warnIfFiltered(state, pick, warnings);
            addRaceBestSlot(state, pick, planned, warnings);
          } else {
            warnings.push(`"${factor.name}" 조건 중 [${pool.join(", ")}] 중 하나를 배치하지 못했습니다.`);
          }
        });
      } else if (factor.pool && factor.min) {
        let have = factor.pool.filter((n) => planned.has(n)).length;
        const allowed = factor.pool.filter((n) => !isRaceFiltered(state, n));
        const rest = factor.pool.filter((n) => isRaceFiltered(state, n));
        [allowed, rest].forEach((group) => {
          while (have < factor.min) {
            const pick = pickMostConstrained(state, group.filter((n) => !planned.has(n)));
            if (!pick) break;
            warnIfFiltered(state, pick, warnings);
            if (tryAddRaceBestSlot(state, pick, planned)) have++;
            else break;
          }
        });
        if (have < factor.min) {
          warnings.push(`"${factor.name}" 조건(${factor.min}개 필요)을 다 채우지 못했습니다. (${have}/${factor.min})`);
        }
      } else if (factor.id === "all_distance") {
        S.DISTANCES.forEach((d) => {
          const g1sOfDistance = factors.g1ByDistance[d];
          if (g1sOfDistance.some((n) => planned.has(n))) return;
          const pick = preferAllowed(state, g1sOfDistance).find((n) => (state.raceSlotOptions.get(n) || []).some((k) => !state.calendar[k]));
          if (pick) addRaceBestSlot(state, pick, planned, warnings);
          else warnings.push(`모든 거리 제패: ${d} G1 레이스를 배치하지 못했습니다.`);
        });
      } else if (factor.id === "win_streak") {
        ensureWinStreak(state, planned, warnings);
      }
    });

    return { warnings };
  }

  // Greedily fills as many still-unplanned, non-filtered G1 races as possible
  // into empty slots, never letting the stability score drop below its value
  // at the moment this is called. Repeats passes until nothing more fits,
  // since each addition can change which slots are best for the remaining
  // candidates.
  function fillG1MaxStable(state) {
    const floor = calcStability(state).total;
    const planned = S.plannedRaceNames(state); // kept in sync on each placement
    let addedCount = 0;
    let addedAny = true;

    while (addedAny) {
      addedAny = false;
      const candidates = state.races.filter(
        (r) => r.grade === "G1" && !planned.has(r.name) && !isRaceFiltered(state, r.name)
      );

      candidates.forEach((race) => {
        const options = (state.raceSlotOptions.get(race.name) || []).filter((key) => !state.calendar[key]);
        if (options.length === 0) return;

        let best = null;
        let bestScore = -Infinity;
        options.forEach((key) => {
          const score = scoreIfFilled(state, key);
          if (score >= floor && score > bestScore) {
            bestScore = score;
            best = key;
          }
        });

        if (best) {
          state.calendar[best] = { raceName: race.name, locked: false };
          planned.add(race.name);
          addedAny = true;
          addedCount++;
        }
      });
    }

    return { addedCount };
  }

  window.UmaOptimizer = { calcStability, optimizeRotation, fillG1MaxStable };
})();

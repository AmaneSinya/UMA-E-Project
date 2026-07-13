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
    state.calendar[key] = { raceName, locked: false, source: "factor" };
    plannedSet.add(raceName);
    return true;
  }

  function addRaceBestSlot(state, raceName, plannedSet, warnings) {
    const added = tryAddRaceBestSlot(state, raceName, plannedSet);
    if (!added) warnings.push(`"${raceName}" 레이스를 배치할 빈 슬롯을 찾지 못했습니다.`);
    return added;
  }

  // Only clears entries this optimizer placed to satisfy a selected target
  // factor ("source: factor"). Manual race-picker picks and G1-max-fill
  // additions are left alone, so re-running the optimizer (e.g. after
  // toggling factor checkboxes, or after a G1-max-fill pass) recomputes just
  // the factor-driven part instead of wiping the whole non-locked calendar.
  function clearFactorPlaced(state) {
    Object.keys(state.calendar).forEach((key) => {
      const entry = state.calendar[key];
      if (!entry.locked && entry.source === "factor") delete state.calendar[key];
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

  // Runs every still-open "pick N of these races" requirement together
  // (across every selected factor at once, not one factor at a time).
  // At each step, every remaining candidate (from every task) is scored by
  // the best stability it could still achieve if committed right now; we
  // always commit whichever candidate has the highest such score, breaking
  // ties toward the candidate with fewer open slots left.
  //
  // Picking by least-damage-first (instead of by open-slot count alone)
  // matters because two different tasks can compete for the very same
  // slots: e.g. a required G1 and a hidden-factor pool race both only fit
  // in this month's two tiers. If the G1 claims one of the two, the pool
  // race's only remaining option can turn from "looks isolated" into "sits
  // in a 3+ race run" — that only shows up in its *score*, not its open-slot
  // count, so a flexible-but-safe alternative for the same pool requirement
  // (still scoring 0) has to be able to win over forcing the now-costly one.
  // When every open candidate is still cost-free (the common case), this
  // reduces to the fewest-open-slots tiebreak, so a race pinned to one slot
  // still claims it before a flexible one commits to a spot beside it.
  //
  // Runs in two rounds: non-filtered (aptitude-allowed) candidates first,
  // then filtered ones, so aptitude preference still wins whenever a
  // non-filtered candidate can satisfy a task.
  function fillChoiceTasks(state, tasks, plannedSet, warnings) {
    [false, true].forEach((allowFiltered) => {
      let progressed = true;
      while (progressed) {
        progressed = false;
        let pick = null;
        let pickTask = null;
        let pickScore = -Infinity;
        let pickOptionCount = Infinity;
        tasks.forEach((task) => {
          if (task.remaining <= 0) return;
          task.candidates.forEach((n) => {
            if (plannedSet.has(n)) return;
            if (!allowFiltered && isRaceFiltered(state, n)) return;
            const options = (state.raceSlotOptions.get(n) || []).filter((k) => !state.calendar[k]);
            if (options.length === 0) return;
            let bestScore = -Infinity;
            options.forEach((k) => {
              const score = scoreIfFilled(state, k);
              if (score > bestScore) bestScore = score;
            });
            if (bestScore > pickScore || (bestScore === pickScore && options.length < pickOptionCount)) {
              pickScore = bestScore;
              pickOptionCount = options.length;
              pick = n;
              pickTask = task;
            }
          });
        });
        if (!pick) continue;
        warnIfFiltered(state, pick, warnings);
        if (tryAddRaceBestSlot(state, pick, plannedSet)) {
          pickTask.remaining -= 1;
          progressed = true;
        }
      }
    });

    tasks.forEach((task) => {
      if (task.remaining > 0) warnings.push(task.warning(task.remaining));
    });
  }

  // Ensures at least one run of exactly length 2 exists, at zero extra
  // stability cost when possible (a length-2 run is free; only length>=3 is
  // penalized), by pairing an unused race next to an already-filled slot.
  function ensureWinStreak(state, plannedSet, warnings) {
    const filled = S.filledSlotBooleans(state);

    // Two passes, same convention as fillChoiceTasks: prefer an aptitude-
    // allowed candidate first, and only fall back to a filtered one (with a
    // warning) if no slot has a non-filtered option at all.
    const findCandidate = (allowFiltered) => {
      for (let i = 0; i < filled.length; i++) {
        if (!filled[i]) continue;
        const neighbors = [i - 1, i + 1];
        for (const n of neighbors) {
          if (n < 0 || n >= filled.length || filled[n]) continue;
          const beyond = n < i ? n - 1 : n + 1;
          if (beyond >= 0 && beyond < filled.length && filled[beyond]) continue; // would create a length-3 run
          const key = state.slots[n].key;
          const candidate = state.races.find(
            (r) =>
              (state.raceSlotOptions.get(r.name) || []).includes(key) &&
              !plannedSet.has(r.name) &&
              (allowFiltered || !isRaceFiltered(state, r.name))
          );
          if (candidate) return { key, candidate };
        }
      }
      return null;
    };

    const found = findCandidate(false) || findCandidate(true);
    if (found) {
      warnIfFiltered(state, found.candidate.name, warnings);
      state.calendar[found.key] = { raceName: found.candidate.name, locked: false, source: "factor" };
      plannedSet.add(found.candidate.name);
      return true;
    }
    warnings.push("연전연승(연속 출전 2회) 조건을 만족할 빈 슬롯을 찾지 못했습니다.");
    return false;
  }

  function optimizeRotation(state, factors, selectedFactorIds) {
    const warnings = [];
    clearFactorPlaced(state);

    const selected = [];
    ["nickname", "g1", "hidden"].forEach((cat) => {
      factors[cat].forEach((f) => {
        if (selectedFactorIds.has(f.id)) selected.push(f);
      });
    });

    // Live Set of planned race names, kept in sync by tryAddRaceBestSlot /
    // ensureWinStreak so it's built once instead of per loop iteration.
    const planned = S.plannedRaceNames(state);
    let winStreakFactor = null;

    // requiredAll entries (crown factors) are not a choice, so place them
    // immediately; everything else that involves picking N-of-a-set becomes
    // a task and is resolved together, below, across every selected factor
    // at once (see fillChoiceTasks).
    const tasks = [];
    selected.forEach((factor) => {
      if (factor.requiredAll) {
        factor.requiredAll.forEach((raceName) => {
          warnIfFiltered(state, raceName, warnings);
          addRaceBestSlot(state, raceName, planned, warnings);
        });
        factor.orGroups.forEach((pool) => {
          tasks.push({
            candidates: pool,
            remaining: pool.some((n) => planned.has(n)) ? 0 : 1,
            warning: () => `"${factor.name}" 조건 중 [${pool.join(", ")}] 중 하나를 배치하지 못했습니다.`,
          });
        });
      } else if (factor.pool && factor.min) {
        const have = factor.pool.filter((n) => planned.has(n)).length;
        tasks.push({
          candidates: factor.pool,
          remaining: Math.max(0, factor.min - have),
          warning: (remaining) => `"${factor.name}" 조건(${factor.min}개 필요)을 다 채우지 못했습니다. (${factor.min - remaining}/${factor.min})`,
        });
      } else if (factor.id === "all_distance") {
        S.DISTANCES.forEach((d) => {
          const g1sOfDistance = factors.g1ByDistance[d];
          tasks.push({
            candidates: g1sOfDistance,
            remaining: g1sOfDistance.some((n) => planned.has(n)) ? 0 : 1,
            warning: () => `모든 거리 제패: ${d} G1 레이스를 배치하지 못했습니다.`,
          });
        });
      } else if (factor.id === "win_streak") {
        winStreakFactor = factor;
      }
    });

    fillChoiceTasks(state, tasks, planned, warnings);

    // Opportunistic and slot-shape-dependent (needs an actual adjacent empty
    // slot next to something already filled), so it runs last, after every
    // other factor has claimed its races.
    if (winStreakFactor) ensureWinStreak(state, planned, warnings);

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
          state.calendar[best] = { raceName: race.name, locked: false, source: "g1fill" };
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

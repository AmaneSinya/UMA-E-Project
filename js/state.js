// Calendar slot model + application state (no rendering here).

(function () {
  const TIERS = ["주니어", "클래식", "시니어"];
  const HALVES = ["상반기", "하반기"];
  const TERRAINS = ["잔디", "더트"];
  const DISTANCES = ["단거리", "마일", "중거리", "장거리"];
  const FILTER_KEYS = [...TERRAINS, ...DISTANCES];
  const SUMMER_MONTHS_HALVES = new Set(["7-상반기", "7-하반기", "8-상반기", "8-하반기"]);

  function slotKey(tier, month, half) {
    return `${tier}_${month}_${half}`;
  }

  // Builds the 3(tier) x 12(month) x 2(half) = 72 slots in chronological order.
  function generateSlots() {
    const slots = [];
    TIERS.forEach((tier) => {
      for (let month = 1; month <= 12; month++) {
        HALVES.forEach((half) => {
          slots.push({
            key: slotKey(tier, month, half),
            tier,
            month,
            half,
            label: `${tier} ${month}월 ${half === "상반기" ? "전반" : "후반"}`,
            isSummer: SUMMER_MONTHS_HALVES.has(`${month}-${half}`),
          });
        });
      }
    });
    return slots;
  }

  // "시니어 3월 하반기" -> { tier: "시니어", month: 3, half: "하반기" }
  function parseTiming(str) {
    const m = str.match(/^(주니어|클래식|시니어)\s+(\d+)월\s+(상반기|하반기)$/);
    if (!m) return null;
    return { tier: m[1], month: Number(m[2]), half: m[3] };
  }

  function createState(characters, races) {
    const slots = generateSlots();
    const slotIndex = new Map(slots.map((s, i) => [s.key, i]));

    // race name -> list of slot keys it can occupy (a recurring race can span
    // multiple tiers, e.g. ["클래식 9월 하반기", "시니어 9월 하반기"])
    const raceSlotOptions = new Map();
    races.forEach((r) => {
      const keys = [];
      r.timing.forEach((t) => {
        const parsed = parseTiming(t);
        if (parsed) keys.push(slotKey(parsed.tier, parsed.month, parsed.half));
      });
      raceSlotOptions.set(r.name, keys);
    });

    const state = {
      characters,
      races,
      slots,
      slotIndex,
      raceSlotOptions,
      raceIndex: new Map(races.map((r) => [r.name, r])),
      charIndex: new Map(characters.map((c) => [c.char_id, c])),
      selectedCharId: null,
      filters: Object.fromEntries(FILTER_KEYS.map((k) => [k, false])),
      // calendar[slotKey] = { raceName, locked, goalIndex? } | undefined
      calendar: {},
      // goalChoices[goalIndex] = option index into a selectable goal's array
      // (absent = 0, the in-game default)
      goalChoices: {},
      targetFactorSelections: new Set(),
    };

    return state;
  }

  function getCharacter(state, charId) {
    return state.charIndex.get(charId) || null;
  }

  function raceByName(state, name) {
    return state.raceIndex.get(name) || null;
  }

  // Auto-toggle a filter ON when the matching aptitude is B or above, since
  // an active filter now means "keep this category" (shown/selected).
  function autoFilterDefaults(aptitude) {
    const grades = "SAB"; // B and above (aptitude scale: S A B C D E F G)
    const result = {};
    FILTER_KEYS.forEach((key) => {
      const grade = aptitude[key];
      result[key] = grade ? grades.includes(grade) : false;
    });
    return result;
  }

  // A target_races entry is either a race-name string (fixed goal) or an
  // array of race-name options (selectable goal, index 0 = in-game default).
  function goalOptions(goal) {
    return Array.isArray(goal) ? goal : [goal];
  }

  function goalRaceName(state, goal, goalIndex) {
    const options = goalOptions(goal);
    const pick = state.goalChoices[goalIndex];
    return options[pick >= 1 && pick < options.length ? pick : 0];
  }

  // Places each target race at the earliest matching slot, walking the
  // calendar in chronological order so recurring race names (available at
  // multiple tiers) resolve to the correct career stage. Goals take
  // precedence: a manual entry sitting on the needed slot is evicted (can
  // only happen when a goal choice changes after manual placements).
  function autoAssignTargetRaces(state, character) {
    Object.keys(state.calendar).forEach((key) => {
      if (state.calendar[key] && state.calendar[key].locked) delete state.calendar[key];
    });

    let cursor = 0;
    character.target_races.forEach((goal, goalIndex) => {
      const raceName = goalRaceName(state, goal, goalIndex);
      const options = (state.raceSlotOptions.get(raceName) || [])
        .map((key) => state.slotIndex.get(key))
        .filter((idx) => idx !== undefined)
        .sort((a, b) => a - b);
      const chosenIdx = options.find((idx) => {
        const existing = state.calendar[state.slots[idx].key];
        return idx >= cursor && (!existing || !existing.locked);
      });
      if (chosenIdx === undefined) return; // no free matching slot found
      const key = state.slots[chosenIdx].key;
      state.calendar[key] = { raceName, locked: true, goalIndex };
      cursor = chosenIdx + 1;
    });
  }

  // Switches a selectable goal to another of its options and re-places all
  // goal races. Returns false for invalid indices or non-selectable goals.
  function setGoalChoice(state, goalIndex, optionIndex) {
    const character = getCharacter(state, state.selectedCharId);
    if (!character) return false;
    const goal = character.target_races[goalIndex];
    if (!Array.isArray(goal)) return false;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= goal.length) return false;
    if (optionIndex === 0) delete state.goalChoices[goalIndex];
    else state.goalChoices[goalIndex] = optionIndex;
    autoAssignTargetRaces(state, character);
    return true;
  }

  function selectCharacter(state, charId) {
    const character = getCharacter(state, charId);
    if (!character) return;
    state.selectedCharId = charId;
    state.calendar = {};
    state.goalChoices = {};
    state.filters = autoFilterDefaults(character.aptitude);
    autoAssignTargetRaces(state, character);
  }

  function setManualSlot(state, key, raceName) {
    const existing = state.calendar[key];
    if (existing && existing.locked) return false; // target race slots are fixed
    if (raceName === null) {
      delete state.calendar[key];
    } else {
      state.calendar[key] = { raceName, locked: false, source: "manual" };
    }
    return true;
  }

  function toggleFilter(state, filterKey) {
    if (filterKey in state.filters) state.filters[filterKey] = !state.filters[filterKey];
  }

  function plannedRaceNames(state) {
    return new Set(Object.values(state.calendar).map((c) => c.raceName));
  }

  function filledSlotBooleans(state) {
    return state.slots.map((s) => Boolean(state.calendar[s.key]));
  }

  window.UmaState = {
    TIERS,
    HALVES,
    TERRAINS,
    DISTANCES,
    FILTER_KEYS,
    createState,
    getCharacter,
    raceByName,
    autoFilterDefaults,
    autoAssignTargetRaces,
    goalOptions,
    setGoalChoice,
    selectCharacter,
    setManualSlot,
    toggleFilter,
    plannedRaceNames,
    filledSlotBooleans,
    parseTiming,
    slotKey,
  };
})();

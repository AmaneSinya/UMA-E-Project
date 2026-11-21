// Calendar slot model + application state (no rendering here).

(function () {
  const TIERS = ["주니어", "클래식", "시니어"];
  const HALVES = ["상반기", "하반기"];
  const TERRAINS = ["잔디", "더트"];
  const DISTANCES = ["단거리", "마일", "중거리", "장거리"];
  const FILTER_KEYS = [...TERRAINS, ...DISTANCES];
  const SUMMER_MONTHS_HALVES = new Set(["7-상반기", "7-하반기", "8-상반기", "8-하반기"]);

  // Story turns unavailable for racing in the character-objective calendar
  // simulated here (not global track closures). Numbers are 1-based career turns.
  const STORY_RACE_BLOCKS = new Map([
    [1044, [36]], // Sweep Tosho: fixed story
    [1062, [70]], // Matikanetannhauser: senior Japan Cup canceled
    [1065, [66]], // Daitaku Helios: fixed story
    [1078, [44]], // Yamanin Zephyr: fixed story
    [1079, [54]], // Furioso: senior Diolite Kinen canceled
    [1084, [35, 36]], // Tanino Gimlet: fixed story
    [1090, [46]], // Verxina: Classic only: post-Shuka Sho story blocks late-Nov racing
    [1093, [42]], // K.S. Miracle: classic Sprinters Stakes canceled
    [1103, [31, 48]], // Royce and Royce: fixed story
    [1104, [46]], // Katsuragi Ace: fixed story
    [1109, [36]], // Rhein Kraft: a fixed story event disables racing
    [1114, [46]], // Buena Vista: Classic only: post-Shuka Sho story blocks late-Nov racing
    [1115, [29, 30, 67]], // Orfevre: fixed story
    [1117, [48]], // Win Variation: after clearing the Classic Japan Cup goal
    [1124, [24]], // Bubble Gum Fellow: after clearing the Asahi Hai FS goal
    [1129, [23]], // Almond Eye: fixed story
    [1130, [46]], // Lucky Lilac: fixed story
    [1133, [36, 48]], // Chrono Genesis: fixed story
    [1134, [31]], // Curren Bouquetdor: fixed story
  ]);

  // The planner can preview all routes, but not every route is selected
  // manually in the game; some depend on race results or a random draw.
  function goalChoiceHint(character) {
    switch (Math.floor((character?.char_id ?? 0) / 100)) {
      case 1056: return "게임에서는 무작위로 결정됩니다. 여기서는 편성만 미리 볼 수 있습니다.";
      case 1031:
      case 1032:
      case 1081: return "게임에서는 육성 조건에 따라 결정됩니다. 여기서는 편성만 미리 볼 수 있습니다.";
      default: return "";
    }
  }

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
      allRaceSlotOptions: raceSlotOptions,
      raceSlotOptions,
      blockedSlots: new Set(),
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

  // Fuji Kiseki chooses a spring route once; the autumn goal follows it.
  // Keep the primary array order unchanged for existing shared links.
  const FUJI_KISEKI_CARD_IDS = new Set([100501, 100502, 100503]);
  const FUJI_SPRING_GOAL = 4;
  const FUJI_AUTUMN_GOAL = 5;
  const FUJI_AUTUMN_BY_SPRING = new Map([
    ["NHK 마일컵", "마일 챔피언십"],
    ["도쿄 우준 (일본 더비)", "국화상"],
  ]);

  function isFujiAutumnGoal(character, goalIndex) {
    return FUJI_KISEKI_CARD_IDS.has(character.char_id) && goalIndex === FUJI_AUTUMN_GOAL;
  }

  function selectableGoalOptions(character, goalIndex) {
    if (!character || isFujiAutumnGoal(character, goalIndex)) return [];
    const goal = character.target_races[goalIndex];
    return Array.isArray(goal) ? goal : [];
  }

  function choiceRaceName(state, goal, goalIndex) {
    const options = goalOptions(goal);
    const pick = state.goalChoices[goalIndex];
    return options[pick >= 1 && pick < options.length ? pick : 0];
  }

  function goalRaceName(state, character, goal, goalIndex) {
    if (isFujiAutumnGoal(character, goalIndex)) {
      const spring = choiceRaceName(state, character.target_races[FUJI_SPRING_GOAL], FUJI_SPRING_GOAL);
      return FUJI_AUTUMN_BY_SPRING.get(spring) || goalOptions(goal)[0];
    }
    return choiceRaceName(state, goal, goalIndex);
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
      const raceName = goalRaceName(state, character, goal, goalIndex);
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
    const options = selectableGoalOptions(character, goalIndex);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options.length) return false;
    if (optionIndex === 0) delete state.goalChoices[goalIndex];
    else state.goalChoices[goalIndex] = optionIndex;
    autoAssignTargetRaces(state, character);
    return true;
  }

  function isRaceSlotAllowed(state, key, raceName) {
    return state.slotIndex.has(key) && (state.raceSlotOptions.get(raceName) || []).includes(key);
  }

  function selectCharacter(state, charId) {
    const character = getCharacter(state, charId);
    if (!character) return;
    state.selectedCharId = charId;
    const baseId = Math.floor(charId / 100);
    state.blockedSlots = new Set((STORY_RACE_BLOCKS.get(baseId) || []).map((t) => state.slots[t - 1].key));
    state.raceSlotOptions = state.blockedSlots.size
      ? new Map([...state.allRaceSlotOptions].map(([name, keys]) =>
          [name, keys.filter((key) => !state.blockedSlots.has(key))]))
      : state.allRaceSlotOptions;
    state.calendar = {};
    state.goalChoices = {};
    state.filters = autoFilterDefaults(character.aptitude);
    autoAssignTargetRaces(state, character);
  }

  function setManualSlot(state, key, raceName) {
    if (!state.slotIndex.has(key) || state.blockedSlots.has(key)) return false;
    if (raceName !== null && !isRaceSlotAllowed(state, key, raceName)) return false;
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
    selectableGoalOptions,
    goalChoiceHint,
    setGoalChoice,
    selectCharacter,
    isRaceSlotAllowed,
    setManualSlot,
    toggleFilter,
    plannedRaceNames,
    filledSlotBooleans,
    parseTiming,
    slotKey,
  };
})();

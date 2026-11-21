(function () {
  const S = window.UmaState;
  const O = window.UmaOptimizer;

  const state = S.createState(window.UMA_CHARACTERS, window.UMA_RACES);
  const factors = window.UmaFactors.build(window.UMA_RACES);
  let activeTier = S.TIERS[0];
  let lastWarnings = [];

  // slot key -> race names that could be scheduled there
  const slotToRaces = new Map();
  state.races.forEach((r) => {
    (state.raceSlotOptions.get(r.name) || []).forEach((key) => {
      if (!slotToRaces.has(key)) slotToRaces.set(key, []);
      slotToRaces.get(key).push(r.name);
    });
  });

  const el = {
    charaCardTrigger: document.getElementById("chara-card-trigger"),
    charaIcon: document.getElementById("chara-icon"),
    charaName: document.getElementById("chara-name"),
    gallery: document.getElementById("character-gallery"),
    galleryGrid: document.getElementById("gallery-grid"),
    gallerySearch: document.getElementById("gallery-search"),
    galleryClose: document.getElementById("gallery-close"),
    terrainRow: document.getElementById("aptitude-terrain-row"),
    distanceRow: document.getElementById("aptitude-distance-row"),
    styleRow: document.getElementById("aptitude-style-row"),
    filterToggles: document.getElementById("filter-toggles"),
    tierTabs: document.getElementById("tier-tabs"),
    calendarGrid: document.getElementById("calendar-grid"),
    calendarExpandBtn: document.getElementById("calendar-expand-btn"),
    calendarExpandOverlay: document.getElementById("calendar-expand-overlay"),
    calendarExpandGrid: document.getElementById("calendar-expand-grid"),
    calendarExpandClose: document.getElementById("calendar-expand-close"),
    racePicker: document.getElementById("race-picker"),
    racePickerTitle: document.getElementById("race-picker-title"),
    racePickerGrid: document.getElementById("race-picker-grid"),
    racePickerClose: document.getElementById("race-picker-close"),
    factorsNickname: document.getElementById("factors-nickname"),
    factorsG1: document.getElementById("factors-g1"),
    factorsHidden: document.getElementById("factors-hidden"),
    resultText: document.getElementById("result-text"),
    warningText: document.getElementById("warning-text"),
    optimizeBtn: document.getElementById("optimize-btn"),
    fillG1Btn: document.getElementById("fill-g1-btn"),
    copyLinkBtn: document.getElementById("copy-link-btn"),
  };

  function gradeCell(grade) {
    const td = document.createElement("td");
    td.textContent = grade || "-";
    if (grade) td.className = `grade-${grade}`;
    return td;
  }

  function renderGallery(filterText) {
    const query = (filterText || "").trim().toLowerCase();
    el.galleryGrid.innerHTML = "";
    state.characters
      .filter((c) => !query || c.name.toLowerCase().includes(query))
      .forEach((c) => {
        const tile = document.createElement("button");
        tile.type = "button";
        tile.className = "gallery-tile" + (c.char_id === state.selectedCharId ? " current" : "");
        const img = document.createElement("img");
        img.src = `../assets/icons/${c.char_id}.webp`;
        img.loading = "lazy";
        img.decoding = "async";
        img.alt = c.name;
        tile.appendChild(img);
        const name = document.createElement("div");
        name.className = "gallery-tile-name";
        name.textContent = c.name;
        tile.appendChild(name);
        tile.addEventListener("click", () => {
          S.selectCharacter(state, c.char_id);
          state.targetFactorSelections.clear();
          lastWarnings = [];
          closeGallery();
          renderAll();
        });
        el.galleryGrid.appendChild(tile);
      });
  }

  function openGallery() {
    el.gallerySearch.value = "";
    renderGallery("");
    el.gallery.classList.remove("hidden");
    el.gallerySearch.focus();
  }

  function closeGallery() {
    el.gallery.classList.add("hidden");
  }

  function renderCharacterPanel() {
    const character = S.getCharacter(state, state.selectedCharId);
    if (!character) return;
    el.charaIcon.src = `../assets/icons/${character.char_id}.webp`;
    el.charaName.textContent = character.name;

    el.terrainRow.innerHTML = "";
    ["잔디", "더트"].forEach((k) => el.terrainRow.appendChild(gradeCell(character.aptitude[k])));

    el.distanceRow.innerHTML = "";
    ["단거리", "마일", "중거리", "장거리"].forEach((k) => el.distanceRow.appendChild(gradeCell(character.aptitude[k])));

    el.styleRow.innerHTML = "";
    ["도주", "선행", "선입", "추입"].forEach((k) => el.styleRow.appendChild(gradeCell(character.aptitude[k])));

    el.filterToggles.innerHTML = "";
    S.FILTER_KEYS.forEach((key) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "filter-toggle" + (state.filters[key] ? " active" : "");
      btn.textContent = key;
      btn.addEventListener("click", () => {
        S.toggleFilter(state, key);
        renderCharacterPanel();
        renderFactors();
      });
      el.filterToggles.appendChild(btn);
    });
  }

  function raceThumbSrc(raceName) {
    const race = S.raceByName(state, raceName);
    if (!race) return null;
    return `../assets/race_thumb/thum_race_rt_000_${race.race_id}_00.webp`;
  }

  // Returns an <img> for the thumbnail, or a text fallback div when there is
  // no source at all. The error listener covers only the "path exists but
  // file is missing" case, swapping the image out for the same fallback.
  function thumbOrFallback(src, altText, imgClass, fallbackClass) {
    const makeFallback = () => {
      const fallback = document.createElement("div");
      fallback.className = fallbackClass;
      fallback.textContent = altText;
      return fallback;
    };
    if (!src) return makeFallback();
    const img = document.createElement("img");
    if (imgClass) img.className = imgClass;
    img.src = src;
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = altText;
    img.addEventListener("error", () => img.replaceWith(makeFallback()));
    return img;
  }

  function closeRacePicker() {
    el.racePicker.classList.add("hidden");
    el.racePickerGrid.innerHTML = "";
  }

  function openRacePicker(slot) {
    if (state.blockedSlots.has(slot.key)) return;
    el.racePickerTitle.textContent = slot.label;
    el.racePickerGrid.innerHTML = "";
    const current = state.calendar[slot.key];
    const planned = S.plannedRaceNames(state);

    if (current) {
      const clearTile = document.createElement("button");
      clearTile.type = "button";
      clearTile.className = "race-picker-tile clear-tile";
      clearTile.textContent = "✕ 비우기";
      clearTile.addEventListener("click", () => {
        S.setManualSlot(state, slot.key, null);
        closeRacePicker();
        renderAll();
      });
      el.racePickerGrid.appendChild(clearTile);
    }

    const options = (slotToRaces.get(slot.key) || [])
      .filter((name) => S.isRaceSlotAllowed(state, slot.key, name)).sort();
    options.forEach((name) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "race-picker-tile" + (current && current.raceName === name ? " current" : "");

      tile.appendChild(thumbOrFallback(raceThumbSrc(name), name, "", "race-picker-tile-fallback"));

      if (planned.has(name) && (!current || current.raceName !== name)) {
        const tag = document.createElement("div");
        tag.className = "race-picker-tile-tag";
        tag.textContent = "이미 선택됨";
        tile.appendChild(tag);
      }

      tile.addEventListener("click", () => {
        S.setManualSlot(state, slot.key, name);
        closeRacePicker();
        renderAll();
      });
      el.racePickerGrid.appendChild(tile);
    });

    el.racePicker.classList.remove("hidden");
  }

  // labelText === "" suppresses the label overlay (used in the expanded
  // view, where a separate row label already identifies month/half).
  function buildSlotElement(slot, labelText) {
    const entry = state.calendar[slot.key];
    // Locked (goal) slots are not interactive, so they stay as plain divs;
    // clickable slots become buttons for keyboard access.
    const isBlocked = state.blockedSlots.has(slot.key);
    const isLocked = isBlocked || !!(entry && entry.locked);
    const div = document.createElement(isLocked ? "div" : "button");
    if (!isLocked) div.type = "button";
    div.className = "calendar-slot";
    if (slot.isSummer) div.className += " summer";
    if (entry) div.className += entry.locked ? " locked filled" : " filled";

    if (isBlocked) {
      div.className += " locked";
      div.title = "육성 스토리 진행으로 레이스 출전 불가";
      const badge = document.createElement("div");
      badge.className = "slot-badge";
      badge.textContent = "출전 불가";
      div.appendChild(badge);
    } else if (entry) {
      if (entry.locked) {
        const badge = document.createElement("div");
        badge.className = "slot-badge";
        badge.textContent = "목표";
        div.appendChild(badge);

        // Selectable goal (in-game choice of races): offer a swap button that
        // cycles through the options and re-places the goal races.
        const character = S.getCharacter(state, state.selectedCharId);
        const goal = S.selectableGoalOptions(character, entry.goalIndex);
        if (goal.length > 1) {
          const current = state.goalChoices[entry.goalIndex] || 0;
          const next = (current + 1) % goal.length;
          const swap = document.createElement("button");
          swap.type = "button";
          swap.className = "slot-choice-btn";
          swap.textContent = "⇄";
          const hint = S.goalChoiceHint(character);
          swap.title = hint
            ? `${hint}\n다음 편성 보기 → ${goal[next]}`
            : `선택형 목표 (${goal.join(" / ")})\n클릭하여 변경 → ${goal[next]}`;
          swap.setAttribute("aria-label", hint
            ? `${hint} 다음 편성: ${goal[next]}`
            : `목표 레이스 변경: ${goal[next]}(으)로 전환`);
          swap.addEventListener("click", (e) => {
            e.stopPropagation();
            S.setGoalChoice(state, entry.goalIndex, next);
            renderAll();
          });
          div.appendChild(swap);
        }
      }
      div.appendChild(thumbOrFallback(raceThumbSrc(entry.raceName), entry.raceName, "slot-thumb", "slot-thumb-fallback"));
    } else {
      const plus = document.createElement("div");
      plus.className = "slot-plus";
      plus.textContent = "+";
      div.appendChild(plus);
    }

    if (labelText !== "") {
      const label = document.createElement("div");
      label.className = "slot-label";
      label.textContent = labelText !== undefined ? labelText : slot.label;
      div.appendChild(label);
    }

    if (!isLocked) {
      div.addEventListener("click", () => openRacePicker(slot));
    }
    return div;
  }

  function renderCalendar() {
    el.tierTabs.innerHTML = "";
    S.TIERS.forEach((tier) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tier-tab" + (tier === activeTier ? " active" : "");
      btn.textContent = tier;
      btn.addEventListener("click", () => {
        activeTier = tier;
        renderCalendar();
      });
      el.tierTabs.appendChild(btn);
    });

    el.calendarGrid.innerHTML = "";
    state.slots
      .filter((s) => s.tier === activeTier)
      .forEach((slot) => el.calendarGrid.appendChild(buildSlotElement(slot)));
  }

  function renderCalendarExpand() {
    if (el.calendarExpandOverlay.classList.contains("hidden")) return;
    el.calendarExpandGrid.innerHTML = "";

    S.TIERS.forEach((tier) => {
      const column = document.createElement("div");
      column.className = "calendar-expand-column";

      const heading = document.createElement("h3");
      heading.className = "calendar-expand-tier-heading";
      heading.textContent = tier;
      column.appendChild(heading);

      const grid = document.createElement("div");
      grid.className = "calendar-grid";
      state.slots
        .filter((s) => s.tier === tier)
        .forEach((slot) => grid.appendChild(buildSlotElement(slot)));
      column.appendChild(grid);

      el.calendarExpandGrid.appendChild(column);
    });
  }

  function openCalendarExpand() {
    el.calendarExpandOverlay.classList.remove("hidden");
    renderCalendarExpand();
  }

  function closeCalendarExpand() {
    el.calendarExpandOverlay.classList.add("hidden");
  }

  function raceMatchesFilters(name) {
    const race = S.raceByName(state, name);
    return Boolean(race && state.filters[race.terrain] && state.filters[race.distance]);
  }

  // A factor is shown only if its remaining (not already locked-in)
  // requirement can be fully met using races that pass the current
  // terrain/distance filters -- otherwise 최적화 would be forced to reach
  // past the filter to hit the target count, which defeats the point of
  // filtering. Factors with no race identity (win_streak) are unaffected.
  function factorCompliesWithFilters(factor) {
    const locked = new Set(
      Object.values(state.calendar).filter((e) => e.locked).map((e) => e.raceName)
    );
    if (factor.requiredAll) {
      const missingRequired = factor.requiredAll.filter((n) => !locked.has(n));
      if (missingRequired.some((n) => !raceMatchesFilters(n))) return false;
      return factor.orGroups.every((group) => {
        if (group.some((n) => locked.has(n))) return true;
        return group.some((n) => raceMatchesFilters(n));
      });
    }
    if (factor.pool && factor.min) {
      const have = factor.pool.filter((n) => locked.has(n)).length;
      const need = Math.max(0, factor.min - have);
      const available = factor.pool.filter((n) => !locked.has(n) && raceMatchesFilters(n)).length;
      return available >= need;
    }
    if (factor.id === "all_distance") {
      return S.DISTANCES.every((d) => {
        const pool = factors.g1ByDistance[d];
        if (pool.some((n) => locked.has(n))) return true;
        if (!state.filters[d]) return false;
        return pool.some((n) => raceMatchesFilters(n));
      });
    }
    return true;
  }

  function factorVisible(factor) {
    if (state.targetFactorSelections.has(factor.id)) return true;
    return factorCompliesWithFilters(factor);
  }

  function factorChip(factor, plannedNames, filledBools, conflict) {
    const result = factor.evaluate(plannedNames, filledBools);
    const selected = state.targetFactorSelections.has(factor.id);
    const blocked = !selected && Boolean(conflict);
    const chip = document.createElement("div");
    chip.className = "factor-chip";
    if (selected) chip.className += " selected";
    else if (result.satisfied) chip.className += " satisfied";
    if (blocked) chip.className += " disabled";

    const label = document.createElement("span");
    label.textContent = factor.name;
    chip.appendChild(label);

    const progress = document.createElement("span");
    progress.className = "factor-progress";
    progress.textContent = result.satisfied ? "충족" : `${result.have}/${result.need}`;
    chip.appendChild(progress);

    if (blocked) {
      chip.title = conflict.reasons.length
        ? `${conflict.reasons.join(", ")} 인자와 레이스 일정이 겹칩니다.`
        : "레이스 일정 상 배치할 빈 슬롯이 없습니다.";
    }

    chip.addEventListener("click", () => {
      if (blocked) return;
      if (selected) state.targetFactorSelections.delete(factor.id);
      else state.targetFactorSelections.add(factor.id);
      renderFactors();
      renderDescription();
    });
    return chip;
  }

  function renderFactors() {
    const planned = S.plannedRaceNames(state);
    const filledBools = S.filledSlotBooleans(state);
    const conflicts = window.UmaConflicts.computeConflicts(state, factors, state.targetFactorSelections);

    const groups = [
      [factors.nickname, el.factorsNickname],
      [factors.g1, el.factorsG1],
      [factors.hidden, el.factorsHidden],
    ];
    groups.forEach(([list, container]) => {
      container.innerHTML = "";
      list.filter(factorVisible).forEach((f) => container.appendChild(factorChip(f, planned, filledBools, conflicts.get(f.id))));
    });
  }

  function renderDescription() {
    const character = S.getCharacter(state, state.selectedCharId);
    const stability = O.calcStability(state);
    const entries = Object.values(state.calendar);
    const lockedCount = entries.filter((e) => e.locked).length;
    const plannedNames = S.plannedRaceNames(state);
    const filledBools = S.filledSlotBooleans(state);

    let g1Count = 0;
    factors.g1.forEach((f) => {
      if (f.evaluate(plannedNames, filledBools).satisfied) g1Count++;
    });
    let hiddenCount = 0;
    [...factors.nickname, ...factors.hidden].forEach((f) => {
      if (f.evaluate(plannedNames, filledBools).satisfied) hiddenCount++;
    });
    const manualCount = entries.length - lockedCount;

    el.resultText.textContent =
      `[${character ? character.name : "-"}] 기준으로 ${entries.length}개 레이스를 선택했습니다.\n\n` +
      `목표 ${lockedCount}개, G1 인자 ${g1Count}개, 히든/조합 조건 ${hiddenCount}개, 수동 조건 ${manualCount}개가 포함되어 있습니다.\n\n` +
      `로테이션 안정성 점수: ${stability.total}점 (3연속 -2점, 4연속 -5점, 5연속부터 1연장당 -2점 추가, 7월 전반~8월 후반 출전당 -1점, 단 3번째 슬롯부터 끝까지 목표 레이스만 이어지면 해당 연속 페널티 면제)`;

    const warnLines = [];
    stability.streaks.forEach((s) => {
      if (s.exempt) {
        warnLines.push(`${s.startLabel} ~ ${s.endLabel} 기준 ${s.length}연속 출전입니다. 목표 레이스 연속 배치로 페널티가 면제되었습니다.`);
      } else {
        warnLines.push(`${s.startLabel} ~ ${s.endLabel} 기준 ${s.length}연속 출전입니다. 페널티 ${s.penalty}점이 적용되었습니다.`);
      }
    });
    if (stability.summerCount > 0) {
      warnLines.push(`7월 전반~8월 후반 출전 ${stability.summerCount}회로 ${stability.summerPenalty}점이 적용되었습니다.`);
    }
    lastWarnings.forEach((w) => warnLines.push(w));

    el.warningText.textContent = warnLines.length ? warnLines.join("\n") : "경고 사항이 없습니다.";
  }

  function renderAll() {
    renderCharacterPanel();
    renderCalendar();
    renderCalendarExpand();
    renderFactors();
    renderDescription();
  }

  // Keep the URL hash reserved for shared schedules, not section navigation.
  document.querySelectorAll("[data-scroll-target]").forEach((button) => {
    button.addEventListener("click", () => {
      document.getElementById(button.dataset.scrollTarget).scrollIntoView({ block: "start" });
    });
  });

  el.charaCardTrigger.addEventListener("click", openGallery);
  el.galleryClose.addEventListener("click", closeGallery);
  el.gallery.addEventListener("click", (e) => {
    if (e.target === el.gallery) closeGallery();
  });
  el.gallerySearch.addEventListener("input", () => renderGallery(el.gallerySearch.value));

  el.racePickerClose.addEventListener("click", closeRacePicker);
  el.racePicker.addEventListener("click", (e) => {
    if (e.target === el.racePicker) closeRacePicker();
  });

  el.calendarExpandBtn.addEventListener("click", openCalendarExpand);
  el.calendarExpandClose.addEventListener("click", closeCalendarExpand);
  el.calendarExpandOverlay.addEventListener("click", (e) => {
    if (e.target === el.calendarExpandOverlay) closeCalendarExpand();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!el.racePicker.classList.contains("hidden")) closeRacePicker();
    else if (!el.gallery.classList.contains("hidden")) closeGallery();
    else if (!el.calendarExpandOverlay.classList.contains("hidden")) closeCalendarExpand();
  });

  el.optimizeBtn.addEventListener("click", () => {
    if (!state.selectedCharId) return;
    const result = O.optimizeRotation(state, factors, state.targetFactorSelections);
    lastWarnings = result.warnings;
    renderAll();
  });

  el.fillG1Btn.addEventListener("click", () => {
    if (!state.selectedCharId) return;
    O.fillG1MaxStable(state);
    renderAll();
  });

  el.copyLinkBtn.addEventListener("click", async () => {
    const payload = {
      c: state.selectedCharId,
      f: state.filters,
      // locked (target) slots are re-created automatically on character
      // select, so only manual placements need to travel in the URL —
      // plus the non-default picks for selectable goals
      cal: Object.fromEntries(
        Object.entries(state.calendar).filter(([, e]) => !e.locked)
      ),
      sel: [...state.targetFactorSelections],
    };
    if (Object.keys(state.goalChoices).length) payload.gc = state.goalChoices;
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const encoded = btoa(String.fromCharCode(...bytes));
    const url = `${location.origin}${location.pathname}#${encoded}`;
    try {
      await navigator.clipboard.writeText(url);
      el.copyLinkBtn.textContent = "복사됨!";
    } catch (e) {
      // navigator.clipboard requires a secure context (https/localhost);
      // fall back to manual copy for file:// or plain http
      window.prompt("자동 복사에 실패했습니다. 아래 URL을 직접 복사하세요.", url);
      el.copyLinkBtn.textContent = "복사 실패 (수동 복사)";
    }
    setTimeout(() => (el.copyLinkBtn.textContent = "링크 복사"), 1500);
  });

  function restoreFromHash() {
    if (!location.hash || location.hash.length < 2) return false;
    try {
      const bin = atob(location.hash.slice(1));
      const payload = JSON.parse(new TextDecoder().decode(
        Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
      ));

      if (!S.getCharacter(state, payload.c)) return false;
      S.selectCharacter(state, payload.c);

      // re-apply selectable-goal picks (validated inside setGoalChoice)
      Object.entries(payload.gc || {}).forEach(([goalIndex, optionIndex]) => {
        S.setGoalChoice(state, Number(goalIndex), Number(optionIndex));
      });

      const filters = payload.f || {};
      S.FILTER_KEYS.forEach((key) => {
        if (typeof filters[key] === "boolean") state.filters[key] = filters[key];
      });

      // only restore entries that name a real race in a valid, still-empty
      // slot the race can actually run in (locked slots were re-created by
      // selectCharacter above)
      Object.entries(payload.cal || {}).forEach(([key, entry]) => {
        if (!entry || entry.locked || !entry.raceName) return;
        if (state.calendar[key]) return;
        S.setManualSlot(state, key, entry.raceName);
      });

      const validFactorIds = new Set(
        [...factors.nickname, ...factors.g1, ...factors.hidden].map((f) => f.id)
      );
      state.targetFactorSelections = new Set(
        (payload.sel || []).filter((id) => validFactorIds.has(id))
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  if (!restoreFromHash()) {
    S.selectCharacter(state, state.characters[0].char_id);
  }
  renderAll();
})();

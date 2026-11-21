const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({ window: {} });
for (const f of ["data", "state", "optimizer", "conflicts"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../../js", f + ".js"), "utf8"), context);
}
const { UmaState: S, UmaOptimizer: O, UmaConflicts: C, UMA_CHARACTERS, UMA_RACES } = context.window;
const blocked = [
  [106201, "시니어_11_하반기", "마일 챔피언십"],
  [106202, "시니어_11_하반기", "마일 챔피언십"],
  [107901, "시니어_3_하반기", "오사카배"],
  [109301, "클래식_9_하반기", "스프린터스 스테이크스"],
  [109302, "클래식_9_하반기", "스프린터스 스테이크스"],
  [110901, "클래식_6_하반기", "타카라즈카 기념"],
  [110902, "클래식_6_하반기", "타카라즈카 기념"],
];

test("character restrictions are local to all affected costumes, and reset on character change", () => {
  const s = S.createState(UMA_CHARACTERS, UMA_RACES);
  for (const [id, slot, race] of blocked) {
    assert.equal(s.allRaceSlotOptions.get(race).includes(slot), true);
    S.selectCharacter(s, id);
    assert.equal(s.blockedSlots.has(slot), true);
    assert.equal(S.isRaceSlotAllowed(s, slot, race), false);
    assert.equal(S.setManualSlot(s, slot, race), false);
    assert.equal(s.calendar[slot], undefined);
    for (const all of s.raceSlotOptions.values()) assert.equal(all.includes(slot), false);
    S.selectCharacter(s, 100101);
    assert.equal(s.blockedSlots.size, 0);
    assert.equal(S.isRaceSlotAllowed(s, slot, race), true);
  }
  S.selectCharacter(s, 109301);
  assert.equal(s.calendar["시니어_9_하반기"].raceName, "스프린터스 스테이크스");
});

test("blocked turns reject stale shared picks, automatic fill and factor or conflict matching", () => {
  const TRACK = "시니어 11월 하반기";
  const slot = "시니어_11_하반기";
  const race = "Only At Blocked Turn";
  const races = [{ name: race, timing: [TRACK], terrain: "잔디", distance: "중거리", grade: "G1" }];
  const aptitude = { 잔디: "A", 중거리: "A" };
  const cards = [106201, 100101].map((id) => ({ char_id: id, aptitude, target_races: [] }));
  const s = S.createState(cards, races);
  const f = { id: "blocked-factor", name: race, requiredAll: [race], orGroups: [],
    evaluate: () => ({ satisfied: false }) };
  const factors = { nickname: [f], hidden: [], g1: [], g1ByDistance: {} };
  S.selectCharacter(s, 106201);
  // Legacy share restoration uses setManualSlot after selecting the character.
  assert.equal(S.setManualSlot(s, slot, race), false);
  assert.equal(C.computeConflicts(s, factors, new Set()).has(f.id), true);
  assert.equal(O.optimizeRotation(s, factors, new Set([f.id])).warnings.length, 1);
  assert.equal(O.fillG1MaxStable(s).addedCount, 0);
  assert.equal(s.calendar[slot], undefined);
  S.selectCharacter(s, 100101);
  assert.equal(C.computeConflicts(s, factors, new Set()).has(f.id), false);
  assert.equal(O.fillG1MaxStable(s).addedCount, 1);
  assert.equal(s.calendar[slot].raceName, race);
});

test("additional confirmed race blocks never replace an actual goal", () => {
  const byCharacter = {
    1044: [36], 1065: [66], 1078: [44], 1084: [35, 36], 1103: [31, 48],
    1104: [46], 1115: [29, 30, 67], 1117: [48], 1124: [24], 1129: [23],
    1130: [46], 1133: [36, 48], 1134: [31],
  };
  const s = S.createState(UMA_CHARACTERS, UMA_RACES);
  for (const card of UMA_CHARACTERS) {
    const turns = byCharacter[Math.floor(card.char_id / 100)];
    if (!turns) continue;
    S.selectCharacter(s, card.char_id);
    assert.equal(Object.keys(s.calendar).length, card.target_races.length);
    for (const t of turns) {
      const slot = s.slots[t - 1].key;
      assert.equal(s.blockedSlots.has(slot), true, card.name);
      assert.equal(s.calendar[slot], undefined);
      assert.equal([...s.raceSlotOptions.values()].some(keys => keys.includes(slot)), false);
    }
  }
  S.selectCharacter(s, 114301); // race-only story turn is NOT a race block
  assert.equal(s.blockedSlots.has(s.slots[54 - 1].key), false);
});

test("branch notes distinguish planning previews from in-game choices", () => {
  const card = char_id => ({ char_id });
  assert.match(S.goalChoiceHint(card(105601)), /무작위/);
  for (const id of [103101, 103201, 108101]) assert.match(S.goalChoiceHint(card(id)), /조건/);
  assert.equal(S.goalChoiceHint(card(100901)), "");
});

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../..');
const window = {};
for (const file of ['js/data.js', 'js/state.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), {window});
}
const S = window.UmaState;
const state = () => S.createState(window.UMA_CHARACTERS, window.UMA_RACES);
const NHK = ['클래식_5_상반기', 'NHK 마일컵'];
const DERBY = ['클래식_5_하반기', '도쿄 우준 (일본 더비)'];
const MILE = ['클래식_11_하반기', '마일 챔피언십'];
const KIKUKA = ['클래식_10_하반기', '국화상'];

function checkRoute(s, spring, autumn, unlockedSpring, unlockedAutumn) {
  for (const [index, [slot, name]] of [spring, autumn].entries()) {
    assert.equal(s.calendar[slot]?.raceName, name);
    assert.equal(s.calendar[slot]?.locked, true);
    assert.equal(s.calendar[slot]?.goalIndex, 4 + index);
  }
  for (const [slot] of [unlockedSpring, unlockedAutumn]) assert.equal(s.calendar[slot]?.locked, undefined);
}

for (const id of [100501, 100502, 100503]) {
  test(`Fuji ${id}: only spring selectable; both automatic linked tracks remain locked`, () => {
    const s = state();
    S.selectCharacter(s, id);
    checkRoute(s, NHK, MILE, DERBY, KIKUKA);
    const card = S.getCharacter(s, id);
    assert.deepEqual(Array.from(S.selectableGoalOptions(card, 4)), [NHK[1], DERBY[1]]);
    assert.deepEqual(Array.from(S.selectableGoalOptions(card, 5)), []);
    assert.equal(S.setManualSlot(s, MILE[0], null), false);
    assert.equal(S.setGoalChoice(s, 5, 0), false);
    assert.equal(S.setGoalChoice(s, 5, 1), false);
    assert.equal(S.setGoalChoice(s, 4, 1), true);
    checkRoute(s, DERBY, KIKUKA, NHK, MILE);
    assert.equal(S.setGoalChoice(s, 4, 0), true);
    checkRoute(s, NHK, MILE, DERBY, KIKUKA);
  });

  test(`Fuji ${id}: legacy copied gc rejected downstream, valid upstream preserved`, () => {
    // The published URL decoder restores the character, then calls setGoalChoice
    // for each numeric gc key. Exercise all past combinations of those keys.
    for (const gc of [{5: 1}, {4: 1}, {4: 1, 5: 1}, {4: 1, 5: 0}, {4: 0, 5: 0}]) {
      const payload = JSON.parse(Buffer.from(
        Buffer.from(JSON.stringify({c: id, gc})).toString('base64'), 'base64').toString('utf8'));
      const s = state();
      S.selectCharacter(s, payload.c);
      for (const [i, pick] of Object.entries(payload.gc)) S.setGoalChoice(s, Number(i), Number(pick));
      assert.equal(Object.hasOwn(s.goalChoices, 5), false);
      if (gc[4] === 1) checkRoute(s, DERBY, KIKUKA, NHK, MILE);
      else checkRoute(s, NHK, MILE, DERBY, KIKUKA);
    }
  });
}

test('other selectable goals, even at the same indices, are not coupled', () => {
  const s = state();
  S.selectCharacter(s, 106901); // Smart Falcon has an independent choice at the same goal #6.
  const card = S.getCharacter(s, s.selectedCharId);
  assert.deepEqual(Array.from(S.selectableGoalOptions(card, 5)), ['야스다 기념', '타카라즈카 기념']);
  assert.equal(S.setGoalChoice(s, 5, 1), true);
  assert.equal(s.goalChoices[5], 1);
  S.selectCharacter(s, 100901);
  assert.equal(S.setGoalChoice(s, 3, 1), true);
  assert.equal(s.calendar[DERBY[0]].raceName, DERBY[1]);
});

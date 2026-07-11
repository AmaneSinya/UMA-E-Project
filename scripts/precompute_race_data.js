/* 레이스 시뮬레이터 사전계산 빌드
 *
 * course.html 이 웹을 열 때마다 돌리던 몬테카를로 마신계산을 오프라인에서 미리 수행해
 * 코스별 .js 로 떨궈 둔다. 런타임(race_engine.js)은 이 값을 먼저 조회하고,
 * 없을 때만 기존 워커로 라이브 계산한다.
 *
 * 계산 코드는 웹과 동일한 vendor/uma_skill_tools.js + ust_adapter.js 를 그대로 로드하므로
 * 결과가 라이브 엔진과 비트 단위로 일치한다.
 *
 * 조건축 최적화: 실측상 계절/날씨는 cond 에 season/weather 를 가진 소수 스킬만 바꾸고,
 * 마장상태는 물리로 전파돼 대부분 스킬을 바꾼다. 그래서
 *   - primary[ground][style][skillId]                       (계절/날씨 무관 스킬 전부)
 *   - over[ground][style][season][weather][skillId]         (계절/날씨 민감 스킬만)
 * 두 테이블로 전 조건(계절5×날씨4×마장4)을 손실 없이 커버한다.
 *
 * 사용:
 *   node scripts/precompute_race_data.js               # 전체
 *   node scripts/precompute_race_data.js --slice 0/4   # 4분할 중 0번 (병렬 포크용)
 *   node scripts/precompute_race_data.js --course 10005xxxx
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'data', 'precomp');
const J = (p) => path.join(ROOT, p);

// ---------- 엔진 로드 (self=globalThis 컨텍스트) ----------
const ectx = { console }; ectx.self = ectx; ectx.globalThis = ectx;
vm.createContext(ectx);
vm.runInContext(fs.readFileSync(J('js/course/vendor/uma_skill_tools.js'), 'utf8'), ectx, { filename: 'bundle.js' });
vm.runInContext(fs.readFileSync(J('js/course/ust_adapter.js'), 'utf8'), ectx, { filename: 'adapter.js' });
const UST = ectx.UmaSkillTools;
const Adapter = ectx.UstAdapter;

// ---------- 웹 데이터 로드 (window 셰임) ----------
function loadWeb(file) {
  const win = {}; const c = { window: win, self: win, console }; c.globalThis = c;
  vm.createContext(c); vm.runInContext(fs.readFileSync(J(file), 'utf8'), c, { filename: file });
  return win;
}
const COURSE_DATA = loadWeb('js/course/data_courses.js').UMA_COURSE_DATA;
const SKILLS = loadWeb('js/course/data_skills.js').UMA_SKILL_DATA.skills;
const CARDS = loadWeb('js/course/data_cards.js').UMA_CARD_DATA.cards;
const PATCH = loadWeb('js/course/data_umasim_patch.js').UMA_UMASIM_PATCH || { courses: {}, skills: {} };

// ---------- app/engine 로직 복제 ----------
// engine.js:requiredStyle — 조건이 요구하는 각질(없으면 0=전체)
function requiredStyle(sk) {
  const styles = {}; let found = false;
  (sk.blocks || []).forEach((b) => {
    const re = /running_style(==|!=)(\d)/g; let m;
    while ((m = re.exec(b.cond || '')) !== null) if (m[1] === '==') { styles[m[2]] = true; found = true; }
  });
  if (!found) return 0;
  const keys = Object.keys(styles);
  return keys.length === 1 ? parseInt(keys[0], 10) : 0;
}

// 계절/날씨 민감 스킬: cond/pre 에 season/weather 토큰이 있으면 참
function isCondSensitive(sk) {
  return (sk.blocks || []).some((b) =>
    /season|weather/.test(b.cond || '') || /season|weather/.test(b.pre || ''));
}

// 추천 스킬 리스트 대상: 일반 스킬 + 고유기 + 계승판 고유기 + 각성 스킬 (앱의 startSkillEval
// 필터와 동일. 계승판은 '계승 추천순' 정렬에서, 각성 스킬은 기본 정렬에서 apt 없이(SAA)
// 각질별로 평가된다)
const LIST_IDS = Object.keys(SKILLS).filter((id) =>
  ['normal', 'unique', 'inherit', 'awakened'].indexOf(SKILLS[id].kind) !== -1);
const SENSITIVE = {};
LIST_IDS.forEach((id) => { if (isCondSensitive(SKILLS[id])) SENSITIVE[id] = 1; });

// app.js:cardApt — 코스 dist/surface 기준 카드 적성
function distType(dist) { return dist <= 1400 ? 1 : dist <= 1800 ? 2 : dist <= 2400 ? 3 : 4; }
function cardApt(card, style, dist, surface) {
  if (!card || !card.apt) return null;
  return {
    dist: card.apt[distType(dist) - 1] || 7,
    surf: card.apt[surface === 2 ? 5 : 4] || 7,
    strategy: card.apt[5 + style] || 7
  };
}

// ---------- 결과 압축 ----------
// 0 = "평가는 했지만 발동 안 함(no-trigger 등)" 확정 결과. undefined 와 구분해야
// 런타임(precomp.js)이 "미계산"과 "계산했지만 결과 없음"을 구별해 라이브 폴백을 안 탄다.
function packRes(r) {
  if (!r || !r.ok) return 0;
  // 4자리 반올림으로 저장 크기 축소 (표시 정밀도 충분)
  const n = (x) => Math.round((x || 0) * 1e4) / 1e4;
  return [n(r.bashin), n(r.min), n(r.max), n(r.prob)];
}

// ---------- 코스 하나 사전계산 ----------
const GROUNDS = [1, 2, 3, 4];
const SEASONS = [1, 2, 3, 4, 5];
const WEATHERS = [1, 2, 3, 4];

function precomputeCourse(courseId, existing) {
  const raw = COURSE_DATA.courses[courseId];
  const patch = PATCH.courses[String(courseId)] || null;
  const courseObj = Adapter.getCourseObj(UST, courseId, raw, patch);
  const dist = courseObj.distance, surface = courseObj.surface;

  // 각 스킬이 평가될 각질 목록 (app.styleForSkill 커버)
  const skillStyles = {};
  LIST_IDS.forEach((id) => {
    const req = requiredStyle(SKILLS[id]);
    skillStyles[id] = req ? [req] : [1, 2, 3, 4];
  });

  const evalSk = (id, style, cond, apt) =>
    Adapter.evalSkill(UST, courseObj, cond, { skillId: id, style, apt: apt || null });

  // primary[ground][style][skillId] = packed
  const primary = (existing && existing.primary) || {};
  // over[ground][style][season][weather][skillId] = packed (민감 스킬만)
  const over = (existing && existing.over) || {};
  // char[ground][cardId] = { u:packed(고유), i:packed(계승) } — 카드 각질/적성 기준
  const chr = (existing && existing.chr) || {};

  for (const g of GROUNDS) {
    const base = { season: 1, weather: 1, groundCond: g };
    const pg = primary[g] || (primary[g] = {});
    // ---- 스킬 리스트 (apt=SAA). 이미 있는 skillId 는 건너뜀 (append 모드) ----
    const newIds = {}; // 이번에 새로 채운 id (append 모드에서 over 계산 범위 축소용)
    for (const id of LIST_IDS) {
      for (const style of skillStyles[id]) {
        if (pg[style] && pg[style].hasOwnProperty(id)) continue;
        newIds[id] = true;
        const r = packRes(evalSk(id, style, base, null));
        (pg[style] || (pg[style] = {}))[id] = r;
      }
    }
    // ---- 계절/날씨 오버라이드 (민감 스킬만, base 와 다를 때만 저장). 신규 id 만 처리 ----
    const og = over[g] || {};
    for (const id of Object.keys(SENSITIVE)) {
      if (!newIds[id]) continue;
      for (const style of skillStyles[id]) {
        const baseR = JSON.stringify(packRes(evalSk(id, style, base, null)));
        for (const season of SEASONS) {
          for (const weather of WEATHERS) {
            if (season === 1 && weather === 1) continue;
            const r = packRes(evalSk(id, style, { season, weather, groundCond: g }, null));
            if (JSON.stringify(r) === baseR) continue; // base 와 동일 → 저장 불필요
            (((((og[style] || (og[style] = {}))[season]) || (og[style][season] = {}))[weather]) ||
              (og[style][season][weather] = {}))[id] = r;
          }
        }
      }
    }
    if (Object.keys(og).length) over[g] = og;

    // ---- 캐릭터 추천 (고유기/계승, 카드 각질+적성 기준). 이미 있으면 재사용 ----
    if (!chr[g]) {
      const cg = chr[g] = {};
      for (const card of CARDS) {
        const style = card.style >= 1 && card.style <= 4 ? card.style : 2;
        const apt = cardApt(card, style, dist, surface);
        const entry = {};
        const uq = SKILLS[String(card.unique)];
        if (uq) entry.u = packRes(evalSk(String(card.unique), style, base, apt));
        const inhId = String(card.unique + 800000);
        if (SKILLS[inhId]) entry.i = packRes(evalSk(inhId, style, base, apt));
        if (uq || SKILLS[inhId]) cg[card.id] = entry;
      }
    }
  }

  return { v: 1, course: courseId, dist, surface, primary, over, chr };
}

// ---------- 실행 ----------
function courseIds() {
  return Object.keys(COURSE_DATA.courses).filter((cid) => {
    const c = COURSE_DATA.courses[cid];
    return c.corners && c.corners.length;
  });
}

// 기존 코스 파일 로드 (append 모드용) — window.__UMA_PRECOMP_RECV(data) 형태를 그대로 실행해 인자 회수
function loadExisting(courseId) {
  const file = path.join(OUT_DIR, courseId + '.js');
  if (!fs.existsSync(file)) return null;
  let captured = null;
  const win = { __UMA_PRECOMP_RECV: (d) => { captured = d; } };
  const c = { window: win, self: win, console }; c.globalThis = c;
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(file, 'utf8'), c, { filename: file });
  return captured;
}

function main() {
  const args = process.argv.slice(2);
  const append = args.includes('--append');
  let ids = courseIds();
  const ci = args.indexOf('--course');
  if (ci >= 0) ids = [args[ci + 1]];
  const si = args.indexOf('--slice');
  if (si >= 0) {
    const [k, n] = args[si + 1].split('/').map(Number);
    ids = ids.filter((_, i) => i % n === k);
  }
  const li = args.indexOf('--limit');
  if (li >= 0) ids = ids.slice(0, Number(args[li + 1]));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`courses: ${ids.length}  list skills: ${LIST_IDS.length}  sensitive: ${Object.keys(SENSITIVE).length}  cards: ${CARDS.length}  append: ${append}`);

  let done = 0;
  for (const id of ids) {
    const t0 = Date.now();
    const existing = append ? loadExisting(id) : null;
    const data = precomputeCourse(id, existing);
    const js = 'window.__UMA_PRECOMP_RECV&&window.__UMA_PRECOMP_RECV(' + JSON.stringify(data) + ');\n';
    const file = path.join(OUT_DIR, id + '.js');
    fs.writeFileSync(file, js);
    done++;
    console.log(`[${done}/${ids.length}] ${id}  ${(Date.now() - t0) / 1000}s  ${(js.length / 1024).toFixed(0)}KB`);
  }
}

main();

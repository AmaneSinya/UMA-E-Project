# 코드 개선 업무 메뉴얼 — 우마무스메 레이스 로테이션 설계

> 작성일: 2026-07-07
> 대상: `index.html` 및 여기서 로드하는 `js/*.js`, `css/style.css`
> 원칙: **아직 수정하지 않은 상태**의 점검 결과이며, 아래 항목을 우선순위 순서대로 처리한다.

---

## 0. 현재 구현 상황 요약

| 파일 | 크기 | 역할 | 전반 평가 |
|---|---|---|---|
| `index.html` | 5.6KB | 마크업 골격 (패널 4개 + 모달 3개) | 깔끔함. 로직/스타일 분리 잘 됨 |
| `js/data.js` | 173KB | 캐릭터/레이스 데이터 (파이썬 스크립트로 자동 생성) | 자동 생성물이므로 직접 수정 금지 |
| `js/factors.js` | 6.5KB | 목표 인자 정의 및 충족 판정 | 양호 |
| `js/state.js` | 5.3KB | 캘린더 슬롯 모델 + 앱 상태 | 양호 |
| `js/optimizer.js` | 10.5KB | 안정성 점수 계산 + 로테이션 최적화 | 동작하나 핫루프에 낭비 있음 |
| `js/conflicts.js` | 6.9KB | 최대 유량(max-flow) 기반 인자 충돌 판정 | 설계 우수, 호출 빈도만 주의 |
| `js/app.js` | 19.5KB | DOM 렌더링 + 이벤트 바인딩 | 동작하나 중복/성능 개선 여지 있음 |
| `css/style.css` | 11KB | 전체 스타일 | 양호. 반응형 없음(데스크톱 전용) |
| `assets/icons/` | 약 20.7MB | 캐릭터 아이콘 PNG (개당 ~50KB) | **갤러리에서 전량 즉시 로드됨 — 최우선 개선 대상** |

전체적으로 IIFE + `window.*` 네임스페이스로 모듈을 분리한 구조가 일관되고, 죽은 코드나 심각하게 "더러운" 부분은 없다. 문제는 대부분 **성능(반복 재계산·이미지 로딩)** 과 **중복 정의** 에 있다.

---

## 1. 우선순위 높음 — 성능

### 1-1. 캐릭터 갤러리 이미지 지연 로딩 (효과 최대)

- **위치**: `js/app.js` `renderGallery()` (약 59~87행)
- **문제**: 갤러리를 열면 모든 캐릭터 아이콘 `<img>`를 한 번에 생성한다. 아이콘 폴더가 총 20.7MB라서 첫 갤러리 오픈 시 수백 장의 PNG 요청이 동시에 발생한다.
- **수정 방법**: 이미지 생성 시 속성 두 개 추가.

```js
img.src = `assets/icons/${c.char_id}.png`;
img.loading = "lazy";      // 추가
img.decoding = "async";    // 추가
```

- 검색 입력마다 `renderGallery`가 그리드를 전부 다시 만드는 것도 낭비이나, lazy 로딩만 넣으면 브라우저 캐시로 체감 문제는 해소된다. (선택: 타일을 한 번만 만들고 검색 시 `hidden` 클래스만 토글하는 방식으로 변경)

### 1-2. `raceByName` / `getCharacter` 선형 탐색 → Map 인덱스

- **위치**: `js/state.js` 72~78행
- **문제**: 둘 다 `Array.find`(선형 탐색)인데, `raceByName`은 렌더링 핫패스에서 반복 호출된다.
  - `app.js` `raceMatchesFilters()` → `factorCompliesWithFilters()`가 인자별 pool 전체를 순회하며 호출
  - `app.js` `raceThumbSrc()` → 캘린더 슬롯/레이스 피커 타일마다 호출
  - `optimizer.js` `isRaceFiltered()` / `warnIfFiltered()`
- **수정 방법**: `createState()`에서 인덱스를 한 번 만들어 두고 조회는 O(1)로.

```js
// createState() 내부에 추가
const raceIndex = new Map(races.map((r) => [r.name, r]));
const charIndex = new Map(characters.map((c) => [c.char_id, c]));
// state에 raceIndex, charIndex 포함

// 함수 교체
function raceByName(state, name) { return state.raceIndex.get(name) || null; }
function getCharacter(state, charId) { return state.charIndex.get(charId) || null; }
```

- 외부 시그니처가 그대로이므로 호출부 수정 불필요.

### 1-3. 루프 내부에서 `plannedRaceNames()` 반복 생성

- **위치**: `js/optimizer.js`
- **문제**: `S.plannedRaceNames(state)`는 호출마다 캘린더 전체를 순회해 새 Set을 만든다. 이것이 루프 안쪽에서 반복 호출되는 곳이 있다.
  - **최악**: `ensureWinStreak()` 147행 — `state.races.find(...)` 콜백 안에서 레이스마다 새로 생성 → O(레이스 수 × 캘린더 크기)가 슬롯 후보마다 반복
  - `optimizeRotation()` — pool 순회 중 매 반복마다 생성 (190행), orGroups 순회마다 생성 (176행)
  - `fillG1MaxStable()` — `candidates.forEach` 안에서 레이스마다 생성 (238행)
- **수정 방법**: 루프 진입 전에 한 번 만들고, 배치 성공 시 그 Set에 `add`로 동기화한다.

```js
// ensureWinStreak 예시
const plannedSet = S.plannedRaceNames(state);   // 루프 밖에서 1회
const candidate = state.races.find((r) =>
  (state.raceSlotOptions.get(r.name) || []).includes(key) && !plannedSet.has(r.name)
);
```

- 주의: `tryAddRaceBestSlot()` 내부에서도 자체적으로 다시 생성하므로, planned Set을 인자로 넘겨받는 형태로 바꾸면 일관된다.

### 1-4. `computeConflicts` 호출 비용 (선택적 개선)

- **위치**: `js/conflicts.js` `computeConflicts()` / `js/app.js` `renderFactors()`
- **문제**: 인자 클릭·필터 토글·슬롯 변경 등 렌더링마다 미선택 인자 전수에 대해 max-flow를 반복 실행한다(충돌 시 원인 규명용 pairwise 검사 포함). 현재 데이터 규모(슬롯 72개, G1 수십 개)에서는 밀리초 단위라 당장 문제는 아니다.
- **수정 방법(여유 있을 때)**:
  - 잠금 슬롯/선택 인자 조합이 안 바뀌면 결과를 캐시 (키: 선택 인자 id 정렬 문자열)
  - pairwise 원인 규명은 툴팁 표시 시점(hover)으로 지연 계산

---

## 2. 우선순위 중간 — 중복 제거 / 코드 정리

### 2-1. 거리 상수 4중 정의

- **문제**: `["단거리", "마일", "중거리", "장거리"]` 배열이 4곳에 각각 정의되어 있다.
  - `js/app.js` 297행 `DISTANCES`
  - `js/conflicts.js` 23행 `DISTANCES`
  - `js/optimizer.js` 198행 지역변수 `distances`
  - `js/factors.js` 98행 지역변수 `distances`
- **수정 방법**: `state.js`의 `FILTER_KEYS`처럼 `UmaState.DISTANCES`로 1곳에 정의하고 전부 참조로 교체. (`FILTER_KEYS`가 이미 `["잔디","더트", ...거리 4종]`이므로 `TERRAINS` + `DISTANCES`로 쪼개고 `FILTER_KEYS = [...TERRAINS, ...DISTANCES]`로 구성하면 더 깔끔)

### 2-2. "거리별 G1 목록" 계산 3중 구현

- **문제**: `races.filter(r => r.grade === "G1" && r.distance === d)` 로직이 3곳에서 반복 실행된다.
  - `js/factors.js` `buildHiddenFactors()` — 빌드 시 1회 계산 (`g1ByDistance`) ← 올바른 방식
  - `js/app.js` `factorCompliesWithFilters()` 329행 — **렌더마다** 재계산
  - `js/conflicts.js` `requirementNodesForFactor()` 81행 — **feasibility 검사마다** 재계산
  - `js/optimizer.js` `optimizeRotation()` 201행 — 최적화마다 재계산
- **수정 방법**: `factors.js`가 만든 `g1ByDistance`를 `factors` 객체에 노출(`factors.g1ByDistance`)하고 나머지 3곳이 그것을 쓰게 한다. 데이터 원천이 하나가 되어 버그 가능성도 줄어든다.

### 2-3. `renderFactors()`의 3중복 블록

- **위치**: `js/app.js` 383~390행
- **문제**: nickname/g1/hidden 세 블록이 컨테이너만 다르고 완전히 동일하다.
- **수정 방법**:

```js
const groups = [
  [factors.nickname, el.factorsNickname],
  [factors.g1, el.factorsG1],
  [factors.hidden, el.factorsHidden],
];
groups.forEach(([list, container]) => {
  container.innerHTML = "";
  list.filter(factorVisible).forEach((f) =>
    container.appendChild(factorChip(f, planned, filledBools, conflicts.get(f.id))));
});
```

### 2-4. 폐기 예정(deprecated) API `escape` / `unescape`

- **위치**: `js/app.js` 481행 (링크 복사), 495행 (`restoreFromHash`)
- **문제**: `btoa(unescape(encodeURIComponent(...)))` 패턴은 동작하지만 `escape`/`unescape`는 표준에서 deprecated.
- **수정 방법**: `TextEncoder`/`TextDecoder` 기반으로 교체.

```js
// 인코딩
const bytes = new TextEncoder().encode(JSON.stringify(payload));
const encoded = btoa(String.fromCharCode(...bytes));
// 디코딩
const bin = atob(location.hash.slice(1));
const payload = JSON.parse(new TextDecoder().decode(
  Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
));
```

- 주의: `String.fromCharCode(...bytes)`는 데이터가 매우 크면 스택 한계에 걸릴 수 있으나 이 payload 크기(수 KB)에서는 무관.

### 2-5. 썸네일 없는 경우 `src=""` + error 이벤트 의존

- **위치**: `js/app.js` `openRacePicker()` 166행, `buildSlotElement()` 214행
- **문제**: `raceThumbSrc()`가 `null`을 반환해도 일단 `img.src = ""`를 넣고 `error` 이벤트가 발생하길 기다려 폴백 div로 바꾼다. 불필요한 네트워크 시도·이벤트 왕복이 생기고 의도가 코드에 드러나지 않는다.
- **수정 방법**: `src`가 없으면 처음부터 폴백 요소를 만들도록 분기. `error` 리스너는 "경로는 있는데 파일이 없는" 경우 전용으로 남긴다. 폴백 생성 코드가 두 곳에 중복되어 있으므로 헬퍼 함수로 추출.

```js
function thumbOrFallback(src, altText, fallbackClass) { /* img 또는 div 반환 */ }
```

### 2-6. 링크 복사 payload에 잠금 슬롯 포함

- **위치**: `js/app.js` 474~481행
- **문제**: `cal: state.calendar`로 잠금(목표) 슬롯까지 직렬화하지만, `restoreFromHash()`는 `!entry.locked`만 복원한다. 캐릭터 선택 시 목표 레이스가 자동 배치되므로 잠금 슬롯은 애초에 보낼 필요가 없다. URL만 길어진다.
- **수정 방법**: 직렬화 시 필터링.

```js
cal: Object.fromEntries(
  Object.entries(state.calendar).filter(([, e]) => !e.locked)
),
```

---

## 3. 우선순위 낮음 — 품질 / 견고성 / 접근성

### 3-1. `index.html` 자잘한 정리

- **`<img id="chara-icon" src="">`** (18행): 빈 `src`는 일부 브라우저에서 문서 URL로 요청을 보내는 오랜 함정이 있다. `src` 속성을 제거하고 JS에서 최초 렌더 때 설정하거나, 1px 투명 placeholder를 쓴다. (JS가 항상 즉시 설정하므로 실질 위험은 낮음 — 정리 차원)
- **favicon 없음**: 매 접속마다 `/favicon.ico` 404가 발생한다. `<link rel="icon" ...>` 한 줄 추가.
- **`<meta name="description">` 없음**: 공유/검색 노출용으로 추가 권장.
- **버튼 `type` 불일치**: `#optimize-btn`, `#fill-g1-btn`, `#copy-link-btn`은 `type="button"`이 없다(다른 버튼은 있음). form 밖이라 동작 문제는 없지만 통일할 것.
- **스크립트 로딩**: `</body>` 직전 배치는 문제없으나, `defer`를 붙여 `<head>`로 올리면 HTML 파싱과 173KB짜리 `data.js` 다운로드가 병렬화되어 초기 로딩이 약간 빨라진다. 6개 파일의 **순서 의존성(data → factors/state → optimizer/conflicts → app)** 은 defer가 순서를 보존하므로 안전.

### 3-2. 해시 복원 데이터 검증 부재

- **위치**: `js/app.js` `restoreFromHash()` 492~506행
- **문제**: URL 해시에서 온 값을 검증 없이 상태에 넣는다.
  - `payload.c`가 존재하지 않는 캐릭터면 `selectCharacter`가 조용히 무시 → 이후 `payload.cal` 배치는 진행되어 반쯤 깨진 상태 가능
  - `payload.cal`의 key가 유효 슬롯인지, `raceName`이 실제 레이스인지, 그 레이스가 해당 슬롯에 출전 가능한지 확인 안 함
  - `entry`가 `null`이면 `entry.locked` 접근에서 throw → catch로 전체 복원 실패 처리되긴 함
- **수정 방법**: 복원 루프에서 `state.slotIndex.has(key)`, `raceByName(...)`, `raceSlotOptions.get(raceName).includes(key)` 3중 확인 후 통과분만 반영. 캐릭터가 유효하지 않으면 `false` 반환하여 기본 캐릭터로 진행.

### 3-3. 클립보드 실패 대응

- **위치**: `js/app.js` 474~490행
- **문제**: `navigator.clipboard`는 secure context(https/localhost) 전용이다. `file://`이나 http로 열면 항상 "복사 실패 (브라우저 권한 확인)"가 떠서 사용자가 원인을 오해한다.
- **수정 방법**: 실패 시 `window.prompt("아래 URL을 복사하세요", url)` 같은 수동 복사 경로 제공, 또는 배포 환경이 https 확정이면 메시지를 그대로 두되 주석으로 명시.

### 3-4. 모달 접근성 (키보드/스크린리더)

- **위치**: `index.html` 모달 3종 + `js/app.js` 이벤트 바인딩
- **문제**:
  - ESC로 모달을 닫을 수 없음
  - 오버레이에 `role="dialog"` / `aria-modal="true"` 없음
  - 갤러리 타일·캘린더 슬롯·레이스 피커 타일이 전부 `div` + click 리스너라 키보드(Tab/Enter)로 조작 불가
- **수정 방법(단계적)**:
  1. `document.addEventListener("keydown", ...)`으로 ESC → 열린 모달 닫기 (비용 대비 효과 최고, 먼저 할 것)
  2. 오버레이에 `role="dialog" aria-modal="true"` 속성 추가
  3. 타일류를 `<button type="button">`으로 교체하고 CSS 기본 스타일 리셋 (변경 범위가 크므로 별도 작업으로)

### 3-5. CSS 소소한 항목

- **`.page { height: 100vh }`** (`css/style.css` 11행): 모바일 브라우저 주소창 문제를 피하려면 `100dvh` 사용 (`height: 100vh;` 를 fallback으로 남기고 다음 줄에 `height: 100dvh;`).
- **반응형 없음**: `.app`이 고정 4열 그리드(280px + 1fr + 300px + 300px)라 약 1,100px 미만 화면에서 깨진다. 데스크톱 전용 도구라면 최소한 `<meta>`는 있으니 `min-width` 안내 또는 미디어쿼리 1단계(세로 스택)만 추가 검토.
- `-ms-overflow-style: none;` (381행): 레거시 IE/Edge용. 지원 대상이 아니면 삭제 가능(해는 없음).

### 3-6. `data.js` 전송 최적화 (배포 시)

- **위치**: `js/data.js` (173KB, 자동 생성)
- **문제**: 코드 자체는 건드릴 필요 없으나(생성 스크립트: `python scripts/build_data_js.py`), 비압축 전송 시 초기 로딩의 대부분을 차지한다.
- **수정 방법**: 정적 호스팅에서 gzip/brotli 압축 활성화 확인만 하면 된다(JSON 텍스트라 압축률 매우 높음, 보통 80% 이상 감소). 코드 수정 불필요.

---

## 4. 수정하지 않아도 되는 것 (오해 방지)

- **`conflicts.js`의 max-flow 구현**: 직접 구현한 BFS 기반 Edmonds-Karp로, 주석에 알고리즘 의도와 알려진 한계(단일 레이스가 두 유연 조건의 유일한 후보인 경우 보수적 판정)까지 명시되어 있다. 건드리지 말 것.
- **`renderAll()`의 innerHTML 전체 재구성**: 슬롯 72개·인자 수십 개 규모에서는 가상 DOM류 최적화가 오히려 과하다. 현행 유지.
- **IIFE + `window.*` 네임스페이스 구조**: ES 모듈로 바꾸면 `file://` 직접 실행이 깨진다(CORS). 로컬 더블클릭 실행을 지원하려면 현행 유지가 맞다.
- **`data.js`의 한 줄 JSON**: 자동 생성물이므로 포맷 정리 불필요. 수정은 반드시 `scripts/build_data_js.py`를 통해서.

---

## 5. 권장 작업 순서 체크리스트

| # | 작업 | 파일 | 예상 규모 | 완료 |
|---|---|---|---|---|
| 1 | 갤러리 이미지 `loading="lazy"` (1-1) | app.js | 2줄 | ☑ |
| 2 | `raceByName`/`getCharacter` Map화 (1-2) | state.js | ~10줄 | ☑ |
| 3 | 핫루프 `plannedRaceNames` 호이스팅 (1-3) | optimizer.js | ~15줄 | ☑ |
| 4 | `DISTANCES` 상수 일원화 (2-1) | state.js 외 4곳 | ~10줄 | ☑ |
| 5 | `g1ByDistance` 공유 (2-2) | factors.js 외 3곳 | ~15줄 | ☑ |
| 6 | `renderFactors` 중복 제거 (2-3) | app.js | -10줄 | ☑ |
| 7 | `escape`/`unescape` 교체 (2-4) | app.js | ~6줄 | ☑ |
| 8 | 썸네일 폴백 분기 + 헬퍼 추출 (2-5) | app.js | ~20줄 | ☑ |
| 9 | 공유 URL에서 잠금 슬롯 제외 (2-6) | app.js | 3줄 | ☑ |
| 10 | index.html 정리: favicon, type, src="" (3-1) | index.html | ~5줄 | ☑ |
| 11 | 해시 복원 검증 (3-2) | app.js | ~10줄 | ☑ |
| 12 | ESC로 모달 닫기 + role="dialog" (3-4 일부) | app.js, index.html | ~10줄 | ☑ |
| 13 | 클립보드 폴백 (3-3) | app.js | ~5줄 | ☑ |
| 14 | `100dvh` 적용 (3-5) | style.css | 1줄 | ☑ |
| 15 | (별도 작업) 타일 `div`→`button` 접근성 개편 | app.js, style.css | 중규모 | ☐ |
| 16 | (배포 시) gzip 확인 (3-6) | 호스팅 설정 | - | ☑ GitHub Pages가 gzip/brotli 자동 적용 |

> 2026-07-07 적용 완료: #1~#14. 스크립트 로딩도 `defer`로 `<head>` 이동(3-1 마지막 항목),
> 로드 순서를 data → state → factors → optimizer → conflicts → app 으로 조정
> (factors.js가 `UmaState.DISTANCES`를 참조하게 되어 state.js가 먼저 필요).
> #15는 변경 범위가 커서 별도 작업으로 남김.

**검증 방법 (각 항목 공통)**: 수정 후 브라우저에서 열어 ① 캐릭터 선택 → 목표 레이스 자동 배치 ② 인자 선택 → 최적화 → G1 채우기 ③ 링크 복사 → 새 탭에서 해시 URL 복원 ④ 갤러리 검색, 4가지 시나리오가 콘솔 에러 없이 동작하는지 확인한다. 특히 2번(Map화)·3번(호이스팅)·5번(g1ByDistance)은 동작 동일성이 핵심이므로 수정 전후 최적화 결과(안정성 점수·배치 결과)가 같은지 비교할 것.

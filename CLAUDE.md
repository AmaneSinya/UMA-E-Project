# UMA-E Project — 작업 가이드

우마무스메 육성 보조 웹 도구 모음. 순수 정적 사이트(빌드 없음, 프레임워크 없음)로,
**GitHub Pages**(`master` 브랜치 → https://amanesinya.github.io/UMA-E-Project/ )에 배포된다.

| 서비스 | 진입 파일 | 요약 |
| --- | --- | --- |
| 랜딩 페이지 | `index.html` | 두 서비스로 이동하는 안내 페이지 (외부 CSS/JS 없음) |
| Auto Scheduler | `Auto-Scheduler/index.html` | 목표 인자 기반 레이스 로테이션 자동 설계 |
| Race Simulator | `Race-Simulator/index.html` | 코스 조건별 추천 스킬(마신이득)·추천 캐릭터 분석 |

## 반드시 지킬 규칙

1. **`css/` 또는 `js/` 를 수정해서 배포할 때는 커밋 전에 `npm run stamp` 실행.**
   두 index.html의 모든 `?v=...` 캐시 버스팅 쿼리를 현재 시각으로 갱신한다.
   GitHub Pages가 자산을 10분(max-age=600) 캐시하므로, 버전을 안 올리면 방문자에게
   "새 HTML + 옛 CSS"가 섞여 레이아웃이 깨진 것처럼 보인다 (실제 발생했던 사고).
2. **이미지 자산은 WebP만 사용** (`assets/icons/*.webp`, `assets/race_thumb/*.webp`).
   PNG를 새로 추가했다면 `python scripts/convert_assets_webp.py --delete-png` 로 변환.
   코드의 이미지 경로도 전부 `.webp` 기준이다.
3. **자동 생성 파일은 직접 수정 금지** — 반드시 생성 스크립트를 통해 재생성:
   - `js/data.js` ← `python scripts/build_data_js.py`
   - `data/uma_characters_ko.json`·`.csv` ← `python scripts/merge_scraped_cards.py`
     (스크레이핑 오류 교정본 `data/target_race_fixes.json`이 카드별로 목표를 오버라이드.
     `target_races` 항목은 문자열(고정 목표) 또는 배열(선택형 목표, 첫 항목이 게임 기본값))
   - `js/course/data_*.js` ← `scripts/build_*.py` 계열 (원천: `Resource/master.mdb`, git 미추적)
   - `data/precomp/*.js` (128개, 코스별 사전계산) ← `node scripts/precompute_race_data.js`
4. **커밋/푸시는 사용자가 요청할 때만.** 푸시하면 1~2분 내 Pages에 반영된다.
5. `vendor/uma-skill-tools/`(소스)와 `js/course/vendor/uma_skill_tools.js`(워커 번들)는
   **GPL 라이선스 준수를 위해 소스와 함께 유지**한다. 삭제·축소 금지.

## 디렉터리 구조

```
Auto-Scheduler/index.html    스케줄러 마크업 (로직 없음)
Race-Simulator/index.html    시뮬레이터 마크업
index.html                   랜딩 (독립적, 캐시 버스팅 불필요)
css/style.css                스케줄러 전용 스타일 (회색+초록 톤)
css/course.css               시뮬레이터 전용 스타일 (크림+보라 톤, :root 변수 팔레트)
js/*.js                      스케줄러: data→state→factors→optimizer→conflicts→app 순서로 defer 로드
js/course/*.js               시뮬레이터: data_*→engine→precomp→race_engine→viz→app
js/course/vendor/            uma-skill-tools 워커 번들 (GPL)
data/precomp/<courseId>.js   코스별 사전계산 마신이득 (요청 시 1개만 동적 로드)
data/*.db                    빌드 중간 산출물 (런타임 미사용)
assets/icons|race_thumb/     WebP 이미지
scripts/                     파이썬/노드 빌드·변환 스크립트
tools/                       게임 번들 경로 인덱스 (bundle_paths_full.txt 39MB는 git 미추적)
Resource/                    게임 원본 리소스 12GB (git 미추적, 이 PC에만 존재)
vendor/uma-skill-tools/      GPL 원본 소스 (라이선스 준수용)
```

## 합의된 UI 불변조건 (깨뜨리면 사용자가 알아챔)

- 두 페이지 모두 **사이트 제목 헤더 없음** (콘텐츠가 화면 전체 사용).
- **Auto Scheduler** 왼쪽 열: 캐릭터 정보 창(남는 높이 흡수) → 커피 후원 창 → 유사 서비스
  창 순서. 세 창 모두 **스크롤바가 생기면 안 되고**, 유사 서비스 창 하단은 캘린더 창
  하단과 정확히 일치해야 한다. 이동 버튼은 후원 버튼과 같은 초록 `donate-link-primary` 스타일.
- **Race Simulator**: 조건 선택 창은 버튼 행까지 세로로 늘어나고(셀렉트 고르게 분포),
  후원(보라)/스케줄러 이동(흰색) 버튼 행 하단 = 코스 창 하단. 추천 스킬 창과 추천
  캐릭터 창은 하단 높이 동일. 코스 SVG viewBox 높이는 278 (viz.js).
- 갤러리 타일·레이스 피커 타일·캘린더 슬롯은 `<button type="button">` (키보드 접근성).
  잠금(목표) 슬롯만 div. 이미지엔 `loading="lazy" decoding="async"`.
- 선택형 목표(후지 키세키의 NHK 마일컵↔더비 등 13캐릭터)는 잠금 슬롯 좌상단의
  ⇄ 버튼으로 순환 전환. 선택 상태는 공유 링크 해시의 `gc` 필드로 직렬화된다.

## 로컬 실행·검증

- 서버: `.claude/launch.json`의 `uma-course-preview-2`(포트 8571) 등 — python http.server라
  루트 기준 `/Auto-Scheduler/`, `/Race-Simulator/` 로 접근.
- **로컬 검증 시 캐시 주의**: 브라우저가 `?v=` 붙은 자산을 캐시하므로, CSS/JS 수정 후에는
  `fetch('<자산경로>?v=<현재버전>', {cache:'reload'})` 후 리로드해야 반영된다.
- 회귀 검증 시나리오:
  1. (스케줄러) 캐릭터 선택 → 목표 레이스 자동 배치 → 인자 선택 → 로테이션 최적화 →
     G1 채우기 → 링크 복사 → 새 탭에서 해시 복원. 콘솔 에러 0 확인.
  2. (시뮬레이터) 경기장/코스/계절/날씨/상태 변경 → 스킬 목록·코스 다이어그램 갱신,
     캐릭터 행 클릭 → 상세 모달, 스킬 행 클릭 → 획득 루트 모달, ESC로 닫기.
  3. 두 페이지 모두 1912×914(2열)와 ~900px(1열) 레이아웃 확인.

## 참고 문서 / 남은 작업

- `CODE_IMPROVEMENT_MANUAL.md` — 2026-07-07 코드 개선 점검서. #1~#15 완료.
- `README.md` — 사용자용 기능 설명.
- 보류 항목 (착수 전 사용자와 상의):
  - `js/course/data_skills.js`(448KB)의 표시용/엔진용 필드 분리 — gzip 전송이라 실익 작고
    데이터 재생성 파이프라인 수정 필요. 급하지 않음.
  - git 히스토리 용량 축소(`git filter-repo`로 과거 PNG/39MB txt 제거) — 히스토리 재작성이라
    사용자 확인 필수.
  - `data/*.db`·`scripts/` 등 빌드 전용 파일의 배포 제외 — 실해가 없어 현행 유지 중.

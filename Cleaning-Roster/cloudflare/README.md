# 공유 명단 API (Workers Free + D1)

이 폴더의 `worker.js`와 상위 `core.js`는 운영 Worker의 API 및 배정 로직을 함께 관리하는 소스입니다. Worker는 D1의 공용 명단을 읽고 결정론적 배정 결과를 생성해 프런트엔드에 반환합니다.

프런트엔드는 기존 GitHub Pages의 `Cleaning-Roster/`를 유지합니다.
별도 Cloudflare 계정의 **Workers Free**에서 Worker와 D1 DB를 각각 1개 생성합니다.
유료 플랜/카드 등록/자동 업그레이드는 필요하지 않으며 요청하지 않습니다.

## 배포 순서
1. 이메일 인증이 완료된 Cloudflare 계정으로 로그인합니다.
2. D1 `cleaning-roster` DB 생성 후 ID를 `wrangler.jsonc`에 넣습니다.
3. `migrations/0001_roster.sql`을 해당 DB에 적용합니다.
4. `cloudflare/worker.js`와 `cloudflare/core.js`를 함께 Worker 모듈로 배포하고 `DB` 바인딩을 해당 DB에 연결합니다. 대시보드 편집기를 쓸 때도 두 파일을 모두 모듈로 추가해야 합니다.
5. 실제 반환된 Worker 주소 + `/api/roster`를 프런트 `config.js`의 API_URL로 넣습니다.
6. GitHub Pages에서 GET / OPTIONS / POST, 다른 탭 명단 동기화, 동일 날짜 배정을 검증합니다.

관리용 API 토큰을 GitHub 저장소 또는 브라우저 코드에 넣지 마세요.

## 선로점검 한 회차 시드 다시 뽑기
Worker의 선택적 텍스트 변수 `INSPECTION_OVERRIDE`에 현재 회차 기준일과 새 무작위 32자리 소문자 16진수 토큰을 `YYYY-MM-DD:토큰`으로 설정합니다. 해당 회차에서만 사용하며 다음 정오에는 자동으로 기본 시드로 돌아갑니다. 청소 시드와 D1의 명단에는 영향을 주지 않습니다.

## 운영 제한
- 선로점검: 청소 배정 ON/OFF와 관계없이 통신 인원을 모두 포함하며, 한국시간 낮 12시에 바뀌는 서버 기준일(`inspectionDate`)과 후보 ID로 순위를 정합니다. 청소 배정에는 영향을 주지 않으며 기존 인원의 통신 기본값은 OFF입니다. 운영 업데이트 시 Worker 배포 전에 `0005_communications.sql`을 적용합니다.
- 로그인 없이 누구나 목록을 읽고 추가할 수 있습니다. URL은 비밀이 아닙니다.
- CORS 출처 제한은 다른 웹페이지의 브라우저 요청을 줄일 뿐 외부 프로그램의 남용을 방지하는 인증이 아닙니다.
- 이름 40자, 요청 1KB, 구역·인원 각각 200개 한도. 삭제는 모든 사용자에게 허용되며 확인창이 표시됩니다. 삭제된 항목은 숨김 처리하고 같은 이름을 재추가하면 복원됩니다.
- 다른 사용자가 추가한 데이터는 모두에게 공개됩니다. 별명을 권장합니다.
- 무료 한도나 서비스 장애 시 동기화/저장은 실패하며 UI에 오류를 표시합니다. 로컬 저장으로 성공을 가장하지 않습니다.
- 추가/삭제는 공개 UI에서 가능합니다. 소유자는 D1 콘솔에서도 관리할 수 있습니다. 정기 SQL 내보내기로 백업할 수 있습니다.
- GET은 캐시 없이 현재 DB를 읽고, 쓰기는 원자적 SQL과 고유 제약으로 중복·경합을 처리합니다.

배정은 활성 구역당 1명이며, 특정 이름이나 인원 조합을 강제·우대·동반시키는 예외 규칙을 두지 않습니다. 새 버전은 Worker 코드와 `core.js`를 함께 반영해야 합니다. 저장소 커밋은 Cloudflare 배포를 자동 실행하지 않으며, 실제 운영 반영은 별도의 배포 승인 후 진행합니다.

현재 테스트는 로컬 Node 및 SQLite 검증이며 실제 Cloudflare 배포 검증을 대체하지 않습니다.

## 브라우저 대시보드로 직접 배포 (설치 불필요)

1. Cloudflare 대시보드에서 **Storage & databases → D1 SQL Database → Create database**로 이동합니다. 이름은 `cleaning-roster`로 만듭니다.
2. 생성한 DB의 **Console**에서 `migrations/0001_roster.sql` 내용을 실행합니다. 이미 실행했다면 다시 실행하지 마세요.
3. **Workers & Pages → Create application → Create Worker**에서 Hello World Worker를 생성합니다. 이름 예: `cleaning-roster-api`. Free 플랜을 유지하고 유료 업그레이드나 결제는 진행하지 마세요.
4. 생성한 Worker의 **Edit code**에서 `worker.js`와 같은 디렉터리의 `core.js` 모듈을 함께 추가하고 두 파일을 배포합니다. `worker.js`만 단독으로 붙여넣으면 import가 해석되지 않습니다.
5. Worker의 **Bindings → Add binding → D1 database**에서 변수 이름을 대문자 **DB**, 데이터베이스를 **cleaning-roster**로 지정하고 저장/배포합니다. 일부 화면에서는 Settings의 Bindings에 있습니다.
6. Worker의 실제 `https://....workers.dev` 주소를 dot에게 알려주세요. 비밀번호·API 토큰은 보내지 마세요. dot이 `/api/roster` 확인, GitHub Pages 연결과 실제 저장 테스트를 이어갑니다.

화면에 다른 메뉴나 오류가 보이면 해당 화면을 알려주세요. 프런트 코드를 직접 수정할 필요는 없습니다.

## 삭제 기능 업데이트
기존 DB에는 `migrations/0002_soft_delete.sql`을 1회 적용합니다. 삭제는 `deleted_at` 표시만 바꾸며 실제 행을 제거하지 않습니다. 새 설치는 0001, 0002 순서로 실행하세요.

## 소속 및 중복 장소 업데이트
기존 DB에는 `0003_groups.sql`을 1회 실행합니다. 기존 roster 테이블은 백업으로 남기고 새 roster_v2에 ID·이름·숨김 상태를 보존합니다. 분류는 NULL로 유지하며 UI에서 지정해야 배정됩니다.
장소는 UUID별 독립 항목이므로 이름이 같아도 추가 가능합니다. 인원은 같은 소속·이름 중복을 막습니다. 삭제 후 복원은 UI의 “방금 삭제 되돌리기”를 사용합니다. 같은 이름의 장소 재추가는 복원이 아니라 새 장소입니다.

## Shared ON/OFF and one-person slots
Apply `migrations/0004_enabled.sql` before deploying the current Worker. Existing records default to ON; names/categories/IDs/deletion records remain unchanged. PATCH `{id,kind,name,enabled:true|false}` changes only that item's state. GET includes all non-deleted items with a boolean `enabled` field. New items default ON. OFF items remain editable but are excluded from daily assignment. The frontend uses one person per active original slot, prioritizes constrained groups then All, and shows overflow/ineligible/unclassified people with individual reasons in a separate “통과 (자동)” card. A real named 통과 place remains an independent normal place.

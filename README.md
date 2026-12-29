# 금호정공 사내 업무 시스템

금호정공(김해, 자동차 플라스틱 사출) 사내 업무용 웹사이트입니다.
주소: https://kumhojin.github.io/kumho/ (휴대폰 홈 화면에 추가해 앱처럼 사용 가능)

## 구성

| 부분 | 내용 |
|---|---|
| 화면 | `index.html` (화면 구조) · `css/app.css` · `js/*.js` (기능별 파일) |
| 별도 화면 | `qrin.html` (QR 입고현황) · `qrlabel.html` (QR 라벨 인쇄) |
| 데이터 | Supabase 프로젝트 `website` (서울 리전) |
| 배포 | GitHub Pages — `main` 브랜치에 올리면 자동 반영 |
| 외부 라이브러리 | supabase-js 2.57.4 · SheetJS(xlsx) · jsPDF · qrcode-generator · JSZip (CDN) |

빌드 과정 없음. HTML/CSS/JS 파일을 그대로 배포합니다.

## 화면(메뉴)과 파일

| 화면 | 파일 | 주요 데이터 |
|---|---|---|
| 로그인 · 계정 관리 · 권한 | `auth.js`, `supabase-client.js` | `profiles` |
| 대시보드 (일정 · 클레임 요약 · 안전재고 알림) | `ui-dashboard.js` | `docs` |
| 품목 관리 · 현재 재고 | `ui-items.js` | `docs`(products/iteminfo/itemoff), `stock_now` |
| 재고 | `ui-inventory.js` | `docs`(stock) |
| 창고별 재고 (볼 수 있는 부서의 창고를 한 화면에) | `ui-warehouse.js` | `stock_wh` |
| 안전재고 | `ui-safety.js`, `sql/safety_recalc_core.sql` | `safety_stock`, `safety_settings`, `sales_monthly` |
| 생산 · 사상반 · 요청 | `ui-production.js` | `docs`(records/transfers/requests) |
| 수주 · 납기 · 거래처 | `ui-orders.js` | `orders`, `partners` |
| 출하 | `ui-shipping.js` | `docs` |
| 전표 | `ui-slips.js` | `docs`(slips) |
| 이카운트 | `ui-ecount.js` | — |
| 거래 내역 · 자료 가져오기 · 변경 기록 | `ui-history.js` | `ec_imports`, `ec_lines`, `ec_line_prices`, `audit_log` |
| 클레임 · 고객대응 | `ui-claims.js` | `docs` |
| 시사출 | `ui-trials.js` | `docs` |
| 게시판 | `ui-board.js` | `docs`(notices) |
| 도우미 | `ui-bot.js` | — |
| 공통 · 시작 | `core.js`(메뉴 목록 `MENU`), `boot.js`, `theme.js` | — |
| 고객 재고 채우기 (재고 채워주기 고객: 최소 · 최대 · 고객 재고 → 보낼 양 제안 → 수주) | `ui-fill.js` | `customer_stock`, `partners.order_type` |
| LOT별 재고 · 보관기한 (12개월: 11개월 경고 · 12개월 출하 금지) · 재고 실사 (순환) | `ui-lotstock.js` | `ec_lines`(생산입고) + `stock_wh`, `cycle_counts` |
| 구매 기록 (자재 발주 → 전무 · 사장 승인, 전이든 후든) · 월별 합계 | `ui-purchase.js` | `purchases` (승인은 `purchase_approve` 함수로만) |
| 경비 청구 (영수증 → 조직도 결재선 → 경영지원팀 처리) | `ui-expense.js` | `expenses` + 비공개 저장소 `receipts` (넣기 · 결재 · 처리는 함수로만) |
| 결재선 (관리 › 결재선: 자리마다 사이트 계정 연결) | `ui-approvers.js` | `approval_roles`, `approval_lines` (사람 이름은 DB에만) |
| 업무개선팀과 대화 (로그인 화면 오른쪽 보내기 · 관리 › 업무개선팀 메시지) | `ui-messages.js` | `team_messages` (보내기는 `team_message_send` 함수만, 읽기 · 처리는 관리자만) |
| 메뉴 찾기 · 즐겨찾기 · 최근 화면 · 부서별 공지 탭 | `nav.js` | 이 기기 localStorage (계정별) |

`docs` 테이블은 `col`(종류) + `data`(JSON) 형태로 여러 종류의 자료를 함께 보관합니다.

## 메뉴

- 메뉴는 하는 일별로 묶음: 홈 · 재고 · 생산 · 영업 · 고객 · 전표 · 이카운트 · 관리 (`core.js`의 `MENU`)
- 각 메뉴의 세 번째 값(t)은 **권한 부서**입니다. 배열이면(예: LOT 기록 `['생산','생산관리팀','품질']`) 그중 한 부서라도 볼 수 있으면 보이고, 한 부서라도 고치기 권한이 있으면 고칠 수 있습니다.
- 한 화면 안의 탭: 재료 요청 · 클레임 · 전표 등록 · 이카운트 · 관리. 탭마다 권한 부서가 따로 있고(`TABDEF`), 볼 수 없는 탭은 숨겨집니다. 탭 키는 예전 메뉴 id와 같습니다(작업자 화면 `WORK.items`도 이 키를 씀).
- 대시보드 안의 일정 등록 칸은 총무팀 고치기 권한이 있는 사람에게만 보입니다(`SECTEAM`).
- 보이는지 판단은 `auth.js`의 `itemOK(id)` · `tabOK(키)` 한 곳에서 합니다.
- '계발'은 DB 값이고 화면에는 '개발'로 보입니다.
- 예전 주소(`#wh_mat`, `#nprod`, `#lotqc`, `#slipin`, `#cpreg` 등)와 예전 즐겨찾기는 `ALIAS`로 합친 화면 · 탭에 연결됩니다.
- 화면을 옮기면 주소(#화면 또는 #탭)가 바뀌고 방문 기록에 쌓여서 뒤로 가기가 됩니다. 전역 변수 이름을 `history`로 짓지 마세요 (브라우저 뒤로 가기를 가림).

## 권한

- 가입하면 역할이 `none` → 관리자가 `user` / `worker` / `admin`으로 바꿔야 자료가 보임
- 세부 권한은 `profiles.perm` (JSON)에 키로 저장: `safety`, `stockEdit`, `hr`, `price`, `import`, `history`, `item`, 팀별 보기/수정 등
- 실제 권한 검사는 Supabase RLS 정책과 `has_key()`, `my_role()`, `is_lead()`, `can_edit()` 함수에서 함 (화면에서 숨기는 것만으로는 보안이 아님)
- `worker`는 소속(사상반 · 자재 · 생산)에 따라 쓸 수 있는 자료가 정해짐

## 수정할 때

1. 파일 수정 후 `index.html`의 `?v=날짜` 버전을 올려야 휴대폰 캐시가 새로 받음
2. DB 함수 · 정책을 바꾸면 그 SQL을 `sql/` 폴더에 기록
3. 커밋 메시지는 한국어로, "화면: 바뀐 내용 (파일)" 형식

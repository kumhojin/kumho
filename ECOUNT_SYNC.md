# 이카운트 창고별 재고 자동 갱신

평일 한국 시간 **07:00부터 19:45까지 15분 간격**으로 실행하도록 설계했습니다.
주말과 야간에는 예약 조회를 건너뜁니다. 공휴일은 요일 기준입니다.
서버에서 실행하므로 사용자 PC가 꺼져 있어도 됩니다. **기본값은 꺼짐**이며
SQL을 설치하는 것만으로는 예약이 등록되지 않습니다.

## 자료가 바뀌는 순서

1. 예약을 별도로 켜면 `pg_cron`이 `ecount_sync_tick()`을 호출합니다.
   15분 간격은 pg_cron이 관리합니다. 예약 시각보다 늦게 시작해도 근무 시간 안이면 허용합니다.
   한국 시간과 설정을 확인한 뒤 `pg_net`으로 `ecount-sync` 함수를 호출합니다.
   수동 호출은 예약 시간과 무관하므로 시험 전에 실행 시각을 확인합니다.
2. 함수는 전용 토큰과 설정을 확인한 후 `ecount_sync_begin`에서 실행을 등록합니다.
   실행 중이거나 종료 후 10분이 지나지 않았으면 조회를 건너뜁니다. 10분 이상 멈춘 실행은
   실패로 처리하고 다시 10분 기다립니다. 같은 회차에 자동 재시도하지 않습니다.
3. 저장된 세션이 없으면 Zone 조회 후 지역 서버에 로그인합니다.
   `InventoryBalance/GetListInventoryBalanceStatusByLocation`에서 한국 날짜로 전체 품목과 창고를 조회합니다.
   `validate`는 실행 기록과 세션만 저장합니다. `apply`에서는 창고별 `stock_wh`와
   전체 창고의 품목별 수량 합계 `stock_now`를 한 트랜잭션으로 교체합니다. 판매 내역은 변경하지 않습니다.
4. 두 표의 변경 트리거는 `ec_stock_revision`의 번호를 올립니다. 이 표에는 변경 번호와 자동 갱신 결과만 공개합니다.
   권한이 있는 사용자의 브라우저는 연속된 알림을 모아 창고별 재고, 안전재고, 자재 현황판 알림,
   품목 관리 중 보고 있는 화면의 자료를 다시 읽습니다. 편집 중인 칸은 유지합니다.
   숨긴 탭은 돌아올 때 다시 읽습니다. 자료 기준일 경고는 별도 변경인 PR #2와 연동됩니다.

창고별 재고와 안전재고 화면에는 마지막 자동 반영 시각을 한국 시간으로 표시합니다.
최근 반영 실패는 즉시 표시합니다. 평일 07시부터 20시 전까지는 마지막 성공 이후
1시간 넘게 갱신이 없으면 알림이 끊겨도 화면 자체에서 매분 경과 시간을 확인해 경고합니다.
전날부터 멈췄다면 당일 07시부터 시간을 셉니다. 최초 성공 전에는 기록 없음으로 표시합니다.
수동 수정이나 검증 실행은 마지막 자동 반영 시각을 바꾸지 않습니다.
작업자 계정은 작업장 입력 전용이므로 변경 알림을 받지 않습니다.

## 중단 기준과 기록

- 응답 실패, 형식 오류, 0건, 건수 불일치, 10,000건 이상 또는 응답 크기 8 MiB 초과 시 중단합니다.
- 미등록 창고, 중복된 품목과 창고 조합, 창고마다 다른 품목명·규격, 잘못된 수량도 거부합니다.
  음수와 소수는 허용합니다. 수량 절댓값 상한은 10¹²이며 유효 숫자 15자리를 넘는 문자열은 거부합니다.
- 기존 행 수 또는 품목 수의 절반 미만이거나 기존 창고가 서버 매핑에서 빠지면 중단합니다.
  정상적인 전체 조회에서 매핑된 창고만 응답에 없으면 그 창고의 잔량을 0으로 보고 기존 행을 지웁니다.
  전체 행 수와 응답 건수가 일치해도 상위 시스템의 필터로 누락된 창고와 빈 창고는 구분할 수 없습니다.
  운영 전 빈 창고와 재입고를 시험하고 API 계정의 조회 범위를 모든 창고로 확인합니다.
  더 최신 기준일이 있거나 실행 시작 뒤 수정된 행이 있으면 중단합니다.
  **실행 전 수동 보정은 다음 정상 교체 때 덮어씁니다.** 수동 입력과 병행할 때 이 점을 확인합니다.
- 교체 중 오류나 수량 반올림이 발생하면 두 표와 변경 번호를 함께 롤백합니다.
  `ec_sync_runs`에는 실행 ID, 기준일, 모드, 시작·종료, 건수, 상태, 고정 오류 코드만 남깁니다.
  `queued`는 HTTP 요청 등록만 의미합니다. 실제 결과는 `ec_sync_runs`에서 `validated`,
  `success`, `failed`를 확인합니다. 호출 자체가 실패하면 실행 행이 없을 수 있어 예약 기록도 확인합니다.
- 실행·세션 RPC는 `service_role` 전용이며 실행 기록은 `is_ai_owner()`로 조회를 제한합니다.
  `ec_sync_sessions`는 일반 계정에 공개하지 않습니다. 키, 세션 URL, 공급자 오류 원문을
  코드·로그·보드·PR에 남기지 않습니다.

## 서버 설정

실제 값은 담당자가 Supabase 함수의 비밀 설정에 직접 넣습니다.

| 이름 | 용도와 기본값 |
|---|---|
| `ECOUNT_SYNC_ENABLED` | 정확히 `true`일 때만 실행 |
| `ECOUNT_SYNC_TOKEN` | 호출 전용 무작위 토큰. 공백 없이 32자 이상 |
| `ECOUNT_ENV` | `test` 기본, 운영은 `production` |
| `ECOUNT_SYNC_MODE` | `validate` 기본, `apply`는 운영 환경에서만 허용 |
| `ECOUNT_COM_CODE`, `ECOUNT_USER_ID`, `ECOUNT_API_CERT_KEY` | 해당 환경의 이카운트 인증 정보 |
| `ECOUNT_WAREHOUSE_MAP` | 창고 코드와 사이트 창고명을 일대일로 연결하는 JSON 객체 |
| `ECOUNT_SESSION_ERROR_CODES` | 세션 만료로 확인된 `Error.Code` 문자열의 JSON 배열. 기본 `[]` |
| `SUPABASE_URL` | 같은 프로젝트의 표준 Supabase URL |
| `ECOUNT_SYNC_DB_KEY` | 서버 전용 service_role JWT 또는 secret 키 |

세션은 환경과 인증 정보의 해시로 구분하며 회사 자동 로그아웃 설정을 따릅니다.
조회 중 HTTP 401이나 등록된 만료 코드가 오면 세션을 비우고 다음 회차에 로그인합니다.
접속 장애, 호출 제한, 알 수 없는 오류로는 세션을 지우지 않습니다.
만료 코드가 불명확하면 자동 복구되지 않을 수 있습니다. 예약을 중단한 상태에서
공식 문서로 코드를 확인하고 필요 시 관리자가 해당 세션을 지웁니다.

## 시험과 운영 전 확인

```sh
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.3
node --test tests/ecount-sync.test.mjs tests/ecount-sync-db.test.mjs tests/ecount-sync-schedule.test.mjs tests/ecount-sync-integration.test.mjs tests/stock-refresh.test.mjs
```

PGlite를 별도 설치하면 `PGLITE_MODULE`에 `dist/index.js`의 file URL을 지정할 수 있습니다.
가상 응답과 단일 연결 PostgreSQL로 시험합니다. Vault, pg_net, 브라우저 알림은 모의 환경입니다.

1. 코드 검토와 승인 후 별도 시험 프로젝트에서 기존 재고 스키마, `is_ai_owner()`,
   `my_role()` 및 `has_key(text)`를 확인합니다. `sql/ecount_sync.sql`,
   `sql/ecount_stock_revision.sql`, `sql/ecount_sync_schedule.sql` 순으로 적용합니다.
   두 재고 표의 열 타입, 제약, 트리거와 동시 수동 변경을 검증합니다. Realtime publication에
   변경 번호 표가 포함되는지, 승인된 계정이 `safety` 또는 `stockEdit` 권한에 따라 알림을 받는지 확인합니다.
2. `supabase/functions/ecount-sync`의 두 파일을 함께 배포합니다.
   Verify JWT를 끄고 함수 자체의 Bearer 토큰 검사를 유지합니다.
   시험 키와 `test`, `validate` 설정으로만 먼저 실행합니다.
   인증된 설명서와 시험 응답에서 `Data.Datas.SESSION_ID`, `Data.IsSuccess`,
   `Data.TotalCnt`, `Data.Result`, 세션 만료 코드 및 필터 기본값을 확인합니다.
3. 실제 창고 코드와 제품창고·불량창고·검사반·개발창고·사출공정·부자재창고·KNOB Line·원재료창고
   이름을 대조합니다. 미사용 창고, 수량 0인 품목, 불량 재고 등의 포함 범위가
   기존 엑셀 집계와 일치하는지 확인합니다. 창고 매핑을 추정하지 않습니다.
4. 운영 승인 후 운영에서도 `production`과 `validate`로 먼저 대조합니다.
   검증을 마친 뒤에만 `apply`로 전환합니다. 예약을 쓰려면 Vault에 `ecount_sync_url`
   (해당 프로젝트의 `https://<project-ref>.supabase.co/functions/v1/ecount-sync`)과
   `ecount_sync_token` (함수의 호출 토큰과 동일)을 설정합니다.
   pg_cron과 pg_net의 권한과 로그 노출 범위를 확인하고 예약 SQL 끝의 주석 예시로
   작업을 등록합니다. `include_weekends=false`를 유지합니다.
5. 중단 시 `ec_sync_schedule_config.enabled=false`와 `ECOUNT_SYNC_ENABLED=false`를 설정합니다.
   진행 중인 실행의 최종 결과도 확인합니다. 이미 교체된 재고는 자동 복원되지 않습니다.

## 참고 자료

이카운트 공식 안내에서 [재고 조회 간격](https://www.ecount.com/kr/ecount/service/faq-view?page=51&record_sid=86NV7JML1GS78KT),
[최대 조회 건수](https://www.ecount.com/kr/ecount/service/faq-view?category=erp&page=16&record_sid=8717J2APK1G7ME9),
[건수 초과 시 안내 여부](https://www.ecount.com/kr/ecount/service/faq-view?page=41&record_sid=8717J2FHLMD7MFG),
[자동 로그아웃](https://www.ecount.com/kr/ecount/service/faq-view?page=514&record_sid=7WCGSHOID1A1GFV),
[Zone과 시험 순서](https://www.ecount.com/kr/ecount/service/faq-view?page=152&record_sid=7WCRBWQ9VJT1GDS)를 참고했습니다.
세부 JSON은 공개된 [인증 설명 사본](https://github.com/cobbleai/mcp-server-ecount/blob/main/docs/api-common.md)과
[재고 설명 사본](https://github.com/cobbleai/mcp-server-ecount/blob/main/docs/api-inventory.md)을 기준으로 작성했으며 실제 계정 확인이 남아 있습니다.

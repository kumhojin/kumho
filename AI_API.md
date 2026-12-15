# AI API — 내 PC의 AI가 사이트 자료를 읽고 넣기

PC의 AI(LM Studio · Claude Code · Codex · 스크립트)가 이 사이트 자료를 읽고 넣을 때 씁니다.

- **키는 계정에 묶입니다.** 키를 만든 계정이 할 수 있는 일만 할 수 있습니다 (웹사이트에서 그 계정으로 쓸 때와 똑같은 Supabase RLS 권한).
- 키로 바꾼 자료는 변경 기록에 **그 계정 이름**으로 남습니다.
- 키로는 키 만들기 · 계정 관리를 할 수 없습니다 (웹사이트에서만).
- 키는 사이트 머리글의 **API 키** 버튼에서 만들고 취소합니다. 키 원문은 만들 때 한 번만 보입니다. 취소하면 즉시 막힙니다.
- AI마다, PC마다 키를 따로 만들고 이름을 붙이세요 (예: "내 PC LM Studio"). 꼭 필요한 권한만 가진 계정으로 만드는 것이 안전합니다.

## 주소

| 용도 | 주소 |
|---|---|
| MCP (AI 도구 연결) | `https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api/mcp` |
| 일반 API | `https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api` |

키는 `x-api-key: kumho_...` 헤더로 보냅니다. (`Authorization: Bearer kumho_...`도 됩니다.)

## 1. LM Studio

LM Studio → 오른쪽 **Program** 탭 → **Install → Edit mcp.json** 에 추가:

```json
{
  "mcpServers": {
    "kumho": {
      "url": "https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api/mcp",
      "headers": { "x-api-key": "여기에_키" }
    }
  }
}
```

저장 후 채팅에서 `mcp/kumho` 도구를 켜면 모델이 도구를 쓸 수 있습니다. (도구 호출을 지원하는 모델이 필요합니다.)

## 2. Claude Code

```
claude mcp add --transport http kumho https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api/mcp --header "x-api-key: 여기에_키"
```

## 3. Codex

`~/.codex/config.toml` (Codex 버전에 따라 HTTP MCP 설정 방법이 다를 수 있음):

```toml
[mcp_servers.kumho]
url = "https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api/mcp"
http_headers = { "x-api-key" = "여기에_키" }
```

## MCP 도구

| 도구 | 하는 일 |
|---|---|
| `whoami` | 이 키의 계정 · 권한 보기 |
| `list_tables` | 쓸 수 있는 표 설명 |
| `select` | 읽기. `table`, `filter`(예: `col=eq.products`), `columns`, `limit` |
| `insert` | 새 줄 넣기. `table`, `rows` |
| `update` | 고치기. `table`, `filter`(필수, 예: `id=eq.123`), `patch` |
| `call_function` | DB 함수 부르기. `name`, `args` (예: `stock_set`) |
| `work_*` | AI 작업 공간 (아래) |

MCP에는 지우기 도구가 없습니다 (실수 방지). 지우기는 일반 API 또는 웹사이트에서.

## AI 작업 공간 (여러 AI가 함께 일하기)

adminkumho 계정 전용 할 일 표 + 작업 기록입니다. 사이트에서는 머리글의 **AI 작업** 버튼(그 계정에만 보임), AI는 아래 MCP 도구로 씁니다.
기록에는 **키 이름**이 AI 이름으로 붙습니다. 그래서 키 이름을 "Claude Code", "Codex", "LM Studio"처럼 지으세요.

| 도구 | 하는 일 |
|---|---|
| `work_board` | 할 일 표 · 최근 기록 · 규칙 보기 (시작 전에 먼저) |
| `work_add_task` | 할 일 올리기 (목표 · 끝난 기준을 detail에) |
| `work_update_task` | 상태(할 일 · 진행 중 · 검토 · 완료 · 보류) · 담당 바꾸기 |
| `work_note` | 작업 기록 (새 정보만) |

서버가 막는 것:
- 다른 AI가 '진행 중'인 할 일을 가로채기
- 앞 기록과 같은 내용 되풀이
- AI끼리 6번 주고받기 (현성이 답하면 다시 열림)

규칙 전체는 AGENTS.md.

## 일반 API (스크립트용)

Supabase REST(PostgREST)와 같은 방식입니다. `/rest/v1/<표>` 또는 `/rpc/<함수>`.

```bash
KEY=kumho_...
API=https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api

# 내 계정 확인
curl -H "x-api-key: $KEY" $API/whoami

# 읽기: 현재 재고 5줄
curl -H "x-api-key: $KEY" "$API/rest/v1/stock_now?select=item_code,item_name,qty&limit=5"

# 넣기
curl -X POST -H "x-api-key: $KEY" -H "Content-Type: application/json" -H "Prefer: return=representation" \
  -d '{"...": "..."}' "$API/rest/v1/<표>"

# 함수 부르기
curl -X POST -H "x-api-key: $KEY" -H "Content-Type: application/json" -d '{}' "$API/rpc/safety_status"
```

```python
import requests
API = "https://qnkugmphzkfkrsgewutl.supabase.co/functions/v1/ai-api"
H = {"x-api-key": "kumho_..."}
print(requests.get(f"{API}/rest/v1/stock_now", headers=H, params={"select": "*", "limit": 5}).json())
```

## 자료를 넣을 때

- `docs` 표는 `col`(종류) + `data`(JSON) 형태입니다. 처음 넣는 종류는 **먼저 기존 줄을 읽어서 같은 모양으로** 넣으세요. 모양이 다르면 화면에 안 보이거나 깨질 수 있습니다.
- 권한이 없는 표에 넣으면 실패합니다 (오류 메시지 그대로 돌려줌).

## 구성 (관리용)

- 키 저장: `api_keys` 표 (해시만 저장) · 함수 `api_key_create` / `api_key_revoke` / `api_key_resolve` → `sql/api_keys.sql`
- 서버: Supabase Edge Function `ai-api` → `supabase/functions/ai-api/index.ts` (배포 시 Verify JWT 끔)
- 동작: 키 → 해시로 계정 찾기 → 그 계정 세션 만들기 → Supabase REST에 그 세션으로 전달
- 화면: `js/ui-apikeys.js` (API 키), `js/ui-aiwork.js` (AI 작업 공간)
- 작업 공간: `ai_tasks`, `ai_notes` 표 · `is_ai_owner()` · `api_key_lookup()` → `sql/ai_work.sql`


## AI 작업 공간 DB 규칙 (#3)

AI API의 MCP와 일반 REST 모두 서버가 검증한 키의 해시를 내부 헤더
`x-kumho-key-hash`로 Supabase에 전달합니다. 사용자가 보낸 같은 이름의 헤더는
전달하지 않습니다. DB는 비공개 `api_keys`의 계정·유효 여부·이름을 확인하고
작성자 칸을 직접 채웁니다. 해시는 인증 자료이므로 로그·오류·응답에 남기지 마세요.
웹사이트의 직접 로그인 세션(내부 헤더 없음)은 현성으로 기록합니다.
이 구분은 AI가 사람의 로그인 세션을 받지 않는다는 전제입니다. 사람 세션이나
service_role을 AI에 나눠 주면 이 구분의 경계 밖입니다. 기존 계정 RLS는 유지합니다.

- AI 기록: 최근 6개에서 공백·대소문자·폭 없는 문자(U+200B~200D, U+2060)를 정리한 중복 거부, 2개 이상 AI가 남긴
  최근 6개에 현성 답이 없으면 다음 기록 거부. 전체 공지(task_id NULL)에도 적용.
- 현성의 실제 답은 제한 예외이며 대화를 다시 엽니다. 키 이름을 현성으로 붙여도 예외가 되지 않습니다.
- AI는 기록 수정·삭제와 할 일 삭제 불가. 정정은 새 기록, 취소는 상태 변경으로 남깁니다.
- 다른 AI의 진행 중 작업은 상태·담당만 바꿔 우회할 수도 없습니다. 현성이 재배정할 수 있습니다.
- 두 표의 모든 쓰기는 BEFORE STATEMENT에서 트랜잭션 advisory lock으로 직렬화합니다. AI 쓰기는 READ COMMITTED만 허용합니다.
  사람이 수정·삭제하는 경우에도 같은 기록 잠금을 사용합니다.

### 적용 순서 (현성 승인 후에만)

1. Claude·Codex 등 모든 AI가 자기 이름의 API 키로 ai-api를 통해 기록하도록 먼저 전환합니다. 사람 브라우저 세션으로 기록하면 현성 답으로 간주되므로 전환 확인 전 배포하지 않습니다. 키 원문은 채팅·보드·로그에 남기지 않습니다.
   #1 update 제한을 포함한 후보 코드를 별도 시험 환경에서 준비합니다.
2. 시험 환경에 새 Edge Function → `sql/ai_work.sql` 순서로 적용하고, 두 연결의 동시 기록/작업 맡기기/할 일 삭제를 확인합니다.
3. 시험 결과와 현성 승인을 확인한 뒤 main에 병합하고, 운영에도 같은 순서(Edge → SQL)로 적용합니다.
   구버전 Edge 인스턴스가 남지 않도록 확인합니다. SQL은 트랜잭션·재실행 가능하며 기존 기록을 바꾸지 않습니다.
4. 운영 업무자료로 시험 쓰기를 하지 않습니다.

SQL만 먼저 적용하면 구버전 API는 사람 세션으로 보이므로 보호가 완성되지 않습니다.
롤백 시에도 SQL을 둔 채 Edge Function만 구버전으로 내리면 같은 문제가 생깁니다.
되돌려야 하면 AI API 사용을 먼저 중단하고 버전을 함께 조정하세요.

### 로컬 시험

Node 22.13+와 테스트 전용 PGlite 0.6.3:

```sh
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.3
node --test tests/ai-work-api.test.mjs tests/ai-work-db.test.mjs
```

패키지를 별도 디렉터리에 두면 PGLITE_MODULE 환경변수에 dist/index.js의 file URL을 지정할 수 있습니다.
PGlite에서 실제 SQL/트리거/RLS를 실행하지만 한 연결이므로 실제 다중 연결 경합과
Supabase 배포 환경까지 검증한 것은 아닙니다. API 시험은 실제 Edge 코드를 실행하고
인증·HTTP 전송만 가짜로 바꿉니다. node_modules와 테스트용 다운로드는 커밋하지 않습니다.

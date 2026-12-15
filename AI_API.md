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
| `update` | 한 줄 고치기. `table`, `filter`(필수, `id=eq.<값>` 하나만), `patch` |
| `call_function` | DB 함수 부르기. `name`, `args` (예: `stock_set`) |
| `work_*` | AI 작업 공간 (아래) |

`update`의 ID는 영문·숫자·밑줄·하이픈만 허용합니다(UUID 포함). 앞의 `?` 또는 `&` 하나는 생략해도 됩니다. 범위 조건(`id=gt.0`), 여러 ID, 추가 조건·URL 인코딩은 거부합니다. 맞는 줄이 없으면 빈 배열을 돌려줍니다.

DB 요청에 `Prefer: return=representation, handling=strict, max-affected=1`을 보내므로, 같은 ID가 여러 줄에 있어도 전체 변경을 취소하고 오류를 돌려줍니다. PostgREST v13 이상이 필요합니다. 지원하지 않는 서버에서는 제한을 풀고 재시도하지 말고 서버 버전을 확인하세요. 일반 API와 `call_function`의 동작은 이 MCP `update` 제한과 별개입니다.

검증: 저장소에서 `node --test tests/ai-api-update.test.mjs` (Node.js 24 이상). 실제 DB를 바꾸지 않고 MCP 요청부터 REST 요청까지 확인합니다. 배포 후에는 별도 시험 환경에서 여러 줄 변경의 취소도 확인하세요.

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

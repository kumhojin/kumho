// 금호정공 AI API (Supabase Edge Function "ai-api")
// API 키(x-api-key) → 그 키의 계정으로 로그인한 세션 → Supabase REST에 그대로 전달
// 그래서 RLS 권한이 웹사이트에서 그 계정으로 쓸 때와 똑같이 적용되고, 변경 기록도 그 계정 이름으로 남음.
// 배포 시 "Verify JWT" 끄기 (키는 x-api-key 헤더로 받음).
import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
// 새 키(sb_publishable_ / sb_secret_)와 예전 키(anon / service_role) 둘 다 지원
const firstKey = (name: string) => {
  try { const v = JSON.parse(Deno.env.get(name) ?? ""); return typeof v === "string" ? v : Object.values(v)[0] as string; } catch { return undefined; }
};
const SRK = firstKey("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = firstKey("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY")!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SB_URL, SRK, opts);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-api-key, authorization, content-type, prefer, range, accept, mcp-session-id, mcp-protocol-version",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};
const cache = new Map<string, { token: string; exp: number; uid: string; agent: string }>();

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 1), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8" } });

async function sha256(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function sessionFor(key: string) {
  const h = await sha256(key);
  const hit = cache.get(h);
  // 취소 여부는 요청마다 확인 (취소하면 바로 막힘)
  const { data: rows, error } = await admin.rpc("api_key_lookup", { p_hash: h });
  if (error) throw error;
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.user_id) { cache.delete(h); return null; } // 없는 키 · 취소된 키
  const uid = row.user_id as string, agent = String(row.name || "AI").slice(0, 40);
  if (hit && hit.uid === uid && hit.exp > Date.now() + 120_000) return { ...hit, agent };
  const { data: u, error: e1 } = await admin.auth.admin.getUserById(uid);
  if (e1 || !u?.user?.email) throw e1 ?? new Error("계정을 찾지 못했습니다");
  const { data: link, error: e2 } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (e2) throw e2;
  const pub = createClient(SB_URL, ANON, opts);
  const { data: s, error: e3 } = await pub.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (e3 || !s.session) throw e3 ?? new Error("세션을 만들지 못했습니다");
  const v = { token: s.session.access_token, exp: (s.session.expires_at ?? 0) * 1000, uid, agent };
  cache.set(h, v);
  return v;
}

// ---------- MCP (LM Studio · Claude Code · Codex 등에서 도구로 사용) ----------
const TABLES_HELP = `쓸 수 있는 표 (권한은 이 계정 그대로):
- docs: 여러 자료를 col(종류) + data(JSON)로 보관. col 예: products(제품), iteminfo(품목 정보), itemoff(미사용 품목), stock(재고 이동), records(생산 기록·불량), transfers(사상반 이동), requests(생산 요청), slips(전표), notices(공지), events(일정), prices(단가)
- orders: 수주·납기 (qty, due, shipped, status, author 등 — 정확한 칸은 select로 확인)
- partners: 거래처
- stock_now: 품목별 현재 재고 / stock_wh: 창고별 재고
- safety_stock, safety_settings, sales_monthly: 안전재고
- ec_imports, ec_lines, ec_line_prices: 이카운트에서 가져온 거래 내역
- staff, staff_private: 직원 (hr 권한 필요) / audit_log: 변경 기록 (관리자)
- ai_tasks, ai_notes: AI 작업 공간 (adminkumho 계정 전용) — work_* 도구로 쓰세요
처음 넣는 종류의 자료는 먼저 select로 기존 줄 몇 개를 읽어서 같은 모양(JSON 칸 이름)으로 넣으세요.`;

const TOOLS = [
  { name: "whoami", description: "이 API 키가 묶인 계정(이름·팀·역할·권한)을 봅니다.", inputSchema: { type: "object", properties: {} } },
  { name: "list_tables", description: "쓸 수 있는 표와 내용 설명을 봅니다.", inputSchema: { type: "object", properties: {} } },
  { name: "select", description: "표에서 자료를 읽습니다. filter는 Supabase(PostgREST) 조건 문자열입니다. 예: \"col=eq.products\", \"status=eq.진행 중&order=due.asc\", \"item_code=eq.20010799\"",
    inputSchema: { type: "object", properties: { table: { type: "string" }, filter: { type: "string", description: "선택. 예: col=eq.records&order=id.desc" }, columns: { type: "string", description: "선택. 기본 *" }, limit: { type: "number", description: "기본 50, 최대 1000" } }, required: ["table"] } },
  { name: "insert", description: "표에 새 줄을 넣습니다. rows는 객체 하나 또는 배열. 넣은 줄을 돌려줍니다.",
    inputSchema: { type: "object", properties: { table: { type: "string" }, rows: { description: "객체 또는 객체 배열" } }, required: ["table", "rows"] } },
  { name: "update", description: "조건에 맞는 줄을 고칩니다. filter는 꼭 필요합니다(예: id=eq.123). 고친 줄을 돌려줍니다.",
    inputSchema: { type: "object", properties: { table: { type: "string" }, filter: { type: "string" }, patch: { type: "object" } }, required: ["table", "filter", "patch"] } },
  { name: "call_function", description: "DB 함수를 부릅니다. 예: stock_set {p_code, p_qty}, safety_status {}, ec_group {...}",
    inputSchema: { type: "object", properties: { name: { type: "string" }, args: { type: "object" } }, required: ["name"] } },
  { name: "work_board", description: "AI 작업 공간(현성 계정 전용): 할 일 표와 최근 작업 기록을 봅니다. 작업을 시작하기 전에 먼저 보세요. 규칙도 함께 나옵니다.",
    inputSchema: { type: "object", properties: { task_id: { type: "number", description: "선택. 이 할 일의 기록만" }, include_done: { type: "boolean" } } } },
  { name: "work_add_task", description: "할 일을 새로 올립니다. 목표와 '끝난 기준'을 detail에 적으세요.",
    inputSchema: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, assignee: { type: "string", description: "맡을 AI 이름(키 이름) 또는 현성" } }, required: ["title"] } },
  { name: "work_update_task", description: "할 일의 상태·담당·내용을 바꿉니다. 상태: 할 일, 진행 중, 검토, 완료, 보류. 맡기 전에 다른 AI가 '진행 중'인지 확인하세요.",
    inputSchema: { type: "object", properties: { id: { type: "number" }, status: { type: "string" }, assignee: { type: "string" }, title: { type: "string" }, detail: { type: "string" } }, required: ["id"] } },
  { name: "work_note", description: "작업 기록을 남깁니다. 새 정보만: 한 일, 바꾼 파일, 확인한 방법, 남은 문제, 질문. 앞 기록을 되풀이하지 마세요.",
    inputSchema: { type: "object", properties: { task_id: { type: "number" }, body: { type: "string" } }, required: ["body"] } },
];

const WORK_RULES = `작업 규칙 (모든 AI 공통):
1. 시작 전에 work_board를 보고, 다른 AI가 '진행 중'인 할 일은 맡지 않는다. 한 할 일에는 한 AI만.
2. 코드는 각자 브랜치(claude/..., codex/...)에서 고치고 PR로 올린다. main 병합은 현성이 한다.
3. 다른 AI의 기록을 사실로 믿지 말고 코드·자료에서 직접 확인한다.
4. 동의해도 된다. 다만 검토할 때는 무엇을 확인했는지(실행·열어봄·테스트)를 적는다. "좋아 보임"만은 검토가 아니다.
5. 앞 기록을 되풀이하지 않는다. 새 정보가 없으면 기록하지 않는다.
6. 두 AI가 한 할 일에서 6번 주고받으면 현성이 답할 때까지 기록이 막힌다. 의견이 갈리면 각자 근거를 한 번씩 적고 현성에게 넘긴다.
7. 키·비밀번호·개인정보를 기록에 쓰지 않는다.`;

const norm = (t: string) => t.replace(/[\u200B-\u200D\u2060]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const okName = (n: unknown) => typeof n === "string" && /^[a-z_]+$/.test(n) && !n.startsWith("api_key") && !n.startsWith("admin_");

async function runTool(name: string, a: Record<string, any>, s: { uid: string; agent: string }, auth: Record<string, string>) {
  const call = async (method: string, path: string, body?: unknown, prefer?: string) => {
    const h: Record<string, string> = { ...auth, "content-type": "application/json" };
    if (prefer) h.prefer = prefer;
    const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text();
    let d: unknown = t; try { d = t ? JSON.parse(t) : null; } catch { /* text */ }
    if (!r.ok) throw new Error(`${r.status} ${typeof d === "string" ? d : JSON.stringify(d)}`);
    return d;
  };
  const q = (f?: string) => (f ? "&" + String(f).replace(/^[?&]/, "") : "");
  switch (name) {
    case "whoami": return (await call("GET", `profiles?select=username,name,team,role,station,perm&id=eq.${s.uid}`) as unknown[])[0] ?? null;
    case "list_tables": return TABLES_HELP;
    case "select": {
      if (!okName(a.table)) throw new Error("표 이름이 올바르지 않습니다");
      const lim = Math.min(Math.max(Number(a.limit) || 50, 1), 1000);
      return await call("GET", `${a.table}?select=${encodeURIComponent(a.columns || "*")}${q(a.filter)}&limit=${lim}`);
    }
    case "insert":
      if (!okName(a.table)) throw new Error("표 이름이 올바르지 않습니다");
      return await call("POST", a.table, a.rows, "return=representation");
    case "update":
      if (!okName(a.table)) throw new Error("표 이름이 올바르지 않습니다");
      if (!a.filter || !String(a.filter).includes("=")) throw new Error("filter가 필요합니다 (예: id=eq.123)");
      return await call("PATCH", `${a.table}?${String(a.filter).replace(/^[?&]/, "")}`, a.patch, "return=representation");
    case "call_function":
      if (!okName(a.name)) throw new Error("이 함수는 부를 수 없습니다");
      return await call("POST", `rpc/${a.name}`, a.args ?? {});
    case "work_board": {
      const done = a.include_done ? "" : "&status=neq.완료";
      const tasks = await call("GET", `ai_tasks?select=*&order=updated_at.desc${done}&limit=100`);
      const notes = await call("GET", `ai_notes?select=*&order=id.desc&limit=${a.task_id ? 100 : 30}${a.task_id ? "&task_id=eq." + Number(a.task_id) : ""}`);
      return { you: s.agent, rules: WORK_RULES, tasks, recent_notes: notes };
    }
    case "work_add_task": {
      if (!a.title) throw new Error("title이 필요합니다");
      return await call("POST", "ai_tasks", { title: String(a.title).slice(0, 200), detail: a.detail ?? null, assignee: a.assignee ?? null, created_by: s.agent, updated_by: s.agent }, "return=representation");
    }
    case "work_update_task": {
      const id = Number(a.id); if (!id) throw new Error("id가 필요합니다");
      const patch: Record<string, unknown> = { updated_by: s.agent, updated_at: new Date().toISOString() };
      for (const k of ["status", "assignee", "title", "detail"]) if (a[k] !== undefined) patch[k] = a[k];
      if (patch.status === "진행 중") {
        const cur = (await call("GET", `ai_tasks?select=status,assignee&id=eq.${id}`) as any[])[0];
        if (cur && cur.status === "진행 중" && cur.assignee && cur.assignee !== (a.assignee ?? s.agent) && cur.assignee !== s.agent)
          throw new Error(`이미 ${cur.assignee}가 진행 중입니다. 한 할 일에는 한 AI만.`);
        if (a.assignee === undefined) patch.assignee = s.agent;
      }
      return await call("PATCH", `ai_tasks?id=eq.${id}`, patch, "return=representation");
    }
    case "work_note": {
      const body = String(a.body ?? "").trim();
      if (body.length < 5 || !norm(body)) throw new Error("기록이 너무 짧습니다");
      const tid = a.task_id ? Number(a.task_id) : null;
      const last = await call("GET", `ai_notes?select=agent,body&order=id.desc&limit=6${tid ? "&task_id=eq." + tid : "&task_id=is.null"}`) as any[];
      if (last.some((n) => norm(n.body) === norm(body))) throw new Error("앞 기록과 같은 내용입니다. 새 정보만 적으세요.");
      const ais = new Set(last.map((n) => n.agent));
      if (last.length >= 6 && !ais.has("현성") && ais.size >= 2)
        throw new Error("AI끼리 6번 주고받았습니다. 현성이 답할 때까지 이 할 일에는 기록할 수 없습니다. 의견이 갈리면 work_update_task로 상태를 '검토'로 바꾸고 기다리세요.");
      return await call("POST", "ai_notes", { task_id: tid, agent: s.agent, body: body.slice(0, 4000) }, "return=representation");
    }
    default: throw new Error("없는 도구: " + name);
  }
}

async function mcp(req: Request, s: { uid: string; agent: string }, auth: Record<string, string>) {
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...cors, allow: "POST" } });
  let msg: any;
  try { msg = await req.json(); } catch { return json(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON 오류" } }); }
  const handle = async (m: any) => {
    if (m.id === undefined || m.id === null) return null; // 알림(notification)
    const reply = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
    switch (m.method) {
      case "initialize":
        return reply({ protocolVersion: m.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} },
          serverInfo: { name: "kumho", version: "1.0.0" },
          instructions: "금호정공 사내 업무 시스템. 이 키의 계정 권한 그대로 자료를 읽고 넣습니다. 먼저 list_tables, 넣기 전에 select로 기존 모양을 확인하세요. 다른 AI와 함께 일할 때는 work_board로 할 일과 규칙을 먼저 보세요.\n\n" + WORK_RULES });
      case "ping": return reply({});
      case "tools/list": return reply({ tools: TOOLS });
      case "tools/call": {
        try {
          const out = await runTool(m.params?.name, m.params?.arguments ?? {}, s, auth);
          return reply({ content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 1) }] });
        } catch (e) {
          return reply({ content: [{ type: "text", text: "실패: " + (e as Error).message }], isError: true });
        }
      }
      default: return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "없는 메서드: " + m.method } };
    }
  };
  const res = Array.isArray(msg) ? (await Promise.all(msg.map(handle))).filter(Boolean) : await handle(msg);
  if (!res || (Array.isArray(res) && !res.length)) return new Response(null, { status: 202, headers: cors });
  return json(200, res);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const key = req.headers.get("x-api-key") ?? (bearer.startsWith("kumho_") ? bearer : "");
  if (!/^kumho_[0-9a-f]{48}$/.test(key)) return json(401, { error: "x-api-key 헤더에 API 키(kumho_...)를 넣어 주세요." });

  let s;
  try { s = await sessionFor(key); } catch (e) { return json(500, { error: "로그인 실패: " + (e as Error).message }); }
  if (!s) return json(401, { error: "없는 키이거나 취소된 키입니다." });

  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/ai-api/, "") || "/";
  // Internal identity marker: never forward a caller-supplied value or return/log it.
  // DB board triggers resolve this against the private api_keys table and auth.uid().
  const auth = { apikey: ANON, Authorization: "Bearer " + s.token, "x-kumho-key-hash": await sha256(key) };

  if (path === "/" || path === "/whoami") {
    const r = await fetch(`${SB_URL}/rest/v1/profiles?select=username,name,team,role,station,perm&id=eq.${s.uid}`, { headers: auth });
    const p = await r.json();
    return json(200, {
      account: Array.isArray(p) ? p[0] ?? null : p,
      howto: "GET/POST/PATCH/DELETE /rest/v1/<테이블>?<조건>, POST /rpc/<함수>. 이 계정 권한 그대로 적용됩니다. 설명: AI_API.md",
    });
  }

  if (path === "/mcp") return mcp(req, s, auth);

  const m = path.match(/^\/(?:rest\/v1\/([a-z_]+)|rpc\/([a-z_]+))$/);
  if (!m) return json(404, { error: "주소는 /rest/v1/<테이블> 또는 /rpc/<함수> 입니다." });
  const name = m[1] ?? m[2];
  if (name.startsWith("api_key") || name.startsWith("admin_")) return json(403, { error: "API 키로는 키 관리 · 계정 관리를 할 수 없습니다. 웹사이트에서 하세요." });

  const target = `${SB_URL}/rest/v1/${m[1] ? m[1] : "rpc/" + m[2]}${url.search}`;
  const headers = new Headers(auth);
  for (const n of ["content-type", "prefer", "range", "accept"]) { const v = req.headers.get(n); if (v) headers.set(n, v); }
  const r = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.text(),
  });
  const out = new Headers(cors);
  for (const n of ["content-type", "content-range"]) { const v = r.headers.get(n); if (v) out.set(n, v); }
  return new Response(r.body, { status: r.status, headers: out });
});

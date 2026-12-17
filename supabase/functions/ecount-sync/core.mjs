// No credentials, session IDs, provider text, or inventory rows are logged/returned.
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value) => createHash('sha256').update(value).digest();

export class SyncError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = (code) => {
  throw new SyncError(code);
};
const SAFE_CODES = new Set([
  'config_invalid',
  'auth_failed',
  'zone_failed',
  'login_failed',
  'inventory_failed',
  'response_invalid',
  'warehouse_unmapped',
  'request_timeout',
  'snapshot_incomplete',
  'quantity_invalid',
]);
export const kstDate = (now) => new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
const text = (value, max, required = false) => {
  if (value == null && !required) return '';
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /\p{Cc}/u.test(value) ||
    (required && !value.trim())
  )
    fail('response_invalid');
  return value.trim();
};
export function config(env) {
  const get = (k) => env(k) || '';
  const mode = get('ECOUNT_SYNC_MODE') || 'validate',
    environment = get('ECOUNT_ENV') || 'test';
  if (
    !['validate', 'apply'].includes(mode) ||
    !['test', 'production'].includes(environment) ||
    (mode === 'apply' && environment !== 'production')
  )
    fail('config_invalid');
  const required = (k) => {
    const v = get(k);
    if (!v.trim()) fail('config_invalid');
    return v;
  };
  const sb = required('SUPABASE_URL');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(sb)) fail('config_invalid');
  const map = JSON.parse(get('ECOUNT_WAREHOUSE_MAP') || 'null');
  if (!map || Array.isArray(map) || typeof map !== 'object' || !Object.keys(map).length)
    fail('config_invalid');
  const names = new Set();
  for (const [code, name] of Object.entries(map)) {
    if (
      !code.trim() ||
      code !== code.trim() ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 100 ||
      names.has(name) ||
      name !== name.trim()
    )
      fail('config_invalid');
    names.add(name);
  }
  const sessionCodes = JSON.parse(get('ECOUNT_SESSION_ERROR_CODES') || '[]');
  if (
    !Array.isArray(sessionCodes) ||
    sessionCodes.some((x) => typeof x !== 'string' || !/^[-A-Za-z0-9_.]{1,64}$/.test(x))
  )
    fail('config_invalid');
  return {
    mode,
    environment,
    map,
    sessionCodes,
    sb: sb.replace(/\/$/, ''),
    dbKey: required('ECOUNT_SYNC_DB_KEY'),
    com: required('ECOUNT_COM_CODE'),
    user: required('ECOUNT_USER_ID'),
    cert: required('ECOUNT_API_CERT_KEY'),
  };
}
export function normalizeSnapshot(payload, map) {
  if (String(payload?.Status) !== '200' || payload.Error != null || payload?.Data?.IsSuccess !== true)
    fail('inventory_failed');
  const data = payload.Data,
    rows = data.Result;
  if (
    !['number', 'string'].includes(typeof data.TotalCnt) ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length >= 10000 ||
    !/^\d+$/.test(String(data.TotalCnt)) ||
    Number(data.TotalCnt) !== rows.length
  )
    fail('snapshot_incomplete');
  const seen = new Set(),
    products = new Map();
  return rows.map((r) => {
    if (!r || typeof r !== 'object') fail('response_invalid');
    const item_code = text(r.PROD_CD, 100, true),
      code = text(r.WH_CD, 100, true);
    if (!Object.hasOwn(map, code)) fail('warehouse_unmapped');
    const wh = map[code],
      key = JSON.stringify([item_code, wh]);
    if (seen.has(key)) fail('response_invalid');
    seen.add(key);
    const raw = r.BAL_QTY;
    if (
      !['string', 'number'].includes(typeof raw) ||
      !/^[-+]?\d+(?:\.\d+)?$/.test(String(raw)) ||
      !Number.isFinite(Number(raw)) ||
      Math.abs(Number(raw)) > 1e12
    )
      fail('quantity_invalid');
    // Reject precision loss before converting decimal strings to JSON numbers.
    const significant = String(raw)
      .replace(/^[-+]/, '')
      .replace('.', '')
      .replace(/^0+|0+$/g, '');
    if (significant.length > 15 || (significant && Math.abs(Number(raw)) < 1e-12))
      fail('quantity_invalid');
    const item_name = text(r.PROD_DES, 500),
      spec = text(r.PROD_SIZE_DES, 500);
    const details = JSON.stringify([item_name, spec]);
    if (products.has(item_code) && products.get(item_code) !== details) fail('response_invalid');
    products.set(item_code, details);
    return { item_code, wh, qty: Number(raw), item_name, spec };
  });
}
async function jsonPost(fetcher, url, body, headers, code) {
  try {
    const response = await fetcher(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    if (code === 'inventory_failed' && response.status === 401) fail('auth_failed');
    if (!response.ok) fail(code);
    // Bound response size, including chunked bodies, without dumping provider output.
    const reader = response.body?.getReader();
    if (!reader) fail(code);
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 8 * 1024 * 1024) {
          await reader.cancel();
          fail('snapshot_incomplete');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      fail(code);
    }
  } catch (e) {
    if (e instanceof SyncError) throw e;
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') fail('request_timeout');
    fail(code);
  }
}
export async function readEcount(c, date, fetcher, sessionStore) {
  const prefix = c.environment === 'test' ? 'sboapi' : 'oapi';
  let cached = sessionStore ? await sessionStore.get() : null;
  if (
    cached !== null &&
    (!cached ||
      typeof cached.zone !== 'string' ||
      !/^[A-Za-z0-9]{1,4}$/.test(cached.zone || '') ||
      typeof cached.session !== 'string' ||
      !cached.session ||
      cached.session.length > 2000)
  )
    fail('response_invalid');
  if (!cached) {
    const zone = await jsonPost(
      fetcher,
      `https://${prefix}.ecount.com/OAPI/V2/Zone`,
      { COM_CODE: c.com },
      {},
      'zone_failed',
    );
    if (
      String(zone?.Status) !== '200' ||
      zone.Error != null ||
      typeof zone?.Data?.ZONE !== 'string' ||
      !/^[A-Za-z0-9]{1,4}$/.test(zone?.Data?.ZONE || '')
    )
      fail('zone_failed');
    const z = zone.Data.ZONE;
    const login = await jsonPost(
      fetcher,
      `https://${prefix}${z}.ecount.com/OAPI/V2/OAPILogin`,
      { COM_CODE: c.com, USER_ID: c.user, API_CERT_KEY: c.cert, LAN_TYPE: 'ko-KR', ZONE: z },
      {},
      'login_failed',
    );
    if (String(login?.Status) !== '200' || login.Error != null || login?.Data?.Code !== '00')
      fail('login_failed');
    const session = login?.Data?.Datas?.SESSION_ID;
    if (typeof session !== 'string' || !session || session.length > 2000) fail('login_failed');
    cached = { zone: z, session };
    if (sessionStore) await sessionStore.put(cached);
  }
  try {
    const payload = await jsonPost(
      fetcher,
      `https://${prefix}${cached.zone}.ecount.com/OAPI/V2/InventoryBalance/GetListInventoryBalanceStatusByLocation?SESSION_ID=${encodeURIComponent(cached.session)}`,
      { BASE_DATE: date.replaceAll('-', ''), PROD_CD: '', WH_CD: '' },
      {},
      'inventory_failed',
    );
    const errorCode = payload?.Error?.Code;
    if (['string', 'number'].includes(typeof errorCode) && c.sessionCodes.includes(String(errorCode)))
      fail('auth_failed');
    return normalizeSnapshot(payload, c.map);
  } catch (e) {
    // Keep the session on rate limits, transport failures, and unrecognized provider errors.
    if (e?.code === 'auth_failed' && sessionStore) await sessionStore.clear();
    throw e;
  }
}
export function createHandler({ env, fetcher = fetch, now = () => new Date() }) {
  const reply = (status, body) =>
    Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
  return async (req) => {
    if (req.method !== 'POST') return reply(405, { error_code: 'method_not_allowed' });
    const token = env('ECOUNT_SYNC_TOKEN');
    if (!token || token.length < 32) return reply(503, { error_code: 'config_invalid' });
    if (!timingSafeEqual(digest(req.headers.get('authorization') ?? ''), digest('Bearer ' + token)))
      return reply(401, { error_code: 'unauthorized' });
    if (env('ECOUNT_SYNC_ENABLED') !== 'true') return reply(503, { error_code: 'disabled' });
    let c;
    try {
      c = config(env);
    } catch {
      return reply(503, { error_code: 'config_invalid' });
    }
    const date = kstDate(now());
    let runId;
    const dbHeaders = { apikey: c.dbKey };
    if (!c.dbKey.startsWith('sb_secret_')) dbHeaders.Authorization = 'Bearer ' + c.dbKey;
    const rpc = (name, args) =>
      jsonPost(fetcher, c.sb + '/rest/v1/rpc/' + name, args, dbHeaders, 'upstream_failed');
    try {
      const start = await rpc('ecount_sync_begin', { p_as_of: date, p_mode: c.mode });
      if (start?.status === 'skipped') return reply(200, { status: 'skipped' });
      if (start?.status !== 'started' || typeof start.run_id !== 'string') fail('upstream_failed');
      runId = start.run_id;
      const hash = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify([c.environment, c.com, c.user, c.cert])),
      );
      const identity = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
      const rows = await readEcount(c, date, fetcher, {
        get: () => rpc('ecount_session_get', { p_identity: identity }),
        put: (session) =>
          rpc('ecount_session_put', {
            p_identity: identity,
            p_zone: session.zone,
            p_session: session.session,
          }),
        clear: () => rpc('ecount_session_clear', { p_identity: identity }),
      });
      const done = await rpc('ecount_stock_apply', {
        p_rows: rows,
        p_as_of: date,
        p_run_id: runId,
        p_mapped_warehouses: Object.values(c.map),
      });
      if (done?.ok !== true || done.status !== (c.mode === 'apply' ? 'success' : 'validated')) {
        // DB logs its own detailed fixed validation code; never pass arbitrary responses through.
        return reply(422, { status: 'failed', run_id: runId, error_code: 'snapshot_rejected' });
      }
      return reply(200, { status: done.status, run_id: runId, as_of: date, rows: rows.length });
    } catch (e) {
      const code = SAFE_CODES.has(e?.code) ? e.code : 'upstream_failed';
      if (runId) {
        try {
          await rpc('ecount_sync_fail', { p_run_id: runId, p_error_code: code });
        } catch {
          /* stale running lease expires; never expose credentials */
        }
      }
      return reply(502, { status: 'failed', ...(runId ? { run_id: runId } : {}), error_code: code });
    }
  };
}

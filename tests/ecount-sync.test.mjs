import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler, normalizeSnapshot, kstDate } from '../supabase/functions/ecount-sync/core.mjs';
const sample = {
  WH_CD: 'TEST-W',
  PROD_CD: 'TEST-P',
  PROD_DES: '시험 품목',
  PROD_SIZE_DES: '시험',
  BAL_QTY: '12.5',
};
const snapshot = (rows) => ({
  Status: '200',
  Error: null,
  Data: { IsSuccess: true, TotalCnt: rows.length, Result: rows },
});
const mapping = { 'TEST-W': '제품창고' };
function server(overrides = {}, responses = {}) {
  const values = {
    ECOUNT_SYNC_ENABLED: 'true',
    ECOUNT_SYNC_TOKEN: 'x'.repeat(40),
    ECOUNT_SYNC_MODE: 'validate',
    ECOUNT_ENV: 'test',
    SUPABASE_URL: 'https://test-project.supabase.co',
    ECOUNT_SYNC_DB_KEY: 'db-secret',
    ECOUNT_COM_CODE: 'synthetic-company',
    ECOUNT_USER_ID: 'synthetic-user',
    ECOUNT_API_CERT_KEY: 'cert-secret',
    ECOUNT_WAREHOUSE_MAP: JSON.stringify(mapping),
    ...overrides,
  };
  const calls = [];
  const fetcher = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, body, opts });
    const key = url.includes('ecount_session_get')
      ? 'sessionGet'
      : url.includes('ecount_session_put')
        ? 'sessionPut'
        : url.includes('ecount_session_clear')
          ? 'sessionClear'
          : url.includes('ecount_sync_begin')
            ? 'begin'
            : url.includes('/Zone')
              ? 'zone'
              : url.includes('/OAPILogin')
                ? 'login'
                : url.includes('GetListInventory')
                  ? 'inventory'
                  : url.includes('ecount_stock_apply')
                    ? 'apply'
                    : 'fail';
    const defaults = {
      sessionGet: null,
      sessionPut: { ok: true },
      sessionClear: { ok: true },
      begin: { status: 'started', run_id: '00000000-0000-0000-0000-000000000001' },
      zone: { Status: '200', Error: null, Data: { ZONE: 'A' } },
      login: {
        Status: '200',
        Error: null,
        Data: { Code: '00', Datas: { SESSION_ID: 'session-secret' } },
      },
      inventory: snapshot([sample]),
      apply: { ok: true, status: values.ECOUNT_SYNC_MODE === 'apply' ? 'success' : 'validated' },
      fail: { ok: true },
    };
    const response = Object.hasOwn(responses, key) ? responses[key] : defaults[key];
    if (response instanceof Error) throw response;
    return response instanceof Response ? response : Response.json(response);
  };
  const handler = createHandler({
    env: (k) => values[k],
    fetcher,
    now: () => new Date('2026-12-14T22:00:00Z'),
  });
  return {
    calls,
    run: (auth = 'Bearer ' + values.ECOUNT_SYNC_TOKEN, method = 'POST') =>
      handler(new Request('https://test.invalid', { method, headers: { authorization: auth } })),
  };
}
test('KST date crosses UTC midnight correctly', () =>
  assert.equal(kstDate(new Date('2026-12-14T22:00:00Z')), '2026-12-15'));
test('valid snapshot preserves decimals and negative stock', () =>
  assert.equal(normalizeSnapshot(snapshot([{ ...sample, BAL_QTY: '-1.25' }]), mapping)[0].qty, -1.25));
for (const value of ['', null, true, 'NaN', 'Infinity', '1,234', 1e20])
  test('invalid quantity ' + value, () =>
    assert.throws(
      () => normalizeSnapshot(snapshot([{ ...sample, BAL_QTY: value }]), mapping),
      /quantity_invalid/,
    ),
  );
test('unknown warehouse and duplicate stock keys fail closed', () => {
  assert.throws(() => normalizeSnapshot(snapshot([sample]), {}), /warehouse_unmapped/);
  assert.throws(() => normalizeSnapshot(snapshot([sample, sample]), mapping), /response_invalid/);
});
test('empty, count mismatch and silent 10,000-row cap are rejected', () => {
  for (const p of [
    snapshot([]),
    { ...snapshot([sample]), Data: { ...snapshot([sample]).Data, TotalCnt: 2 } },
    snapshot(Array(10000).fill(sample)),
  ])
    assert.throws(() => normalizeSnapshot(p, mapping), /snapshot_incomplete/);
});
test('default validation calls Zone/Login/all stock and passes mode without replacing', async () => {
  const s = server(),
    r = await s.run();
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.status, 'validated');
  assert.equal(s.calls[0].body.p_mode, 'validate');
  assert.match(s.calls.find((c) => c.url.includes('/Zone')).url, /sboapi\.ecount/);
  assert.match(s.calls.find((c) => c.url.includes('/OAPILogin')).url, /sboapiA/);
  assert.equal(s.calls.find((c) => c.url.includes('GetListInventory')).body.BASE_DATE, '20261215');
  assert.equal(s.calls.find((c) => c.url.includes('GetListInventory')).body.WH_CD, '');
  assert.equal(s.calls.find((c) => c.url.includes('ecount_stock_apply')).body.p_rows[0].wh, '제품창고');
  for (const c of s.calls) assert.equal(c.opts.redirect, 'error');
  assert.doesNotMatch(JSON.stringify(out), /secret|synthetic/);
});
test('production apply must be explicitly configured', async () => {
  const s = server({ ECOUNT_ENV: 'production', ECOUNT_SYNC_MODE: 'apply' });
  assert.equal((await (await s.run()).json()).status, 'success');
  assert.match(s.calls.find((c) => c.url.includes('/Zone')).url, /https:\/\/oapi\.ecount/);
});
test('test-server apply, malformed mapping, missing credentials fail before network', async () => {
  for (const patch of [
    { ECOUNT_SYNC_MODE: 'apply' },
    { ECOUNT_WAREHOUSE_MAP: '{' },
    { ECOUNT_API_CERT_KEY: '' },
  ]) {
    const s = server(patch);
    assert.equal((await s.run()).status, 503);
    assert.equal(s.calls.length, 0);
  }
});
test('unauthorized, disabled and non-POST requests make no network calls', async () => {
  const a = server();
  assert.equal((await a.run('Bearer wrong')).status, 401);
  assert.equal((await a.run(undefined, 'GET')).status, 405);
  assert.equal(a.calls.length, 0);
  const b = server({ ECOUNT_SYNC_ENABLED: '' });
  assert.equal((await b.run()).status, 503);
  assert.equal(b.calls.length, 0);
});
test('cooldown skip makes no Ecount calls', async () => {
  const s = server({}, { begin: { status: 'skipped' } });
  assert.equal((await (await s.run()).json()).status, 'skipped');
  assert.equal(s.calls.length, 1);
});
for (const [key, value] of [
  ['zone', { Status: '200', Data: { ZONE: 'evil.example/' } }],
  ['login', { Status: '200', Error: { message: 'cert-secret' } }],
  ['inventory', { Status: '200', Error: { message: 'session-secret' } }],
  ['inventory', new Error('cert-secret')],
])
  test(key + ' failure preserves stock and redacts provider details', async () => {
    const s = server({}, { [key]: value }),
      r = await s.run();
    assert.equal(r.status, 502);
    assert.ok(!s.calls.some((c) => c.url.includes('ecount_stock_apply')));
    assert.ok(s.calls.at(-1).url.includes('ecount_sync_fail'));
    assert.doesNotMatch(await r.text(), /secret/);
  });
test('DB snapshot rejection is not reported as success', async () => {
  const s = server({}, { apply: { ok: false, status: 'failed', error_code: 'row_count_drop' } });
  assert.equal((await s.run()).status, 422);
});
test('timeout is recorded as a fixed code and no stock apply occurs', async () => {
  const s = server({}, { inventory: new DOMException('secret', 'TimeoutError') });
  assert.equal((await (await s.run()).json()).error_code, 'request_timeout');
  assert.equal(s.calls.at(-1).body.p_error_code, 'request_timeout');
});

test('cached session avoids login and zone calls', async () => {
  const s = server({}, { sessionGet: { zone: 'A', session: 'session-secret' } });
  assert.equal((await s.run()).status, 200);
  assert.ok(!s.calls.some((c) => c.url.includes('/Zone') || c.url.includes('/OAPILogin')));
});
test('failed cached session is cleared without retrying inventory or logging in', async () => {
  const s = server(
    { ECOUNT_SESSION_ERROR_CODES: '["expired"]' },
    {
      sessionGet: { zone: 'A', session: 'session-secret' },
      inventory: { Status: '200', Error: { Code: 'expired' } },
    },
  );
  assert.equal((await s.run()).status, 502);
  assert.equal(s.calls.filter((c) => c.url.includes('GetListInventory')).length, 1);
  assert.ok(s.calls.some((c) => c.url.includes('ecount_session_clear')));
  assert.ok(!s.calls.some((c) => c.url.includes('/OAPILogin')));
});
test('credential identity is hashed and changes on key rotation', async () => {
  const a = server(),
    b = server({ ECOUNT_API_CERT_KEY: 'rotated-secret' });
  await a.run();
  await b.run();
  const get = (s) => s.calls.find((c) => c.url.includes('ecount_session_get')).body.p_identity;
  assert.match(get(a), /^[a-f0-9]{64}$/);
  assert.notEqual(get(a), get(b));
});

test('only authentication failures clear a cached session, never retry immediately', async () => {
  for (const [inventory, clear] of [
    [new Response('', { status: 401 }), true],
    [new Response('', { status: 429 }), false],
    [new Response('bad json'), false],
    [new Error('network'), false],
    [{ Status: '200', Error: { Code: 'unknown' } }, false],
  ]) {
    const s = server({}, { sessionGet: { zone: 'A', session: 'fixture' }, inventory });
    const r = await s.run();
    assert.equal(r.status, 502);
    assert.equal(
      s.calls.some((c) => c.url.includes('ecount_session_clear')),
      clear,
    );
    assert.equal(s.calls.filter((c) => c.url.includes('GetListInventory')).length, 1);
    assert.ok(
      !s.calls.some((c) => c.url.includes('/OAPILogin') || c.url.includes('ecount_stock_apply')),
    );
  }
});
test('malformed configured error codes reject requests before network', async () => {
  const s = server({ ECOUNT_SESSION_ERROR_CODES: '[null]' });
  assert.equal((await s.run()).status, 503);
  assert.equal(s.calls.length, 0);
});
test('inconsistent product details and precision loss cannot reach stock tables', () => {
  assert.throws(
    () =>
      normalizeSnapshot(snapshot([sample, { ...sample, WH_CD: 'B', PROD_DES: 'other' }]), {
        ...mapping,
        B: '보조',
      }),
    /response_invalid/,
  );
  for (const BAL_QTY of ['0.0000000000000001', '1.234567890123456789'])
    assert.throws(
      () => normalizeSnapshot(snapshot([{ ...sample, BAL_QTY }]), mapping),
      /quantity_invalid/,
    );
});
test('secret API keys are never used as JWTs or sent to Ecount', async () => {
  const fixture = 'sb_secret_' + 'synthetic';
  const s = server({ ECOUNT_SYNC_DB_KEY: fixture });
  await s.run();
  for (const { url, opts } of s.calls) {
    assert.equal(opts.headers.Authorization, undefined);
    assert.equal(opts.headers.apikey, url.includes('/rest/v1/') ? fixture : undefined);
  }
});
test('wrong result mode fails closed', async () => {
  const s = server({}, { apply: { ok: true, status: 'success' } });
  assert.equal((await s.run()).status, 422);
});

test('similar, short and missing bearer values never reach the database', async () => {
  for (const auth of [
    '',
    'Bearer ' + 'x'.repeat(39) + 'y',
    'Bearer ' + 'x'.repeat(41),
    'Basic ' + 'x'.repeat(40),
  ]) {
    const s = server();
    assert.equal((await s.run(auth)).status, 401);
    assert.equal(s.calls.length, 0);
  }
});

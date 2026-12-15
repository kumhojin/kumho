import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import test from 'node:test';

// Execute the actual Edge Function with authentication and REST transport mocked.
const source = (await readFile(new URL('../supabase/functions/ai-api/index.ts', import.meta.url), 'utf8'))
  .replace(/^import .*createClient.*;\r?\n/m, '');
const code = stripTypeScriptTypes(source);
function server(reply = []) {
  const requests = [];
  let handler;
  const client = {
    rpc: async () => ({ data: [{ user_id: 'test-user', name: 'Codex' }] }),
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { email: 'test@example.invalid' } } }),
        generateLink: async () => ({ data: { properties: { hashed_token: 'test' } } }),
      },
      verifyOtp: async () => ({ data: { session: { access_token: 'test-session', expires_at: 9999999999 } } }),
    },
  };
  vm.runInNewContext(code, {
    createClient: () => client, crypto: webcrypto, TextEncoder, Request, Response, Headers, URL,
    Deno: { env: { get: name => name === 'SUPABASE_URL' ? 'https://db.example.invalid' : undefined },
      serve: fn => { handler = fn; } },
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      return new Response(JSON.stringify(reply.body ?? reply), { status: reply.status ?? 200 });
    },
  });
  return {
    requests,
    async update(filter, table = 'orders') {
      const response = await handler(new Request('https://example.invalid/ai-api/mcp', {
        method: 'POST',
        headers: { 'x-api-key': `kumho_${'0'.repeat(48)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'update', arguments: { table, filter, patch: { status: 'test' } } } }),
      }));
      return (await response.json()).result;
    },
  };
}

for (const filter of ['id=eq.123', '?id=eq.123', '&id=eq.123',
  'id=eq.8b466e4a-ef43-4fa7-bd0a-c26fb91ff178', 'id=eq.item_ABC-12']) {
  test(`accepts one exact ID: ${filter}`, async () => {
    const s = server([{ id: 123, status: 'test' }]);
    const result = await s.update(filter);
    assert.equal(result.isError, undefined);
    assert.deepEqual(JSON.parse(result.content[0].text), [{ id: 123, status: 'test' }]);
    assert.equal(s.requests.length, 1);
    const req = s.requests[0];
    assert.equal(req.method, 'PATCH');
    assert.equal(new URL(req.url).search, '?' + filter.replace(/^[?&]/, ''));
    assert.equal(req.headers.prefer, 'return=representation, handling=strict, max-affected=1');
    assert.equal(req.headers.Authorization, 'Bearer test-session');
    assert.deepEqual(JSON.parse(req.body), { status: 'test' });
  });
}

for (const filter of [undefined, null, '', 123, {}, ['id=eq.1'], 'id=gt.0', 'id=neq.0',
  'id=in.(1,2)', 'status=eq.test', 'or=(id.eq.1,id.eq.2)', 'id=eq.', 'id=eq.*',
  'id=eq.1&id=eq.2', 'id=eq.1&limit=1', 'id=eq.1&or=(id.gt.0)', 'id=eq.1#ignored',
  'id=eq.1%26id=gt.0', 'id=eq.%31', '%69d=eq.1', 'id=eq.1%2526id=gt.0',
  'id=eq.1\n', 'id=eq.1\r', 'id=eq.1 ', ' id=eq.1', '??id=eq.1']) {
  test(`rejects unsafe filter before REST: ${JSON.stringify(filter)}`, async () => {
    const s = server();
    const result = await s.update(filter);
    assert.equal(result.isError, true);
    assert.equal(s.requests.length, 0);
  });
}

test('still rejects invalid table names', async () => {
  for (const table of ['orders?x=1', 'api_keys', 'admin_users']) {
    const s = server();
    assert.equal((await s.update('id=eq.1', table)).isError, true);
    assert.equal(s.requests.length, 0);
  }
});

test('no matching row returns an empty array', async () => {
  const s = server();
  assert.deepEqual(JSON.parse((await s.update('id=eq.999')).content[0].text), []);
});

for (const error of [
  { code: 'PGRST124', message: 'Query result exceeds max-affected preference constraint' },
  { code: 'PGRST122', message: 'Invalid preferences given with handling=strict' },
]) {
  test(`surfaces ${error.code} without retrying an unguarded write`, async () => {
    const s = server({ status: 400, body: error });
    const result = await s.update('id=eq.1');
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, new RegExp(error.code));
    assert.equal(s.requests.length, 1);
    assert.match(s.requests[0].headers.prefer, /handling=strict, max-affected=1/);
  });
}

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createHandler } from '../supabase/functions/ecount-sync/core.mjs';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const rpcParams = {
  ecount_sync_begin: ['p_as_of', 'p_mode'],
  ecount_session_get: ['p_identity'],
  ecount_session_put: ['p_identity', 'p_zone', 'p_session'],
  ecount_session_clear: ['p_identity'],
  ecount_stock_apply: ['p_rows', 'p_as_of', 'p_run_id', 'p_mapped_warehouses'],
  ecount_sync_fail: ['p_run_id', 'p_error_code'],
};

test('Edge handler through service RPCs to both stock tables and revision', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create function public.my_role() returns text language sql stable as $$select current_setting('test.profile',true)$$;
  create function public.has_key(k text) returns boolean language sql stable as $$select current_setting('test.access',true)=k$$;
  create function public.is_ai_owner() returns boolean language sql stable as $$select false$$;
  create table stock_wh(item_code text,wh text,qty numeric,item_name text,spec text,as_of date,updated_at timestamptz,primary key(item_code,wh));
  create table stock_now(item_code text primary key check(item_code<>'BREAK'),qty numeric,item_name text,spec text,as_of date,file_name text,updated_by text,updated_at timestamptz);
  create publication supabase_realtime;
 `);
  for (const name of ['ecount_sync', 'ecount_stock_revision']) {
    const sql = await readFile(new URL('../sql/' + name + '.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(sql);
  }
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const admin = async (sql) => {
    await db.exec('reset role');
    return query(sql);
  };
  const state = async () => ({
    wh: await admin('select * from stock_wh order by wh'),
    totals: await admin('select * from stock_now order by item_code'),
    revision: (await admin('select revision from ec_stock_revision'))[0].revision,
  });
  const syncInfo = async () =>
    (await admin('select last_sync_at, sync_failed from ec_stock_revision'))[0];
  const config = {
    ECOUNT_SYNC_ENABLED: 'true',
    ECOUNT_SYNC_TOKEN: 'x'.repeat(40),
    ECOUNT_ENV: 'production',
    SUPABASE_URL: 'https://fixture.supabase.co',
    ECOUNT_SYNC_DB_KEY: 'local',
    ECOUNT_COM_CODE: 'fixture',
    ECOUNT_USER_ID: 'fixture',
    ECOUNT_API_CERT_KEY: 'fixture',
    ECOUNT_WAREHOUSE_MAP: JSON.stringify({ X: '창고1', Y: '창고2' }),
  };
  const original = [
    { PROD_CD: 'A', WH_CD: 'X', BAL_QTY: '9.25' },
    { PROD_CD: 'A', WH_CD: 'Y', BAL_QTY: '-1.5' },
  ];
  let inventory = original,
    logins = 0;
  const fetcher = async (url, opts) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'fixture.supabase.co') {
      assert.equal(opts.headers.apikey, 'local');
      const fn = pathname.split('/').at(-1);
      assert.ok(Object.hasOwn(rpcParams, fn));
      const inputs = JSON.parse(opts.body);
      assert.deepEqual(Object.keys(inputs).sort(), [...rpcParams[fn]].sort());
      const args = rpcParams[fn].map((key) =>
        key === 'p_rows' ? JSON.stringify(inputs[key]) : inputs[key],
      );
      await db.exec('set role service_role');
      const result = await query(
        'select public.' + fn + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as r',
        args,
      );
      return Response.json(result[0].r);
    }
    assert.equal(opts.headers.apikey, undefined);
    if (pathname.endsWith('/Zone')) return Response.json({ Status: '200', Data: { ZONE: 'A' } });
    if (pathname.endsWith('/OAPILogin')) {
      logins++;
      return Response.json({ Status: '200', Data: { Code: '00', Datas: { SESSION_ID: 'fixture' } } });
    }
    assert.ok(pathname.endsWith('/GetListInventoryBalanceStatusByLocation'));
    if (!inventory) return new Response('', { status: 429 });
    return Response.json({
      Status: '200',
      Data: { IsSuccess: true, TotalCnt: inventory.length, Result: inventory },
    });
  };
  const handler = createHandler({ env: (k) => config[k], fetcher });
  const run = async () => {
    // Simulate the next scheduled slot without waiting for the cooldown.
    await admin(
      "update ec_sync_runs set started_at=now()-interval '16 minutes',finished_at=now()-interval '15 minutes'",
    );
    const r = await handler(
      new Request('https://fixture.invalid', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.ECOUNT_SYNC_TOKEN },
      }),
    );
    return r.json();
  };
  await t.test('only revision is published and only authorized stock viewers see it', async () => {
    assert.deepEqual(
      await admin("select tablename from pg_publication_tables where pubname='supabase_realtime'"),
      [{ tablename: 'ec_stock_revision' }],
    );
    await db.exec('set role anon');
    await assert.rejects(query('select * from ec_stock_revision'), /permission denied/);
    await db.exec('reset role;set role authenticated');
    for (const [profile, key, allowed] of [
      ['user', 'safety', 1],
      ['admin', 'stockEdit', 1],
      ['user', 'none', 0],
      ['worker', 'safety', 0],
      ['pending', 'stockEdit', 0],
    ]) {
      await query("select set_config('test.profile',$1,false),set_config('test.access',$2,false)", [
        profile,
        key,
      ]);
      assert.equal((await query('select * from ec_stock_revision')).length, allowed);
    }
    await assert.rejects(query('update ec_stock_revision set revision=99'), /permission denied/);
  });
  await t.test('validation reads inventory without a change signal', async () => {
    const before = await state();
    assert.equal((await run()).status, 'validated');
    assert.deepEqual(await syncInfo(), { last_sync_at: null, sync_failed: false });
    assert.deepEqual(await state(), before);
  });
  await t.test('apply reuses session and publishes an exact aggregate', async () => {
    config.ECOUNT_SYNC_MODE = 'apply';
    assert.equal((await run()).status, 'success');
    const current = await state();
    assert.equal(current.totals[0].qty, '7.75');
    assert.equal(current.wh.length, 2);
    assert.ok(Number(current.revision) > 0);
    assert.equal(logins, 1);
    assert.ok((await syncInfo()).last_sync_at instanceof Date);
  });
  for (const [rows, error] of [
    [null, 'inventory_failed'],

    [original.map((r) => ({ ...r, PROD_CD: 'BREAK' })), 'database_rejected'],
  ]) {
    await t.test(error + ' preserves stock and revision', async () => {
      const before = await state();
      inventory = rows;
      const lastSuccess = (await syncInfo()).last_sync_at;
      const result = await run();
      assert.deepEqual(await syncInfo(), { last_sync_at: lastSuccess, sync_failed: true });
      assert.equal(result.status, 'failed');
      assert.deepEqual(await state(), before);
      assert.equal(
        (await admin('select error_code from ec_sync_runs order by started_at desc limit 1'))[0]
          .error_code,
        error,
      );
    });
  }
  await t.test('a removed mapping cannot silently delete an existing warehouse', async () => {
    const before = await state(),
      saved = config.ECOUNT_WAREHOUSE_MAP;
    config.ECOUNT_WAREHOUSE_MAP = JSON.stringify({ X: '창고1' });
    inventory = [original[0]];
    assert.equal((await run()).status, 'failed');
    assert.deepEqual(await state(), before);
    assert.equal(
      (await admin('select error_code from ec_sync_runs order by started_at desc limit 1'))[0]
        .error_code,
      'warehouse_missing',
    );
    config.ECOUNT_WAREHOUSE_MAP = saved;
  });
  await t.test(
    'mapped warehouse with no rows clears old balances and other warehouses keep updating',
    async () => {
      for (const qty of ['8.25', '7.25']) {
        inventory = [{ ...original[0], BAL_QTY: qty }];
        assert.equal((await run()).status, 'success');
        const current = await state();
        assert.deepEqual(
          current.wh.map((r) => r.wh),
          ['창고1'],
        );
        assert.equal(current.totals[0].qty, qty);
        assert.equal((await syncInfo()).sync_failed, false);
      }
      inventory = original;
      assert.equal((await run()).status, 'success');
      assert.equal((await state()).totals[0].qty, '7.75');
    },
  );
  await t.test('mapped warehouses do not bypass the overall row drop safeguard', async () => {
    inventory = [...original, { ...original[0], PROD_CD: 'B' }];
    assert.equal((await run()).status, 'success');
    const before = await state();
    inventory = [original[0]];
    assert.equal((await run()).status, 'failed');
    assert.deepEqual(await state(), before);
    assert.equal(
      (await admin('select error_code from ec_sync_runs order by started_at desc limit 1'))[0]
        .error_code,
      'snapshot_shrank',
    );
  });
  await t.test('manual stock updates also signal refresh', async () => {
    const before = await state();
    const auto = await syncInfo();
    await admin('update stock_now set qty=8,updated_at=clock_timestamp()');
    assert.deepEqual(await syncInfo(), auto);
    assert.ok(Number((await state()).revision) > Number(before.revision));
  });
});

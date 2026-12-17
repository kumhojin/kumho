import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const sql = await readFile(new URL('../sql/ecount_sync.sql', import.meta.url), 'utf8');
test('Ecount stock transaction and run lifecycle on PostgreSQL', async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create function public.is_ai_owner() returns boolean language sql stable as $$select coalesce(current_setting('test.owner',true),'')='yes'$$;
 create table stock_wh(item_code text,wh text,qty numeric,item_name text,spec text,as_of date,updated_at timestamptz,primary key(item_code,wh));
 create table stock_now(item_code text primary key check(item_code<>'BREAK'),qty numeric,item_name text,spec text,as_of date,file_name text,updated_by text,updated_at timestamptz);`);
    await db.exec(sql);
    await db.exec(sql);
    const today = (
      await db.query("select (clock_timestamp() at time zone 'Asia/Seoul')::date::text as d")
    ).rows[0].d;
    const rows = [
      { item_code: 'A', wh: '시험창고', qty: 4, item_name: '가상 A', spec: '' },
      { item_code: 'A', wh: '시험보조', qty: 6, item_name: '가상 A', spec: '' },
    ];
    const query = async (q, p = []) => {
      await db.exec('set role service_role');
      return db.query(q, p);
    };
    const begin = async (mode = 'apply') =>
      (await query('select ecount_sync_begin($1,$2) as r', [today, mode])).rows[0].r;
    const apply = async (rid, data = rows, date = today) =>
      (
        await query('select ecount_stock_apply($1::jsonb,$2::date,$3::uuid) as r', [
          JSON.stringify(data),
          date,
          rid,
        ])
      ).rows[0].r;
    const admin = async (q, p = []) => {
      await db.exec('reset role');
      return db.query(q, p);
    };
    const snapshots = async () => ({
      wh: (await admin('select * from stock_wh order by item_code,wh')).rows,
      now: (await admin('select * from stock_now order by item_code')).rows,
    });
    const reset = async () => {
      await admin('truncate ec_sync_runs,ec_sync_sessions,stock_wh,stock_now');
      await db.exec(
        "insert into stock_wh values ('OLD','시험창고',2,'가상 기존','',current_date-1,now()-interval '1 day'); insert into stock_now values ('OLD',2,'가상 기존','',current_date-1,'fixture','test',now()-interval '1 day')",
      );
    };
    const check = (name, fn) =>
      t.test(name, async () => {
        await reset();
        await fn();
      });
    const rejected = async (data, code) => {
      const before = await snapshots(),
        r = await begin(),
        result = await apply(r.run_id, data);
      assert.equal(result.ok, false);
      assert.equal(result.error_code, code);
      assert.deepEqual(await snapshots(), before);
      const log = (await admin('select status,error_code from ec_sync_runs')).rows[0];
      assert.equal(log.status, 'failed');
      assert.equal(log.error_code, code);
    };
    await check('apply replaces both tables and aggregates item totals', async () => {
      const r = await begin(),
        out = await apply(r.run_id);
      assert.equal(out.status, 'success');
      assert.equal(out.rows, 2);
      assert.equal(out.items, 1);
      const snap = await snapshots();
      assert.equal(snap.now[0].qty, '10');
      assert.equal(snap.now[0].as_of.toISOString(), today + 'T00:00:00.000Z');
      assert.equal(snap.wh.length, 2);
    });
    await check('default validate checks data without changing stock', async () => {
      const before = await snapshots();
      const r = (await query('select ecount_sync_begin($1) as r', [today])).rows[0].r;
      assert.equal((await apply(r.run_id)).status, 'validated');
      assert.deepEqual(await snapshots(), before);
    });
    await check('empty response keeps existing stock', () => rejected([], 'snapshot_empty'));
    await check('malformed response keeps existing stock', () => rejected({ rows }, 'response_invalid'));
    await check('null response keeps existing stock', () => rejected(null, 'response_invalid'));
    await check('missing quantity is rejected', () =>
      rejected([{ item_code: 'A', wh: '시험창고' }], 'quantity_invalid'),
    );
    await check('numeric text is rejected rather than silently coerced', () =>
      rejected([{ item_code: 'A', wh: '시험창고', qty: '10' }], 'quantity_invalid'),
    );
    await check('invalid item identifiers are rejected', () =>
      rejected([{ item_code: ' ', wh: '시험창고', qty: 2 }], 'response_invalid'),
    );
    await check('duplicate item/warehouse pairs after trim are rejected', () =>
      rejected([rows[0], { ...rows[0], item_code: ' A ' }], 'duplicate_item_warehouse'),
    );
    await check('fractional and negative counts are retained exactly', async () => {
      const r = await begin();
      assert.equal(
        (
          await apply(r.run_id, [
            { ...rows[0], qty: -1.25 },
            { ...rows[1], qty: 2.5 },
          ])
        ).ok,
        true,
      );
      assert.equal((await snapshots()).now[0].qty, '1.25');
    });
    await check('row-count collapse keeps stock', async () => {
      await admin(
        "insert into stock_wh select 'OLD'||i,'시험창고',1,'','',current_date-1,now()-interval '1 day' from generate_series(1,4) i",
      );
      await rejected(rows, 'snapshot_shrank');
    });
    await check('item-count collapse keeps stock', async () => {
      await admin(
        "insert into stock_now select 'OLD'||i,1,'','',current_date-1,'fixture','test',now()-interval '1 day' from generate_series(1,2) i",
      );
      await rejected(rows, 'snapshot_shrank');
    });
    await check('disappearing warehouse aborts even when count passes', async () => {
      await rejected([{ ...rows[0], wh: '다른창고' }], 'warehouse_missing');
    });
    await check('exact half of previous row count is allowed', async () => {
      await admin(
        "insert into stock_wh select 'OLD'||i,'시험창고',1,'','',current_date-1,now()-interval '1 day' from generate_series(1,3) i",
      );
      const r = await begin();
      assert.equal((await apply(r.run_id)).ok, true);
    });
    await check('database failure after deletion rolls both tables back and logs safe code', () =>
      rejected([{ ...rows[0], item_code: 'BREAK' }], 'database_rejected'),
    );
    await check('narrow existing quantity columns cannot silently round incoming decimals', async () => {
      await admin('alter table stock_wh alter column qty type integer');
      try {
        await rejected([{ ...rows[0], qty: 1.25 }], 'quantity_precision_lost');
      } finally {
        await admin('alter table stock_wh alter column qty type numeric');
      }
    });
    await check('older snapshot date cannot replace newer stock', async () => {
      await admin('update stock_now set as_of=current_date+2');
      await rejected(rows, 'stale_snapshot');
    });
    await check('manual edit after run start is preserved', async () => {
      const r = await begin();
      await admin("update stock_now set qty=99,updated_at=clock_timestamp()+interval '1 second'");
      const before = await snapshots();
      const result = await apply(r.run_id);
      assert.equal(result.error_code, 'newer_local_data');
      assert.deepEqual(await snapshots(), before);
    });
    await check('run date mismatch is rejected', async () => {
      const r = await begin();
      assert.equal((await apply(r.run_id, rows, '2000-01-01')).error_code, 'date_invalid');
    });
    await check('second invocation skips even after a failed upstream call', async () => {
      const r = await begin();
      await query('select ecount_sync_fail($1,$2)', [r.run_id, 'inventory_failed']);
      assert.equal((await begin()).status, 'skipped');
    });
    await check('expired run cannot finish after replacement run begins', async () => {
      const first = await begin();
      await admin("update ec_sync_runs set started_at=now()-interval '11 minutes'");
      assert.equal((await begin()).status, 'skipped');
      await admin("update ec_sync_runs set finished_at=now()-interval '11 minutes'");
      const second = await begin();
      assert.equal(second.status, 'started');
      assert.equal((await apply(first.run_id)).error_code, 'run_not_active');
      assert.equal((await apply(second.run_id)).ok, true);
    });
    await check('cooldown starts after completion rather than before a slow fetch', async () => {
      const r = await begin();
      await admin("update ec_sync_runs set started_at=now()-interval '9 minutes'");
      await query('select ecount_sync_fail($1,$2)', [r.run_id, 'inventory_failed']);
      await admin("update ec_sync_runs set started_at=now()-interval '11 minutes'");
      assert.equal((await begin()).status, 'skipped');
    });
    await check('expired run cannot apply even without a replacement', async () => {
      const r = await begin();
      await admin("update ec_sync_runs set started_at=now()-interval '11 minutes'");
      assert.equal((await apply(r.run_id)).error_code, 'run_expired');
    });
    await check('run completion is idempotent and cannot be overwritten by failure', async () => {
      const r = await begin();
      await apply(r.run_id);
      assert.equal((await apply(r.run_id)).error_code, 'run_not_active');
      const f = (await query('select ecount_sync_fail($1,$2) as r', [r.run_id, 'secret token'])).rows[0]
        .r;
      assert.equal(f.ok, false);
      assert.equal((await admin('select status from ec_sync_runs')).rows[0].status, 'success');
    });
    await check('arbitrary upstream error text is not persisted', async () => {
      const r = await begin();
      await query('select ecount_sync_fail($1,$2)', [r.run_id, 'sensitive value']);
      assert.equal(
        (await admin('select error_code from ec_sync_runs')).rows[0].error_code,
        'upstream_failed',
      );
    });
    await check('anonymous and authenticated roles cannot call mutation RPCs', async () => {
      for (const role of ['anon', 'authenticated']) {
        await admin('set role ' + role);
        await assert.rejects(db.query('select ecount_sync_begin($1)', [today]), /permission denied/);
        await assert.rejects(
          db.query('select ecount_stock_apply($1,$2,$3)', [
            JSON.stringify(rows),
            today,
            '00000000-0000-0000-0000-000000000000',
          ]),
          /permission denied/,
        );
        await assert.rejects(
          db.query('select ecount_sync_fail($1,$2)', [
            '00000000-0000-0000-0000-000000000000',
            'upstream_failed',
          ]),
          /permission denied/,
        );
      }
    });
    await check('run logs are owner-readable but not authenticated-writable', async () => {
      await begin();
      await admin("select set_config('test.owner','no',false)");
      await db.exec('set role authenticated');
      assert.equal((await db.query('select * from ec_sync_runs')).rows.length, 0);
      await db.query("select set_config('test.owner','yes',false)");
      assert.equal((await db.query('select * from ec_sync_runs')).rows.length, 1);
      await assert.rejects(db.query('delete from ec_sync_runs'), /permission denied/);
    });
    await check('provider row cap is rejected at the database boundary', () =>
      rejected(
        Array.from({ length: 10000 }, () => rows[0]),
        'snapshot_incomplete',
      ),
    );
    await check('session cache is service-role-only and reuses a valid session', async () => {
      const hash = 'a'.repeat(64);
      assert.equal((await query('select ecount_session_get($1) as r', [hash])).rows[0].r, null);
      const put = (
        await query('select ecount_session_put($1,$2,$3) as r', [hash, 'AA', 'synthetic-session'])
      ).rows[0].r;
      assert.deepEqual(put, { ok: true });
      assert.deepEqual((await query('select ecount_session_get($1) as r', [hash])).rows[0].r, {
        zone: 'AA',
        session: 'synthetic-session',
      });
      for (const role of ['anon', 'authenticated']) {
        await admin('set role ' + role);
        await assert.rejects(db.query('select * from ec_sync_sessions'), /permission denied/);
        await assert.rejects(db.query('select ecount_session_get($1)', [hash]), /permission denied/);
        await assert.rejects(
          db.query('select ecount_session_put($1,$2,$3)', [hash, 'AA', 'synthetic']),
          /permission denied/,
        );
        await assert.rejects(db.query('select ecount_session_clear($1)', [hash]), /permission denied/);
      }
    });
    await check(
      'long-lived sessions remain cached until invalidated or credentials rotate',
      async () => {
        const a = 'a'.repeat(64),
          b = 'b'.repeat(64);
        await query('select ecount_session_put($1,$2,$3)', [a, 'AA', 'old']);
        await admin("update ec_sync_sessions set created_at=now()-interval '25 hours'");
        assert.deepEqual((await query('select ecount_session_get($1) as r', [a])).rows[0].r, {
          zone: 'AA',
          session: 'old',
        });
        await query('select ecount_session_put($1,$2,$3)', [b, 'BB', 'new']);
        assert.equal((await query('select ecount_session_get($1) as r', [a])).rows[0].r, null);
        assert.equal((await admin('select count(*)::int as n from ec_sync_sessions')).rows[0].n, 1);
        await query('select ecount_session_clear($1)', [b]);
        assert.equal((await query('select ecount_session_get($1) as r', [b])).rows[0].r, null);
      },
    );
    await check('session cache rejects malformed identity, zone and oversized tokens', async () => {
      const a = 'a'.repeat(64);
      for (const args of [
        ['bad', 'AA', 'token'],
        [a, '../bad', 'token'],
        [a, 'AA', ''],
        [a, 'AA', 'x'.repeat(2001)],
      ])
        await assert.rejects(query('select ecount_session_put($1,$2,$3)', args), /sync_config_invalid/);
      await assert.rejects(query('select ecount_session_get($1)', ['bad']), /sync_config_invalid/);
      await assert.rejects(query('select ecount_session_clear($1)', ['bad']), /sync_config_invalid/);
      assert.equal((await admin('select count(*)::int as n from ec_sync_sessions')).rows[0].n, 0);
    });
    await check('invalid begin configuration creates no run', async () => {
      await assert.rejects(
        query('select ecount_sync_begin($1,$2)', [today, 'bad']),
        /sync_config_invalid/,
      );
      await assert.rejects(
        query('select ecount_sync_begin($1,$2)', ['2000-01-01', 'apply']),
        /sync_config_invalid/,
      );
      assert.equal((await admin('select * from ec_sync_runs')).rows.length, 0);
    });
  } finally {
    await db.close();
  }
});

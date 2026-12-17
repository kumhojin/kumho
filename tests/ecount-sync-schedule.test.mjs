import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const sql = await readFile(new URL('../sql/ecount_sync_schedule.sql', import.meta.url), 'utf8');
test('optional Ecount schedule: local-only PostgreSQL stubs', async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema vault;create table vault.decrypted_secrets(name text,decrypted_secret text);
   create schema net;create table net.requests(id bigint generated always as identity,url text,body jsonb,headers jsonb);
   create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language plpgsql as $$declare n bigint;begin insert into net.requests(url,body,headers) values(url,body,headers) returning id into n;return n;end$$;
   create schema cron;create table cron.jobs(name text);create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.jobs values($1);return 1;end$$;`);
    await db.exec(sql);
    await db.exec(sql);
    const gate = async (now, enabled = true, weekends = false) =>
      (await db.query('select ecount_sync_should_run($1,$2,$3) as v', [enabled, weekends, now])).rows[0]
        .v;
    await t.test('migration remains disabled and creates no cron job', async () => {
      assert.deepEqual(
        (await db.query('select enabled,include_weekends from ec_sync_schedule_config')).rows,
        [{ enabled: false, include_weekends: false }],
      );
      assert.equal((await db.query('select * from cron.jobs')).rows.length, 0);
      assert.equal((await db.query('select ecount_sync_tick() as r')).rows[0].r.status, 'skipped');
      assert.equal((await db.query('select * from net.requests')).rows.length, 0);
    });
    for (const [time, want] of [
      ['06:45', false],
      ['07:00', true],
      ['07:01', true],
      ['19:59', true],
      ['19:30', true],
      ['19:45', true],
      ['20:00', false],
      ['23:45', false],
    ])
      await t.test('KST weekday boundary ' + time, async () =>
        assert.equal(await gate('2026-12-17T' + time + ':00+09:00'), want),
      );
    await t.test('KST date determines weekday across UTC midnight', async () => {
      assert.equal(await gate('2026-12-20T22:00:00Z'), true); // Monday 07:00 KST
      assert.equal(await gate('2026-12-18T22:00:00Z'), false); // Saturday 07:00 KST
    });
    await t.test(
      'weekends excluded unless explicitly enabled; unknown choices fail closed',
      async () => {
        assert.equal(await gate('2026-12-19T10:00:00+09:00'), false);
        assert.equal(await gate('2026-12-20T10:00:00+09:00', true, true), true);
        assert.equal(await gate('2026-12-17T10:00:00+09:00', true, null), false);
        assert.equal(await gate('2026-12-17T10:00:00+09:00', false, false), false);
        assert.equal(await gate(null), false);
      },
    );
    await t.test('public roles cannot invoke tick or change configuration', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(db.query('select ecount_sync_tick()'), /permission denied/);
        await assert.rejects(
          db.query('update ec_sync_schedule_config set enabled=true'),
          /permission denied/,
        );
        await db.exec('reset role');
      }
    });
    // Keep real production clock unmodified: stub only the pure gate for dispatch-path tests.
    await db.exec(
      `create or replace function public.ecount_sync_should_run(p_enabled boolean,p_include_weekends boolean,p_now timestamptz) returns boolean language sql immutable as $$select coalesce($1 and $2 is not null,false)$$;update ec_sync_schedule_config set enabled=true;`,
    );
    const tick = async () => {
      await db.exec('set role service_role');
      const r = (await db.query('select ecount_sync_tick() as r')).rows[0].r;
      await db.exec('reset role');
      return r;
    };
    await t.test('missing secret prevents dispatch', async () =>
      assert.equal((await tick()).error_code, 'endpoint_invalid'),
    );
    const url = 'https://abcdefghijklmnopqrst.supabase.co/functions/v1/ecount-sync',
      token = 'synthetic-token-'.repeat(4);
    await db.query('insert into vault.decrypted_secrets values ($1,$2),($3,$4)', [
      'ecount_sync_url',
      url,
      'ecount_sync_token',
      token,
    ]);
    await t.test('dispatch uses only the approved endpoint and bearer secret', async () => {
      const result = await tick();
      assert.equal(result.status, 'queued');
      assert.equal(JSON.stringify(result).includes(token), false);
      const request = (await db.query('select * from net.requests')).rows[0];
      assert.equal(request.url, url);
      assert.equal(request.headers.Authorization, 'Bearer ' + token);
      assert.deepEqual(request.body, {});
    });
    await t.test('unapproved URL and duplicate secrets fail closed', async () => {
      for (const bad of [
        'https://evil.invalid/functions/v1/ecount-sync',
        url + '?leak=true',
        url + '/other',
      ]) {
        await db.query(
          "update vault.decrypted_secrets set decrypted_secret=$1 where name='ecount_sync_url'",
          [bad],
        );
        assert.equal((await tick()).error_code, 'endpoint_invalid');
      }
      await db.query(
        "update vault.decrypted_secrets set decrypted_secret=$1 where name='ecount_sync_url'",
        [url],
      );
      await db.query('insert into vault.decrypted_secrets values ($1,$2)', ['ecount_sync_url', url]);
      assert.equal((await tick()).error_code, 'endpoint_invalid');
      await db.exec("delete from vault.decrypted_secrets where name='ecount_sync_url'");
      await db.query('insert into vault.decrypted_secrets values ($1,$2)', ['ecount_sync_url', url]);
      assert.equal((await db.query('select * from net.requests')).rows.length, 1);
    });
    await t.test('invalid token never reaches HTTP', async () => {
      await db.exec(
        "update vault.decrypted_secrets set decrypted_secret='bad token' where name='ecount_sync_token'",
      );
      assert.equal((await tick()).error_code, 'token_invalid');
      await db.query(
        "update vault.decrypted_secrets set decrypted_secret=$1 where name='ecount_sync_token'",
        [token],
      );
    });
    await t.test('HTTP errors are sanitized and do not disclose bearer values', async () => {
      await db.exec(
        "create or replace function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language plpgsql as $$begin raise exception 'sensitive error %',headers;end$$",
      );
      assert.deepEqual(await tick(), { status: 'failed', error_code: 'schedule_request_failed' });
    });
  } finally {
    await db.close();
  }
});

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('idle health request respects authenticated activity and the 24-hour interval', async () => {
  const db = new PGlite()
  try {
    // Stub only extension calls. Exercise the real SQL, roles and clock decisions.
    await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
      create schema cloudvault_private;
      grant usage on schema cloudvault_private to authenticated;
      create schema net;
      create table net._http_response(id bigint, status_code int, content text);
      create table net.sent(id bigserial, endpoint text);
      create function net.http_get(url text, headers jsonb, timeout_milliseconds int)
        returns bigint language sql as $$
          insert into net.sent(endpoint) values(url) returning id;
        $$;
      create schema cron;
      create function cron.schedule(text, text, text) returns int language sql as $$ select 1 $$;
    `)
    const sql = await readFile(new URL('../supabase/migrations/20261213124553_cloudvault_idle_health.sql', import.meta.url), 'utf8')
    await db.exec(sql.replace(/^create extension .*;$/gm, ''))
    const check = async () => (await db.query('select cloudvault_private.check_idle() as id')).rows[0].id
    assert.equal(await check(), null)
    await db.exec(`
      insert into cloudvault_private.health(project_ref, publishable_key, last_activity)
        values ('abcdefghijklmnopqrst', 'sb_publishable_example', now() - interval '25 hours');
      set role anon;
    `)
    await assert.rejects(db.query('select public.cloudvault_activity()'), /permission denied/)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from cloudvault_private.health'), /permission denied/)
    await assert.rejects(check(), /permission denied/)
    await db.exec('select public.cloudvault_activity(); reset role;')
    assert.equal(await check(), null)
    await db.exec("update cloudvault_private.health set last_activity = now() - interval '23 hours 59 minutes'")
    assert.equal(await check(), null)
    await db.exec("update cloudvault_private.health set last_activity = now() - interval '24 hours'")
    assert.equal(await check(), 1)
    assert.equal(await check(), null)
    await db.exec("insert into net._http_response values(1, 200, 'true')")
    assert.equal(await check(), null)
    assert.deepEqual((await db.query('select last_status, last_success = last_attempt as ok from cloudvault_private.health')).rows,
      [{ last_status: 200, ok: true }])
    await db.exec("update cloudvault_private.health set last_attempt = now() - interval '24 hours'")
    assert.equal(await check(), 2)
    await db.exec("insert into net._http_response values(2, 503, 'unavailable')")
    assert.equal(await check(), null)
    assert.equal((await db.query('select last_status from cloudvault_private.health')).rows[0].last_status, 503)
    assert.deepEqual((await db.query('select distinct endpoint from net.sent')).rows,
      [{ endpoint: 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/cloudvault_health' }])
  } finally {
    await db.close()
  }
})

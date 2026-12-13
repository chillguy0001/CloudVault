import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('random idle checks vary by day, stay separated and stop on activity', async () => {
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
    // Advance database time in this fixture without waiting for real Cron ticks.
    const update = await readFile(new URL('../supabase/migrations/20261213125334_cloudvault_random_idle_checks.sql', import.meta.url), 'utf8')
    await db.exec(update.replaceAll('now()', "current_setting('test.clock')::timestamptz"))
    const at = time => db.query("select set_config('test.clock', $1, false)", [time.toISOString()])
    const start = new Date('2030-01-01T09:30:00Z')
    const minute = 60000
    await at(start)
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
    // Anchor the fake clock to the time written by the activity RPC.
    const activity = (await db.query('select last_activity from cloudvault_private.health')).rows[0].last_activity
    await at(new Date(+activity + 1439 * minute))
    assert.equal(await check(), null)
    assert.deepEqual((await db.query('select scheduled_checks from cloudvault_private.health')).rows[0].scheduled_checks, [])
    await db.exec("update cloudvault_private.health set last_activity = '2029-12-31T09:30:00Z'")

    let previous = new Set()
    let lastTick = -100
    let sent = 0
    for (let day = 0; day < 10; day++) {
      const times = new Set()
      for (let tick = 0; tick < 144; tick++) {
        const n = day * 144 + tick
        await at(new Date(+start + n * 10 * minute))
        const id = await check()
        if (id == null) continue
        assert.equal(id, ++sent)
        assert.ok(n - lastTick >= 3, 'at least 30 minutes between slots')
        lastTick = n
        assert.ok(!previous.has(tick), 'no repeated time on consecutive idle days')
        times.add(tick)
        assert.equal(await check(), null, 'no duplicate within a tick')
        const code = id === 2 ? 503 : 200
        await db.query('insert into net._http_response values ($1, $2, $3)', [id, code, code === 200 ? 'true' : 'unavailable'])
        assert.equal(await check(), null)
        const status = (await db.query('select last_status, last_success = last_attempt as ok from cloudvault_private.health')).rows[0]
        assert.deepEqual(status, { last_status: code, ok: code === 200 })
      }
      assert.ok(times.size >= 7 && times.size <= 15)
      previous = times
    }

    // A new session suppresses an already scheduled check.
    const nextDay = new Date(+start + 10 * 1440 * minute)
    await at(nextDay)
    assert.equal(await check(), null)
    const due = (await db.query('select scheduled_checks[1] as due from cloudvault_private.health')).rows[0].due
    await db.query('update cloudvault_private.health set last_activity = $1', [nextDay])
    await at(due)
    assert.equal(await check(), null)
    await at(new Date(+nextDay + 1440 * minute))
    assert.equal(await check(), null)
    assert.equal(+(await db.query('select window_start from cloudvault_private.health')).rows[0].window_start,
      +nextDay + 1440 * minute)
    assert.deepEqual((await db.query('select distinct endpoint from net.sent')).rows,
      [{ endpoint: 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/cloudvault_health' }])
  } finally {
    await db.close()
  }
})

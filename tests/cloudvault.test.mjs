import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { publicConfig } from '../scripts/config.mjs'
import { maxSize, storageName, displayName } from '../src/fileNames.mjs'

test('Unicode names and duplicate filenames round trip safely', () => {
  for (const file of ['file.txt', 'my photo 🌅.jpg', '旅行 + summer (1).zip', 'a/b?#']) {
    const key = storageName(file)
    assert.match(key, /^[A-Za-z0-9_-]+$/)
    assert.notEqual(key, storageName(file))
    assert.equal(displayName(key), file)
  }
})

test('only browser credentials reach the client', () => {
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'private' }
  assert.throws(() => publicConfig({ ...env, SUPABASE_ANON_KEY: 'sb_secret_no' }))
  assert.deepEqual(publicConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example' }),
    { url: env.SUPABASE_URL, key: 'sb_publishable_example' })
  assert.equal(publicConfig({}), null)
})

test('Postgres policies isolate accounts, disallow replacement and enforce both limits', async () => {
  const db = new PGlite()
  const alice = '11111111-1111-1111-1111-111111111111'
  const bob = '22222222-2222-2222-2222-222222222222'
  const login = id => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
  const put = (uid, name, size) => db.query(
    "insert into storage.objects values ('cloudvault',$1,$2::jsonb)", [uid + '/' + name, JSON.stringify({ size })])
  try {
    await db.exec(`
      create role authenticated;
      create schema auth;
      create schema storage;
      create function auth.uid() returns uuid language sql stable as
        $$select current_setting('request.jwt.claim.sub')::uuid$$;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
      create table storage.objects (bucket_id text, name text, metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema auth, storage to authenticated;
      grant all on storage.objects to authenticated;
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261213122428_cloudvault.sql', import.meta.url), 'utf8'))
    assert.equal((await db.query('select public from storage.buckets')).rows[0].public, false)
    await db.exec('set role authenticated')
    await login(alice)
    await assert.rejects(put(bob, 'other', 1), /row-level security/)
    await assert.rejects(put(alice, 'large', maxSize + 1), /row-level security/)
    for (let i = 0; i < 10; i++) await put(alice, 'file-' + i, maxSize)
    await assert.rejects(put(alice, 'full', 1), /row-level security/)
    assert.equal((await db.query("update storage.objects set name='new' returning name")).rows.length, 0)
    await login(bob)
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0)
    assert.equal((await db.query('delete from storage.objects returning name')).rows.length, 0)
    await put(bob, 'mine', maxSize)
    await login(alice)
    assert.equal((await db.query('delete from storage.objects returning name')).rows.length, 10)
    await put(alice, 'again', maxSize)
  } finally {
    await db.close()
  }
})

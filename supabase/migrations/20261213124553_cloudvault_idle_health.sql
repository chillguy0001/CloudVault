-- Keep one clock for the whole app, with no user identifiers or filenames.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table cloudvault_private.health (
  singleton boolean primary key default true check (singleton),
  project_ref text not null check (project_ref ~ '^[a-z0-9]{20}$'),
  publishable_key text not null check (publishable_key like 'sb\_publishable\_%' escape '\'),
  last_activity timestamptz not null default now(),
  last_attempt timestamptz,
  request_id bigint,
  last_status int,
  last_success timestamptz
);
alter table cloudvault_private.health enable row level security;
revoke all on cloudvault_private.health from public, anon, authenticated;

-- Only authenticated users may advance the clock, always to database time.
-- The definer is private so the API cannot access the scheduler or its settings.
create function cloudvault_private.note_activity() returns void
language sql security definer set search_path = '' as $$
  update cloudvault_private.health
  set last_activity = greatest(last_activity, statement_timestamp())
  where singleton and (select auth.uid()) is not null;
$$;
revoke all on function cloudvault_private.note_activity() from public, anon;
grant execute on function cloudvault_private.note_activity() to authenticated;

create function public.cloudvault_activity() returns void
language sql security invoker set search_path = '' as $$
  select cloudvault_private.note_activity();
$$;
revoke all on function public.cloudvault_activity() from public, anon;
grant execute on function public.cloudvault_activity() to authenticated;

-- This read-only API probe verifies that Storage still has all three policies.
create function public.cloudvault_health() returns boolean
language sql stable security invoker set search_path = '' as $$
  select count(*) = 3 from pg_catalog.pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname in ('cloudvault_read', 'cloudvault_upload', 'cloudvault_delete');
$$;
revoke all on function public.cloudvault_health() from public;
grant execute on function public.cloudvault_health() to anon, authenticated;

create function cloudvault_private.check_idle() returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  state cloudvault_private.health%rowtype;
  response_code int;
  healthy boolean;
  queued bigint;
begin
  select * into state from cloudvault_private.health where singleton for update;
  if not found then return null; end if;

  -- pg_net sends after commit. Save the result before its response expires.
  if state.request_id is not null and state.last_status is null then
    select status_code, status_code = 200 and btrim(content) = 'true'
      into response_code, healthy
      from net._http_response where id = state.request_id;
    if found or state.last_attempt < now() - interval '5 minutes' then
      update cloudvault_private.health
      set last_status = coalesce(response_code, 0),
          last_success = case when healthy then state.last_attempt else last_success end
      where singleton;
    end if;
  end if;

  if greatest(state.last_activity, state.last_attempt) > now() - interval '24 hours' then
    return null;
  end if;

  select net.http_get(
    url := 'https://' || state.project_ref || '.supabase.co/rest/v1/rpc/cloudvault_health',
    headers := jsonb_build_object('apikey', state.publishable_key, 'Cache-Control', 'no-cache'),
    timeout_milliseconds := 10000
  ) into queued;
  update cloudvault_private.health
  set last_attempt = now(), request_id = queued, last_status = null
  where singleton;
  return queued;
end;
$$;
revoke all on function cloudvault_private.check_idle() from public, anon, authenticated;

select cron.schedule('cloudvault-idle-health', '*/10 * * * *',
  'select cloudvault_private.check_idle()');

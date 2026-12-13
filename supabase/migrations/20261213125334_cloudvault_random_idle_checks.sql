-- Preserve the existing job, last result and database-only access controls.
alter table cloudvault_private.health
  add column window_start timestamptz,
  add column scheduled_checks timestamptz[] not null default '{}',
  add constraint cloudvault_schedule_bounds check (
    (window_start is null and cardinality(scheduled_checks) = 0) or
    (window_start is not null and cardinality(scheduled_checks) between 7 and 15
      and array_position(scheduled_checks, null) is null)
  );

create or replace function cloudvault_private.check_idle() returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  state cloudvault_private.health%rowtype;
  response_code int;
  healthy boolean;
  queued bigint;
  tick timestamptz := date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 UTC');
  target_count int;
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

  if state.last_activity > now() - interval '24 hours' then return null; end if;

  -- Partition 144 ten-minute ticks into 7..15 blocks. Pick one tick inside
  -- each block, leaving one tick unused at either end to separate requests.
  if state.window_start is null or tick >= state.window_start + interval '24 hours' then
    target_count := 7 + floor(random() * 9)::int;
    state.window_start := tick;
    state.scheduled_checks := array(
      select (
        select tick + slot * interval '10 minutes'
        from generate_series(
          (block_num * 144 / target_count) + 1,
          ((block_num + 1) * 144 / target_count) - 2
        ) as slots(slot)
        where not (tick + slot * interval '10 minutes' - interval '24 hours'
                   = any(state.scheduled_checks))
        order by random()
        limit 1
      )
      from generate_series(0, target_count - 1) as blocks(block_num)
      order by block_num
    );
    update cloudvault_private.health
    set window_start = state.window_start, scheduled_checks = state.scheduled_checks
    where singleton;
  end if;

  -- The row lock serializes workers. Skip missed slots rather than bursting
  -- after downtime, and never queue a second attempt in the same slot.
  if not (tick = any(state.scheduled_checks)) or state.last_attempt >= tick then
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

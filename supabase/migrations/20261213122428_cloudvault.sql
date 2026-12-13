-- Run once on a fresh Supabase project. Auth manages users, and Storage
-- maintains file records in Postgres alongside private object data.
insert into storage.buckets (id, name, public, file_size_limit)
values ('cloudvault', 'cloudvault', false, 52428800);

create schema cloudvault_private;
revoke all on schema cloudvault_private from public;

-- Serialize quota checks for simultaneous uploads from the same account.
-- Storage may check insert permission before final object metadata exists.
create function cloudvault_private.has_space(incoming bigint)
returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  uid text := auth.uid()::text;
  used bigint;
begin
  if uid is null or incoming is null or incoming not between 0 and 52428800 then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid, 0));
  select coalesce(sum((metadata->>'size')::bigint), 0) into used
    from storage.objects
    where bucket_id = 'cloudvault' and split_part(name, '/', 1) = uid;
  return used + incoming <= 524288000;
end;
$$;

revoke all on function cloudvault_private.has_space(bigint) from public;
grant usage on schema cloudvault_private to authenticated;
grant execute on function cloudvault_private.has_space(bigint) to authenticated;

create policy cloudvault_read on storage.objects for select to authenticated
using (bucket_id = 'cloudvault' and split_part(name, '/', 1) = (select auth.uid())::text);

create policy cloudvault_upload on storage.objects for insert to authenticated
with check (
  bucket_id = 'cloudvault'
  and split_part(name, '/', 1) = (select auth.uid())::text
  and name ~ '^[0-9a-f-]+/[a-zA-Z0-9_-]+$'
  and cloudvault_private.has_space(coalesce((metadata->>'size')::bigint, 0))
);

create policy cloudvault_delete on storage.objects for delete to authenticated
using (bucket_id = 'cloudvault' and split_part(name, '/', 1) = (select auth.uid())::text);

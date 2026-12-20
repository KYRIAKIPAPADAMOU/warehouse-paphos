-- Per-person permissions (added after schema.sql). Applied to the live project.
alter table public.profiles add column if not exists perms jsonb not null default
 '{"types":["out","in","ret","back","adj"],"edit_own":true,"edit_all":false,"excel":true,"notify_moves":true,"notify_low":true}'::jsonb;
grant update (perms) on public.profiles to authenticated;

create or replace function private.profiles_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() and (new.role is distinct from old.role or new.active is distinct from old.active
     or new.display_name is distinct from old.display_name or new.id is distinct from old.id or new.perms is distinct from old.perms) then
    raise exception 'only an admin can change this';
  end if;
  return new;
end $$;

create or replace function private.perm(k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or coalesce((select (p.perms->>k)::boolean from public.profiles p where p.id = (select auth.uid()) and p.active), false)
$$;
create or replace function private.can_type(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.perms->'types' ? t)
$$;
-- who may change/delete an existing move
create or replace function private.may_change(owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use() and (private.is_admin() or private.perm('edit_all') or (owner = (select auth.uid()) and private.perm('edit_own')))
$$;
-- lines/serials: allowed on a move you may change, or on the move you are creating right now (same transaction)
create or replace function private.can_edit_move(mid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.moves m where m.id = mid and
    (private.may_change(m.created_by) or (private.can_use() and m.created_by = (select auth.uid()) and m.created_at = now())))
$$;
revoke all on function private.perm(text), private.can_type(text), private.may_change(uuid) from public;
grant execute on function private.perm(text), private.can_type(text), private.may_change(uuid) to authenticated;

drop policy if exists "moves add" on public.moves;
create policy "moves add" on public.moves for insert to authenticated
  with check ((select private.can_use()) and created_by = (select auth.uid()) and private.can_type(type));
drop policy if exists "moves edit" on public.moves;
create policy "moves edit" on public.moves for update to authenticated
  using (private.may_change(created_by)) with check (private.may_change(created_by) and private.can_type(type));
drop policy if exists "moves delete" on public.moves;
create policy "moves delete" on public.moves for delete to authenticated
  using (private.may_change(created_by));

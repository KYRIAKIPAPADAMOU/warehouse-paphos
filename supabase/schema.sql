-- Warehouse in Paphos – database schema (Supabase / Postgres).
-- Already applied to the live project (see also supabase/permissions.sql). Kept here as the record of how the database is built.


create schema if not exists private;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null default 'staff' check (role in ('admin','staff')),
  active boolean not null default true,
  seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  locked boolean not null default false,
  low_threshold int not null default 2,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1);

create table public.models (
  code text primary key,
  grp text not null default 'Other',
  active boolean not null default true,
  sort int not null default 999,
  btu int,
  indoor text,
  outdoor text,
  set_code text,
  part_of text references public.models(code),
  part text check (part in ('in','out'))
);

create table public.moves (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('out','in','ret','back','adj')),
  date date not null,
  waybill text not null default '',
  customer text not null default '',
  project text not null default '',
  note text not null default '',
  operator text not null default '',
  via text not null default 'manual',
  imported boolean not null default false,
  src text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  edited_by uuid references public.profiles(id),
  edited_at timestamptz
);
create index moves_date_idx on public.moves (date desc);
create index moves_created_by_idx on public.moves (created_by);
create index moves_waybill_idx on public.moves (waybill);

create table public.move_items (
  id bigint generated always as identity primary key,
  move_id uuid not null references public.moves(id) on delete cascade,
  model text not null references public.models(code),
  qty int not null check (qty <> 0),
  customer text not null default '',
  label text not null default ''
);
create index move_items_move_idx on public.move_items (move_id);
create index move_items_model_idx on public.move_items (model);

create table public.serials (
  id bigint generated always as identity primary key,
  move_id uuid not null references public.moves(id) on delete cascade,
  serial text not null default '',
  k text not null default '',
  ean text not null default '',
  code text not null default '',
  model text references public.models(code),
  part text check (part in ('in','out'))
);
create index serials_move_idx on public.serials (move_id);
create index serials_serial_idx on public.serials (serial);

create table public.eans (
  ean text primary key,
  model text not null references public.models(code),
  part text not null check (part in ('in','out')),
  code text not null default '',
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_user_idx on public.push_subscriptions (user_id);

-- helpers (not exposed)
create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active)
$$;
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.role = 'admin')
$$;
create or replace function private.can_use() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or (private.is_member() and not coalesce((select s.locked from public.settings s where s.id = 1), false))
$$;
revoke all on function private.is_member(), private.is_admin(), private.can_use() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member(), private.is_admin(), private.can_use() to authenticated;


alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.models enable row level security;
alter table public.moves enable row level security;
alter table public.move_items enable row level security;
alter table public.serials enable row level security;
alter table public.eans enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant update (seen_at, display_name, role, active) on public.profiles to authenticated;
grant update (locked, low_threshold, updated_at) on public.settings to authenticated;
grant insert, update on public.models to authenticated;
grant insert, update, delete on public.moves, public.move_items, public.serials to authenticated;
grant insert, delete on public.eans to authenticated;
grant insert, delete on public.push_subscriptions to authenticated;

-- profiles
create policy "profiles read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_member()));
create policy "profiles admin update" on public.profiles for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "profiles self update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create or replace function private.profiles_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() and (new.role is distinct from old.role or new.active is distinct from old.active or new.display_name is distinct from old.display_name or new.id is distinct from old.id) then
    raise exception 'only an admin can change this';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function private.profiles_guard();

-- settings
create policy "settings read" on public.settings for select to authenticated using ((select private.is_member()));
create policy "settings admin update" on public.settings for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- models
create policy "models read" on public.models for select to authenticated using ((select private.can_use()));
create policy "models add" on public.models for insert to authenticated with check ((select private.can_use()));
create policy "models admin update" on public.models for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- moves
create policy "moves read" on public.moves for select to authenticated using ((select private.can_use()));
create policy "moves add" on public.moves for insert to authenticated
  with check ((select private.can_use()) and created_by = (select auth.uid()));
create policy "moves edit" on public.moves for update to authenticated
  using ((select private.can_use()) and ((select private.is_admin()) or created_by = (select auth.uid())))
  with check ((select private.can_use()) and ((select private.is_admin()) or created_by = (select auth.uid())));
create policy "moves delete" on public.moves for delete to authenticated
  using ((select private.can_use()) and ((select private.is_admin()) or created_by = (select auth.uid())));

create or replace function private.can_edit_move(mid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use() and exists (select 1 from public.moves m where m.id = mid and (private.is_admin() or m.created_by = (select auth.uid())))
$$;
revoke all on function private.can_edit_move(uuid) from public;
grant execute on function private.can_edit_move(uuid) to authenticated;

-- items / serials
create policy "items read" on public.move_items for select to authenticated using ((select private.can_use()));
create policy "items write" on public.move_items for insert to authenticated with check (private.can_edit_move(move_id));
create policy "items update" on public.move_items for update to authenticated using (private.can_edit_move(move_id)) with check (private.can_edit_move(move_id));
create policy "items delete" on public.move_items for delete to authenticated using (private.can_edit_move(move_id));
create policy "serials read" on public.serials for select to authenticated using ((select private.can_use()));
create policy "serials write" on public.serials for insert to authenticated with check (private.can_edit_move(move_id));
create policy "serials update" on public.serials for update to authenticated using (private.can_edit_move(move_id)) with check (private.can_edit_move(move_id));
create policy "serials delete" on public.serials for delete to authenticated using (private.can_edit_move(move_id));

-- eans
create policy "eans read" on public.eans for select to authenticated using ((select private.can_use()));
create policy "eans add" on public.eans for insert to authenticated with check ((select private.can_use()) and created_by = (select auth.uid()));
create policy "eans admin delete" on public.eans for delete to authenticated using ((select private.is_admin()));

-- push subscriptions: own only
create policy "push own read" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "push own add" on public.push_subscriptions for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy "push own delete" on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));

-- stock view
create view public.stock with (security_invoker = true) as
  select i.model, sum(i.qty * case m.type when 'out' then -1 when 'back' then -1 else 1 end)::int as qty
  from public.move_items i join public.moves m on m.id = i.move_id
  group by i.model;
grant select on public.stock to authenticated;

-- atomic save of one movement with its lines and serials (runs with the caller's rights).
-- The "operator" is always the name of the signed-in person, so nobody can write in someone else's name.
create or replace function public.save_move(p jsonb, p_id uuid default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare mid uuid; it jsonb; s jsonb; me text;
begin
  select display_name into me from public.profiles where id = (select auth.uid());
  if p_id is null then
    insert into public.moves (type, date, waybill, customer, project, note, operator, via)
    values (p->>'type', (p->>'date')::date, coalesce(p->>'waybill',''), coalesce(p->>'customer',''), coalesce(p->>'project',''),
            coalesce(p->>'note',''), coalesce(me,''), coalesce(p->>'via','manual'))
    returning id into mid;
  else
    update public.moves set type = p->>'type', date = (p->>'date')::date, waybill = coalesce(p->>'waybill',''),
      customer = coalesce(p->>'customer',''), project = coalesce(p->>'project',''), note = coalesce(p->>'note',''),
      edited_by = (select auth.uid()), edited_at = now()
    where id = p_id returning id into mid;
    if mid is null then raise exception 'not allowed or not found'; end if;
    delete from public.move_items where move_id = mid;
    if p ? 'serials' then delete from public.serials where move_id = mid; end if;
  end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'no items'; end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    insert into public.move_items (move_id, model, qty, customer, label)
    values (mid, it->>'model', (it->>'qty')::int, coalesce(it->>'customer',''), coalesce(it->>'label',''));
  end loop;
  for s in select * from jsonb_array_elements(coalesce(p->'serials','[]'::jsonb)) loop
    insert into public.serials (move_id, serial, k, ean, code, model, part)
    values (mid, coalesce(s->>'serial',''), coalesce(s->>'k',''), coalesce(s->>'ean',''), coalesce(s->>'code',''), s->>'model', s->>'part');
  end loop;
  return mid;
end $$;
revoke all on function public.save_move(jsonb, uuid) from public, anon;
grant execute on function public.save_move(jsonb, uuid) to authenticated;

-- server-only values (push keys). RLS on, no grants: only the server function can read it.
create table if not exists public.app_secrets (key text primary key, value jsonb not null, created_at timestamptz not null default now());
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

-- ===== Waybill reading, other materials, kept waybill files =====
create table if not exists public.reader_log (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  kind text not null, files int not null default 1,
  in_tokens int not null default 0, out_tokens int not null default 0,
  at timestamptz not null default now());
alter table public.reader_log enable row level security;
revoke all on public.reader_log from anon, authenticated;
grant select on public.reader_log to authenticated;
create policy "reader log admin read" on public.reader_log for select to authenticated using ((select private.is_admin()));

alter table public.moves add column if not exists extras jsonb not null default '[]';
alter table public.moves add column if not exists file_path text not null default '';

create or replace function public.save_move(p jsonb, p_id uuid default null) returns uuid
language plpgsql set search_path to '' as $function$
declare mid uuid; it jsonb; s jsonb; me text; ex jsonb;
begin
  select display_name into me from public.profiles where id = (select auth.uid());
  ex := case when jsonb_typeof(p->'extras') = 'array' then p->'extras' else '[]'::jsonb end;
  if p_id is null then
    insert into public.moves (type, date, waybill, customer, project, note, operator, via, extras, file_path)
    values (p->>'type', (p->>'date')::date, coalesce(p->>'waybill',''), coalesce(p->>'customer',''), coalesce(p->>'project',''),
            coalesce(p->>'note',''), coalesce(me,''), coalesce(p->>'via','manual'), ex, coalesce(p->>'file_path',''))
    returning id into mid;
  else
    update public.moves set type = p->>'type', date = (p->>'date')::date, waybill = coalesce(p->>'waybill',''),
      customer = coalesce(p->>'customer',''), project = coalesce(p->>'project',''), note = coalesce(p->>'note',''),
      extras = case when p ? 'extras' then ex else extras end,
      file_path = case when p ? 'file_path' then coalesce(p->>'file_path','') else file_path end,
      edited_by = (select auth.uid()), edited_at = now()
    where id = p_id returning id into mid;
    if mid is null then raise exception 'not allowed or not found'; end if;
    delete from public.move_items where move_id = mid;
    if p ? 'serials' then delete from public.serials where move_id = mid; end if;
  end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 then raise exception 'no items'; end if;
  for it in select * from jsonb_array_elements(p->'items') loop
    insert into public.move_items (move_id, model, qty, customer, label)
    values (mid, it->>'model', (it->>'qty')::int, coalesce(it->>'customer',''), coalesce(it->>'label',''));
  end loop;
  for s in select * from jsonb_array_elements(coalesce(p->'serials','[]'::jsonb)) loop
    insert into public.serials (move_id, serial, k, ean, code, model, part)
    values (mid, coalesce(s->>'serial',''), coalesce(s->>'k',''), coalesce(s->>'ean',''), coalesce(s->>'code',''), s->>'model', s->>'part');
  end loop;
  return mid;
end $function$;

-- private bucket for the waybill files (PDF / photo, max 10 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('waybills', 'waybills', false, 10485760, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do nothing;
create policy "waybills read" on storage.objects for select to authenticated
  using (bucket_id = 'waybills' and (select private.can_use()));
create policy "waybills add" on storage.objects for insert to authenticated
  with check (bucket_id = 'waybills' and (select private.can_use()) and owner_id = ((select auth.uid()))::text);
create policy "waybills admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'waybills' and (select private.is_admin()));

-- ===== Last seen, cancelled moves =====
alter table public.profiles add column if not exists last_seen_at timestamptz;
grant select (last_seen_at), update (last_seen_at) on public.profiles to authenticated;
alter table public.moves add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id),
  add column if not exists cancel_reason text not null default '';
grant select (cancelled_at, cancelled_by, cancel_reason), update (cancelled_at, cancelled_by, cancel_reason) on public.moves to authenticated;
create or replace view public.stock with (security_invoker = true) as
 select i.model, (sum(i.qty * case m.type when 'out' then -1 when 'back' then -1 else 1 end))::integer as qty
   from public.move_items i join public.moves m on m.id = i.move_id
  where m.cancelled_at is null
  group by i.model;
create or replace function public.cancel_move(p_id uuid, p_reason text default '') returns void
language plpgsql security invoker set search_path to '' as $$
begin
  update public.moves set cancelled_at = now(), cancelled_by = (select auth.uid()), cancel_reason = left(coalesce(p_reason, ''), 200)
   where id = p_id and cancelled_at is null;
  if not found then raise exception 'not allowed or already cancelled'; end if;
end $$;
revoke execute on function public.cancel_move(uuid, text) from public, anon;
grant execute on function public.cancel_move(uuid, text) to authenticated;
-- save_move: a cancelled move cannot be edited (update ... where id = p_id and cancelled_at is null)

-- ===== 2026-12-22: edit/cancel only own moves of allowed types; history of edits =====
-- private.may_change_move(owner, type) = may_change(owner) and can_type(type); used by "moves edit" and can_edit_move.
-- "moves delete" is administrator only (others cancel, so the move stays visible).
-- public.move_edits(move_id, edited_by, edited_at, before jsonb, after jsonb): written by save_move on every edit
-- (snapshot from private.move_snap), readable by every member, never updated or deleted by users.

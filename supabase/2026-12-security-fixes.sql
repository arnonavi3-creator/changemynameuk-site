-- Change My Name UK: security fixes from the December 2026 stack review
--
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Safe to run again. Needs schema.sql and payments.sql to have been run before.
--
-- 1. Admin notes move out of the customer's own profile row (which the
--    customer can read) into admin_notes, which only admins can read.
-- 2. A customer only sees a payment in their account when they were signed in
--    when they paid. Payments matched by the email typed on Stripe's page are
--    for admins only.

begin;

-- 1. Admin notes --------------------------------------------------------------

create table if not exists public.admin_notes (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  note        text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);
alter table public.admin_notes enable row level security;

drop policy if exists "admins manage notes" on public.admin_notes;
create policy "admins manage notes" on public.admin_notes
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop trigger if exists admin_notes_touch on public.admin_notes;
create trigger admin_notes_touch before update on public.admin_notes
  for each row execute function public.touch_updated_at();

grant select, insert, update, delete on public.admin_notes to authenticated;

-- Copy existing notes across, then remove the old column.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'notes') then
    insert into public.admin_notes (user_id, note, updated_by)
    select id, notes, null from public.profiles where coalesce(notes, '') <> ''
    on conflict (user_id) do nothing;
  end if;
end;
$$;

-- The guard no longer mentions notes (it would fail once the column is gone).
create or replace function public.profiles_guard()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if not public.is_admin() and current_user = 'authenticated' then
    if new.stage is distinct from old.stage and new.stage not in ('checklist', 'scanned', 'in_progress') then
      new.stage := old.stage;
    end if;
  end if;
  return new;
end;
$$;

-- The admin list view now reads notes from admin_notes. security_invoker means
-- a customer querying it gets an empty notes column.
drop view if exists public.customer_overview;
alter table public.profiles drop column if exists notes;

create view public.customer_overview
with (security_invoker = true) as
select
  p.id, p.email, p.first_name, p.reason, p.nation, p.event_date, p.stage,
  p.created_at, p.last_seen_at, n.note as notes,
  count(g.id)                                              as items,
  count(g.id) filter (where g.status = 'to_do')            as to_do,
  count(g.id) filter (where g.status = 'asked')            as asked,
  count(g.id) filter (where g.status = 'done')             as done,
  count(g.id) filter (where g.status = 'confirmed')        as confirmed,
  count(g.id) filter (where g.source = 'scanner')          as from_scanner,
  max(g.updated_at)                                        as last_change
from public.profiles p
left join public.admin_notes n on n.user_id = p.id
left join public.progress g on g.user_id = p.id and g.status <> 'not_needed'
group by p.id, n.note;

grant select on public.customer_overview to authenticated;

-- 2. Payments -----------------------------------------------------------------

alter table public.payments add column if not exists linked_by text check (linked_by in ('account', 'email'));
update public.payments set linked_by = 'email' where user_id is not null and linked_by is null;

drop policy if exists "own payments read" on public.payments;
create policy "own payments read" on public.payments
  for select to authenticated
  using ((user_id = auth.uid() and linked_by = 'account') or public.is_admin());

create or replace function public.payments_link_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null and new.linked_by is null then
    new.linked_by := 'email';
  end if;
  if new.user_id is null and new.email is not null then
    select id into new.user_id from auth.users where lower(email) = lower(new.email) limit 1;
    if new.user_id is not null then new.linked_by := 'email'; end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

commit;

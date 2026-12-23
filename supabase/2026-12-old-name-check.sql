-- Change My Name UK: public scan organisations on the customer's change list (Dec 2026)
--
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Safe to run again. Needs schema.sql and 2026-12-security-fixes.sql first.
-- (schema.sql already has all of this for a new project.)
--
-- 1. progress rows can come from the public scan (source 'public_scan', one row
--    per organisation, with a detail column for who acts and the pages we
--    confirmed) or from a customer's text or photo (source 'customer_message').
-- 2. Only admins can add those rows. A customer can tick them or say "not me",
--    but can't add them or change what they say.
-- 3. A new status, held, for a page that may show something private: nothing is
--    sent until the customer says yes.
-- 4. The admin list counts them.

begin;

alter table public.progress add column if not exists detail jsonb;
alter table public.progress drop constraint if exists progress_source_check;
alter table public.progress add constraint progress_source_check
  check (source in ('checklist', 'scanner', 'admin', 'public_scan', 'customer_message'));
-- held: a page that may show something private. Nothing is sent until she says yes.
alter table public.progress drop constraint if exists progress_status_check;
alter table public.progress add constraint progress_status_check
  check (status in ('to_do', 'asked', 'done', 'confirmed', 'not_needed', 'held'));

create or replace function public.progress_before()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    -- Keep a date the website sent (e.g. the date of a confirmation email), else now.
    if new.status_on is not distinct from old.status_on then new.status_on := now(); end if;
  end if;
  if new.status in ('to_do', 'asked', 'not_needed', 'held') then new.confirmed_how := null; end if;
  -- A customer can't claim a confirmation method only staff can set.
  if not public.is_admin() and new.confirmed_how in ('reply_from_org', 'staff')
     and (tg_op = 'INSERT' or new.confirmed_how is distinct from old.confirmed_how) then
    new.confirmed_how := 'ticked';
  end if;
  -- Public scan results are added by us after we've checked them. A customer
  -- can tick them or say "not me" (status), but can't add them or change what
  -- they say. The detail column is ours on every row.
  if not public.is_admin() and current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.source = 'public_scan' then
        raise exception 'Only staff can add public scan results' using errcode = '42501';
      end if;
      new.detail := null;
    else
      if old.source = 'public_scan' or new.source = 'public_scan' then
        new.source := old.source;
        new.item_key := old.item_key;
        new.org_id := old.org_id;
        new.title := old.title;
        new.next_step := old.next_step;
      end if;
      new.detail := old.detail;
    end if;
  end if;
  return new;
end;
$$;

drop view if exists public.customer_overview;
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
  max(g.updated_at)                                        as last_change,
  count(g.id) filter (where g.source = 'public_scan')      as from_public_scan
from public.profiles p
left join public.admin_notes n on n.user_id = p.id
left join public.progress g on g.user_id = p.id and g.status <> 'not_needed'
group by p.id, n.note;

grant select on public.customer_overview to authenticated;

commit;

-- Change My Name UK: lists sent from the inbox scanner's "Send my list" (Dec 2026)
--
-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Safe to run again.
--
-- Until Dec 2026 these lists went to a Netlify form (scan-results), where
-- Netlify's spam filter hid most of them. Now the scanner sends them to the
-- Netlify function scan-list, which saves them here through submit_scan_list()
-- and emails us. The admin page (/admin/) shows every list, matched to the
-- customer account with the same email when there is one.
--
-- Security: row level security is on. Nobody can read lists except admins.
-- The website can't write to the table directly: it can only call
-- submit_scan_list(), which checks every field and limits how often one email
-- address can send.

create table if not exists public.scan_lists (
  id                bigint generated always as identity primary key,
  created_at        timestamptz not null default now(),
  email             text not null,
  user_id           uuid references auth.users (id) on delete set null,  -- account with the same email, if any
  old_surname       text,
  new_surname       text,
  -- One entry per organisation, as the scanner showed it:
  --   { id, name, domain, platform, name_used: 'old name' | 'new name' | 'not sure', greeting }
  -- id is the catalogue id (scan/catalogue.json), or 'x-...' for a company not on our list.
  items             jsonb not null default '[]'::jsonb,
  item_count        integer not null default 0,
  -- Companies not on our list, "domain | name" per line (for the weekly scan).
  new_organisations text,
  -- scanner: sent from /scan/. netlify: copied in by hand from an old Netlify form entry.
  source            text not null default 'scanner' check (source in ('scanner', 'netlify')),
  handled_at        timestamptz,                       -- when we dealt with it (admin)
  admin_note        text
);
create index if not exists scan_lists_created_idx on public.scan_lists (created_at desc);
create index if not exists scan_lists_user_idx on public.scan_lists (user_id);
create index if not exists scan_lists_email_idx on public.scan_lists (lower(email));
alter table public.scan_lists enable row level security;

drop policy if exists "admins manage scan lists" on public.scan_lists;
create policy "admins manage scan lists" on public.scan_lists
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Link a list to the account with the same email, when it's added by an admin
-- or when the person signs up later.
create or replace function public.scan_lists_link_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is null then
    select id into new.user_id from auth.users where lower(email) = lower(new.email) limit 1;
  end if;
  new.item_count := coalesce(jsonb_array_length(new.items), 0);
  return new;
end;
$$;
drop trigger if exists scan_lists_link_user on public.scan_lists;
create trigger scan_lists_link_user before insert or update of email, items on public.scan_lists
  for each row execute function public.scan_lists_link_user();

create or replace function public.scan_lists_link_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update scan_lists set user_id = new.id where user_id is null and lower(email) = lower(new.email);
  return new;
end;
$$;
drop trigger if exists scan_lists_link_new_user on auth.users;
create trigger scan_lists_link_new_user after insert on auth.users
  for each row execute function public.scan_lists_link_new_user();

-- The only way in from the website. Returns the new list's id.
create or replace function public.submit_scan_list(
  p_email text, p_old_surname text, p_new_surname text, p_items jsonb, p_new_organisations text
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  clean jsonb := '[]'::jsonb;
  it jsonb;
  new_id bigint;
begin
  p_email := lower(trim(coalesce(p_email, '')));
  if length(p_email) > 254 or p_email !~ '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$' then
    raise exception 'bad email' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 500 then
    raise exception 'bad list' using errcode = '22023';
  end if;
  -- One email address can send at most 10 lists an hour, and everyone together 300 a day.
  if (select count(*) from scan_lists where lower(email) = p_email and created_at > now() - interval '1 hour') >= 10
     or (select count(*) from scan_lists where created_at > now() - interval '1 day') >= 300 then
    raise exception 'too many lists' using errcode = '54000';
  end if;
  -- Keep only the fields we use, as short text.
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it) = 'object' then
      clean := clean || jsonb_build_array(jsonb_build_object(
        'id',        left(coalesce(it ->> 'id', ''), 120),
        'name',      left(coalesce(it ->> 'name', ''), 160),
        'domain',    left(coalesce(it ->> 'domain', ''), 120),
        'platform',  coalesce(it -> 'platform' = 'true'::jsonb, false),
        'name_used', case when it ->> 'name_used' in ('old name', 'new name') then it ->> 'name_used' else 'not sure' end,
        'greeting',  left(coalesce(it ->> 'greeting', ''), 160)));
    end if;
  end loop;
  insert into scan_lists (email, old_surname, new_surname, items, new_organisations, source)
  values (p_email, left(nullif(trim(coalesce(p_old_surname, '')), ''), 200), left(nullif(trim(coalesce(p_new_surname, '')), ''), 100),
          clean, left(nullif(coalesce(p_new_organisations, ''), ''), 40000), 'scanner')
  returning id into new_id;
  return new_id;
end;
$$;

revoke all on function public.submit_scan_list(text, text, text, jsonb, text) from public;
grant execute on function public.submit_scan_list(text, text, text, jsonb, text) to anon, authenticated;
grant select, insert, update, delete on public.scan_lists to authenticated;
grant usage, select on all sequences in schema public to authenticated;

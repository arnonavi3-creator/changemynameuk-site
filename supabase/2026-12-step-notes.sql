-- Change My Name UK: notes on each step, and "which plan have I paid for?"
--
-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run again.
-- Needs schema.sql and payments.sql first. Until it's run, the checklist keeps
-- notes on the visitor's device only and shows no "Your plan" panel.
--
-- 1. progress_notes: notes on a step of a customer's list (progress.item_key).
--    Written by the customer on /check/ (author 'customer'), by Juliet, our
--    assistant, with the server-only secret key (author 'bot'), or by us on
--    /admin/ (author 'staff'). The customer sees every note on their own
--    steps and can delete only their own.
-- 2. my_plan(): tells a signed-in customer which plan they've paid for, so the
--    checklist can show "Your plan" and who does each step. It returns only the
--    products, status and date, never the payer's name, address or amount, so
--    it's safe to match an order by the email they signed in with (a sign-in
--    link proves they own that email) as well as by account.

begin;

create table if not exists public.progress_notes (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  item_key    text not null,                 -- the step, as in progress.item_key
  author      text not null check (author in ('customer', 'bot', 'staff')),
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists progress_notes_user_idx on public.progress_notes (user_id, item_key);
alter table public.progress_notes enable row level security;

drop policy if exists "own notes read" on public.progress_notes;
create policy "own notes read" on public.progress_notes
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "own notes add" on public.progress_notes;
create policy "own notes add" on public.progress_notes
  for insert to authenticated with check (user_id = auth.uid() and author = 'customer');
drop policy if exists "own notes delete" on public.progress_notes;
create policy "own notes delete" on public.progress_notes
  for delete to authenticated using (user_id = auth.uid() and author = 'customer');
drop policy if exists "admins manage step notes" on public.progress_notes;
create policy "admins manage step notes" on public.progress_notes
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, delete on public.progress_notes to authenticated;
-- Juliet (later) writes with the secret key, which bypasses row level security.
grant select, insert, update, delete on public.progress_notes to service_role;

create or replace function public.my_plan()
returns table (products text[], status text, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.products, p.status, p.paid_at
  from public.payments p
  where p.status in ('paid', 'partly_refunded')
    and (p.user_id = auth.uid()
         or (auth.jwt() ->> 'email' is not null and lower(p.email) = lower(auth.jwt() ->> 'email')))
  order by p.paid_at desc nulls last
$$;
revoke all on function public.my_plan() from public, anon;
grant execute on function public.my_plan() to authenticated;

commit;

-- Change My Name UK: paid orders from Stripe
--
-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run again.
-- Needs schema.sql first (for is_admin()).
--
-- One row per Stripe Checkout session. Only the Netlify function
-- stripe-webhook writes here, with the server-only secret key. Customers can
-- read their own orders; admins can read all of them. No card details are ever
-- stored: Stripe keeps those.

create table if not exists public.payments (
  stripe_session_id  text primary key,
  payment_intent     text,
  stripe_customer    text,
  user_id            uuid references auth.users (id) on delete set null,
  linked_by          text check (linked_by in ('account', 'email')),  -- how user_id was found
  email              text,
  name               text,
  products           text[] not null default '{}',   -- wedding or divorce, deed_poll
  amount_subtotal    integer,                         -- pence, before discount
  amount_total       integer,                         -- pence, what they paid
  amount_refunded    integer not null default 0,
  currency           text,
  promotion_code     text,                            -- Stripe promotion code id (other discount codes)
  shipping           jsonb,                           -- name and address for the posted deed poll
  terms_version      text,                            -- terms agreed to, with "start straight away" consent
  status             text not null default 'pending'
                     check (status in ('pending', 'paid', 'failed', 'refunded', 'partly_refunded')),
  livemode           boolean not null default false, -- false = Stripe test payment
  paid_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
alter table public.payments add column if not exists terms_version text;
alter table public.payments add column if not exists linked_by text check (linked_by in ('account', 'email'));
create index if not exists payments_payment_intent on public.payments (payment_intent);
create index if not exists payments_email on public.payments (lower(email));
create index if not exists payments_user on public.payments (user_id);

alter table public.payments enable row level security;

drop policy if exists "own payments read" on public.payments;
-- A customer sees an order only when they were signed in when they paid
-- (linked_by = 'account'). An order matched only by the email typed on
-- Stripe's page is visible to admins, because anyone can type any email.
create policy "own payments read" on public.payments
  for select to authenticated
  using ((user_id = auth.uid() and linked_by = 'account') or public.is_admin());
-- No insert/update policy for the website: only the webhook (secret key) writes.

-- The webhook sets user_id (linked_by 'account') when the customer was signed
-- in at checkout. Otherwise we suggest the account with the same email, for
-- admins only (linked_by 'email').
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

drop trigger if exists payments_link_user on public.payments;
create trigger payments_link_user before insert or update on public.payments
  for each row execute function public.payments_link_user();

grant select on public.payments to authenticated;
grant select, insert, update on public.payments to service_role;

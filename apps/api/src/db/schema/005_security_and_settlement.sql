-- ============================================================================
-- WONDER Migration 005: Financial Security Boundary, Billing Orders & Atomic Settlement
-- ============================================================================

-- 1. Prevent non-service-role clients from mutating financial columns on profiles
create or replace function public.guard_profile_financial_columns()
returns trigger
language plpgsql
as $$
declare
  v_role text;
begin
  v_role := coalesce(current_setting('request.jwt.claim.role', true), '');
  if v_role <> 'service_role' and current_user <> 'postgres' then
    if new.credits_remaining is distinct from old.credits_remaining
       or new.tier is distinct from old.tier then
      raise exception 'Financial profile columns are server-managed'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_financial_columns on public.profiles;
create trigger trg_guard_profile_financial_columns
  before update on public.profiles
  for each row execute function public.guard_profile_financial_columns();

-- 2. Unique refund per job_id + unique payment_reference on credit_transactions
alter table public.credit_transactions
  add column if not exists payment_reference text;

create unique index if not exists idx_credit_tx_unique_job_refund
  on public.credit_transactions (job_id)
  where type = 'refund' and job_id is not null;

create unique index if not exists idx_credit_tx_unique_payment_ref
  on public.credit_transactions (payment_reference)
  where payment_reference is not null;

-- 3. Harden refund_user_tokens with profile row lock & deduction verification
create or replace function public.refund_user_tokens(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_job_id uuid
)
returns table (ok boolean, new_balance integer)
language plpgsql
security definer set search_path = public
as $$
declare
  v_current integer;
  v_has_deduction boolean;
begin
  if p_amount <= 0 or p_job_id is null then
    select credits_remaining into v_current from public.profiles where id = p_user_id;
    return query select true, coalesce(v_current, 0);
    return;
  end if;

  select credits_remaining into v_current
  from public.profiles
  where id = p_user_id
  for update;

  select exists(
    select 1 from public.credit_transactions
    where job_id = p_job_id and user_id = p_user_id and type = 'deduction'
  ) into v_has_deduction;

  if not v_has_deduction then
    return query select true, coalesce(v_current, 0);
    return;
  end if;

  begin
    insert into public.credit_transactions (user_id, amount, type, reason, job_id)
    values (p_user_id, p_amount, 'refund', p_reason, p_job_id);
  exception when unique_violation then
    return query select true, coalesce(v_current, 0);
    return;
  end;

  update public.profiles
  set credits_remaining = credits_remaining + p_amount,
      updated_at = now()
  where id = p_user_id
  returning credits_remaining into v_current;

  return query select true, coalesce(v_current, 0);
end;
$$;

-- 4. Server-managed Billing Orders table for Paystack verification & idempotency
create table if not exists public.billing_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reference text not null unique,
  pack_id text,
  plan_id text check (plan_id in ('starter', 'creator', 'studio')),
  amount_kobo integer not null check (amount_kobo > 0),
  currency text not null default 'NGN',
  tokens integer not null check (tokens > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_billing_orders_user on public.billing_orders(user_id, created_at desc);

alter table public.billing_orders enable row level security;

drop policy if exists "Users view own billing orders" on public.billing_orders;
create policy "Users view own billing orders" on public.billing_orders
  for select using (auth.uid() = user_id);

-- 5. Atomic Billing Order Fulfillment RPC (exactly-once per Paystack reference)
create or replace function public.fulfill_billing_order(
  p_reference text,
  p_paid_amount_kobo integer,
  p_paid_currency text
)
returns table (ok boolean, already_paid boolean, new_balance integer, tokens_added integer, new_tier text)
language plpgsql
security definer set search_path = public
as $$
declare
  v_order public.billing_orders%rowtype;
  v_balance integer;
  v_reason text;
  v_tx_type text;
begin
  select * into v_order
  from public.billing_orders
  where reference = p_reference
  for update;

  if not found then
    return query select false, false, 0, 0, null::text;
    return;
  end if;

  if v_order.status = 'paid' then
    select credits_remaining into v_balance from public.profiles where id = v_order.user_id;
    return query select true, true, coalesce(v_balance, 0), 0, v_order.plan_id;
    return;
  end if;

  if upper(coalesce(p_paid_currency, '')) <> upper(v_order.currency)
     or p_paid_amount_kobo <> v_order.amount_kobo then
    return query select false, false, 0, 0, null::text;
    return;
  end if;

  v_tx_type := case when v_order.plan_id is not null then 'subscription_grant' else 'topup' end;
  v_reason := case
    when v_order.plan_id is not null then 'Paystack · ' || initcap(v_order.plan_id) || ' Plan'
    else 'Paystack · ' || coalesce(v_order.pack_id, 'Token Pack')
  end;

  update public.billing_orders
  set status = 'paid',
      paid_at = now()
  where id = v_order.id;

  update public.profiles
  set credits_remaining = credits_remaining + v_order.tokens,
      tier = coalesce(v_order.plan_id, tier),
      updated_at = now()
  where id = v_order.user_id
  returning credits_remaining into v_balance;

  insert into public.credit_transactions (user_id, amount, type, reason, payment_reference)
  values (v_order.user_id, v_order.tokens, v_tx_type, v_reason, p_reference);

  return query select true, false, coalesce(v_balance, 0), v_order.tokens, v_order.plan_id;
end;
$$;

-- 6. Restrict all privileged token RPCs strictly to service_role
revoke execute on function public.deduct_user_tokens(uuid, integer, text, uuid) from public, anon, authenticated;
revoke execute on function public.refund_user_tokens(uuid, integer, text, uuid) from public, anon, authenticated;
revoke execute on function public.grant_user_tokens(uuid, integer, text, text, text) from public, anon, authenticated;
revoke execute on function public.fulfill_billing_order(text, integer, text) from public, anon, authenticated;

grant execute on function public.deduct_user_tokens(uuid, integer, text, uuid) to service_role;
grant execute on function public.refund_user_tokens(uuid, integer, text, uuid) to service_role;
grant execute on function public.grant_user_tokens(uuid, integer, text, text, text) to service_role;
grant execute on function public.fulfill_billing_order(text, integer, text) to service_role;

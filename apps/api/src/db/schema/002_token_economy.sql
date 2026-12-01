-- ============================================================================
-- WONDER Migration 002: Token Economy, Ledger & Atomic RPCs (Supabase Postgres)
-- ============================================================================

-- 1. Update Starter free welcome grant default to 50 tokens
alter table public.profiles
  alter column credits_remaining set default 50;

-- 2. Add token_cost column on jobs so failed jobs can always refund exact amount
alter table public.jobs
  add column if not exists token_cost integer not null default 0 check (token_cost >= 0);

-- 3. Credit Transactions Ledger
create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null,
  type text not null check (type in ('deduction', 'refund', 'subscription_grant', 'topup')),
  reason text not null,
  job_id uuid references public.jobs(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_credit_tx_user_id on public.credit_transactions(user_id, created_at desc);
create index if not exists idx_credit_tx_job_id on public.credit_transactions(job_id);

alter table public.credit_transactions enable row level security;

create policy "Users view own credit transactions" on public.credit_transactions
  for select using (auth.uid() = user_id);

-- 4. Atomic Token Deduction RPC (row-level lock prevents concurrent double-spend)
create or replace function public.deduct_user_tokens(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_job_id uuid default null
)
returns table (ok boolean, new_balance integer)
language plpgsql
security definer set search_path = public
as $$
declare
  v_current integer;
begin
  if p_amount <= 0 then
    select credits_remaining into v_current from public.profiles where id = p_user_id;
    return query select true, coalesce(v_current, 0);
    return;
  end if;

  select credits_remaining into v_current
  from public.profiles
  where id = p_user_id
  for update;

  if v_current is null or v_current < p_amount then
    return query select false, coalesce(v_current, 0);
    return;
  end if;

  update public.profiles
  set credits_remaining = credits_remaining - p_amount,
      updated_at = now()
  where id = p_user_id
  returning credits_remaining into v_current;

  insert into public.credit_transactions (user_id, amount, type, reason, job_id)
  values (p_user_id, -p_amount, 'deduction', p_reason, p_job_id);

  return query select true, v_current;
end;
$$;

-- 5. Atomic Token Refund RPC (idempotent per job_id so a failed job can never refund twice)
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
  v_already_refunded boolean;
begin
  if p_amount <= 0 then
    select credits_remaining into v_current from public.profiles where id = p_user_id;
    return query select true, coalesce(v_current, 0);
    return;
  end if;

  select exists(
    select 1 from public.credit_transactions
    where job_id = p_job_id and type = 'refund'
  ) into v_already_refunded;

  if v_already_refunded then
    select credits_remaining into v_current from public.profiles where id = p_user_id;
    return query select true, coalesce(v_current, 0);
    return;
  end if;

  update public.profiles
  set credits_remaining = credits_remaining + p_amount,
      updated_at = now()
  where id = p_user_id
  returning credits_remaining into v_current;

  insert into public.credit_transactions (user_id, amount, type, reason, job_id)
  values (p_user_id, p_amount, 'refund', p_reason, p_job_id);

  return query select true, coalesce(v_current, 0);
end;
$$;

-- 6. Atomic Token Grant / Top-Up / Plan Upgrade RPC
create or replace function public.grant_user_tokens(
  p_user_id uuid,
  p_amount integer,
  p_type text,
  p_reason text,
  p_new_tier text default null
)
returns table (ok boolean, new_balance integer)
language plpgsql
security definer set search_path = public
as $$
declare
  v_current integer;
begin
  update public.profiles
  set credits_remaining = credits_remaining + p_amount,
      tier = coalesce(p_new_tier, tier),
      updated_at = now()
  where id = p_user_id
  returning credits_remaining into v_current;

  insert into public.credit_transactions (user_id, amount, type, reason)
  values (p_user_id, p_amount, p_type, p_reason);

  return query select true, coalesce(v_current, 0);
end;
$$;

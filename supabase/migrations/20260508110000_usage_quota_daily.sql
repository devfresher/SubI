-- Generic per-user daily usage counter, replacing the in-memory Map in
-- lib/parsers/llm/receiptLLMQuota.ts (broken across multi-instance deployments).
-- Not LLM-specific: docs/REVAMP_PLAN.md section 3 ops notes also call out sync rate
-- limits needing the same treatment; only 'receipt_llm' is wired up in Phase 1.

create table public.usage_quota_daily (
  user_id uuid not null references public.users (id) on delete cascade,
  quota_kind text not null check (quota_kind in ('receipt_llm')),
  day_utc date not null,
  call_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, quota_kind, day_utc)
);

alter table public.usage_quota_daily enable row level security;

-- No anon/authenticated policies — consumed only via the try_consume_usage_quota
-- security definer function below (called from receiptLLMQuota.ts).

create or replace function public.try_consume_usage_quota(
  p_user_id uuid,
  p_quota_kind text,
  p_day_utc date,
  p_cap int
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  insert into public.usage_quota_daily (user_id, quota_kind, day_utc, call_count)
  values (p_user_id, p_quota_kind, p_day_utc, 0)
  on conflict (user_id, quota_kind, day_utc) do nothing;

  update public.usage_quota_daily
  set call_count = call_count + 1, updated_at = now()
  where user_id = p_user_id
    and quota_kind = p_quota_kind
    and day_utc = p_day_utc
    and call_count < p_cap
  returning call_count into v_count;

  return v_count is not null;
end;
$$;

comment on function public.try_consume_usage_quota is
  'Atomic check-and-increment for a per-user/day/kind cap. Returns true and increments when under p_cap, false (no increment) when at/over cap.';

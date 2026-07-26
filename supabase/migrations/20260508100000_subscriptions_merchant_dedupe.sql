-- Link subscriptions to the merchant catalog (dedupe key per docs/REVAMP_PLAN.md
-- section 8) and add the 'review' status to host Stage 4's low-confidence output
-- ahead of the Review-inbox UI (section 9a).

alter table public.subscriptions
  add column if not exists merchant_id uuid references public.merchants (id) on delete set null;

alter table public.subscriptions
  add column if not exists confidence_score numeric(3, 2)
  check (confidence_score is null or confidence_score between 0 and 1);

create index if not exists subscriptions_user_merchant_id_idx on public.subscriptions (user_id, merchant_id);

alter table public.subscriptions drop constraint if exists subscriptions_status_check;

alter table public.subscriptions
  add constraint subscriptions_status_check check (status in ('active', 'ignored', 'review'));

comment on column public.subscriptions.merchant_id is
  'Catalog merchant this row was matched to (KB hit or LLM-confirmed sender); null for manual/unmatched entries. Dedupe key per section 8.';
comment on column public.subscriptions.confidence_score is
  'Detection-time confidence (0-1): 1.00 for KB/template hits, LLM verdict confidence otherwise; null for manual entries.';
comment on column public.subscriptions.status is
  'active | ignored | review — review hosts low-confidence Stage 4 finds pending user confirm/dismiss.';

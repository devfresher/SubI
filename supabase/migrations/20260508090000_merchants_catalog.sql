-- Global merchant knowledge base (the moat, docs/REVAMP_PLAN.md section 3/9a).
-- Two tables: `merchants` is the public catalog (also powers manual-add, section 7);
-- `merchant_domains` is the internal Stage 3 detection lookup (one row per exact
-- sending hostname, tri-state classification for negative caching). Payment-processor
-- domains (stripe.com, paystack.com, paddle.com, ...) are never rows here — see
-- lib/parsers/trustedProcessorDomains.ts.

create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  canonical_name text not null,
  category text not null check (
    category in (
      'streaming_video', 'music_audio', 'pay_tv', 'telecom_isp',
      'cloud_storage', 'productivity_saas', 'developer_tools', 'ai_tools',
      'news_media', 'fitness_health', 'gaming', 'finance_fintech',
      'education', 'dating', 'vpn_security', 'ecommerce_membership', 'other'
    )
  ),
  is_subscription_service boolean not null default true,
  typical_cadence text not null default 'monthly' check (
    typical_cadence in ('weekly', 'monthly', 'quarterly', 'yearly', 'custom', 'unknown')
  ),
  cancel_url text,
  logo_url text,
  known_plan_prices jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.merchants.known_plan_prices is
  'Array of {label, amount, currency, cadence} tiers, e.g. [{"label":"Netflix Premium","amount":7000,"currency":"NGN","cadence":"monthly"}]. Powers manual-add plan-tier chips (section 7). Shape validated in app layer, not DB.';

create index merchants_category_idx on public.merchants (category) where is_active;

create table public.merchant_domains (
  id uuid primary key default gen_random_uuid(),
  domain text not null unique,
  merchant_id uuid references public.merchants (id) on delete cascade,
  classification text not null check (classification in ('subscription', 'not_subscription')),
  confidence numeric(3, 2) not null default 1.00 check (confidence between 0 and 1),
  source text not null default 'seed' check (source in ('seed', 'llm_confirmed', 'user_confirmed')),
  confirmed_count int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merchant_domains_domain_lowercase check (domain = lower(domain)),
  constraint merchant_domains_merchant_required check (
    (classification = 'subscription' and merchant_id is not null)
    or (classification = 'not_subscription' and merchant_id is null)
  )
);

comment on column public.merchant_domains.domain is
  'Exact lowercased sending hostname (e.g. mailer.netflix.com), not eTLD+1 — one merchant may have several rows.';
comment on column public.merchant_domains.classification is
  'subscription = confirmed real merchant (merchant_id set); not_subscription = negative cache, skips repeat LLM calls.';

create index merchant_domains_merchant_id_idx on public.merchant_domains (merchant_id);

alter table public.merchants enable row level security;
alter table public.merchant_domains enable row level security;

create policy merchants_public_read
  on public.merchants
  for select
  to anon, authenticated
  using (is_active = true);

grant select on public.merchants to anon, authenticated;

-- merchant_domains: no anon/authenticated policies. Internal detection-engine table
-- (confidence/classification), never read directly by the client; manual-add catalog
-- search reads `merchants` only. Written only via service-role during sync.

-- Seed: global staples + the Nigerian layer named in the revamp plan. Representative
-- set for Phase 1; full ~200-300 row catalog is an ongoing curation task.
insert into public.merchants (slug, canonical_name, category, typical_cadence, cancel_url, known_plan_prices)
values
  ('netflix', 'Netflix', 'streaming_video', 'monthly', 'https://www.netflix.com/cancelplan',
    '[{"label":"Standard","amount":4400,"currency":"NGN","cadence":"monthly"},{"label":"Premium","amount":7000,"currency":"NGN","cadence":"monthly"}]'::jsonb),
  ('spotify', 'Spotify', 'music_audio', 'monthly', 'https://www.spotify.com/account/subscription/', '[]'::jsonb),
  ('apple-music', 'Apple Music', 'music_audio', 'monthly', 'https://music.apple.com/account/subscriptions', '[]'::jsonb),
  ('youtube-premium', 'YouTube Premium', 'streaming_video', 'monthly', 'https://www.youtube.com/paid_memberships', '[]'::jsonb),
  ('disney-plus', 'Disney+', 'streaming_video', 'monthly', 'https://www.disneyplus.com/account', '[]'::jsonb),
  ('amazon-prime', 'Amazon Prime', 'ecommerce_membership', 'monthly', 'https://www.amazon.com/manageyourprime', '[]'::jsonb),
  ('chatgpt', 'ChatGPT Plus', 'ai_tools', 'monthly', 'https://chat.openai.com/#settings', '[]'::jsonb),
  ('github', 'GitHub', 'developer_tools', 'monthly', 'https://github.com/settings/billing', '[]'::jsonb),
  ('notion', 'Notion', 'productivity_saas', 'monthly', 'https://www.notion.so/my-account', '[]'::jsonb),
  ('dropbox', 'Dropbox', 'cloud_storage', 'monthly', 'https://www.dropbox.com/account/billing', '[]'::jsonb),
  ('google-one', 'Google One', 'cloud_storage', 'monthly', 'https://one.google.com/settings', '[]'::jsonb),
  ('icloud', 'iCloud+', 'cloud_storage', 'monthly', 'https://www.icloud.com/settings', '[]'::jsonb),
  ('nordvpn', 'NordVPN', 'vpn_security', 'monthly', 'https://my.nordaccount.com/billing/', '[]'::jsonb),
  ('linkedin-premium', 'LinkedIn Premium', 'productivity_saas', 'monthly', 'https://www.linkedin.com/premium/manage/', '[]'::jsonb),
  ('canva', 'Canva Pro', 'productivity_saas', 'monthly', 'https://www.canva.com/settings/billing', '[]'::jsonb),
  ('dstv', 'DSTV', 'pay_tv', 'monthly', 'https://www.dstvafrica.com/en-ng/manage-account', '[]'::jsonb),
  ('gotv', 'GOtv', 'pay_tv', 'monthly', 'https://www.gotvafrica.com', '[]'::jsonb),
  ('showmax', 'Showmax', 'streaming_video', 'monthly', 'https://www.showmax.com/eng/account', '[]'::jsonb),
  ('startimes', 'StarTimes', 'pay_tv', 'monthly', null, '[]'::jsonb),
  ('spectranet', 'Spectranet', 'telecom_isp', 'monthly', null, '[]'::jsonb),
  ('boomplay', 'Boomplay', 'music_audio', 'monthly', null, '[]'::jsonb),
  ('irokotv', 'iROKOtv', 'streaming_video', 'monthly', null, '[]'::jsonb),
  ('mtn-ng', 'MTN Nigeria', 'telecom_isp', 'monthly', null, '[]'::jsonb),
  ('airtel-ng', 'Airtel Nigeria', 'telecom_isp', 'monthly', null, '[]'::jsonb)
on conflict (slug) do update set
  canonical_name = excluded.canonical_name,
  category = excluded.category,
  typical_cadence = excluded.typical_cadence,
  cancel_url = excluded.cancel_url,
  known_plan_prices = excluded.known_plan_prices,
  updated_at = now();

insert into public.merchant_domains (domain, merchant_id, classification, source)
select d.domain, m.id, 'subscription', 'seed'
from (
  values
    ('netflix.com', 'netflix'), ('mailer.netflix.com', 'netflix'),
    ('spotify.com', 'spotify'),
    ('apple.com', 'apple-music'), ('email.apple.com', 'apple-music'),
    ('youtube.com', 'youtube-premium'),
    ('disneyplus.com', 'disney-plus'),
    ('amazon.com', 'amazon-prime'),
    ('openai.com', 'chatgpt'),
    ('github.com', 'github'),
    ('notion.so', 'notion'), ('mail.notion.so', 'notion'),
    ('dropbox.com', 'dropbox'),
    ('google.com', 'google-one'),
    ('nordvpn.com', 'nordvpn'),
    ('linkedin.com', 'linkedin-premium'),
    ('canva.com', 'canva'),
    ('dstvafrica.com', 'dstv'), ('dstv.com', 'dstv'),
    ('gotvafrica.com', 'gotv'),
    ('showmax.com', 'showmax'),
    ('startimes.com.ng', 'startimes'),
    ('spectranet.com.ng', 'spectranet'),
    ('boomplay.com', 'boomplay'),
    ('irokotv.com', 'irokotv'),
    ('mtnonline.com', 'mtn-ng'),
    ('airtel.com.ng', 'airtel-ng')
) as d (domain, slug)
join public.merchants m on m.slug = d.slug
on conflict (domain) do update set
  merchant_id = excluded.merchant_id,
  classification = excluded.classification,
  updated_at = now();

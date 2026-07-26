# SubI Revamp Plan — direction of record

> Source: extended product deliberation (claude.ai, July 2026). Read this before making
> non-trivial changes. When code conflicts with this plan, the plan wins unless the
> founder says otherwise.

## 1. Founding problem

Forgotten LinkedIn trial renewed and debited ₦87,000 the moment funds landed, with no
warning. SubI's job: **never let a user get ambushed by a recurring charge again.**
Emotional register of the product = relief and control, not luxury.

## 2. Diagnosis: why detection is inaccurate today

Current pipeline (`lib/parsers/pipeline/runInboxPipeline.ts`):
Gmail keyword query → newsletter gate → templates → `BasicKeywordParser` → LLM only as
last resort for Pro.

Root causes of noise:

1. **Wrong granularity.** Classification happens per *email*, but a subscription is a
   *sender-level* entity. Marketing mail from real merchants (Netflix promos with
   prices) defeats per-message keyword logic.
2. **Weakest classifier decides.** The keyword parser fires before the LLM and its
   match is final (keyword + any date ⇒ "subscription"). The precise tool only runs
   when the sloppy tool gives up — backwards. LLM cost in 2026 no longer justifies
   rules-first decisions; rules should only be a token-saving pre-filter.
3. **LLM has no context.** Single email in isolation; no sender history, no
   cross-user knowledge.

Guiding principle: **precision over recall.** Showing newsletters as subscriptions
destroys trust; missing an obscure subscription is fine (manual add exists).

## 3. Target detection architecture (funnel)

- **Stage 0 — Retrieval.** Widen Gmail query toward transactional fingerprints
  (`from:(noreply OR billing OR receipts)`, subjects: receipt/invoice/payment/renewal)
  and ALWAYS pull known payment processors: stripe.com, paddle.com, paystack.co,
  paypal.com, flutterwave.com, lemonsqueezy.com, Apple receipts, Google Play. These
  are the near-100%-precision anchor set.
- **Stage 1 — Deterministic discard filters (no AI).** Keep newsletter gate, but only
  ever as a *discard* filter, never as an accept path.
- **Stage 2 — Sender aggregation.** Group surviving messages by sender domain.
  Classify ~15–25 candidate merchants per sync, not ~120 emails.
- **Stage 3 — Global merchant knowledge base (the moat).** Shared table
  `merchants(domain, canonical_name, is_subscription_service, cancel_url,
  typical_cadence, logo, category, known_plan_prices)`. Confirmed once by any user's
  pipeline ⇒ free for everyone after. Seed manually with top ~200–300 services:
  global staples + Nigerian layer (DSTV, GOtv, Showmax, Startimes, Spectranet,
  Boomplay, iROKOtv, MTN/Airtel bundles…). Eliminates most LLM calls and gives real
  logos + verified cancel links.
- **Stage 4 — LLM verification, batched, primary for unknowns.** One call per
  *sender* with 2–3 representative emails. Output: is-paid-recurring, name, amount,
  currency, cadence, next billing date, cancel/manage URL, confidence 0–1. Use batch
  API for initial backfill. Low-confidence results go to a UI **"Review" inbox**
  ("We found 3 possible subscriptions — confirm or dismiss"), never straight to the
  main list. Confirms/dismisses feed the merchant KB as labels.
- **Stage 5 — Amount corroboration.** Parsed money + past-tense charge language
  ("charged", "payment successful") is the strongest accept signal. Marketing talks
  about prices; receipts talk about charges.

Ops notes: move the LLM per-user quota from in-memory Map to Postgres/Redis
(current `receiptLLMQuota.ts` breaks multi-instance). Same for sync rate limits.

## 4. AI cost & credits decision

- Do **not** expose credits for core sync — metered anxiety contradicts the product.
  Meter internally only. With KB + sender batching, initial sync ≈ 10–20 LLM calls
  (~$0.01–0.03/user), incremental ≈ 0.
- Gate plans by **capability**: mailbox count, sync freshness (weekly vs Gmail
  push/watch), reminder lead time + channels (WhatsApp matters in NG), history depth,
  AI extras (cancellation-email drafts, spend analytics).
- Visible credits only if/when expensive on-demand agent actions ship (e.g.
  cancellation agent).

## 5. Pricing stance (avoid the irony)

1. Genuinely useful free tier (1 mailbox, detection, basic reminders).
2. Offer **lifetime / one-time** alongside monthly Pro — on-message for a product
   about escaping recurring charges.
3. **Radical cancellation ease as brand**: prominent one-click cancel in-app, and
   SubI emails users before ITS OWN renewal. Cancel endpoint already exists
   (`app/api/billing/subscription/cancel/route.ts`) — surface it.
4. Anchor on the founding story: ₦87k saved vs ~₦2–3k/month.

## 6. UI / IA direction

Visual language:
- Retire the "premium fintech" costume as the *overall* theme. Calmer utilitarian
  confidence (Linear/Mercury/Copilot Money register). Gold survives only as accent
  for money amounts and urgent states.
- Strip decoration layers (border+gradient+shadow+ring). Flat surfaces, hairline
  borders, let typography + numbers carry hierarchy.
- Copy must be user-centric, never app-centric. No routing explanations. Empty
  states carry the action button inline (no "go to Settings → Mailboxes").

Information architecture:
- **Merge Dashboard + Subscriptions into ONE screen.**
  - Hero = the user's number: "₦41,200 / month" + "9 active · next charge in 3 days".
    NOT the word "Dashboard".
  - Then "Upcoming" (next 14 days, urgency-colored), then everything else.
  - Filter chips for all/active/ignored; mailbox becomes a *filter*, never the
    grouping structure. Small source chip per card (Gmail icon / "manual").
- Sync is ambient: "last synced 2h ago · sync now" on the main screen; mailbox
  connect lives in onboarding + one Settings row.
- Onboarding is the make-or-break 90 seconds: connect Gmail → animated scan →
  "We found 8 subscriptions totaling ₦41,200/month" reveal → confirm uncertain ones.
- Every element must answer: what am I paying, when's the next hit, how do I stop it.

## 7. Manual add via provider catalog

- The merchants KB **is** the catalog — one table serves detection AND manual add.
- Flow: "+ Add" → instant search (logo + name + category) → prefilled form: plan-tier
  chips ("Netflix Premium — ₦7,000/mo"), cadence + currency defaulted, smart date
  chips. Target < 15 seconds for a known service. "Add custom" escape hatch; custom
  entries are signal for catalog curation.
- Benefits: logos everywhere; cancel links even for manual entries; **cold-start
  without Gmail** — onboarding can show a logo grid ("tap what you pay for") so Gmail
  connect becomes an upgrade ("find the ones you forgot"), not a gate.

## 8. Open decisions (resolve before building both paths)

- **Dedupe/merge:** when detection later finds a manually-added merchant —
  lean: auto-merge on exact catalog-merchant match (quiet toast); prompt only when
  amounts conflict. Requires dedupe key = catalog merchant ID (schema decision now).
- Refactor existing `lib/parsers/` to sender-level vs rebuild fresh around KB-first.
- Launch promise honesty: "we find the big ones instantly, add the rest in 10s" vs
  chasing full auto-detection.

## 9. Build order (target: launch in ~4 weeks)

1. **Weeks 1–2:** merchant KB table + seed data; pipeline restructure to
   sender-level, KB-first, LLM-primary for unknowns; quotas → DB.
2. **Weeks 2–3:** onboarding rebuild + single-screen dashboard; catalog-powered
   manual add; Review inbox for low-confidence finds.
3. **Weeks 3–4:** reminders polish (WhatsApp channel via Termii/Twilio worth
   evaluating), pricing page (free + monthly + lifetime), launch.
4. **Post-launch:** Outlook provider, bank/SMS debit parsing (strong NG v2 — many
   subscriptions are card debits with no email), cancellation agent.

## 9a. Phase 1 schema decision (locked 2026-07-26)

Design for the Week 1-2 build-order item ("merchant KB table + seed data; pipeline restructure
to sender-level, KB-first, LLM-primary for unknowns; quotas → DB"). Full design lives in the
implementation plan history; this records the decisions so future work doesn't re-litigate them.

- **Two tables, not one**: `merchants` (public catalog — canonical_name, category, cancel_url,
  logo, `known_plan_prices` jsonb, also powers the manual-add catalog from section 7) +
  `merchant_domains` (internal detection lookup — one row per exact sending hostname, tri-state
  `classification` of `subscription`/`not_subscription` for negative caching, `source`
  seed/llm_confirmed/user_confirmed, `confirmed_count`). Splitting them keeps confidence/
  classification internals out of the client-readable catalog.
- **Domain matching is exact full-hostname**, not eTLD+1 stripping (e.g. `netflix.com` and
  `mailer.netflix.com` are separate seed rows). Zero false-positive risk, no public-suffix-list
  dependency, safe for `.com.ng`-style domains — costs a bit more seed/curation effort per
  subdomain, accepted trade-off.
- **Payment processor domains never become `merchant_domains` rows** (stripe.com, paystack.co,
  paddle.com, paypal.com, flutterwave.com, lemonsqueezy.com) — one processor fans out to
  hundreds of unrelated merchants. They stay a separate small hardcoded constant used only at
  Stage 0 (always-pull) and Stage 1 (gate bypass).
- **`subscriptions` gains `merchant_id`** (nullable FK, `on delete set null`) as the dedupe key
  section 8 asked for — resolves "auto-merge on exact catalog-merchant match." Falls back to
  today's `normalized_name` matching only when `merchant_id` is null (manual/unmatched entries).
- **`subscriptions.status` gains `'review'`** now (not deferred to Phase 2), reusing existing
  list/query infra to host Stage 4's low-confidence output ahead of the Review-inbox UI actually
  being built.
- **Sender grouping (Stage 2) is stateless per sync run** — no cross-sync persistence of partial
  per-sender email state. A sender with only one email in a given incremental sync still gets
  LLM-verified off just that email; KB hits make repeat senders cheap after first confirmation
  regardless.
- **LLM quota moves to a generic `usage_quota_daily(user_id, quota_kind, day_utc, call_count)`
  table** (not LLM-specific), with an atomic `try_consume_usage_quota` `security definer`
  function, replacing the in-memory `Map` in `receiptLLMQuota.ts`. Only `quota_kind =
  'receipt_llm'` is wired in Phase 1; sync rate limits are a follow-up using the same table.

Migration files (in order): `merchants_catalog` (schema + seed), `subscriptions_merchant_dedupe`,
`usage_quota_daily`.

## 10. Non-negotiables carried over from AGENTS.md

Secrets never client-side; RLS on all tenant tables; Gmail tokens AES-256-GCM;
edge functions filter by user_id; reminder times = user IANA tz → UTC notify_at.

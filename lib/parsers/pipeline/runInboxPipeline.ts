import type { SupabaseClient } from "@supabase/supabase-js";
import { extractFirstBillingDateYmd } from "@/lib/parsers/dateExtract";
import { emailHaystack } from "@/lib/parsers/emailHaystack";
import { hasMonetaryCue, hasStrongBillingContext, shouldSkipNewsletterLike } from "@/lib/parsers/gates/newsletterGate";
import { extractSenderVerdictWithLlm, isReceiptLlmConfigured, type SenderVerdict } from "@/lib/parsers/llm/receiptExtractor";
import { tryConsumeReceiptLlmQuota } from "@/lib/parsers/llm/receiptLLMQuota";
import { extractGenericAmount } from "@/lib/parsers/moneyExtract";
import type { NormalizedEmail, SubscriptionDraft } from "@/lib/parsers/parser.interface";
import { pickRichest, type SenderGroup } from "@/lib/parsers/pipeline/groupBySender";
import { tryBillingTemplates } from "@/lib/parsers/templates";
import { normalizeServiceName } from "@/lib/utils/strings";
import * as merchantRepo from "@/repositories/merchant.repository";
import type { SubscriptionStatus, UserPlan } from "@/types";

export type SenderTrace = {
  domain: string;
  stages: string[];
  usedLlm: boolean;
};

export type SenderPipelineResult =
  | {
      ok: true;
      draft: SubscriptionDraft;
      status: SubscriptionStatus;
      merchantId: string | null;
      confidenceScore: number | null;
      sourceMessageId: string;
      trace: SenderTrace;
    }
  | { ok: false; reason: string; trace: SenderTrace };

export type SenderPipelineOptions = {
  userId: string;
  userPlan: UserPlan;
  /** User-scoped RLS client — used for the quota RPC (security definer, safe via this client). */
  supabase: SupabaseClient;
  /** Service-role client — merchants/merchant_domains have no anon/authenticated RLS policies. */
  merchantsClient: SupabaseClient;
};

function logTrace(trace: SenderTrace, ok: boolean, reason?: string): void {
  if (process.env.LOG_INBOX_PARSE === "1") {
    console.log("[inbox-parse]", JSON.stringify({ ...trace, ok, reason: reason ?? null }));
  }
}

function reviewInboxConfidenceThreshold(): number {
  const raw = process.env.REVIEW_INBOX_CONFIDENCE_THRESHOLD;
  const n = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.7;
}

function hasCorroboration(messages: NormalizedEmail[]): boolean {
  return messages.some((m) => {
    const hay = emailHaystack(m);
    return hasMonetaryCue(hay) || hasStrongBillingContext(hay);
  });
}

function buildDraftFromKbMerchant(
  merchant: NonNullable<merchantRepo.MerchantDomainLookup["merchant"]>,
  survivors: NormalizedEmail[],
): SubscriptionDraft | null {
  const richest = pickRichest(survivors);
  const hay = emailHaystack(richest);
  const nextBillingDate = extractFirstBillingDateYmd(hay);
  if (!nextBillingDate) return null;
  const money = extractGenericAmount(hay);
  return {
    name: merchant.canonical_name,
    normalizedName: normalizeServiceName(merchant.canonical_name),
    nextBillingDate,
    cancelUrl: merchant.cancel_url,
    provider: merchant.canonical_name,
    amount: money?.amount ?? null,
    currency: money?.currency ?? null,
    billingCadence: merchant.typical_cadence,
  };
}

function draftFromVerdict(
  domain: string,
  verdict: SenderVerdict,
  survivors: NormalizedEmail[],
): SubscriptionDraft | null {
  const nextBillingDate = verdict.nextBillingDate ?? extractFirstBillingDateYmd(emailHaystack(pickRichest(survivors)));
  if (!nextBillingDate) return null;
  const merchant = (verdict.merchantName ?? domain).trim().slice(0, 120) || domain;
  return {
    name: merchant,
    normalizedName: normalizeServiceName(merchant),
    nextBillingDate,
    cancelUrl: verdict.manageUrl ?? null,
    provider: merchant,
    amount: verdict.amount,
    currency: verdict.currency,
    billingCadence: verdict.billingCadence ?? "unknown",
  };
}

/**
 * Stages: newsletter gate (discard-only) → merchant KB lookup → deterministic
 * templates → LLM sender verification (Pro, unknowns only) → amount/charge-language
 * corroboration decides active vs review. One call per sender group, not per email.
 */
export async function runSenderPipeline(
  group: SenderGroup,
  options: SenderPipelineOptions,
): Promise<SenderPipelineResult> {
  const trace: SenderTrace = { domain: group.domain, stages: [], usedLlm: false };

  const survivors = group.messages.filter((m) => !shouldSkipNewsletterLike(m));
  if (survivors.length === 0) {
    trace.stages.push("skip:newsletter_gate");
    logTrace(trace, false, "newsletter_like");
    return { ok: false, reason: "newsletter_like", trace };
  }

  const kbHit = await merchantRepo.findMerchantByDomain(options.merchantsClient, group.domain);
  if (kbHit?.classification === "not_subscription") {
    trace.stages.push("kb_negative_cache");
    logTrace(trace, false, "kb_known_not_subscription");
    return { ok: false, reason: "kb_known_not_subscription", trace };
  }
  if (kbHit?.classification === "subscription" && kbHit.merchant) {
    const draft = buildDraftFromKbMerchant(kbHit.merchant, survivors);
    if (draft) {
      await merchantRepo.bumpDomainConfirmation(options.merchantsClient, group.domain);
      trace.stages.push("kb_hit");
      logTrace(trace, true);
      return {
        ok: true,
        draft,
        status: "active",
        merchantId: kbHit.merchant.id,
        confidenceScore: 1,
        sourceMessageId: pickRichest(survivors).messageId,
        trace,
      };
    }
  }

  for (const m of survivors) {
    const templateDraft = tryBillingTemplates(m);
    if (templateDraft) {
      trace.stages.push("template");
      logTrace(trace, true);
      return {
        ok: true,
        draft: templateDraft,
        status: "active",
        merchantId: null,
        confidenceScore: 1,
        sourceMessageId: m.messageId,
        trace,
      };
    }
  }

  if (options.userPlan === "pro" && isReceiptLlmConfigured()) {
    const allowed = await tryConsumeReceiptLlmQuota(options.supabase, options.userId);
    if (allowed) {
      trace.usedLlm = true;
      const representatives = group.representatives.length > 0 ? group.representatives : survivors.slice(0, 3);
      const verdict = await extractSenderVerdictWithLlm(group.domain, representatives);
      if (verdict) {
        if (!verdict.isSubscriptionSender) {
          await merchantRepo.recordNegativeDomain(options.merchantsClient, group.domain, verdict.confidence, "llm_confirmed");
          trace.stages.push("llm_negative");
          logTrace(trace, false, "llm_not_subscription");
          return { ok: false, reason: "llm_not_subscription", trace };
        }

        const draft = draftFromVerdict(group.domain, verdict, survivors);
        if (!draft) {
          trace.stages.push("llm_no_date");
          logTrace(trace, false, "no_match");
          return { ok: false, reason: "no_match", trace };
        }

        const corroborated = hasCorroboration(survivors);
        const status: SubscriptionStatus =
          verdict.confidence >= reviewInboxConfidenceThreshold() && corroborated ? "active" : "review";

        let merchantId: string | null = null;
        if (verdict.confidence >= 0.9 && corroborated) {
          merchantId = await merchantRepo.upsertMerchantFromLlmVerdict(options.merchantsClient, {
            domain: group.domain,
            merchantName: draft.name,
            category: verdict.category ?? null,
            cadence: draft.billingCadence,
            manageUrl: verdict.manageUrl ?? null,
            confidence: verdict.confidence,
          });
        }

        trace.stages.push("llm");
        logTrace(trace, true);
        return {
          ok: true,
          draft,
          status,
          merchantId,
          confidenceScore: verdict.confidence,
          sourceMessageId: pickRichest(survivors).messageId,
          trace,
        };
      }
      trace.stages.push("llm_miss");
    }
  }

  trace.stages.push("no_match");
  logTrace(trace, false, "no_match");
  return { ok: false, reason: "no_match", trace };
}

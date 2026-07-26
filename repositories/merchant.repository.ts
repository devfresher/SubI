import type { SupabaseClient } from "@supabase/supabase-js";
import type { BillingCadence, MerchantCategory, MerchantDomainClassification, MerchantRow } from "@/types";

/**
 * All functions here require a service-role client (see lib/supabase/service-role.ts).
 * merchant_domains has no anon/authenticated RLS policies by design (docs/REVAMP_PLAN.md
 * section 9a) — it's an internal detection-engine table, never read directly by the client.
 */

export interface MerchantDomainLookup {
  classification: MerchantDomainClassification;
  merchant: MerchantRow | null;
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "merchant";
}

/** Stage 3: exact lowercased-hostname lookup. Returns null when the domain is unknown to the KB. */
export async function findMerchantByDomain(
  supabase: SupabaseClient,
  domain: string,
): Promise<MerchantDomainLookup | null> {
  const { data, error } = await supabase
    .from("merchant_domains")
    .select("classification, merchant:merchants(*)")
    .eq("domain", domain.toLowerCase())
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    classification: data.classification as MerchantDomainClassification,
    merchant: (data.merchant as unknown as MerchantRow | null) ?? null,
  };
}

/** Reinforces trust in an existing KB domain after a repeat independent confirmation. */
export async function bumpDomainConfirmation(supabase: SupabaseClient, domain: string): Promise<void> {
  const { data, error } = await supabase
    .from("merchant_domains")
    .select("id, confirmed_count")
    .eq("domain", domain.toLowerCase())
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const { error: updateError } = await supabase
    .from("merchant_domains")
    .update({ confirmed_count: (data.confirmed_count as number) + 1, updated_at: new Date().toISOString() })
    .eq("id", data.id as string);
  if (updateError) throw updateError;
}

export interface LlmMerchantWriteback {
  domain: string;
  merchantName: string;
  category: MerchantCategory | null;
  cadence: BillingCadence;
  manageUrl: string | null;
  confidence: number;
}

/** High-confidence LLM sender verdict ⇒ "confirmed once, free for everyone after." Find-or-create the merchant, upsert the domain classification. */
export async function upsertMerchantFromLlmVerdict(
  supabase: SupabaseClient,
  input: LlmMerchantWriteback,
): Promise<string> {
  const slug = slugify(input.merchantName);
  const { data: merchant, error: merchantError } = await supabase
    .from("merchants")
    .upsert(
      {
        slug,
        canonical_name: input.merchantName,
        category: input.category ?? "other",
        typical_cadence: input.cadence,
        cancel_url: input.manageUrl,
      },
      { onConflict: "slug" },
    )
    .select("id")
    .single();
  if (merchantError) throw merchantError;

  const merchantId = merchant.id as string;

  const { error: domainError } = await supabase.from("merchant_domains").upsert(
    {
      domain: input.domain.toLowerCase(),
      merchant_id: merchantId,
      classification: "subscription",
      confidence: input.confidence,
      source: "llm_confirmed",
    },
    { onConflict: "domain" },
  );
  if (domainError) throw domainError;
  return merchantId;
}

/** Negative cache: domain confirmed NOT to be a subscription sender, skips future LLM calls for it. */
export async function recordNegativeDomain(
  supabase: SupabaseClient,
  domain: string,
  confidence: number,
  source: "seed" | "llm_confirmed" | "user_confirmed",
): Promise<void> {
  const { error } = await supabase.from("merchant_domains").upsert(
    {
      domain: domain.toLowerCase(),
      merchant_id: null,
      classification: "not_subscription",
      confidence,
      source,
    },
    { onConflict: "domain" },
  );
  if (error) throw error;
}

/** Review-inbox confirm/dismiss feedback feeds straight back into the KB (Stage 4). Built now even though the Review-inbox UI ships in Phase 2. */
export async function recordUserFeedback(
  supabase: SupabaseClient,
  domain: string,
  decision: "confirm" | "dismiss",
): Promise<void> {
  if (decision === "dismiss") {
    await recordNegativeDomain(supabase, domain, 1, "user_confirmed");
    return;
  }
  const { data, error } = await supabase
    .from("merchant_domains")
    .select("id")
    .eq("domain", domain.toLowerCase())
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const { error: updateError } = await supabase
    .from("merchant_domains")
    .update({ source: "user_confirmed", confidence: 1, updated_at: new Date().toISOString() })
    .eq("id", data.id as string);
  if (updateError) throw updateError;
}

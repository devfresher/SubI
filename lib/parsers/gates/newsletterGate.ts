import { emailHaystack } from "@/lib/parsers/emailHaystack";
import { isTrustedProcessorSender } from "@/lib/parsers/trustedProcessorDomains";
import type { NormalizedEmail } from "@/lib/parsers/parser.interface";

/** Paid / receipt language strong enough to override “list” bulk signals without a currency line. */
export const STRONG_BILLING_CONTEXT =
  /\b(receipt|invoice|charged|payment\s+(received|successful|completed)|amount\s+due|subscription\s+(renew|will\s+renew)|subscription\s+is\s+now\s+active|auto-?renew)\b/i;

export const MONEY_CUE =
  /\b(NGN|USD|EUR|GBP|CAD|AUD|ZAR|₦|\$|€|£)\s*[\d]{1,3}(?:[,.\s]\d{3})*(?:[.,]\d{2})?\b|\b[\d]{1,3}(?:[,.\s]\d{3})*(?:[.,]\d{2})\s*(?:NGN|USD|EUR|GBP|CAD)\b/i;

export function hasMonetaryCue(haystack: string): boolean {
  return MONEY_CUE.test(haystack.slice(0, 12_000));
}

/** Stage 5 corroboration signal: parsed money + past-tense charge language is the strongest accept signal. */
export function hasStrongBillingContext(haystack: string): boolean {
  return STRONG_BILLING_CONTEXT.test(haystack.slice(0, 8000));
}

/**
 * Drop obvious newsletter / marketing mail that matched Gmail’s broad retrieval query
 * but is unlikely to be a payable subscription receipt. Discard-only (Stage 1) — never
 * an accept path.
 */
export function shouldSkipNewsletterLike(message: NormalizedEmail): boolean {
  if (isTrustedProcessorSender(message.from)) {
    return false;
  }

  const hay = emailHaystack(message);
  const listUnsub = !!message.listUnsubscribe?.trim();
  const precedenceBulk = /\b(bulk|list|junk)\b/i.test(message.precedence ?? "");

  if (!listUnsub && !precedenceBulk) {
    return false;
  }

  if (hasMonetaryCue(hay) || hasStrongBillingContext(hay)) {
    return false;
  }

  return listUnsub || precedenceBulk;
}

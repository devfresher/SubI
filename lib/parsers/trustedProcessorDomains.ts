import { primaryFromEmail } from "@/lib/parsers/fromAddress";

/**
 * Payment processors: near-100%-precision anchor set (docs/REVAMP_PLAN.md Stage 0/1).
 * These never become `merchant_domains` rows — one processor domain fans out to
 * hundreds of unrelated merchants (Stripe/Paystack send receipts on behalf of anyone).
 * paystack.com is Paystack's actual sending domain — the plan doc's "paystack.co" is
 * a typo; kept accurate here so real detection isn't broken.
 */
export const TRUSTED_PROCESSOR_DOMAINS = [
  "stripe.com",
  "paypal.com",
  "paystack.com",
  "paddle.com",
  "fastspring.com",
  "recurly.com",
  "flutterwave.com",
  "lemonsqueezy.com",
] as const;

const TRUSTED_PROCESSOR_DOMAINS_RE = new RegExp(
  `(?:^|@)(?:${TRUSTED_PROCESSOR_DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|")})\\b`,
  "i",
);

export function isTrustedProcessorSender(fromHeader: string): boolean {
  const email = primaryFromEmail(fromHeader);
  const host = email.includes("@") ? (email.split("@")[1] ?? "") : "";
  if (!host) return TRUSTED_PROCESSOR_DOMAINS_RE.test(fromHeader);
  return TRUSTED_PROCESSOR_DOMAINS_RE.test(`@${host}`);
}

/** Gmail search fragment to always-pull processor receipts at Stage 0, regardless of keyword match. */
export function processorAnchorGmailQuery(): string {
  return `newer_than:90d (${TRUSTED_PROCESSOR_DOMAINS.map((d) => `from:${d}`).join(" OR ")})`;
}

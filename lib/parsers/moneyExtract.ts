export interface MoneyMatch {
  amount: number;
  currency: string;
}

const CURRENCY_PATTERNS: Array<{ re: RegExp; currency: string }> = [
  { re: /₦\s*([\d,]+(?:\.\d{2})?)/, currency: "NGN" },
  { re: /\bNGN\s*([\d,]+(?:\.\d{2})?)\b/i, currency: "NGN" },
  { re: /\$\s*([\d,]+\.?\d{0,2})\b/, currency: "USD" },
  { re: /\bUSD\s*([\d,]+\.?\d{0,2})\b/i, currency: "USD" },
  { re: /€\s*([\d,]+(?:\.\d{2})?)/, currency: "EUR" },
  { re: /£\s*([\d,]+(?:\.\d{2})?)/, currency: "GBP" },
];

/** Currency-agnostic amount extraction for the Stage 3 KB-hit path (templates keep their own currency-specific extractors). */
export function extractGenericAmount(haystack: string): MoneyMatch | null {
  for (const { re, currency } of CURRENCY_PATTERNS) {
    const m = haystack.match(re);
    if (m?.[1]) {
      const n = Number.parseFloat(m[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) {
        return { amount: Math.round(n * 100) / 100, currency };
      }
    }
  }
  return null;
}

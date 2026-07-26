import type { SupabaseClient } from "@supabase/supabase-js";

function utcDayString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Per-user daily cap for receipt LLM calls, backed by the `usage_quota_daily` table
 * and the atomic `try_consume_usage_quota` security-definer function — replaces the
 * old in-memory Map, which broke across multi-instance deployments.
 */
export async function tryConsumeReceiptLlmQuota(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const raw = process.env.RECEIPT_LLM_DAILY_CAP_PER_USER ?? "48";
  const cap = Number.parseInt(raw, 10);
  const limit = Number.isFinite(cap) && cap > 0 ? cap : 48;

  const { data, error } = await supabase.rpc("try_consume_usage_quota", {
    p_user_id: userId,
    p_quota_kind: "receipt_llm",
    p_day_utc: utcDayString(),
    p_cap: limit,
  });
  if (error) throw error;
  return Boolean(data);
}

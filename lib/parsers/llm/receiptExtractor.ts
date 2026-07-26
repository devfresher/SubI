import { emailHaystack } from "@/lib/parsers/emailHaystack";
import type { NormalizedEmail } from "@/lib/parsers/parser.interface";
import { z } from "zod";

const MERCHANT_CATEGORIES = [
  "streaming_video",
  "music_audio",
  "pay_tv",
  "telecom_isp",
  "cloud_storage",
  "productivity_saas",
  "developer_tools",
  "ai_tools",
  "news_media",
  "fitness_health",
  "gaming",
  "finance_fintech",
  "education",
  "dating",
  "vpn_security",
  "ecommerce_membership",
  "other",
] as const;

const SenderVerdictSchema = z.object({
  isSubscriptionSender: z.boolean(),
  merchantName: z.string().max(200).nullable(),
  category: z.enum(MERCHANT_CATEGORIES).nullable().optional(),
  billingCadence: z.enum(["unknown", "weekly", "monthly", "quarterly", "yearly", "custom"]).optional(),
  amount: z.number().nullable(),
  currency: z.string().max(3).nullable(),
  nextBillingDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  manageUrl: z.string().url().nullable().optional(),
  confidence: z.number().min(0).max(1),
});

export type SenderVerdict = z.infer<typeof SenderVerdictSchema>;

export function isReceiptLlmConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return false;
  if (process.env.RECEIPT_LLM_DISABLED === "1" || process.env.RECEIPT_LLM_DISABLED === "true") {
    return false;
  }
  return true;
}

function truncate(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/**
 * Stage 4: one LLM call per sender domain, using 2-3 representative emails —
 * replaces the old per-email call. Server-only; never log full bodies to clients.
 * Returns null when the model declines or the response is invalid.
 */
export async function extractSenderVerdictWithLlm(
  domain: string,
  representatives: NormalizedEmail[],
): Promise<SenderVerdict | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || representatives.length === 0) return null;

  const model = process.env.OPENAI_RECEIPT_MODEL?.trim() || "gpt-4o-mini";
  const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");

  const payload = {
    domain,
    emails: representatives.map((m) => ({
      subject: m.subject,
      snippet: truncate(m.snippet, 1200),
      from: truncate(m.from, 300),
      bodyPreview: truncate(emailHaystack(m), 4000),
    })),
  };

  const userContent = `Given ${representatives.length} representative email(s) from sender domain "${domain}", decide whether this sender is a paid recurring subscription / billing service (exclude pure newsletters, digests, one-off purchase receipts, and marketing with no recurring charge). If yes, extract merchant + billing fields from the best available email. Always set confidence 0-1 for how certain you are of the isSubscriptionSender verdict either way.\n\n${JSON.stringify(payload)}`;

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 500,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'You classify email senders for a subscription tracker. Reply with one JSON object only, keys: isSubscriptionSender (boolean), merchantName (string or null), category (one of streaming_video|music_audio|pay_tv|telecom_isp|cloud_storage|productivity_saas|developer_tools|ai_tools|news_media|fitness_health|gaming|finance_fintech|education|dating|vpn_security|ecommerce_membership|other, or null), billingCadence (unknown|weekly|monthly|quarterly|yearly|custom, default unknown), amount (number or null), currency (ISO 4217 3-letter or null), nextBillingDate ("YYYY-MM-DD" or null), manageUrl (https URL to manage/cancel or null), confidence (0-1, how certain you are of isSubscriptionSender). If the sender is not a paid recurring subscription service, set isSubscriptionSender false, other fields null, and still give a confidence for that negative call.',
          },
          { role: "user", content: userContent },
        ],
      }),
    });
  } catch (e) {
    console.error("[receipt-llm] fetch error:", e);
    return null;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error("[receipt-llm] API error:", res.status, errText.slice(0, 500));
    return null;
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = json.choices?.[0]?.message?.content?.trim();
  if (!raw) {
    return null;
  }

  try {
    return SenderVerdictSchema.parse(JSON.parse(raw));
  } catch (e) {
    console.error("[receipt-llm] parse/schema:", e);
    return null;
  }
}

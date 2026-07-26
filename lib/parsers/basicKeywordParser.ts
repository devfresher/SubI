import { emailHaystack } from "@/lib/parsers/emailHaystack";
import type { NormalizedEmail } from "@/lib/parsers/parser.interface";

const KEYWORD_RE = /subscription|billing|trial|renewal/i;

/**
 * Signal only, not a decision — keyword + any date used to be sufficient and final
 * ("weakest classifier decides", docs/REVAMP_PLAN.md section 2). Now used only as
 * (a) an LLM-call ordering tiebreaker near the daily quota cap, and (b) one input
 * into Stage 5 corroboration alongside money cues / strong billing language.
 */
export function hasBillingKeywordSignal(message: NormalizedEmail): boolean {
  return KEYWORD_RE.test(emailHaystack(message));
}

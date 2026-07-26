import { primaryFromEmail } from "@/lib/parsers/fromAddress";
import type { NormalizedEmail } from "@/lib/parsers/parser.interface";

export interface SenderGroup {
  domain: string;
  messages: NormalizedEmail[];
  /** Up to 3 representative messages for the Stage 4 LLM call — richest body first. */
  representatives: NormalizedEmail[];
}

const MAX_REPRESENTATIVES = 3;

function domainFromEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1);
}

/** No date field on NormalizedEmail, so "richest" (longest body) stands in for "most representative." */
export function pickRichest(messages: NormalizedEmail[]): NormalizedEmail {
  return [...messages].sort(
    (a, b) => b.bodyText.length + b.snippet.length - (a.bodyText.length + a.snippet.length),
  )[0] as NormalizedEmail;
}

function pickRepresentatives(messages: NormalizedEmail[]): NormalizedEmail[] {
  return [...messages]
    .sort((a, b) => b.bodyText.length + b.snippet.length - (a.bodyText.length + a.snippet.length))
    .slice(0, MAX_REPRESENTATIVES);
}

/** Stage 2: group a sync's fetched batch by sender domain. Stateless per sync run — no cross-sync persistence. */
export function groupBySenderDomain(messages: NormalizedEmail[]): SenderGroup[] {
  const groups = new Map<string, NormalizedEmail[]>();
  for (const m of messages) {
    const domain = domainFromEmail(primaryFromEmail(m.from));
    if (!domain) continue;
    const list = groups.get(domain);
    if (list) {
      list.push(m);
    } else {
      groups.set(domain, [m]);
    }
  }
  return Array.from(groups.entries()).map(([domain, msgs]) => ({
    domain,
    messages: msgs,
    representatives: pickRepresentatives(msgs),
  }));
}

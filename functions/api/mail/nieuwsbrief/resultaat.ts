// Het Apps Script meldt hier per opgehaalde evenementmail of Gmail ze aanvaardde (zie server/communicatie.ts). Een
// verbinding kan alleen de status van haar eigen berichten wijzigen (server/mailverbinding.ts).
import { fail, json, readJson } from "../../../../server/basis.ts";
import { MAX_PER_CLAIM, reportNewsletters, scriptCall, type CommEnv, type NewsletterResult } from "../../../../server/communicatie.ts";
import { scriptCaller, scriptInfo } from "../../../../server/mailverbinding.ts";

function toResult(value: unknown): NewsletterResult | null {
  const v = (value ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(v.recipientId) || !Number.isInteger(v.generation) || typeof v.ok !== "boolean") return null;
  return {
    recipientId: v.recipientId as number,
    generation: v.generation as number,
    ok: v.ok,
    error: typeof v.error === "string" ? v.error.slice(0, 300) : undefined,
    at: typeof v.at === "string" ? v.at.slice(0, 40) : undefined,
  };
}

export const onRequestPost: PagesFunction<CommEnv> = async ({ request, env }) => {
  const caller = await scriptCaller(request, env);
  if (caller instanceof Response) return caller;
  const body = await readJson(request);
  const list = Array.isArray(body?.results) ? body.results : null;
  const results = list?.map(toResult);
  if (!results || results.length > MAX_PER_CLAIM || results.some((r) => r === null)) return fail(400, "VALIDATIE", "Ongeldige resultaten.");
  return scriptCall(async () => json({ updated: await reportNewsletters(env, results as NewsletterResult[], caller, scriptInfo(body)) }));
};

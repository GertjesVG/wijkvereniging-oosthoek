// Het Apps Script meldt hier per opgehaalde mail of verzenden lukte (zie server/mail.ts).
import { fail, json, readJson, type Env } from "../../../server/basis.ts";
import { MAX_PER_CLAIM, reportMail, type MailResult } from "../../../server/mail.ts";
import { scriptCaller } from "../../../server/mailverbinding.ts";

function toResult(value: unknown): MailResult | null {
  const v = (value ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(v.outboxId) || !Number.isInteger(v.generation) || typeof v.ok !== "boolean") return null;
  return {
    outboxId: v.outboxId as number,
    generation: v.generation as number,
    ok: v.ok,
    error: typeof v.error === "string" ? v.error.slice(0, 300) : undefined,
  };
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const caller = await scriptCaller(request, env);
  if (caller instanceof Response) return caller;
  const body = await readJson(request);
  const list = Array.isArray(body?.results) ? body.results : null;
  const results = list?.map(toResult);
  if (!results || results.length > MAX_PER_CLAIM || results.some((r) => r === null))
    return fail(400, "VALIDATIE", "Ongeldige resultaten.");
  // Alleen de centrale verbinding verstuurt Sinterklaasbevestigingen: een wijksleutel verandert hier niets.
  if (!caller.central) return json({ updated: 0 });
  return json({ updated: await reportMail(env, results as MailResult[]) });
};

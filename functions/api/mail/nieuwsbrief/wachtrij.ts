// Het Apps Script haalt hier, na de bevestigingsmails, de evenementmails op die nu verstuurd moeten worden: testmails,
// "nu versturen", geplande en automatische verzendingen (zie server/communicatie.ts). Alleen met het gedeelde geheim
// (de centrale Oosthoek-verbinding) of met de koppelsleutel van een wijk (server/mailverbinding.ts): elke verbinding
// krijgt uitsluitend haar eigen berichten. max 0 = alleen een statusmelding (bv. dagquotum op): niets ophalen.
import { fail, json, readJson } from "../../../../server/basis.ts";
import { MAX_PER_CLAIM, claimNewsletters, scriptCall, type CommEnv } from "../../../../server/communicatie.ts";
import { scriptCaller, scriptInfo } from "../../../../server/mailverbinding.ts";

export const onRequestPost: PagesFunction<CommEnv> = async ({ request, env }) => {
  const caller = await scriptCaller(request, env);
  if (caller instanceof Response) return caller;
  const body = await readJson(request);
  const max = typeof body?.max === "number" && Number.isInteger(body.max) ? body.max : 10;
  if (max < 0 || max > MAX_PER_CLAIM) return fail(400, "VALIDATIE", `max moet tussen 0 en ${MAX_PER_CLAIM} liggen.`);
  return scriptCall(async () => json({ jobs: await claimNewsletters(env, max, caller, scriptInfo(body)) }));
};

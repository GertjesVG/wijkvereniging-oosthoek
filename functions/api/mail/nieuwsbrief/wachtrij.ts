// Het Apps Script haalt hier, na de bevestigingsmails, de evenementmails op die nu verstuurd moeten worden: testmails,
// "nu versturen", geplande en automatische verzendingen (zie server/communicatie.ts). Alleen met het gedeelde geheim.
import { fail, json, readJson } from "../../../../server/basis.ts";
import { MAX_PER_CLAIM, claimNewsletters, scriptAccess, scriptCall, type CommEnv } from "../../../../server/communicatie.ts";

export const onRequestPost: PagesFunction<CommEnv> = async ({ request, env }) => {
  const denied = await scriptAccess(request, env);
  if (denied) return denied;
  const body = await readJson(request);
  const max = typeof body?.max === "number" && Number.isInteger(body.max) ? body.max : 10;
  if (max < 1 || max > MAX_PER_CLAIM) return fail(400, "VALIDATIE", `max moet tussen 1 en ${MAX_PER_CLAIM} liggen.`);
  return scriptCall(async () => json({ jobs: await claimNewsletters(env, max) }));
};

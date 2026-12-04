// Het Apps Script haalt hier de bevestigingsmails op die nu verstuurd moeten worden (zie server/mail.ts).
// Alleen met het gedeelde geheim MAIL_API_TOKEN (centrale Oosthoek-verbinding); zonder geheim of database blijft alles in
// de wachtrij. Een koppelsleutel van een wijk (server/mailverbinding.ts) krijgt een lege lijst.
import { fail, json, readJson, type Env } from "../../../server/basis.ts";
import { claimMail, MAX_PER_CLAIM } from "../../../server/mail.ts";
import { scriptCaller } from "../../../server/mailverbinding.ts";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const caller = await scriptCaller(request, env);
  if (caller instanceof Response) return caller;
  const body = await readJson(request);
  const max = typeof body?.max === "number" && Number.isInteger(body.max) ? body.max : 10;
  if (max < 1 || max > MAX_PER_CLAIM) return fail(400, "VALIDATIE", `max moet tussen 1 en ${MAX_PER_CLAIM} liggen.`);
  // De Sinterklaasbevestigingen vertrekken alleen via de centrale Oosthoek-verbinding: een wijksleutel krijgt hier niets.
  if (!caller.central) return json({ jobs: [] });
  return json({ jobs: await claimMail(env, max) });
};

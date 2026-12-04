// Afbeeldingen van evenementmails voor het Apps Script (inline in de mail, met Content-ID). Nooit openbaar: alleen met
// het gedeelde geheim of de koppelsleutel van een wijk, alleen sleutels van e-mailversies uit comm_images (geen andere
// bestanden uit de opslag), en een wijk alleen de beelden van haar eigen mails (server/communicatie.ts).
import { fail } from "../../../../../server/basis.ts";
import { scriptCall, serveScriptImage, type CommEnv } from "../../../../../server/communicatie.ts";
import { scriptCaller } from "../../../../../server/mailverbinding.ts";

export const onRequestGet: PagesFunction<CommEnv> = async ({ request, env, params }) => {
  const caller = await scriptCaller(request, env);
  if (caller instanceof Response) return caller;
  const key = typeof params.sleutel === "string" ? params.sleutel : "";
  if (!/^nieuwsbrief-[0-9a-f-]{36}-mail\.(jpg|png)$/.test(key)) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  return scriptCall(() => serveScriptImage(env, key, caller));
};

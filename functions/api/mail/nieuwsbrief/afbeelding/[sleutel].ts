// Afbeeldingen van evenementmails voor het Apps Script (inline in de mail, met Content-ID). Nooit openbaar: alleen met
// het gedeelde geheim, en alleen sleutels van e-mailversies uit comm_images (geen andere bestanden uit de opslag).
import { fail } from "../../../../../server/basis.ts";
import { scriptAccess, scriptCall, serveScriptImage, type CommEnv } from "../../../../../server/communicatie.ts";

export const onRequestGet: PagesFunction<CommEnv> = async ({ request, env, params }) => {
  const denied = await scriptAccess(request, env);
  if (denied) return denied;
  const key = typeof params.sleutel === "string" ? params.sleutel : "";
  if (!/^nieuwsbrief-[0-9a-f-]{36}-mail\.(jpg|png)$/.test(key)) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  return scriptCall(() => serveScriptImage(env, key));
};

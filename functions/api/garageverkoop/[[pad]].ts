// Openbaar: Garageverkoop (server/garage-publiek.ts). Kaart, inschrijven, publicatie intrekken en logo's.
import type { GarageEnv } from "../../../server/garage.ts";
import { handleGaragePublic } from "../../../server/garage-publiek.ts";

export const onRequest: PagesFunction<GarageEnv> = (context) => {
  const pad = context.params.pad;
  return handleGaragePublic(context.request, context.env, Array.isArray(pad) ? pad : pad ? [pad] : [], context);
};

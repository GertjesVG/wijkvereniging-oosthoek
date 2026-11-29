// Openbaar: vaste activiteiten zoals Breien & Spellen (server/activiteiten.ts): instellingen, uitzonderingen, beelden en flyer.
import { handleActivitiesPublic } from "../../../server/activiteiten.ts";
import type { MediaEnv } from "../../../server/media.ts";

export const onRequest: PagesFunction<MediaEnv> = (context) => {
  const pad = context.params.pad;
  return handleActivitiesPublic(context.request, context.env, Array.isArray(pad) ? pad : pad ? [pad] : []);
};

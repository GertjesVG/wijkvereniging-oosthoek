// Openbaar: fotoalbum, kleurplaat en afbeeldingen per jaar (server/media.ts). Alleen wat gepubliceerd is.
import { handleMediaPublic, type MediaEnv } from "../../../server/media.ts";

export const onRequest: PagesFunction<MediaEnv> = (context) => {
  const pad = context.params.pad;
  return handleMediaPublic(context.request, context.env, Array.isArray(pad) ? pad : pad ? [pad] : []);
};

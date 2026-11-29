// Openbaar: de kleurplatengalerij (server/galerij.ts). Alleen openbare kunstwerkjes van gepubliceerde evenementjaren.
import { handleGalleryPublic } from "../../../server/galerij.ts";
import type { MediaEnv } from "../../../server/media.ts";

export const onRequest: PagesFunction<MediaEnv> = (context) => {
  const pad = context.params.pad;
  return handleGalleryPublic(context.request, context.env, Array.isArray(pad) ? pad : pad ? [pad] : []);
};

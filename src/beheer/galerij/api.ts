// Beheer-API van de kleurplatengalerij (server/galerij.ts). Uploads zijn ruwe bytes (X-Oosthoek-Upload), de rest JSON.
import type { AdminArtwork, AdminGallery, Edits } from "../../galerij/regels";
import { jsonRequest, uploadTo } from "../media/mediaClient";
import type { Rendered } from "./bewerken";

const BASE = "/api/beheer/galerij";
const request = <T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) => jsonRequest<T>(BASE, method, path, body);

// Openbare versie en miniatuur onder een nieuw upload-id; mislukt de rest, dan ruimt de server die delen op.
async function uploadParts(year: number, rendered: Rendered, onProgress?: (f: number) => void) {
  const id = crypto.randomUUID();
  const total = rendered.image.blob.size + rendered.thumb.blob.size || 1;
  await uploadTo(BASE, `/delen/${id}/beeld?jaar=${year}`, rendered.image.blob, (f) => onProgress?.((f * rendered.image.blob.size) / total));
  await uploadTo(BASE, `/delen/${id}/miniatuur?jaar=${year}`, rendered.thumb.blob, (f) =>
    onProgress?.((rendered.image.blob.size + f * rendered.thumb.blob.size) / total),
  );
  return id;
}
const dims = (r: Rendered) => ({ breedte: r.image.width, hoogte: r.image.height, mBreedte: r.thumb.width, mHoogte: r.thumb.height });
const discard = (year: number, id: string) => request("DELETE", `/delen/${id}?jaar=${year}`).catch(() => {});

export const galerij = {
  overview: (year: number | null) => request<AdminGallery>("GET", year ? `?jaar=${year}` : ""),
  // De oorspronkelijke scan; staat ze er al (zelfde SHA-256), dan stuurt de server niets terug te schrijven.
  uploadSource: (year: number, hash: string, file: File, onProgress?: (f: number) => void) =>
    uploadTo<{ existing: boolean }>(BASE, `/scan/${hash}?jaar=${year}&naam=${encodeURIComponent(file.name)}`, file, onProgress),
  async create(year: number, input: { hash: string; page: number | null; name: string; edits: Edits; rendered: Rendered; anyway?: boolean }, onProgress?: (f: number) => void) {
    const id = await uploadParts(year, input.rendered, onProgress);
    try {
      return await request<AdminArtwork>("POST", "", {
        jaar: year,
        id,
        bron: input.hash,
        pagina: input.page,
        naam: input.name,
        bewerking: input.edits,
        toch: input.anyway === true,
        ...dims(input.rendered),
      });
    } catch (e) {
      await discard(year, id);
      throw e;
    }
  },
  async replace(item: AdminArtwork, edits: Edits, rendered: Rendered) {
    const id = await uploadParts(item.year, rendered);
    try {
      return await request<AdminArtwork>("PUT", `/${item.id}/versie`, { id, bewerking: edits, ...dims(rendered) });
    } catch (e) {
      await discard(item.year, id);
      throw e;
    }
  },
  setPublished: (id: number, openbaar: boolean) => request<AdminArtwork>("PATCH", `/${id}`, { openbaar }),
  publishMany: (ids: number[], openbaar: boolean) => request<{ ids: number[] }>("POST", "/publiceren", { ids, openbaar }),
  reorder: (year: number, ids: number[]) => request<{ ids: number[] }>("POST", "/volgorde", { jaar: year, ids }),
  remove: (id: number) => request<{ id: number }>("DELETE", `/${id}`),
  archiveSources: (year: number) => request<{ removed: number }>("POST", "/scans-archiveren", { jaar: year, bevestiging: "ARCHIVEREN" }),
};

// De oorspronkelijke scan ophalen (beheer, nooit openbaar).
export async function fetchSource(item: AdminArtwork): Promise<Blob> {
  if (!item.source) throw new Error("De oorspronkelijke scan staat niet meer online (gearchiveerd).");
  const response = await fetch(item.source, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`De oorspronkelijke scan kon niet geladen worden (${response.status}).`);
  return response.blob();
}

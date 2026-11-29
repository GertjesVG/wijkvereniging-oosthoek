// Beheer-API voor kleurplaten en afbeeldingen (server/media.ts). Fouten als AdminError, zoals in client.ts.
// Uploads zijn ruwe bytes per bestand, via XMLHttpRequest: alleen zo is de uploadvoortgang te zien. Ze dragen de kop
// X-Oosthoek-Upload (zie server).
import type { ApiError } from "../../inschrijving/api";
import type { AdminColouring, AdminImage, AdminMedia, ImageSlot } from "../../media/regels";
import { AdminError, api } from "../client";
import type { Encoded } from "./beeld";
import type { PreparedColouring } from "./kleurplaat";

const BASE = "/api/beheer/media";

// Een verlopen sessie: client.ts kent de "terug naar login"-actie; een gewone beheeraanvraag laat die afgaan.
const loginAgain = () => void api.events().catch(() => {});

function toError(status: number, data: unknown) {
  const e = data && typeof data === "object" && "error" in data ? (data as ApiError) : null;
  if (status === 401) loginAgain();
  return new AdminError(status, e?.error ?? (status === 401 ? "NIET_INGELOGD" : "ONBEKEND"), e?.message ?? `De server gaf een fout (${status}).`, e?.fields);
}

// Ook gebruikt door de kleurplatengalerij (src/beheer/galerij/api.ts) met een andere basis.
export async function jsonRequest<T>(base: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base + path, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new AdminError(0, "ONBEKEND", "Geen verbinding met de server. Probeer het opnieuw.");
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) throw toError(response.status, data);
  return data as T;
}

const request = <T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => jsonRequest<T>(BASE, method, path, body);

// Eén bestand als ruwe bytes. Content-Length zet de browser zelf; de server weigert een upload zonder.
export function upload<T>(path: string, file: Blob, onProgress?: (fraction: number) => void): Promise<T> {
  return uploadTo<T>(BASE, path, file, onProgress);
}
export function uploadTo<T>(base: string, path: string, file: Blob, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", base + path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-Oosthoek-Upload", "1");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data as T);
      else reject(toError(xhr.status, data));
    };
    xhr.onerror = () => reject(new AdminError(0, "ONBEKEND", "Geen verbinding met de server. Probeer het opnieuw."));
    xhr.send(file);
  });
}

// Een kleurplaat: eerst de bestanden één voor één (origineel, eventueel A4-pdf, voorbeeld) onder een nieuw upload-id, dan
// één JSON-aanvraag die ze samenbrengt. Mislukt er iets, dan ruimt de server de al geüploade delen op.
async function uploadColouring(year: number, c: PreparedColouring, onProgress?: (fraction: number) => void) {
  const id = crypto.randomUUID();
  const parts: [string, Blob][] = [["origineel", c.original], ["voorbeeld", c.preview.blob]];
  if (c.a4) parts.splice(1, 0, ["a4", c.a4]);
  const total = parts.reduce((sum, [, blob]) => sum + blob.size, 0) || 1;
  let done = 0;
  try {
    for (const [part, blob] of parts) {
      await upload(`/kleurplaten/delen/${id}/${part}?jaar=${year}`, blob, (f) => onProgress?.((done + f * blob.size) / total));
      done += blob.size;
    }
    return await request<AdminColouring>("POST", "/kleurplaten", {
      jaar: year,
      id,
      naam: c.original.name,
      breedte: c.preview.width,
      hoogte: c.preview.height,
    });
  } catch (e) {
    await request("DELETE", `/kleurplaten/delen/${id}?jaar=${year}`).catch(() => {});
    throw e;
  }
}

export const media = {
  overview: () => request<AdminMedia>("GET", ""),
  patchColouring: (id: number, patch: { published?: boolean; text?: string | null; startsOn?: string | null; endsOn?: string | null }) =>
    request<AdminColouring>("PATCH", `/kleurplaten/${id}`, patch),
  deleteColouring: (id: number) => request<{ id: number }>("DELETE", `/kleurplaten/${id}`),
  deleteImage: (year: number, slot: ImageSlot) => request<{ year: number; slot: ImageSlot }>("DELETE", `/beelden/${year}/${slot}`),
  uploadColouring,
  uploadImage: (year: number, slot: ImageSlot, image: Encoded, onProgress?: (f: number) => void) =>
    upload<AdminImage>(`/beelden/${year}/${slot}?breedte=${image.width}&hoogte=${image.height}`, image.blob, onProgress),
};

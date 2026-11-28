// Beheer-API voor foto's, kleurplaten en afbeeldingen (server/media.ts). Fouten als AdminError, zoals in client.ts.
// Uploads via XMLHttpRequest: alleen zo is de uploadvoortgang te zien. Ze dragen de kop X-Oosthoek-Upload (zie server).
import type { ApiError } from "../../inschrijving/api";
import type { AdminAlbum, AdminColouring, AdminImage, AdminMedia, AdminPhoto, ImageSlot, MediaCount } from "../../fotos/regels";
import { AdminError, api } from "../client";

const BASE = "/api/beheer/media";

// Een verlopen sessie: client.ts kent de "terug naar login"-actie; een gewone beheeraanvraag laat die afgaan.
const loginAgain = () => void api.events().catch(() => {});

function toError(status: number, data: unknown) {
  const e = data && typeof data === "object" && "error" in data ? (data as ApiError) : null;
  if (status === 401) loginAgain();
  return new AdminError(status, e?.error ?? (status === 401 ? "NIET_INGELOGD" : "ONBEKEND"), e?.message ?? `De server gaf een fout (${status}).`, e?.fields);
}

async function request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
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

export function upload<T>(path: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", BASE + path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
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
    xhr.send(form);
  });
}

export const media = {
  count: () => request<MediaCount>("GET", "/telling"),
  overview: () => request<AdminMedia>("GET", ""),
  album: (year: number) => request<AdminAlbum>("GET", `/albums/${year}`),
  patchAlbum: (year: number, patch: { published?: boolean; coverId?: number | null; order?: number[] }) =>
    request<AdminAlbum>("PATCH", `/albums/${year}`, patch),
  patchPhoto: (id: number, patch: { published?: boolean; caption?: string | null }) => request<AdminPhoto>("PATCH", `/fotos/${id}`, patch),
  bulk: (ids: number[], action: "publiceren" | "verbergen" | "verwijderen") =>
    request<{ ok: true; count: number }>("POST", "/fotos/acties", { ids, action, confirm: action === "verwijderen" ? "VERWIJDEREN" : undefined }),
  patchColouring: (id: number, patch: { published?: boolean; text?: string | null; startsOn?: string | null; endsOn?: string | null }) =>
    request<AdminColouring>("PATCH", `/kleurplaten/${id}`, patch),
  deleteColouring: (id: number) => request<{ id: number }>("DELETE", `/kleurplaten/${id}`),
  deleteImage: (year: number, slot: ImageSlot) => request<{ year: number; slot: ImageSlot }>("DELETE", `/beelden/${year}/${slot}`),
  uploadPhoto: (year: number, form: FormData, onProgress?: (f: number) => void) => upload<AdminPhoto>(`/albums/${year}/fotos`, form, onProgress),
  uploadColouring: (form: FormData, onProgress?: (f: number) => void) => upload<AdminColouring>("/kleurplaten", form, onProgress),
  uploadImage: (year: number, slot: ImageSlot, form: FormData, onProgress?: (f: number) => void) =>
    upload<AdminImage>(`/beelden/${year}/${slot}`, form, onProgress),
};

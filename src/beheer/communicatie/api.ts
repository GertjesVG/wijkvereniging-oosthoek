// Beheer-API van de evenementencommunicatie (server/communicatie.ts). Fouten als AdminError, zoals in client.ts.
// Afbeeldingen gaan als ruwe bytes in één aanvraag (origineel + e-mailversie), met de kop X-Oosthoek-Upload.
import type { ApiError } from "../../inschrijving/api";
import type {
  CommEvent,
  CommImage,
  CommSettings,
  NewsletterDetail,
  NewsletterSummary,
  RecipientsAnswer,
  SendHistory,
} from "../../communicatie/api";
import type { Kind, NewsletterContent } from "../../communicatie/inhoud";
import { AdminError, api } from "../client";

const BASE = "/api/beheer/communicatie";

// Een verlopen sessie: een gewone beheeraanvraag laat de "terug naar login"-actie van client.ts afgaan.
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

export type UploadMeta = { originalBytes: number; width: number; height: number; hash: string; name: string };

function upload(newsletterId: number, original: Blob, mail: Blob, meta: UploadMeta, onProgress?: (f: number) => void) {
  const query = new URLSearchParams({
    origineel: String(meta.originalBytes),
    breedte: String(meta.width),
    hoogte: String(meta.height),
    hash: meta.hash,
    naam: meta.name,
  });
  return new Promise<CommImage>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/nieuwsbrieven/${newsletterId}/afbeeldingen?${query}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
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
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data as CommImage);
      else reject(toError(xhr.status, data));
    };
    xhr.onerror = () => reject(new AdminError(0, "ONBEKEND", "Geen verbinding met de server. Probeer het opnieuw."));
    xhr.send(new Blob([original, mail]));
  });
}

const nb = (id: number) => `/nieuwsbrieven/${id}`;

export const comm = {
  events: () => request<CommEvent[]>("GET", "/evenementen"),
  list: (eventId: string) => request<NewsletterSummary[]>("GET", `/nieuwsbrieven?evenement=${encodeURIComponent(eventId)}`),
  create: (eventId: string, kind: Kind) => request<NewsletterDetail>("POST", "/nieuwsbrieven", { eventId, kind }),
  get: (id: number) => request<NewsletterDetail>("GET", nb(id)),
  save: (id: number, version: number, content: NewsletterContent) => request<NewsletterDetail>("PATCH", nb(id), { version, content }),
  setAuto: (id: number, patch: { autoAfterEvent?: boolean; autoAt?: string | null }) => request<NewsletterDetail>("PATCH", nb(id), patch),
  reset: (id: number, version: number) => request<NewsletterDetail>("POST", `${nb(id)}/herstellen`, { version }),
  duplicate: (id: number, eventId: string) => request<NewsletterDetail>("POST", `${nb(id)}/dupliceren`, { eventId }),
  approve: (id: number, version: number) => request<NewsletterDetail>("POST", `${nb(id)}/goedkeuren`, { version }),
  test: (id: number, version: number) => request<{ sendId: number; recipients: number }>("POST", `${nb(id)}/test`, { version }),
  send: (id: number, version: number, idempotencyKey: string) =>
    request<{ sendId: number; created: boolean }>("POST", `${nb(id)}/versturen`, { version, idempotencyKey }),
  schedule: (id: number, version: number, at: string) => request<NewsletterDetail>("POST", `${nb(id)}/plannen`, { version, at }),
  unschedule: (id: number) => request<NewsletterDetail>("POST", `${nb(id)}/annuleren`, {}),
  stop: (id: number) => request<{ skipped: number }>("POST", `${nb(id)}/stoppen`, { confirm: "STOPPEN" }),
  recipients: (id: number) => request<RecipientsAnswer>("GET", `${nb(id)}/ontvangers`),
  exclude: (id: number, email: string, excluded: boolean) => request<RecipientsAnswer>("POST", `${nb(id)}/uitsluiten`, { email, excluded }),
  history: (id: number) => request<SendHistory>("GET", `${nb(id)}/historiek`),
  retry: (sendId: number) => request<{ requeued: number }>("POST", `/verzendingen/${sendId}/opnieuw`, { confirm: "OPNIEUW" }),
  images: (eventId: string) => request<CommImage[]>("GET", `/afbeeldingen?evenement=${encodeURIComponent(eventId)}`),
  deleteImage: (id: number) => request<{ id: number }>("DELETE", `/afbeeldingen/${id}`, {}),
  upload,
  settings: () => request<CommSettings>("GET", "/instellingen"),
  setTestRecipients: (list: string[]) => request<CommSettings>("PATCH", "/instellingen", { testRecipients: list }),
  setUnsubscribe: (email: string, remove = false) => request<CommSettings>("PATCH", "/instellingen", { unsubscribe: email, remove }),
};

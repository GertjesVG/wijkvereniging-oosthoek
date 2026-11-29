// De openbare Garageverkoop-API (server/garage-publiek.ts) vanuit de wijkwebsite. Geen login, geen cookies; alleen
// toegelaten velden (nooit namen, e-mail of telefoon van deelnemers).
import { useEffect, useState } from "react";
import type { GarageRegistrationRequest, GarageRegistrationResponse, PublicGarage, PublicMapLocation, WithdrawRequest, WithdrawResponse } from "../api";
import { cleanLocations } from "../flyer/gegevens";

// Een fout van de server, in gewone woorden.
export type ApiProblem = { status: number; error: string; message: string; fields: Record<string, string> };

const json = { Accept: "application/json" };

function isGarage(value: unknown): value is PublicGarage {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    (v.year === null || typeof v.year === "number") &&
    (v.registration === "open" || v.registration === "upcoming" || v.registration === "closed") &&
    Array.isArray(v.associations) &&
    typeof v.texts === "object" &&
    v.texts !== null
  );
}

// null = geen antwoord (503 zonder database, 404, netwerk): de site toont dan de "Datum volgt"-inhoud.
export async function loadGarage(signal?: AbortSignal): Promise<PublicGarage | null> {
  try {
    const response = await fetch("/api/garageverkoop", { headers: json, signal });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return isGarage(body) ? { ...body, flyerPublished: (body as { flyerPublished?: unknown }).flyerPublished === true } : null;
  } catch {
    return null;
  }
}

export type MapResult = { state: "ok"; locations: PublicMapLocation[] } | { state: "none" } | { state: "error" };

// none = de kaart is (nog) niet gepubliceerd (404).
export async function loadMap(year: number, signal?: AbortSignal): Promise<MapResult> {
  try {
    const response = await fetch(`/api/garageverkoop/${year}/kaart`, { headers: json, signal });
    if (response.status === 404) return { state: "none" };
    if (!response.ok) return { state: "error" };
    // Nogmaals alleen de toegelaten velden, ook als de server er ooit meer zou meesturen.
    return { state: "ok", locations: cleanLocations(await response.json()) };
  } catch {
    return { state: "error" };
  }
}

async function post<T>(url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers: { ...json, "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  } catch {
    throw { status: 0, error: "NETWERK", message: "Verzenden lukt niet. Controleer je verbinding en probeer opnieuw.", fields: {} } satisfies ApiProblem;
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {}
  if (!response.ok) {
    const d = (data && typeof data === "object" ? data : {}) as { error?: unknown; message?: unknown; fields?: unknown };
    throw {
      status: response.status,
      error: typeof d.error === "string" ? d.error : "ONBEKEND",
      message: typeof d.message === "string" ? d.message : "Er ging iets mis. Probeer het later opnieuw.",
      fields: d.fields && typeof d.fields === "object" ? (d.fields as Record<string, string>) : {},
    } satisfies ApiProblem;
  }
  return data as T;
}

export const sendRegistration = (year: number, request: GarageRegistrationRequest) =>
  post<GarageRegistrationResponse>(`/api/garageverkoop/${year}/inschrijven`, request);
export const sendWithdrawal = (year: number, request: WithdrawRequest) => post<WithdrawResponse>(`/api/garageverkoop/${year}/intrekken`, request);

export function useGarage() {
  const [state, setState] = useState<{ ready: boolean; garage: PublicGarage | null }>({ ready: false, garage: null });
  useEffect(() => {
    const controller = new AbortController();
    loadGarage(controller.signal).then((garage) => {
      if (!controller.signal.aborted) setState({ ready: true, garage });
    });
    return () => controller.abort();
  }, []);
  return state;
}

// Eén keer laden van de kaart van een jaar.
export function usePublicMap(year: number | null, enabled: boolean) {
  const [result, setResult] = useState<MapResult | null>(null);
  useEffect(() => {
    if (!enabled || year === null) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    loadMap(year, controller.signal).then((r) => {
      if (!controller.signal.aborted) setResult(r);
    });
    return () => controller.abort();
  }, [year, enabled]);
  return result;
}

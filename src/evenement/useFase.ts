// Welke weergave de Sinterklaaswebsite toont: de volledige website of de bedankpagina (server/evenement.ts beslist).
// - Vraagt GET /api/evenement bij het openen, daarna opnieuw na refreshSeconds en wanneer het tabblad weer zichtbaar
//   wordt: zo wisselt een open pagina vanzelf om 20.00 uur, zonder vernieuwen.
// - Geen antwoord binnen 5 s, een fout of geen server (lokaal `npm run dev`): de volledige website (veilige terugval).
// - "?voorvertoning" (website) of "?voorvertoning=bedankt" in het adres: alleen voor een aangemelde beheerder
//   (GET /api/beheer/sinterklaas moet lukken) toont de pagina die weergave, met een melding bovenaan.
//   "&jaar=2027" erbij: de website met de gegevens en teksten van dat jaar, ook als het nog een concept is.
// Gegevens van het getoonde evenementjaar (datum, vertrek, inschrijving, jaarteksten; migratie 0016) staan in een
// gedeelde stand (useEventInfo). Zonder antwoord of zonder die gegevens: de waarden uit src/content/event.ts.
import { useEffect, useState, useSyncExternalStore } from "react";
import { dateLabel, event } from "../content/event";
import { dayLabel, departureText, type EventDetails, type PublicPhase, type Show } from "./fase";

export type PhaseView =
  | { status: "loading" }
  | { status: "ready"; show: Show; year: number | null; preview: Show | null; publicShow: Show; previewYear: number | null };

// ---------- Gegevens van het getoonde evenementjaar ----------
export type EventInfo = {
  year: number;
  date: string | null;
  dateLabel: string; // "zaterdag 28 november 2026" of "Datum volgt"
  departure: string;
  registrationId: string | null; // null = de vaste inschrijving uit de code
  texts: Record<string, string>; // jaarteksten (gaan voor op de algemene)
};

const fallbackInfo: EventInfo = {
  year: event.year,
  date: event.date,
  dateLabel,
  departure: event.departure,
  registrationId: null,
  texts: {},
};
let info = fallbackInfo;
const infoListeners = new Set<() => void>();

export function infoFromDetails(details: EventDetails, texts: Record<string, string> = {}): EventInfo {
  return {
    year: details.year,
    date: details.date,
    dateLabel: dayLabel(details.date) ?? "Datum volgt",
    departure: departureText(details.departureTime, details.departurePlace),
    registrationId: details.registrationId,
    texts,
  };
}

function setInfo(next: EventInfo) {
  if (JSON.stringify(next) === JSON.stringify(info)) return;
  info = next;
  infoListeners.forEach((listener) => listener());
}

const subscribeInfo = (listener: () => void) => {
  infoListeners.add(listener);
  return () => {
    infoListeners.delete(listener);
  };
};
const infoSnapshot = () => info;

export function useEventInfo() {
  return useSyncExternalStore(subscribeInfo, infoSnapshot, infoSnapshot);
}

const validDetails = (value: unknown): value is EventDetails => {
  const v = value as EventDetails | null;
  return Boolean(v && typeof v.year === "number" && typeof v.title === "string");
};
const validTexts = (value: unknown): Record<string, string> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === "string"))
    : {};

const previewYearWanted = () => {
  const value = Number(new URLSearchParams(window.location.search).get("jaar"));
  return Number.isInteger(value) && value > 2000 ? value : null;
};

// Voorvertoning van één jaar (ook een concept), alleen voor een aangemelde beheerder.
async function fetchPreviewYear(year: number): Promise<EventInfo | null> {
  try {
    const response = await fetch(`/api/beheer/sinterklaas/jaren/${year}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const body = (response.ok ? await response.json() : null) as { event?: unknown; texts?: unknown } | null;
    return body && validDetails(body.event) ? infoFromDetails(body.event, validTexts(body.texts)) : null;
  } catch {
    return null;
  }
}

const previewWanted = (): Show | null => {
  const value = new URLSearchParams(window.location.search).get("voorvertoning");
  if (value === null) return null;
  return value === "bedankt" ? "bedankt" : "site";
};

const valid = (body: unknown): body is PublicPhase => {
  const b = body as PublicPhase | null;
  return Boolean(b && (b.show === "site" || b.show === "bedankt") && typeof b.refreshSeconds === "number");
};

async function fetchPhase(): Promise<PublicPhase | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("/api/evenement", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    const body: unknown = response.ok ? await response.json() : null;
    return valid(body) ? body : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function previewAllowed() {
  try {
    const response = await fetch("/api/beheer/sinterklaas", { credentials: "same-origin", headers: { Accept: "application/json" }, cache: "no-store" });
    // Het antwoord helemaal lezen: anders blijft de aanvraag in de browser openstaan.
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}

export function useEventPhase(): PhaseView {
  const [view, setView] = useState<PhaseView>({ status: "loading" });
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const wanted = previewWanted();
    const wantedYear = wanted ? previewYearWanted() : null;
    const preview = wanted ? previewAllowed() : Promise.resolve(false);
    const previewInfo = preview.then((allowed) => (allowed && wantedYear ? fetchPreviewYear(wantedYear) : null));
    const load = async () => {
      window.clearTimeout(timer);
      const [phase, allowed, yearInfo] = await Promise.all([fetchPhase(), preview, previewInfo]);
      if (stopped) return;
      // De gegevens van het getoonde jaar; bij een fout blijven de laatst gekende staan.
      if (yearInfo) setInfo(yearInfo);
      else if (phase && validDetails(phase.event)) setInfo(infoFromDetails(phase.event, validTexts(phase.texts)));
      else if (phase) setInfo(fallbackInfo);
      setView((previous) => {
        // Bij een fout blijft de laatst gekende weergave staan; zonder eerdere weergave de volledige website.
        const publicShow: Show = phase?.show ?? (previous.status === "ready" ? previous.publicShow : "site");
        const shownPreview = allowed ? wanted : null;
        const previewYear = shownPreview && yearInfo ? yearInfo.year : null;
        const year = previewYear ?? phase?.year ?? (previous.status === "ready" ? previous.year : null);
        return { status: "ready", show: shownPreview ?? publicShow, year, preview: shownPreview, publicShow, previewYear };
      });
      timer = window.setTimeout(load, (phase?.refreshSeconds ?? 60) * 1000);
    };
    const visible = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return view;
}

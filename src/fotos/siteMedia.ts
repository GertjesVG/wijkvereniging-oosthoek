// De kleurplaat en de afbeeldingen van het actieve evenementjaar (server/media.ts, GET /api/media/site).
// Eén aanvraag per bezoek, gestart zodra de website laadt. Geen antwoord binnen 4 s, een fout, geen opslag of niets
// gepubliceerd: dan de vaste bestanden van de website, precies zoals voorheen.
import { useEffect, useState } from "react";
import { asset, event } from "../content/event";
import type { PublicImage, SiteMedia } from "./regels";

let pending: Promise<SiteMedia | null> | null = null;
let known: SiteMedia | null = null;

const validImage = (value: unknown): value is PublicImage => {
  const v = value as PublicImage | null;
  return Boolean(v && typeof v.src === "string" && v.src.startsWith("/api/media/") && v.width > 0 && v.height > 0);
};
const valid = (body: unknown): body is SiteMedia => {
  const b = body as SiteMedia | null;
  return Boolean(
    b &&
      (b.colouring === null || (validImage(b.colouring?.preview) && b.colouring.download.startsWith("/api/media/"))) &&
      (b.hero === null || validImage(b.hero)) &&
      (b.farewell === null || validImage(b.farewell)),
  );
};

export function loadSiteMedia() {
  pending ??= (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch("/api/media/site", { headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal });
      const body: unknown = response.ok ? await response.json() : null;
      known = valid(body) ? body : null;
    } catch {
      known = null;
    } finally {
      window.clearTimeout(timer);
    }
    return known;
  })();
  return pending;
}

export function useSiteMedia() {
  const [media, setMedia] = useState<SiteMedia | null>(known);
  useEffect(() => {
    let live = true;
    void loadSiteMedia().then((value) => live && setMedia(value));
    return () => {
      live = false;
    };
  }, []);
  return media;
}

const STATIC_COLOURING = { preview: "assets/kleurplaat.webp", download: event.downloads.colouring };

// De kleurplaat voor de homepage, de kleurwedstrijdpagina en de downloadknoppen. De versie staat in het adres (?v=…),
// zodat een nieuwe kleurplaat nooit uit een oude cache komt.
export function useColouring() {
  const c = useSiteMedia()?.colouring ?? null;
  return {
    preview: c ? c.preview.src : asset(STATIC_COLOURING.preview),
    download: c ? c.download : asset(STATIC_COLOURING.download),
    fileName: c ? `Oosthoek-kleurplaat-${c.year}.pdf` : "Oosthoek-kleurplaat.pdf",
    text: c?.text ?? null,
    startsOn: c?.startsOn ?? null,
    endsOn: c?.endsOn ?? null,
  };
}

// Vervangende afbeelding van het jaar ("hero" = Sinterklaaswebsite, "bedankt" = bedankpagina); null = de vaste.
export function useYearImage(slot: "hero" | "bedankt") {
  const media = useSiteMedia();
  return (slot === "hero" ? media?.hero : media?.farewell) ?? null;
}

const longDay = new Intl.DateTimeFormat("nl-BE", { day: "numeric", month: "long", year: "numeric" });
const dayText = (day: string) => longDay.format(new Date(`${day}T12:00:00`));

// "Meedoen kan van 1 november 2027 tot 27 november 2027." of null zonder datums.
export function contestPeriod(startsOn: string | null, endsOn: string | null) {
  if (startsOn && endsOn) return `Meedoen kan van ${dayText(startsOn)} tot en met ${dayText(endsOn)}.`;
  if (startsOn) return `Meedoen kan vanaf ${dayText(startsOn)}.`;
  if (endsOn) return `Meedoen kan tot en met ${dayText(endsOn)}.`;
  return null;
}

// Meteen bij het laden van de website starten, zodat de kleurplaat er is vóór de pagina verschijnt.
if (typeof window !== "undefined") void loadSiteMedia();

import { useEffect, useState } from "react";
import { BREIEN_DEFAULTS, BREIEN_ID, type PublicActivity } from "./regels.ts";

// De instellingen van een vaste activiteit voor de wijkwebsite (GET /api/activiteiten/<id>). Eén aanvraag per bezoek,
// gedeeld door menu, tegel en pagina. Zonder antwoord van de server: de standaardinstellingen uit de code.
const fallback: PublicActivity = { id: BREIEN_ID, settings: BREIEN_DEFAULTS, exceptions: [], images: { page: null, tile: null }, flyer: null };
let cached: PublicActivity | null = null;
let pending: Promise<PublicActivity> | null = null;

function load(): Promise<PublicActivity> {
  pending ??= fetch(`/api/activiteiten/${BREIEN_ID}`, { headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<PublicActivity>) : fallback))
    .then((data) => (data && data.settings && Array.isArray(data.exceptions) ? data : fallback))
    .catch(() => fallback)
    .then((data) => (cached = data));
  return pending;
}

export function useBreien(): PublicActivity {
  const [data, setData] = useState<PublicActivity>(cached ?? fallback);
  useEffect(() => {
    let live = true;
    void load().then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);
  return data;
}

// Het huidige uur in Brussel, "HH:MM".
export const nowInBrussels = (now = new Date()) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);

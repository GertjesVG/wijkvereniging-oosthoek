// Wat de publieke Sinterklaaspagina uit een GEPUBLICEERD routeplan haalt: de stratenlijst, de aankomsttijden, de plaatsen
// (pauze, ontmoeting) en de teksten die er het aantal straten en de tijden van noemen. Zonder gepubliceerd plan blijft de
// vaste lijst (src/content/event.ts) staan, tekst voor tekst zoals voorheen. Geen DOM, geen React: getest in tests/route.test.mjs.
import type { PublicRoutePlan, RoutePlan } from "./plan.ts";

export async function fetchPublishedPlan(year: number): Promise<RoutePlan | null> {
  try {
    const response = await fetch(`/api/route?jaar=${year}`, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const data = (await response.json()) as PublicRoutePlan;
    return data?.plan && Array.isArray(data.plan.lines) && data.plan.lines.length && Array.isArray(data.plan.streets) ? data.plan : null;
  } catch {
    return null;
  }
}

export type PublicStop = { name: string; time: string | null; index: number }; // index = plaats in plan.streets

// De straten die bezoekers zien: alleen niet-overgeslagen straten, in de volgorde van het plan. Zonder plan: de vaste lijst.
export function publicStops(plan: RoutePlan | null, fallback: readonly string[]): PublicStop[] {
  if (!plan) return fallback.map((name, index) => ({ name, time: null, index }));
  return plan.streets.flatMap((s, index) => (s.skip ? [] : [{ name: s.name, time: s.time, index }]));
}

export const timeLabel = (time: string) => time.replace(":", ".");

// Teksten die van het plan afhangen. Alleen als er een plan is met straten; een tekst die de beheerder zelf aanpaste,
// gaat altijd voor (zie useTexts). Zonder plan: niets, dus de oorspronkelijke teksten.
export function planTexts(plan: RoutePlan | null): Record<string, string> | undefined {
  const stops = publicStops(plan, []);
  if (!plan || !stops.length) return undefined;
  const texts: Record<string, string> = {
    "sint.route.intro": `De huifkar en de paarden rijden door ${stops.length} straten van Oosthoek. Hier vind je de route en, tijdens de rondrit, de livepositie.`,
    "sint.praktisch.waar-tekst": `De Sint rijdt met de huifkar en paarden door ${stops.length} straten van onze wijk.`,
  };
  if (stops.some((s) => s.time)) {
    const start = plan.start?.time ? ` Vertrek om ${timeLabel(plan.start.time)} uur.` : "";
    texts["sint.route.tijden"] = `Indicatief, per straat hieronder.${start} De tijden kunnen afwijken: volg de huifkar live tijdens de rondrit.`;
  }
  return texts;
}

export type PublicPlace = { kind: "pauze" | "ontmoeting"; name: string; time: string | null; minutes: number | null };
export const publicPlaces = (plan: RoutePlan | null): PublicPlace[] =>
  plan
    ? plan.places.map((p) => ({ kind: p.kind, name: p.name || (p.kind === "pauze" ? "Pauze" : "Ontmoetingsplaats"), time: p.time, minutes: p.minutes ?? null }))
    : [];

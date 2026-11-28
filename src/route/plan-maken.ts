// "Gebruik gereden route als basis voor volgend jaar": een nieuw routeconcept uit de opgeschoonde, vereenvoudigde
// gereden route. De oorspronkelijke metingen blijven ongemoeid; het concept is een afzonderlijk plan.
import { clock, simplify, type Analysis, type StreetVisit } from "./analyse.ts";
import type { RoutePlan } from "./plan.ts";

// Vereenvoudigd tot op 6 m: bochten en pleinrondjes blijven, de lijn telt een paar honderd bewerkbare punten.
export const PLAN_TOLERANCE_METERS = 6;

const hhmm = (ms: number | null) => (ms === null ? null : clock(ms).replace(".", ":"));

export function planFromTrack(
  a: Analysis,
  visits: StreetVisit[],
  fromYear: number,
  planned: { naam: string; label: [number, number] }[],
  departure: { naam: string; plaats: string; punt: [number, number] } | null,
): RoutePlan {
  const lines = a.cleaned.pieces
    .map((p) => simplify(p.line, PLAN_TOLERANCE_METERS, (q) => [q.lat, q.lon]).map((q) => [Math.round(q.lat * 1e6) / 1e6, Math.round(q.lon * 1e6) / 1e6] as [number, number]))
    .filter((l) => l.length >= 2);
  // Straten in de werkelijk gereden volgorde (met de gemeten aankomsttijd als eerste schatting); straten zonder
  // betrouwbare meting achteraan, overgeslagen, zodat de beheerder ze bewust terugzet.
  const driven = visits.filter((v) => v.arrival !== null).sort((x, y) => x.arrival! - y.arrival!);
  const rest = visits.filter((v) => v.arrival === null);
  const label = (v: StreetVisit) => planned[v.index]?.label ?? null;
  // Een straat die maar deels of kort geraakt werd, is niet zeker herkend: gemarkeerd zodat de beheerder ze nakijkt.
  const mark = (v: StreetVisit) => (v.status === "gereden" || v.status === "niet" ? {} : { uncertain: true as const });
  const streets = [
    ...driven.map((v) => ({ name: v.naam, skip: false, time: hhmm(v.arrival), label: label(v), ...mark(v) })),
    ...rest.map((v) => ({ name: v.naam, skip: true, time: null, label: label(v), ...mark(v), ...(v.status === "niet" ? {} : { note: "Alleen kort geraakt tijdens de rit" }) })),
  ];
  const places = a.stats.pauses
    .filter((p) => p.kind === "middagpauze" && p.lat !== null && p.lon !== null)
    .map((p) => ({ kind: "pauze" as const, name: "Middagpauze", lat: p.lat!, lon: p.lon!, time: hhmm(p.start) }));
  const first = a.included[0];
  const start = departure
    ? { name: `${departure.naam}, ${departure.plaats}`, lat: departure.punt[0], lon: departure.punt[1], time: hhmm(first?.t ?? null) }
    : first
      ? { name: "Vertrek", lat: first.lat, lon: first.lon, time: hhmm(first.t) }
      : null;
  return {
    source: `Gereden route ${fromYear} (opgeschoond en vereenvoudigd tot ${PLAN_TOLERANCE_METERS} m)`,
    lines,
    streets,
    places,
    start,
    note: "Tijden zijn de gemeten aankomsttijden van vorig jaar: pas ze aan voor de nieuwe planning.",
  };
}

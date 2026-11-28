// Routeplan (concept en gepubliceerde versie) voor een evenementjaar: gedeeld door het beheer (editor), de server
// (opslaan en controleren, server/routes.ts) en de publieke routekaart. Alleen wisbare TypeScript, geen DOM.

export type PlanPoint = [number, number]; // [lat, lon]
// uncertain = de straatnaam is niet zeker herkend (src/route/herkennen.ts) en moet nagekeken worden; note = bv. de reden
// om een straat over te slaan ("moeilijk bereikbaar"). time = verwachte aankomst; indicatief, tenzij de beheerder ze vastlegde.
export type PlanStreet = { name: string; skip: boolean; time: string | null; label: PlanPoint | null; uncertain?: boolean; note?: string };
// minutes = hoe lang de stoet er blijft (pauze of ontmoeting); telt mee in de indicatieve tijden (src/route/tijden.ts).
export type PlanPlace = { kind: "ontmoeting" | "pauze"; name: string; lat: number; lon: number; time: string | null; minutes?: number };
// Instellingen van de laatste berekening van de indicatieve tijden, zodat de beheerder ziet waarop ze rusten.
export type PlanEstimate = { kmh: number; dwellMinutes: number; roundMinutes: number };
export type RoutePlan = {
  source: string; // waar het concept vandaan komt, bv. "Gereden route 2026 (opgeschoond en vereenvoudigd)"
  lines: PlanPoint[][]; // de rijweg, in rijvolgorde; losse stukken worden nooit verbonden
  streets: PlanStreet[]; // straten in volgorde, met verwachte aankomsttijd (Belgische tijd, "10:45")
  places: PlanPlace[]; // ontmoetingsplaatsen voor kinderen en pauzeplaatsen
  start: { name: string; lat: number; lon: number; time: string | null } | null;
  note: string;
  estimate?: PlanEstimate;
};

// Wat de beheerder ziet; published = de versie die bezoekers zien (null = niet gepubliceerd).
export type AdminPlan = {
  year: number;
  plan: RoutePlan;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
  published: RoutePlan | null;
};

// Openbaar (GET /api/route?jaar=): alleen een gepubliceerd plan; null = geen plan, de website toont dan de vaste kaart.
export type PublicRoutePlan = { year: number; plan: RoutePlan | null };

export const PLAN_LIMITS = { lines: 50, vertices: 5000, streets: 100, places: 100, text: 80, note: 2000, streetNote: 200, minutes: 240 };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const point = (v: unknown): PlanPoint | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [lat, lon] = v;
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6];
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null);
const time = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined);

// Controleert een plan uit een verzoek; geeft het opgeschoonde plan of een foutmelding.
export function validatePlan(value: unknown): RoutePlan | string {
  if (!isObj(value)) return "Ongeldig routeplan.";
  if (!Array.isArray(value.lines) || value.lines.length > PLAN_LIMITS.lines) return "Te veel of geen lijnstukken.";
  const lines: PlanPoint[][] = [];
  let vertices = 0;
  for (const l of value.lines) {
    if (!Array.isArray(l)) return "Ongeldig lijnstuk.";
    const pts = l.map(point);
    if (pts.some((p) => p === null)) return "Ongeldig routepunt.";
    vertices += pts.length;
    if (pts.length >= 2) lines.push(pts as PlanPoint[]);
  }
  if (vertices > PLAN_LIMITS.vertices) return `Te veel routepunten (hooguit ${PLAN_LIMITS.vertices}).`;
  if (!Array.isArray(value.streets) || value.streets.length > PLAN_LIMITS.streets) return "Ongeldige stratenlijst.";
  const streets: PlanStreet[] = [];
  for (const s of value.streets) {
    if (!isObj(s)) return "Ongeldige straat.";
    const name = text(s.name, PLAN_LIMITS.text);
    const t = time(s.time);
    if (!name) return "Elke straat heeft een naam nodig.";
    if (t === undefined) return `Ongeldige aankomsttijd bij ${name} (gebruik uu:mm).`;
    const label = s.label === null || s.label === undefined ? null : point(s.label);
    if (s.label && !label) return `Ongeldige plaats bij ${name}.`;
    const street: PlanStreet = { name, skip: s.skip === true, time: t, label };
    if (s.uncertain === true) street.uncertain = true;
    const streetNote = text(s.note, PLAN_LIMITS.streetNote);
    if (streetNote) street.note = streetNote;
    streets.push(street);
  }
  if (!Array.isArray(value.places) || value.places.length > PLAN_LIMITS.places) return "Ongeldige lijst met plaatsen.";
  const places: PlanPlace[] = [];
  for (const p of value.places) {
    if (!isObj(p) || (p.kind !== "ontmoeting" && p.kind !== "pauze")) return "Ongeldige plaats.";
    const at = point([p.lat, p.lon]);
    const t = time(p.time);
    if (!at) return "Ongeldige plaats op de kaart.";
    if (t === undefined) return "Ongeldige tijd bij een plaats (gebruik uu:mm).";
    const place: PlanPlace = { kind: p.kind, name: text(p.name, PLAN_LIMITS.text) ?? "", lat: at[0], lon: at[1], time: t };
    if (p.minutes !== undefined && p.minutes !== null) {
      if (typeof p.minutes !== "number" || !Number.isInteger(p.minutes) || p.minutes < 0 || p.minutes > PLAN_LIMITS.minutes) return "Ongeldige duur bij een plaats (hele minuten, hooguit 240).";
      place.minutes = p.minutes;
    }
    places.push(place);
  }
  let start: RoutePlan["start"] = null;
  if (value.start !== null && value.start !== undefined) {
    if (!isObj(value.start)) return "Ongeldig vertrekpunt.";
    const at = point([value.start.lat, value.start.lon]);
    const t = time(value.start.time);
    if (!at || t === undefined) return "Ongeldig vertrekpunt of vertrektijd.";
    start = { name: text(value.start.name, PLAN_LIMITS.text) ?? "Vertrek", lat: at[0], lon: at[1], time: t };
  }
  let estimate: PlanEstimate | undefined;
  if (value.estimate !== undefined && value.estimate !== null) {
    const e = value.estimate;
    if (!isObj(e) || typeof e.kmh !== "number" || typeof e.dwellMinutes !== "number" || typeof e.roundMinutes !== "number") return "Ongeldige instellingen voor de tijden.";
    if (!(e.kmh > 0 && e.kmh <= 30) || !(e.dwellMinutes >= 0 && e.dwellMinutes <= 60) || !Number.isInteger(e.roundMinutes) || e.roundMinutes < 1 || e.roundMinutes > 30)
      return "Ongeldige instellingen voor de tijden.";
    estimate = { kmh: Math.round(e.kmh * 10) / 10, dwellMinutes: Math.round(e.dwellMinutes * 10) / 10, roundMinutes: e.roundMinutes };
  }
  return {
    source: text(value.source, 200) ?? "",
    lines,
    streets,
    places,
    start,
    note: text(value.note, PLAN_LIMITS.note) ?? "",
    ...(estimate ? { estimate } : {}),
  };
}

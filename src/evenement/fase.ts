// Evenementfasen van de Sinterklaaswebsite: welke weergave bezoekers krijgen (de volledige website of de bedankpagina)
// en wanneer dat automatisch wisselt. Eén bron voor de server (server/evenement.ts), de website en het beheer.
// Alleen wisbare TypeScript zonder imports: de Node-tests gebruiken dit bestand rechtstreeks.
//
// Alle tijdstippen in het beheer zijn Belgische tijd ("2026-11-28T20:00", Europe/Brussels). De server rekent ze om
// naar een vast tijdstip; zomer- en wintertijd volgen vanzelf. Er staan hier geen jaartallen of datums in de code:
// die komen uit de tabel event_years (migratie 0013) en zijn in het beheer aan te passen.

export const TIME_ZONE = "Europe/Brussels";

// Eén evenementjaar zoals het beheer het bewaart. "concept" = in voorbereiding, onzichtbaar voor bezoekers;
// "gepland" = gepubliceerd: de website opent op seasonOpen en sluit op closing (zie autoState).
export type EventYear = {
  year: number;
  title: string;
  eventDate: string | null; // "2026-11-28"
  seasonOpen: string; // "2026-10-01T00:00", Belgische tijd
  closing: string | null; // "2026-11-28T20:00", Belgische tijd
  prepFrom: string | null; // "2027-09-01T00:00", Belgische tijd: vanaf dan toont het beheer "Voorbereiding"
  status: "concept" | "gepland";
  // Migratie 0016. Ontbreekt die, dan gelden de waarden uit de code (src/content/event.ts).
  departureTime?: string | null; // "10.30"
  departurePlace?: string | null; // "Wijkhuis Oosthoek, Oosteneinde, bij de kanaalbrug, 2340 Beerse"
  registration?: boolean; // online inschrijving "sinterklaas-<jaar>"
};

// Wat de publieke website van één evenementjaar nodig heeft (GET /api/evenement, alleen voor een gepubliceerd jaar;
// voorvertoning van een concept alleen voor het beheer).
export type EventDetails = {
  year: number;
  title: string;
  date: string | null;
  departureTime: string | null;
  departurePlace: string | null;
  registrationId: string | null;
};

export const registrationIdOf = (year: number) => `sinterklaas-${year}`;

export const detailsOf = (y: EventYear): EventDetails => ({
  year: y.year,
  title: y.title,
  date: y.eventDate,
  departureTime: y.departureTime ?? null,
  departurePlace: y.departurePlace ?? null,
  registrationId: y.registration ? registrationIdOf(y.year) : null,
});

// Handmatige bediening. override = de keuze van de beheerder; die gaat voor tot overrideUntil (de eerstvolgende
// automatische wijziging op het moment van de keuze). overrideUntil null = tot de beheerder ze zelf opheft.
export type Control = {
  auto: boolean;
  override: Show | null;
  overrideAt: string | null;
  overrideUntil: string | null;
};

export type Show = "site" | "bedankt";
export type Stage = "seizoen" | "afsluiting-wacht" | "afgesloten" | "voorbereiding";

export type NextChange = { at: string | null; show: Show; year: number; waitsForGps?: boolean };

export type Phase = {
  show: Show;
  year: number | null; // het evenementjaar waarvan de website of bedankpagina getoond wordt
  stage: Stage;
  source: "automatisch" | "handmatig";
  overrideUntil: string | null;
  next: NextChange | null; // de eerstvolgende automatische wijziging (zonder rekening te houden met de handmatige keuze)
  closingPending: boolean; // afsluitingstijd voorbij, maar de live GPS loopt nog of staat op pauze
};

// Wat elke bezoeker krijgt (GET /api/evenement). Geen GPS-details of beheerinformatie. event en texts (migratie 0016):
// de gegevens en de jaarteksten van het getoonde jaar, alleen als dat jaar gepubliceerd is.
export type PublicPhase = {
  show: Show;
  year: number | null;
  refreshSeconds: number;
  event?: EventDetails | null;
  texts?: Record<string, string>;
};

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const validLocal = (value: unknown): value is string => typeof value === "string" && LOCAL.test(value) && brusselsToMs(value) !== null;
export const validDay = (value: unknown): value is string =>
  typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) &&
  new Date(`${value}T12:00:00Z`).toISOString().startsWith(value);

// Verschil tussen Belgische tijd en UTC op een bepaald tijdstip, in milliseconden.
function brusselsOffsetMs(ms: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return local - Math.floor(ms / 1000) * 1000;
}

// "2026-11-28T20:00" (Belgische tijd) → milliseconden sinds 1970; null bij een ongeldige waarde.
export function brusselsToMs(local: string | null | undefined): number | null {
  const m = typeof local === "string" ? LOCAL.exec(local) : null;
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(asUtc).getUTCDate() !== d) return null;
  let guess = asUtc - brusselsOffsetMs(asUtc);
  guess = asUtc - brusselsOffsetMs(guess);
  return guess;
}

// Tijdstip → "2026-11-28T20:00" in Belgische tijd.
export function msToBrussels(ms: number) {
  const local = new Date(ms + brusselsOffsetMs(ms));
  return local.toISOString().slice(0, 16);
}

const iso = (ms: number) => new Date(ms).toISOString();

type Planned = EventYear & { openMs: number; closeMs: number | null };

function planned(years: EventYear[]): Planned[] {
  return years
    .filter((y) => y.status === "gepland")
    .map((y) => ({ ...y, openMs: brusselsToMs(y.seasonOpen) ?? Number.NaN, closeMs: brusselsToMs(y.closing) }))
    .filter((y) => !Number.isNaN(y.openMs))
    .sort((a, b) => a.openMs - b.openMs || a.year - b.year);
}

// De automatische planning, zonder handmatige keuze:
// - het laatst geopende geplande jaar is "actief" van seasonOpen tot closing;
// - na closing de bedankpagina, maar pas wanneer de live GPS niet meer loopt of pauzeert (gpsBusy): een lopende stoet
//   wordt nooit onderbroken;
// - vóór de eerste opening of tussen twee seizoenen: de bedankpagina van het laatst afgesloten jaar.
export function autoState(years: EventYear[], nowMs: number, gpsBusy: boolean) {
  const list = planned(years);
  const current = [...list].reverse().find((y) => y.openMs <= nowMs) ?? null;
  if (current && (current.closeMs === null || nowMs < current.closeMs))
    return { show: "site" as Show, year: current.year, pending: false };
  if (current && gpsBusy) return { show: "site" as Show, year: current.year, pending: true };
  if (current) return { show: "bedankt" as Show, year: current.year, pending: false };
  const lastClosed = [...years]
    .filter((y) => (brusselsToMs(y.closing) ?? Infinity) <= nowMs)
    .sort((a, b) => b.year - a.year)[0];
  return { show: "bedankt" as Show, year: lastClosed?.year ?? null, pending: false };
}

// De eerstvolgende automatische wijziging na nowMs.
export function nextAutoChange(years: EventYear[], nowMs: number, gpsBusy: boolean): NextChange | null {
  const list = planned(years);
  const state = autoState(years, nowMs, gpsBusy);
  if (state.show === "site" && state.pending) return { at: null, show: "bedankt", year: state.year!, waitsForGps: true };
  if (state.show === "site") {
    const current = list.find((y) => y.year === state.year);
    if (current?.closeMs != null) return { at: iso(current.closeMs), show: "bedankt", year: current.year };
    return null;
  }
  const upcoming = list.find((y) => y.openMs > nowMs);
  return upcoming ? { at: iso(upcoming.openMs), show: "site", year: upcoming.year } : null;
}

const overrideActive = (control: Control, nowMs: number) =>
  Boolean(control.override && (control.overrideUntil === null || nowMs < Date.parse(control.overrideUntil)));

export function computePhase(years: EventYear[], control: Control, nowMs: number, gpsBusy: boolean): Phase {
  const auto = autoState(years, nowMs, gpsBusy);
  const next = nextAutoChange(years, nowMs, gpsBusy);
  const manual = overrideActive(control, nowMs);
  const show = manual ? control.override! : auto.show;
  const closingPending = !manual && auto.pending;
  // Het getoonde jaar: bij een handmatige keuze het jaar van de automatische planning (of het laatste jaar).
  const year = auto.year ?? (years.length ? Math.max(...years.map((y) => y.year)) : null);
  let stage: Stage = show === "site" ? (closingPending ? "afsluiting-wacht" : "seizoen") : "afgesloten";
  if (show === "bedankt") {
    const preparing = years.some((y) => {
      const prep = brusselsToMs(y.prepFrom);
      const open = brusselsToMs(y.seasonOpen);
      return prep !== null && open !== null && prep <= nowMs && nowMs < open;
    });
    if (preparing) stage = "voorbereiding";
  }
  return {
    show,
    year,
    stage,
    source: manual ? "handmatig" : "automatisch",
    overrideUntil: manual ? control.overrideUntil : null,
    next,
    closingPending,
  };
}

// Tot wanneer een handmatige keuze geldt: tot de eerstvolgende automatische wijziging, of (planning uit) tot de
// beheerder ze opheft. Een wachtende afsluiting telt niet als tijdstip.
export function overrideUntilFor(years: EventYear[], control: Pick<Control, "auto">, nowMs: number): string | null {
  if (!control.auto) return null;
  const next = nextAutoChange(years, nowMs, false);
  return next?.at ?? null;
}

export function publicPhase(phase: Phase, nowMs: number): PublicPhase {
  const base = phase.show === "site" ? 60 : 300;
  const candidates = [base];
  const until = phase.source === "handmatig" ? phase.overrideUntil : phase.next?.at ?? null;
  if (until) candidates.push(Math.max(15, Math.ceil((Date.parse(until) - nowMs) / 1000) + 2));
  return { show: phase.show, year: phase.year, refreshSeconds: Math.min(...candidates) };
}

// Teksten met {jaar} en {volgend jaar}: zo hoeft niemand een jaartal in een tekst aan te passen.
export function fillYear(text: string, year: number | null) {
  if (year === null) return text;
  return text.replaceAll("{jaar}", String(year)).replaceAll("{volgend jaar}", String(year + 1));
}

// Hetzelfde evenementjaar een jaar later, als concept: alleen de instellingen, nooit inschrijvingen, GPS, kleurplaten of jaarafbeeldingen.
// Ook het vertrek en de keuze voor een online inschrijving gaan mee (die opent pas na het instellen van de periode).
export function nextYearDraft(from: EventYear): EventYear {
  const shift = (value: string | null) => (value ? `${Number(value.slice(0, 4)) + 1}${value.slice(4)}` : null);
  const year = from.year + 1;
  return {
    year,
    title: from.title.replaceAll(String(from.year), String(year)),
    eventDate: null,
    seasonOpen: shift(from.seasonOpen)!,
    closing: null,
    prepFrom: shift(from.prepFrom) ?? `${year}-09-01T00:00`,
    status: "concept",
    departureTime: from.departureTime ?? null,
    departurePlace: from.departurePlace ?? null,
    registration: from.registration ?? false,
  };
}

// Bij welk evenementjaar een nieuwe GPS-registratie hoort: het laatste gepubliceerde jaar waarvan de voorbereiding
// (of, zonder voorbereidingsdatum, de seizoensopening) begonnen is. Een concept krijgt nooit GPS-punten; zo blijft
// een proefrit in september bij het nieuwe jaar en blijven de punten van vorige jaren bij hun eigen jaar.
export function gpsYear(years: EventYear[], nowMs: number): number | null {
  const started = years
    .filter((y) => y.status === "gepland")
    .filter((y) => (brusselsToMs(y.prepFrom) ?? brusselsToMs(y.seasonOpen) ?? Infinity) <= nowMs)
    .sort((a, b) => b.year - a.year);
  return started[0]?.year ?? null;
}

// "2026-11-28" → "zaterdag 28 november 2026"; null = nog geen datum.
export function dayLabel(date: string | null, withWeekday = true) {
  if (!date || !validDay(date)) return null;
  return new Intl.DateTimeFormat("nl-BE", {
    ...(withWeekday ? { weekday: "long" as const } : {}),
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

// "Vertrek om 10.30 uur aan <plaats>." Zonder tijd of plaats: zo veel als bekend is.
export function departureText(time: string | null, place: string | null) {
  if (time && place) return `Vertrek om ${time} uur aan ${place}.`;
  if (place) return `Vertrek aan ${place}.`;
  if (time) return `Vertrek om ${time} uur.`;
  return "Het vertrekuur volgt nog.";
}

// Plaatshouders in teksten: {jaar}, {volgend jaar} en {datum} ("zaterdag 28 november 2026"; zonder datum: "datum volgt").
export function fillEventText(text: string, year: number | null, date: string | null) {
  if (!text.includes("{")) return text;
  return fillYear(text, year).replaceAll("{datum}", dayLabel(date) ?? "datum volgt");
}

// De afsluiting volgt standaard de datum van de stoet: 20.00 uur die dag (Belgische tijd). Ze volgt een nieuwe datum alleen zolang ze
// leeg is of nog de standaardwaarde van de vorige datum heeft; een met de hand aangepast tijdstip blijft staan.
export const defaultClosing = (date: string | null) => (date ? `${date}T20:00` : null);
export function withEventDate(draft: EventYear, date: string | null): EventYear {
  const follows = !draft.closing || draft.closing === defaultClosing(draft.eventDate);
  return { ...draft, eventDate: date, closing: follows ? defaultClosing(date) : draft.closing };
}

// Vaste (wekelijks terugkerende) activiteiten van de vereniging, zoals Breien & Spellen. Gedeeld door de server
// (server/activiteiten.ts), het beheer (Vereniging › Activiteiten) en de wijkwebsite. Bewust zonder DOM en zonder imports
// buiten deze map: Node-tests, Workers en de browser gebruiken dit bestand.
//
// Een activiteit heeft vaste weekdagen en uren. Afzonderlijke namiddagen kan het beheer annuleren of verplaatsen
// (uitzonderingen). Belgische feestdagen worden alleen gesignaleerd: de leden beslissen in onderling overleg of de
// activiteit doorgaat, de website annuleert dus niets vanzelf. Geen inschrijving, geen betaling, geen persoonsgegevens.

export const BREIEN_ID = "breien-en-spellen";

export type ActivityImage = { url: string; width: number; height: number };

// De instellingen die het beheer kan aanpassen. Beelden: null = het vaste beeld van de website.
export type ActivitySettings = {
  name: string;
  title: string;
  teaser: string;
  intro: string;
  text: string;
  whenNote: string; // extra zin onder Wanneer?; mag leeg zijn
  holidayNote: string;
  location: string;
  closing: string;
  welcome: string;
  email: string;
  weekdays: number[]; // 1 = maandag … 7 = zondag
  start: string; // "13:00"
  end: string; // "16:00"
  showFlyer: boolean;
  showSchedule: boolean; // het overzicht "De komende namiddagen" op de website
};

export type ExceptionKind = "geannuleerd" | "verplaatst";
// date = de gewone dag van de activiteit; bij "verplaatst" de nieuwe dag en uren.
export type ActivityException = { date: string; kind: ExceptionKind; newDate: string | null; newStart: string | null; newEnd: string | null; note: string };

// Wat de website krijgt (GET /api/activiteiten/<id>).
export type PublicActivity = {
  id: string;
  settings: ActivitySettings;
  exceptions: ActivityException[];
  images: { page: ActivityImage | null; tile: ActivityImage | null };
  flyer: { url: string; name: string; type: string; size: number } | null;
};

// Wat het beheer krijgt: hetzelfde, plus of er al een eigen rij in de database staat.
export type AdminActivity = PublicActivity & { updatedAt: string | null; stored: boolean };

// De tekst van Gert (opdracht 29-11-2026), letterlijk; voorlopig alleen donderdag en zonder datumoverzicht (opdracht 29-11-2026, later).
export const BREIEN_DEFAULTS: ActivitySettings = {
  name: "Breien & Spellen",
  title: "Samen breien, kaarten en gezellig samenzijn",
  teaser: "Elke donderdag samen breien, haken, kaarten of een spelletje spelen in ons wijkhuis.",
  intro: "Heb je zin in een gezellige namiddag? Kom dan zeker langs in ons wijkhuis!",
  text: "Of je nu graag breit, haakt, kaart, gezelschapsspellen speelt of gewoon gezellig een praatje maakt, iedereen is van harte welkom.",
  whenNote: "Bij voldoende belangstelling bekijken we samen met de leden de mogelijkheid om ook op dinsdagnamiddag samen te komen.",
  holidayNote: "Tijdens feestdagen wordt in onderling overleg met de leden bepaald of de activiteit doorgaat.",
  location: "Wijkhuis Oosthoek, Oosteneinde, Beerse",
  closing: "Je hoeft geen ervaren breier of spelletjeskenner te zijn. Gezellig samenzijn staat centraal.",
  welcome: "Iedereen is altijd welkom!",
  email: "vzwoosthoek@gmail.com",
  weekdays: [4],
  start: "13:00",
  end: "16:00",
  showFlyer: true,
  showSchedule: false,
};

export const TEXT_LIMITS: Record<"name" | "title" | "teaser" | "intro" | "text" | "whenNote" | "holidayNote" | "location" | "closing" | "welcome" | "email", number> = {
  name: 40,
  title: 120,
  teaser: 200,
  intro: 400,
  text: 1200,
  whenNote: 400,
  holidayNote: 400,
  location: 150,
  closing: 600,
  welcome: 120,
  email: 120,
};
export const NOTE_LIMIT = 200;
export const MAX_EXCEPTIONS = 400;
export const IMAGE_LIMIT = 5 * 1024 * 1024;
export const FLYER_LIMIT = 10 * 1024 * 1024;

// ---------- Datums ----------

const DAY = 86_400_000;
export const validDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
export const validTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
// 1 = maandag … 7 = zondag.
export const weekdayOf = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

export const WEEKDAY_NAMES = ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"];

// "13:00" → "13.00 uur" (Belgische schrijfwijze).
export const timeText = (time: string) => time.replace(":", ".");
export const hoursText = (start: string, end: string) => `${timeText(start)} tot ${timeText(end)} uur`;

const longDate = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
export const dayText = (day: string, withYear = true) => (withYear ? longDate : shortDate).format(new Date(`${day}T12:00:00Z`));

// "Elke dinsdag en donderdag", "Elke maandag, woensdag en vrijdag".
export function weekdaysText(weekdays: number[]) {
  const names = [...weekdays].sort((a, b) => a - b).map((d) => WEEKDAY_NAMES[d - 1]);
  if (!names.length) return "Geen vaste dagen";
  return `Elke ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} en ${names[names.length - 1]}`}`;
}

// ---------- Belgische feestdagen ----------

// Paaszondag (Gregoriaanse kalender, anonieme algoritme van Meeus/Jones/Butcher).
export function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// De tien wettelijke feestdagen in België, plus Pasen en Pinksteren zelf (zondagen).
export function belgianHolidays(year: number): Map<string, string> {
  const e = easter(year);
  const fixed = (md: string) => `${year}-${md}`;
  return new Map([
    [fixed("01-01"), "Nieuwjaar"],
    [e, "Pasen"],
    [addDays(e, 1), "Paasmaandag"],
    [fixed("05-01"), "Dag van de Arbeid"],
    [addDays(e, 39), "O.L.H. Hemelvaart"],
    [addDays(e, 49), "Pinksteren"],
    [addDays(e, 50), "Pinkstermaandag"],
    [fixed("07-21"), "Nationale feestdag"],
    [fixed("08-15"), "O.L.V. Hemelvaart"],
    [fixed("11-01"), "Allerheiligen"],
    [fixed("11-11"), "Wapenstilstand"],
    [fixed("12-25"), "Kerstmis"],
  ]);
}
export const holidayOn = (day: string) => belgianHolidays(Number(day.slice(0, 4))).get(day) ?? null;

// ---------- Het rooster ----------

export type OccurrenceStatus = "gaat-door" | "geannuleerd" | "verplaatst-weg" | "verplaatst";
export type Occurrence = {
  // De gewone dag van de activiteit (sleutel van een uitzondering).
  key: string;
  // De dag waarop ze echt plaatsvindt (bij verplaatst: de nieuwe dag).
  date: string;
  start: string;
  end: string;
  status: OccurrenceStatus;
  holiday: string | null;
  note: string;
  movedTo: string | null;
  movedFrom: string | null;
};

// De namiddagen van `from` tot en met `to` (YYYY-MM-DD), in volgorde van hun echte datum. Een verplaatste namiddag staat
// twee keer: één keer op de gewone dag ("verplaatst-weg", met movedTo) en één keer op de nieuwe dag ("verplaatst").
export function occurrences(settings: Pick<ActivitySettings, "weekdays" | "start" | "end">, exceptions: ActivityException[], from: string, to: string): Occurrence[] {
  const byDate = new Map(exceptions.map((x) => [x.date, x]));
  const out: Occurrence[] = [];
  const days = new Set(settings.weekdays);
  const base = (date: string): Occurrence => ({
    key: date,
    date,
    start: settings.start,
    end: settings.end,
    status: "gaat-door",
    holiday: holidayOn(date),
    note: "",
    movedTo: null,
    movedFrom: null,
  });
  // Een verplaatsing kan naar of van buiten het venster gaan: kijk daarom wat ruimer naar de gewone dagen.
  for (let day = addDays(from, -62); day <= addDays(to, 62); day = addDays(day, 1)) {
    if (!days.has(weekdayOf(day))) continue;
    const x = byDate.get(day);
    const o = base(day);
    if (x?.kind === "geannuleerd") Object.assign(o, { status: "geannuleerd", note: x.note });
    if (x?.kind === "verplaatst" && x.newDate) {
      Object.assign(o, { status: "verplaatst-weg", note: x.note, movedTo: x.newDate });
      out.push({
        ...base(x.newDate),
        key: day,
        start: x.newStart ?? settings.start,
        end: x.newEnd ?? settings.end,
        status: "verplaatst",
        note: x.note,
        movedFrom: day,
      });
    }
    out.push(o);
  }
  return out.filter((o) => o.date >= from && o.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

// De eerstvolgende namiddag die doorgaat en nog niet voorbij is. now = "HH:MM" in Brussel.
export function nextOccurrence(settings: Pick<ActivitySettings, "weekdays" | "start" | "end">, exceptions: ActivityException[], today: string, now: string) {
  return (
    occurrences(settings, exceptions, today, addDays(today, 120)).find(
      (o) => (o.status === "gaat-door" || o.status === "verplaatst") && (o.date > today || o.end > now),
    ) ?? null
  );
}

// ---------- Controle van wat het beheer stuurt ----------

const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩﻿]/g;
const clean = (value: unknown, max: number) => {
  if (typeof value !== "string") return null;
  const text = value.normalize("NFC").replace(/\r\n?/g, "\n").replace(CONTROL, "").replace(/[ \t]+/g, " ").trim();
  return text && text.length <= max ? text : null;
};
export const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export type SettingsResult = { ok: true; settings: ActivitySettings } | { ok: false; field: string; message: string };

const LABELS: Record<keyof typeof TEXT_LIMITS, string> = {
  name: "Naam in het menu",
  title: "Titel",
  teaser: "Korte tekst op de tegel",
  intro: "Inleiding",
  text: "Tekst",
  whenNote: "Extra zin bij Wanneer?",
  holidayNote: "Zin over feestdagen",
  location: "Waar",
  closing: "Slotzin",
  welcome: "Welkomstzin",
  email: "E-mailadres",
};

export function cleanSettings(input: unknown): SettingsResult {
  const v = (input ?? {}) as Record<string, unknown>;
  const out = { ...BREIEN_DEFAULTS };
  for (const key of Object.keys(TEXT_LIMITS) as (keyof typeof TEXT_LIMITS)[]) {
    // De extra zin bij Wanneer? mag leeg blijven.
    if (key === "whenNote" && (v[key] === undefined || v[key] === null || (typeof v[key] === "string" && !(v[key] as string).trim()))) {
      out[key] = "";
      continue;
    }
    const text = clean(v[key], TEXT_LIMITS[key]);
    if (!text) return { ok: false, field: key, message: `${LABELS[key]}: vul een tekst in van hoogstens ${TEXT_LIMITS[key]} tekens.` };
    // Alleen tekst met alinea's mag een nieuwe regel hebben.
    out[key] = key === "text" || key === "closing" ? text : text.replace(/\s*\n\s*/g, " ");
  }
  if (!validEmail(out.email)) return { ok: false, field: "email", message: "Vul een geldig e-mailadres in." };
  const weekdays = Array.isArray(v.weekdays) ? [...new Set(v.weekdays)] : [];
  if (!weekdays.length || weekdays.some((d) => !Number.isInteger(d) || (d as number) < 1 || (d as number) > 7))
    return { ok: false, field: "weekdays", message: "Kies minstens één dag." };
  out.weekdays = (weekdays as number[]).sort((a, b) => a - b);
  if (!validTime(v.start) || !validTime(v.end)) return { ok: false, field: "start", message: "Vul het begin- en einduur in (bv. 13:00)." };
  if (v.end <= v.start) return { ok: false, field: "end", message: "Het einduur moet na het beginuur liggen." };
  out.start = v.start;
  out.end = v.end;
  out.showFlyer = v.showFlyer !== false;
  out.showSchedule = v.showSchedule === true;
  return { ok: true, settings: out };
}

// Opgeslagen instellingen lezen; wat ontbreekt of niet klopt, valt terug op de standaard.
export function settingsFrom(stored: string | null): ActivitySettings {
  if (!stored) return { ...BREIEN_DEFAULTS };
  try {
    const result = cleanSettings({ ...BREIEN_DEFAULTS, ...JSON.parse(stored) });
    return result.ok ? result.settings : { ...BREIEN_DEFAULTS };
  } catch {
    return { ...BREIEN_DEFAULTS };
  }
}

export type ExceptionResult = { ok: true; exception: ActivityException } | { ok: false; message: string };

export function cleanException(input: unknown, settings: Pick<ActivitySettings, "weekdays" | "start" | "end">): ExceptionResult {
  const v = (input ?? {}) as Record<string, unknown>;
  if (!validDay(v.date) || !settings.weekdays.includes(weekdayOf(v.date))) return { ok: false, message: "Kies een dag waarop de activiteit gewoonlijk plaatsvindt." };
  const note = v.note === undefined || v.note === null || v.note === "" ? "" : clean(v.note, NOTE_LIMIT);
  if (note === null) return { ok: false, message: `De opmerking mag hoogstens ${NOTE_LIMIT} tekens hebben.` };
  if (v.kind === "geannuleerd") return { ok: true, exception: { date: v.date, kind: "geannuleerd", newDate: null, newStart: null, newEnd: null, note } };
  if (v.kind !== "verplaatst") return { ok: false, message: "Kies annuleren of verplaatsen." };
  if (!validDay(v.newDate)) return { ok: false, message: "Kies de nieuwe dag." };
  const start = v.newStart ?? settings.start;
  const end = v.newEnd ?? settings.end;
  if (!validTime(start) || !validTime(end) || end <= start) return { ok: false, message: "Vul geldige uren in: het einduur na het beginuur." };
  if (v.newDate === v.date && start === settings.start && end === settings.end) return { ok: false, message: "Kies een andere dag of andere uren." };
  return { ok: true, exception: { date: v.date, kind: "verplaatst", newDate: v.newDate, newStart: start, newEnd: end, note } };
}

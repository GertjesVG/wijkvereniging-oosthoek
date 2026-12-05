// Gegevens van de openbare Garageverkoopkaart, flyer en lijst: één bron voor de server (publieke-dataset), de
// wijkwebsite, de flyer- en kaartgenerator en de tests. Bewust zonder imports van code (alleen types), zodat de server,
// de browser en de Node-tests dit rechtstreeks gebruiken.
//
// Alles wat op een kaart, flyer of lijst komt, gaat door publicLocation(): een witte lijst van toegelaten velden. Een veld
// dat daar niet in staat (naam, e-mail, telefoon, opmerking, inschrijvings-id, ...) kan dus nooit op papier of in een
// afbeelding terechtkomen, ook niet als de server er ooit per ongeluk een zou meesturen.
import type { GarageTexts, PublicGarage, PublicMapLocation } from "../api.ts";

// De enige velden van een openbare locatie (zelfde lijst als PublicMapLocation in src/garage/api.ts).
export const LOCATION_KEYS = ["association", "box", "categories", "color", "label", "lat", "lon", "number", "street"] as const;

// `email`: het algemene contactadres van de wijk (associations.contact_email), alleen in het beheer: FlyerGenerator haalt het
// uit de wijkenlijst voor het vak "Vragen?" van de inschrijvingsflyer. De openbare dataset stuurt het niet mee.
export type FlyerAssociation = { id: string; name: string; color: string | null; logo: string | null; email?: string | null };

// Wat van het evenement openbaar is (zelfde velden als GET /api/garageverkoop).
export type FlyerEvent = {
  year: number;
  title: string;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  texts: GarageTexts;
  priceText: string | null;
  associations: FlyerAssociation[];
  // true = ontwerp: de datum is niet bevestigd of het jaar is niet gepland. De flyer toont "ONTWERP – gegevens nog niet
  // bevestigd" en geeft geen drukklare download. Ontbreekt = bevestigd (de openbare website kent alleen geplande jaren).
  draft?: boolean;
  // Inschrijvingsperiode (ISO-tijdstippen) en of het inschrijven voorbij is: voor de inschrijvingsflyer.
  period?: { opensAt: string; closesAt: string } | null;
  registrationEnded?: boolean;
};

// GET /api/beheer/garage/evenementen/<jaar>/publieke-dataset: wat de openbare kaart toont of zou tonen. Dezelfde functie
// en dezelfde velden als GET /api/garageverkoop/<jaar>/kaart, ook vóór de kaart gepubliceerd is.
export type PublicDataset = {
  event: FlyerEvent;
  locations: PublicMapLocation[];
  // false = de kaart is nog niet openbaar: de voorvertoning toont "nog niet gepubliceerd".
  published: boolean;
  flyerPublished: boolean;
  generatedAt: string;
};

const text = (value: unknown, max = 200) => (typeof value === "string" && value.length <= max ? value : null);
const coordinate = (value: unknown, limit: number) => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? value : null);

// Kopieert uitsluitend de toegelaten velden; null = geen geldige locatie (geen label, straat of nummer).
export function publicLocation(raw: unknown): PublicMapLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const label = text(r.label, 40);
  const street = text(r.street, 100);
  const number = text(r.number, 20);
  if (!label || !street || !number) return null;
  return {
    label,
    street,
    number,
    box: text(r.box, 20),
    association: text(r.association, 100) ?? "",
    color: text(r.color, 20),
    lat: coordinate(r.lat, 90),
    lon: coordinate(r.lon, 180),
    categories: Array.isArray(r.categories) ? r.categories.filter((c): c is string => typeof c === "string" && c.length <= 40).slice(0, 12) : [],
  };
}

export const cleanLocations = (list: unknown): PublicMapLocation[] =>
  Array.isArray(list) ? list.map(publicLocation).filter((l): l is PublicMapLocation => l !== null) : [];

// "Zandstraat 12" of "Zandstraat 12 bus 3".
export const addressText = (l: Pick<PublicMapLocation, "street" | "number" | "box">) => `${l.street} ${l.number}${l.box ? ` bus ${l.box}` : ""}`;

// "O-001" → ["O-", 1]: de nummers sorteren op getal, niet op tekst ("O-2" voor "O-10").
function labelParts(label: string): [string, number] {
  const m = /^(.*?)(\d+)\D*$/.exec(label);
  return m ? [m[1], Number(m[2])] : [label, 0];
}

// De vaste volgorde op kaart, lijst en flyer: eerst per wijk (volgorde van de wijken in het evenement), dan op nummer.
// Zo staat overal hetzelfde nummer op dezelfde plaats.
export function orderLocations(associations: { name: string }[], locations: PublicMapLocation[]): PublicMapLocation[] {
  const rank = new Map(associations.map((a, i) => [a.name, i]));
  const rankOf = (l: PublicMapLocation) => rank.get(l.association) ?? associations.length;
  return [...locations].sort((a, b) => {
    const [pa, na] = labelParts(a.label);
    const [pb, nb] = labelParts(b.label);
    return rankOf(a) - rankOf(b) || a.association.localeCompare(b.association) || pa.localeCompare(pb) || na - nb || a.label.localeCompare(b.label);
  });
}

export type LocationGroup = { association: FlyerAssociation; locations: PublicMapLocation[] };

// Per wijk (ook wijken zonder locaties blijven in de legende, met 0); locaties van een onbekende wijk komen er onderaan bij.
export function groupLocations(associations: FlyerAssociation[], locations: PublicMapLocation[]): LocationGroup[] {
  const ordered = orderLocations(associations, locations);
  const groups: LocationGroup[] = associations.map((association) => ({ association, locations: ordered.filter((l) => l.association === association.name) }));
  const known = new Set(associations.map((a) => a.name));
  const rest = ordered.filter((l) => !known.has(l.association));
  for (const name of [...new Set(rest.map((l) => l.association))])
    groups.push({ association: { id: name, name, color: rest.find((l) => l.association === name)?.color ?? null, logo: null }, locations: rest.filter((l) => l.association === name) });
  return groups;
}

// Korte vingerafdruk van wat op de flyer staat (nummer + adres), de "versie": dezelfde gegevens geven dezelfde versie,
// een nieuw, gewijzigd of ingetrokken adres een andere. FNV-1a, 6 hexadecimale tekens.
export function datasetVersion(locations: PublicMapLocation[]): string {
  let hash = 0x811c9dc5;
  for (const l of [...locations].sort((a, b) => a.label.localeCompare(b.label)))
    for (const ch of `${l.label}|${addressText(l)}|${l.lat ?? ""},${l.lon ?? ""}\n`) {
      hash ^= ch.charCodeAt(0);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  return hash.toString(16).toUpperCase().padStart(8, "0").slice(0, 6);
}

// "zaterdag 1 mei 2027" in Belgische schrijfwijze; null of een ongeldige datum = "Datum volgt".
export function dateLong(date: string | null): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Datum volgt";
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "Datum volgt";
  return new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(parsed);
}

const clock = (time: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  return m ? `${Number(m[1])}.${m[2]} uur` : time;
};

// "van 9.00 uur tot 16.00 uur", of alleen één van beide; null = nog niet ingesteld.
export function hoursText(start: string | null, end: string | null): string | null {
  if (start && end) return `van ${clock(start)} tot ${clock(end)}`;
  if (start) return `vanaf ${clock(start)}`;
  if (end) return `tot ${clock(end)}`;
  return null;
}

// "zaterdag 1 februari 2027, 9.00 uur" (Belgische tijd); null = ongeldig.
export function momentText(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Brussels" }).format(d);
  const time = new Intl.DateTimeFormat("nl-BE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Brussels" }).format(d);
  return `${day}, ${clock(time)}`;
}

// "van zaterdag 1 februari 2027, 9.00 uur tot zaterdag 10 april 2027, 23.59 uur"; null = geen (geldige) periode.
export function periodText(period: { opensAt: string; closesAt: string } | null | undefined): string | null {
  if (!period) return null;
  const from = momentText(period.opensAt);
  const to = momentText(period.closesAt);
  return from && to ? `van ${from} tot ${to}` : null;
}

// Waar de flyer naar verwijst: de openbare kaart op de wijkwebsite (zelfde adres als WEBSITE_URL in src/communicatie en de
// QR-codes van Sinterklaas: https://wijkvereniging-oosthoek.pages.dev/).
export const WEBSITE_URL = "https://wijkvereniging-oosthoek.pages.dev/";
export const MAP_URL = `${WEBSITE_URL}#/garageverkoop/kaart`;
// De QR-code voor inschrijven (op flyers en affiches): de permanente link die altijd naar de inschrijfpagina van het actuele jaar
// leidt (garage-links.mjs); er staat geen jaartal in, zodat een gedrukte code ook later nog werkt. De QR van de flyer zelf
// verwijst naar de kaart (MAP_URL).
export const REGISTRATION_QR_URL = `${WEBSITE_URL}garageverkoop/qr`;
// De permanente link om te delen (website, mail of Facebook van een wijk, bv. Hemelrijk): zelfde inschrijfpagina, herkomst "link".
export const REGISTRATION_URL = `${WEBSITE_URL}garageverkoop/inschrijven`;
// Vermelding op elk ontwerp zolang de datum niet bevestigd of het jaar niet gepland is.
export const DRAFT_TEXT = "ONTWERP – gegevens nog niet bevestigd";
export const MAP_ATTRIBUTION = "Kaart © OpenStreetMap-bijdragers (ODbL)";

// Voor de bestandsnamen: "garageverkoop-2027-a4.pdf".
export const fileBase = (year: number) => `garageverkoop-${year}`;

// ---------- Wijkkleuren ----------

const HEX = /^#[0-9a-f]{6}$/i;
// Terugvalkleuren voor een wijk zonder ingestelde kleur (Hemelrijk heeft er in 2026 nog geen): goed uit elkaar te houden,
// ook op een zwart-witafdruk door de nummers en de wijknaam.
const PALETTE = ["#24583d", "#1f7aab", "#b45f06", "#7b3f98", "#a8002b", "#0f766e"];

// Eén kleur per wijknaam, overal dezelfde (kaart, legende, lijst en flyer). Een ingestelde kleur gaat voor; een wijk
// zonder kleur krijgt de eerste vrije kleur uit het palet.
export function associationColors(associations: { name: string; color: string | null }[], locations: PublicMapLocation[] = []): Map<string, string> {
  const colors = new Map<string, string>();
  for (const a of associations) if (a.color && HEX.test(a.color)) colors.set(a.name, a.color.toLowerCase());
  for (const l of locations) if (!colors.has(l.association) && l.color && HEX.test(l.color)) colors.set(l.association, l.color.toLowerCase());
  const names = [...associations.map((a) => a.name), ...locations.map((l) => l.association)];
  for (const name of new Set(names)) {
    if (colors.has(name)) continue;
    const used = new Set(colors.values());
    colors.set(name, PALETTE.find((c) => !used.has(c)) ?? PALETTE[0]);
  }
  return colors;
}

// De openbare website-antwoorden (evenement + kaart) als dataset voor de generator; null = nog geen evenement.
export function datasetFromPublic(garage: PublicGarage, locations: unknown): PublicDataset | null {
  if (garage.year === null || garage.title === null) return null;
  return {
    event: {
      year: garage.year,
      title: garage.title,
      eventDate: garage.eventDate,
      startTime: garage.startTime,
      endTime: garage.endTime,
      texts: garage.texts,
      priceText: garage.priceText,
      associations: garage.associations,
      period: garage.period,
      registrationEnded: garage.registration === "closed" && garage.period !== null && new Date().toISOString() >= garage.period.closesAt,
    },
    locations: cleanLocations(locations),
    published: garage.mapPublic,
    flyerPublished: garage.flyerPublished,
    generatedAt: new Date().toISOString(),
  };
}

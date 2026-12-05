// Garageverkoop: rechten, publicatie en nummering als zuivere functies. Eén bron voor server, beheer en website;
// zonder imports van servercode (alleen types), zodat Node-tests en de browser dit rechtstreeks gebruiken.
// De server beslist altijd zelf (server/garage.ts); het beheer gebruikt dezelfde regels alleen om het menu te tonen.
import type {
  AdminRights,
  AdminRole,
  GarageEventStatus,
  GarageSourceDetail,
  GeoStatus,
  GarageNumbering,
  GarageRegistrationState,
  GarageStatus,
  PublicMapLocation,
} from "./api.ts";

export const GARAGE_STATUSES: GarageStatus[] = ["nieuw", "te_controleren", "goedgekeurd", "bevestigd", "geannuleerd"];
// Een locatie krijgt haar nummer bij de eerste goedkeuring, en komt alleen met zo'n inschrijving op de kaart.
export const APPROVED: GarageStatus[] = ["goedgekeurd", "bevestigd"];
export const ROLES: AdminRole[] = ["hoofdbeheerder", "garage_beheerder", "alleen_lezen"];
// Herkomst in detail die het openbare formulier mag meesturen (garage_registrations.source_detail).
export const SOURCE_DETAILS: GarageSourceDetail[] = ["link"];
export const DEFAULT_NUMBERING: GarageNumbering = { pattern: "{prefix}-{nr}", digits: 3 };

export const eventIdOf = (year: number) => `garageverkoop-${year}`;
export const validYear = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2020 && value <= 2100;
export const yearOf = (text: string | undefined) => {
  const year = /^\d{4}$/.test(text ?? "") ? Number(text) : Number.NaN;
  return validYear(year) ? year : null;
};

// Inschrijvingsnummer: GV27-0001 (jaar 2027, volgnummer 1). Volgnummers worden nooit hergebruikt.
export const referenceOf = (year: number, seq: number) => `GV${String(year % 100).padStart(2, "0")}-${String(seq).padStart(4, "0")}`;

// Locatielabel volgens de nummering van het evenement: {prefix}-{nr} met 3 cijfers → "O-001".
export function formatLabel(numbering: GarageNumbering, prefix: string, n: number) {
  const nr = String(n).padStart(numbering.digits, "0");
  return numbering.pattern.split("{prefix}").join(prefix).split("{nr}").join(nr);
}

export function validNumbering(value: unknown): GarageNumbering | null {
  if (!value || typeof value !== "object") return null;
  const { pattern, digits } = value as Record<string, unknown>;
  if (typeof pattern !== "string" || pattern.length > 40 || !pattern.includes("{nr}") || /[\u0000-\u001f<>]/.test(pattern)) return null;
  if (typeof digits !== "number" || !Number.isInteger(digits) || digits < 1 || digits > 6) return null;
  return { pattern, digits };
}

// ---------- Rechten (rollentabel §1 van het ontwerp) ----------

export type Actor = {
  // null = aangemeld met het verenigingswachtwoord (hoofdbeheerder).
  id: number | null;
  name: string;
  email: string | null;
  role: AdminRole;
  associationId: string | null;
  associationName: string | null;
  rights: AdminRights;
  legacy: boolean;
};

export const isMain = (actor: Actor) => actor.role === "hoofdbeheerder";

// Toegekende evenementen: alleen de jaren in de lijst, of alle jaren met het uitdrukkelijke recht alle_jaren.
// Een lege lijst geeft GEEN toegang (anders kreeg iemand ongemerkt ook toekomstige edities).
export function canSeeEvent(actor: Actor, eventId: string) {
  if (isMain(actor)) return true;
  if (actor.rights.alle_jaren === true) return true;
  return (actor.rights.events ?? []).includes(eventId);
}

// Van welke wijken mag deze gebruiker namen, e-mail, telefoon en opmerkingen zien? alleen_lezen nooit.
export function personalScope(actor: Actor, all: string[]): string[] {
  if (isMain(actor)) return all;
  if (actor.role !== "garage_beheerder" || !actor.associationId) return [];
  if (actor.rights.alle_wijken_lezen) return all;
  return all.filter((id) => id === actor.associationId);
}

// Inschrijvingen waarvan de wijk nog niet vaststaat ("Te controleren" zonder wijk): alleen de hoofdbeheerder. Zo lekt
// geen adres naar een wijk waar het misschien niet bij hoort; de hoofdbeheerder kiest de wijk.
export const seesUnassigned = (actor: Actor) => isMain(actor);

// Wijzigen (inschrijvingen, locaties): hoofdbeheerder overal, garage_beheerder alleen in de eigen wijk.
export const canEditIn = (actor: Actor, associationId: string | null) =>
  isMain(actor) || (actor.role === "garage_beheerder" && associationId !== null && actor.associationId === associationId);

// Export: nooit voor alleen_lezen. Een garage_beheerder exporteert de eigen wijk; de andere wijk alleen met BEIDE
// rechten alle_wijken_lezen en alle_wijken_exporteren (lezen alleen geeft geen export). Eventueel beperkt tot één
// gevraagde wijk. null = niet toegelaten.
export function exportScope(actor: Actor, all: string[], wanted?: string | null): string[] | null {
  if (actor.role === "alleen_lezen") return null;
  let scope = personalScope(actor, all);
  if (!isMain(actor) && actor.rights.alle_wijken_exporteren !== true) scope = scope.filter((id) => id === actor.associationId);
  if (!scope.length) return null;
  if (!wanted) return scope;
  return scope.includes(wanted) ? [wanted] : null;
}

// ---------- Publicatie ----------

export const eventPublic = (status: GarageEventStatus) => status === "gepland";

export type EventTiming = {
  status: GarageEventStatus;
  event_date: string | null;
  reg_opens_at: string | null;
  reg_closes_at: string | null;
  conditions_text: string | null;
  conditions_version: string | null;
  map_published_at: string | null;
  map_publish_at: string | null;
  // Migratie 0025; ontbreekt = kolom bestaat nog niet (oude database): dan geldt het gedrag van vroeger.
  flyer_published_at?: string | null;
  flyer_publish_at?: string | null;
  date_confirmed?: number;
  // 1 (standaard) = de inschrijving opent/sluit vanzelf op het begin/einde van de periode; 0 = niet vanzelf. Ontbreekt = 1.
  auto_open?: number;
  auto_close?: number;
};

// Kaart openbaar: evenement gepland én (met de hand gepubliceerd of het ingestelde publicatiemoment is voorbij).
export const mapPublic = (e: EventTiming, now = new Date().toISOString()) =>
  eventPublic(e.status) && (e.map_published_at !== null || (e.map_publish_at !== null && now >= e.map_publish_at));

// Flyer openbaar: zelfde regel als de kaart, met het eigen publicatiemoment (flyer_publish_at).
export const flyerPublic = (e: EventTiming, now = new Date().toISOString()) =>
  eventPublic(e.status) && ((e.flyer_published_at ?? null) !== null || ((e.flyer_publish_at ?? null) !== null && now >= e.flyer_publish_at!));

// De datum is bevestigd door de hoofdbeheerder. Alleen een expliciete 0 (migratie 0025, standaard voor elk nieuw jaar) telt als
// voorlopig; een database zonder de kolom blijft werken zoals vroeger.
export const dateConfirmedOf = (e: Pick<EventTiming, "date_confirmed">) => e.date_confirmed !== 0;

// Ontwerp = niet drukklaar: de datum is niet bevestigd of het jaar is niet gepland (dus niet openbaar). De flyer toont dan
// "ONTWERP – gegevens nog niet bevestigd" en geeft geen drukklare download.
export const isDraft = (e: Pick<EventTiming, "status" | "date_confirmed">) => !eventPublic(e.status) || !dateConfirmedOf(e);

// Inschrijven kan alleen als het evenement gepland is én datum, periode en voorwaarden ingevuld zijn. Begin inbegrepen,
// einde niet (zoals de Sinterklaasperiode). Openen en sluiten volgen de periode alleen als ze aan staan:
// - auto_open uit: de inschrijving opent niet vanzelf op het begin ("upcoming" tot het einde, daarna "closed"). Een
//   beheerder opent ze door auto_open aan te zetten (en het begin op nu te zetten).
// - auto_close uit: na het einde blijft een geopende inschrijving open, tot een beheerder auto_close aanzet.
export function registrationState(e: EventTiming, now = new Date().toISOString()): GarageRegistrationState {
  if (!eventPublic(e.status) || !e.event_date || !e.reg_opens_at || !e.reg_closes_at || !e.conditions_text || !e.conditions_version)
    return "closed";
  const autoOpen = e.auto_open !== 0;
  const autoClose = e.auto_close !== 0;
  if (now < e.reg_opens_at) return "upcoming";
  if (now < e.reg_closes_at) return autoOpen ? "open" : "upcoming";
  return autoOpen && !autoClose ? "open" : "closed";
}

// Het inschrijven is voorbij: de periode is om en de inschrijving staat niet (meer) open. Een jaar zonder periode of nog
// niet gepland is niet "voorbij" (de inschrijvingsflyer is dan een ontwerp).
export function registrationEnded(e: EventTiming, now = new Date().toISOString()): boolean {
  return e.reg_closes_at !== null && now >= e.reg_closes_at && registrationState(e, now) !== "open";
}

export type VisibilityRow = {
  location_id: number | null;
  status: GarageStatus;
  publish: number;
  address_notice_ack_at: string | null;
  publication_withdrawn_at: string | null;
  erased_at: string | null;
  categories: string | null;
};

// Een inschrijving maakt haar locatie openbaar als ze goedgekeurd of bevestigd is, publiek mag, de adresmelding
// aanvaard is en de publicatie niet ingetrokken of gewist is.
export const registrationVisible = (r: VisibilityRow) =>
  APPROVED.includes(r.status) && r.publish === 1 && r.address_notice_ack_at !== null && r.publication_withdrawn_at === null && r.erased_at === null;

export type MapLocationRow = {
  id: number;
  association_id: string;
  label: string;
  seq: number;
  street: string;
  house_number: string;
  box: string | null;
  lat: number | null;
  lon: number | null;
};

export type MapAssociation = { id: string; name: string; color: string | null; sort: number };

export function parseCategories(text: string | null): string[] {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

// De openbare kaart: alleen locaties van meedoende wijken met minstens één zichtbare inschrijving, en uitsluitend de
// toegelaten velden. isPublic = mapPublic() van het evenement; zonder openbare kaart altijd leeg.
export function publicMap(
  isPublic: boolean,
  associations: MapAssociation[],
  locations: MapLocationRow[],
  registrations: VisibilityRow[],
): PublicMapLocation[] {
  if (!isPublic) return [];
  const byId = new Map(associations.map((a) => [a.id, a]));
  const categories = new Map<number, string[]>();
  for (const r of registrations) {
    if (r.location_id === null || !registrationVisible(r)) continue;
    const list = categories.get(r.location_id) ?? [];
    for (const c of parseCategories(r.categories))
      if (!list.some((x) => x.toLowerCase() === c.toLowerCase())) list.push(c);
    categories.set(r.location_id, list);
  }
  return locations
    .filter((l) => categories.has(l.id) && byId.has(l.association_id))
    .sort((a, b) => byId.get(a.association_id)!.sort - byId.get(b.association_id)!.sort || a.seq - b.seq)
    .map((l) => {
      const association = byId.get(l.association_id)!;
      return {
        label: l.label,
        street: l.street,
        number: l.house_number,
        box: l.box,
        association: association.name,
        color: association.color,
        lat: l.lat,
        lon: l.lon,
        categories: categories.get(l.id)!,
      };
    });
}

// ---------- Positie van een inschrijving (verkoopadres) ----------

// De reden die bij een inschrijving staat als het officiële adressenregister het huisnummer niet kent.
export const GEO_NOT_FOUND = "Huisnummer niet gevonden in het officiële adressenregister.";

// Wat server/locaties.ts lookup() teruggeeft (alleen de velden die hier tellen).
export type GeoFound = { status: string; lat: number | null; lon: number | null; matched: string | null; detail: string | null };

export type GeoOutcome = {
  // null = de dienst was niet bereikbaar: nog niet gecontroleerd, de wijk uit de regels blijft.
  geoStatus: GeoStatus | null;
  lat: number | null;
  lon: number | null;
  detail: string | null;
  // true = de dienst zegt uitdrukkelijk dat dit huisnummer niet bestaat: geen wijk gokken, status "Te controleren".
  addressUnknown: boolean;
};

// Beoordeelt één opzoeking van het verkoopadres (alleen een EXACTE treffer geeft een positie):
// - gevonden: positie bewaard;
// - de dienst kent het adres niet (niet_gevonden zonder gevonden adres): onbekend adres, geen positie, geen wijk;
// - het adres bestaat maar de positie is niet betrouwbaar (geïnterpoleerd of zonder coördinaten): geen positie, wel de wijk;
// - null (dienst onbereikbaar of fout): niets bewaard, later opnieuw proberen.
export function geoOutcome(found: GeoFound | null): GeoOutcome {
  if (!found) return { geoStatus: null, lat: null, lon: null, detail: null, addressUnknown: false };
  if (found.status === "gevonden" && found.lat !== null && found.lon !== null)
    return { geoStatus: "gevonden", lat: found.lat, lon: found.lon, detail: found.detail, addressUnknown: false };
  if (found.status === "niet_gevonden" && !found.matched)
    return { geoStatus: "niet_gevonden", lat: null, lon: null, detail: GEO_NOT_FOUND, addressUnknown: true };
  return { geoStatus: "niet_gevonden", lat: null, lon: null, detail: found.detail, addressUnknown: false };
}

// ---------- Interne lijsten ----------

// Korte vingerafdruk van een lijst (nummer, adres, status): dezelfde gegevens geven dezelfde versie. FNV-1a, 6 tekens.
export function listVersion(lines: string[]): string {
  let hash = 0x811c9dc5;
  for (const line of [...lines].sort())
    for (const ch of `${line}
`) {
      hash ^= ch.charCodeAt(0);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  return hash.toString(16).toUpperCase().padStart(8, "0").slice(0, 6);
}

// ---------- Rollen en toegang in gewone woorden (gebruikersbeheer en uitnodigingsmail) ----------

export const ROLE_LABELS: Record<AdminRole, string> = {
  hoofdbeheerder: "Hoofdbeheerder",
  garage_beheerder: "Garageverkoopbeheerder",
  alleen_lezen: "Alleen lezen",
};

// Toegang per evenement; de server past dezelfde regels toe (canSeeEvent, canEditIn, personalScope hierboven).
export type AccessLine = { event: string; text: string; level: "volledig" | "beperkt" | "geen" };
export function accessOf(u: { role: AdminRole; rights: AdminRights }): AccessLine[] {
  if (u.role === "hoofdbeheerder") return [{ event: "Alle evenementen", text: "en alle onderdelen van de vereniging", level: "volledig" }];
  const years = u.rights.alle_jaren
    ? "alle jaren, ook toekomstige"
    : u.rights.events?.length
      ? `jaren ${u.rights.events.map((y) => y.replace("garageverkoop-", "")).join(", ")}`
      : "nog geen jaar toegekend";
  const garageText =
    u.role === "alleen_lezen"
      ? `· alleen lezen · ${years}`
      : [
          "· beheren",
          years,
          u.rights.alle_wijken_lezen ? "gegevens van alle wijken lezen" : "gegevens van de eigen wijk",
          u.rights.alle_wijken_lezen && u.rights.alle_wijken_exporteren ? "ook exporteren" : "",
          u.rights.gezamenlijke_communicatie ? "ook gezamenlijke mails" : "",
        ]
          .filter(Boolean)
          .join(" · ");
  const noYear = !u.rights.alle_jaren && !u.rights.events?.length;
  return [
    { event: "Garageverkoop", text: garageText, level: noYear ? "geen" : "beperkt" },
    { event: "Andere evenementen en verenigingsbeheer", text: "· geen toegang", level: "geen" },
  ];
}

// Wissen van persoonsgegevens (AVG): de vervangtekst in tekstkolommen en het woord dat de beheerder typt om te bevestigen.
export const ERASED_TEXT = "[gewist]";
export const ERASE_CONFIRM = "WISSEN";

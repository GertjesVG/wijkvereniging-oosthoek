// Beheer → Garageverkoop: /api/beheer/garage/... (ontwerp §2-§5). Rol, wijk en rechten worden hier per aanvraag
// gecontroleerd (src/garage/regels.ts); verbergen in het menu is geen beveiliging.
//   - hoofdbeheerder: alles;
//   - garage_beheerder: alleen de toegekende jaren; namen, e-mail, telefoon en opmerkingen alleen van de eigen wijk
//     (recht alle_wijken_lezen: ook van de andere); wijzigen en export alleen in de eigen wijk;
//   - alleen_lezen: dashboard, openbare kaart en tellingen; nooit persoonsgegevens, geen export.
// Het logboek (admin_audit) bevat nooit persoonsgegevens van deelnemers: alleen "inschrijving 12", "locatie 3", ...
// Alleen wisbare TypeScript (Node-tests draaien dit rechtstreeks).
import type {
  AdminStreetRule,
  Association,
  AssociationTest,
  GarageAdminMap,
  GarageDashboard,
  GarageErasure,
  GarageEvent,
  GarageEventStatus,
  GarageGeo,
  GarageLocation,
  GarageMailStatus,
  GarageNumbering,
  GarageParticipantList,
  GarageRegistration,
  GarageSource,
  GarageStatus,
  GarageTexts,
  GeocodeResult,
  GeoStatus,
} from "../src/garage/api.ts";
import { assignAssociation, type Parity, type StreetRule } from "../src/garage/wijk.ts";
import {
  APPROVED,
  DEFAULT_NUMBERING,
  ERASED_TEXT,
  ERASE_CONFIRM,
  GARAGE_STATUSES,
  GEO_NOT_FOUND,
  canEditIn,
  canSeeEvent,
  dateConfirmedOf,
  eventIdOf,
  exportScope,
  flyerPublic,
  geoOutcome,
  isDraft,
  isMain,
  listVersion,
  mapPublic,
  parseCategories,
  personalScope,
  publicMap,
  registrationEnded,
  registrationState,
  registrationVisible,
  seesUnassigned,
  validNumbering,
  validYear,
  yearOf,
  type Actor,
  type EventTiming,
  type MapAssociation,
  type MapLocationRow,
  type VisibilityRow,
} from "../src/garage/regels.ts";
import type { PublicDataset } from "../src/garage/flyer/gegevens.ts";
import { DEFAULT_CONDITIONS } from "../src/garage/teksten.ts";
import type { RegistrationEvent } from "../src/inschrijving/evenementen.ts";
import { fromBrusselsInput } from "../src/inschrijving/periode.ts";
import { errorMessage, fail, json, nowIso, readJson, type Env } from "./basis.ts";
import { belgianTime } from "./beheer.ts";
import { GEOLOCATION_URL, LOOKUPS_PER_REQUEST, lookup, mapKey, parseHouseNumber } from "./locaties.ts";
import { readRawBytes } from "./media.ts";
import { fileResponse, fileStore, type StoreEnv } from "./opslag.ts";
import { AUDIT_SQL, auditStatement, toAudit } from "./toegang.ts";
import { cleanEmail, cleanHouseNumber, cleanText } from "./validatie.ts";
import { xlsx, type Sheet } from "./xlsx.ts";

export type GarageEnv = Env & StoreEnv;

const DENIED = () => fail(403, "VERBODEN", "Hiervoor heb je geen toegang.");
const NOT_FOUND = (what = "Onbekende beheeropdracht.") => fail(404, "NIET_GEVONDEN", what);
const invalid = (fields: Record<string, string>) => fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });
const LOGO_MAX = 1024 * 1024;

// Geocodering (server/locaties.ts): alleen een EXACTE treffer met postcode 2340 en gemeente Beerse telt. Beide wijken
// liggen in Beerse maar grenzen niet aan elkaar; daarom geen vak rond één wijk (de exacte treffer is de controle).
export const GARAGE_AREA: NonNullable<RegistrationEvent["area"]> = {
  name: "Beerse",
  postcode: "2340",
  municipality: "Beerse",
  bounds: { south: -90, west: -180, north: 90, east: 180 },
  streets: [],
  partialStreets: {},
};

// ---------- Rijen ----------

export type EventRow = EventTiming & {
  id: string;
  year: number;
  title: string;
  start_time: string | null;
  end_time: string | null;
  auto_open: number;
  auto_close: number;
  price_text: string | null;
  address_notice_text: string | null;
  address_notice_version: string | null;
  texts: string;
  numbering: string;
  confirm_mail: number;
  flyer_published_at: string | null;
  created_at: string;
  updated_at: string;
};
// Kolommen uit migratie 0025 (EventTiming.date_confirmed en flyer_publish_at): ontbreken ze, dan bestaat de kolom nog niet.

export type AssociationRow = {
  id: string;
  name: string;
  legal_name: string | null;
  enterprise_number: string | null;
  prefix: string;
  color: string | null;
  logo_key: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  website: string | null;
  address: string | null;
  active: number;
  sort: number;
};

// Een wijk zoals ze aan een evenement deelneemt: actief = wijk actief én voor dit jaar aangezet.
type EventAssociationRow = AssociationRow & { event_active: number; next_number: number };

export type RegistrationRow = VisibilityRow & {
  id: number;
  event_id: string;
  submission_id: string | null;
  seq: number;
  reference: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  association_id: string | null;
  street: string;
  house_number: string;
  box: string | null;
  sale_street: string | null;
  sale_number: string | null;
  sale_box: string | null;
  participant_note: string | null;
  internal_note: string | null;
  conditions_ack_at: string | null;
  conditions_version: string | null;
  address_notice_version: string | null;
  source: GarageSource;
  created_at: string;
  updated_at: string;
  cancelled_at: string | null;
  location_label?: string | null;
  // Positie van de gekoppelde locatie (één positie per verkoopadres): die geldt zodra er een locatie is.
  loc_lat?: number | null;
  loc_lon?: number | null;
  loc_geo_status?: GeoStatus | null;
  loc_geo_detail?: string | null;
  // Migratie 0025: ontbreken ze, dan bestaan de kolommen nog niet (ongedefinieerd).
  source_detail?: string | null;
  privacy_ack_at?: string | null;
  lat?: number | null;
  lon?: number | null;
  geo_status?: GeoStatus | null;
  geo_detail?: string | null;
  geo_checked_at?: string | null;
};

type LocationRow = MapLocationRow & {
  event_id: string;
  address_key: string;
  geo_status: GeoStatus | null;
  geo_detail: string | null;
  first_published_at: string | null;
};

type StreetRow = {
  id: number;
  association_id: string;
  street: string;
  postcode: string;
  parity: Parity;
  from_number: number | null;
  to_number: number | null;
  source: "gemeente-beerse-2017" | "beheer";
  note: string | null;
  updated_at: string;
  updated_by: string | null;
};

const parseJson = <T>(text: string | null, fallback: T): T => {
  try {
    return (JSON.parse(text ?? "") as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export const logoPath = (row: AssociationRow) =>
  row.logo_key ? `/api/garageverkoop/logo/${encodeURIComponent(row.id)}?v=${encodeURIComponent(row.logo_key.split("/").pop() ?? "")}` : null;

export const toAssociation = (r: AssociationRow): Association => ({
  id: r.id,
  name: r.name,
  legalName: r.legal_name,
  enterpriseNumber: r.enterprise_number,
  prefix: r.prefix,
  color: r.color,
  logo: logoPath(r),
  contactEmail: r.contact_email,
  contactPhone: r.contact_phone,
  website: r.website,
  address: r.address,
  active: r.active === 1,
  sort: r.sort,
});

const toRule = (r: StreetRow): StreetRule => ({ id: r.id, associationId: r.association_id, street: r.street, parity: r.parity, from: r.from_number, to: r.to_number });

const toStreet = (r: StreetRow): AdminStreetRule => ({
  id: r.id,
  associationId: r.association_id,
  street: r.street,
  postcode: r.postcode,
  parity: r.parity,
  from: r.from_number,
  to: r.to_number,
  source: r.source,
  note: r.note,
  updatedAt: r.updated_at,
  updatedBy: r.updated_by,
});

export const numberingOf = (row: { numbering: string }): GarageNumbering => validNumbering(parseJson(row.numbering, null)) ?? DEFAULT_NUMBERING;

export function toEvent(row: EventRow, associations: { association_id: string; active: number }[], now = nowIso()): GarageEvent {
  return {
    id: row.id,
    year: row.year,
    title: row.title,
    eventDate: row.event_date,
    startTime: row.start_time,
    endTime: row.end_time,
    period: row.reg_opens_at && row.reg_closes_at ? { opensAt: row.reg_opens_at, closesAt: row.reg_closes_at } : null,
    mapPublishAt: row.map_publish_at,
    flyerPublishAt: row.flyer_publish_at ?? null,
    dateConfirmed: dateConfirmedOf(row),
    status: row.status,
    autoOpen: row.auto_open === 1,
    autoClose: row.auto_close === 1,
    priceText: row.price_text,
    conditions: row.conditions_text && row.conditions_version ? { text: row.conditions_text, version: row.conditions_version } : null,
    addressNotice:
      row.address_notice_text && row.address_notice_version ? { text: row.address_notice_text, version: row.address_notice_version } : null,
    texts: parseJson<GarageTexts>(row.texts, {}),
    numbering: numberingOf(row),
    confirmMail: row.confirm_mail === 1,
    mapPublishedAt: row.map_published_at,
    flyerPublishedAt: row.flyer_published_at,
    mapPublic: mapPublic(row, now),
    flyerPublic: flyerPublic(row, now),
    registration: registrationState(row, now),
    associations: associations.map((a) => ({ id: a.association_id, active: a.active === 1 })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------- Laden ----------

export const loadEvent = (db: D1Database, eventId: string) => db.prepare("SELECT * FROM garage_events WHERE id = ?1").bind(eventId).first<EventRow>();

export async function eventAssociations(db: D1Database, eventId: string) {
  const { results } = await db
    .prepare(
      `SELECT a.*, ea.active AS event_active, ea.next_number FROM garage_event_associations ea
       JOIN associations a ON a.id = ea.association_id WHERE ea.event_id = ?1 ORDER BY a.sort, a.id`,
    )
    .bind(eventId)
    .all<EventAssociationRow>();
  return results;
}

// De wijken die dit jaar echt meedoen (wijk actief én voor het evenement aangezet).
export const activeOf = (rows: EventAssociationRow[]) => rows.filter((a) => a.active === 1 && a.event_active === 1);

export async function loadRules(db: D1Database) {
  const { results } = await db.prepare("SELECT * FROM association_streets ORDER BY association_id, street, id").all<StreetRow>();
  return results.map(toRule);
}

const allAssociationIds = async (db: D1Database) =>
  (await db.prepare("SELECT id FROM associations ORDER BY sort, id").all<{ id: string }>()).results.map((r) => r.id);

// Waar de verkoop plaatsvindt: het afwijkende verkoopadres, anders het woonadres.
export const saleAddress = (r: Pick<RegistrationRow, "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">) =>
  r.sale_street && r.sale_number
    ? { street: r.sale_street, houseNumber: r.sale_number, box: r.sale_box }
    : { street: r.street, houseNumber: r.house_number, box: r.box };

// Zelfde adres = zelfde sleutel ("12 b" = "12B", "12 bus 3" = "12/3"); de bus hoort erbij.
export function locationKey(street: string, houseNumber: string, box: string | null) {
  return mapKey(street, box ? `${houseNumber} bus ${box}` : houseNumber);
}

// ---------- Invoer controleren ----------

const controlChars = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// Langere tekst met regeleinden (voorwaarden, teksten); null = ongeldig, "" = leeg.
export function cleanLong(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").trim();
  return text.length <= max && !controlChars.test(text) ? text : null;
}

const optionalText = (value: unknown, max: number): string | null | undefined => {
  if (value === undefined || value === null || value === "") return null;
  return cleanText(value, 1, max) ?? undefined;
};

const phonePattern = /^[0-9+()./ -]{6,25}$/;
const boxPattern = /^[a-z0-9 ./-]{1,10}$/i;
const categoryPattern = /^[\p{L}\p{N} '’&,.()+-]+$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export type RegistrationInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  street: string;
  houseNumber: string;
  box: string | null;
  sale: { street: string; houseNumber: string; box: string | null } | null;
  categories: string[];
  note: string | null;
  publish: boolean;
};

// Dezelfde regels voor het openbare formulier en voor handmatig toevoegen in het beheer.
export function cleanRegistration(body: Record<string, unknown>): { value: RegistrationInput; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const firstName = cleanText(body.firstName, 1, 60);
  if (!firstName) fields.firstName = "Vul je voornaam in.";
  const lastName = cleanText(body.lastName, 1, 60);
  if (!lastName) fields.lastName = "Vul je familienaam in.";
  const email = cleanEmail(body.email);
  if (!email) fields.email = "Vul een geldig e-mailadres in.";
  let phone: string | null = null;
  if (body.phone !== undefined && body.phone !== null && body.phone !== "") {
    phone = typeof body.phone === "string" && phonePattern.test(body.phone.trim()) ? body.phone.trim() : null;
    if (!phone) fields.phone = "Vul een geldig telefoonnummer in of laat het leeg.";
  }
  const street = cleanText(body.street, 2, 100);
  if (!street) fields.street = "Vul de straat in.";
  const houseNumber = cleanHouseNumber(body.houseNumber);
  if (!houseNumber) fields.houseNumber = "Vul een geldig huisnummer in.";
  const box = optionalText(body.box, 10);
  if (box === undefined || (box && !boxPattern.test(box))) fields.box = "Ongeldige bus.";
  let sale: RegistrationInput["sale"] = null;
  if (body.sale !== undefined && body.sale !== null) {
    const s = (typeof body.sale === "object" ? body.sale : {}) as Record<string, unknown>;
    const saleStreet = cleanText(s.street, 2, 100);
    const saleNumber = cleanHouseNumber(s.houseNumber);
    const saleBox = optionalText(s.box, 10);
    if (!saleStreet) fields["sale.street"] = "Vul de straat van het verkoopadres in.";
    if (!saleNumber) fields["sale.houseNumber"] = "Vul het huisnummer van het verkoopadres in.";
    if (saleBox === undefined || (saleBox && !boxPattern.test(saleBox))) fields["sale.box"] = "Ongeldige bus.";
    if (saleStreet && saleNumber) sale = { street: saleStreet, houseNumber: saleNumber, box: saleBox ?? null };
  }
  const categories: string[] = [];
  if (body.categories !== undefined && body.categories !== null) {
    if (!Array.isArray(body.categories) || body.categories.length > 8) fields.categories = "Kies hoogstens 8 categorieën.";
    else
      for (const c of body.categories) {
        const value = cleanText(c, 1, 40);
        if (!value || !categoryPattern.test(value)) fields.categories = "Een categorie bevat ongeldige tekens of is te lang.";
        else if (!categories.some((x) => x.toLowerCase() === value.toLowerCase())) categories.push(value);
      }
  }
  const note = optionalText(body.note, 500);
  if (note === undefined) fields.note = "De opmerking is te lang (hoogstens 500 tekens).";
  if (typeof body.publish !== "boolean") fields.publish = "Kies of je adres op de kaart mag.";
  return {
    value: {
      firstName: firstName ?? "",
      lastName: lastName ?? "",
      email: email ?? "",
      phone,
      street: street ?? "",
      houseNumber: houseNumber ?? "",
      box: box ?? null,
      sale,
      categories,
      note: note ?? null,
      publish: body.publish === true,
    },
    fields,
  };
}

// Nieuwe inschrijving in één statement: volgnummer = hoogste + 1 binnen het jaar (nooit hergebruikt: er wordt niets
// verwijderd, alleen geannuleerd). RETURNING id, reference.
export function insertRegistration(
  db: D1Database,
  event: EventRow,
  input: RegistrationInput,
  extra: {
    submissionId: string | null;
    associationId: string | null;
    status: GarageStatus;
    conditionsVersion: string | null;
    addressNoticeVersion: string | null;
    source: GarageSource;
    internalNote?: string | null;
  },
) {
  const now = nowIso();
  const prefix = `GV${String(event.year % 100).padStart(2, "0")}-`;
  return db
    .prepare(
      `INSERT INTO garage_registrations (event_id, submission_id, seq, reference, first_name, last_name, email, phone,
         association_id, street, house_number, box, sale_street, sale_number, sale_box, categories, participant_note,
         internal_note, status, publish, conditions_ack_at, conditions_version, address_notice_ack_at, address_notice_version,
         source, created_at, updated_at)
       SELECT ?1, ?2, n, ?3 || printf('%04d', n), ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19,
         CASE WHEN ?20 IS NULL THEN NULL ELSE ?23 END, ?20, CASE WHEN ?21 IS NULL THEN NULL ELSE ?23 END, ?21, ?22, ?23, ?23
       FROM (SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM garage_registrations WHERE event_id = ?1)
       RETURNING id, reference`,
    )
    .bind(
      event.id,
      extra.submissionId,
      prefix,
      input.firstName,
      input.lastName,
      input.email,
      input.phone,
      extra.associationId,
      input.street,
      input.houseNumber,
      input.box,
      input.sale?.street ?? null,
      input.sale?.houseNumber ?? null,
      input.sale?.box ?? null,
      JSON.stringify(input.categories),
      input.note,
      extra.internalNote ?? null,
      extra.status,
      input.publish ? 1 : 0,
      extra.conditionsVersion,
      extra.addressNoticeVersion,
      extra.source,
      now,
    );
}

// ---------- Locaties en stabiele nummering ----------

// Geeft de inschrijving haar locatie (verkoopadres), en maakt die zo nodig aan met het volgende vrije nummer van de wijk.
// Een nummer wordt nooit hergebruikt: next_number stijgt alleen (ook als een locatie later niemand meer heeft).
// Hetzelfde adres = dezelfde locatie, ook voor meerdere verkopers. null = op dit adres bestaat al een locatie van een
// andere wijk (dan eerst de wijk gelijkzetten).
export async function ensureLocation(db: D1Database, event: EventRow, registrationId: number) {
  const reg = await db.prepare("SELECT * FROM garage_registrations WHERE id = ?1").bind(registrationId).first<RegistrationRow>();
  if (!reg?.association_id) return null;
  const sale = saleAddress(reg);
  const parsed = parseHouseNumber(sale.houseNumber);
  const box = sale.box ?? parsed.box;
  const key = locationKey(sale.street, parsed.number, box);
  const numbering = numberingOf(event);
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO garage_locations (event_id, association_id, street, house_number, box, address_key, seq, label, created_at, updated_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ea.next_number,
           replace(replace(?7, '{prefix}', a.prefix), '{nr}', printf('%0' || ?8 || 'd', ea.next_number)), ?9, ?9
         FROM garage_event_associations ea JOIN associations a ON a.id = ea.association_id
         WHERE ea.event_id = ?1 AND ea.association_id = ?2
         ON CONFLICT DO NOTHING`,
      )
      .bind(event.id, reg.association_id, sale.street, parsed.number, box, key, numbering.pattern, numbering.digits, now),
    db
      .prepare(
        `UPDATE garage_event_associations SET next_number = MAX(next_number,
           (SELECT COALESCE(MAX(seq), 0) + 1 FROM garage_locations WHERE event_id = ?1 AND association_id = ?2))
         WHERE event_id = ?1 AND association_id = ?2`,
      )
      .bind(event.id, reg.association_id),
    db
      .prepare(
        `UPDATE garage_registrations SET location_id =
           (SELECT id FROM garage_locations WHERE event_id = ?1 AND address_key = ?2 AND association_id = ?3), updated_at = ?5
         WHERE id = ?4`,
      )
      .bind(event.id, key, reg.association_id, registrationId, now),
  ]);
  // De positie van de inschrijving (verkoopadres, migratie 0025) gaat mee naar de locatie als die er zelf nog geen heeft.
  if (typeof reg.lat === "number" && typeof reg.lon === "number" && (reg.geo_status === "gevonden" || reg.geo_status === "handmatig"))
    await db
      .prepare(
        `UPDATE garage_locations SET lat = ?2, lon = ?3, geo_status = ?4, geo_detail = ?5, updated_at = ?6
         WHERE id = (SELECT location_id FROM garage_registrations WHERE id = ?1) AND lat IS NULL`,
      )
      .bind(registrationId, reg.lat, reg.lon, reg.geo_status, reg.geo_detail ?? null, now)
      .run();
  return db
    .prepare("SELECT l.id, l.label FROM garage_registrations r JOIN garage_locations l ON l.id = r.location_id WHERE r.id = ?1")
    .bind(registrationId)
    .first<{ id: number; label: string }>();
}

// SQL-versie van registrationVisible() (src/garage/regels.ts), voor first_published_at.
const VISIBLE_SQL = `r.status IN ('goedgekeurd', 'bevestigd') AND r.publish = 1 AND r.address_notice_ack_at IS NOT NULL
  AND r.publication_withdrawn_at IS NULL AND r.erased_at IS NULL`;

// Noteert wanneer een locatie voor het eerst op de openbare kaart kwam.
export async function markPublished(db: D1Database, event: EventRow) {
  if (!mapPublic(event)) return;
  await db
    .prepare(
      `UPDATE garage_locations SET first_published_at = ?2 WHERE event_id = ?1 AND first_published_at IS NULL
       AND association_id IN (SELECT ea.association_id FROM garage_event_associations ea JOIN associations a ON a.id = ea.association_id
         WHERE ea.event_id = ?1 AND ea.active = 1 AND a.active = 1)
       AND id IN (SELECT r.location_id FROM garage_registrations r WHERE r.event_id = ?1 AND ${VISIBLE_SQL})`,
    )
    .bind(event.id, nowIso())
    .run();
}

// Wat er op de openbare kaart staat (ook gebruikt door server/garage-publiek.ts en het dashboard).
// preview = wat er op de kaart zou staan als ze openbaar was (voorvertoning van de flyer in het beheer); zelfde regels.
export async function publicLocations(db: D1Database, event: EventRow, preview = false) {
  const [associations, locations, registrations] = await db.batch([
    db
      .prepare(
        `SELECT a.id, a.name, a.color, a.sort FROM garage_event_associations ea JOIN associations a ON a.id = ea.association_id
         WHERE ea.event_id = ?1 AND ea.active = 1 AND a.active = 1`,
      )
      .bind(event.id),
    db.prepare("SELECT id, association_id, label, seq, street, house_number, box, lat, lon FROM garage_locations WHERE event_id = ?1").bind(event.id),
    db
      .prepare(
        `SELECT location_id, status, publish, address_notice_ack_at, publication_withdrawn_at, erased_at, categories
         FROM garage_registrations WHERE event_id = ?1 AND location_id IS NOT NULL`,
      )
      .bind(event.id),
  ]);
  return publicMap(
    preview || mapPublic(event),
    associations.results as MapAssociation[],
    locations.results as MapLocationRow[],
    registrations.results as VisibilityRow[],
  );
}

// ---------- Weergave van een inschrijving ----------

const REGISTRATION_SQL = `SELECT r.*, l.label AS location_label, l.lat AS loc_lat, l.lon AS loc_lon, l.geo_status AS loc_geo_status,
  l.geo_detail AS loc_geo_detail FROM garage_registrations r LEFT JOIN garage_locations l ON l.id = r.location_id`;

// Ontbrekende tabel of kolom (een database zonder migratie 0021 of 0025): dan geldt het gedrag van vroeger.
const noColumn = (error: unknown) => /no such (column|table)/i.test(errorMessage(error));

function toRegistration(
  r: RegistrationRow,
  rules: StreetRule[],
  active: string[],
  extra: { duplicates?: string[]; mail?: GarageMailStatus | null } = {},
): GarageRegistration {
  const sale = saleAddress(r);
  // Eén positie per verkoopadres: heeft de inschrijving een locatie met een (opgezochte) positie, dan geldt die.
  const viaLocation = r.location_id !== null && (r.loc_geo_status ?? null) !== null;
  const geo: GarageGeo = viaLocation
    ? { status: r.loc_geo_status ?? null, lat: r.loc_lat ?? null, lon: r.loc_lon ?? null, detail: r.loc_geo_detail ?? null, checkedAt: null }
    : { status: r.geo_status ?? null, lat: r.lat ?? null, lon: r.lon ?? null, detail: r.geo_detail ?? null, checkedAt: r.geo_checked_at ?? null };
  return {
    id: r.id,
    eventId: r.event_id,
    reference: r.reference,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    phone: r.phone,
    associationId: r.association_id,
    street: r.street,
    houseNumber: r.house_number,
    box: r.box,
    sale: r.sale_street && r.sale_number ? { street: r.sale_street, houseNumber: r.sale_number, box: r.sale_box } : null,
    categories: parseCategories(r.categories),
    participantNote: r.participant_note,
    internalNote: r.internal_note,
    status: r.status,
    publish: r.publish === 1,
    conditionsAck: r.conditions_ack_at && r.conditions_version ? { version: r.conditions_version, at: r.conditions_ack_at } : null,
    addressNoticeAck:
      r.address_notice_ack_at && r.address_notice_version ? { version: r.address_notice_version, at: r.address_notice_ack_at } : null,
    publicationWithdrawnAt: r.publication_withdrawn_at,
    source: r.source,
    sourceDetail: r.source_detail ?? null,
    privacyAckAt: r.privacy_ack_at ?? null,
    location: r.location_id && r.location_label ? { id: r.location_id, label: r.location_label } : null,
    // Een onbekend huisnummer (het adressenregister kent het niet) gaat voor op de uitleg uit de wijkindeling.
    associationReason: r.association_id ? null : geo.detail === GEO_NOT_FOUND ? GEO_NOT_FOUND : assignAssociation(rules, sale.street, sale.houseNumber, active).reason,
    geo,
    duplicates: extra.duplicates ?? [],
    mail: extra.mail ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    cancelledAt: r.cancelled_at,
    erasedAt: r.erased_at,
  };
}

// Sleutel van het VERKOOPadres (zelfde regel als bij de locaties): zelfde sleutel = zelfde adres.
export function saleKeyOf(r: Pick<RegistrationRow, "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">) {
  const sale = saleAddress(r);
  const parsed = parseHouseNumber(sale.houseNumber);
  return locationKey(sale.street, parsed.number, sale.box ?? parsed.box);
}

// Per inschrijving de nummers van de ANDERE niet-geannuleerde inschrijvingen op hetzelfde verkoopadres, alleen onder de
// inschrijvingen die deze gebruiker mag lezen. Een signaal voor het bestuur; er wordt nooit iets verwijderd of samengevoegd.
export function duplicateMap(rows: Pick<RegistrationRow, "id" | "reference" | "status" | "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">[]) {
  const byKey = new Map<string, { id: number; reference: string }[]>();
  for (const r of rows) {
    if (r.status === "geannuleerd") continue;
    const key = saleKeyOf(r);
    byKey.set(key, [...(byKey.get(key) ?? []), { id: r.id, reference: r.reference }]);
  }
  const result = new Map<number, string[]>();
  for (const group of byKey.values())
    if (group.length > 1) for (const r of group) result.set(r.id, group.filter((o) => o.id !== r.id).map((o) => o.reference));
  return result;
}

// Status van de bevestigingsmail per inschrijving uit de BESTAANDE mailtabellen (server/communicatie.ts schrijft ze):
// de automatische ontvangstbevestiging (comm_garage_confirmations → comm_recipients via send_id en het genormaliseerde
// e-mailadres) en, als de kolom comm_recipients.registration_id bestaat (migratie van een andere stroom), de laatste mail
// aan die inschrijving. Null-veilig: ontbreekt een tabel of kolom, dan is er geen status en toont het beheer "—".
export async function mailStatuses(db: D1Database, eventId: string): Promise<Map<number, GarageMailStatus>> {
  const out = new Map<number, GarageMailStatus>();
  try {
    const { results } = await db
      .prepare(
        `SELECT c.registration_id AS id, c.send_id AS send_id, rec.status AS status, rec.accepted_at AS at, rec.reason AS reason
         FROM comm_garage_confirmations c JOIN garage_registrations r ON r.id = c.registration_id
         LEFT JOIN comm_recipients rec ON rec.send_id = c.send_id AND rec.email = lower(trim(r.email))
         WHERE r.event_id = ?1`,
      )
      .bind(eventId)
      .all<{ id: number; send_id: number | null; status: GarageMailStatus["state"] | null; at: string | null; reason: string | null }>();
    for (const row of results) {
      if (row.send_id === null) out.set(row.id, { state: "geen", at: null, reason: null });
      else if (row.status) out.set(row.id, { state: row.status, at: row.at, reason: row.reason });
    }
  } catch (error) {
    if (!noColumn(error)) throw error;
  }
  try {
    const { results } = await db
      .prepare(
        `SELECT rec.registration_id AS id, rec.status AS status, rec.accepted_at AS at, rec.reason AS reason
         FROM comm_recipients rec JOIN garage_registrations r ON r.id = rec.registration_id WHERE r.event_id = ?1 ORDER BY rec.id`,
      )
      .bind(eventId)
      .all<{ id: number; status: GarageMailStatus["state"]; at: string | null; reason: string | null }>();
    for (const row of results) out.set(row.id, { state: row.status, at: row.at, reason: row.reason });
  } catch (error) {
    if (!noColumn(error)) throw error;
  }
  return out;
}

// De inschrijvingen met alles wat het beheer erbij toont (signaal "zelfde verkoopadres", status van de bevestigingsmail).
// Het signaal telt alleen inschrijvingen die deze gebruiker mag lezen.
async function toRegistrations(db: D1Database, event: EventRow, actor: Actor, rows: RegistrationRow[]) {
  const [rules, associations, all, readable, mails] = await Promise.all([
    loadRules(db),
    eventAssociations(db, event.id),
    allAssociationIds(db),
    db
      .prepare(
        `SELECT id, reference, status, association_id, street, house_number, box, sale_street, sale_number, sale_box
         FROM garage_registrations WHERE event_id = ?1 AND erased_at IS NULL`,
      )
      .bind(event.id)
      .all<Pick<RegistrationRow, "id" | "reference" | "status" | "association_id" | "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">>(),
    mailStatuses(db, event.id),
  ]);
  const active = activeOf(associations).map((a) => a.id);
  const duplicates = duplicateMap(readable.results.filter((r) => mayRead(actor, all, r.association_id)));
  return rows.map((r) => toRegistration(r, rules, active, { duplicates: duplicates.get(r.id) ?? [], mail: mails.get(r.id) ?? null }));
}

// Mag deze gebruiker de persoonsgegevens van deze inschrijving zien?
const mayRead = (actor: Actor, all: string[], associationId: string | null) =>
  associationId === null ? seesUnassigned(actor) : personalScope(actor, all).includes(associationId);
// Mag hij ze wijzigen? Een inschrijving zonder wijk: hoofdbeheerder, of wie alle wijken ziet (alleen om de eigen wijk te kiezen).
const mayEdit = (actor: Actor, associationId: string | null) =>
  associationId === null ? seesUnassigned(actor) : canEditIn(actor, associationId);

async function registrationResponse(db: D1Database, event: EventRow, id: number, actor: Actor) {
  const row = await db.prepare(`${REGISTRATION_SQL} WHERE r.id = ?1`).bind(id).first<RegistrationRow>();
  return row ? (await toRegistrations(db, event, actor, [row]))[0] : null;
}

// ---------- Evenementen ----------

async function eventsOverview(db: D1Database, actor: Actor) {
  const [events, links] = await db.batch([
    db.prepare("SELECT * FROM garage_events ORDER BY year DESC"),
    db.prepare("SELECT event_id, association_id, active FROM garage_event_associations ORDER BY association_id"),
  ]);
  const all = links.results as { event_id: string; association_id: string; active: number }[];
  return (events.results as EventRow[])
    .filter((e) => canSeeEvent(actor, e.id))
    .map((e) => toEvent(e, all.filter((l) => l.event_id === e.id)));
}

async function eventResponse(db: D1Database, eventId: string) {
  const row = await loadEvent(db, eventId);
  if (!row) return null;
  const { results } = await db
    .prepare("SELECT association_id, active FROM garage_event_associations WHERE event_id = ?1 ORDER BY association_id")
    .bind(eventId)
    .all<{ association_id: string; active: number }>();
  return toEvent(row, results);
}

// Nieuw jaar: kopieert instellingen, teksten, nummering en wijken van het meest recente jaar ervoor; nooit
// inschrijvingen of locaties, nooit datums (die horen bij één jaar). Start altijd als concept, bevestigingsmail uit.
async function createEvent(request: Request, db: D1Database, actor: Actor) {
  const body = (await readJson(request)) ?? {};
  const year = body.jaar;
  if (!validYear(year)) return invalid({ jaar: "Vul een jaartal tussen 2020 en 2100 in." });
  // Optioneel meteen een voorlopige datum (nooit bevestigd: dat blijft een aparte handeling van de hoofdbeheerder).
  const eventDate = body.eventDate === undefined || body.eventDate === null || body.eventDate === "" ? null : body.eventDate;
  if (eventDate !== null && (!validDate(eventDate) || !eventDate.startsWith(`${year}-`)))
    return invalid({ eventDate: `Vul een geldige datum in ${year} in (JJJJ-MM-DD), of laat ze leeg.` });
  const id = eventIdOf(year);
  if (await loadEvent(db, id)) return fail(409, "DUBBEL", `Garageverkoop ${year} bestaat al.`);
  const previous = await db.prepare("SELECT * FROM garage_events WHERE year < ?1 ORDER BY year DESC LIMIT 1").bind(year).first<EventRow>();
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO garage_events (id, year, title, start_time, end_time, auto_open, auto_close, price_text, conditions_text,
           conditions_version, address_notice_text, address_notice_version, texts, numbering, confirm_mail, created_at, updated_at, event_date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?15, ?16)`,
      )
      .bind(
        id,
        year,
        previous ? previous.title.replace(String(previous.year), String(year)) : `Garageverkoop ${year}`,
        previous?.start_time ?? null,
        previous?.end_time ?? null,
        previous?.auto_open ?? 1,
        previous?.auto_close ?? 1,
        previous?.price_text ?? null,
        // Zonder vorig jaar: het standaardreglement (src/garage/teksten.ts) als concept; aan te passen in Instellingen.
        previous?.conditions_text ?? DEFAULT_CONDITIONS,
        previous?.conditions_text ? previous.conditions_version : now,
        previous?.address_notice_text ?? null,
        previous?.address_notice_version ?? null,
        previous?.texts ?? "{}",
        previous?.numbering ?? JSON.stringify(DEFAULT_NUMBERING),
        now,
        eventDate,
      ),
    previous
      ? db
          .prepare(
            `INSERT INTO garage_event_associations (event_id, association_id, active)
             SELECT ?1, association_id, active FROM garage_event_associations WHERE event_id = ?2`,
          )
          .bind(id, previous.id)
      : db.prepare("INSERT INTO garage_event_associations (event_id, association_id, active) SELECT ?1, id, 1 FROM associations WHERE active = 1").bind(id),
    auditStatement(db, actor, "jaar aangemaakt", id, id),
  ];
  await db.batch(statements);
  return json(await eventResponse(db, id), 201);
}

const EVENT_STATUSES: GarageEventStatus[] = ["concept", "gepland", "afgesloten"];
const TEXT_KEYS = ["bezoekersinfo", "verkopersinfo", "praktisch", "contact", "sponsors"] as const;

function validDate(text: unknown): text is string {
  if (typeof text !== "string" || !datePattern.test(text)) return false;
  const date = new Date(`${text}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

async function updateEvent(request: Request, db: D1Database, actor: Actor, event: EventRow) {
  const body = (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  const next: EventRow = { ...event };
  const now = nowIso();
  if (body.title !== undefined) {
    const value = cleanText(body.title, 2, 120);
    if (value) next.title = value;
    else fields.title = "Vul een titel in (2 tot 120 tekens).";
  }
  if (body.eventDate !== undefined) {
    if (body.eventDate === null || body.eventDate === "") next.event_date = null;
    else if (validDate(body.eventDate)) next.event_date = body.eventDate;
    else fields.eventDate = "Vul een geldige datum in (JJJJ-MM-DD).";
  }
  for (const [key, column] of [["startTime", "start_time"], ["endTime", "end_time"]] as const) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === "") next[column] = null;
    else if (typeof body[key] === "string" && timePattern.test(body[key] as string)) next[column] = body[key] as string;
    else fields[key] = "Vul een uur in (UU:MM).";
  }
  if (next.start_time && next.end_time && next.start_time >= next.end_time) fields.endTime = "Het einduur moet na het beginuur liggen.";
  if (body.period !== undefined) {
    if (body.period === null) {
      next.reg_opens_at = null;
      next.reg_closes_at = null;
    } else {
      const p = (typeof body.period === "object" ? body.period : {}) as Record<string, unknown>;
      const opens = fromBrusselsInput(p.opensAt);
      const closes = fromBrusselsInput(p.closesAt);
      if (opens && closes && opens < closes) {
        next.reg_opens_at = opens;
        next.reg_closes_at = closes;
      } else fields.period = "Vul een geldig begin en einde in (Belgische tijd). Het einde moet na het begin liggen.";
    }
  }
  if (body.mapPublishAt !== undefined) {
    if (body.mapPublishAt === null || body.mapPublishAt === "") next.map_publish_at = null;
    else {
      const at = fromBrusselsInput(body.mapPublishAt);
      if (at) next.map_publish_at = at;
      else fields.mapPublishAt = "Vul een geldig moment in (Belgische tijd).";
    }
  }
  // Flyer: eigen publicatiemoment naast de kaart (migratie 0025).
  const hasColumns = event.date_confirmed !== undefined;
  if (body.flyerPublishAt !== undefined) {
    if (body.flyerPublishAt === null || body.flyerPublishAt === "") next.flyer_publish_at = null;
    else {
      const at = fromBrusselsInput(body.flyerPublishAt);
      if (at) next.flyer_publish_at = at;
      else fields.flyerPublishAt = "Vul een geldig moment in (Belgische tijd).";
    }
  }
  // Datum bevestigen: alleen een hoofdbeheerder (deze route is al alleen voor hem), en alleen met een datum. Wijzigt de datum van
  // een bevestigde datum, dan vervalt de bevestiging tenzij ze in dezelfde aanvraag opnieuw gegeven wordt.
  if (body.dateConfirmed !== undefined) {
    if (typeof body.dateConfirmed !== "boolean") fields.dateConfirmed = "Ongeldige waarde.";
    else next.date_confirmed = body.dateConfirmed ? 1 : 0;
  } else if (next.event_date !== event.event_date && event.date_confirmed === 1) next.date_confirmed = 0;
  if (next.date_confirmed === 1 && !next.event_date) fields.dateConfirmed = "Vul eerst de datum in; een datum die er niet is, kan je niet bevestigen.";
  if ((body.dateConfirmed !== undefined || body.flyerPublishAt !== undefined) && !hasColumns)
    return fail(503, "NIET_GECONFIGUREERD", "Datum bevestigen en de flyerplanning vragen de databasemigratie 0025; die is nog niet toegepast.");
  if (body.status !== undefined) {
    if (typeof body.status === "string" && (EVENT_STATUSES as string[]).includes(body.status)) next.status = body.status as GarageEventStatus;
    else fields.status = "Ongeldige status.";
  }
  // Een jaar kan pas "gepland" (= openbaar) zijn met een bevestigde datum: een voorlopige datum wordt nooit als definitief gepubliceerd.
  if (next.status === "gepland" && !dateConfirmedOf(next))
    fields.status = next.date_confirmed === 0 && event.date_confirmed === 1
      ? "De datum is gewijzigd en dus niet meer bevestigd. Bevestig de nieuwe datum, of zet het jaar op concept."
      : "De datum is nog niet bevestigd. Bevestig eerst de datum (alleen een hoofdbeheerder); zolang ze voorlopig is, kan het jaar niet op gepland (openbaar).";
  for (const [key, column] of [["autoOpen", "auto_open"], ["autoClose", "auto_close"]] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] === "boolean") next[column] = body[key] ? 1 : 0;
    else fields[key] = "Ongeldige waarde.";
  }
  // Bevestigingsmail bij inschrijven: standaard uit; alleen een hoofdbeheerder kan hem (na toestemming van Gert) aanzetten.
  if (body.confirmMail !== undefined) {
    if (typeof body.confirmMail === "boolean") next.confirm_mail = body.confirmMail ? 1 : 0;
    else fields.confirmMail = "Ongeldige waarde.";
  }
  if (body.priceText !== undefined) {
    const value = body.priceText === null ? "" : cleanLong(body.priceText, 500);
    if (value === null) fields.priceText = "Hoogstens 500 tekens.";
    else next.price_text = value || null;
  }
  // Voorwaarden en adresmelding: een gewijzigde tekst krijgt een nieuwe versie (tijdstip), tenzij er een versie meekomt.
  for (const [textKey, versionKey, textColumn, versionColumn] of [
    ["conditionsText", "conditionsVersion", "conditions_text", "conditions_version"],
    ["addressNoticeText", "addressNoticeVersion", "address_notice_text", "address_notice_version"],
  ] as const) {
    if (body[textKey] === undefined) continue;
    const value = body[textKey] === null ? "" : cleanLong(body[textKey], 10_000);
    if (value === null) {
      fields[textKey] = "Hoogstens 10000 tekens, zonder stuurtekens.";
      continue;
    }
    const given = body[versionKey];
    if (given !== undefined && (typeof given !== "string" || !/^[\w.:-]{1,40}$/.test(given))) {
      fields[versionKey] = "Ongeldige versie.";
      continue;
    }
    if (!value) {
      next[textColumn] = null;
      next[versionColumn] = null;
    } else if (value !== event[textColumn] || given !== undefined) {
      next[textColumn] = value;
      next[versionColumn] = typeof given === "string" ? given : now;
    }
  }
  if (body.texts !== undefined) {
    const texts = parseJson<GarageTexts>(event.texts, {});
    if (!body.texts || typeof body.texts !== "object" || Array.isArray(body.texts)) fields.texts = "Ongeldige teksten.";
    else
      for (const [key, value] of Object.entries(body.texts as Record<string, unknown>)) {
        if (!(TEXT_KEYS as readonly string[]).includes(key)) {
          fields[`texts.${key}`] = "Onbekende tekst.";
          continue;
        }
        const clean = value === null ? "" : cleanLong(value, 5000);
        if (clean === null) fields[`texts.${key}`] = "Hoogstens 5000 tekens.";
        else if (clean) texts[key as (typeof TEXT_KEYS)[number]] = clean;
        else delete texts[key as (typeof TEXT_KEYS)[number]];
      }
    next.texts = JSON.stringify(texts);
  }
  if (body.numbering !== undefined) {
    const numbering = validNumbering(body.numbering);
    if (!numbering) fields.numbering = "Het patroon moet {nr} bevatten; 1 tot 6 cijfers.";
    else {
      next.numbering = JSON.stringify(numbering);
      const used = await db.prepare("SELECT COUNT(*) AS n FROM garage_locations WHERE event_id = ?1").bind(event.id).first<{ n: number }>();
      if (used?.n && next.numbering !== JSON.stringify(numberingOf(event)))
        fields.numbering = "Er zijn al locatienummers uitgegeven; de nummering kan niet meer wijzigen.";
    }
  }
  const statements: D1PreparedStatement[] = [];
  if (body.associations !== undefined) {
    const known = new Set(await allAssociationIds(db));
    if (!body.associations || typeof body.associations !== "object" || Array.isArray(body.associations)) fields.associations = "Ongeldige wijken.";
    else
      for (const [id, on] of Object.entries(body.associations as Record<string, unknown>)) {
        if (!known.has(id) || typeof on !== "boolean") {
          fields.associations = "Ongeldige wijken.";
          continue;
        }
        statements.push(
          db
            .prepare(
              `INSERT INTO garage_event_associations (event_id, association_id, active) VALUES (?1, ?2, ?3)
               ON CONFLICT (event_id, association_id) DO UPDATE SET active = excluded.active`,
            )
            .bind(event.id, id, on ? 1 : 0),
        );
      }
  }
  if (Object.keys(fields).length) return invalid(fields);
  statements.unshift(
    db
      .prepare(
        `UPDATE garage_events SET title = ?2, event_date = ?3, start_time = ?4, end_time = ?5, reg_opens_at = ?6, reg_closes_at = ?7,
           map_publish_at = ?8, status = ?9, auto_open = ?10, auto_close = ?11, price_text = ?12, conditions_text = ?13,
           conditions_version = ?14, address_notice_text = ?15, address_notice_version = ?16, texts = ?17, numbering = ?18,
           updated_at = ?19, confirm_mail = ?20 WHERE id = ?1`,
      )
      .bind(
        event.id,
        next.title,
        next.event_date,
        next.start_time,
        next.end_time,
        next.reg_opens_at,
        next.reg_closes_at,
        next.map_publish_at,
        next.status,
        next.auto_open,
        next.auto_close,
        next.price_text,
        next.conditions_text,
        next.conditions_version,
        next.address_notice_text,
        next.address_notice_version,
        next.texts,
        next.numbering,
        now,
        next.confirm_mail,
      ),
  );
  if (hasColumns && (next.date_confirmed !== event.date_confirmed || next.flyer_publish_at !== (event.flyer_publish_at ?? null)))
    statements.push(
      db.prepare("UPDATE garage_events SET date_confirmed = ?2, flyer_publish_at = ?3 WHERE id = ?1").bind(event.id, next.date_confirmed ?? 0, next.flyer_publish_at ?? null),
      auditStatement(db, actor, next.date_confirmed !== event.date_confirmed ? (next.date_confirmed === 1 ? "datum bevestigd" : "datum niet meer bevestigd") : "flyerplanning gewijzigd", event.id, event.id),
    );
  statements.push(auditStatement(db, actor, "jaar gewijzigd", event.id, event.id));
  await db.batch(statements);
  await markPublished(db, (await loadEvent(db, event.id))!);
  return json(await eventResponse(db, event.id));
}

// Kaart of flyer (on)gepubliceerd. Kaart uit = ook het geplande publicatiemoment weg.
async function publish(request: Request, db: D1Database, actor: Actor, event: EventRow, what: "kaart" | "flyer") {
  const body = (await readJson(request)) ?? {};
  if (typeof body.published !== "boolean") return invalid({ published: "Ongeldige waarde." });
  if (what === "flyer" && body.published && isDraft(event))
    return fail(409, "VERBODEN", "De flyer kan pas gepubliceerd worden als het jaar gepland is en de datum bevestigd is.");
  const now = nowIso();
  const statement =
    what === "kaart"
      ? body.published
        ? db.prepare("UPDATE garage_events SET map_published_at = COALESCE(map_published_at, ?2), updated_at = ?2 WHERE id = ?1")
        : db.prepare("UPDATE garage_events SET map_published_at = NULL, map_publish_at = NULL, updated_at = ?2 WHERE id = ?1")
      : body.published
        ? db.prepare("UPDATE garage_events SET flyer_published_at = COALESCE(flyer_published_at, ?2), updated_at = ?2 WHERE id = ?1")
        : db.prepare("UPDATE garage_events SET flyer_published_at = NULL, updated_at = ?2 WHERE id = ?1");
  // Flyer uit = ook het geplande publicatiemoment weg (zoals bij de kaart); alleen als de kolom bestaat (migratie 0025).
  const clearPlan = what === "flyer" && !body.published && event.date_confirmed !== undefined;
  await db.batch([
    statement.bind(event.id, now),
    ...(clearPlan ? [db.prepare("UPDATE garage_events SET flyer_publish_at = NULL WHERE id = ?1").bind(event.id)] : []),
    auditStatement(db, actor, `${what} ${body.published ? "gepubliceerd" : "offline gehaald"}`, event.id, event.id),
  ]);
  await markPublished(db, (await loadEvent(db, event.id))!);
  return json(await eventResponse(db, event.id));
}

// ---------- Dashboard (tellingen, nooit namen) ----------

async function dashboard(db: D1Database, event: EventRow): Promise<GarageDashboard> {
  await markPublished(db, event);
  const associations = await eventAssociations(db, event.id);
  const [counts, locations, visible] = await db.batch([
    db
      .prepare("SELECT association_id, status, COUNT(*) AS n FROM garage_registrations WHERE event_id = ?1 GROUP BY association_id, status")
      .bind(event.id),
    db.prepare("SELECT id, association_id, label, lat, street FROM garage_locations WHERE event_id = ?1").bind(event.id),
    db
      .prepare(
        `SELECT association_id, SUM(publish = 0) AS not_public, SUM(publication_withdrawn_at IS NOT NULL) AS withdrawn
         FROM garage_registrations WHERE event_id = ?1 AND status <> 'geannuleerd' GROUP BY association_id`,
      )
      .bind(event.id),
  ]);
  const countRows = counts.results as { association_id: string | null; status: GarageStatus; n: number }[];
  const locationRows = locations.results as { id: number; association_id: string; label: string; lat: number | null; street: string }[];
  const visibleRows = visible.results as { association_id: string | null; not_public: number; withdrawn: number }[];
  const shown = new Set((await publicLocations(db, event)).map((l) => l.label));
  // Status van de laatste mail per inschrijving (dezelfde bron als het overzicht van de inschrijvingen), geteld per wijk.
  const [mails, owners] = await Promise.all([
    mailStatuses(db, event.id),
    db.prepare("SELECT id, association_id FROM garage_registrations WHERE event_id = ?1").bind(event.id).all<{ id: number; association_id: string | null }>(),
  ]);
  const mailOf = (associationId: string) => {
    const m = { sent: 0, waiting: 0, failed: 0, uncertain: 0 };
    for (const r of owners.results) {
      if (r.association_id !== associationId) continue;
      const state = mails.get(r.id)?.state;
      if (state === "aanvaard") m.sent++;
      else if (state === "wachtend" || state === "in_verwerking") m.waiting++;
      else if (state === "mislukt") m.failed++;
      else if (state === "onzeker") m.uncertain++;
    }
    return m;
  };
  return {
    eventId: event.id,
    associations: associations.map((a) => {
      const byStatus = Object.fromEntries(GARAGE_STATUSES.map((s) => [s, 0])) as Record<GarageStatus, number>;
      for (const c of countRows) if (c.association_id === a.id) byStatus[c.status] = c.n;
      const own = locationRows.filter((l) => l.association_id === a.id);
      const flags = visibleRows.find((v) => v.association_id === a.id);
      return {
        id: a.id,
        name: a.name,
        active: a.active === 1 && a.event_active === 1,
        byStatus,
        locations: own.length,
        publicLocations: own.filter((l) => shown.has(l.label)).length,
        withoutPosition: own.filter((l) => l.lat === null && l.street !== ERASED_TEXT).length,
        notPublic: flags?.not_public ?? 0,
        withdrawn: flags?.withdrawn ?? 0,
        mail: mailOf(a.id),
      };
    }),
    unassigned: countRows.filter((c) => c.association_id === null && c.status !== "geannuleerd").reduce((s, c) => s + c.n, 0),
    total: countRows.reduce((s, c) => s + c.n, 0),
  };
}

// ---------- Inschrijvingen ----------

async function listRegistrations(db: D1Database, actor: Actor, event: EventRow, url: URL) {
  const all = await allAssociationIds(db);
  let scope = personalScope(actor, all);
  let unassigned = seesUnassigned(actor);
  const wijk = url.searchParams.get("wijk");
  if (wijk === "geen") scope = [];
  else if (wijk) {
    if (!scope.includes(wijk)) return DENIED();
    scope = [wijk];
    unassigned = false;
  }
  if (!scope.length && !unassigned) return DENIED();
  const status = url.searchParams.get("status");
  if (status && !(GARAGE_STATUSES as string[]).includes(status)) return invalid({ status: "Ongeldige status." });
  const { results } = await db
    .prepare(
      `${REGISTRATION_SQL} WHERE r.event_id = ?1 AND (r.association_id IN (SELECT value FROM json_each(?2)) OR (?3 = 1 AND r.association_id IS NULL))
       AND (?4 IS NULL OR r.status = ?4) ORDER BY r.seq DESC`,
    )
    .bind(event.id, JSON.stringify(scope), unassigned ? 1 : 0, status)
    .all<RegistrationRow>();
  return json(await toRegistrations(db, event, actor, results));
}

async function addRegistration(request: Request, db: D1Database, actor: Actor, event: EventRow) {
  if (actor.role === "alleen_lezen") return DENIED();
  const body = (await readJson(request)) ?? {};
  const { value, fields } = cleanRegistration(body);
  const active = activeOf(await eventAssociations(db, event.id)).map((a) => a.id);
  const sale = value.sale ?? { street: value.street, houseNumber: value.houseNumber };
  const auto = assignAssociation(await loadRules(db), sale.street, sale.houseNumber, active);
  let associationId: string | null = auto.associationId;
  // Een wijkbeheerder die een adres buiten de wijkindeling toevoegt, kiest daarmee zelf de eigen wijk; de inschrijving
  // blijft dan "Te controleren" tot de hoofdbeheerder het adres nakijkt (het systeem gokt geen wijk).
  let review = false;
  if (body.associationId !== undefined && body.associationId !== null) {
    if (typeof body.associationId !== "string" || !active.includes(body.associationId)) fields.associationId = "Deze wijk doet dit jaar niet mee.";
    else {
      if (!isMain(actor) && auto.associationId === null) review = true;
      associationId = body.associationId;
    }
  } else if (!associationId && !isMain(actor)) {
    associationId = actor.associationId;
    review = true;
  }
  if (!isMain(actor) && auto.associationId && auto.associationId !== actor.associationId)
    return fail(403, "VERBODEN", "Dit verkoopadres hoort volgens de wijkindeling bij een andere wijk. Vraag de hoofdbeheerder om het toe te voegen.");
  if (!canEditIn(actor, associationId) && !(associationId === null && isMain(actor))) return DENIED();
  if (body.addressNoticeAck !== undefined && typeof body.addressNoticeAck !== "boolean") fields.addressNoticeAck = "Ongeldige waarde.";
  if (body.addressNoticeAck === true && !event.address_notice_version) fields.addressNoticeAck = "Er is nog geen adresmelding ingesteld.";
  const internalNote = optionalText(body.internalNote, 1000);
  if (internalNote === undefined) fields.internalNote = "Hoogstens 1000 tekens.";
  if (Object.keys(fields).length) return invalid(fields);
  if (auto.street && !value.sale) value.street = auto.street;
  const row = await insertRegistration(db, event, value, {
    submissionId: null,
    associationId,
    status: associationId && !review ? "nieuw" : "te_controleren",
    // Handmatig: de beheerder bevestigt dat de deelnemer de voorwaarden kent; de adresmelding alleen als aangevinkt.
    conditionsVersion: event.conditions_version,
    addressNoticeVersion: body.addressNoticeAck === true ? event.address_notice_version : null,
    source: "handmatig",
    internalNote,
  }).first<{ id: number; reference: string }>();
  await rememberConditions(db, event);
  await auditStatement(db, actor, "inschrijving toegevoegd", `inschrijving ${row!.id}`, event.id, associationId).run();
  return json(await registrationResponse(db, event, row!.id, actor), 201);
}

async function updateRegistration(request: Request, db: D1Database, actor: Actor, current: RegistrationRow, event: EventRow, forced?: Record<string, unknown>) {
  if (current.erased_at) return fail(409, "VERBODEN", "De gegevens van deze inschrijving zijn gewist.");
  const body = forced ?? (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  const next: RegistrationRow = { ...current };
  const now = nowIso();
  const active = activeOf(await eventAssociations(db, event.id)).map((a) => a.id);
  // Persoons- en adresvelden: dezelfde controle als het formulier, alleen voor de meegestuurde velden.
  const merged = {
    firstName: current.first_name,
    lastName: current.last_name,
    email: current.email,
    phone: current.phone,
    street: current.street,
    houseNumber: current.house_number,
    box: current.box,
    sale: current.sale_street && current.sale_number ? { street: current.sale_street, houseNumber: current.sale_number, box: current.sale_box } : null,
    categories: parseCategories(current.categories),
    note: current.participant_note,
    publish: current.publish === 1,
    ...Object.fromEntries(
      ["firstName", "lastName", "email", "phone", "street", "houseNumber", "box", "sale", "categories", "note", "publish"]
        .filter((k) => body[k] !== undefined)
        .map((k) => [k, body[k]]),
    ),
  };
  const checked = cleanRegistration(merged);
  Object.assign(fields, checked.fields);
  const v = checked.value;
  Object.assign(next, {
    first_name: v.firstName,
    last_name: v.lastName,
    email: v.email,
    phone: v.phone,
    street: v.street,
    house_number: v.houseNumber,
    box: v.box,
    sale_street: v.sale?.street ?? null,
    sale_number: v.sale?.houseNumber ?? null,
    sale_box: v.sale?.box ?? null,
    categories: JSON.stringify(v.categories),
    participant_note: v.note,
  });
  if (body.publish !== undefined && typeof body.publish === "boolean") {
    next.publish = body.publish ? 1 : 0;
    // Weer publiek (op vraag van de deelnemer) = de intrekking vervalt; "niet publiek" door de beheerder is geen intrekking.
    if (body.publish) next.publication_withdrawn_at = null;
  }
  if (body.internalNote !== undefined) {
    const value = optionalText(body.internalNote, 1000);
    if (value === undefined) fields.internalNote = "Hoogstens 1000 tekens.";
    else next.internal_note = value;
  }
  if (body.associationId !== undefined) {
    if (body.associationId === null) next.association_id = null;
    else if (typeof body.associationId !== "string" || !active.includes(body.associationId)) fields.associationId = "Deze wijk doet dit jaar niet mee.";
    else next.association_id = body.associationId;
    if (next.association_id !== current.association_id && !(next.association_id === null ? isMain(actor) : canEditIn(actor, next.association_id)))
      return DENIED();
  }
  if (body.addressNoticeAck !== undefined) {
    if (body.addressNoticeAck !== true) fields.addressNoticeAck = "Ongeldige waarde.";
    else if (!event.address_notice_version) fields.addressNoticeAck = "Er is nog geen adresmelding ingesteld.";
    else {
      next.address_notice_ack_at = now;
      next.address_notice_version = event.address_notice_version;
    }
  }
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !(GARAGE_STATUSES as string[]).includes(body.status)) fields.status = "Ongeldige status.";
    else next.status = body.status as GarageStatus;
  }
  if (body.withdraw === true) {
    next.publish = 0;
    next.publication_withdrawn_at = current.publication_withdrawn_at ?? now;
  }
  if (Object.keys(fields).length) return invalid(fields);
  if (APPROVED.includes(next.status) && !next.association_id)
    return fail(409, "VERBODEN", "Kies eerst de wijk; pas dan kan de inschrijving goedgekeurd worden.");
  if (next.status === "geannuleerd" && current.status !== "geannuleerd") next.cancelled_at = now;
  if (next.status !== "geannuleerd") next.cancelled_at = null;
  // Een inschrijving zonder vaste wijk wacht op controle.
  if (!next.association_id && next.status === "nieuw") next.status = "te_controleren";
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE garage_registrations SET first_name = ?2, last_name = ?3, email = ?4, phone = ?5, association_id = ?6, street = ?7,
           house_number = ?8, box = ?9, sale_street = ?10, sale_number = ?11, sale_box = ?12, categories = ?13,
           participant_note = ?14, internal_note = ?15, status = ?16, publish = ?17, address_notice_ack_at = ?18,
           address_notice_version = ?19, publication_withdrawn_at = ?20, cancelled_at = ?21, updated_at = ?22 WHERE id = ?1`,
      )
      .bind(
        current.id,
        next.first_name,
        next.last_name,
        next.email,
        next.phone,
        next.association_id,
        next.street,
        next.house_number,
        next.box,
        next.sale_street,
        next.sale_number,
        next.sale_box,
        next.categories,
        next.participant_note,
        next.internal_note,
        next.status,
        next.publish,
        next.address_notice_ack_at,
        next.address_notice_version,
        next.publication_withdrawn_at,
        next.cancelled_at,
        now,
      ),
  ];
  // Een ander verkoopadres = de oude positie klopt niet meer; opnieuw opzoeken met de knop "Posities opzoeken" (alleen met migratie 0025).
  if (current.geo_status !== undefined && saleKeyOf(next) !== saleKeyOf(current) && (current.geo_status !== null || current.lat != null))
    statements.push(
      db.prepare("UPDATE garage_registrations SET lat = NULL, lon = NULL, geo_status = NULL, geo_detail = NULL, geo_checked_at = NULL WHERE id = ?1").bind(current.id),
    );
  const action =
    body.withdraw === true
      ? "publicatie ingetrokken"
      : next.status !== current.status
        ? `status ${next.status}`
        : "inschrijving gewijzigd";
  statements.push(auditStatement(db, actor, action, `inschrijving ${current.id}`, event.id, next.association_id));
  await db.batch(statements);
  // Goedgekeurd of bevestigd: de locatie (en haar vaste nummer) volgt het huidige verkoopadres en de wijk.
  if (APPROVED.includes(next.status)) {
    const location = await ensureLocation(db, event, current.id);
    if (!location) {
      // Terugdraaien naar de vorige status, wijk en adressen: een adres hoort maar bij één locatie (en één wijk).
      await db
        .prepare(
          `UPDATE garage_registrations SET status = ?2, location_id = ?3, association_id = ?4, street = ?5, house_number = ?6, box = ?7,
             sale_street = ?8, sale_number = ?9, sale_box = ?10 WHERE id = ?1`,
        )
        .bind(current.id, current.status, current.location_id, current.association_id, current.street, current.house_number, current.box, current.sale_street, current.sale_number, current.sale_box)
        .run();
      return fail(409, "VERBODEN", "Op dit verkoopadres staat al een locatie van een andere wijk. Zet eerst de wijk gelijk.");
    }
  }
  await markPublished(db, event);
  return json(await registrationResponse(db, event, current.id, actor));
}

// ---------- Kaart en geocodering ----------

const toLocation = (l: LocationRow, shown: Set<string>, approved: number): GarageLocation => ({
  id: l.id,
  associationId: l.association_id,
  label: l.label,
  street: l.street,
  houseNumber: l.house_number,
  box: l.box,
  lat: l.lat,
  lon: l.lon,
  geoStatus: l.geo_status,
  geoDetail: l.geo_detail,
  public: shown.has(l.label),
  firstPublishedAt: l.first_published_at,
  approved,
});

// Interne kaart. Eigen wijken: alle locaties met hun gegevens. Andere wijk: alleen de locaties die volgens de gezamenlijke
// afspraken gedeeld mogen worden = dezelfde regels als de openbare kaart (goedgekeurd, toestemming voor het adres, niet
// ingetrokken of gewist), ook al vóór de openbare kaart online staat (besluit Gert 05-12-2026, opdracht
// 20261205-garageverkoop-praktisch §3). Alleen nummer, adres, wijk en categorieën; nooit namen of contactgegevens.
// Dezelfde gegevens krijgt elke beheerder van dit jaar al via de flyervoorvertoning (publicDataset).
async function adminMap(db: D1Database, actor: Actor, event: EventRow): Promise<GarageAdminMap> {
  const scope = personalScope(actor, await allAssociationIds(db));
  // Na elkaar: een D1-batch per keer.
  const publicNow = await publicLocations(db, event);
  const shared = await publicLocations(db, event, true);
  const labels = new Set(publicNow.map((l) => l.label));
  const [locations, approved] = await db.batch([
    db.prepare("SELECT * FROM garage_locations WHERE event_id = ?1 ORDER BY association_id, seq").bind(event.id),
    db
      .prepare(
        `SELECT location_id, COUNT(*) AS n FROM garage_registrations WHERE event_id = ?1 AND status IN ('goedgekeurd', 'bevestigd')
         AND location_id IS NOT NULL GROUP BY location_id`,
      )
      .bind(event.id),
  ]);
  const counts = new Map((approved.results as { location_id: number; n: number }[]).map((r) => [r.location_id, r.n]));
  const own = (locations.results as LocationRow[]).filter((l) => scope.includes(l.association_id));
  const ownLabels = new Set(own.map((l) => l.label));
  return {
    locations: own.map((l) => toLocation(l, labels, counts.get(l.id) ?? 0)),
    others: shared.filter((l) => !ownLabels.has(l.label)),
  };
}

// Zoekt hooguit 8 adressen zonder positie op (of de gevraagde opnieuw, behalve handmatige): eerst de locaties, dan de nog
// niet goedgekeurde inschrijvingen (verkoopadres, migratie 0025). Alleen een exacte treffer telt; anders "niet gevonden" en de
// beheerder duidt de plaats met de hand aan. Een inschrijving met een locatie volgt de positie van de locatie.
async function geocode(request: Request, env: GarageEnv, db: D1Database, actor: Actor, event: EventRow): Promise<Response> {
  const scope = (await allAssociationIds(db)).filter((id) => canEditIn(actor, id));
  if (!scope.length) return DENIED();
  const body = (await readJson(request)) ?? {};
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((x): x is number => Number.isInteger(x)).slice(0, LOOKUPS_PER_REQUEST) : []);
  const again = ids(body.ids);
  const againRegistrations = ids(body.registrationIds);
  const { results } = await db
    .prepare(
      `SELECT * FROM garage_locations WHERE event_id = ?1 AND association_id IN (SELECT value FROM json_each(?2)) AND street <> '${ERASED_TEXT}'
       AND (CASE WHEN ?3 = '[]' THEN geo_status IS NULL ELSE id IN (SELECT value FROM json_each(?3)) AND COALESCE(geo_status, '') <> 'handmatig' END)
       ORDER BY seq`,
    )
    .bind(event.id, JSON.stringify(scope), JSON.stringify(again))
    .all<LocationRow>();
  let pending: RegistrationRow[] = [];
  // Zonder de kolommen van migratie 0025 bestaan er geen posities per inschrijving: dan alleen de locaties (zoals vroeger).
  if (event.date_confirmed !== undefined) {
    try {
      ({ results: pending } = await db
        .prepare(
          `SELECT * FROM garage_registrations WHERE event_id = ?1 AND location_id IS NULL AND status <> 'geannuleerd' AND erased_at IS NULL
           AND (association_id IN (SELECT value FROM json_each(?2)) OR (?4 = 1 AND association_id IS NULL))
           AND (CASE WHEN ?3 = '[]' THEN geo_status IS NULL ELSE id IN (SELECT value FROM json_each(?3)) AND COALESCE(geo_status, '') <> 'handmatig' END)
           ORDER BY seq`,
        )
        .bind(event.id, JSON.stringify(scope), JSON.stringify(againRegistrations), isMain(actor) ? 1 : 0)
        .all<RegistrationRow>());
    } catch (error) {
      if (!noColumn(error)) throw error;
    }
  }
  const work = [...results.map((row) => ({ location: row })), ...pending.map((row) => ({ registration: row }))];
  const batch = work.slice(0, LOOKUPS_PER_REQUEST);
  let failed = 0;
  for (const [i, item] of batch.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 150));
    const place = "location" in item ? { street: item.location.street, number: item.location.house_number, box: item.location.box } : placeOf(item.registration);
    const found = await lookup(place, GARAGE_AREA, env.GEOLOCATIE_URL || GEOLOCATION_URL);
    if (!found) {
      failed++;
      continue;
    }
    if ("location" in item) {
      const exact = found.status === "gevonden";
      await db
        .prepare("UPDATE garage_locations SET geo_status = ?2, lat = ?3, lon = ?4, geo_detail = ?5, updated_at = ?6 WHERE id = ?1")
        .bind(item.location.id, exact ? "gevonden" : "niet_gevonden", exact ? found.lat : null, exact ? found.lon : null, found.detail, nowIso())
        .run();
    } else {
      const outcome = geoOutcome(found);
      // Het huisnummer bestaat niet in het adressenregister: een nog niet beoordeelde inschrijving wordt "Te controleren"
      // zonder wijk, net als bij het inschrijven zelf (geen wijk gokken; alleen de hoofdbeheerder kijkt het adres na).
      // Een al verstuurde ontvangstbevestiging is niet terug te halen.
      await db
        .prepare(
          `UPDATE garage_registrations SET lat = ?2, lon = ?3, geo_status = ?4, geo_detail = ?5, geo_checked_at = ?6,
             association_id = CASE WHEN ?7 = 1 AND status = 'nieuw' THEN NULL ELSE association_id END,
             status = CASE WHEN ?7 = 1 AND status = 'nieuw' THEN 'te_controleren' ELSE status END WHERE id = ?1`,
        )
        .bind(item.registration.id, outcome.lat, outcome.lon, outcome.geoStatus, outcome.detail, nowIso(), outcome.addressUnknown ? 1 : 0)
        .run();
    }
  }
  if (failed && failed === batch.length)
    return fail(503, "ONBEKEND", "De geolocatiedienst van Digitaal Vlaanderen is nu niet bereikbaar. Probeer het later opnieuw.");
  const result: GeocodeResult = {
    checked: batch.length - failed,
    failed,
    remaining: again.length || againRegistrations.length ? 0 : work.length - batch.length + failed,
  };
  return json(result);
}

// Het verkoopadres van een inschrijving zoals de geolocatiedienst het verwacht (huisnummer zonder bus, bus apart).
function placeOf(r: Pick<RegistrationRow, "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">) {
  const sale = saleAddress(r);
  const parsed = parseHouseNumber(sale.houseNumber);
  return { street: sale.street, number: parsed.number, box: sale.box ?? parsed.box };
}

// Zoekt het verkoopadres op bij de geolocatiedienst en bewaart de positie bij de nieuwe inschrijving, samen met de herkomst
// in detail. Zonder migratie 0025 (kolommen ontbreken) blijft de inschrijving gewoon bestaan, zonder positie. Geeft de
// beoordeling terug: onbekend adres = geen wijk gokken (de aanroeper zet de wijk op leeg en de status op "Te controleren").
export async function locateRegistration(env: GarageEnv, row: Pick<RegistrationRow, "street" | "house_number" | "box" | "sale_street" | "sale_number" | "sale_box">) {
  const found = await lookup(placeOf(row), GARAGE_AREA, env.GEOLOCATIE_URL || GEOLOCATION_URL);
  return geoOutcome(found);
}

// privacyAckAt = moment van het aanvinken van de privacyverklaring op het openbare formulier (ook een kolom van 0025).
export async function saveRegistrationGeo(db: D1Database, id: number, outcome: ReturnType<typeof geoOutcome>, sourceDetail: string | null, privacyAckAt: string | null = null) {
  try {
    await db
      .prepare(
        `UPDATE garage_registrations SET lat = ?2, lon = ?3, geo_status = ?4, geo_detail = ?5, geo_checked_at = ?6, source_detail = ?7,
           privacy_ack_at = COALESCE(privacy_ack_at, ?8) WHERE id = ?1`,
      )
      .bind(id, outcome.lat, outcome.lon, outcome.geoStatus, outcome.detail, outcome.geoStatus ? nowIso() : null, sourceDetail, privacyAckAt)
      .run();
  } catch (error) {
    if (!noColumn(error)) throw error;
  }
}

// Bewaart de tekst van de voorwaardenversie die een deelnemer aanvaardt (migratie 0026), zodat ook na een latere wijziging
// vaststaat wat hij aanvaardde; de versie en het moment staan bij de inschrijving zelf. Eén rij per versie. Zonder migratie: niets.
export async function rememberConditions(db: D1Database, event: Pick<EventRow, "id" | "conditions_text" | "conditions_version">) {
  if (!event.conditions_text || !event.conditions_version) return;
  try {
    await db
      .prepare("INSERT INTO garage_conditions_versions (event_id, version, text, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING")
      .bind(event.id, event.conditions_version, event.conditions_text, nowIso())
      .run();
  } catch (error) {
    if (!errorMessage(error).includes("no such table")) throw error;
  }
}

async function setPosition(request: Request, db: D1Database, actor: Actor, id: number) {
  const location = await db.prepare("SELECT * FROM garage_locations WHERE id = ?1").bind(id).first<LocationRow>();
  if (!location) return NOT_FOUND("Onbekende locatie.");
  if (!canSeeEvent(actor, location.event_id) || !canEditIn(actor, location.association_id)) return DENIED();
  if (location.street === ERASED_TEXT) return fail(409, "VERBODEN", "De gegevens van deze locatie zijn gewist.");
  const body = (await readJson(request)) ?? {};
  const now = nowIso();
  if (body.reset === true) {
    await db.batch([
      db.prepare("UPDATE garage_locations SET geo_status = NULL, lat = NULL, lon = NULL, geo_detail = NULL, updated_at = ?2 WHERE id = ?1").bind(id, now),
      auditStatement(db, actor, "positie teruggezet", `locatie ${id}`, location.event_id, location.association_id),
    ]);
    return json(null, 204);
  }
  const { lat, lon } = body;
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return invalid({ position: "Duid een geldige plaats aan." });
  await db.batch([
    db
      .prepare("UPDATE garage_locations SET geo_status = 'handmatig', lat = ?2, lon = ?3, geo_detail = ?4, updated_at = ?5 WHERE id = ?1")
      .bind(id, Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6, "Handmatig aangeduid in het beheer.", now),
    auditStatement(db, actor, "positie handmatig", `locatie ${id}`, location.event_id, location.association_id),
  ]);
  return json(null, 204);
}

// Handmatige positie van het verkoopadres van één inschrijving (zelfde rechten als de locatie: de eigen wijk, of de hoofdbeheerder).
// Heeft de inschrijving al een locatie, dan krijgt ook die de positie: één positie per verkoopadres.
async function setRegistrationPosition(request: Request, db: D1Database, actor: Actor, current: RegistrationRow) {
  if (current.erased_at) return fail(409, "VERBODEN", "De gegevens van deze inschrijving zijn gewist.");
  const body = (await readJson(request)) ?? {};
  const now = nowIso();
  const reset = body.reset === true;
  const { lat, lon } = body;
  if (!reset && (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180))
    return invalid({ position: "Duid een geldige plaats aan." });
  const at = reset ? null : { lat: Math.round((lat as number) * 1e6) / 1e6, lon: Math.round((lon as number) * 1e6) / 1e6 };
  const statements: D1PreparedStatement[] = [
    reset
      ? db.prepare("UPDATE garage_registrations SET lat = NULL, lon = NULL, geo_status = NULL, geo_detail = NULL, geo_checked_at = NULL WHERE id = ?1").bind(current.id)
      : db
          .prepare("UPDATE garage_registrations SET lat = ?2, lon = ?3, geo_status = 'handmatig', geo_detail = ?4, geo_checked_at = ?5 WHERE id = ?1")
          .bind(current.id, at!.lat, at!.lon, "Handmatig aangeduid in het beheer.", now),
  ];
  // Alleen een locatie van dezelfde wijk als de inschrijving (een locatie van een andere wijk verplaatst ze nooit).
  if (current.location_id !== null)
    statements.push(
      reset
        ? db
            .prepare("UPDATE garage_locations SET geo_status = NULL, lat = NULL, lon = NULL, geo_detail = NULL, updated_at = ?2 WHERE id = ?1 AND association_id IS ?3 AND geo_status = 'handmatig'")
            .bind(current.location_id, now, current.association_id)
        : db
            .prepare("UPDATE garage_locations SET geo_status = 'handmatig', lat = ?2, lon = ?3, geo_detail = ?4, updated_at = ?5 WHERE id = ?1 AND association_id IS ?6")
            .bind(current.location_id, at!.lat, at!.lon, "Handmatig aangeduid in het beheer.", now, current.association_id),
    );
  statements.push(auditStatement(db, actor, reset ? "positie teruggezet" : "positie handmatig", `inschrijving ${current.id}`, current.event_id, current.association_id));
  try {
    await db.batch(statements);
  } catch (error) {
    if (noColumn(error)) return fail(503, "NIET_GECONFIGUREERD", "Posities per inschrijving vragen de databasemigratie 0025; die is nog niet toegepast.");
    throw error;
  }
  return json(null, 204);
}

// ---------- Export (.xlsx) ----------

const STATUS_LABEL: Record<GarageStatus, string> = {
  nieuw: "nieuw",
  te_controleren: "te controleren",
  goedgekeurd: "goedgekeurd",
  bevestigd: "bevestigd",
  geannuleerd: "geannuleerd",
};

async function exportXlsx(db: D1Database, actor: Actor, event: EventRow, url: URL) {
  const all = await allAssociationIds(db);
  const wanted = url.searchParams.get("wijk");
  const scope = exportScope(actor, all, wanted);
  if (!scope) return DENIED();
  // Inschrijvingen zonder wijk alleen in een volledige export van wie alle wijken mag zien.
  const unassigned = !wanted && seesUnassigned(actor) && scope.length === all.length;
  const names = new Map((await db.prepare("SELECT id, name FROM associations").all<{ id: string; name: string }>()).results.map((a) => [a.id, a.name]));
  const [registrations, locations] = await db.batch([
    db
      .prepare(
        `${REGISTRATION_SQL} WHERE r.event_id = ?1 AND (r.association_id IN (SELECT value FROM json_each(?2)) OR (?3 = 1 AND r.association_id IS NULL))
         ORDER BY r.seq`,
      )
      .bind(event.id, JSON.stringify(scope), unassigned ? 1 : 0),
    db
      .prepare("SELECT * FROM garage_locations WHERE event_id = ?1 AND association_id IN (SELECT value FROM json_each(?2)) ORDER BY association_id, seq")
      .bind(event.id, JSON.stringify(scope)),
  ]);
  const shown = new Set((await publicLocations(db, event)).map((l) => l.label));
  const regs = registrations.results as RegistrationRow[];
  const sheets: Sheet[] = [
    {
      name: "Inschrijvingen",
      header: [
        "Inschrijvingsnummer", "Status", "Wijk", "Voornaam", "Familienaam", "E-mail", "Telefoon", "Straat", "Huisnummer", "Bus",
        "Verkoopadres (als afwijkend)", "Categorieën", "Opmerking deelnemer", "Interne notitie", "Op de kaart", "Publicatie ingetrokken op",
        "Voorwaarden (versie)", "Voorwaarden aanvaard op", "Adresmelding aanvaard op", "Bron", "Locatienummer", "Ingeschreven op",
      ],
      rows: regs.map((r) => [
        r.reference,
        STATUS_LABEL[r.status],
        r.association_id ? (names.get(r.association_id) ?? r.association_id) : "nog te kiezen",
        r.first_name,
        r.last_name,
        r.email,
        r.phone,
        r.street,
        r.house_number,
        r.box,
        r.sale_street && r.sale_number ? `${r.sale_street} ${r.sale_number}${r.sale_box ? ` bus ${r.sale_box}` : ""}` : null,
        parseCategories(r.categories).join(", "),
        r.participant_note,
        r.internal_note,
        r.publish === 1 ? "ja" : "nee",
        belgianTime(r.publication_withdrawn_at),
        r.conditions_version,
        belgianTime(r.conditions_ack_at),
        belgianTime(r.address_notice_ack_at),
        r.source,
        r.location_label ?? null,
        belgianTime(r.created_at),
      ]),
    },
    {
      name: "Locaties",
      header: ["Nummer", "Wijk", "Straat", "Huisnummer", "Bus", "Op de openbare kaart", "Kaartlocatie", "Breedtegraad", "Lengtegraad", "Goedgekeurde inschrijvingen"],
      rows: (locations.results as LocationRow[]).map((l) => [
        l.label,
        names.get(l.association_id) ?? l.association_id,
        l.street,
        l.house_number,
        l.box,
        shown.has(l.label) ? "ja" : "nee",
        l.geo_status ?? "nog niet opgezocht",
        l.lat,
        l.lon,
        regs.filter((r) => r.location_id === l.id && APPROVED.includes(r.status)).length,
      ]),
    },
  ];
  await auditStatement(db, actor, "export", wanted ? `wijk ${wanted}` : "alle toegelaten wijken", event.id, wanted).run();
  return new Response(xlsx(sheets), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${event.id}-${wanted ?? (scope.length === all.length ? "alle-wijken" : scope.join("-"))}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// ---------- Deelnemerslijst (afdrukbaar) ----------

// De interne deelnemerslijst per wijk of gezamenlijk, voor het scherm en het afdrukken. Dezelfde rechten als de export
// (exportScope: de server beslist, nooit het scherm): een wijkbeheerder krijgt de eigen wijk, de andere wijk alleen met beide
// rechten alle_wijken_lezen en alle_wijken_exporteren, inschrijvingen zonder wijk alleen de hoofdbeheerder. Geannuleerde
// inschrijvingen staan er niet in. Elke lijst staat in het logboek.
async function participantList(db: D1Database, actor: Actor, event: EventRow, url: URL) {
  const all = await allAssociationIds(db);
  const wanted = url.searchParams.get("wijk");
  const scope = exportScope(actor, all, wanted);
  if (!scope) return DENIED();
  const unassigned = !wanted && seesUnassigned(actor) && scope.length === all.length;
  const [{ results: associations }, { results }] = await Promise.all([
    db.prepare("SELECT id, name FROM associations ORDER BY sort, id").all<{ id: string; name: string }>(),
    db
      .prepare(
        `${REGISTRATION_SQL} WHERE r.event_id = ?1 AND r.status <> 'geannuleerd' AND r.erased_at IS NULL
         AND (r.association_id IN (SELECT value FROM json_each(?2)) OR (?3 = 1 AND r.association_id IS NULL)) ORDER BY r.seq`,
      )
      .bind(event.id, JSON.stringify(scope), unassigned ? 1 : 0)
      .all<RegistrationRow>(),
  ]);
  const order = new Map(associations.map((a, i) => [a.id, i]));
  const names = new Map(associations.map((a) => [a.id, a.name]));
  const rank = (r: RegistrationRow) => (r.association_id === null ? associations.length : (order.get(r.association_id) ?? associations.length));
  const address = (r: RegistrationRow) => {
    const sale = saleAddress(r);
    return `${sale.street} ${sale.houseNumber}${sale.box ? ` bus ${sale.box}` : ""}`;
  };
  const rows = [...results]
    .sort((a, b) => rank(a) - rank(b) || (a.location_label ?? "~").localeCompare(b.location_label ?? "~", "nl", { numeric: true }) || a.seq - b.seq)
    .map((r) => ({
      reference: r.reference,
      name: `${r.first_name} ${r.last_name}`,
      email: r.email,
      phone: r.phone,
      saleAddress: address(r),
      association: r.association_id ? (names.get(r.association_id) ?? r.association_id) : "nog te kiezen",
      status: r.status,
      locationLabel: r.location_label ?? null,
      publish: r.publish === 1 && r.publication_withdrawn_at === null,
    }));
  await auditStatement(db, actor, "deelnemerslijst", wanted ? `wijk ${wanted}` : "alle toegelaten wijken", event.id, wanted).run();
  const list: GarageParticipantList = {
    eventId: event.id,
    year: event.year,
    title: event.title,
    draft: isDraft(event),
    generatedAt: nowIso(),
    version: listVersion(rows.map((r) => `${r.reference}|${r.saleAddress}|${r.association}|${r.status}|${r.locationLabel ?? ""}`)),
    associations: [...new Set(rows.map((r) => r.association))],
    rows,
  };
  return json(list, 200, { "Cache-Control": "no-store" });
}

// ---------- Wijken en straten ----------

async function associationsList(db: D1Database) {
  const { results } = await db.prepare("SELECT * FROM associations ORDER BY sort, id").all<AssociationRow>();
  return results.map(toAssociation);
}

const slugPattern = /^[a-z][a-z0-9-]{1,30}$/;
const colorPattern = /^#[0-9a-f]{6}$/i;

// Wat de garagebeheerder van een wijk zelf mag aanpassen aan de eigen wijk (contact en huisstijl); naam, voorvoegsel,
// rechtsvorm, actief en volgorde blijven bij de hoofdbeheerder.
const OWN_ASSOCIATION_KEYS = ["color", "contactEmail", "contactPhone", "website", "address"];

async function saveAssociation(request: Request, db: D1Database, actor: Actor, current: AssociationRow | null) {
  const body = (await readJson(request)) ?? {};
  if (!isMain(actor) && (!current || !canEditIn(actor, current.id) || Object.keys(body).some((k) => !OWN_ASSOCIATION_KEYS.includes(k))))
    return DENIED();
  const fields: Record<string, string> = {};
  const next: AssociationRow = current
    ? { ...current }
    : { id: "", name: "", legal_name: null, enterprise_number: null, prefix: "", color: null, logo_key: null, contact_email: null, contact_phone: null, website: null, address: null, active: 1, sort: 0 };
  if (!current) {
    if (typeof body.id === "string" && slugPattern.test(body.id)) next.id = body.id;
    else fields.id = "Kies een korte naam: kleine letters, cijfers en -.";
  }
  if (body.name !== undefined || !current) {
    const value = cleanText(body.name, 2, 100);
    if (value) next.name = value;
    else fields.name = "Vul een naam in.";
  }
  if (body.prefix !== undefined || !current) {
    if (typeof body.prefix === "string" && /^[A-Z]{1,3}$/.test(body.prefix)) next.prefix = body.prefix;
    else fields.prefix = "1 tot 3 hoofdletters.";
  }
  const optional: [string, keyof AssociationRow, number][] = [
    ["legalName", "legal_name", 150],
    ["enterpriseNumber", "enterprise_number", 20],
    ["contactPhone", "contact_phone", 30],
    ["website", "website", 200],
    ["address", "address", 200],
  ];
  for (const [key, column, max] of optional) {
    if (body[key] === undefined) continue;
    const value = optionalText(body[key], max);
    if (value === undefined) fields[key] = "Te lang of ongeldig.";
    else (next as Record<string, unknown>)[column] = value;
  }
  if (body.website !== undefined && next.website && !/^https:\/\/[^\s<>"]+$/.test(next.website)) fields.website = "Een adres dat met https:// begint.";
  if (body.contactEmail !== undefined) {
    if (body.contactEmail === null || body.contactEmail === "") next.contact_email = null;
    else {
      const value = cleanEmail(body.contactEmail);
      if (value) next.contact_email = value;
      else fields.contactEmail = "Ongeldig e-mailadres.";
    }
  }
  if (body.color !== undefined) {
    if (body.color === null || body.color === "") next.color = null;
    else if (typeof body.color === "string" && colorPattern.test(body.color)) next.color = body.color.toLowerCase();
    else fields.color = "Een kleur als #24583d.";
  }
  if (body.active !== undefined) {
    if (typeof body.active === "boolean") next.active = body.active ? 1 : 0;
    else fields.active = "Ongeldige waarde.";
  }
  if (body.sort !== undefined) {
    if (typeof body.sort === "number" && Number.isInteger(body.sort) && Math.abs(body.sort) < 1000) next.sort = body.sort;
    else fields.sort = "Ongeldige volgorde.";
  }
  if (Object.keys(fields).length) return invalid(fields);
  const taken = await db.prepare("SELECT id FROM associations WHERE (id = ?1 OR prefix = ?2) AND id <> ?3").bind(next.id, next.prefix, current?.id ?? "").first();
  if (taken) return fail(409, "DUBBEL", "Deze korte naam of dit voorvoegsel is al in gebruik.");
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO associations (id, name, legal_name, enterprise_number, prefix, color, contact_email, contact_phone, website, address,
           active, sort, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, legal_name = excluded.legal_name, enterprise_number = excluded.enterprise_number,
           prefix = excluded.prefix, color = excluded.color, contact_email = excluded.contact_email, contact_phone = excluded.contact_phone,
           website = excluded.website, address = excluded.address, active = excluded.active, sort = excluded.sort, updated_at = excluded.updated_at`,
      )
      .bind(next.id, next.name, next.legal_name, next.enterprise_number, next.prefix, next.color, next.contact_email, next.contact_phone, next.website, next.address, next.active, next.sort, now),
    auditStatement(db, actor, current ? "wijk gewijzigd" : "wijk aangemaakt", `wijk ${next.id}`, null, next.id),
  ]);
  const row = await db.prepare("SELECT * FROM associations WHERE id = ?1").bind(next.id).first<AssociationRow>();
  return json(toAssociation(row!), current ? 200 : 201);
}

// Logo (png, jpeg of webp, hoogstens 1 MB) in de bestandsopslag (KV, server/opslag.ts); nieuwe sleutel per upload.
async function uploadLogo(request: Request, env: GarageEnv, db: D1Database, actor: Actor, current: AssociationRow) {
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", "Bestandsopslag nog niet ingesteld (zie wrangler.toml).");
  const part = await readRawBytes(request, ["image/png", "image/jpeg", "image/webp"], LOGO_MAX);
  if (part instanceof Response) return part;
  const key = `garage/logo/${current.id}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await store.put(key, part.bytes, part.type);
  await db.batch([
    db.prepare("UPDATE associations SET logo_key = ?2, updated_at = ?3 WHERE id = ?1").bind(current.id, key, nowIso()),
    auditStatement(db, actor, "logo opgeladen", `wijk ${current.id}`, null, current.id),
  ]);
  if (current.logo_key) await store.delete(current.logo_key);
  const row = await db.prepare("SELECT * FROM associations WHERE id = ?1").bind(current.id).first<AssociationRow>();
  return json(toAssociation(row!), 201);
}

export async function serveLogo(env: GarageEnv, id: string) {
  const row = env.DB ? await env.DB.prepare("SELECT * FROM associations WHERE id = ?1").bind(id).first<AssociationRow>() : null;
  const store = fileStore(env);
  const file = row?.logo_key && store ? await store.get(row.logo_key) : null;
  if (!file) return NOT_FOUND("Geen logo.");
  return fileResponse(file, file.contentType, "public, max-age=300");
}

async function saveStreet(request: Request, db: D1Database, actor: Actor, current: StreetRow | null) {
  const body = (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  const next: StreetRow = current
    ? { ...current }
    : { id: 0, association_id: "", street: "", postcode: "2340", parity: "alle", from_number: null, to_number: null, source: "beheer", note: null, updated_at: "", updated_by: null };
  if (body.associationId !== undefined || !current) {
    if (typeof body.associationId === "string" && (await db.prepare("SELECT 1 AS ok FROM associations WHERE id = ?1").bind(body.associationId).first()))
      next.association_id = body.associationId;
    else fields.associationId = "Kies een wijk.";
  }
  // De wijkindeling is één centrale bron: alleen de hoofdbeheerder past ze aan (een wijk kan zo geen straat naar zich toe trekken).
  if (!isMain(actor)) return DENIED();
  if (body.street !== undefined || !current) {
    const value = cleanText(body.street, 2, 100);
    if (value) next.street = value;
    else fields.street = "Vul de straat in.";
  }
  if (body.postcode !== undefined) {
    if (typeof body.postcode === "string" && /^\d{4}$/.test(body.postcode)) next.postcode = body.postcode;
    else fields.postcode = "Vier cijfers.";
  }
  if (body.parity !== undefined) {
    if (body.parity === "alle" || body.parity === "even" || body.parity === "oneven") next.parity = body.parity;
    else fields.parity = "Kies alle, even of oneven.";
  }
  for (const [key, column] of [["from", "from_number"], ["to", "to_number"]] as const) {
    if (body[key] === undefined) continue;
    const value = body[key];
    if (value === null || value === "") next[column] = null;
    else if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99_999) next[column] = value;
    else fields[key] = "Een huisnummer (geheel getal) of leeg.";
  }
  if (next.from_number !== null && next.to_number !== null && next.from_number > next.to_number) fields.to = "Het laatste nummer moet na het eerste komen.";
  if (body.note !== undefined) {
    const value = optionalText(body.note, 300);
    if (value === undefined) fields.note = "Hoogstens 300 tekens.";
    else next.note = value;
  }
  if (Object.keys(fields).length) return invalid(fields);
  const now = nowIso();
  // Een met de hand gewijzigde of toegevoegde regel komt uit het beheer, met datum en naam.
  const row = await db
    .prepare(
      current
        ? `UPDATE association_streets SET association_id = ?2, street = ?3, postcode = ?4, parity = ?5, from_number = ?6, to_number = ?7,
             source = 'beheer', note = ?8, updated_at = ?9, updated_by = ?10 WHERE id = ?1 RETURNING *`
        : `INSERT INTO association_streets (association_id, street, postcode, parity, from_number, to_number, source, note, updated_at, updated_by)
             VALUES (?2, ?3, ?4, ?5, ?6, ?7, 'beheer', ?8, ?9, ?10) RETURNING *`,
    )
    .bind(current?.id ?? 0, next.association_id, next.street, next.postcode, next.parity, next.from_number, next.to_number, next.note, now, actor.name)
    .first<StreetRow>();
  await auditStatement(db, actor, current ? "straat gewijzigd" : "straat toegevoegd", `straat ${row!.id}`, null, next.association_id).run();
  return json(toStreet(row!), current ? 200 : 201);
}

// ---------- Persoonsgegevens wissen (AVG) ----------

// De wis-statements voor één inschrijving (registrationId) of alle inschrijvingen van een jaar (null). De aanroeper voert ze
// in ÉÉN db.batch uit (één transactie) en telt per statement de teruggegeven rijen (RETURNING id), in deze volgorde:
// [mails, uitsluitingen, locaties, inschrijvingen]. De inschrijvingen komen als laatste: de e-mailregel zoekt het adres van
// de inschrijving nog op in de (dan nog ongewiste) rij.
// Blijft staan: id, nummer, wijk, status, categorieën, locatie-koppeling en tijdstempels, zodat de tellingen blijven kloppen.
// Mails en uitsluitingen: de rijen van de inschrijving zelf (registration_id) en rijen zonder inschrijving met hetzelfde adres,
// maar alleen zolang geen andere niet-gewiste inschrijving van dat jaar dat adres heeft. Gedeelde locaties blijven staan zolang
// een andere niet-gewiste inschrijving ze gebruikt; het nummer (label, seq) blijft altijd, zodat nummers nooit hergebruikt worden.
export function garageEraseStatements(db: D1Database, eventId: string, registrationId: number | null, now: string): D1PreparedStatement[] {
  const E = `'${ERASED_TEXT}'`;
  const own = "(SELECT lower(trim(email)) FROM garage_registrations WHERE id = ?2)";
  const mailOfSomeoneElse = `EXISTS (SELECT 1 FROM garage_registrations o WHERE o.event_id = ?1 AND o.id <> ?2 AND o.erased_at IS NULL AND lower(trim(o.email)) = ${own})`;
  const garageMails = `(SELECT s.id FROM comm_sends s JOIN comm_newsletters n ON n.id = s.newsletter_id
       WHERE n.event_id = ?1 OR n.id IN (SELECT newsletter_id FROM comm_garage WHERE event_id = ?1))`;
  return [
    db
      .prepare(
        `UPDATE comm_recipients SET email = ${E}, error = NULL, lease_until = NULL, updated_at = ?3,
           reason = CASE WHEN status IN ('wachtend', 'in_verwerking') THEN 'Gegevens gewist vóór verzending' ELSE reason END,
           status = CASE WHEN status IN ('wachtend', 'in_verwerking') THEN 'overgeslagen' ELSE status END
         WHERE email <> ${E} AND send_id IN ${garageMails}
           AND (?2 IS NULL OR registration_id = ?2 OR (registration_id IS NULL AND lower(trim(email)) = ${own} AND NOT ${mailOfSomeoneElse}))
         RETURNING id`,
      )
      .bind(eventId, registrationId, now),
    db
      .prepare(
        `UPDATE comm_exclusions SET email = ${E}
         WHERE email <> ${E} AND newsletter_id IN (SELECT n.id FROM comm_newsletters n WHERE n.event_id = ?1 OR n.id IN (SELECT newsletter_id FROM comm_garage WHERE event_id = ?1))
           AND (?2 IS NULL OR (lower(trim(email)) = ${own} AND NOT ${mailOfSomeoneElse}))
         RETURNING id`,
      )
      .bind(eventId, registrationId),
    db
      .prepare(
        `UPDATE garage_locations SET street = ${E}, house_number = ${E}, box = NULL, lat = NULL, lon = NULL, geo_status = NULL, geo_detail = NULL,
           address_key = 'gewist-' || id, updated_at = ?3
         WHERE event_id = ?1 AND street <> ${E}
           AND (?2 IS NULL OR (id = (SELECT location_id FROM garage_registrations WHERE id = ?2)
             AND NOT EXISTS (SELECT 1 FROM garage_registrations o WHERE o.location_id = garage_locations.id AND o.id <> ?2 AND o.erased_at IS NULL)))
         RETURNING id`,
      )
      .bind(eventId, registrationId, now),
    db
      .prepare(
        `UPDATE garage_registrations SET first_name = ${E}, last_name = ${E}, email = ${E}, street = ${E}, house_number = ${E},
           phone = NULL, box = NULL, sale_street = NULL, sale_number = NULL, sale_box = NULL, participant_note = NULL, internal_note = NULL,
           lat = NULL, lon = NULL, geo_status = NULL, geo_detail = NULL, geo_checked_at = NULL, source_detail = NULL,
           erased_at = ?3, updated_at = ?3
         WHERE event_id = ?1 AND erased_at IS NULL AND (?2 IS NULL OR id = ?2)
         RETURNING id`,
      )
      .bind(eventId, registrationId, now),
  ];
}

const erasureOf = (results: { results: unknown[] }[]): GarageErasure => ({
  mails: results[0].results.length,
  exclusions: results[1].results.length,
  locations: results[2].results.length,
  registrations: results[3].results.length,
});

// Alleen de hoofdbeheerder (de aanroeper controleert dat); bevestiging = het woord WISSEN. Werkt in elke jaarstatus (een AVG-verzoek).
async function eraseRegistration(request: Request, db: D1Database, actor: Actor, current: RegistrationRow) {
  const body = (await readJson(request)) ?? {};
  if (body.confirm !== ERASE_CONFIRM) return invalid({ confirm: `Typ ${ERASE_CONFIRM} om te bevestigen.` });
  if (current.erased_at) return fail(409, "VERBODEN", "De persoonsgegevens van deze inschrijving zijn al gewist.");
  const results = await db.batch([
    ...garageEraseStatements(db, current.event_id, current.id, nowIso()),
    // Het logboek bevat alleen het nummer van de inschrijving, nooit naam of e-mail.
    auditStatement(db, actor, "persoonsgegevens gewist", `inschrijving ${current.id}`, current.event_id, current.association_id),
  ]);
  return json(erasureOf(results as { results: unknown[] }[]));
}

// Alle inschrijvingen van een afgesloten jaar. Nooit automatisch: de bewaartermijn is nog een voorstel.
async function eraseYear(request: Request, db: D1Database, actor: Actor, event: EventRow) {
  const body = (await readJson(request)) ?? {};
  if (body.confirm !== ERASE_CONFIRM) return invalid({ confirm: `Typ ${ERASE_CONFIRM} om te bevestigen.` });
  if (event.status !== "afgesloten") return fail(409, "VERBODEN", "Wis pas na de garageverkoop: zet het jaar eerst op afgesloten.");
  const results = await db.batch([
    ...garageEraseStatements(db, event.id, null, nowIso()),
    auditStatement(db, actor, "persoonsgegevens gewist", `jaar ${event.year}`, event.id, null),
  ]);
  return json(erasureOf(results as { results: unknown[] }[]));
}

// ---------- Logboek ----------

async function auditLog(db: D1Database, actor: Actor) {
  if (actor.role === "alleen_lezen") return DENIED();
  const scope = personalScope(actor, await allAssociationIds(db));
  const { results } = await db
    .prepare(
      `${AUDIT_SQL} WHERE (l.event_id LIKE 'garageverkoop-%' OR l.target LIKE 'wijk %' OR l.target LIKE 'straat %')
       AND (?1 = 1 OR l.association_id IN (SELECT value FROM json_each(?2))) ORDER BY l.id DESC LIMIT 500`,
    )
    .bind(isMain(actor) ? 1 : 0, JSON.stringify(scope))
    .all<Parameters<typeof toAudit>[0]>();
  return json(results.filter((r) => !r.event_id || canSeeEvent(actor, r.event_id)).map(toAudit));
}

// ---------- Publieke dataset voor de flyer- en kaartgenerator ----------

// Wat de openbare kaart toont of zou tonen, met dezelfde functie en dezelfde velden (publicLocations), ook vóór de kaart
// gepubliceerd is (published = false). Alleen openbare gegevens van het evenement en de locaties: voor iedereen die dit jaar
// mag zien, dus ook voor alleen_lezen. Geen namen, e-mail, telefoon, opmerkingen of inschrijvings-id's.
export async function publicDataset(db: D1Database, event: EventRow): Promise<PublicDataset> {
  const associations = activeOf(await eventAssociations(db, event.id));
  return {
    event: {
      year: event.year,
      title: event.title,
      eventDate: event.event_date,
      startTime: event.start_time,
      endTime: event.end_time,
      texts: parseJson<GarageTexts>(event.texts, {}),
      priceText: event.price_text,
      associations: associations.map((a) => ({ id: a.id, name: a.name, color: a.color, logo: logoPath(a) })),
      // Datum niet bevestigd of jaar niet gepland: de flyer is een ontwerp (watermerk, geen drukklare download).
      draft: isDraft(event),
      // Voor de inschrijvingsflyer: de periode, en of het inschrijven voorbij is (dan geen inschrijvingsflyer meer).
      period: event.reg_opens_at && event.reg_closes_at ? { opensAt: event.reg_opens_at, closesAt: event.reg_closes_at } : null,
      registrationEnded: registrationEnded(event),
    },
    locations: await publicLocations(db, event, true),
    published: mapPublic(event),
    flyerPublished: flyerPublic(event),
    generatedAt: nowIso(),
  };
}

// ---------- Router: /api/beheer/garage/... ----------

export async function handleGarageAdmin(request: Request, env: GarageEnv, actor: Actor, path: string[]): Promise<Response> {
  const db = env.DB!;
  const method = request.method;
  const url = new URL(request.url);
  const [, section, key, action, extra] = path;
  try {
    if (section === "wijken") {
      if (!key && method === "GET") return json(await associationsList(db));
      if (!key && method === "POST") return isMain(actor) ? saveAssociation(request, db, actor, null) : DENIED();
      const current = key ? await db.prepare("SELECT * FROM associations WHERE id = ?1").bind(key).first<AssociationRow>() : null;
      if (!current) return NOT_FOUND("Onbekende wijk.");
      if (!action && method === "PATCH") return saveAssociation(request, db, actor, current);
      if (action === "logo" && !extra && method === "POST") return canEditIn(actor, current.id) ? uploadLogo(request, env, db, actor, current) : DENIED();
      if (action === "logo" && !extra && method === "GET") return serveLogo(env, current.id);
      return NOT_FOUND();
    }
    if (section === "straten") {
      if (!key && method === "GET") {
        const wijk = url.searchParams.get("wijk");
        const { results } = await db
          .prepare("SELECT * FROM association_streets WHERE ?1 IS NULL OR association_id = ?1 ORDER BY association_id, street COLLATE NOCASE, from_number, id")
          .bind(wijk)
          .all<StreetRow>();
        return json(results.map(toStreet));
      }
      if (!key && method === "POST") return saveStreet(request, db, actor, null);
      if (key === "test" && !action && method === "GET") {
        const year = yearOf(url.searchParams.get("jaar") ?? undefined);
        const active = year ? activeOf(await eventAssociations(db, eventIdOf(year))).map((a) => a.id) : undefined;
        const result: AssociationTest = assignAssociation(
          await loadRules(db),
          url.searchParams.get("straat") ?? "",
          url.searchParams.get("huisnummer") ?? "",
          active,
        );
        return json(result);
      }
      const current = /^\d{1,9}$/.test(key ?? "") ? await db.prepare("SELECT * FROM association_streets WHERE id = ?1").bind(Number(key)).first<StreetRow>() : null;
      if (!current) return NOT_FOUND("Onbekende straatregel.");
      if (!action && method === "PATCH") return saveStreet(request, db, actor, current);
      if (!action && method === "DELETE") {
        if (!isMain(actor)) return DENIED();
        await db.batch([
          db.prepare("DELETE FROM association_streets WHERE id = ?1").bind(current.id),
          auditStatement(db, actor, "straat verwijderd", `straat ${current.id}`, null, current.association_id),
        ]);
        return json(null, 204);
      }
      return NOT_FOUND();
    }
    if (section === "logboek" && !key && method === "GET") return auditLog(db, actor);
    if (section === "evenementen") {
      if (!key && method === "GET") return json(await eventsOverview(db, actor));
      if (!key && method === "POST") return isMain(actor) ? createEvent(request, db, actor) : DENIED();
      const year = yearOf(key);
      const event = year ? await loadEvent(db, eventIdOf(year)) : null;
      if (!event) return NOT_FOUND("Onbekend Garageverkoopjaar.");
      if (!canSeeEvent(actor, event.id)) return DENIED();
      if (extra) return NOT_FOUND();
      if (!action && method === "GET") return json(await eventResponse(db, event.id));
      if (!action && method === "PATCH") return isMain(actor) ? updateEvent(request, db, actor, event) : DENIED();
      if ((action === "kaart-publiceren" || action === "flyer-publiceren") && method === "POST")
        return isMain(actor) ? publish(request, db, actor, event, action === "kaart-publiceren" ? "kaart" : "flyer") : DENIED();
      if (action === "dashboard" && method === "GET") return json(await dashboard(db, event));
      if (action === "inschrijvingen" && method === "GET") return listRegistrations(db, actor, event, url);
      if (action === "inschrijvingen" && method === "POST") return addRegistration(request, db, actor, event);
      if (action === "kaart" && method === "GET") return json(await adminMap(db, actor, event));
      if (action === "opzoeken" && method === "POST") return geocode(request, env, db, actor, event);
      if (action === "export" && method === "GET") return exportXlsx(db, actor, event, url);
      if (action === "deelnemerslijst" && method === "GET") return participantList(db, actor, event, url);
      if (action === "publieke-dataset" && method === "GET") return json(await publicDataset(db, event));
      if (action === "wissen" && method === "POST") return isMain(actor) ? eraseYear(request, db, actor, event) : DENIED();
      return NOT_FOUND();
    }
    if (section === "inschrijvingen") {
      const id = /^\d{1,9}$/.test(key ?? "") ? Number(key) : 0;
      const current = id ? await db.prepare(`${REGISTRATION_SQL} WHERE r.id = ?1`).bind(id).first<RegistrationRow>() : null;
      if (!current) return NOT_FOUND("Onbekende inschrijving.");
      const event = (await loadEvent(db, current.event_id))!;
      // Wissen: alleen de hoofdbeheerder, in elke jaarstatus (eigen controle, vóór de wijkrechten hieronder).
      if (action === "wissen" && method === "POST") return isMain(actor) ? eraseRegistration(request, db, actor, current) : DENIED();
      const all = await allAssociationIds(db);
      if (!canSeeEvent(actor, event.id) || !mayRead(actor, all, current.association_id)) return DENIED();
      if (!action && method === "GET") return json((await toRegistrations(db, event, actor, [current]))[0]);
      if (!mayEdit(actor, current.association_id)) return DENIED();
      if (!action && method === "PATCH") return updateRegistration(request, db, actor, current, event);
      if (action === "annuleren" && method === "POST") return updateRegistration(request, db, actor, current, event, { status: "geannuleerd" });
      if (action === "intrekken" && method === "POST") return updateRegistration(request, db, actor, current, event, { withdraw: true });
      if (action === "positie" && method === "POST") return setRegistrationPosition(request, db, actor, current);
      return NOT_FOUND();
    }
    if (section === "locaties" && action === "positie" && method === "POST") {
      const id = /^\d{1,9}$/.test(key ?? "") ? Number(key) : 0;
      return setPosition(request, db, actor, id);
    }
    return NOT_FOUND();
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return fail(503, "NIET_GECONFIGUREERD", "De Garageverkoop is nog niet ingesteld: de databasemigratie 0020 ontbreekt.");
    throw error;
  }
}

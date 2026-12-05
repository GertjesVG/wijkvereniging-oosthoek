// Openbaar: /api/garageverkoop/... (ontwerp §5). Geen login; antwoorden bevatten uitsluitend toegelaten velden, nooit
// namen, e-mail, telefoon, opmerkingen of inschrijvings-id's van deelnemers.
//   GET  /api/garageverkoop                     het actuele geplande jaar (of year null = "Datum volgt")
//   GET  /api/garageverkoop/<jaar>/kaart        de openbare locaties
// Beide GET's staan 60 s in de Cloudflare-cache (Cache API) en in de browser (Cache-Control: public, max-age=60): een
// ingetrokken locatie verdwijnt binnen ±1 minuut en een drukke dag leest D1 hoogstens ±1.440 keer. Bezoekers schrijven
// niets in KV of D1 (alleen inschrijven en intrekken schrijven). Een aanvraag met Cache-Control: no-cache (harde
// vernieuwing, tests) slaat de cache over en ververst ze.
//   POST /api/garageverkoop/<jaar>/inschrijven  Turnstile, misbruikgrens, periode open, verplichte bevestigingen
//   POST /api/garageverkoop/<jaar>/intrekken    referentie + e-mail ⇒ publicatie ingetrokken; antwoord altijd gelijk
//   GET  /api/garageverkoop/logo/<wijk>         het logo van een wijk
// Bevestigingsmail: niet hier. De automatische ontvangstbevestiging zet de mailwachtrij klaar (server/communicatie.ts,
// queueGarageConfirmations), alleen met confirm_mail van het jaar én de schakelaar van de wijk aan (standaard uit).
import type { GarageRegistrationResponse, PublicGarage, WithdrawResponse } from "../src/garage/api.ts";
import { assignAssociation, officialStreet } from "../src/garage/wijk.ts";
import { STRATEN_BEERSE } from "../src/garage/straten-beerse.ts";
import { SOURCE_DETAILS, eventIdOf, flyerPublic, mapPublic, registrationState, yearOf } from "../src/garage/regels.ts";
import { connectionOf, errorMessage, fail, json, nowIso, readJson, sha256Hex, type Ctx, type Env } from "./basis.ts";
import {
  activeOf,
  cleanRegistration,
  eventAssociations,
  insertRegistration,
  loadEvent,
  loadRules,
  locateRegistration,
  logoPath,
  publicLocations,
  rememberConditions,
  saveRegistrationGeo,
  serveLogo,
  type EventRow,
  type GarageEnv,
} from "./garage.ts";
import { verifyTurnstile } from "./inschrijven.ts";
import { auditStatement } from "./toegang.ts";

const DAY_MS = 24 * 3600_000;
// Nieuwe inschrijvingen per internetaansluiting per dag (zoals de Sinterklaasinschrijving).
const MAX_REGISTRATIONS_PER_DAY = 5;
// Intrekpogingen per aansluiting per dag; daarboven gebeurt er stil niets (het antwoord blijft gelijk).
const MAX_WITHDRAWALS_PER_DAY = 20;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WITHDRAWN: WithdrawResponse = {
  ok: true,
  message: "Als het inschrijvingsnummer en het e-mailadres bij elkaar horen, staat dit adres niet meer op de kaart en op nieuwe flyers.",
};

const missingTable = (error: unknown) => errorMessage(error).includes("no such table");

const PUBLIC_CACHE = { "Cache-Control": "public, max-age=60" };

// Antwoord uit de Cloudflare-cache (60 s) of vers gemaakt. De sleutel is alleen het pad (zonder zoekdeel), zodat niemand de
// cache kan omzeilen met ?x=willekeurig. Alleen een 200 wordt bewaard. Zonder Cache API (tests, lokaal) gewoon vers.
async function cachedGet(request: Request, ctx: Ctx | undefined, make: () => Promise<Response>): Promise<Response> {
  const cache = typeof caches === "undefined" ? null : caches.default;
  const url = new URL(request.url);
  const key = new Request(`${url.origin}${url.pathname}`);
  const skip = /no-cache|no-store/i.test(request.headers.get("Cache-Control") ?? "") || request.headers.get("Pragma") === "no-cache";
  if (cache && !skip) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const copy = new Response(hit.body, hit);
        copy.headers.set("X-Garage-Cache", "HIT");
        return copy;
      }
    } catch {}
  }
  const response = await make();
  if (response.status === 200 && cache) {
    const store = cache.put(key, response.clone()).catch(() => {});
    if (ctx) ctx.waitUntil(store);
    else await store;
  }
  response.headers.set("X-Garage-Cache", cache ? (skip ? "BYPASS" : "MISS") : "OFF");
  return response;
}

const EMPTY: PublicGarage = {
  year: null,
  id: null,
  title: null,
  eventDate: null,
  startTime: null,
  endTime: null,
  registration: "closed",
  period: null,
  associations: [],
  texts: {},
  priceText: null,
  conditions: null,
  addressNotice: null,
  confirmedLocations: 0,
  mapPublic: false,
  flyerPublished: false,
  turnstileSiteKey: null,
};

async function current(env: Env): Promise<PublicGarage> {
  const db = env.DB;
  if (!db) return EMPTY;
  let event: EventRow | null;
  try {
    event = await db.prepare("SELECT * FROM garage_events WHERE status = 'gepland' ORDER BY year DESC LIMIT 1").first<EventRow>();
  } catch (error) {
    if (missingTable(error)) return EMPTY;
    throw error;
  }
  if (!event) return EMPTY;
  const associations = activeOf(await eventAssociations(db, event.id));
  const confirmed = await db
    .prepare(
      `SELECT COUNT(DISTINCT r.location_id) AS n FROM garage_registrations r JOIN garage_locations l ON l.id = r.location_id
       WHERE r.event_id = ?1 AND r.status IN ('goedgekeurd', 'bevestigd') AND l.association_id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(event.id, JSON.stringify(associations.map((a) => a.id)))
    .first<{ n: number }>();
  const configured = Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY);
  const registration = configured ? registrationState(event) : "closed";
  let texts = {};
  try {
    texts = JSON.parse(event.texts) ?? {};
  } catch {}
  return {
    year: event.year,
    id: event.id,
    title: event.title,
    eventDate: event.event_date,
    startTime: event.start_time,
    endTime: event.end_time,
    registration,
    period: event.reg_opens_at && event.reg_closes_at ? { opensAt: event.reg_opens_at, closesAt: event.reg_closes_at } : null,
    associations: associations.map((a) => ({ id: a.id, name: a.name, color: a.color, logo: logoPath(a) })),
    texts,
    priceText: event.price_text,
    conditions: event.conditions_text && event.conditions_version ? { text: event.conditions_text, version: event.conditions_version } : null,
    addressNotice:
      event.address_notice_text && event.address_notice_version ? { text: event.address_notice_text, version: event.address_notice_version } : null,
    confirmedLocations: confirmed?.n ?? 0,
    mapPublic: mapPublic(event),
    flyerPublished: flyerPublic(event),
    turnstileSiteKey: registration === "open" ? env.TURNSTILE_SITE_KEY! : null,
  };
}

async function map(env: Env, year: number) {
  const event = env.DB ? await loadEvent(env.DB, eventIdOf(year)) : null;
  if (!event || !mapPublic(event)) return fail(404, "NIET_GEVONDEN", "De kaart van deze garageverkoop is (nog) niet gepubliceerd.");
  return json(await publicLocations(env.DB!, event), 200, PUBLIC_CACHE);
}

// Telt de recente pogingen van deze aansluiting en noteert de nieuwe; true = over de grens.
async function overLimit(db: D1Database, request: Request, kind: string, max: number) {
  const client = (await sha256Hex(`garage-${kind}\n${connectionOf(request.headers.get("CF-Connecting-IP"))}`)).slice(0, 32);
  await db.prepare("DELETE FROM garage_submit_log WHERE created_at < ?1").bind(nowIso(-DAY_MS)).run();
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM garage_submit_log WHERE client_key = ?1 AND kind = ?2")
    .bind(client, kind)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= max) return true;
  await db.prepare("INSERT INTO garage_submit_log (client_key, kind, created_at) VALUES (?1, ?2, ?3)").bind(client, kind, nowIso()).run();
  return false;
}

async function response(db: D1Database, id: number): Promise<GarageRegistrationResponse> {
  const row = await db
    .prepare(
      `SELECT r.reference, r.association_id, a.name FROM garage_registrations r LEFT JOIN associations a ON a.id = r.association_id
       WHERE r.id = ?1`,
    )
    .bind(id)
    .first<{ reference: string; association_id: string | null; name: string | null }>();
  return {
    reference: row!.reference,
    review: row!.association_id === null,
    association: row!.association_id ? { id: row!.association_id, name: row!.name ?? row!.association_id } : null,
  };
}

async function register(request: Request, env: Env, year: number) {
  if (!env.DB || !env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY)
    return fail(503, "NIET_GECONFIGUREERD", "De inschrijving is nog niet beschikbaar.");
  const db = env.DB;
  const body = await readJson(request);
  if (!body) return fail(400, "VALIDATIE", "Ongeldige inzending.");
  const event = await loadEvent(db, eventIdOf(year));
  if (!event) return fail(404, "NIET_GEVONDEN", "Onbekende garageverkoop.");
  const { value, fields } = cleanRegistration(body);
  // De straat van het VERKOOPadres is een KEUZE uit de officiële straatnamen van Beerse (src/garage/straten-beerse.ts);
  // schrijfwijzen als "Dr Paul Janssenstraat" en "Dr. Paul Janssenstraat" zijn gelijk. Een straat die er niet in staat,
  // wordt geweigerd. Met een apart verkoopadres mag het woonadres ook buiten Beerse liggen.
  const official = officialStreet(STRATEN_BEERSE, value.street);
  if (value.street && !official && !value.sale) fields.street = "Kies een straat uit de lijst van Beerse.";
  if (value.sale) {
    const saleOfficial = officialStreet(STRATEN_BEERSE, value.sale.street);
    if (!saleOfficial) fields["sale.street"] = "Kies een straat uit de lijst van Beerse.";
    else value.sale.street = saleOfficial;
  }
  if (official) value.street = official;
  const submissionId = typeof body.submissionId === "string" ? body.submissionId.trim() : "";
  if (!uuid.test(submissionId)) fields.submissionId = "Ongeldige inzending. Laad de pagina opnieuw.";
  if (typeof body.website === "string" && body.website.trim()) fields.website = "Ongeldige inzending.";
  const confirmations = (body.confirmations && typeof body.confirmations === "object" ? body.confirmations : {}) as Record<string, unknown>;
  if (confirmations.conditions !== true) fields["confirmations.conditions"] = "Aanvaard de voorwaarden.";
  if (confirmations.privacy !== true) fields["confirmations.privacy"] = "Bevestig dat je de privacyverklaring gelezen hebt.";
  if (value.publish && event.address_notice_version && confirmations.addressNotice !== true)
    fields["confirmations.addressNotice"] = "Bevestig dat je adres op de openbare kaart en flyer mag, of kies 'niet publiek'.";
  if (typeof body.turnstileToken !== "string" || !body.turnstileToken) fields.turnstileToken = "De controle tegen spam ontbreekt.";
  const source = body.source === "qr" ? "qr" : "website";
  const sourceDetail = SOURCE_DETAILS.find((d) => d === body.sourceDetail) ?? null;
  if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });

  // Dezelfde inzending opnieuw (haperende verbinding): dezelfde inschrijving terug, maar alleen met hetzelfde e-mailadres.
  const again = await db.prepare("SELECT id, email FROM garage_registrations WHERE submission_id = ?1").bind(submissionId).first<{ id: number; email: string }>();
  if (again)
    return again.email.toLowerCase() === value.email.toLowerCase()
      ? json(await response(db, again.id), 200)
      : fail(409, "AL_ONTVANGEN", "Deze inschrijving werd al ontvangen. Neem contact op als er iets niet klopt.");

  const state = registrationState(event);
  if (state !== "open")
    return fail(423, "GESLOTEN", state === "upcoming" ? "De inschrijvingen zijn nog niet geopend." : "De inschrijvingen zijn gesloten.");
  if (body.conditionsVersion !== event.conditions_version)
    return fail(409, "VALIDATIE", "De voorwaarden zijn intussen aangepast. Laad de pagina opnieuw en lees ze na.");
  if (value.publish && event.address_notice_version && body.addressNoticeVersion !== event.address_notice_version)
    return fail(409, "VALIDATIE", "De uitleg over de openbare kaart is intussen aangepast. Laad de pagina opnieuw en lees ze na.");
  const ip = request.headers.get("CF-Connecting-IP");
  if (!(await verifyTurnstile(env, body.turnstileToken as string, ip)))
    return fail(403, "TURNSTILE", "De controle tegen spam is mislukt. Probeer het opnieuw.");
  if (await overLimit(db, request, "inschrijven", MAX_REGISTRATIONS_PER_DAY))
    return fail(429, "TE_VEEL_POGINGEN", "Er zijn vandaag al veel inschrijvingen via deze internetverbinding. Probeer morgen opnieuw of neem contact op.");

  // Wijk uit het verkoopadres; niet zeker ⇒ "Te controleren" (nooit geweigerd).
  const active = activeOf(await eventAssociations(db, event.id)).map((a) => a.id);
  const sale = value.sale ?? { street: value.street, houseNumber: value.houseNumber };
  const assigned = assignAssociation(await loadRules(db), sale.street, sale.houseNumber, active);
  if (assigned.street) {
    if (value.sale) value.sale.street = assigned.street;
    else value.street = assigned.street;
  }
  // Huisnummercontrole en positie bij het officiële adressenregister (Geolocation van Digitaal Vlaanderen, één aanroep, alleen
  // het adres; alleen een exacte treffer telt). Het adres bestaat niet ⇒ geen wijk gokken en geen positie: "Te controleren".
  // Dienst onbereikbaar ⇒ de wijk uit de regels blijft en de positie wordt later opgezocht (knop in het beheer).
  const geo = await locateRegistration(env, {
    street: value.street,
    house_number: value.houseNumber,
    box: value.box,
    sale_street: value.sale?.street ?? null,
    sale_number: value.sale?.houseNumber ?? null,
    sale_box: value.sale?.box ?? null,
  });
  const associationId = geo.addressUnknown ? null : assigned.associationId;
  let row: { id: number } | null;
  try {
    row = await insertRegistration(db, event, value, {
      submissionId,
      associationId,
      status: associationId ? "nieuw" : "te_controleren",
      conditionsVersion: event.conditions_version,
      addressNoticeVersion: value.publish && event.address_notice_version && confirmations.addressNotice === true ? event.address_notice_version : null,
      source,
    }).first<{ id: number }>();
  } catch (error) {
    // Gelijktijdig dezelfde inzending: de eerste wint.
    if (errorMessage(error).includes("submission_id")) {
      const same = await db.prepare("SELECT id FROM garage_registrations WHERE submission_id = ?1").bind(submissionId).first<{ id: number }>();
      if (same) return json(await response(db, same.id), 200);
    }
    throw error;
  }
  // De privacyverklaring is hierboven verplicht aangevinkt: het moment wordt bewaard (migratie 0025).
  await saveRegistrationGeo(db, row!.id, geo, sourceDetail, nowIso());
  // De tekst van de aanvaarde versie van de voorwaarden (migratie 0026); versie en moment staan al bij de inschrijving.
  await rememberConditions(db, event);
  return json(await response(db, row!.id), 201);
}

// Altijd hetzelfde antwoord, ook bij een fout nummer, fout e-mailadres of over de grens: zo kan niemand raden welke
// adressen meedoen.
async function withdraw(request: Request, env: Env, year: number) {
  const db = env.DB;
  const body = await readJson(request);
  if (db && body && !(await overLimit(db, request, "intrekken", MAX_WITHDRAWALS_PER_DAY))) {
    const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (reference && email) {
      const row = await db
        .prepare(
          `UPDATE garage_registrations SET publish = 0, publication_withdrawn_at = COALESCE(publication_withdrawn_at, ?4), updated_at = ?4
           WHERE event_id = ?1 AND upper(reference) = ?2 AND lower(email) = ?3 AND erased_at IS NULL RETURNING id, association_id`,
        )
        .bind(eventIdOf(year), reference, email, nowIso())
        .first<{ id: number; association_id: string | null }>();
      if (row) await auditStatement(db, null, "publicatie ingetrokken door deelnemer", `inschrijving ${row.id}`, eventIdOf(year), row.association_id).run();
    }
  }
  return json(WITHDRAWN);
}

export async function handleGaragePublic(request: Request, env: GarageEnv, path: string[], ctx?: Ctx) {
  const method = request.method;
  const [first, action, extra] = path;
  try {
    if (!first && method === "GET") return cachedGet(request, ctx, async () => json(await current(env), 200, PUBLIC_CACHE));
    if (first === "logo" && action && !extra && method === "GET") return serveLogo(env, action);
    const year = yearOf(first);
    if (year && !extra) {
      if (action === "kaart" && method === "GET") return cachedGet(request, ctx, () => map(env, year));
      if (action === "inschrijven" && method === "POST") return register(request, env, year);
      if (action === "intrekken" && method === "POST") return withdraw(request, env, year);
    }
    return fail(404, "NIET_GEVONDEN", "Onbekend adres.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", "De garageverkoop is nog niet ingesteld.");
    throw error;
  }
}

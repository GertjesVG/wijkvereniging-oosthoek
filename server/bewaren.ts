// Bewaren en wissen (beheer → Sinterklaasbeheer → "Bewaren en wissen"): per evenementjaar de bewaartermijn van de
// persoonsgegevens, het overzicht van wat er nog staat vóór het wissen, de schakelaar voor automatisch wissen en het
// logboek van uitgevoerde wissingen. Het wissen zelf staat in server/wissen.ts (lijst eraseSteps) en gebeurt met de
// bestaande opdracht POST /api/beheer/evenementen/<id>/wissen of, na akkoord van het bestuur, automatisch.
//
// Persoonsgegevens (namen, e-mailadressen, adressen en hun kaartlocaties) worden gewist; historiek zonder personen blijft
// altijd bewaard: gereden GPS-routes, routeplannen, aantallen en leeftijden, kleurplaten, foto's en evenementmateriaal.
//
//   GET   /api/beheer/bewaren              overzicht per evenement + logboek
//   PATCH /api/beheer/bewaren/<evenement>  { deleteBy?: "JJJJ-MM-DD", autoErase?: boolean, approved?: boolean }
//
// 2026 is een vaste editie (src/inschrijving/evenementen.ts): zijn goedgekeurde wisregel wijzigt hier niet.
// Automatisch wissen staat voor elk nieuw jaar UIT en gaat pas aan met uitdrukkelijk akkoord (approved: true) en een wisdatum
// die nog moet komen.
import { isFixedEdition, proposedDeleteBy, registrationEvents } from "../src/inschrijving/evenementen.ts";
import { validDay } from "../src/evenement/fase.ts";
import { errorMessage, fail, json, nowIso, readJson } from "./basis.ts";
import { countPersonalData, deleteByPassed, eraseLabels, logSetting, todayInBelgium } from "./wissen.ts";

type LogRow = { id: number; at: string; event_id: string; kind: string; detail: string | null };
type EventRow = { id: string; status: "open" | "closed"; erased: string | null };

const retentionMissing = (error: unknown) => errorMessage(error).includes("no such table: event_retention");

async function overview(db: D1Database) {
  const { results: rows } = await db
    .prepare("SELECT id, status, personal_data_erased_at AS erased FROM events")
    .all<EventRow>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const events = [];
  for (const config of Object.values(registrationEvents)) {
    const row = byId.get(config.id);
    const erased = row?.erased ?? null;
    events.push({
      id: config.id,
      title: config.title,
      year: Number(config.date.slice(0, 4)),
      date: config.date,
      status: row?.status ?? "closed",
      // Vast = goedgekeurd in de code (2026); niet te wijzigen in het beheer.
      fixed: isFixedEdition(config.id),
      deleteBy: config.deleteBy,
      proposedDeleteBy: proposedDeleteBy(Number(config.date.slice(0, 4))),
      autoErase: config.autoErase,
      deleteByPassed: deleteByPassed(config),
      personalDataErased: erased !== null,
      erasedAt: erased,
      counts: erased ? null : await countPersonalData(db, config.id),
    });
  }
  events.sort((a, b) => b.year - a.year);
  let log: { id: number; at: string; eventId: string; kind: string; detail: unknown }[] | null = null;
  try {
    const { results } = await db.prepare("SELECT id, at, event_id, kind, detail FROM erase_log ORDER BY id DESC LIMIT 40").all<LogRow>();
    log = results.map((r) => ({ id: r.id, at: r.at, eventId: r.event_id, kind: r.kind, detail: r.detail ? JSON.parse(r.detail) : null }));
  } catch (error) {
    if (!errorMessage(error).includes("no such table")) throw error;
  }
  return {
    // Het overzicht van aantallen en de lijst van soorten volgen de stappen in wissen.ts.
    labels: Object.fromEntries(eraseLabels()),
    events,
    log,
    // false = migratie 0018 ontbreekt: bewaartermijn per jaar en logboek zijn dan nog niet beschikbaar.
    settings: log !== null,
  };
}

async function updateRetention(request: Request, db: D1Database, eventId: string) {
  const config = Object.hasOwn(registrationEvents, eventId) ? registrationEvents[eventId] : undefined;
  if (!config) return fail(404, "NIET_GEVONDEN", "Onbekend evenement.");
  if (isFixedEdition(eventId))
    return fail(409, "VERBODEN", "Dit is een vaste editie met een door het bestuur goedgekeurde wisregel; die wijzigt hier niet.");
  const erased = await db.prepare("SELECT personal_data_erased_at AS erased FROM events WHERE id = ?1").bind(eventId).first<{ erased: string | null }>();
  if (erased?.erased) return fail(409, "VERBODEN", "De persoonsgegevens van dit evenement zijn al gewist.");
  const body = (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  let deleteBy = config.deleteBy;
  let autoErase = config.autoErase;
  if (Object.hasOwn(body, "deleteBy")) {
    const year = Number(config.date.slice(0, 4));
    if (!validDay(body.deleteBy)) fields.deleteBy = "Geef een geldige datum.";
    else if (body.deleteBy <= config.date) fields.deleteBy = "De wisdatum moet na het evenement liggen.";
    else if (Number(body.deleteBy.slice(0, 4)) > year + 5) fields.deleteBy = "Kies een wisdatum binnen vijf jaar na het evenement.";
    else deleteBy = body.deleteBy;
  }
  if (Object.hasOwn(body, "autoErase")) {
    if (typeof body.autoErase !== "boolean") fields.autoErase = "Ongeldige keuze.";
    else if (body.autoErase && body.approved !== true) fields.autoErase = "Automatisch wissen vraagt het uitdrukkelijke akkoord van het bestuur.";
    else autoErase = body.autoErase;
  }
  // Nooit meteen wissen door een instelling: automatisch wissen aanzetten kan alleen als de wisdatum nog moet komen.
  if (autoErase && deleteBy <= todayInBelgium()) fields.autoErase ??= "De wisdatum is al bereikt of voorbij; wis met de knop, of kies eerst een latere wisdatum.";
  if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Kijk de gemarkeerde velden na.", { fields });
  try {
    await db
      .prepare(
        `INSERT INTO event_retention (year, delete_by, auto_erase, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (year) DO UPDATE SET delete_by = ?2, auto_erase = ?3, updated_at = ?4`,
      )
      .bind(Number(config.date.slice(0, 4)), deleteBy, autoErase ? 1 : 0, nowIso())
      .run();
  } catch (error) {
    if (retentionMissing(error))
      return fail(503, "NIET_GECONFIGUREERD", "De bewaartermijn per jaar vraagt eerst de databasemigratie 0018.");
    throw error;
  }
  await logSetting(db, eventId, { deleteBy, autoErase, akkoordBestuur: autoErase ? true : undefined });
  // Meteen toepassen op de lijst van de server; een volgende aanvraag leest ze uit de database.
  registrationEvents[eventId] = { ...config, deleteBy, autoErase };
  return json(await overview(db));
}

export async function handleRetentionAdmin(request: Request, db: D1Database, path: string[]) {
  const [, key, ...rest] = path;
  if (!key && request.method === "GET") return json(await overview(db));
  if (key && !rest.length && request.method === "PATCH") return updateRetention(request, db, key);
  return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
}

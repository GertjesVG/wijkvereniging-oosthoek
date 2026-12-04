// Beheer-API onder /api/beheer/*. Toegang met één verenigingswachtwoord (Cloudflare-geheim ADMIN_PASSWORD, min. 16 tekens):
// na het inloggen een ondertekende sessiecookie (8 uur, alleen voor /api/beheer, HttpOnly, Secure, SameSite=Strict).
// Een nieuw wachtwoord maakt alle bestaande sessies ongeldig. Mislukte pogingen worden per kwartier begrensd.
import type { AdminEventSummary, AdminRegistration, MailStatus } from "../src/inschrijving/api.ts";
import { registrationEvents, type RegistrationEvent } from "../src/inschrijving/evenementen.ts";
import { fromBrusselsInput, registrationStatus, type RegistrationPeriod } from "../src/inschrijving/periode.ts";
import {
  addressKey,
  capacityGuard,
  childKey,
  errorMessage,
  fail,
  freePlaces,
  json,
  nowIso,
  periodOf,
  readJson,
  type Env,
} from "./basis.ts";
import { activate, actorFromCookie, actorOf, createSession, handleUsersAdmin, login, me, sessionCookie } from "./toegang.ts";
import { handleGarageAdmin } from "./garage.ts";
import { trustedUpload } from "./media.ts";
import { handleGpsAdmin } from "./gps.ts";
import { handleTextsAdmin } from "./teksten.ts";
import { handleEventAdmin, registerEventYears } from "./evenement.ts";
import { handleStatsAdmin } from "./bezoek.ts";
import { handleMediaAdmin } from "./media.ts";
import { handleGalleryAdmin } from "./galerij.ts";
import { handleStatusAdmin } from "./status.ts";
import { handleCommunicationAdmin, handleGarageCommunication, handleMailConnections } from "./communicatie.ts";
import { handleRoutesAdmin } from "./routes.ts";
import { CHILD_NAME_HINT, checkArea, cleanChildName, cleanEmail, cleanHouseNumber, cleanText } from "./validatie.ts";
import { handleRetentionAdmin } from "./bewaren.ts";
import { handleActivitiesAdmin } from "./activiteiten.ts";
import { deleteByPassed, eraseEvent, eraseExpired } from "./wissen.ts";
import { handleMapAdmin, loadMap, mapKey } from "./locaties.ts";
import { xlsx, type Sheet } from "./xlsx.ts";

// Sessies en accounts staan in server/toegang.ts (migratie 0020). createSession blijft hier beschikbaar voor de tests.
export { createSession };

// true ALLEEN voor een hoofdbeheerder (verenigingswachtwoord of account met die rol). Alle Sinterklaas-, media-, galerij-,
// GPS-, teksten-, statistieken-, routes-, bewaar-, status- en communicatieroutes gebruiken dit: een Garageverkoopgebruiker
// komt er dus nooit in. De Garageverkoop zelf gebruikt actorOf() met rol, wijk en rechten (server/garage.ts).
export async function validSession(env: Env, cookieHeader: string | null, nowMs = Date.now()) {
  return (await actorFromCookie(env, cookieHeader, nowMs))?.role === "hoofdbeheerder";
}

// Wijzigingen alleen als JSON vanaf de eigen site: een ander domein kan zo geen verzoek namaken.
export function trustedMutation(request: Request) {
  const origin = request.headers.get("Origin");
  return (
    (!origin || origin === new URL(request.url).origin) &&
    (request.headers.get("Content-Type") ?? "").startsWith("application/json")
  );
}

// ---------- Overzicht per evenement ----------

const SUMMARY_SQL = `SELECT e.id, e.status, e.capacity, e.capacity_limited AS limited, e.personal_data_erased_at AS erased,
  e.registration_opens_at AS opens_at, e.registration_closes_at AS closes_at,
  (SELECT COUNT(*) FROM participants p WHERE p.event_id = e.id AND p.status = 'active') AS active,
  (SELECT COUNT(*) FROM participants p WHERE p.event_id = e.id AND p.status = 'active' AND p.picked_up_at IS NOT NULL) AS picked_up,
  (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'active') AS registrations,
  (SELECT COUNT(*) FROM participants p WHERE p.event_id = e.id AND p.status = 'cancelled') AS cancelled,
  (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'active' AND r.address_review = 1) AS address_review,
  (SELECT json_group_array(json_array(a.age, a.n)) FROM (SELECT p.age, COUNT(*) AS n FROM participants p
     WHERE p.event_id = e.id AND p.status = 'active' AND p.age IS NOT NULL GROUP BY p.age) a) AS ages,
  (SELECT json_group_object(m.status, m.n) FROM (SELECT o.status, COUNT(*) AS n FROM mail_outbox o
     JOIN registrations r ON r.id = o.registration_id WHERE r.event_id = e.id GROUP BY o.status) m) AS mail
  FROM events e`;

type SummaryRow = {
  id: string;
  status: "open" | "closed";
  capacity: number;
  limited: number;
  erased: string | null;
  opens_at: string | null;
  closes_at: string | null;
  active: number;
  picked_up: number;
  registrations: number;
  cancelled: number;
  address_review: number;
  ages: string | null;
  mail: string | null;
};

function toSummary(row: SummaryRow): AdminEventSummary {
  const config = registrationEvents[row.id];
  const mail = { pending: 0, sending: 0, sent: 0, failed: 0, ...(row.mail ? JSON.parse(row.mail) : {}) };
  const available = freePlaces(row.limited, row.capacity, row.active);
  const period = periodOf(row);
  return {
    id: row.id,
    title: config.title,
    date: config.date,
    status: row.status,
    period,
    publicStatus:
      config.pendingDecisions.length || deleteByPassed(config) ? "closed" : registrationStatus(row.status, period, available),
    capacity: row.limited === 1 ? row.capacity : null,
    active: row.active,
    available,
    registrations: row.registrations,
    pickedUp: row.picked_up,
    mail: mail as Record<MailStatus, number>,
    personalDataErased: row.erased !== null,
    pendingDecisions: config.pendingDecisions,
    series: config.series,
    edition: Number(config.date.slice(0, 4)),
    cancelled: row.cancelled,
    ages: (JSON.parse(row.ages ?? "[]") as [number, number][])
      .map(([age, count]) => ({ age, count }))
      .sort((a, b) => a.age - b.age),
    addressReview: row.address_review,
    deleteBy: config.deleteBy,
    autoErase: config.autoErase,
    deleteByPassed: deleteByPassed(config),
  };
}

// Elk evenement uit evenementen.ts krijgt bij het eerste gebruik een databaserij (dicht, standaardmaximum of geen).
async function ensureEvents(db: D1Database) {
  await db.batch(
    Object.values(registrationEvents).map((e) =>
      db
        .prepare("INSERT OR IGNORE INTO events (id, capacity, capacity_limited) VALUES (?1, ?2, ?3)")
        .bind(e.id, e.defaultCapacity ?? 0, e.defaultCapacity === null ? 0 : 1),
    ),
  );
}

async function summaries(db: D1Database) {
  const { results } = await db.prepare(`${SUMMARY_SQL} ORDER BY e.id`).all<SummaryRow>();
  return results.filter((row) => registrationEvents[row.id]).map(toSummary);
}

async function summary(db: D1Database, eventId: string) {
  const row = await db.prepare(`${SUMMARY_SQL} WHERE e.id = ?1`).bind(eventId).first<SummaryRow>();
  return row ? toSummary(row) : null;
}

// De velden "Inschrijven vanaf" en "Inschrijven tot" in Belgische tijd; null = onvolledig, ongeldig of einde niet na begin.
function cleanPeriod(value: unknown): RegistrationPeriod | null {
  if (!value || typeof value !== "object") return null;
  const { opensAt, closesAt } = value as Record<string, unknown>;
  const opens = fromBrusselsInput(opensAt);
  const closes = fromBrusselsInput(closesAt);
  return opens && closes && opens < closes ? { opensAt: opens, closesAt: closes } : null;
}

async function updateEvent(request: Request, db: D1Database, eventId: string) {
  const body = (await readJson(request)) ?? {};
  const current = await summary(db, eventId);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekend evenement.");
  const period = body.period === undefined ? null : cleanPeriod(body.period);
  if (body.period !== undefined) {
    if (current.personalDataErased)
      return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist; de periode kan niet meer wijzigen.");
    if (!period)
      return fail(400, "VALIDATIE", "Vul een geldig begin en einde in (Belgische tijd). Het einde moet na het begin liggen.");
  }
  if (body.status !== undefined) {
    if (body.status !== "open" && body.status !== "closed")
      return fail(400, "VALIDATIE", "Ongeldige status.");
    if (body.status === "open" && current.personalDataErased)
      return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist; het kan niet opnieuw open.");
    if (body.status === "open" && current.pendingDecisions.length)
      return fail(409, "VERBODEN", `Nog niet vrijgegeven. Eerst goedkeuren: ${current.pendingDecisions.join("; ")}.`);
    if (body.status === "open" && current.deleteByPassed)
      return fail(409, "VERBODEN", "De wisdatum van dit evenement is bereikt; het kan niet meer open.");
    await db.prepare("UPDATE events SET status = ?2, updated_at = ?3 WHERE id = ?1").bind(eventId, body.status, nowIso()).run();
  }
  // capacity: null = geen maximum; een getal = maximum aantal actieve kinderen.
  if (body.capacity === null) {
    await db.prepare("UPDATE events SET capacity_limited = 0, updated_at = ?2 WHERE id = ?1").bind(eventId, nowIso()).run();
  } else if (body.capacity !== undefined) {
    const capacity = body.capacity;
    if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 0 || capacity > 10_000)
      return fail(400, "VALIDATIE", "Vul een geheel aantal tussen 0 en 10000 in, of laat het veld leeg voor geen maximum.");
    // Nooit lager dan het aantal ingeschreven kinderen; in één statement, dus ook juist bij gelijktijdige inschrijvingen.
    const result = await db
      .prepare(
        `UPDATE events SET capacity = ?2, capacity_limited = 1, updated_at = ?3 WHERE id = ?1
         AND ?2 >= (SELECT COUNT(*) FROM participants WHERE event_id = ?1 AND status = 'active')`,
      )
      .bind(eventId, capacity, nowIso())
      .run();
    if (!result.meta.changes)
      return fail(409, "VALIDATIE", "Het maximum kan niet lager dan het aantal ingeschreven kinderen.");
  }
  if (period)
    await db
      .prepare("UPDATE events SET registration_opens_at = ?2, registration_closes_at = ?3, updated_at = ?4 WHERE id = ?1")
      .bind(eventId, period.opensAt, period.closesAt, nowIso())
      .run();
  return json(await summary(db, eventId));
}

// ---------- Inschrijvingen ----------

const REGISTRATION_SQL = `SELECT r.id, r.event_id, r.reference, r.status, r.parent_name, r.email, r.street, r.house_number,
  r.co_parent, r.rules_version, r.rules_accepted_at, r.note, r.suspected_duplicate, r.address_review, r.created_at,
  o.status AS mail_status, o.attempts, o.last_error, o.sent_at
  FROM registrations r LEFT JOIN mail_outbox o ON o.registration_id = r.id`;

type RegistrationRow = {
  id: number;
  event_id: string;
  reference: string;
  status: "active" | "cancelled";
  parent_name: string;
  email: string;
  street: string | null;
  house_number: string | null;
  co_parent: number;
  rules_version: string | null;
  rules_accepted_at: string | null;
  note: string | null;
  suspected_duplicate: number;
  address_review: number;
  created_at: string;
  mail_status: MailStatus | null;
  attempts: number | null;
  last_error: string | null;
  sent_at: string | null;
};
type ParticipantRow = {
  id: number;
  registration_id: number;
  name: string;
  age: number | null;
  status: "active" | "cancelled";
  picked_up_at: string | null;
};

// De reden wordt telkens opnieuw bepaald uit het huidige adres; de vlag zelf staat in de database.
function addressReviewOf(row: RegistrationRow): AdminRegistration["addressReview"] {
  if (row.address_review !== 1) return null;
  const area = registrationEvents[row.event_id]?.area;
  return { reason: area && row.street && row.house_number ? checkArea(area, row.street, row.house_number).review : null };
}

function toRegistration(row: RegistrationRow, participants: ParticipantRow[]): AdminRegistration {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    parentName: row.parent_name,
    email: row.email,
    street: row.street,
    houseNumber: row.house_number,
    coParent: row.co_parent === 1,
    rulesAccepted:
      row.rules_version && row.rules_accepted_at ? { version: row.rules_version, at: row.rules_accepted_at } : null,
    note: row.note,
    suspectedDuplicate: row.suspected_duplicate === 1,
    addressReview: addressReviewOf(row),
    createdAt: row.created_at,
    mail: row.mail_status
      ? { status: row.mail_status, attempts: row.attempts ?? 0, lastError: row.last_error, sentAt: row.sent_at }
      : null,
    participants: participants
      .filter((p) => p.registration_id === row.id)
      .map((p) => ({ id: p.id, name: p.name, age: p.age, status: p.status, pickedUpAt: p.picked_up_at })),
  };
}

async function listRegistrations(db: D1Database, eventId: string) {
  const [registrations, participants] = await db.batch([
    db.prepare(`${REGISTRATION_SQL} WHERE r.event_id = ?1 ORDER BY r.id DESC`).bind(eventId),
    db.prepare("SELECT id, registration_id, name, age, status, picked_up_at FROM participants WHERE event_id = ?1 ORDER BY id").bind(eventId),
  ]);
  const people = participants.results as ParticipantRow[];
  return (registrations.results as RegistrationRow[]).map((row) => toRegistration(row, people));
}

async function registrationById(db: D1Database, id: number) {
  const [registration, participants] = await db.batch([
    db.prepare(`${REGISTRATION_SQL} WHERE r.id = ?1`).bind(id),
    db.prepare("SELECT id, registration_id, name, age, status, picked_up_at FROM participants WHERE registration_id = ?1 ORDER BY id").bind(id),
  ]);
  const row = registration.results[0] as RegistrationRow | undefined;
  return row ? toRegistration(row, participants.results as ParticipantRow[]) : null;
}

type Editable = RegistrationRow & { seq: number; address_key: string | null; erased: string | null };

async function editable(db: D1Database, id: number) {
  return db
    .prepare(
      `SELECT r.*, e.personal_data_erased_at AS erased FROM registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ?1`,
    )
    .bind(id)
    .first<Editable>();
}

// Voert een batch uit en vertaalt databasecontroles naar begrijpelijke meldingen.
async function apply(db: D1Database, statements: D1PreparedStatement[], registrationId: number) {
  try {
    await db.batch(statements);
  } catch (error) {
    const message = errorMessage(error);
    if (message.includes("volzet"))
      return fail(409, "VOLZET", "Het ingestelde maximum is bereikt. Verhoog of wis eerst het maximum.");
    if (message.includes("participants.event_id, participants.child_key"))
      return fail(409, "DUBBEL", "Dit kind is al actief ingeschreven bij dit evenement.");
    throw error;
  }
  return json(await registrationById(db, registrationId));
}

function ageFor(config: RegistrationEvent, value: unknown) {
  const range = config.participant.age;
  if (!range) return null;
  return typeof value === "number" && Number.isInteger(value) && value >= range.min && value <= range.max ? value : undefined;
}

async function updateRegistration(request: Request, db: D1Database, id: number) {
  const current = await editable(db, id);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (current.erased) return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist.");
  const body = (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  const next = { ...current };
  if (body.parentName !== undefined) {
    const value = cleanText(body.parentName, 2, 100);
    if (value) next.parent_name = value;
    else fields.parentName = "Vul een naam in (2 tot 100 tekens).";
  }
  if (body.email !== undefined) {
    const value = cleanEmail(body.email);
    if (value) next.email = value;
    else fields.email = "Vul een geldig e-mailadres in.";
  }
  if (body.street !== undefined) {
    const value = cleanText(body.street, 2, 100);
    if (value) next.street = value;
    else fields.street = "Vul een straat in.";
  }
  if (body.houseNumber !== undefined) {
    const value = cleanHouseNumber(body.houseNumber);
    if (value) next.house_number = value;
    else fields.houseNumber = "Vul een geldig huisnummer in.";
  }
  if (body.note !== undefined) {
    const value = body.note === null || body.note === "" ? "" : cleanText(body.note, 1, 500);
    if (value === null) fields.note = "Notitie is te lang (max. 500 tekens).";
    else next.note = value || null;
  }
  if (body.status !== undefined && body.status !== "active" && body.status !== "cancelled")
    fields.status = "Ongeldige status.";
  if (body.addressApproved !== undefined && body.addressApproved !== true) fields.addressApproved = "Ongeldige waarde.";
  if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });

  // Een gecorrigeerd adres wordt opnieuw beoordeeld; "adres goedgekeurd" haalt de vlag weg.
  const area = registrationEvents[current.event_id].area;
  if (area && next.street && next.house_number && (next.street !== current.street || next.house_number !== current.house_number)) {
    const place = checkArea(area, next.street, next.house_number);
    next.street = place.street;
    next.address_review = place.review ? 1 : 0;
  }
  if (body.addressApproved === true) next.address_review = 0;

  const now = nowIso();
  const address = next.street && next.house_number ? addressKey(next.street, next.house_number) : null;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE registrations SET parent_name = ?2, email = ?3, street = ?4, house_number = ?5, address_key = ?6, note = ?7,
           address_review = ?9, updated_at = ?8 WHERE id = ?1`,
      )
      .bind(id, next.parent_name, next.email, next.street, next.house_number, address, next.note, now, next.address_review),
  ];
  if (address !== current.address_key || next.email !== current.email) {
    const { results } = await db.prepare("SELECT id, name FROM participants WHERE registration_id = ?1").bind(id).all<{ id: number; name: string }>();
    for (const p of results)
      statements.push(
        db.prepare("UPDATE participants SET child_key = ?2, updated_at = ?3 WHERE id = ?1").bind(p.id, childKey(p.name, address, next.email), now),
      );
  }
  if (body.status && body.status !== current.status) {
    // Heractiveren zet alleen de kinderen terug die samen met de inschrijving geannuleerd werden, niet wie al apart geannuleerd was.
    statements.push(
      db.prepare("UPDATE registrations SET status = ?2 WHERE id = ?1").bind(id, body.status),
      body.status === "cancelled"
        ? db
            .prepare(
              `UPDATE participants SET status = 'cancelled', cancelled_with_registration = 1, picked_up_at = NULL, updated_at = ?2
               WHERE registration_id = ?1 AND status = 'active'`,
            )
            .bind(id, now)
        : db
            .prepare(
              `UPDATE participants SET status = 'active', cancelled_with_registration = 0, updated_at = ?2
               WHERE registration_id = ?1 AND cancelled_with_registration = 1`,
            )
            .bind(id, now),
    );
    if (body.status === "active") statements.push(capacityGuard(db, current.event_id));
  }
  return apply(db, statements, id);
}

async function addParticipant(request: Request, db: D1Database, id: number) {
  const current = await editable(db, id);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (current.erased) return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist.");
  if (current.status !== "active") return fail(409, "VERBODEN", "Heractiveer eerst de inschrijving.");
  const config = registrationEvents[current.event_id];
  const body = (await readJson(request)) ?? {};
  const name = cleanChildName(body.name);
  const age = ageFor(config, body.age);
  if (!name || age === undefined)
    return fail(400, "VALIDATIE", "Controleer naam en leeftijd.", {
      fields: { ...(!name && { name: CHILD_NAME_HINT }), ...(age === undefined && { age: "Ongeldige leeftijd." }) },
    });
  const now = nowIso();
  return apply(
    db,
    [
      db
        .prepare(
          `INSERT INTO participants (registration_id, event_id, name, age, child_key, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`,
        )
        .bind(id, current.event_id, name, age, childKey(name, current.address_key, current.email), now),
      capacityGuard(db, current.event_id),
    ],
    id,
  );
}

async function updateParticipant(request: Request, db: D1Database, participantId: number) {
  const participant = await db
    .prepare("SELECT id, registration_id, name, age, status, picked_up_at FROM participants WHERE id = ?1")
    .bind(participantId)
    .first<ParticipantRow>();
  if (!participant) return fail(404, "NIET_GEVONDEN", "Onbekende deelnemer.");
  const registration = await editable(db, participant.registration_id);
  if (!registration) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (registration.erased) return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist.");
  const config = registrationEvents[registration.event_id];
  const body = (await readJson(request)) ?? {};
  const fields: Record<string, string> = {};
  let name = participant.name;
  let age = participant.age;
  let status = participant.status;
  let pickedUp = participant.picked_up_at;
  if (body.name !== undefined) {
    const value = cleanChildName(body.name);
    if (value) name = value;
    else fields.name = CHILD_NAME_HINT;
  }
  if (body.age !== undefined) {
    const value = ageFor(config, body.age);
    if (value === undefined) fields.age = "Ongeldige leeftijd.";
    else age = value;
  }
  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "cancelled") fields.status = "Ongeldige status.";
    else if (body.status === "active" && registration.status !== "active")
      fields.status = "Heractiveer eerst de inschrijving.";
    else status = body.status;
  }
  if (body.pickedUp !== undefined) {
    if (typeof body.pickedUp !== "boolean") fields.pickedUp = "Ongeldige waarde.";
    else pickedUp = body.pickedUp ? (pickedUp ?? nowIso()) : null;
  }
  if (status !== "active") pickedUp = null;
  if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });
  const statements = [
    db
      .prepare(
        `UPDATE participants SET name = ?2, age = ?3, status = ?4, picked_up_at = ?5, child_key = ?6, updated_at = ?7,
           cancelled_with_registration = 0 WHERE id = ?1`,
      )
      .bind(participantId, name, age, status, pickedUp, childKey(name, registration.address_key, registration.email), nowIso()),
  ];
  if (status === "active" && participant.status !== "active") statements.push(capacityGuard(db, registration.event_id));
  return apply(db, statements, participant.registration_id);
}

// Zet de bevestiging opnieuw in de wachtrij met een nieuwe generatie: het script ziet een nieuw bericht-id.
async function resendConfirmation(db: D1Database, id: number) {
  const current = await editable(db, id);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (current.erased || current.status !== "active")
    return fail(409, "VERBODEN", "Alleen voor actieve inschrijvingen met bewaarde gegevens.");
  const row = await db
    .prepare(
      `INSERT INTO mail_outbox (registration_id, next_attempt_at) VALUES (?1, ?2)
       ON CONFLICT (registration_id) DO UPDATE SET generation = generation + 1, status = 'pending', attempts = 0,
         next_attempt_at = excluded.next_attempt_at, lease_until = NULL, last_error = NULL
       RETURNING id`,
    )
    .bind(id, nowIso())
    .first<{ id: number }>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  return json(await registrationById(db, id));
}

// Verwijdert één inschrijving definitief, met kinderen en mailopdracht; de beheerder bevestigt met het nummer.
// Het volgnummer wordt nooit opnieuw uitgegeven (events.next_seq). Na het wissen van de persoonsgegevens niet meer:
// dan telt de rij alleen nog voor de historiek.
async function deleteRegistration(request: Request, db: D1Database, id: number) {
  const current = await editable(db, id);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (current.erased) return fail(409, "VERBODEN", "De gegevens van dit evenement zijn gewist; de rij telt alleen nog voor de historiek.");
  const body = (await readJson(request)) ?? {};
  if (body.confirm !== current.reference)
    return fail(400, "VALIDATIE", `Typ het inschrijvingsnummer ${current.reference} om te bevestigen.`);
  await db.batch([
    db.prepare("UPDATE events SET next_seq = MAX(next_seq, ?2 + 1), updated_at = ?3 WHERE id = ?1").bind(current.event_id, current.seq, nowIso()),
    db.prepare("DELETE FROM mail_outbox WHERE registration_id = ?1").bind(id),
    db.prepare("DELETE FROM participants WHERE registration_id = ?1").bind(id),
    db.prepare("DELETE FROM registrations WHERE id = ?1").bind(id),
  ]);
  return json({ id, reference: current.reference });
}

// ---------- Export en wissen ----------

// Tijdstip uit de database (UTC) in Belgische tijd, zoals in het beheer: "2026-11-03 14:05".
export function belgianTime(iso: unknown) {
  if (typeof iso !== "string" || !iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

const LOCATION_LABEL: Record<string, string> = {
  gevonden: "gevonden",
  handmatig: "handmatig aangeduid",
  onzeker: "onzeker",
  niet_gevonden: "niet gevonden",
};

// Excel-bestand met twee bladen: "Kinderen" (één regel per kind, ook geannuleerde, plus inschrijvingen zonder kind) en
// "Adressen" (unieke adressen met hun actieve kinderen, met dezelfde nummers als de kaart en de afdruk).
async function exportXlsx(db: D1Database, config: RegistrationEvent) {
  const { results } = await db
    .prepare(
      `SELECT r.reference, r.status AS registration_status, r.parent_name, r.email, r.street, r.house_number, r.address_review,
         p.name, p.age, p.status, p.picked_up_at, o.status AS mail_status, r.suspected_duplicate, r.note, r.created_at,
         r.co_parent, r.rules_version, r.rules_accepted_at
       FROM registrations r LEFT JOIN participants p ON p.registration_id = r.id LEFT JOIN mail_outbox o ON o.registration_id = r.id
       WHERE r.event_id = ?1 ORDER BY r.seq, p.id`,
    )
    .bind(config.id)
    .all<Record<string, unknown>>();
  const map = config.area ? await loadMap(db, config) : null;
  const numberOf = new Map(map?.addresses.map((a) => [a.key, a.nr]) ?? []);
  const header = [
    "Inschrijvingsnummer",
    "Status inschrijving",
    "Ouder/verantwoordelijke",
    "E-mail",
    "Straat",
    "Huisnummer",
    "Adres nakijken",
    "Naam",
    "Leeftijd op evenementdag",
    "Status deelnemer",
    "Cadeau afgehaald",
    "Mailstatus",
    "Mogelijk dubbel",
    "Notitie",
    "Ingeschreven op",
    "Adres van andere ouder (co-ouderschap)",
    "Reglementversie",
    "Reglement aanvaard op",
    "Adresnummer op de kaart",
  ];
  const rows = results.map((r) => {
    const active = r.registration_status === "active" && r.status === "active";
    const address = typeof r.street === "string" && typeof r.house_number === "string" ? mapKey(r.street, r.house_number) : null;
    return [
      r.reference as string,
      r.registration_status === "active" ? "actief" : "geannuleerd",
      r.parent_name as string,
      r.email as string,
      r.street as string | null,
      r.house_number as string | null,
      r.address_review ? "ja" : "nee",
      // Een inschrijving zonder kind (bv. alle kinderen apart verwijderd) staat er ook in, met lege kindvelden.
      (r.name as string | null) ?? "(geen kind)",
      r.age as number | null,
      r.status === null ? "" : r.status === "active" ? "actief" : "geannuleerd",
      r.status === null ? "" : r.picked_up_at ? "ja" : "nee",
      r.mail_status as string | null,
      r.suspected_duplicate ? "ja" : "nee",
      r.note as string | null,
      belgianTime(r.created_at),
      r.co_parent ? "ja" : "nee",
      r.rules_version as string | null,
      belgianTime(r.rules_accepted_at),
      active && address ? numberOf.get(address) : null,
    ];
  });
  const sheets: Sheet[] = [{ name: "Kinderen", header, rows }];
  if (map)
    sheets.push({
      name: "Adressen",
      header: [
        "Nr",
        "Straat",
        "Huisnummer",
        "Bus",
        "Postcode",
        "Gemeente",
        "Aantal kinderen",
        "Kinderen",
        "Inschrijvingen",
        "Adres nakijken",
        "Kaartlocatie",
        "Adres volgens Adressenregister",
        "Breedtegraad",
        "Lengtegraad",
      ],
      rows: map.addresses.map((a) => [
        a.nr,
        a.street,
        a.number,
        a.box,
        // Alleen als het Adressenregister het adres exact zo kent; anders leeg (niets verzinnen).
        a.location?.matched ? map.postcode : null,
        a.location?.matched ? map.municipality : null,
        a.children.length,
        a.children.map((c) => (c.age === null ? c.name : `${c.name} (${c.age})`)).join(", "),
        a.registrations.map((r) => r.reference).join(", "),
        a.addressReview ? "ja" : "nee",
        a.location ? LOCATION_LABEL[a.location.status] : "nog niet opgezocht",
        a.location?.matched ?? null,
        a.location?.lat ?? null,
        a.location?.lon ?? null,
      ]),
    });
  return new Response(xlsx(sheets), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${config.id}-inschrijvingen.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Na het evenement: namen, e-mail en adressen wissen; aantallen en leeftijden blijven voor de historiek (zie wissen.ts).
async function erase(request: Request, db: D1Database, eventId: string) {
  const body = (await readJson(request)) ?? {};
  if (body.confirm !== "WISSEN") return fail(400, "VALIDATIE", "Typ WISSEN om te bevestigen.");
  const current = await summary(db, eventId);
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekend evenement.");
  if (current.status !== "closed") return fail(409, "VERBODEN", "Sluit eerst de inschrijvingen.");
  await eraseEvent(db, eventId, "handmatig");
  return json(await summary(db, eventId));
}

// ---------- Router ----------

export async function handleAdmin(request: Request, env: Env, path: string[]) {
  if (!env.DB || !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 16)
    return fail(503, "NIET_GECONFIGUREERD", "Het beheer is nog niet ingesteld.");
  const db = env.DB;
  const method = request.method;
  // Kleurplaten, galerij en communicatie hebben een eigen controle op sessie en herkomst (uploads zijn geen JSON).
  // Een aangemelde Garageverkoopgebruiker krijgt daar 403; hun eigen controle (validSession) laat hem toch nooit binnen.
  if (path[0] === "media" || path[0] === "galerij" || path[0] === "communicatie") {
    const actor = await actorOf(request, env);
    if (actor && actor.role !== "hoofdbeheerder") return fail(403, "VERBODEN", "Hiervoor heb je geen toegang.");
    // Kleurplaten en afbeeldingen (server/media.ts).
    if (path[0] === "media") return handleMediaAdmin(request, env, path);
    // Kleurplatengalerij (server/galerij.ts): de scans zijn ruwe bytes.
    if (path[0] === "galerij") return handleGalleryAdmin(request, env, path);
    // Evenementencommunicatie (server/communicatie.ts): afbeeldingen zijn ruwe bytes.
    return handleCommunicationAdmin(request, env, path);
  }
  // Garageverkoop: alleen het logo van een wijk is een upload met ruwe bytes (eigen kop, zoals bij media).
  // Vaste activiteiten: een eigen beeld of flyer is ook een upload met ruwe bytes.
  const upload =
    (path[0] === "garage" || path[0] === "activiteiten") && method === "POST" && !(request.headers.get("Content-Type") ?? "").startsWith("application/json");
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request))) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  const [section, key, action] = path;
  if (section === "login" && !key && method === "POST") return login(request, env);
  if (section === "logout" && !key && method === "POST")
    return json(null, 204, { "Set-Cookie": sessionCookie("", 0) });
  // Activeren met de code uit een uitnodiging (server/toegang.ts): zonder aanmelding.
  if (section === "activeren" && !key && method === "POST") return activate(request, env);
  const actor = await actorFromCookie(env, request.headers.get("Cookie"));
  if (!actor) return fail(401, "NIET_INGELOGD", "Log opnieuw in.");
  // Wie is aangemeld (menu); Garageverkoop met rol, wijk en rechten (server/garage.ts).
  if (section === "ik" && !key && method === "GET") return json(me(actor));
  // Evenementencommunicatie van de Garageverkoop (server/communicatie.ts): eigen controle op rol, wijk en rechten.
  if (section === "garage" && key === "communicatie") return handleGarageCommunication(request, env, actor, path);
  // E-mailverbinding per wijk (migratie 0024, server/mailverbinding.ts): eigen controle op rol en wijk.
  if (section === "garage" && key === "mailverbindingen") return handleMailConnections(request, env, actor, path);
  if (section === "garage") return handleGarageAdmin(request, env, actor, path);
  // Al de rest (Sinterklaas, website, statistieken, gebruikers) alleen voor een hoofdbeheerder.
  if (actor.role !== "hoofdbeheerder") return fail(403, "VERBODEN", "Hiervoor heb je geen toegang.");
  // Vaste activiteiten zoals Breien & Spellen (server/activiteiten.ts).
  if (section === "activiteiten") return handleActivitiesAdmin(request, env, path);
  // Gebruikersbeheer (server/toegang.ts).
  if (section === "gebruikers") return handleUsersAdmin(request, env, actor, path);
  // Inschrijvingen van de jaren uit het Sinterklaasbeheer (sinterklaas-<jaar>) aanmelden (server/evenement.ts).
  await registerEventYears(db);

  // Live GPS: status, Start en Stop (server/gps.ts).
  if (section === "gps" && !key) return handleGpsAdmin(request, env, db);
  // Sinterklaasbeheer: evenementjaren, fasen, afsluiten en heropenen (server/evenement.ts).
  if (section === "sinterklaas") return handleEventAdmin(request, db, path);
  // Teksten van de website (server/teksten.ts).
  if (section === "teksten") return handleTextsAdmin(request, db, path);
  // Bezoekersstatistieken (server/bezoek.ts).
  if (section === "statistieken") return handleStatsAdmin(request, db, path);
  if (section === "routes") return handleRoutesAdmin(request, db, path); // Gereden routes (server/routes.ts).
  if (section === "bewaren") return handleRetentionAdmin(request, db, path); // Bewaartermijn en wissen (server/bewaren.ts).
  if (section === "status") return handleStatusAdmin(request, env, path); // Opslaggebruik en verbindingsstatus (server/status.ts).
  if (section === "evenementen") {
    await ensureEvents(db);
    await eraseExpired(db);
    if (!key && method === "GET") return json(await summaries(db));
    const config = key && Object.hasOwn(registrationEvents, key) ? registrationEvents[key] : undefined;
    if (!config) return fail(404, "NIET_GEVONDEN", "Onbekend evenement.");
    if (!action && method === "PATCH") return updateEvent(request, db, config.id);
    if (action === "inschrijvingen" && method === "GET") return json(await listRegistrations(db, config.id));
    if (action === "export" && method === "GET" && path.length === 3) return exportXlsx(db, config);
    if (action === "wissen" && method === "POST") return erase(request, db, config.id);
    // Kinderen op kaart (server/locaties.ts).
    if (action === "kaart" && path.length <= 4) return handleMapAdmin(request, env, db, config, path[3]);
  }
  const id = Number(key);
  if (Number.isInteger(id) && id > 0 && path.length <= 3) {
    if (section === "inschrijvingen" && !action && method === "PATCH") return updateRegistration(request, db, id);
    if (section === "inschrijvingen" && !action && method === "DELETE") return deleteRegistration(request, db, id);
    if (section === "inschrijvingen" && action === "deelnemers" && method === "POST") return addParticipant(request, db, id);
    if (section === "inschrijvingen" && action === "mail" && method === "POST") return resendConfirmation(db, id);
    if (section === "deelnemers" && !action && method === "PATCH") return updateParticipant(request, db, id);
  }
  return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
}

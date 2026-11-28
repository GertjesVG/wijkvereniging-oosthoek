// Bewaartermijn: namen, e-mailadressen en adressen worden na het evenement gewist; aantallen, leeftijden en
// afhaalcijfers blijven voor de historiek per editie. Wissen gebeurt met de knop in het beheer, of automatisch
// vanaf de wisdatum zodra de vereniging dat goedkeurt (autoErase in src/inschrijving/evenementen.ts; voor volgende
// jaren per jaar instelbaar in "Bewaren en wissen", server/bewaren.ts).
//
// PERSOONSGEGEVENS WISSEN = de lijst `eraseSteps` hieronder. Een nieuwe tabel met persoonsgegevens per evenement
// (bv. verzendregistraties van een nieuwsbrief) krijgt hier ÉÉN nieuwe stap met drie dingen: labels voor het
// overzicht, een telling (wat staat er nog) en de wisinstructies. De wisknop, het automatisch wissen, het overzicht
// van aantallen vóór het wissen en het logboek gebruiken allemaal alleen deze lijst; daarbuiten hoeft niets aan te
// passen. Geen persoonsgegevens maar historiek (GPS-routes, routeplannen, aantallen, kleurplaten, foto's)? Dan geen
// stap: dat blijft altijd bewaard.
import { registrationEvents, type RegistrationEvent } from "../src/inschrijving/evenementen.ts";
import { errorMessage, nowIso } from "./basis.ts";
import { registerEventYears } from "./evenement.ts";

// De datum van vandaag in België, als JJJJ-MM-DD (zelfde vorm als deleteBy).
export function todayInBelgium(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export const deleteByPassed = (config: RegistrationEvent, today = todayInBelgium()) => today >= config.deleteBy;

// Evenementen die de server nu zelf moet wissen: alleen met akkoord (autoErase) en vanaf de wisdatum.
export const dueForAutoErase = (events: RegistrationEvent[], today = todayInBelgium()) =>
  events.filter((e) => e.autoErase && deleteByPassed(e, today)).map((e) => e.id);

// Eén stap van het wissen. count = één SELECT met per sleutel van `labels` één kolom (aantal dat er nog staat);
// erase = de statements die de persoonsgegevens van dat evenement wissen of onleesbaar maken.
export type EraseStep = {
  key: string;
  // Sleutel van de telling → label in het overzicht ("Kinderen (namen)").
  labels: Record<string, string>;
  count: (db: D1Database, eventId: string) => D1PreparedStatement;
  erase: (db: D1Database, eventId: string, now: string) => D1PreparedStatement[];
};

export const eraseSteps: EraseStep[] = [
  {
    key: "kinderen",
    labels: { children: "Kinderen (namen)" },
    count: (db, eventId) => db.prepare("SELECT COUNT(*) AS children FROM participants WHERE event_id = ?1 AND name <> '[gewist]'").bind(eventId),
    erase: (db, eventId, now) => [
      db.prepare("UPDATE participants SET name = '[gewist]', child_key = 'gewist:' || id, updated_at = ?2 WHERE event_id = ?1").bind(eventId, now),
    ],
  },
  {
    // De rijen blijven (alleen status en foutmelding, geen adres of tekst): ze tellen mee in de cijfers van de mailwachtrij.
    key: "verzendregistraties",
    labels: { mailRecords: "Verzendregistraties van bevestigingsmails" },
    count: (db, eventId) =>
      db
        .prepare("SELECT COUNT(*) AS mailRecords FROM mail_outbox WHERE registration_id IN (SELECT id FROM registrations WHERE event_id = ?1)")
        .bind(eventId),
    erase: (db, eventId) => [
      db
        .prepare(
          `UPDATE mail_outbox SET
             last_error = CASE WHEN status IN ('pending', 'sending') THEN 'Gegevens gewist vóór verzending.' ELSE NULL END,
             status = CASE WHEN status IN ('pending', 'sending') THEN 'failed' ELSE status END, lease_until = NULL
           WHERE registration_id IN (SELECT id FROM registrations WHERE event_id = ?1)`,
        )
        .bind(eventId),
    ],
  },
  {
    key: "inschrijvingen",
    labels: { registrations: "Inschrijvingen (naam ouder)", emails: "E-mailadressen", addresses: "Adressen (straat en huisnummer)" },
    count: (db, eventId) =>
      db
        .prepare(
          `SELECT COALESCE(SUM(parent_name <> '[gewist]'), 0) AS registrations,
             COUNT(DISTINCT CASE WHEN email <> '[gewist]' THEN lower(email) END) AS emails,
             COALESCE(SUM(street IS NOT NULL), 0) AS addresses FROM registrations WHERE event_id = ?1`,
        )
        .bind(eventId),
    erase: (db, eventId, now) => [
      db
        .prepare(
          `UPDATE registrations SET parent_name = '[gewist]', email = '[gewist]', street = NULL, house_number = NULL,
             address_key = NULL, note = NULL, updated_at = ?2 WHERE event_id = ?1`,
        )
        .bind(eventId, now),
    ],
  },
  {
    // Evenementencommunicatie (migratie 0017, server/communicatie.ts): de adressen in de verzendregistraties en de
    // uitsluitingen van dit evenement. Tellingen en statussen blijven; wat nog wachtte, wordt overgeslagen.
    key: "evenementmails",
    labels: { newsletterRecords: "Verzendregistraties en uitsluitingen van evenementmails" },
    count: (db, eventId) =>
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM comm_recipients WHERE email <> '[gewist]' AND send_id IN
             (SELECT s.id FROM comm_sends s JOIN comm_newsletters n ON n.id = s.newsletter_id WHERE n.event_id = ?1))
           + (SELECT COUNT(*) FROM comm_exclusions WHERE email <> '[gewist]' AND newsletter_id IN
             (SELECT id FROM comm_newsletters WHERE event_id = ?1)) AS newsletterRecords`,
        )
        .bind(eventId),
    erase: (db, eventId, now) => [
      db
        .prepare(
          `UPDATE comm_recipients SET email = '[gewist]', lease_until = NULL, updated_at = ?2,
             reason = CASE WHEN status IN ('wachtend', 'in_verwerking') THEN 'Gegevens gewist vóór verzending' ELSE reason END,
             status = CASE WHEN status IN ('wachtend', 'in_verwerking') THEN 'overgeslagen' ELSE status END
           WHERE send_id IN (SELECT s.id FROM comm_sends s JOIN comm_newsletters n ON n.id = s.newsletter_id WHERE n.event_id = ?1)`,
        )
        .bind(eventId, now),
      db
        .prepare("UPDATE comm_exclusions SET email = '[gewist]' WHERE newsletter_id IN (SELECT id FROM comm_newsletters WHERE event_id = ?1)")
        .bind(eventId),
    ],
  },
  {
    // De kaartlocaties van de adressen (beheer → "Kinderen op kaart", migratie 0011).
    key: "adreslocaties",
    labels: { addressLocations: "Adreslocaties op de kaart" },
    count: (db, eventId) => db.prepare("SELECT COUNT(*) AS addressLocations FROM address_locations WHERE event_id = ?1").bind(eventId),
    erase: (db, eventId) => [db.prepare("DELETE FROM address_locations WHERE event_id = ?1").bind(eventId)],
  },
];

export type EraseCounts = Record<string, number>;

// Sleutel → label voor het overzicht, in de volgorde van de stappen.
export const eraseLabels = (): [string, string][] => eraseSteps.flatMap((s) => Object.entries(s.labels));

// Wat er nu nog aan persoonsgegevens van dit evenement staat, per soort (voor de waarschuwing vóór het wissen).
// Een stap waarvan de tabel ontbreekt (migratie nog niet toegepast) telt als 0.
export async function countPersonalData(db: D1Database, eventId: string): Promise<EraseCounts> {
  const counts: EraseCounts = {};
  for (const step of eraseSteps) {
    let row: Record<string, number | null> | null = null;
    try {
      row = await step.count(db, eventId).first<Record<string, number | null>>();
    } catch (error) {
      if (!errorMessage(error).includes("no such table")) throw error;
    }
    for (const key of Object.keys(step.labels)) counts[key] = Number(row?.[key] ?? 0);
  }
  return counts;
}

export function eraseStatements(db: D1Database, eventId: string, now: string) {
  return [
    ...eraseSteps.flatMap((step) => step.erase(db, eventId, now)),
    // In dezelfde batch dicht: een gewist evenement kan nooit open blijven, ook niet bij een gelijktijdige wijziging.
    db.prepare("UPDATE events SET status = 'closed', personal_data_erased_at = ?2, updated_at = ?2 WHERE id = ?1").bind(eventId, now),
    // Ook de kortlopende misbruiklogboeken (gehashte internetadressen).
    db.prepare("DELETE FROM login_attempts"),
    db.prepare("DELETE FROM submit_log"),
  ];
}

export type EraseMode = "handmatig" | "automatisch";

// Logboek (migratie 0018): alleen aantallen, nooit persoonsgegevens. Zonder die tabel gaat alles gewoon door.
export async function logSetting(db: D1Database, eventId: string, detail: Record<string, unknown>) {
  try {
    await db
      .prepare("INSERT INTO erase_log (at, event_id, kind, detail) VALUES (?1, ?2, 'instelling', ?3)")
      .bind(nowIso(), eventId, JSON.stringify(detail))
      .run();
  } catch (error) {
    if (!errorMessage(error).includes("no such table")) throw error;
  }
}

// Wist de persoonsgegevens van één evenement (alle stappen) en schrijft in dezelfde batch het logboek met de aantallen
// die er stonden. Geeft die aantallen terug. Al gewist: opnieuw uitvoeren is onschadelijk en komt niet nogmaals in het logboek.
export async function eraseEvent(db: D1Database, eventId: string, mode: EraseMode): Promise<EraseCounts> {
  const now = nowIso();
  const counts = await countPersonalData(db, eventId);
  const before = await db.prepare("SELECT personal_data_erased_at AS erased FROM events WHERE id = ?1").bind(eventId).first<{ erased: string | null }>();
  const statements = eraseStatements(db, eventId, now);
  if (before?.erased) {
    await db.batch(statements);
    return counts;
  }
  const entry = db
    .prepare("INSERT INTO erase_log (at, event_id, kind, detail) VALUES (?1, ?2, ?3, ?4)")
    .bind(now, eventId, `gewist-${mode}`, JSON.stringify(counts));
  try {
    await db.batch([...statements, entry]);
  } catch (error) {
    // Zonder migratie 0018 geen logboek; het wissen zelf mag daar niet van afhangen (de batch is dan teruggedraaid).
    if (!errorMessage(error).includes("no such table: erase_log")) throw error;
    await db.batch(statements);
  }
  return counts;
}

// Sluit en wist elk evenement waarvan de wisdatum bereikt is en dat automatisch gewist mag worden. Draait bij elke
// wachtrijronde van het Apps Script (elke 5 minuten) en bij het beheeroverzicht; al gewiste evenementen blijven ongemoeid.
export async function eraseExpired(db: D1Database) {
  // De misbruiklogboeken blijven hoogstens een dag staan (belofte in de privacyverklaring), ook als er daarna geen
  // nieuwe inschrijving of aanmelding meer komt die ze zou opruimen.
  const dayAgo = nowIso(-24 * 3600_000);
  await db.batch([
    db.prepare("DELETE FROM submit_log WHERE created_at < ?1").bind(dayAgo),
    db.prepare("DELETE FROM login_attempts WHERE attempted_at < ?1").bind(dayAgo),
  ]);
  // Ook de edities uit het Sinterklaasbeheer (sinterklaas-<jaar>) hebben een wisdatum.
  await registerEventYears(db);
  const due = dueForAutoErase(Object.values(registrationEvents));
  if (!due.length) return;
  const { results } = await db
    .prepare("SELECT id FROM events WHERE personal_data_erased_at IS NULL AND id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(due))
    .all<{ id: string }>();
  for (const { id } of results) await eraseEvent(db, id, "automatisch");
}

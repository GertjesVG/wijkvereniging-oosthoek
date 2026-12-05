// Evenementencommunicatie: evenementmails samenstellen, testen, goedkeuren, plannen en versturen (migratie 0017).
// Er is geen tweede mailsysteem: het bestaande Apps Script (mail/apps-script.js) haalt na de bevestigingsmails ook deze
// mails op (POST /api/mail/nieuwsbrief/wachtrij), verstuurt ze met MailApp en meldt het resultaat
// (POST /api/mail/nieuwsbrief/resultaat). De afbeeldingen haalt het op via GET /api/mail/nieuwsbrief/afbeelding/<sleutel>.
// Alle drie alleen met het gedeelde geheim MAIL_API_TOKEN (Bearer), net als de bevestigingsmails.
//
// Betrouwbaarheid:
// - Per goedgekeurde versie hoogstens één definitieve verzendactie (unieke index); de browser stuurt een eigen sleutel mee
//   tegen dubbelklikken. Elk uniek adres staat één keer in een actie, elk bericht gaat naar één ontvanger.
// - Ophalen claimt met één UPDATE … RETURNING en een lease. Een lease die verloopt zonder terugmelding wordt "onzeker" en
//   wordt NOOIT automatisch opnieuw verstuurd (de mail kan vertrokken zijn). Alleen "mislukt" (MailApp gaf een fout) kan
//   opnieuw in de wachtrij, met een aparte, bevestigde knop en een nieuwe verzendsleutel.
// - Het script onthoudt elke verstuurde verzendsleutel en verstuurt die nooit opnieuw.
// - MailApp geeft geen bericht-ID terug: we bewaren de eigen verzendsleutel en het tijdstip; provider_message_id blijft
//   leeg. "Door Gmail aanvaard" betekent dat Gmail het bericht aannam, niet dat het afgeleverd is.
// Gepland en "automatisch na afloop" beslist de server bij het ophalen door het script: dat werkt ook zonder iemand
// aangemeld. Een evenement afsluiten verstuurt op zichzelf nooit iets.
//
// Garageverkoop (migratie 0021, onderaan dit bestand): dezelfde tabellen, wachtrij en script, met een eigen ingang
// /api/beheer/garage/communicatie/... die rol, wijk en rechten van de aangemelde gebruiker controleert. De ingang
// /api/beheer/communicatie/... blijft voor de hoofdbeheerder en toont of opent nooit een Garageverkoopmail.
//
// Mail per wijk (migratie 0024, server/mailverbinding.ts): elk bericht krijgt bij het klaarzetten een afzender
// (comm_recipients.sender). Een garagemail vertrekt via de verbinding van de wijk van de inschrijving (een gezamenlijke
// mail dus per wijk); al de rest (Sinterklaas, uitnodigingen) via de centrale Oosthoek-verbinding (sender NULL). Elke
// verbinding haalt, meldt en downloadt uitsluitend haar eigen berichten en beelden; een bericht van een wijk zonder
// (werkende of actieve) verbinding blijft veilig wachten en vertrekt NOOIT via een andere wijk. Zonder migratie 0024 gaat
// alles zoals vroeger via de centrale verbinding.
import { errorMessage, fail, json, nowIso, sha256Hex, type Env } from "./basis.ts";
import { trustedMutation, validSession } from "./beheer.ts";
import { activeOf, eventAssociations, logoPath, saleAddress } from "./garage.ts";
import { auditStatement } from "./toegang.ts";
import {
  CENTRAL,
  keySetOf,
  loadConnections,
  newKey,
  recordContact,
  recordResults,
  stateOf,
  type ConnectionRow,
  type Connections,
  type ScriptCaller,
  type ScriptInfo,
} from "./mailverbinding.ts";
import { canEditIn, canSeeEvent, isMain, personalScope, seesUnassigned, type Actor } from "../src/garage/regels.ts";
import type { GarageStatus } from "../src/garage/api.ts";
import {
  GARAGE_EVENT_KEY,
  GARAGE_TEMPLATE_KIND,
  GARAGE_TEMPLATE_LABELS,
  GARAGE_WEBSITE_URL,
  cleanStatuses,
  defaultStatuses,
  garageDefaultContent,
  garageValues,
  hasPersonalFields,
  isGarageEvent,
  isGarageTemplate,
  isTransactional,
  perRegistration,
  personalize,
  sampleValues,
  type GarageEventInfo,
  type GarageTemplate,
  type PersonalValues,
} from "../src/communicatie/garage.ts";
import { shortName, waitingText } from "../src/communicatie/verbinding.ts";
import { registerEventYears } from "./evenement.ts";
import { claimInviteMails, reportInviteMails } from "./uitnodiging.ts";
import { fileResponse, fileStore, type StoreEnv } from "./opslag.ts";
import { registrationEvents } from "../src/inschrijving/evenementen.ts";
import { fromBrusselsInput } from "../src/inschrijving/periode.ts";
import { brusselsToMs } from "../src/evenement/fase.ts";
import {
  IMAGE_EXTENSIONS,
  KINDS,
  KIND_LABELS,
  MAIL_IMAGE_MAX_BYTES,
  MAIL_IMAGE_SIDE,
  ORIGINAL_MAX_BYTES,
  SENDER,
  SIZE_LIMIT,
  approvalProblem,
  approvalValid,
  cleanContent,
  cleanTestRecipients,
  collectMessages,
  collectRecipients,
  contentHash,
  defaultContent,
  eventParts,
  normalizeEmail,
  rich,
  sniffImage,
  validEmail,
  validEventId,
  type Kind,
  type NewsletterContent,
  type RecipientEntry,
  type RecipientOverview,
  type RecipientState,
  type RecipientStatus,
} from "../src/communicatie/inhoud.ts";
import { OOSTHOEK_BRAND, messageBytes, renderNewsletter, type ImageInfo, type MailBrand, type MailLogo } from "../src/communicatie/opmaak.ts";
import type {
  Audience,
  CommEvent,
  CommImage,
  CommSettings,
  GarageCommOptions,
  GarageParticipantHistory,
  GarageScope,
  MailConnection,
  MailConnectionsAnswer,
  MailCounts,
  MailKeyAnswer,
  MailPreview,
  NewsletterDetail,
  NewsletterSummary,
  RecipientsAnswer,
  SendCounts,
  SendHistory,
  SendRecipient,
  SendSummary,
} from "../src/communicatie/api.ts";

export type CommEnv = Env & StoreEnv;

// Ruim boven de maximale looptijd van een Apps Script-uitvoering (6 minuten), zoals bij de bevestigingsmails.
export const LEASE_MS = 10 * 60_000;
export const MAX_PER_CLAIM = 50;
const BODY_LIMIT = 100_000;
const STORAGE_OFF = "De opslag voor afbeeldingen is nog niet ingesteld. Het concept blijft gewoon bewerkbaar.";
const MIGRATION_OFF = "Communicatie is nog niet ingesteld: de databasemigratie 0017 ontbreekt.";
const UNCERTAIN =
  "Geen terugmelding van het script binnen de wachttijd: de mail is misschien toch vertrokken. Wordt niet automatisch opnieuw verstuurd.";
const SKIP_REASON: Record<Exclude<RecipientState, "ok">, string> = {
  ongeldig: "Ongeldig e-mailadres",
  ontbreekt: "Geen e-mailadres",
  uitgesloten: "Uitgesloten door het bestuur",
  afgemeld: "Staat op de afmeldlijst",
  ontvangen: "Al verstuurd in een eerdere verzending van deze mail",
  geen_wijk: "Wijk nog niet gekend",
};
// Testmail van een e-mailverbinding (Garageverkoop › E-mailverbindingen): een vaste systeemmail per wijk, nooit in een lijst.
const CONNECTION_TEST_KEY = "mailverbinding";

const missingTable = (error: unknown) => /no such table: comm_/.test(errorMessage(error));

// ---------- Rijen ----------

type NewsletterRow = {
  id: number;
  event_id: string;
  event_key: string;
  year: number;
  kind: Kind;
  name: string;
  content: string;
  version: number;
  status: NewsletterSummary["status"];
  approved_version: number | null;
  approved_hash: string | null;
  approved_at: string | null;
  approved_snapshot_id: number | null;
  auto_after_event: number;
  auto_at: string | null;
  scheduled_at: string | null;
  duplicated_from: number | null;
  created_at: string;
  updated_at: string;
};
type ImageRow = {
  id: number;
  event_id: string;
  year: number;
  newsletter_id: number | null;
  name: string | null;
  original_key: string;
  original_type: string;
  original_bytes: number;
  mail_key: string;
  mail_type: string;
  mail_bytes: number;
  width: number;
  height: number;
  created_at: string;
};
type SendRow = {
  id: number;
  newsletter_id: number;
  snapshot_id: number | null;
  kind: "test" | "definitief";
  mode: SendSummary["mode"];
  version: number;
  content: string;
  status: SendSummary["status"];
  send_after: string;
  idempotency_key: string;
  created_at: string;
  finished_at: string | null;
};

const contentOf = (row: { content: string }) => JSON.parse(row.content) as NewsletterContent;
const isValid = (row: NewsletterRow) =>
  approvalValid({ version: row.version, approvedVersion: row.approved_version, approvedHash: row.approved_hash }, contentOf(row));

async function summaryOf(row: NewsletterRow): Promise<NewsletterSummary> {
  return {
    id: row.id,
    eventId: row.event_id,
    year: row.year,
    kind: row.kind,
    name: row.name,
    status: row.status,
    version: row.version,
    approvedVersion: row.approved_version,
    approvalValid: await isValid(row),
    scheduledAt: row.scheduled_at,
    autoAfterEvent: row.auto_after_event === 1,
    updatedAt: row.updated_at,
  };
}

// base = de beheeringang waarlangs de browser de afbeelding ophaalt (Sinterklaas of Garageverkoop).
const ADMIN_BASE = "/api/beheer/communicatie";
const GARAGE_BASE = "/api/beheer/garage/communicatie";
const toImage = (r: ImageRow, base = ADMIN_BASE): CommImage => ({
  id: r.id,
  eventId: r.event_id,
  year: r.year,
  name: r.name,
  width: r.width,
  height: r.height,
  type: r.mail_type,
  bytes: r.mail_bytes,
  originalType: r.original_type,
  originalBytes: r.original_bytes,
  createdAt: r.created_at,
  src: `${base}/afbeeldingen/${r.id}/mail`,
});
const infoOf = (r: ImageRow): ImageInfo => ({ width: r.width, height: r.height, type: r.mail_type, bytes: r.mail_bytes });

async function newsletter(db: D1Database, id: number) {
  return db.prepare("SELECT * FROM comm_newsletters WHERE id = ?1").bind(id).first<NewsletterRow>();
}

async function imagesFor(db: D1Database, content: NewsletterContent) {
  const ids = content.images.map((i) => i.id);
  if (!ids.length) return [] as ImageRow[];
  const { results } = await db
    .prepare("SELECT * FROM comm_images WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .all<ImageRow>();
  return results;
}

function log(db: D1Database, newsletterId: number | null, action: string, detail: string | null = null, sendId: number | null = null) {
  return db
    .prepare("INSERT INTO comm_log (at, newsletter_id, send_id, action, detail) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(nowIso(), newsletterId, sendId, action, detail);
}

// ---------- Evenementen ----------

type YearRow = { year: number; title: string; closing: string | null };

async function eventYears(db: D1Database) {
  try {
    const { results } = await db.prepare("SELECT year, title, closing FROM event_years").all<YearRow>();
    return new Map(results.map((r) => [r.year, r]));
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return new Map<number, YearRow>();
    throw error;
  }
}

function describeEvent(id: string, years: Map<number, YearRow>) {
  const { key, year } = eventParts(id);
  const yearRow = key === "sinterklaas" ? years.get(year) : undefined;
  const title = (Object.hasOwn(registrationEvents, id) ? registrationEvents[id].title : null) ?? yearRow?.title ?? id;
  return { id, key, year, title, closing: yearRow?.closing ?? null };
}

async function eventTitle(db: D1Database, id: string) {
  if (id.startsWith(`${CONNECTION_TEST_KEY}-`)) return "E-mailverbinding";
  if (isGarageEvent(id)) return (await garageEventInfo(db, id))?.title ?? id;
  return describeEvent(id, await eventYears(db)).title;
}

// Alle evenementen uit de tabel events (plus de evenementen uit de code en die waarvoor al een mail bestaat).
async function listEvents(db: D1Database): Promise<CommEvent[]> {
  const [{ results: ids }, { results: counts }] = await db.batch([
    // Garageverkoopmails staan in Garageverkoop › Evenementencommunicatie, niet hier (net als de verbindingstests).
    db.prepare("SELECT id FROM events UNION SELECT event_id AS id FROM comm_newsletters WHERE event_key NOT IN ('garageverkoop', 'mailverbinding')"),
    db.prepare("SELECT event_id, COUNT(*) AS n FROM comm_newsletters WHERE event_key NOT IN ('garageverkoop', 'mailverbinding') GROUP BY event_id"),
  ]);
  const all = new Set([...(ids as { id: string }[]).map((r) => r.id), ...Object.keys(registrationEvents)]);
  const count = new Map((counts as { event_id: string; n: number }[]).map((r) => [r.event_id, r.n]));
  const years = await eventYears(db);
  return [...all]
    .map((id) => ({ ...describeEvent(id, years), newsletters: count.get(id) ?? 0 }))
    .sort((a, b) => b.year - a.year || a.title.localeCompare(b.title));
}

// Moment "na afloop": voor Sinterklaas de afsluiting van het evenementjaar, anders het ingestelde tijdstip.
async function autoMoment(db: D1Database, row: NewsletterRow): Promise<NewsletterDetail["autoMoment"]> {
  if (row.event_key === "sinterklaas") {
    const closing = (await eventYears(db)).get(row.year)?.closing;
    const ms = brusselsToMs(closing);
    return ms === null ? null : { at: new Date(ms).toISOString(), source: "evenementjaar" };
  }
  return row.auto_at ? { at: row.auto_at, source: "ingesteld" } : null;
}

// ---------- Ontvangers ----------

async function recipientsFor(db: D1Database, row: NewsletterRow) {
  return (await messagesFor(db, row)).overview;
}

// De berichten van een mail op dit moment: wie, via welke wijk (sender) en voor welke inschrijving. perWijk = migratie
// 0024 is er (anders alles centraal, één bericht per adres, zoals vroeger).
async function messagesFor(db: D1Database, row: NewsletterRow): Promise<{ overview: RecipientOverview; perWijk: boolean }> {
  if (row.event_key === GARAGE_EVENT_KEY) return garageMessages(db, row);
  const [registrations, excluded, unsubscribed, received] = await db.batch([
    db.prepare("SELECT email FROM registrations WHERE event_id = ?1 AND status = 'active' AND email <> '[gewist]' ORDER BY id").bind(row.event_id),
    db.prepare("SELECT email FROM comm_exclusions WHERE newsletter_id = ?1").bind(row.id),
    db.prepare("SELECT email FROM comm_unsubscribes"),
    db
      .prepare(
        `SELECT DISTINCT r.email FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id
         WHERE s.newsletter_id = ?1 AND s.kind = 'definitief' AND r.status IN ('in_verwerking', 'aanvaard', 'onzeker')`,
      )
      .bind(row.id),
  ]);
  const emails = (r: D1Result) => (r.results as { email: string }[]).map((x) => x.email);
  return { overview: collectRecipients(emails(registrations), emails(excluded), emails(unsubscribed), emails(received)), perWijk: false };
}

// Garageverkoop: de afzender is de wijk van de inschrijving (nooit de herkomst of een keuze van de bezoeker). Een
// inschrijving zonder wijk wacht op controle ("Wijk nog niet gekend"), ook in een bericht aan die ene deelnemer: nooit via
// Oosthoek als vervangende afzender (ook niet als de wijk na het plannen werd leeggemaakt). Zonder migratie 0024 blijft het
// oude gedrag: een bericht aan die ene deelnemer vertrekt centraal. Bevat de mail gegevens die per inschrijving verschillen
// (nummer, verkoopadres, status, locatie), dan krijgt elke inschrijving een eigen bericht; anders één per adres en wijk.
// Transactionele sjablonen negeren de afmeldlijst van de nieuwsbrieven; de bedankmail niet.
async function garageMessages(db: D1Database, row: NewsletterRow) {
  const scope = await scopeOf(db, row.id);
  const perWijk = (await loadConnections(db)) !== null;
  const [registrations, excluded, unsubscribed, received] = await db.batch([
    scope
      ? db
          .prepare(
            `SELECT id, email, association_id FROM garage_registrations
             WHERE event_id = ?1 AND erased_at IS NULL AND email <> '[gewist]'
               AND (?2 IS NULL OR association_id = ?2) AND (?3 IS NULL OR id = ?3)
               AND status IN (SELECT value FROM json_each(?4))
             ORDER BY id`,
          )
          .bind(row.event_id, scope.association_id, scope.registration_id, JSON.stringify(statusesOf(scope)))
      : db.prepare("SELECT id, email, association_id FROM garage_registrations WHERE 0"),
    db.prepare("SELECT email FROM comm_exclusions WHERE newsletter_id = ?1").bind(row.id),
    db.prepare("SELECT email FROM comm_unsubscribes"),
    db
      .prepare(
        `SELECT DISTINCT r.email${perWijk ? ", r.registration_id, r.sender" : ""} FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id
         WHERE s.newsletter_id = ?1 AND s.kind = 'definitief' AND r.status IN ('in_verwerking', 'aanvaard', 'onzeker')`,
      )
      .bind(row.id),
  ]);
  const single = scope?.registration_id !== null && scope?.registration_id !== undefined;
  const byRegistration = perWijk && perRegistration(contentOf(row));
  // Gezamenlijke algemene mail (besluit Gert 05-12-2026): één identiek bericht per adres, via de wijk van de oudste
  // inschrijving van dat adres (de lijst is gesorteerd op id; de eerste wint). Persoonlijke inhoud blijft per inschrijving.
  const joint = perWijk && scope !== null && scope.association_id === null && !single;
  const keyOf = (email: string, registrationId: number | null, sender: string | null) =>
    !perWijk ? email : byRegistration ? `${email}|r${registrationId ?? ""}` : joint ? email : `${email}|w${sender ?? ""}`;
  const entries: RecipientEntry[] = (registrations.results as { id: number; email: string; association_id: string | null }[]).map((r) => {
    const email = normalizeEmail(r.email);
    if (r.association_id === null && (perWijk || !single)) return { email, key: `${email}|geen`, noWijk: true, ...(perWijk ? { registrationId: r.id, sender: null } : {}) };
    const sender = perWijk ? r.association_id : null;
    return { email, key: keyOf(email, r.id, sender), ...(perWijk ? { registrationId: r.id, sender } : { noWijk: false }) };
  });
  const done = (received.results as { email: string; registration_id?: number | null; sender?: string | null }[]).map((r) =>
    keyOf(normalizeEmail(r.email), r.registration_id ?? null, r.sender ?? null),
  );
  const emails = (r: D1Result) => (r.results as { email: string }[]).map((x) => x.email);
  const transactional = scope ? isTransactional(scope.template) : false;
  return { overview: collectMessages(entries, emails(excluded), transactional ? [] : emails(unsubscribed), done), perWijk };
}

// ---------- Verzendacties ----------

const COUNT_SQL = `SELECT send_id, status, COUNT(*) AS n FROM comm_recipients WHERE send_id IN (SELECT value FROM json_each(?1)) GROUP BY send_id, status`;

function emptyCounts(): SendCounts {
  return { total: 0, wachtend: 0, in_verwerking: 0, aanvaard: 0, mislukt: 0, onzeker: 0, overgeslagen: 0 };
}

async function sendSummaries(db: D1Database, sends: SendRow[]): Promise<SendSummary[]> {
  if (!sends.length) return [];
  const { results } = await db
    .prepare(COUNT_SQL)
    .bind(JSON.stringify(sends.map((s) => s.id)))
    .all<{ send_id: number; status: RecipientStatus; n: number }>();
  return sends.map((s) => {
    const counts = emptyCounts();
    for (const r of results.filter((r) => r.send_id === s.id)) {
      counts[r.status] = r.n;
      counts.total += r.n;
    }
    return {
      id: s.id,
      kind: s.kind,
      mode: s.mode,
      version: s.version,
      status: s.status,
      sendAfter: s.send_after,
      createdAt: s.created_at,
      finishedAt: s.finished_at,
      counts,
      ...(isAutomatic(s.idempotency_key) ? { confirmation: true } : {}),
    };
  });
}

// Zet een actie op "klaar" zodra niets meer wacht of in verwerking is, en de mail dan op "verzonden".
async function finishSends(db: D1Database) {
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE comm_sends SET status = 'klaar', finished_at = ?1 WHERE status = 'bezig' AND NOT EXISTS
           (SELECT 1 FROM comm_recipients r WHERE r.send_id = comm_sends.id AND r.status IN ('wachtend', 'in_verwerking'))`,
      )
      .bind(now),
    db
      .prepare(
        `UPDATE comm_newsletters SET status = 'verzonden', updated_at = ?1 WHERE status = 'bezig' AND NOT EXISTS
           (SELECT 1 FROM comm_sends s WHERE s.newsletter_id = comm_newsletters.id AND s.kind = 'definitief' AND s.status = 'bezig')`,
      )
      .bind(now),
  ]);
}

type Mode = "nu" | "gepland" | "automatisch";

// Maakt de definitieve verzendactie van de goedgekeurde versie, met de ontvangerslijst van dit moment. In één batch
// (= één transactie). Bestaat er al een definitieve actie voor deze versie, dan verandert er niets en komt die terug.
async function createFinalSend(db: D1Database, row: NewsletterRow, mode: Mode, key: string) {
  const snapshotId = row.approved_snapshot_id!;
  const { overview, perWijk } = await messagesFor(db, row);
  // w = afzenderwijk (NULL = centraal), g = inschrijving; vastgelegd op dit moment, nooit later herberekend.
  const list = overview.rows.map((r) => ({
    e: r.email,
    s: r.state === "ok" ? "wachtend" : "overgeslagen",
    r: r.state === "ok" ? null : SKIP_REASON[r.state],
    w: r.sender ?? null,
    g: r.registrationId ?? null,
  }));
  const now = nowIso();
  await db.batch([
    // Alleen zolang de goedgekeurde versie de huidige is (een latere wijziging verhoogt het versienummer).
    db
      .prepare(
        `INSERT INTO comm_sends (newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at)
         SELECT n.id, s.id, 'definitief', ?3, s.version, s.content, 'bezig', ?4, ?5, ?4
         FROM comm_newsletters n JOIN comm_snapshots s ON s.id = n.approved_snapshot_id
         WHERE n.id = ?1 AND s.id = ?2 AND n.version = n.approved_version
         ON CONFLICT DO NOTHING`,
      )
      .bind(row.id, snapshotId, mode, now, key),
    db
      .prepare(
        perWijk
          ? `INSERT INTO comm_recipients (send_id, email, status, reason, sender, registration_id, updated_at)
             SELECT s.id, json_extract(j.value, '$.e'), json_extract(j.value, '$.s'), json_extract(j.value, '$.r'),
               json_extract(j.value, '$.w'), json_extract(j.value, '$.g'), ?3
             FROM comm_sends s, json_each(?2) j
             WHERE s.idempotency_key = ?1 AND NOT EXISTS (SELECT 1 FROM comm_recipients x WHERE x.send_id = s.id)
             ON CONFLICT DO NOTHING`
          : `INSERT INTO comm_recipients (send_id, email, status, reason, updated_at)
             SELECT s.id, json_extract(j.value, '$.e'), json_extract(j.value, '$.s'), json_extract(j.value, '$.r'), ?3
             FROM comm_sends s, json_each(?2) j
             WHERE s.idempotency_key = ?1 AND NOT EXISTS (SELECT 1 FROM comm_recipients x WHERE x.send_id = s.id)
             ON CONFLICT DO NOTHING`,
      )
      .bind(key, JSON.stringify(list), now),
    db
      .prepare(
        `UPDATE comm_newsletters SET status = 'bezig', scheduled_at = NULL, updated_at = ?3
         WHERE id = ?1 AND EXISTS (SELECT 1 FROM comm_sends WHERE snapshot_id = ?2 AND kind = 'definitief' AND idempotency_key = ?4)
           AND status IN ('goedgekeurd', 'gepland', 'geannuleerd')`,
      )
      .bind(row.id, snapshotId, now, key),
  ]);
  const send = await db
    .prepare("SELECT * FROM comm_sends WHERE snapshot_id = ?1 AND kind = 'definitief'")
    .bind(snapshotId)
    .first<SendRow>();
  const created = send?.idempotency_key === key && send.created_at === now;
  if (created)
    await log(db, row.id, mode === "nu" ? "verzonden" : mode === "gepland" ? "geplande verzending gestart" : "automatisch verzonden na afloop",
      `versie ${send.version}, ${overview.sendable} ontvanger(s)`, send.id).run();
  return { send, created, overview };
}

// Bij elke ophaalronde van het script: geplande en automatische verzendingen die nu aan de beurt zijn.
async function startDueSends(db: D1Database) {
  const now = nowIso();
  const { results: planned } = await db
    .prepare("SELECT * FROM comm_newsletters WHERE status = 'gepland' AND scheduled_at <= ?1")
    .bind(now)
    .all<NewsletterRow>();
  for (const row of planned) {
    if (await isValid(row)) await createFinalSend(db, row, "gepland", `gepland:${row.approved_snapshot_id}:${row.scheduled_at}`);
    else
      await db.batch([
        db.prepare("UPDATE comm_newsletters SET status = 'concept', scheduled_at = NULL, updated_at = ?2 WHERE id = ?1").bind(row.id, now),
        log(db, row.id, "planning vervallen", "De goedgekeurde versie werd gewijzigd; er is niets verstuurd."),
      ]);
  }
  const { results: auto } = await db
    .prepare("SELECT * FROM comm_newsletters WHERE auto_after_event = 1 AND status = 'goedgekeurd'")
    .all<NewsletterRow>();
  for (const row of auto) {
    const moment = await autoMoment(db, row);
    if (moment && moment.at <= now && (await isValid(row)))
      await createFinalSend(db, row, "automatisch", `automatisch:${row.approved_snapshot_id}`);
  }
}

// ---------- Script: ophalen, terugmelden, afbeeldingen ----------

export type NewsletterJob = {
  // Verzendsleutel: vast per ontvanger en per poging; het script verstuurt dezelfde sleutel nooit twee keer.
  id: string;
  recipientId: number;
  generation: number;
  to: string;
  subject: string;
  fromName: string;
  html: string;
  text: string;
  // path = pad op de website; bearer = alleen met de eigen sleutel van de verbinding op te halen (nooit openbaar).
  images: { cid: string; path: string; name: string; type: string; bearer: boolean }[];
};

export const imagePath = (key: string) => `/api/mail/nieuwsbrief/afbeelding/${encodeURIComponent(key)}`;

const CENTRAL_CALLER: ScriptCaller = { sender: CENTRAL, central: true };
const NO_INFO: ScriptInfo = { quota: null, account: null };

// ---------- Afzender: naam, logo, contact en handtekening per wijk ----------

type AssociationInfo = {
  id: string;
  name: string;
  legal_name: string | null;
  enterprise_number: string | null;
  prefix: string;
  logo_key: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  website: string | null;
  address: string | null;
};

async function associationInfo(db: D1Database): Promise<Map<string, AssociationInfo>> {
  try {
    const { results } = await db
      .prepare("SELECT id, name, legal_name, enterprise_number, prefix, logo_key, contact_email, contact_phone, website, address FROM associations")
      .all<AssociationInfo>();
    return new Map(results.map((a) => [a.id, a]));
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return new Map();
    throw error;
  }
}

// Grootste logo van de wijken waarmee een Garageverkoopmail vertrekt (een wijklogo mag tot 1 MB zijn, het Oosthoek-logo
// is klein en zit al in de opmaak). 0 zonder migratie 0024 of zonder wijklogo.
async function senderLogoBytes(env: CommEnv, db: D1Database, scope: ScopeRow) {
  if (!(await loadConnections(db))) return 0;
  const associations = await associationInfo(db);
  let max = 0;
  for (const id of await sendersOf(db, scope, true)) {
    const a = id && id !== CENTRAL ? associations.get(id) : undefined;
    if (a) max = Math.max(max, (await mailLogo(env, a))?.bytes ?? 0);
  }
  return max;
}

// Het logo van een andere wijk in de mail: alleen PNG of JPEG (WebP toont niet in elk mailprogramma), openbaar via
// /api/garageverkoop/logo/<wijk> (zonder ?v=, zodat het script het pad aanvaardt). Geen of ander logo: geen logo.
async function mailLogo(env: CommEnv, a: AssociationInfo): Promise<MailLogo | null> {
  const store = a.logo_key ? fileStore(env) : null;
  // Haperende opslag = gewoon geen logo (de mail vertrekt toch, met de naam van de wijk).
  const head = store && a.logo_key ? await store.head(a.logo_key).catch(() => null) : null;
  if (!head || (head.contentType !== "image/png" && head.contentType !== "image/jpeg")) return null;
  return {
    cid: `logo-${a.id}`,
    path: `/api/garageverkoop/logo/${encodeURIComponent(a.id)}`,
    name: `logo-${a.id}.${head.contentType === "image/png" ? "png" : "jpg"}`,
    type: head.contentType,
    bytes: head.size,
  };
}

type Sender = { id: string | null; name: string; prefix: string; brand: MailBrand; fromName: string; logoUrl: string | null };

// Oosthoek (en centraal): de bekende opmaak, met de handtekening uit de Oosthoek-verbinding. Een andere wijk: haar eigen
// naam, logo, contact en handtekening; nooit de Facebookknop of het logo van Oosthoek.
async function senderOf(env: CommEnv, id: string | null, associations: Map<string, AssociationInfo>, connections: Connections | null): Promise<Sender> {
  const own = id ?? CENTRAL;
  const a = associations.get(own);
  const signature = connections?.get(own)?.signature ?? null;
  if (own === CENTRAL || !a)
    return {
      id,
      name: a?.name ?? SENDER.name,
      prefix: a?.prefix ?? "O",
      brand: { ...OOSTHOEK_BRAND, signature: own === CENTRAL ? signature : null },
      fromName: SENDER.name,
      logoUrl: null,
    };
  const logo = await mailLogo(env, a);
  const legal = a.legal_name?.trim() || null;
  return {
    id,
    name: a.name,
    prefix: a.prefix,
    brand: {
      name: a.name,
      tagline: legal && legal.toLowerCase() !== a.name.toLowerCase() ? legal.toUpperCase() : "",
      logo,
      logoAlt: `Logo van ${legal ?? a.name}`,
      footerName: legal ?? a.name,
      footerLines: [...(a.address ? [`Adres: ${a.address}`] : []), ...(a.enterprise_number ? [`Ondernemingsnummer: ${a.enterprise_number}`] : [])],
      email: a.contact_email,
      phone: a.contact_phone,
      website: a.website,
      signature,
      facebook: false,
    },
    fromName: a.name,
    logoUrl: logo ? logoPath({ ...a, color: null, active: 1, sort: 0 }) : null,
  };
}

// Persoonlijke gegevens van de inschrijvingen van deze ophaalronde, in één query.
type RegistrationValuesRow = {
  id: number;
  first_name: string;
  last_name: string;
  reference: string;
  street: string;
  house_number: string;
  box: string | null;
  sale_street: string | null;
  sale_number: string | null;
  sale_box: string | null;
  status: GarageStatus;
  erased_at: string | null;
  association_name: string | null;
  location_label: string | null;
  // Tekst van de aanvaarde versie van de voorwaarden (migratie 0026); NULL = onbekend (dan de huidige voorwaarden).
  conditions_text?: string | null;
};

const formatAddress = (a: { street: string; houseNumber: string; box: string | null }) => `${a.street} ${a.houseNumber}${a.box ? ` bus ${a.box}` : ""}`;

async function registrationValues(db: D1Database, ids: number[]) {
  const out = new Map<number, RegistrationValuesRow>();
  if (!ids.length) return out;
  // Met migratie 0026 ook de tekst van de aanvaarde voorwaardenversie; zonder die tabel dezelfde vraag zonder die tekst.
  const query = (versions: boolean) =>
    db
      .prepare(
        `SELECT r.id, r.first_name, r.last_name, r.reference, r.street, r.house_number, r.box, r.sale_street, r.sale_number, r.sale_box,
           r.status, r.erased_at, a.name AS association_name, l.label AS location_label${versions ? ", v.text AS conditions_text" : ""}
         FROM garage_registrations r LEFT JOIN associations a ON a.id = r.association_id LEFT JOIN garage_locations l ON l.id = r.location_id
         ${versions ? "LEFT JOIN garage_conditions_versions v ON v.event_id = r.event_id AND v.version = r.conditions_version" : ""}
         WHERE r.id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify([...new Set(ids)]))
      .all<RegistrationValuesRow>();
  let results: RegistrationValuesRow[];
  try {
    ({ results } = await query(true));
  } catch (error) {
    if (!errorMessage(error).includes("no such table")) throw error;
    ({ results } = await query(false));
  }
  for (const r of results) out.set(r.id, r);
  return out;
}

function valuesOf(info: GarageEventInfo, r: RegistrationValuesRow | undefined): PersonalValues {
  if (!r || r.erased_at) return garageValues(info, null);
  return garageValues(info, {
    firstName: r.first_name,
    lastName: r.last_name,
    reference: r.reference,
    saleAddress: formatAddress(saleAddress(r)),
    associationName: r.association_name,
    status: r.status,
    locationLabel: r.location_label,
    conditionsText: r.conditions_text ?? null,
  });
}

type Claimed = { id: number; send_id: number; email: string; generation: number; send_key: string; sender?: string | null; registration_id?: number | null };
type Rendered = Omit<NewsletterJob, "id" | "recipientId" | "generation" | "to">;

// Opmaak van de berichten van één ophaalronde. Eén keer per verzendactie en afzender; per inschrijving alleen als de
// mail persoonlijke velden bevat. Een testmail toont de fictieve voorbeeldwaarden.
function renderer(env: CommEnv, db: D1Database, connections: Connections | null) {
  const sends = new Map<number, SendRow>();
  const newsletters = new Map<number, NewsletterRow>();
  const scopes = new Map<number, ScopeRow | null>();
  const events = new Map<string, GarageEventInfo | null>();
  const labels = new Map<string, string>();
  const senders = new Map<string, Sender>();
  const done = new Map<string, Rendered>();
  let associations: Map<string, AssociationInfo> | null = null;
  let registrations = new Map<number, RegistrationValuesRow>();

  const cached = async <K, V>(map: Map<K, V>, key: K, load: () => Promise<V>) => {
    if (!map.has(key)) map.set(key, await load());
    return map.get(key)!;
  };
  const senderFor = async (id: string | null) =>
    cached(senders, id ?? "", async () => senderOf(env, id, (associations ??= await associationInfo(db)), connections));

  return {
    async prepare(claimed: Claimed[]) {
      registrations = await registrationValues(db, claimed.map((c) => c.registration_id).filter((id): id is number => typeof id === "number"));
    },
    async render(claim: Claimed): Promise<Rendered> {
      const send = await cached(sends, claim.send_id, async () => (await db.prepare("SELECT * FROM comm_sends WHERE id = ?1").bind(claim.send_id).first<SendRow>())!);
      const row = await cached(newsletters, send.newsletter_id, async () => (await newsletter(db, send.newsletter_id))!);
      const content = contentOf(send);
      const garage = row.event_key === GARAGE_EVENT_KEY;
      const branded = garage || row.event_key === CONNECTION_TEST_KEY;
      const personal = garage && hasPersonalFields(content);
      const key = `${send.id}|${claim.sender ?? ""}|${personal && send.kind !== "test" ? (claim.registration_id ?? "") : ""}`;
      const ready = done.get(key);
      if (ready) return ready;
      const images = await imagesFor(db, content);
      const eventLabel = await cached(labels, row.event_id, () => eventTitle(db, row.event_id));
      const sender = branded ? await senderFor(claim.sender ?? null) : null;
      let body = content;
      let transactional = false;
      if (garage) {
        const scope = await cached(scopes, row.id, () => scopeOf(db, row.id));
        transactional = scope ? isTransactional(scope.template) : false;
        const info = (await cached(events, row.event_id, () => garageEventInfo(db, row.event_id))) ?? { title: eventLabel, year: row.year, date: null, startTime: null, endTime: null };
        if (personal)
          body = personalize(
            content,
            send.kind === "test" ? sampleValues(info, { name: sender!.name, prefix: sender!.prefix }) : valuesOf(info, registrations.get(claim.registration_id ?? 0)),
          );
      }
      const mail = renderNewsletter(body, {
        mode: "mail",
        eventLabel,
        images: Object.fromEntries(images.map((i) => [i.id, infoOf(i)])),
        ...(sender ? { brand: sender.brand } : {}),
        // Een verbindingstest is geen nieuwsbrief: geen afmeldregel.
        ...(garage ? { website: GARAGE_WEBSITE, transactional } : branded ? { transactional: true } : {}),
      });
      const byId = new Map(images.map((i) => [i.id, i]));
      const logo = (sender?.brand ?? OOSTHOEK_BRAND).logo;
      const out: Rendered = {
        subject: send.kind === "test" ? `TEST – ${mail.subject}` : mail.subject,
        fromName: sender?.fromName ?? SENDER.name,
        html: mail.html,
        text: mail.text,
        images: mail.inline.map((i) =>
          i.kind === "logo"
            ? { cid: i.cid, path: logo!.path, name: i.name, type: i.type, bearer: false }
            : { cid: i.cid, path: imagePath(byId.get(i.imageId!)!.mail_key), name: i.name, type: i.type, bearer: true },
        ),
      };
      done.set(key, out);
      return out;
    },
  };
}

const GARAGE_WEBSITE = { label: "Naar de garageverkoop", url: GARAGE_WEBSITE_URL };

// Haalt de berichten op die deze verbinding nu mag versturen (hoogstens max), ALLEEN van de eigen afzender:
// - centraal (MAIL_API_TOKEN): alle berichten zonder afzender (Sinterklaas, oude berichten) en die van Oosthoek, plus de
//   uitnodigingsmails;
// - een wijksleutel: alleen de berichten met die wijk als afzender.
// Een gepauzeerde verbinding (sending = 0) krijgt geen garagemails van die wijk (een testmail wel). Zonder migratie 0024
// is er alleen de centrale verbinding en gaat alles zoals vroeger.
export async function claimNewsletters(env: CommEnv, max: number, caller: ScriptCaller = CENTRAL_CALLER, info: ScriptInfo = NO_INFO): Promise<NewsletterJob[]> {
  const db = env.DB!;
  const now = nowIso();
  const connections = await loadConnections(db);
  // Laatste contact van het mailscript (Instellingen › Opslag en verbindingen, Garageverkoop › E-mailverbindingen).
  await recordContact(db, caller, info, connections);
  // Verlopen lease zonder terugmelding: onzeker, nooit automatisch opnieuw.
  await db
    .prepare(
      `UPDATE comm_recipients SET status = 'onzeker', lease_until = NULL, error = ?2, updated_at = ?1
       WHERE status = 'in_verwerking' AND lease_until <= ?1`,
    )
    .bind(now, UNCERTAIN)
    .run();
  // Uitnodigingsmails van het gebruikersbeheer eerst (server/uitnodiging.ts): weinig en dringend. Alleen centraal.
  const invites = caller.central ? await claimInviteMails(env, max) : [];
  max -= invites.length;
  // Garageverkoop: automatische ontvangst- en deelnamebevestigingen (alleen met de schakelaars aan en een goedgekeurde mail).
  await queueGarageConfirmations(db, connections);
  await queueGarageApprovals(db, connections);
  await startDueSends(db);
  await finishSends(db);
  // Nieuwe tijd ná startDueSends: een geplande verzending die net startte, gaat in dezelfde ronde mee.
  const claimAt = nowIso();
  const paused = connections?.get(caller.sender)?.sending === 0 ? 1 : 0;
  const own = !connections
    ? ""
    : caller.central
      ? "AND (r.sender IS NULL OR (r.sender = ?4 AND (?5 = 0 OR s.kind = 'test')))"
      : "AND r.sender = ?4 AND (?5 = 0 OR s.kind = 'test')";
  const { results: claimed } = await db
    .prepare(
      `UPDATE comm_recipients SET status = 'in_verwerking', attempts = attempts + 1, lease_until = ?1,
         send_key = 'nb:' || id || ':' || generation, updated_at = ?2
       WHERE id IN (SELECT r.id FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id
         WHERE r.status = 'wachtend' AND s.status = 'bezig' AND s.send_after <= ?2 AND r.email <> '[gewist]' ${own}
         ORDER BY s.kind = 'test' DESC, r.id LIMIT ?3)
       RETURNING id, send_id, email, generation, send_key${connections ? ", sender, registration_id" : ""}`,
    )
    .bind(nowIso(LEASE_MS), claimAt, Math.max(0, Math.min(max, MAX_PER_CLAIM)), ...(connections ? [caller.sender, paused] : []))
    .all<Claimed>();
  const render = renderer(env, db, connections);
  const jobs: NewsletterJob[] = [...invites];
  try {
    await render.prepare(claimed);
    for (const claim of claimed.sort((a, b) => a.id - b.id))
      jobs.push({ id: claim.send_key, recipientId: claim.id, generation: claim.generation, to: claim.email, ...(await render.render(claim)) });
  } catch (error) {
    // De opmaak mislukte (bv. de database of de afbeeldingenopslag haperde): er is zeker niets verstuurd. De geclaimde
    // berichten gaan terug naar "wachtend" (zelfde poging) en vertrekken bij een volgende ronde; nooit "onzeker" laten worden.
    console.error("mailwachtrij: opmaak mislukt, berichten terug naar wachtend", errorMessage(error));
    if (claimed.length)
      await db
        .prepare(
          `UPDATE comm_recipients SET status = 'wachtend', lease_until = NULL, attempts = MAX(attempts - 1, 0), updated_at = ?2
           WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'in_verwerking'`,
        )
        .bind(JSON.stringify(claimed.map((c) => c.id)), nowIso())
        .run();
    return invites;
  }
  if (claimed.length) {
    const sendIds = [...new Set(claimed.map((c) => c.send_id))];
    await db
      .prepare(
        `UPDATE comm_newsletters SET status = 'bezig' WHERE status IN ('goedgekeurd', 'gepland') AND id IN
           (SELECT newsletter_id FROM comm_sends WHERE kind = 'definitief' AND id IN (SELECT value FROM json_each(?1)))`,
      )
      .bind(JSON.stringify(sendIds))
      .run();
  }
  return jobs;
}

export type NewsletterResult = { recipientId: number; generation: number; ok: boolean; error?: string; at?: string };

// Terugmelding van het script. Alleen een geclaimde (of intussen "onzeker" geworden) ontvanger van dezelfde poging én
// van dezelfde afzender verandert; een tweede terugmelding van dezelfde poging verandert niets meer. Een wijksleutel
// kan dus nooit de status van een bericht van een andere wijk (of een uitnodiging) wijzigen.
export async function reportNewsletters(env: CommEnv, results: NewsletterResult[], caller: ScriptCaller = CENTRAL_CALLER, info: ScriptInfo = NO_INFO) {
  const db = env.DB!;
  const perWijk = (await loadConnections(db)) !== null;
  // Negatief id = uitnodigingsmail (server/uitnodiging.ts): alleen centraal.
  let updated = caller.central ? await reportInviteMails(env, results.filter((r) => r.recipientId < 0)) : 0;
  let ok = 0;
  let failed = 0;
  let lastError: string | null = null;
  const own = !perWijk ? "" : caller.central ? "AND (sender IS NULL OR sender = ?7)" : "AND sender = ?7";
  for (const r of results.filter((x) => x.recipientId > 0)) {
    const at = r.at && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : nowIso();
    const error = r.ok ? null : (r.error || "Onbekende mailfout.").slice(0, 300);
    const res = await db
      .prepare(
        `UPDATE comm_recipients SET status = ?3, accepted_at = ?4, error = ?5, lease_until = NULL, updated_at = ?6
         WHERE id = ?1 AND generation = ?2 AND status IN ('in_verwerking', 'onzeker') ${own}`,
      )
      .bind(r.recipientId, r.generation, r.ok ? "aanvaard" : "mislukt", r.ok ? at : null, error, nowIso(), ...(perWijk ? [caller.sender] : []))
      .run();
    const changed = res.meta.changes ?? 0;
    updated += changed;
    if (changed && r.ok) ok++;
    if (changed && !r.ok) {
      failed++;
      lastError = error;
    }
  }
  if (perWijk) await recordResults(db, caller.sender, ok, failed, lastError, info);
  if (updated) await finishSends(db);
  return updated;
}

// Afbeeldingen voor het script. Een verbinding krijgt alleen de beelden van mails waarin ze zelf berichten heeft (of van
// garagemails van de eigen wijk of gezamenlijke); de centrale verbinding daarnaast alle niet-garagebeelden (Sinterklaas).
export async function serveScriptImage(env: CommEnv, key: string, caller: ScriptCaller = CENTRAL_CALLER) {
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", "Opslag niet ingesteld.");
  const db = env.DB!;
  const row = await db
    .prepare("SELECT id, event_id, newsletter_id, mail_key, mail_type FROM comm_images WHERE mail_key = ?1")
    .bind(key)
    .first<{ id: number; event_id: string; newsletter_id: number | null; mail_key: string; mail_type: string }>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  const perWijk = (await loadConnections(db)) !== null;
  if (perWijk && !(caller.central && !isGarageEvent(row.event_id))) {
    const own = caller.central ? "(r.sender IS NULL OR r.sender = ?3)" : "r.sender = ?3";
    const allowed = await db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM comm_sends s JOIN comm_newsletters n ON n.id = s.newsletter_id, json_each(s.content, '$.images') j
             WHERE n.event_id = ?4 AND json_extract(j.value, '$.id') = ?1
               AND EXISTS (SELECT 1 FROM comm_recipients r WHERE r.send_id = s.id AND ${own}))
           OR EXISTS (SELECT 1 FROM comm_garage g WHERE g.newsletter_id = ?2 AND (g.association_id IS NULL OR g.association_id = ?3)) AS ok`,
      )
      .bind(row.id, row.newsletter_id, caller.sender, row.event_id)
      .first<{ ok: number }>();
    if (!allowed?.ok) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  }
  const file = await store.get(row.mail_key);
  if (!file) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  return fileResponse(file, row.mail_type, "private, no-store");
}

export async function scriptCall(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// ---------- Beheer ----------

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get("Content-Type") ?? "").startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > BODY_LIMIT) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Uploads zijn geen JSON: alleen vanaf de eigen site én met de kop X-Oosthoek-Upload (zoals server/media.ts).
function trustedUpload(request: Request) {
  const origin = request.headers.get("Origin");
  return (!origin || origin === new URL(request.url).origin) && request.headers.get("X-Oosthoek-Upload") === "1";
}

const conflict = () =>
  fail(409, "VERBODEN", "Deze mail werd intussen ergens anders gewijzigd. Laad de laatste versie en probeer opnieuw.");
const locked = (row: NewsletterRow) =>
  row.status === "bezig" || row.status === "verzonden"
    ? fail(409, "VERBODEN", "Deze mail is (of wordt) verstuurd en kan niet meer wijzigen. Maak een kopie om ze opnieuw te gebruiken.")
    : null;

async function detail(db: D1Database, env: CommEnv, row: NewsletterRow, base = ADMIN_BASE): Promise<NewsletterDetail> {
  const content = contentOf(row);
  const [images, { results: sends }, { results: logRows }] = await Promise.all([
    imagesFor(db, content),
    db.prepare("SELECT * FROM comm_sends WHERE newsletter_id = ?1 ORDER BY id DESC").bind(row.id).all<SendRow>(),
    db.prepare("SELECT at, action, detail FROM comm_log WHERE newsletter_id = ?1 ORDER BY id DESC LIMIT 30").bind(row.id).all<{ at: string; action: string; detail: string | null }>(),
  ]);
  const title = await eventTitle(db, row.event_id);
  const rendered = renderNewsletter(content, { mode: "mail", eventLabel: title, images: Object.fromEntries(images.map((i) => [i.id, infoOf(i)])) });
  return {
    ...(await summaryOf(row)),
    eventTitle: title,
    content,
    approval:
      row.approved_version !== null && row.approved_at && row.approved_snapshot_id
        ? { version: row.approved_version, at: row.approved_at, snapshotId: row.approved_snapshot_id }
        : null,
    autoAt: row.auto_at,
    autoMoment: await autoMoment(db, row),
    duplicatedFrom: row.duplicated_from,
    createdAt: row.created_at,
    images: Object.fromEntries(images.map((i) => [i.id, toImage(i, base)])),
    messageBytes: messageBytes(rendered, rendered.inline.map((i) => i.bytes)),
    sends: await sendSummaries(db, sends),
    log: logRows,
    storage: Boolean(fileStore(env)),
  };
}

async function createNewsletter(db: D1Database, body: Record<string, unknown>) {
  const eventId = body.eventId;
  const kind = body.kind as Kind;
  if (!validEventId(eventId) || !KINDS.includes(kind) || eventId.startsWith(`${CONNECTION_TEST_KEY}-`))
    return fail(400, "VALIDATIE", "Kies een evenement en een soort mail.");
  if (isGarageEvent(eventId)) return fail(400, "VALIDATIE", GARAGE_ELSEWHERE);
  const title = await eventTitle(db, eventId);
  const { key, year } = eventParts(eventId);
  const content = defaultContent(kind, { eventTitle: title, year });
  const row = await db
    .prepare(
      `INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING *`,
    )
    .bind(eventId, key, year, kind, `${KIND_LABELS[kind]} ${title}`, JSON.stringify(content))
    .first<NewsletterRow>();
  await log(db, row!.id, "aangemaakt", `Standaardtemplate ${KIND_LABELS[kind].toLowerCase()}`).run();
  return row!;
}

// Nieuwe inhoud bewaren (automatisch opslaan, standaardtemplate herstellen). Alleen als de browser de laatste versie
// had (anders 409). Dezelfde inhoud opnieuw = geen nieuwe versie. Een echte wijziging maakt de goedkeuring ongeldig.
async function saveContent(db: D1Database, row: NewsletterRow, version: unknown, value: unknown, action: string) {
  if (version !== row.version) return conflict();
  const blocked = locked(row);
  if (blocked) return blocked;
  const clean = cleanContent(value);
  if (!clean.ok) return fail(400, "VALIDATIE", clean.message, { fields: { [clean.field]: clean.message } });
  const hash = await contentHash(clean.content);
  if (hash === (await contentHash(contentOf(row)))) return null;
  const wasApproved = row.status === "goedgekeurd" || row.status === "gepland";
  const now = nowIso();
  const [res] = await db.batch([
    db
      .prepare(
        `UPDATE comm_newsletters SET content = ?3, version = version + 1, scheduled_at = NULL, updated_at = ?4,
           status = CASE WHEN status IN ('goedgekeurd', 'gepland', 'geannuleerd') THEN 'concept' ELSE status END
         WHERE id = ?1 AND version = ?2 AND status NOT IN ('bezig', 'verzonden')`,
      )
      .bind(row.id, row.version, JSON.stringify(clean.content), now),
    ...(wasApproved
      ? [log(db, row.id, "goedkeuring vervallen", `Inhoud gewijzigd na goedkeuring van versie ${row.approved_version}${row.status === "gepland" ? "; planning geannuleerd" : ""}`)]
      : action === "herstellen"
        ? [log(db, row.id, "standaardtemplate hersteld")]
        : []),
  ]);
  if (!res.meta.changes) return conflict();
  return null;
}

async function patchNewsletter(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  if (body.content !== undefined) {
    const problem = await saveContent(db, row, body.version, body.content, "opslaan");
    if (problem) return problem;
  }
  if (body.autoAfterEvent !== undefined || body.autoAt !== undefined) {
    if (body.autoAfterEvent !== undefined && typeof body.autoAfterEvent !== "boolean") return fail(400, "VALIDATIE", "Ongeldige waarde.");
    let autoAt = row.auto_at;
    if (body.autoAt !== undefined) {
      autoAt = body.autoAt === null || body.autoAt === "" ? null : fromBrusselsInput(body.autoAt);
      if (autoAt === null && body.autoAt) return fail(400, "VALIDATIE", "Vul een geldige datum en tijd in.");
    }
    const auto = body.autoAfterEvent === undefined ? row.auto_after_event : body.autoAfterEvent ? 1 : 0;
    await db.batch([
      db.prepare("UPDATE comm_newsletters SET auto_after_event = ?2, auto_at = ?3, updated_at = ?4 WHERE id = ?1").bind(row.id, auto, autoAt, nowIso()),
      ...(auto !== row.auto_after_event ? [log(db, row.id, auto ? "automatisch na afloop aangezet" : "automatisch na afloop uitgezet")] : []),
    ]);
  }
  return null;
}

// logoBytes = het grootste wijklogo waarmee de mail vertrekt (Garageverkoop, zie senderLogoBytes); de groottecontrole
// telt dat in plaats van het kleinere Oosthoek-logo.
async function approve(db: D1Database, row: NewsletterRow, body: Record<string, unknown>, logoBytes = 0) {
  if (body.version !== row.version) return conflict();
  const blocked = locked(row);
  if (blocked) return blocked;
  if (await isValid(row)) return null;
  const content = contentOf(row);
  const problem = approvalProblem(content);
  if (problem) return fail(400, "VALIDATIE", problem);
  const images = await imagesFor(db, content);
  if (images.length !== content.images.length) return fail(400, "VALIDATIE", "Een afbeelding van deze mail bestaat niet meer. Verwijder ze of laad ze opnieuw op.");
  const rendered = renderNewsletter(content, {
    mode: "mail",
    eventLabel: await eventTitle(db, row.event_id),
    images: Object.fromEntries(images.map((i) => [i.id, infoOf(i)])),
  });
  const size = messageBytes(rendered, rendered.inline.map((i) => (i.kind === "logo" ? Math.max(i.bytes, logoBytes) : i.bytes)));
  if (size > SIZE_LIMIT)
    return fail(400, "VALIDATIE", `De mail is te groot (${(size / 1024 / 1024).toFixed(1)} MB; hoogstens 5 MB). Gebruik minder of kleinere afbeeldingen.`);
  const hash = await contentHash(content);
  const now = nowIso();
  const [, res] = await db.batch([
    db
      .prepare(
        `INSERT INTO comm_snapshots (newsletter_id, version, content, content_hash, message_bytes, approved_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (newsletter_id, version) DO NOTHING`,
      )
      .bind(row.id, row.version, row.content, hash, size, now),
    db
      .prepare(
        `UPDATE comm_newsletters SET status = 'goedgekeurd', approved_version = version, approved_hash = ?3, approved_at = ?4,
           approved_snapshot_id = (SELECT id FROM comm_snapshots WHERE newsletter_id = ?1 AND version = ?2), updated_at = ?4
         WHERE id = ?1 AND version = ?2 AND status NOT IN ('bezig', 'verzonden')`,
      )
      .bind(row.id, row.version, hash, now),
    log(db, row.id, "goedgekeurd", `Versie ${row.version} goedgekeurd als definitieve versie`),
  ]);
  if (!res.meta.changes) return conflict();
  return null;
}

// Gaat de verzending door? Alleen met een geldige goedkeuring van precies de versie die de beheerder zag.
async function readyToSend(row: NewsletterRow, version: unknown) {
  if (version !== row.version || version !== row.approved_version)
    return fail(409, "VERBODEN", "Deze versie is niet (meer) goedgekeurd. Keur de definitieve versie eerst goed.");
  if (!(await isValid(row))) return fail(409, "VERBODEN", "De inhoud werd gewijzigd na de goedkeuring. Keur de definitieve versie opnieuw goed.");
  return null;
}

async function sendNow(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  const key = body.idempotencyKey;
  if (typeof key !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(key)) return fail(400, "VALIDATIE", "Ongeldige aanvraag.");
  // Dezelfde klik opnieuw (bv. dubbelklik of opnieuw verzonden na een netwerkfout): de bestaande actie.
  const again = await db.prepare("SELECT * FROM comm_sends WHERE idempotency_key = ?1").bind(`nu:${key}`).first<SendRow>();
  if (again && again.newsletter_id === row.id) return json({ sendId: again.id, created: false });
  const problem = await readyToSend(row, body.version);
  if (problem) return problem;
  if (row.status === "bezig" || row.status === "verzonden") return fail(409, "VERBODEN", "Deze versie is al verstuurd.");
  const overview = await recipientsFor(db, row);
  if (!overview.sendable) return fail(409, "VALIDATIE", "Er zijn geen ontvangers om naar te versturen.");
  const result = await createFinalSend(db, row, "nu", `nu:${key}`);
  if (!result.send) return fail(409, "VERBODEN", "De verzending kon niet starten. Laad de mail opnieuw.");
  return json({ sendId: result.send.id, created: result.created });
}

// senders = via welke verbinding(en) de testmail vertrekt (Garageverkoop, migratie 0024): een wijkmail via die wijk, een
// gezamenlijke mail één test per wijk via de eigen verbinding. Zonder: centraal, zoals vroeger.
async function sendTest(db: D1Database, row: NewsletterRow, body: Record<string, unknown>, recipients?: string[], senders?: (string | null)[]) {
  if (body.version !== row.version) return conflict();
  const content = contentOf(row);
  if (!content.subject) return fail(400, "VALIDATIE", "Vul eerst een onderwerp in.");
  const waiting = await db
    .prepare(
      `SELECT 1 FROM comm_sends s JOIN comm_recipients r ON r.send_id = s.id
       WHERE s.newsletter_id = ?1 AND s.kind = 'test' AND r.status IN ('wachtend', 'in_verwerking') LIMIT 1`,
    )
    .bind(row.id)
    .first();
  if (waiting)
    return fail(409, "VERBODEN", "Er staat al een testmail klaar. Ze vertrekt zodra de e-mailverbinding ze ophaalt (meestal binnen 5 minuten).");
  const to = recipients ?? (await testRecipients(db));
  const now = nowIso();
  const key = `test:${crypto.randomUUID()}`;
  const list = senders?.length ? senders.flatMap((w) => to.map((e) => ({ e, w }))) : null;
  await db.batch([
    db
      .prepare(
        `INSERT INTO comm_sends (newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at)
         VALUES (?1, NULL, 'test', 'test', ?2, ?3, 'bezig', ?4, ?5, ?4)`,
      )
      .bind(row.id, row.version, row.content, now, key),
    list
      ? db
          .prepare(
            `INSERT INTO comm_recipients (send_id, email, status, sender, updated_at)
             SELECT s.id, json_extract(j.value, '$.e'), 'wachtend', json_extract(j.value, '$.w'), ?3
             FROM comm_sends s, json_each(?2) j WHERE s.idempotency_key = ?1`,
          )
          .bind(key, JSON.stringify(list), now)
      : db
          .prepare(
            `INSERT INTO comm_recipients (send_id, email, status, updated_at)
             SELECT s.id, j.value, 'wachtend', ?3 FROM comm_sends s, json_each(?2) j WHERE s.idempotency_key = ?1`,
          )
          .bind(key, JSON.stringify(to), now),
    log(
      db,
      row.id,
      "testmail klaargezet",
      `Versie ${row.version} naar ${to.length} testadres(sen)${list && senders!.length > 1 ? `, één per wijk (${senders!.length})` : ""}`,
    ),
  ]);
  const send = await db.prepare("SELECT id FROM comm_sends WHERE idempotency_key = ?1").bind(key).first<{ id: number }>();
  return json({ sendId: send!.id, recipients: list ? list.length : to.length });
}

async function schedule(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  const problem = await readyToSend(row, body.version);
  if (problem) return problem;
  if (row.status !== "goedgekeurd" && row.status !== "gepland") return fail(409, "VERBODEN", "Alleen een goedgekeurde mail die nog niet verstuurd is, kan gepland worden.");
  const at = fromBrusselsInput(body.at);
  if (!at) return fail(400, "VALIDATIE", "Vul een geldige datum en tijd in (Belgische tijd).");
  if (Date.parse(at) < Date.now() + 2 * 60_000) return fail(400, "VALIDATIE", "Kies een moment in de toekomst (minstens enkele minuten vanaf nu).");
  if (Date.parse(at) > Date.now() + 366 * 24 * 3600_000) return fail(400, "VALIDATIE", "Kies een moment binnen het jaar.");
  const overview = await recipientsFor(db, row);
  if (!overview.sendable) return fail(409, "VALIDATIE", "Er zijn geen ontvangers om naar te versturen.");
  await db.batch([
    db.prepare("UPDATE comm_newsletters SET status = 'gepland', scheduled_at = ?2, updated_at = ?3 WHERE id = ?1").bind(row.id, at, nowIso()),
    log(db, row.id, "verzending gepland", `Versie ${row.version} op ${body.at} (Belgische tijd)`),
  ]);
  return null;
}

async function unschedule(db: D1Database, row: NewsletterRow) {
  if (row.status !== "gepland") return fail(409, "VERBODEN", "Er is geen geplande verzending.");
  const res = await db
    .prepare("UPDATE comm_newsletters SET status = 'goedgekeurd', scheduled_at = NULL, updated_at = ?2 WHERE id = ?1 AND status = 'gepland'")
    .bind(row.id, nowIso())
    .run();
  if (!res.meta.changes) return fail(409, "VERBODEN", "De geplande verzending is net gestart en kan niet meer geannuleerd worden.");
  await log(db, row.id, "geplande verzending geannuleerd").run();
  return null;
}

// Stopt een lopende definitieve verzending: wat nog wacht, wordt overgeslagen. Wat al in verwerking is, kan vertrekken.
async function stop(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  if (body.confirm !== "STOPPEN") return fail(400, "VALIDATIE", "Typ STOPPEN om te bevestigen.");
  const now = nowIso();
  const sends = `SELECT id FROM comm_sends WHERE newsletter_id = ?1 AND kind = 'definitief' AND status = 'bezig'`;
  const [res] = await db.batch([
    db
      .prepare(`UPDATE comm_recipients SET status = 'overgeslagen', reason = 'Verzending gestopt door het bestuur', updated_at = ?2 WHERE status = 'wachtend' AND send_id IN (${sends})`)
      .bind(row.id, now),
    db.prepare(`UPDATE comm_sends SET status = 'geannuleerd', finished_at = ?2 WHERE id IN (${sends})`).bind(row.id, now),
    db.prepare("UPDATE comm_newsletters SET status = 'geannuleerd', updated_at = ?2 WHERE id = ?1 AND status = 'bezig'").bind(row.id, now),
    log(db, row.id, "verzending gestopt"),
  ]);
  return json({ skipped: res.meta.changes ?? 0 });
}

async function duplicate(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  const target = body.eventId === undefined ? row.event_id : body.eventId;
  if (!validEventId(target) || target.startsWith(`${CONNECTION_TEST_KEY}-`)) return fail(400, "VALIDATIE", "Kies een geldig evenement.");
  if (isGarageEvent(target)) return fail(400, "VALIDATIE", GARAGE_ELSEWHERE);
  const { key, year } = eventParts(target);
  const name = target === row.event_id ? `${row.name} (kopie)` : row.name.includes(String(row.year)) ? row.name.replaceAll(String(row.year), String(year)) : `${row.name} (${year})`;
  // De kopie verwijst naar dezelfde afbeeldingen: een afbeelding is per sleutel onveranderlijk, dus geen kopie nodig.
  const copy = await db
    .prepare(
      `INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content, duplicated_from) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING *`,
    )
    .bind(target, key, year, row.kind, name, row.content, row.id)
    .first<NewsletterRow>();
  await db.batch([log(db, copy!.id, "aangemaakt", `Kopie van mail ${row.id} (${row.name})`), log(db, row.id, "gedupliceerd", `Kopie: mail ${copy!.id}`)]);
  return copy!;
}

async function setExclusion(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  if (!email || typeof body.excluded !== "boolean") return fail(400, "VALIDATIE", "Ongeldige aanvraag.");
  await db.batch([
    body.excluded
      ? db.prepare("INSERT INTO comm_exclusions (newsletter_id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING").bind(row.id, email, nowIso())
      : db.prepare("DELETE FROM comm_exclusions WHERE newsletter_id = ?1 AND email = ?2").bind(row.id, email),
    log(db, row.id, body.excluded ? "ontvanger uitgesloten" : "ontvanger weer ingesloten"),
  ]);
  return json(await recipientsAnswer(db, row));
}

async function recipientsAnswer(db: D1Database, row: NewsletterRow): Promise<RecipientsAnswer> {
  const erased = await db.prepare("SELECT personal_data_erased_at AS at FROM events WHERE id = ?1").bind(row.event_id).first<{ at: string | null }>();
  return { ...(await recipientsFor(db, row)), erased: Boolean(erased?.at) };
}

async function history(db: D1Database, row: NewsletterRow, withSender = false): Promise<SendHistory> {
  const { results: sends } = await db.prepare("SELECT * FROM comm_sends WHERE newsletter_id = ?1 ORDER BY id DESC").bind(row.id).all<SendRow>();
  const summaries = await sendSummaries(db, sends);
  const { results } = await db
    .prepare(
      `SELECT r.* FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id WHERE s.newsletter_id = ?1 ORDER BY r.send_id DESC, r.email`,
    )
    .bind(row.id)
    .all<Record<string, unknown>>();
  return summaries.map((s) => ({
    ...s,
    recipients: results
      .filter((r) => r.send_id === s.id)
      .map(
        (r): SendRecipient => ({
          id: r.id as number,
          email: r.email as string,
          status: r.status as RecipientStatus,
          reason: r.reason as string | null,
          attempts: r.attempts as number,
          generation: r.generation as number,
          sendKey: r.send_key as string | null,
          acceptedAt: r.accepted_at as string | null,
          providerMessageId: r.provider_message_id as string | null,
          error: r.error as string | null,
          updatedAt: r.updated_at as string,
          ...(withSender && "sender" in r ? { sender: (r.sender as string | null) ?? null } : {}),
        }),
      ),
  }));
}

// "Mislukt" (MailApp gaf een bevestigde fout) opnieuw in de wachtrij, met een nieuwe verzendsleutel. "Onzeker" nooit.
async function retryFailed(db: D1Database, sendId: number, body: Record<string, unknown>) {
  if (body.confirm !== "OPNIEUW") return fail(400, "VALIDATIE", "Bevestig eerst dat de mislukte mails opnieuw verstuurd mogen worden.");
  const send = await db.prepare("SELECT * FROM comm_sends WHERE id = ?1").bind(sendId).first<SendRow>();
  if (!send) return fail(404, "NIET_GEVONDEN", "Onbekende verzending.");
  if (send.status === "geannuleerd") return fail(409, "VERBODEN", "Deze verzending werd gestopt.");
  const now = nowIso();
  const [res] = await db.batch([
    db
      .prepare(
        `UPDATE comm_recipients SET status = 'wachtend', generation = generation + 1, error = NULL, lease_until = NULL, updated_at = ?2
         WHERE send_id = ?1 AND status = 'mislukt' AND email <> '[gewist]'`,
      )
      .bind(sendId, now),
    db.prepare("UPDATE comm_sends SET status = 'bezig', finished_at = NULL WHERE id = ?1 AND EXISTS (SELECT 1 FROM comm_recipients WHERE send_id = ?1 AND status = 'wachtend')").bind(sendId),
    db
      .prepare("UPDATE comm_newsletters SET status = 'bezig', updated_at = ?3 WHERE id = ?1 AND ?2 = 'definitief' AND status = 'verzonden' AND EXISTS (SELECT 1 FROM comm_sends WHERE id = ?4 AND status = 'bezig')")
      .bind(send.newsletter_id, send.kind, now, sendId),
  ]);
  const count = res.meta.changes ?? 0;
  if (count) await log(db, send.newsletter_id, "mislukte mails opnieuw in de wachtrij", `${count} adres(sen)`, sendId).run();
  return json({ requeued: count });
}

// ---------- Afbeeldingen ----------

const positive = (value: string | null, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

// Eén aanvraag met ruwe bytes: eerst het origineel (ongewijzigd), dan de e-mailversie (in de browser verkleind en
// zonder EXIF). Geen multipart: dat kost op het gratis plan te veel rekentijd. De vingerafdruk van het origineel
// rekent de browser uit (een groot bestand hashen past niet in 10 ms); die van de kleine e-mailversie de server.
async function uploadImage(request: Request, env: CommEnv, db: D1Database, row: NewsletterRow, base = ADMIN_BASE) {
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
  const length = Number(request.headers.get("Content-Length"));
  if (!request.headers.get("Content-Length") || !Number.isInteger(length) || length < 1)
    return fail(411, "VALIDATIE", "De upload heeft geen lengte. Probeer opnieuw.");
  if (length > ORIGINAL_MAX_BYTES + MAIL_IMAGE_MAX_BYTES) return fail(413, "VALIDATIE", "Dit bestand is te groot (hoogstens 15 MB).");
  const url = new URL(request.url);
  const originalBytes = positive(url.searchParams.get("origineel"), ORIGINAL_MAX_BYTES);
  const width = positive(url.searchParams.get("breedte"), MAIL_IMAGE_SIDE * 2);
  const height = positive(url.searchParams.get("hoogte"), MAIL_IMAGE_SIDE * 2);
  const originalHash = url.searchParams.get("hash") ?? "";
  const name = (url.searchParams.get("naam") ?? "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120) || null;
  if (!originalBytes || !width || !height || !/^[0-9a-f]{64}$/.test(originalHash)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== length || originalBytes >= bytes.byteLength) return fail(400, "VALIDATIE", "De upload is onvolledig. Probeer opnieuw.");
  const original = bytes.subarray(0, originalBytes);
  const mail = bytes.subarray(originalBytes);
  const originalType = sniffImage(original);
  const mailType = sniffImage(mail);
  if (!originalType) return fail(400, "VALIDATIE", "Dit bestandstype kan niet: gebruik een foto in JPG, PNG of WebP.");
  if (mailType !== "image/jpeg" && mailType !== "image/png") return fail(400, "VALIDATIE", "De e-mailversie moet JPEG of PNG zijn.");
  if (mail.byteLength > MAIL_IMAGE_MAX_BYTES) return fail(413, "VALIDATIE", "De e-mailversie is te groot (hoogstens 2 MB).");
  const digest = await crypto.subtle.digest("SHA-256", mail);
  const mailHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const id = crypto.randomUUID();
  const originalKey = `nieuwsbrief-${id}-origineel.${IMAGE_EXTENSIONS[originalType]}`;
  const mailKey = `nieuwsbrief-${id}-mail.${IMAGE_EXTENSIONS[mailType]}`;
  await store.put(originalKey, original, originalType);
  await store.put(mailKey, mail, mailType);
  const image = await db
    .prepare(
      `INSERT INTO comm_images (event_id, year, newsletter_id, name, original_key, original_type, original_bytes, original_sha256,
         mail_key, mail_type, mail_bytes, mail_sha256, width, height, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15) RETURNING *`,
    )
    .bind(row.event_id, row.year, row.id, name, originalKey, originalType, original.byteLength, originalHash, mailKey, mailType, mail.byteLength, mailHash, width, height, nowIso())
    .first<ImageRow>();
  await log(db, row.id, "afbeelding opgeladen", `${width} × ${height} px, ${Math.round(mail.byteLength / 1024)} kB in de mail`).run();
  return json(toImage(image!, base), 201);
}

const USED_IN = (table: string) =>
  `SELECT 1 FROM ${table} t, json_each(t.content, '$.images') j WHERE json_extract(j.value, '$.id') = ?1`;

// Een afbeelding die nog in een mail zit (concept, goedgekeurde versie of verstuurde mail) blijft bewaard.
async function deleteImage(env: CommEnv, db: D1Database, id: number) {
  const row = await db.prepare("SELECT * FROM comm_images WHERE id = ?1").bind(id).first<ImageRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  const used = await db
    .prepare(`SELECT EXISTS (${USED_IN("comm_newsletters")}) OR EXISTS (${USED_IN("comm_snapshots")}) OR EXISTS (${USED_IN("comm_sends")}) AS used`)
    .bind(id)
    .first<{ used: number }>();
  if (used?.used) return fail(409, "VERBODEN", "Deze afbeelding zit nog in een mail (ook een kopie of een verstuurde mail telt). Ze blijft bewaard.");
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
  await db.batch([db.prepare("DELETE FROM comm_images WHERE id = ?1").bind(id), log(db, row.newsletter_id, "afbeelding verwijderd")]);
  await store.delete([row.original_key, row.mail_key]);
  return json({ id });
}

async function serveImage(env: CommEnv, db: D1Database, id: number, which: string) {
  const row = await db.prepare("SELECT * FROM comm_images WHERE id = ?1").bind(id).first<ImageRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
  const original = which === "origineel";
  const file = await store.get(original ? row.original_key : row.mail_key);
  if (!file) return fail(404, "NIET_GEVONDEN", "Het bestand ontbreekt in de opslag.");
  return fileResponse(file, original ? row.original_type : row.mail_type, "private, no-store");
}

// ---------- Instellingen en afmeldlijst ----------

async function testRecipients(db: D1Database) {
  const row = await db.prepare("SELECT value FROM comm_settings WHERE key = 'test_recipients'").first<{ value: string }>();
  return cleanTestRecipients(row ? JSON.parse(row.value) : null) ?? ["gert.vg1984@gmail.com"];
}

async function settings(env: CommEnv, db: D1Database): Promise<CommSettings> {
  const { results } = await db.prepare("SELECT email, created_at FROM comm_unsubscribes ORDER BY created_at DESC").all<{ email: string; created_at: string }>();
  return { testRecipients: await testRecipients(db), unsubscribes: results.map((r) => ({ email: r.email, createdAt: r.created_at })), storage: Boolean(fileStore(env)) };
}

async function patchSettings(env: CommEnv, db: D1Database, body: Record<string, unknown>) {
  if (body.testRecipients !== undefined) {
    const list = cleanTestRecipients(body.testRecipients);
    if (!list) return fail(400, "VALIDATIE", "Vul één tot drie geldige e-mailadressen in.");
    await db.batch([
      db.prepare("INSERT INTO comm_settings (key, value, updated_at) VALUES ('test_recipients', ?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(list), nowIso()),
      log(db, null, "testadressen gewijzigd", `${list.length} adres(sen)`),
    ]);
  }
  if (body.unsubscribe !== undefined) {
    const email = typeof body.unsubscribe === "string" ? normalizeEmail(body.unsubscribe) : "";
    if (!validEmail(email)) return fail(400, "VALIDATIE", "Vul een geldig e-mailadres in.");
    await db.batch([
      body.remove === true
        ? db.prepare("DELETE FROM comm_unsubscribes WHERE email = ?1").bind(email)
        : db.prepare("INSERT INTO comm_unsubscribes (email, created_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING").bind(email, nowIso()),
      log(db, null, body.remove === true ? "adres van de afmeldlijst gehaald" : "adres op de afmeldlijst gezet"),
    ]);
  }
  return json(await settings(env, db));
}

// ---------- Router (/api/beheer/communicatie/...) ----------

export async function handleCommunicationAdmin(request: Request, env: CommEnv, path: string[]) {
  const method = request.method;
  const [, sub, key, action, ...rest] = path;
  const upload = method === "POST" && sub === "nieuwsbrieven" && action === "afbeeldingen";
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request))) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (!(await validSession(env, request.headers.get("Cookie")))) return fail(401, "NIET_INGELOGD", "Log opnieuw in.");
  const db = env.DB!;
  if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  try {
    await registerEventYears(db);
    const body = method === "GET" || upload ? {} : ((await readBody(request)) ?? {});
    if (sub === "evenementen" && !key && method === "GET") return json(await listEvents(db));
    if (sub === "instellingen" && !key) {
      if (method === "GET") return json(await settings(env, db));
      if (method === "PATCH") return await patchSettings(env, db, body);
    }
    if (sub === "afbeeldingen") {
      if (!key && method === "GET") {
        const eventId = new URL(request.url).searchParams.get("evenement");
        const { results } = await db
          .prepare("SELECT * FROM comm_images WHERE (?1 IS NULL OR event_id = ?1) AND event_id NOT LIKE 'garageverkoop-%' ORDER BY id DESC LIMIT 200")
          .bind(validEventId(eventId) ? eventId : null)
          .all<ImageRow>();
        return json(results.map((r) => toImage(r)));
      }
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1 || (await garageImage(db, id))) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
      if (!action && method === "DELETE") return await deleteImage(env, db, id);
      if ((action === "mail" || action === "origineel") && method === "GET") return await serveImage(env, db, id, action);
    }
    if (sub === "verzendingen" && action === "opnieuw" && method === "POST") {
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1 || (await garageSend(db, id))) return fail(404, "NIET_GEVONDEN", "Onbekende verzending.");
      return await retryFailed(db, id, body);
    }
    if (sub === "nieuwsbrieven") {
      if (!key && method === "GET") {
        const eventId = new URL(request.url).searchParams.get("evenement");
        const { results } = await db
          .prepare(
            "SELECT * FROM comm_newsletters WHERE (?1 IS NULL OR event_id = ?1) AND event_key NOT IN ('garageverkoop', 'mailverbinding') ORDER BY year DESC, id DESC",
          )
          .bind(validEventId(eventId) ? eventId : null)
          .all<NewsletterRow>();
        return json(await Promise.all(results.map(summaryOf)));
      }
      if (!key && method === "POST") {
        const created = await createNewsletter(db, body);
        return created instanceof Response ? created : json(await detail(db, env, created), 201);
      }
      const id = Number(key);
      const row = Number.isInteger(id) && id > 0 ? await newsletter(db, id) : null;
      if (!row || notSinterklaas(row.event_key)) return fail(404, "NIET_GEVONDEN", "Onbekende mail.");
      const fresh = async (status = 200) => json(await detail(db, env, (await newsletter(db, id))!), status);
      if (!action && method === "GET") return await fresh();
      if (!action && method === "PATCH") return (await patchNewsletter(db, row, body)) ?? (await fresh());
      if (action === "ontvangers" && method === "GET") return json(await recipientsAnswer(db, row));
      if (action === "historiek" && method === "GET") return json(await history(db, row));
      if (method !== "POST") return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
      switch (action) {
        case "afbeeldingen":
          return await uploadImage(request, env, db, row);
        case "herstellen": {
          const title = await eventTitle(db, row.event_id);
          return (await saveContent(db, row, body.version, defaultContent(row.kind, { eventTitle: title, year: row.year }), "herstellen")) ?? (await fresh());
        }
        case "dupliceren": {
          const copy = await duplicate(db, row, body);
          return copy instanceof Response ? copy : json(await detail(db, env, copy), 201);
        }
        case "goedkeuren":
          return (await approve(db, row, body)) ?? (await fresh());
        case "test":
          return await sendTest(db, row, body);
        case "versturen":
          return await sendNow(db, row, body);
        case "plannen":
          return (await schedule(db, row, body)) ?? (await fresh());
        case "annuleren":
          return (await unschedule(db, row)) ?? (await fresh());
        case "stoppen":
          return await stop(db, row, body);
        case "uitsluiten":
          return await setExclusion(db, row, body);
      }
    }
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// ---------- Garageverkoop (migratie 0021): /api/beheer/garage/communicatie/... ----------
//
// Rechten (server-side, per aanvraag; src/garage/regels.ts):
// - hoofdbeheerder: alles;
// - garage_beheerder (met wijk): alleen de toegekende jaren, alleen mails van de eigen wijk of aan één deelnemer van de
//   eigen wijk; gezamenlijke mails (alle wijken) alleen met het recht gezamenlijke_communicatie. In ontvangerslijst en
//   historiek ziet hij alleen de adressen die hij ook in Deelnemersbeheer mag zien;
// - alleen_lezen: niets.
// Een Sinterklaasmail is via deze ingang nooit bereikbaar (403); een Garageverkoopmail niet via /api/beheer/communicatie.

const GARAGE_ELSEWHERE = "Mails voor de Garageverkoop maak je bij Communicatie, met Garageverkoop als evenement.";
const GARAGE_MIGRATION_OFF = "Communicatie voor de Garageverkoop is nog niet ingesteld: de databasemigratie 0021 ontbreekt.";
const DENIED = () => fail(403, "VERBODEN", "Hiervoor heb je geen toegang.");
const OUTSIDE = "Dit adres hoort bij een deelnemer van een andere wijk.";

type ScopeRow = {
  newsletter_id: number;
  event_id: string;
  template: GarageTemplate;
  association_id: string | null;
  statuses: string;
  registration_id: number | null;
  created_by: number | null;
  created_at: string;
};
// date_confirmed komt uit migratie 0025 (andere stroom): zonder die kolom is de datum nog niet bevestigd.
type GarageEventRow = {
  id: string;
  year: number;
  title: string;
  event_date: string | null;
  start_time: string | null;
  end_time: string | null;
  confirm_mail: number;
  date_confirmed?: number | null;
  conditions_text?: string | null;
};

const scopeOf = (db: D1Database, id: number) => db.prepare("SELECT * FROM comm_garage WHERE newsletter_id = ?1").bind(id).first<ScopeRow>();
function statusesOf(scope: ScopeRow): GarageStatus[] {
  try {
    return cleanStatuses(JSON.parse(scope.statuses)) ?? [];
  } catch {
    return [];
  }
}

async function garageEventRow(db: D1Database, id: string) {
  try {
    return await db
      .prepare("SELECT * FROM garage_events WHERE id = ?1")
      .bind(id)
      .first<GarageEventRow>();
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return null;
    throw error;
  }
}
const eventInfoOf = (e: GarageEventRow): GarageEventInfo => ({
  title: e.title,
  year: e.year,
  date: e.event_date,
  startTime: e.start_time,
  endTime: e.end_time,
  confirmed: e.date_confirmed === 1,
  conditions: e.conditions_text ?? null,
});
// Met de e-mailadressen van de deelnemende wijken (Instellingen › Wijken) voor "Vragen of wijzigingen?" in de mail.
async function garageEventInfo(db: D1Database, id: string): Promise<GarageEventInfo | null> {
  const row = await garageEventRow(db, id);
  if (!row) return null;
  const { results } = await db
    .prepare(
      `SELECT a.name, a.contact_email AS email FROM garage_event_associations ea JOIN associations a ON a.id = ea.association_id
       WHERE ea.event_id = ?1 AND ea.active = 1 AND a.active = 1 ORDER BY a.sort, a.name`,
    )
    .bind(id)
    .all<{ name: string; email: string | null }>();
  return { ...eventInfoOf(row), contacts: results };
}

// Voor de Sinterklaasingang: hoort deze afbeelding of verzending bij een Garageverkoopmail (of een verbindingstest)?
async function garageImage(db: D1Database, id: number) {
  const row = await db.prepare("SELECT event_id FROM comm_images WHERE id = ?1").bind(id).first<{ event_id: string }>();
  return Boolean(row && isGarageEvent(row.event_id));
}
const notSinterklaas = (key: string | undefined) => key === GARAGE_EVENT_KEY || key === CONNECTION_TEST_KEY;
async function garageSend(db: D1Database, id: number) {
  const row = await db
    .prepare("SELECT n.event_key FROM comm_sends s JOIN comm_newsletters n ON n.id = s.newsletter_id WHERE s.id = ?1")
    .bind(id)
    .first<{ event_key: string }>();
  return notSinterklaas(row?.event_key);
}

// ---------- Rechten ----------

const garageUser = (actor: Actor) => isMain(actor) || (actor.role === "garage_beheerder" && Boolean(actor.associationId));
const mayUseEvent = (actor: Actor, eventId: unknown): eventId is string => garageUser(actor) && isGarageEvent(eventId) && canSeeEvent(actor, eventId);

async function mayUseNewsletter(db: D1Database, actor: Actor, row: NewsletterRow, scope: ScopeRow | null) {
  if (row.event_key !== GARAGE_EVENT_KEY || !scope || !mayUseEvent(actor, row.event_id)) return false;
  if (isMain(actor)) return true;
  if (scope.registration_id !== null) {
    const reg = await db
      .prepare("SELECT association_id FROM garage_registrations WHERE id = ?1")
      .bind(scope.registration_id)
      .first<{ association_id: string | null }>();
    return scope.association_id === actor.associationId && reg?.association_id === actor.associationId;
  }
  if (scope.association_id === null) return actor.rights.gezamenlijke_communicatie === true;
  return scope.association_id === actor.associationId;
}

async function newsletterAllowed(db: D1Database, actor: Actor, id: number | null) {
  if (id === null) return false;
  const row = await newsletter(db, id);
  return Boolean(row) && (await mayUseNewsletter(db, actor, row!, await scopeOf(db, id)));
}

async function associationList(db: D1Database) {
  const { results } = await db.prepare("SELECT id, name FROM associations ORDER BY sort, id").all<{ id: string; name: string }>();
  return results;
}

// Mag deze gebruiker de persoonsgegevens van een inschrijving uit deze wijk zien (zoals in Deelnemersbeheer)?
async function readerOf(db: D1Database, actor: Actor) {
  const scope = personalScope(actor, (await associationList(db)).map((a) => a.id));
  const unassigned = seesUnassigned(actor);
  return (associationId: string | null) => (associationId === null ? unassigned : scope.includes(associationId));
}

// De adressen die deze gebruiker mag zien; null = alles (hoofdbeheerder).
async function visibleEmails(db: D1Database, actor: Actor, eventId: string): Promise<Set<string> | null> {
  if (isMain(actor)) return null;
  const mayRead = await readerOf(db, actor);
  const { results } = await db
    .prepare("SELECT email, association_id FROM garage_registrations WHERE event_id = ?1 AND erased_at IS NULL")
    .bind(eventId)
    .all<{ email: string; association_id: string | null }>();
  return new Set(results.filter((r) => mayRead(r.association_id)).map((r) => normalizeEmail(r.email)));
}

async function imageAllowed(db: D1Database, actor: Actor, image: ImageRow) {
  if (!isGarageEvent(image.event_id) || !mayUseEvent(actor, image.event_id)) return false;
  return isMain(actor) || (await newsletterAllowed(db, actor, image.newsletter_id));
}

// Een afbeelding uit een mail die deze gebruiker niet mag openen (of uit de Sinterklaascommunicatie) kan niet in zijn mail.
async function foreignImage(db: D1Database, actor: Actor, content: unknown) {
  const clean = cleanContent(content);
  if (!clean.ok || !clean.content.images.length) return false;
  for (const image of await imagesFor(db, clean.content)) if (!(await imageAllowed(db, actor, image))) return true;
  return false;
}

// ---------- Antwoorden ----------

async function scopeInfo(db: D1Database, scope: ScopeRow): Promise<GarageScope> {
  const [association, registration] = await db.batch([
    db.prepare("SELECT name FROM associations WHERE id = ?1").bind(scope.association_id),
    db.prepare("SELECT reference FROM garage_registrations WHERE id = ?1").bind(scope.registration_id),
  ]);
  return {
    template: scope.template,
    templateLabel: GARAGE_TEMPLATE_LABELS[scope.template],
    associationId: scope.association_id,
    associationName: (association.results[0] as { name: string } | undefined)?.name ?? null,
    statuses: statusesOf(scope),
    registrationId: scope.registration_id,
    reference: (registration.results[0] as { reference: string } | undefined)?.reference ?? null,
  };
}

const garageSummary = async (db: D1Database, row: NewsletterRow, scope: ScopeRow): Promise<NewsletterSummary> => ({
  ...(await summaryOf(row)),
  garage: await scopeInfo(db, scope),
});

// ---------- Afzenders en verbindingen (migratie 0024) ----------

// De afzenderwijken van een Garageverkoopmail: één deelnemer = zijn wijk (zonder wijk: geen, hij wacht op controle), een
// wijkmail = die wijk, gezamenlijk = elke meedoende wijk. Zonder migratie 0024: alleen centraal.
async function sendersOf(db: D1Database, scope: ScopeRow, perWijk: boolean): Promise<(string | null)[]> {
  if (!perWijk) return [null];
  if (scope.registration_id !== null) {
    const reg = await db
      .prepare("SELECT association_id FROM garage_registrations WHERE id = ?1")
      .bind(scope.registration_id)
      .first<{ association_id: string | null }>();
    return reg?.association_id ? [reg.association_id] : [];
  }
  if (scope.association_id !== null) return [scope.association_id];
  return activeOf(await eventAssociations(db, scope.event_id)).map((a) => a.id);
}

// Naam, toestand en wachtreden per afzender (voor ontvangers, historiek en de doelgroep). null = migratie 0024 ontbreekt.
async function connectionView(env: CommEnv, db: D1Database) {
  const connections = await loadConnections(db);
  if (!connections) return null;
  const associations = await associationInfo(db);
  const now = Date.now();
  const nameOf = (id: string | null) => associations.get(id ?? CENTRAL)?.name ?? id ?? SENDER.name;
  const stateFor = (id: string | null) => {
    const own = id ?? CENTRAL;
    const row = connections.get(own);
    return row ? stateOf(env, own, row, now) : null;
  };
  // Zonder afzender (centraal): een pauze van Oosthoek houdt die berichten niet tegen (zie claimNewsletters).
  const waitingOf = (id: string | null) => {
    const row = connections.get(id ?? CENTRAL);
    return waitingText(nameOf(id), row ? { state: stateFor(id)!, sending: id === null || row.sending === 1 } : null);
  };
  return { connections, nameOf, stateFor, waitingOf };
}

// Voor de voorvertoning: per afzenderwijk de opmaak en fictieve voorbeeldwaarden.
async function mailPreview(env: CommEnv, db: D1Database, row: NewsletterRow, scope: ScopeRow): Promise<MailPreview> {
  const connections = await loadConnections(db);
  const associations = await associationInfo(db);
  const info = (await garageEventInfo(db, row.event_id)) ?? { title: row.name, year: row.year, date: null, startTime: null, endTime: null };
  const senders: MailPreview["senders"] = [];
  // Zonder afzender (deelnemer zonder wijk) toont het voorbeeld de centrale opmaak; versturen kan dan niet.
  const ids = await sendersOf(db, scope, connections !== null);
  for (const id of ids.length ? ids : [null]) {
    const s = await senderOf(env, id, associations, connections);
    senders.push({ associationId: id, name: s.name, brand: s.brand, logoUrl: s.logoUrl, values: sampleValues(info, { name: s.name, prefix: s.prefix }) });
  }
  return { senders, website: GARAGE_WEBSITE, transactional: isTransactional(scope.template) };
}

async function garageDetail(db: D1Database, env: CommEnv, id: number): Promise<NewsletterDetail> {
  const row = (await newsletter(db, id))!;
  const scope = (await scopeOf(db, id))!;
  return { ...(await detail(db, env, row, GARAGE_BASE)), garage: await scopeInfo(db, scope), mail: await mailPreview(env, db, row, scope) };
}

async function garageList(db: D1Database, actor: Actor, eventId: string, registrationId: number | null = null) {
  const [rows, scopes] = await db.batch([
    db.prepare("SELECT * FROM comm_newsletters WHERE event_id = ?1 AND event_key = 'garageverkoop' ORDER BY id DESC").bind(eventId),
    db.prepare("SELECT * FROM comm_garage WHERE event_id = ?1 AND (?2 IS NULL OR registration_id = ?2)").bind(eventId, registrationId),
  ]);
  const byId = new Map((scopes.results as ScopeRow[]).map((s) => [s.newsletter_id, s]));
  const out: NewsletterSummary[] = [];
  for (const row of rows.results as NewsletterRow[]) {
    const scope = byId.get(row.id);
    if (scope && (await mayUseNewsletter(db, actor, row, scope))) out.push(await garageSummary(db, row, scope));
  }
  return out;
}

async function garageEvents(db: D1Database, actor: Actor): Promise<CommEvent[]> {
  const { results } = await db.prepare("SELECT id, year, title FROM garage_events ORDER BY year DESC").all<{ id: string; year: number; title: string }>();
  const out: CommEvent[] = [];
  for (const e of results.filter((e) => mayUseEvent(actor, e.id)))
    out.push({ id: e.id, title: e.title, key: GARAGE_EVENT_KEY, year: e.year, closing: null, newsletters: (await garageList(db, actor, e.id)).length });
  return out;
}

const GARAGE_STATUS_TEXT: Record<GarageStatus, string> = {
  nieuw: "nieuw",
  te_controleren: "te controleren",
  goedgekeurd: "goedgekeurd",
  bevestigd: "bevestigd",
  geannuleerd: "geannuleerd",
};

function describeScope(info: GarageScope) {
  const statuses = info.statuses.map((s) => GARAGE_STATUS_TEXT[s]).join(", ");
  const who =
    info.registrationId !== null
      ? `Alleen deelnemer ${info.reference ?? info.registrationId}`
      : info.associationId === null
        ? `Deelnemers van alle wijken samen (gezamenlijke mail) met status ${statuses}`
        : `Deelnemers van ${info.associationName ?? info.associationId} met status ${statuses}`;
  const noWijk = info.registrationId === null ? " Een inschrijving zonder wijk krijgt niets tot de wijk gekend is." : "";
  const once =
    info.registrationId === null && info.associationId === null
      ? "Elk adres krijgt deze gezamenlijke mail één keer, via de wijk van zijn eerste inschrijving"
      : "Elk adres krijgt de mail één keer";
  return (
    `${who}. ${once}, en één keer per inschrijving als de mail een inschrijvingsnummer, ` +
    `verkoopadres, status of locatienummer bevat. Elke wijk verstuurt via haar eigen e-mailverbinding.${noWijk} ` +
    "De lijst wordt vastgelegd op het moment van verzenden."
  );
}

// Voor wie, per afzenderwijk: "Alleen Hemelrijk", "Beide wijken" (of "Alle wijken"), met het aantal berichten en waarom
// ze (nog) wachten. Alleen aantallen: geen adressen van een andere wijk.
async function audienceOf(env: CommEnv, db: D1Database, overview: RecipientOverview, scope: ScopeRow): Promise<Audience | undefined> {
  const view = await connectionView(env, db);
  if (!view) return undefined;
  const counts = new Map<string | null, number>();
  for (const r of overview.rows) if (r.state === "ok") counts.set(r.sender ?? null, (counts.get(r.sender ?? null) ?? 0) + 1);
  const ids = await sendersOf(db, scope, true);
  for (const id of counts.keys()) if (!ids.includes(id)) ids.push(id);
  const groups = ids.map((id) => {
    const messages = counts.get(id) ?? 0;
    return { associationId: id, name: view.nameOf(id), messages, connection: view.stateFor(id), waiting: messages ? view.waitingOf(id) : null };
  });
  const joint = scope.association_id === null && scope.registration_id === null;
  const label = joint ? (ids.length === 2 ? "Beide wijken" : "Alle wijken") : `Alleen ${shortName(view.nameOf(ids[0] ?? null))}`;
  return { label, groups };
}

async function garageRecipients(env: CommEnv, db: D1Database, actor: Actor, row: NewsletterRow, scope: ScopeRow): Promise<RecipientsAnswer> {
  const { overview } = await messagesFor(db, row);
  const visible = await visibleEmails(db, actor, row.event_id);
  const rows = visible ? overview.rows.filter((r) => visible.has(r.email)) : overview.rows;
  const audience = await audienceOf(env, db, overview, scope);
  return {
    ...overview,
    rows,
    erased: false,
    ...(visible ? { hidden: overview.rows.length - rows.length } : {}),
    description: describeScope(await scopeInfo(db, scope)),
    ...(audience ? { audience } : {}),
  };
}

async function garageHistory(env: CommEnv, db: D1Database, actor: Actor, row: NewsletterRow): Promise<SendHistory> {
  const view = await connectionView(env, db);
  const all = (await history(db, row, view !== null)).map((s) =>
    view
      ? {
          ...s,
          recipients: s.recipients.map((r) => ({
            ...r,
            senderName: view.nameOf(r.sender ?? null),
            // Waarom een wachtend bericht nog niet vertrekt ("Wacht op verbinding Hemelrijk").
            waiting: r.status === "wachtend" && s.status === "bezig" ? view.waitingOf(r.sender ?? null) : null,
          })),
        }
      : s,
  );
  const visible = await visibleEmails(db, actor, row.event_id);
  if (!visible) return all;
  // Een testmail gaat naar beheerdersadressen; bij de echte verzending alleen de adressen die hij mag zien.
  return all.map((s) => (s.kind === "test" ? s : { ...s, recipients: s.recipients.filter((r) => visible.has(r.email)) }));
}

// ---------- Aanmaken, wijzigen, kopiëren ----------

type ScopeChoice = { associationId: string | null; suffix: string } | Response;

// Wijk of gezamenlijk kiezen: een garage_beheerder alleen de eigen wijk, gezamenlijk alleen met het recht.
async function chooseAssociation(db: D1Database, actor: Actor, eventId: string, value: unknown): Promise<ScopeChoice> {
  const wanted = value === undefined || value === null || value === "" ? null : value;
  if (wanted === null) {
    if (!isMain(actor) && actor.rights.gezamenlijke_communicatie !== true) return DENIED();
    return { associationId: null, suffix: "gezamenlijk" };
  }
  if (typeof wanted !== "string") return fail(400, "VALIDATIE", "Kies een wijk.");
  if (!isMain(actor) && wanted !== actor.associationId) return DENIED();
  const found = activeOf(await eventAssociations(db, eventId)).find((a) => a.id === wanted);
  if (!found) return fail(400, "VALIDATIE", "Deze wijk doet dit jaar niet mee.");
  return { associationId: wanted, suffix: found.name };
}

// In dezelfde transactie als het aanmaken van de mail: last_insert_rowid() is die mail.
const scopeInsert = (
  db: D1Database,
  actor: Actor,
  eventId: string,
  template: GarageTemplate,
  associationId: string | null,
  statuses: GarageStatus[],
  registrationId: number | null,
) =>
  db
    .prepare(
      `INSERT INTO comm_garage (newsletter_id, event_id, template, association_id, statuses, registration_id, created_by, created_at)
       VALUES (last_insert_rowid(), ?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(eventId, template, associationId, JSON.stringify(statuses), registrationId, actor.id, nowIso());

async function createGarageNewsletter(db: D1Database, actor: Actor, body: Record<string, unknown>): Promise<number | Response> {
  const eventId = body.eventId;
  if (!isGarageEvent(eventId)) return fail(400, "VALIDATIE", "Kies een Garageverkoopjaar.");
  const event = await garageEventRow(db, eventId);
  if (!event) return fail(404, "NIET_GEVONDEN", "Onbekend Garageverkoopjaar.");
  if (!mayUseEvent(actor, eventId)) return DENIED();
  if (!isGarageTemplate(body.template)) return fail(400, "VALIDATIE", "Kies een sjabloon.");
  const template = body.template;
  let associationId: string | null;
  let registrationId: number | null = null;
  let suffix: string;
  if (body.registrationId !== undefined && body.registrationId !== null) {
    const id = body.registrationId;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1) return fail(400, "VALIDATIE", "Ongeldige inschrijving.");
    const reg = await db
      .prepare("SELECT id, event_id, association_id, reference, erased_at FROM garage_registrations WHERE id = ?1")
      .bind(id)
      .first<{ id: number; event_id: string; association_id: string | null; reference: string; erased_at: string | null }>();
    if (!reg || reg.event_id !== eventId || reg.erased_at) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
    // Contacteren = eigen deelnemers (zoals wijzigen in Deelnemersbeheer).
    if (!isMain(actor) && !canEditIn(actor, reg.association_id)) return DENIED();
    associationId = reg.association_id;
    registrationId = reg.id;
    suffix = reg.reference;
  } else {
    const choice = await chooseAssociation(db, actor, eventId, body.associationId);
    if (choice instanceof Response) return choice;
    ({ associationId, suffix } = choice);
  }
  const statuses = body.statuses === undefined ? defaultStatuses(registrationId !== null) : cleanStatuses(body.statuses);
  if (!statuses) return fail(400, "VALIDATIE", "Kies minstens één status.");
  const content = garageDefaultContent(template, eventInfoOf(event));
  const name = `${GARAGE_TEMPLATE_LABELS[template]} ${event.title} – ${suffix}`;
  const [inserted] = await db.batch([
    db
      .prepare(`INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id`)
      .bind(eventId, GARAGE_EVENT_KEY, event.year, GARAGE_TEMPLATE_KIND[template], name, JSON.stringify(content)),
    scopeInsert(db, actor, eventId, template, associationId, statuses, registrationId),
  ]);
  const id = (inserted.results[0] as { id: number }).id;
  await log(db, id, "aangemaakt", `Garageverkoopsjabloon ${GARAGE_TEMPLATE_LABELS[template].toLowerCase()}`).run();
  return id;
}

// Ontvangers wijzigen (wijk, statussen): alleen zolang er niets gepland of verstuurd is; niet bij één deelnemer.
async function patchScope(db: D1Database, actor: Actor, row: NewsletterRow, scope: ScopeRow, body: Record<string, unknown>) {
  if (!["concept", "goedgekeurd", "geannuleerd"].includes(row.status))
    return fail(409, "VERBODEN", "De ontvangers kunnen niet meer wijzigen: deze mail is gepland of (wordt) verstuurd.");
  if (scope.registration_id !== null) return fail(400, "VALIDATIE", "Een bericht aan één deelnemer heeft een vaste ontvanger.");
  let associationId = scope.association_id;
  if (body.associationId !== undefined) {
    const choice = await chooseAssociation(db, actor, row.event_id, body.associationId);
    if (choice instanceof Response) return choice;
    associationId = choice.associationId;
  }
  const statuses = body.statuses === undefined ? statusesOf(scope) : cleanStatuses(body.statuses);
  if (!statuses) return fail(400, "VALIDATIE", "Kies minstens één status.");
  await db.batch([
    db.prepare("UPDATE comm_garage SET association_id = ?2, statuses = ?3 WHERE newsletter_id = ?1").bind(row.id, associationId, JSON.stringify(statuses)),
    log(db, row.id, "ontvangers gewijzigd", associationId === null ? "gezamenlijk" : `wijk ${associationId}`),
  ]);
  return null;
}

async function patchGarage(db: D1Database, actor: Actor, row: NewsletterRow, scope: ScopeRow, body: Record<string, unknown>) {
  if (body.content !== undefined && (await foreignImage(db, actor, body.content)))
    return fail(400, "VALIDATIE", "Een afbeelding in deze mail hoort niet bij jouw Garageverkoopmails.");
  if (body.associationId !== undefined || body.statuses !== undefined) {
    const problem = await patchScope(db, actor, row, scope, body);
    if (problem) return problem;
  }
  return patchNewsletter(db, row, body);
}

async function duplicateGarage(db: D1Database, actor: Actor, row: NewsletterRow, scope: ScopeRow, body: Record<string, unknown>): Promise<number | Response> {
  const target = body.eventId === undefined ? row.event_id : body.eventId;
  if (!isGarageEvent(target)) return fail(400, "VALIDATIE", "Kies een Garageverkoopjaar.");
  const event = await garageEventRow(db, target);
  if (!event) return fail(404, "NIET_GEVONDEN", "Onbekend Garageverkoopjaar.");
  if (!mayUseEvent(actor, target)) return DENIED();
  if (scope.registration_id !== null && target !== row.event_id)
    return fail(400, "VALIDATIE", "Een bericht aan één deelnemer kan alleen binnen hetzelfde jaar gekopieerd worden.");
  if (
    scope.association_id !== null &&
    target !== row.event_id &&
    !activeOf(await eventAssociations(db, target)).some((a) => a.id === scope.association_id)
  )
    return fail(400, "VALIDATIE", "Deze wijk doet in dat jaar niet mee.");
  const name =
    target === row.event_id
      ? `${row.name} (kopie)`
      : row.name.includes(String(row.year))
        ? row.name.replaceAll(String(row.year), String(event.year))
        : `${row.name} (${event.year})`;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content, duplicated_from) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
      )
      .bind(target, GARAGE_EVENT_KEY, event.year, row.kind, name, row.content, row.id),
    scopeInsert(db, actor, target, scope.template, scope.association_id, statusesOf(scope), scope.registration_id),
  ]);
  const id = (inserted.results[0] as { id: number }).id;
  await db.batch([log(db, id, "aangemaakt", `Kopie van mail ${row.id} (${row.name})`), log(db, row.id, "gedupliceerd", `Kopie: mail ${id}`)]);
  return id;
}

// ---------- Testmail ----------

// Standaard naar het eigen accountadres; met het verenigingswachtwoord (geen account) naar de ingestelde testadressen.
async function defaultTestFor(db: D1Database, actor: Actor) {
  const own = actor.email ? normalizeEmail(actor.email) : "";
  return validEmail(own) ? [own] : await testRecipients(db);
}

// Een uitdrukkelijk ingevuld testadres mag; maar nooit het adres van een deelnemer die deze gebruiker niet mag zien.
async function garageTestRecipients(db: D1Database, actor: Actor, value: unknown): Promise<string[] | Response> {
  if (value === undefined || value === null || value === "") return defaultTestFor(db, actor);
  const email = typeof value === "string" ? normalizeEmail(value) : "";
  if (!validEmail(email)) return fail(400, "VALIDATIE", "Vul een geldig e-mailadres in voor de testmail.");
  if (!isMain(actor)) {
    const { results } = await db
      .prepare("SELECT DISTINCT association_id FROM garage_registrations WHERE lower(trim(email)) = ?1 AND erased_at IS NULL")
      .bind(email)
      .all<{ association_id: string | null }>();
    const mayRead = await readerOf(db, actor);
    if (results.length && !results.some((r) => mayRead(r.association_id)))
      return fail(403, "VERBODEN", `${OUTSIDE} Een testmail gaat naar je eigen adres of naar een testadres.`);
  }
  return [email];
}

// ---------- Communicatiehistoriek van één deelnemer ----------

async function participantHistory(db: D1Database, actor: Actor, id: number): Promise<GarageParticipantHistory | Response> {
  const reg = await db
    .prepare("SELECT id, event_id, reference, email, association_id, erased_at FROM garage_registrations WHERE id = ?1")
    .bind(id)
    .first<{ id: number; event_id: string; reference: string; email: string; association_id: string | null; erased_at: string | null }>();
  if (!reg) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
  if (!mayUseEvent(actor, reg.event_id) || !(await readerOf(db, actor))(reg.association_id)) return DENIED();
  const email = normalizeEmail(reg.email);
  // Met migratie 0024: alleen berichten van de eigen wijk of over deze inschrijving. Iemand die met hetzelfde adres ook in
  // een andere wijk inschreef, toont hier nooit de mails van die andere wijk. Oudere berichten (zonder inschrijving) blijven.
  const perWijk = (await loadConnections(db)) !== null;
  const rows =
    reg.erased_at || email === "[gewist]" || !email
      ? []
      : (
          await db
            .prepare(
              `SELECT r.id AS recipient_id, r.status, r.reason, r.accepted_at, r.updated_at, s.id AS send_id, s.mode, s.idempotency_key,
                 s.created_at, n.id AS newsletter_id, n.name, g.template
               FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id JOIN comm_newsletters n ON n.id = s.newsletter_id
                 JOIN comm_garage g ON g.newsletter_id = n.id
               WHERE s.kind = 'definitief' AND g.event_id = ?1 AND r.email = ?2
                 ${perWijk ? "AND (r.registration_id = ?3 OR r.sender = ?4 OR r.registration_id IS NULL)" : ""}
               ORDER BY s.created_at DESC, r.id DESC LIMIT 100`,
            )
            .bind(reg.event_id, email, ...(perWijk ? [reg.id, reg.association_id] : []))
            .all<Record<string, unknown>>()
        ).results;
  return {
    registrationId: reg.id,
    reference: reg.reference,
    eventId: reg.event_id,
    canContact: isMain(actor) || canEditIn(actor, reg.association_id),
    messages: rows.map((r) => ({
      recipientId: r.recipient_id as number,
      sendId: r.send_id as number,
      newsletterId: r.newsletter_id as number,
      name: r.name as string,
      templateLabel: GARAGE_TEMPLATE_LABELS[r.template as GarageTemplate] ?? String(r.template),
      mode: r.mode as SendSummary["mode"],
      confirmation: isAutomatic(String(r.idempotency_key)),
      status: r.status as RecipientStatus,
      reason: r.reason as string | null,
      at: (r.accepted_at as string | null) ?? (r.updated_at as string),
      createdAt: r.created_at as string,
    })),
    newsletters: await garageList(db, actor, reg.event_id, reg.id),
  };
}

// ---------- Automatische ontvangst- en deelnamebevestiging ----------
//
// Bij elke ophaalronde van het script (claimNewsletters), via dezelfde wachtrij: één definitieve verzendactie per
// goedgekeurde versie, aangevuld met de nieuwe inschrijvingen. Alleen met migratie 0024 (zonder afzender per wijk zou
// een bevestiging via Oosthoek vertrekken), en alleen:
// - als confirm_mail van het jaar aan staat (standaard uit) én de schakelaar van de wijk (E-mailverbindingen:
//   auto_receipt voor de ontvangstbevestiging, auto_approval voor de deelnamebevestiging);
// - met het goedgekeurde sjabloon van DIE wijk (een wijkmail, niet gezamenlijk; de nieuwste goedkeuring wint), dus via de
//   verbinding van die wijk;
// - hoogstens één keer per inschrijving (comm_garage_confirmations, comm_garage_approvals).
// Ontvangstbevestiging: voor inschrijvingen van ná de goedkeuring, niet geannuleerd; een inschrijving zonder wijk wacht
// tot de wijk gekend is. Deelnamebevestiging: voor inschrijvingen die goedgekeurd (of bevestigd) worden terwijl alles aan
// staat. Wie inschrijft of goedgekeurd wordt terwijl het uit staat of zonder passende goedgekeurde mail, wordt gemarkeerd
// zonder mail en krijgt ook later geen automatische mail. Grens: wat tussen twee ophaalrondes (±5 minuten) vóór het
// aanzetten gebeurt, krijgt er wel een. Een gestopte mail stopt ook de automatische mails van die versie.
// Transactioneel: de afmeldlijst van de nieuwsbrieven geldt niet; de uitsluitingen van het bestuur wel.

const CONFIRM_BATCH = 200;
type AutoCandidate = NewsletterRow & { scope_association: string };
type AutoRegistration = { id: number; event_id: string; email: string; association_id: string; created_at: string; erased_at?: string | null };
type AutoKind = { table: "comm_garage_confirmations" | "comm_garage_approvals"; prefix: string; action: string };
const RECEIPT: AutoKind = { table: "comm_garage_confirmations", prefix: "bevestiging:", action: "inschrijvingsbevestiging klaargezet" };
const APPROVAL: AutoKind = { table: "comm_garage_approvals", prefix: "goedkeuring:", action: "deelnamebevestiging klaargezet" };
const isAutomatic = (key: string) => key.startsWith(RECEIPT.prefix) || key.startsWith(APPROVAL.prefix);

// De goedgekeurde wijkmails van dit sjabloon waarvoor confirm_mail en de schakelaar van de wijk aan staan.
async function autoCandidates(db: D1Database, template: GarageTemplate, flag: "auto_receipt" | "auto_approval") {
  const { results } = await db
    .prepare(
      `SELECT n.*, g.association_id AS scope_association FROM comm_newsletters n
       JOIN comm_garage g ON g.newsletter_id = n.id JOIN garage_events e ON e.id = g.event_id
       JOIN mail_connections m ON m.association_id = g.association_id
       WHERE g.template = ?1 AND g.registration_id IS NULL AND e.confirm_mail = 1 AND m.${flag} = 1
         AND n.status IN ('goedgekeurd', 'bezig', 'verzonden') AND n.approved_snapshot_id IS NOT NULL AND n.version = n.approved_version
       ORDER BY n.approved_at DESC, n.id DESC`,
    )
    .bind(template)
    .all<AutoCandidate>();
  const valid: AutoCandidate[] = [];
  for (const c of results) if (c.approved_at && (await isValid(c))) valid.push(c);
  return valid;
}

const markWithoutMail = (db: D1Database, kind: AutoKind, ids: number[]) =>
  db
    .prepare(
      `INSERT INTO ${kind.table} (registration_id, newsletter_id, send_id, created_at)
       SELECT j.value, NULL, NULL, ?2 FROM json_each(?1) j WHERE true ON CONFLICT DO NOTHING`,
    )
    .bind(JSON.stringify(ids), nowIso())
    .run();

// Verdeelt de inschrijvingen over de passende wijkmail (zelfde jaar, zelfde wijk) en zet ze klaar. Geen passende mail:
// gemarkeerd zonder mail.
async function queueAutomatic(
  db: D1Database,
  kind: AutoKind,
  valid: AutoCandidate[],
  registrations: AutoRegistration[],
  fits: (c: AutoCandidate, r: AutoRegistration) => boolean,
) {
  const groups = new Map<number, { row: AutoCandidate; list: AutoRegistration[] }>();
  const none: number[] = [];
  for (const r of registrations) {
    const row = valid.find((c) => c.event_id === r.event_id && c.scope_association === r.association_id && fits(c, r));
    if (!row) {
      none.push(r.id);
      continue;
    }
    const group = groups.get(row.id) ?? { row, list: [] };
    group.list.push(r);
    groups.set(row.id, group);
  }
  if (none.length) await markWithoutMail(db, kind, none);
  let queued = 0;
  for (const { row, list } of groups.values()) queued += await appendAutomatic(db, kind, row, list);
  return queued;
}

async function appendAutomatic(db: D1Database, kind: AutoKind, row: AutoCandidate, list: AutoRegistration[]) {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO comm_sends (newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at)
       SELECT n.id, s.id, 'definitief', 'automatisch', s.version, s.content, 'bezig', ?2, ?3 || s.id, ?2
       FROM comm_newsletters n JOIN comm_snapshots s ON s.id = n.approved_snapshot_id
       WHERE n.id = ?1 AND n.version = n.approved_version
       ON CONFLICT DO NOTHING`,
    )
    .bind(row.id, now, kind.prefix)
    .run();
  const send = await db
    .prepare("SELECT * FROM comm_sends WHERE snapshot_id = ?1 AND kind = 'definitief'")
    .bind(row.approved_snapshot_id)
    .first<SendRow>();
  if (!send) return 0;
  if (send.status === "geannuleerd") {
    await markWithoutMail(db, kind, list.map((r) => r.id));
    return 0;
  }
  const per = perRegistration(contentOf(send));
  const { results: excluded } = await db.prepare("SELECT email FROM comm_exclusions WHERE newsletter_id = ?1").bind(row.id).all<{ email: string }>();
  const out = new Set(excluded.map((r) => r.email));
  const seen = new Set<string>();
  const entries: { e: string; s: string; r: string | null; w: string; g: number }[] = [];
  for (const r of list) {
    const e = normalizeEmail(r.email);
    // Zonder gegevens van de inschrijving in de mail: hetzelfde adres hoogstens één keer per verzendactie en wijk.
    if (!per && seen.has(`${e}|${r.association_id}`)) continue;
    seen.add(`${e}|${r.association_id}`);
    const reason = !e ? SKIP_REASON.ontbreekt : !validEmail(e) ? SKIP_REASON.ongeldig : out.has(e) ? SKIP_REASON.uitgesloten : null;
    entries.push({ e, s: reason ? "overgeslagen" : "wachtend", r: reason, w: r.association_id, g: r.id });
  }
  await db.batch([
    // Elk bericht via de verbinding van de wijk van de inschrijving (sender), nooit via een andere wijk.
    db
      .prepare(
        `INSERT INTO comm_recipients (send_id, email, status, reason, sender, registration_id, updated_at)
         SELECT ?1, json_extract(j.value, '$.e'), json_extract(j.value, '$.s'), json_extract(j.value, '$.r'), json_extract(j.value, '$.w'),
           json_extract(j.value, '$.g'), ?3
         FROM json_each(?2) j
         WHERE ?4 = 1 OR NOT EXISTS (SELECT 1 FROM comm_recipients x WHERE x.send_id = ?1 AND x.email = json_extract(j.value, '$.e')
           AND x.sender IS json_extract(j.value, '$.w'))
         ON CONFLICT DO NOTHING`,
      )
      .bind(send.id, JSON.stringify(entries), now, per ? 1 : 0),
    db
      .prepare(
        `INSERT INTO ${kind.table} (registration_id, newsletter_id, send_id, created_at)
         SELECT j.value, ?2, ?3, ?4 FROM json_each(?1) j WHERE true ON CONFLICT DO NOTHING`,
      )
      .bind(JSON.stringify(list.map((r) => r.id)), row.id, send.id, now),
    db
      .prepare(
        "UPDATE comm_sends SET status = 'bezig', finished_at = NULL WHERE id = ?1 AND EXISTS (SELECT 1 FROM comm_recipients WHERE send_id = ?1 AND status = 'wachtend')",
      )
      .bind(send.id),
    db
      .prepare(
        `UPDATE comm_newsletters SET status = 'bezig', scheduled_at = NULL, updated_at = ?2
         WHERE id = ?1 AND status IN ('goedgekeurd', 'verzonden') AND EXISTS (SELECT 1 FROM comm_sends WHERE id = ?3 AND status = 'bezig')`,
      )
      .bind(row.id, now, send.id),
    log(db, row.id, kind.action, `${list.length} inschrijving(en)`, send.id),
  ]);
  return list.length;
}

// Ontvangstbevestiging (sjabloon inschrijvingsbevestiging, schakelaar auto_receipt). Een inschrijving "te controleren"
// (adres of wijk onzeker, ook als er al een wijk staat) krijgt ze pas als een beheerder ze nakeek: geen wijkgebonden mail
// zolang de wijk niet zeker is.
export async function queueGarageConfirmations(db: D1Database, connections: Connections | null) {
  if (!connections) return 0;
  let valid: AutoCandidate[];
  try {
    await db
      .prepare(
        `INSERT INTO comm_garage_confirmations (registration_id, newsletter_id, send_id, created_at)
         SELECT r.id, NULL, NULL, ?1 FROM garage_registrations r JOIN garage_events e ON e.id = r.event_id
           LEFT JOIN mail_connections m ON m.association_id = r.association_id
         WHERE (e.confirm_mail = 0 OR (r.association_id IS NOT NULL AND IFNULL(m.auto_receipt, 0) = 0))
           AND NOT EXISTS (SELECT 1 FROM comm_garage_confirmations c WHERE c.registration_id = r.id)
         ON CONFLICT DO NOTHING`,
      )
      .bind(nowIso())
      .run();
    valid = await autoCandidates(db, "inschrijvingsbevestiging", "auto_receipt");
  } catch (error) {
    // Zonder migratie 0020/0021 is er geen Garageverkoop: de Sinterklaasmails gaan gewoon door.
    if (errorMessage(error).includes("no such table")) return 0;
    throw error;
  }
  if (!valid.length) return 0;
  const since = valid.map((c) => c.approved_at!).sort()[0];
  const { results } = await db
    .prepare(
      `SELECT r.id, r.event_id, r.email, r.association_id, r.created_at FROM garage_registrations r
       WHERE r.event_id IN (SELECT value FROM json_each(?1)) AND r.association_id IN (SELECT value FROM json_each(?2))
         AND r.created_at >= ?3 AND r.erased_at IS NULL AND r.status NOT IN ('geannuleerd', 'te_controleren') AND r.email <> '[gewist]'
         AND NOT EXISTS (SELECT 1 FROM comm_garage_confirmations c WHERE c.registration_id = r.id)
       ORDER BY r.id DESC LIMIT ?4`,
    )
    .bind(
      JSON.stringify([...new Set(valid.map((c) => c.event_id))]),
      JSON.stringify([...new Set(valid.map((c) => c.scope_association))]),
      since,
      CONFIRM_BATCH,
    )
    .all<AutoRegistration>();
  return queueAutomatic(db, RECEIPT, valid, results, (c, r) => r.created_at >= c.approved_at!);
}

// Deelnamebevestiging (sjabloon deelnamebevestiging, schakelaar auto_approval): één keer per goedgekeurde inschrijving.
export async function queueGarageApprovals(db: D1Database, connections: Connections | null) {
  if (!connections) return 0;
  let valid: AutoCandidate[];
  let registrations: AutoRegistration[];
  try {
    await db
      .prepare(
        `INSERT INTO comm_garage_approvals (registration_id, newsletter_id, send_id, created_at)
         SELECT r.id, NULL, NULL, ?1 FROM garage_registrations r JOIN garage_events e ON e.id = r.event_id
           LEFT JOIN mail_connections m ON m.association_id = r.association_id
         WHERE r.status IN ('goedgekeurd', 'bevestigd') AND (e.confirm_mail = 0 OR (r.association_id IS NOT NULL AND IFNULL(m.auto_approval, 0) = 0))
           AND NOT EXISTS (SELECT 1 FROM comm_garage_approvals a WHERE a.registration_id = r.id)
         ON CONFLICT DO NOTHING`,
      )
      .bind(nowIso())
      .run();
    valid = await autoCandidates(db, "deelnamebevestiging", "auto_approval");
    ({ results: registrations } = await db
      .prepare(
        `SELECT r.id, r.event_id, r.email, r.association_id, r.created_at, r.erased_at FROM garage_registrations r
         WHERE r.status IN ('goedgekeurd', 'bevestigd') AND r.association_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM comm_garage_approvals a WHERE a.registration_id = r.id)
         ORDER BY r.id LIMIT ?1`,
      )
      .bind(CONFIRM_BATCH)
      .all<AutoRegistration>());
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return 0;
    throw error;
  }
  if (!registrations.length) return 0;
  return queueAutomatic(db, APPROVAL, valid, registrations, (_, r) => !r.erased_at && r.email !== "[gewist]");
}

// ---------- E-mailverbindingen per wijk (/api/beheer/garage/mailverbindingen/...) ----------
//
// Rechten (src/garage/regels.ts): de hoofdbeheerder ziet en beheert alle verbindingen en ziet de technische details; een
// garage_beheerder met wijk ziet de verbindingen (zonder technische details) en beheert alleen die van de eigen wijk.
// alleen_lezen of zonder wijk: niets. Oosthoek heeft geen koppelsleutel: dat is het bestaande script met het
// Cloudflare-geheim MAIL_API_TOKEN.

const NO_CONNECTIONS =
  "E-mailverbindingen per wijk zijn nog niet ingesteld: de databasemigratie 0024 ontbreekt. Alle mails vertrekken nog via de centrale verbinding.";
const CENTRAL_KEY =
  "Oosthoek verstuurt via het bestaande Apps Script van vzwoosthoek@gmail.com met het geheim MAIL_API_TOKEN in Cloudflare. Daarvoor is geen koppelsleutel nodig; dat geheim wijzigen kan alleen in Cloudflare.";
const SIGNATURE_MAX = 500;

const emptyMailCounts = (): MailCounts => ({ wachtend: 0, in_verwerking: 0, aanvaard: 0, mislukt: 0, onzeker: 0 });
const mayManage = (actor: Actor, id: string) => isMain(actor) || (actor.role === "garage_beheerder" && actor.associationId === id);

async function mailConnections(env: CommEnv, db: D1Database, actor: Actor): Promise<MailConnectionsAnswer> {
  const connections = await loadConnections(db);
  if (!connections) return { available: false, message: NO_CONNECTIONS, connections: [] };
  const [associations, counted, creators] = await Promise.all([
    associationList(db),
    // Alle berichten van de garagemails en verbindingstests per afzender (NULL = centraal, telt bij Oosthoek).
    db
      .prepare(
        `SELECT IFNULL(r.sender, ?1) AS sender, r.status, COUNT(*) AS n FROM comm_recipients r
         JOIN comm_sends s ON s.id = r.send_id JOIN comm_newsletters n ON n.id = s.newsletter_id
         WHERE n.event_key IN ('garageverkoop', 'mailverbinding') AND r.status <> 'overgeslagen'
         GROUP BY IFNULL(r.sender, ?1), r.status`,
      )
      .bind(CENTRAL)
      .all<{ sender: string; status: keyof MailCounts; n: number }>(),
    isMain(actor)
      ? db
          .prepare("SELECT id, name FROM admin_users")
          .all<{ id: number; name: string }>()
          .then((r) => r.results)
      : Promise.resolve([] as { id: number; name: string }[]),
  ]);
  const names = new Map(creators.map((u) => [u.id, u.name]));
  const now = Date.now();
  return {
    available: true,
    // Een wijkbeheerder ziet alleen de verbinding van de eigen wijk (account, aantallen, handtekening); de hoofdbeheerder alle.
    connections: associations
      .filter((a) => connections.has(a.id) && (isMain(actor) || a.id === actor.associationId))
      .map((a) => toConnection(env, a, connections.get(a.id)!, counted.results, names, actor, now)),
  };
}

function toConnection(
  env: CommEnv,
  a: { id: string; name: string },
  c: ConnectionRow,
  counted: { sender: string; status: keyof MailCounts; n: number }[],
  names: Map<number, string>,
  actor: Actor,
  now = Date.now(),
): MailConnection {
  const counts = emptyMailCounts();
  for (const r of counted) if (r.sender === a.id && r.status in counts) counts[r.status] = r.n;
  // Het quotum geldt per dag: een melding van vóór vandaag (Belgische tijd) telt niet meer.
  const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" });
  const fresh = c.quota_at ? new Date(c.quota_at).toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" }) === today : false;
  const remaining = fresh ? c.quota_remaining : null;
  return {
    associationId: a.id,
    name: a.name,
    central: a.id === CENTRAL,
    keySet: keySetOf(env, a.id, c),
    state: stateOf(env, a.id, c, now),
    account: c.account_email,
    lastContactAt: c.last_contact_at,
    lastSuccessAt: c.last_success_at,
    sending: c.sending === 1,
    autoReceipt: c.auto_receipt === 1,
    autoApproval: c.auto_approval === 1,
    signature: c.signature,
    quota: { remaining, at: fresh ? c.quota_at : null, reached: remaining === 0 },
    counts,
    canManage: mayManage(actor, a.id),
    ...(isMain(actor)
      ? {
          technical: {
            keyCreatedAt: c.token_created_at,
            keyCreatedBy: c.token_created_by === null ? null : (names.get(c.token_created_by) ?? `gebruiker ${c.token_created_by}`),
            lastError: c.last_error,
          },
        }
      : {}),
  };
}

async function oneConnection(env: CommEnv, db: D1Database, actor: Actor, id: string) {
  return (await mailConnections(env, db, actor)).connections.find((c) => c.associationId === id) ?? null;
}

// Testmail van een verbinding: een vaste systeemmail per wijk (event_key 'mailverbinding', nooit in een lijst), als
// testverzending met die wijk als afzender. Ze vertrekt dus alleen via de verbinding van die wijk.
async function connectionTest(env: CommEnv, db: D1Database, actor: Actor, id: string, body: Record<string, unknown>) {
  const a = (await associationInfo(db)).get(id)!;
  const to = await garageTestRecipients(db, actor, body.to);
  if (to instanceof Response) return to;
  const eventId = `${CONNECTION_TEST_KEY}-${id}`;
  const year = new Date().getUTCFullYear();
  const content = {
    ...garageDefaultContent("praktisch", { title: a.name, year, date: null, startTime: null, endTime: null }),
    subject: `Testmail van de e-mailverbinding van ${a.name}`,
    preheader: "Deze testmail toont dat de e-mailverbinding werkt.",
    greeting: "Hallo,",
    title: "De e-mailverbinding werkt",
    subtitle: a.name,
    blocks: [
      rich(`Deze testmail werd verstuurd via de e-mailverbinding van **${a.name}**, vanuit het eigen Gmail-account van de wijk.`),
      rich("Zo ziet een mail van de Garageverkoop eruit: met de naam, het logo, de contactgegevens en de handtekening van de wijk."),
    ],
    buttons: { facebook: false, website: false },
    closing: [rich("Met vriendelijke groeten,"), rich(a.name)],
  };
  await db
    .prepare(
      `INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content)
       SELECT ?1, ?2, ?3, 'mededeling', ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM comm_newsletters WHERE event_id = ?1 AND event_key = ?2)`,
    )
    .bind(eventId, CONNECTION_TEST_KEY, year, `Testmail e-mailverbinding ${a.name}`, JSON.stringify(content))
    .run();
  const row = await db
    .prepare("SELECT * FROM comm_newsletters WHERE event_id = ?1 AND event_key = ?2 ORDER BY id LIMIT 1")
    .bind(eventId, CONNECTION_TEST_KEY)
    .first<NewsletterRow>();
  // Altijd de actuele standaardtekst (geen beheerbare inhoud): bijwerken als ze intussen veranderde.
  const text = JSON.stringify(content);
  if (row!.content !== text)
    await db.prepare("UPDATE comm_newsletters SET content = ?2, version = version + 1, updated_at = ?3 WHERE id = ?1").bind(row!.id, text, nowIso()).run();
  const fresh = (await newsletter(db, row!.id))!;
  return sendTest(db, fresh, { version: fresh.version }, to, [id]);
}

async function patchConnection(db: D1Database, actor: Actor, id: string, body: Record<string, unknown>) {
  const sets: string[] = [];
  const values: unknown[] = [];
  const changes: string[] = [];
  const flag = (key: string, column: string, label: string) => {
    if (body[key] === undefined) return true;
    if (typeof body[key] !== "boolean") return false;
    values.push(body[key] ? 1 : 0);
    sets.push(`${column} = ?${values.length + 1}`);
    changes.push(`${label} ${body[key] ? "aan" : "uit"}`);
    return true;
  };
  if (!flag("sending", "sending", "verzenden") || !flag("autoReceipt", "auto_receipt", "automatische ontvangstbevestiging") || !flag("autoApproval", "auto_approval", "automatische deelnamebevestiging"))
    return fail(400, "VALIDATIE", "Ongeldige instelling.");
  if (body.signature !== undefined) {
    if (body.signature !== null && typeof body.signature !== "string") return fail(400, "VALIDATIE", "Ongeldige handtekening.");
    const text = typeof body.signature === "string" ? body.signature.replace(/\r\n?/g, "\n").replace(/[^\S\n]+$/gm, "").trim() : "";
    if (text.length > SIGNATURE_MAX) return fail(400, "VALIDATIE", `De handtekening is te lang (hoogstens ${SIGNATURE_MAX} tekens).`);
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return fail(400, "VALIDATIE", "De handtekening bevat ongeldige tekens.");
    values.push(text || null);
    sets.push(`signature = ?${values.length + 1}`);
    changes.push("handtekening gewijzigd");
  }
  if (!sets.length) return fail(400, "VALIDATIE", "Niets om te wijzigen.");
  const now = nowIso();
  await db.batch([
    db.prepare(`UPDATE mail_connections SET ${sets.join(", ")}, updated_at = ?${values.length + 2} WHERE association_id = ?1`).bind(id, ...values, now),
    auditStatement(db, actor, "e-mailverbinding gewijzigd", `wijk ${id}: ${changes.join(", ")}`, null, id),
  ]);
  return null;
}

// Nieuwe koppelsleutel: één keer getoond, alleen de hash bewaard; de vorige sleutel werkt meteen niet meer. Het logboek
// vermeldt alleen dat er een sleutel gemaakt werd, nooit de sleutel zelf.
async function newConnectionKey(env: CommEnv, db: D1Database, actor: Actor, id: string, body: Record<string, unknown>) {
  if (id === CENTRAL) return fail(400, "VALIDATIE", CENTRAL_KEY);
  if (body.confirm !== true) return fail(400, "VALIDATIE", "Bevestig eerst dat je een nieuwe koppelsleutel wilt maken.");
  const key = newKey();
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE mail_connections SET token_hash = ?2, token_created_at = ?3, token_created_by = ?4, last_contact_at = NULL,
           account_email = NULL, last_error = NULL, quota_remaining = NULL, quota_at = NULL, updated_at = ?3
         WHERE association_id = ?1`,
      )
      .bind(id, await sha256Hex(key), now, actor.id ?? null),
    auditStatement(db, actor, "koppelsleutel e-mailverbinding aangemaakt", `wijk ${id}`, null, id),
  ]);
  const answer: MailKeyAnswer = { key, connection: (await oneConnection(env, db, actor, id))! };
  return json(answer);
}

export async function handleMailConnections(request: Request, env: CommEnv, actor: Actor, path: string[]) {
  const method = request.method;
  const [, , id, action, ...rest] = path;
  if (!garageUser(actor)) return DENIED();
  if (method !== "GET" && !trustedMutation(request)) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  const db = env.DB!;
  try {
    if (!id && method === "GET") return json(await mailConnections(env, db, actor));
    if (!id) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    const connections = await loadConnections(db);
    if (!connections) return fail(503, "NIET_GECONFIGUREERD", NO_CONNECTIONS);
    if (!connections.has(id)) return fail(404, "NIET_GEVONDEN", "Onbekende wijk.");
    if (!mayManage(actor, id)) return DENIED();
    const body = method === "GET" ? {} : ((await readBody(request)) ?? {});
    if (!action && method === "GET") return json(await oneConnection(env, db, actor, id));
    if (!action && method === "PATCH") return (await patchConnection(db, actor, id, body)) ?? json(await oneConnection(env, db, actor, id));
    if (action === "koppelsleutel" && method === "POST") return await newConnectionKey(env, db, actor, id, body);
    if (action === "testmail" && method === "POST") return await connectionTest(env, db, actor, id, body);
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// ---------- Router (/api/beheer/garage/communicatie/...) ----------

const positiveId = (text: string | null | undefined) => (/^\d{1,9}$/.test(text ?? "") && Number(text) > 0 ? Number(text) : null);

export async function handleGarageCommunication(request: Request, env: CommEnv, actor: Actor, path: string[]) {
  const method = request.method;
  const [, , sub, key, action, ...rest] = path;
  // alleen_lezen, of een garage_beheerder zonder wijk: niets.
  if (!garageUser(actor)) return DENIED();
  const upload = method === "POST" && sub === "nieuwsbrieven" && action === "afbeeldingen";
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request))) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  const db = env.DB!;
  const url = new URL(request.url);
  try {
    const body = method === "GET" || upload ? {} : ((await readBody(request)) ?? {});
    if (sub === "evenementen" && !key && method === "GET") return json(await garageEvents(db, actor));
    // Geen afmeldlijst hier (adressen van alle evenementen); die beheert de hoofdbeheerder in Sinterklaasbeheer.
    if (sub === "instellingen" && !key && method === "GET") {
      const answer: CommSettings = { testRecipients: await defaultTestFor(db, actor), unsubscribes: [], storage: Boolean(fileStore(env)) };
      return json(answer);
    }
    // Waarheen mag deze gebruiker een nieuwe mail maken (wijken van het jaar, gezamenlijk)? Voor het keuzemenu.
    if (sub === "opties" && !key && method === "GET") {
      const eventId = url.searchParams.get("evenement");
      if (!isGarageEvent(eventId)) return fail(400, "VALIDATIE", "Kies een Garageverkoopjaar.");
      if (!mayUseEvent(actor, eventId)) return DENIED();
      const active = activeOf(await eventAssociations(db, eventId)).filter((a) => isMain(actor) || a.id === actor.associationId);
      const answer: GarageCommOptions = {
        associations: active.map((a) => ({ id: a.id, name: a.name })),
        joint: isMain(actor) || actor.rights.gezamenlijke_communicatie === true,
      };
      return json(answer);
    }
    if (sub === "deelnemers" && action === "historiek" && method === "GET") {
      const id = positiveId(key);
      if (!id) return fail(404, "NIET_GEVONDEN", "Onbekende inschrijving.");
      const answer = await participantHistory(db, actor, id);
      return answer instanceof Response ? answer : json(answer);
    }
    if (sub === "afbeeldingen") {
      if (!key && method === "GET") {
        const eventId = url.searchParams.get("evenement");
        if (!isGarageEvent(eventId)) return fail(400, "VALIDATIE", "Kies een Garageverkoopjaar.");
        if (!mayUseEvent(actor, eventId)) return DENIED();
        const { results } = await db.prepare("SELECT * FROM comm_images WHERE event_id = ?1 ORDER BY id DESC LIMIT 200").bind(eventId).all<ImageRow>();
        const allowed: CommImage[] = [];
        for (const r of results) if (await imageAllowed(db, actor, r)) allowed.push(toImage(r, GARAGE_BASE));
        return json(allowed);
      }
      const id = positiveId(key);
      const image = id ? await db.prepare("SELECT * FROM comm_images WHERE id = ?1").bind(id).first<ImageRow>() : null;
      if (!image) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
      if (!(await imageAllowed(db, actor, image))) return DENIED();
      if (!action && method === "DELETE") return await deleteImage(env, db, image.id);
      if ((action === "mail" || action === "origineel") && method === "GET") return await serveImage(env, db, image.id, action);
      return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    }
    if (sub === "verzendingen" && action === "opnieuw" && method === "POST") {
      const id = positiveId(key);
      const send = id ? await db.prepare("SELECT newsletter_id FROM comm_sends WHERE id = ?1").bind(id).first<{ newsletter_id: number }>() : null;
      if (!send) return fail(404, "NIET_GEVONDEN", "Onbekende verzending.");
      if (!(await newsletterAllowed(db, actor, send.newsletter_id))) return DENIED();
      const res = await retryFailed(db, id!, body);
      if (res.status < 300) {
        const s = await db.prepare("SELECT event_id, association_id FROM comm_garage WHERE newsletter_id = ?1").bind(send.newsletter_id).first<{ event_id: string; association_id: string | null }>();
        await auditStatement(db, actor, "mislukte mails opnieuw", `mail ${send.newsletter_id}`, s?.event_id ?? null, s?.association_id ?? null).run();
      }
      return res;
    }
    if (sub === "nieuwsbrieven") {
      if (!key && method === "GET") {
        const eventId = url.searchParams.get("evenement");
        if (!isGarageEvent(eventId)) return fail(400, "VALIDATIE", "Kies een Garageverkoopjaar.");
        if (!mayUseEvent(actor, eventId)) return DENIED();
        return json(await garageList(db, actor, eventId, positiveId(url.searchParams.get("deelnemer"))));
      }
      if (!key && method === "POST") {
        const created = await createGarageNewsletter(db, actor, body);
        return created instanceof Response ? created : json(await garageDetail(db, env, created), 201);
      }
      const id = positiveId(key);
      const row = id ? await newsletter(db, id) : null;
      if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende mail.");
      // Een Sinterklaasmail of een mail van een andere wijk: geen toegang (ook niet om te lezen).
      const scope = await scopeOf(db, row.id);
      if (!scope || !(await mayUseNewsletter(db, actor, row, scope))) return DENIED();
      const fresh = async (status = 200) => json(await garageDetail(db, env, row.id), status);
      if (!action && method === "GET") return await fresh();
      if (!action && method === "PATCH") return (await patchGarage(db, actor, row, scope, body)) ?? (await fresh());
      if (action === "ontvangers" && method === "GET") return json(await garageRecipients(env, db, actor, row, scope));
      if (action === "historiek" && method === "GET") return json(await garageHistory(env, db, actor, row));
      if (method !== "POST") return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
      // Logboek (§18): wie een Garageverkoopmail goedkeurde, testte, verstuurde, plande of stopte. Alleen het mailnummer en
      // de wijk, nooit adressen of inhoud.
      const logged = async (res: Response, what: string) => {
        if (res.status < 300) await auditStatement(db, actor, what, `mail ${row.id}`, row.event_id, scope.association_id).run();
        return res;
      };
      switch (action) {
        case "afbeeldingen":
          return await uploadImage(request, env, db, row, GARAGE_BASE);
        case "herstellen": {
          const info = await garageEventInfo(db, row.event_id);
          if (!info) return fail(404, "NIET_GEVONDEN", "Onbekend Garageverkoopjaar.");
          return (await saveContent(db, row, body.version, garageDefaultContent(scope.template, info), "herstellen")) ?? (await fresh());
        }
        case "dupliceren": {
          const copy = await duplicateGarage(db, actor, row, scope, body);
          return copy instanceof Response ? copy : json(await garageDetail(db, env, copy), 201);
        }
        case "goedkeuren":
          if (await foreignImage(db, actor, contentOf(row))) return fail(400, "VALIDATIE", "Een afbeelding in deze mail hoort niet bij jouw Garageverkoopmails.");
          return await logged((await approve(db, row, body, await senderLogoBytes(env, db, scope))) ?? (await fresh()), "mail goedgekeurd");
        case "test": {
          const to = await garageTestRecipients(db, actor, body.to);
          if (to instanceof Response) return to;
          // Via de verbinding(en) die de echte mail ook gebruikt: een gezamenlijke mail één test per wijk.
          const perWijk = (await loadConnections(db)) !== null;
          // Een testmail gaat alleen naar de eigen testadressen; zonder afzenderwijk via de centrale verbinding.
          const testSenders = perWijk ? await sendersOf(db, scope, true) : [];
          return await logged(await sendTest(db, row, body, to, testSenders.length ? testSenders : undefined), "testmail verstuurd");
        }
        case "versturen":
          return await logged(await sendNow(db, row, body), "mail verstuurd");
        case "plannen":
          return await logged((await schedule(db, row, body)) ?? (await fresh()), "mail gepland");
        case "annuleren":
          return await logged((await unschedule(db, row)) ?? (await fresh()), "planning geannuleerd");
        case "stoppen":
          return await logged(await stop(db, row, body), "verzending gestopt");
        case "uitsluiten": {
          const visible = await visibleEmails(db, actor, row.event_id);
          const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
          if (visible && !visible.has(email)) return fail(403, "VERBODEN", OUTSIDE);
          const res = await setExclusion(db, row, body);
          return res.ok ? json(await garageRecipients(env, db, actor, row, scope)) : res;
        }
      }
    }
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (/no such table: (comm_garage|garage_)/.test(errorMessage(error))) return fail(503, "NIET_GECONFIGUREERD", GARAGE_MIGRATION_OFF);
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

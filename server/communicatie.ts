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
import { bearerMatches, errorMessage, fail, json, nowIso, type Env } from "./basis.ts";
import { trustedMutation, validSession } from "./beheer.ts";
import { registerEventYears } from "./evenement.ts";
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
  collectRecipients,
  contentHash,
  defaultContent,
  eventParts,
  normalizeEmail,
  sniffImage,
  validEmail,
  validEventId,
  type Kind,
  type NewsletterContent,
  type RecipientState,
  type RecipientStatus,
} from "../src/communicatie/inhoud.ts";
import { LOGO, messageBytes, renderNewsletter, type ImageInfo } from "../src/communicatie/opmaak.ts";
import type {
  CommEvent,
  CommImage,
  CommSettings,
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
const MIGRATION_OFF = "Evenementencommunicatie is nog niet ingesteld: de databasemigratie 0017 ontbreekt.";
const UNCERTAIN =
  "Geen terugmelding van het script binnen de wachttijd: de mail is misschien toch vertrokken. Wordt niet automatisch opnieuw verstuurd.";
const SKIP_REASON: Record<Exclude<RecipientState, "ok">, string> = {
  ongeldig: "Ongeldig e-mailadres",
  ontbreekt: "Geen e-mailadres",
  uitgesloten: "Uitgesloten door het bestuur",
  afgemeld: "Staat op de afmeldlijst",
  ontvangen: "Al verstuurd in een eerdere verzending van deze mail",
};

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

const toImage = (r: ImageRow): CommImage => ({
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
  src: `/api/beheer/communicatie/afbeeldingen/${r.id}/mail`,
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
  return describeEvent(id, await eventYears(db)).title;
}

// Alle evenementen uit de tabel events (plus de evenementen uit de code en die waarvoor al een mail bestaat).
async function listEvents(db: D1Database): Promise<CommEvent[]> {
  const [{ results: ids }, { results: counts }] = await db.batch([
    db.prepare("SELECT id FROM events UNION SELECT event_id AS id FROM comm_newsletters"),
    db.prepare("SELECT event_id, COUNT(*) AS n FROM comm_newsletters GROUP BY event_id"),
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
  return collectRecipients(emails(registrations), emails(excluded), emails(unsubscribed), emails(received));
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
  const overview = await recipientsFor(db, row);
  const list = overview.rows.map((r) =>
    r.state === "ok" ? { e: r.email, s: "wachtend", r: null } : { e: r.email, s: "overgeslagen", r: SKIP_REASON[r.state] },
  );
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
        `INSERT INTO comm_recipients (send_id, email, status, reason, updated_at)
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
  // path = pad op de website; bearer = alleen met het gedeelde geheim op te halen (nooit openbaar).
  images: { cid: string; path: string; name: string; type: string; bearer: boolean }[];
};

export const imagePath = (key: string) => `/api/mail/nieuwsbrief/afbeelding/${encodeURIComponent(key)}`;

export async function claimNewsletters(env: CommEnv, max: number): Promise<NewsletterJob[]> {
  const db = env.DB!;
  const now = nowIso();
  // Laatste contact van het mailscript, voor Beheer › Technische verbindingsstatus (server/status.ts).
  await db
    .prepare("INSERT INTO comm_settings (key, value, updated_at) VALUES ('script_contact', ?1, ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(now)
    .run();
  // Verlopen lease zonder terugmelding: onzeker, nooit automatisch opnieuw.
  await db
    .prepare(
      `UPDATE comm_recipients SET status = 'onzeker', lease_until = NULL, error = ?2, updated_at = ?1
       WHERE status = 'in_verwerking' AND lease_until <= ?1`,
    )
    .bind(now, UNCERTAIN)
    .run();
  await startDueSends(db);
  await finishSends(db);
  // Nieuwe tijd ná startDueSends: een geplande verzending die net startte, gaat in dezelfde ronde mee.
  const claimAt = nowIso();
  const { results: claimed } = await db
    .prepare(
      `UPDATE comm_recipients SET status = 'in_verwerking', attempts = attempts + 1, lease_until = ?1,
         send_key = 'nb:' || id || ':' || generation, updated_at = ?2
       WHERE id IN (SELECT r.id FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id
         WHERE r.status = 'wachtend' AND s.status = 'bezig' AND s.send_after <= ?2 AND r.email <> '[gewist]'
         ORDER BY s.kind = 'test' DESC, r.id LIMIT ?3)
       RETURNING id, send_id, email, generation, send_key`,
    )
    .bind(nowIso(LEASE_MS), claimAt, Math.max(0, Math.min(max, MAX_PER_CLAIM)))
    .all<{ id: number; send_id: number; email: string; generation: number; send_key: string }>();
  // Eén keer opmaken per verzendactie: elke ontvanger krijgt hetzelfde bericht.
  const rendered = new Map<number, Omit<NewsletterJob, "id" | "recipientId" | "generation" | "to">>();
  const jobs: NewsletterJob[] = [];
  for (const claim of claimed.sort((a, b) => a.id - b.id)) {
    if (!rendered.has(claim.send_id)) {
      const send = await db.prepare("SELECT * FROM comm_sends WHERE id = ?1").bind(claim.send_id).first<SendRow>();
      const row = send && (await newsletter(db, send.newsletter_id));
      const content = contentOf(send!);
      const images = await imagesFor(db, content);
      const mail = renderNewsletter(content, {
        mode: "mail",
        eventLabel: await eventTitle(db, row!.event_id),
        images: Object.fromEntries(images.map((i) => [i.id, infoOf(i)])),
      });
      const byId = new Map(images.map((i) => [i.id, i]));
      rendered.set(claim.send_id, {
        subject: send!.kind === "test" ? `TEST – ${mail.subject}` : mail.subject,
        fromName: SENDER.name,
        html: mail.html,
        text: mail.text,
        images: mail.inline.map((i) =>
          i.kind === "logo"
            ? { cid: i.cid, path: LOGO.path, name: i.name, type: i.type, bearer: false }
            : { cid: i.cid, path: imagePath(byId.get(i.imageId!)!.mail_key), name: i.name, type: i.type, bearer: true },
        ),
      });
    }
    jobs.push({ id: claim.send_key, recipientId: claim.id, generation: claim.generation, to: claim.email, ...rendered.get(claim.send_id)! });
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

// Terugmelding van het script. Alleen een geclaimde (of intussen "onzeker" geworden) ontvanger van dezelfde poging
// verandert; een tweede terugmelding van dezelfde poging verandert niets meer.
export async function reportNewsletters(env: CommEnv, results: NewsletterResult[]) {
  const db = env.DB!;
  let updated = 0;
  for (const r of results) {
    const at = r.at && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : nowIso();
    const res = await db
      .prepare(
        `UPDATE comm_recipients SET status = ?3, accepted_at = ?4, error = ?5, lease_until = NULL, updated_at = ?6
         WHERE id = ?1 AND generation = ?2 AND status IN ('in_verwerking', 'onzeker')`,
      )
      .bind(r.recipientId, r.generation, r.ok ? "aanvaard" : "mislukt", r.ok ? at : null, r.ok ? null : (r.error || "Onbekende mailfout.").slice(0, 300), nowIso())
      .run();
    updated += res.meta.changes ?? 0;
  }
  if (updated) await finishSends(db);
  return updated;
}

export async function serveScriptImage(env: CommEnv, key: string) {
  const store = fileStore(env);
  if (!store) return fail(503, "NIET_GECONFIGUREERD", "Opslag niet ingesteld.");
  const row = await env.DB!.prepare("SELECT mail_key, mail_type FROM comm_images WHERE mail_key = ?1").bind(key).first<{ mail_key: string; mail_type: string }>();
  const file = row && (await store.get(row.mail_key));
  if (!row || !file) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
  return fileResponse(file, row.mail_type, "private, no-store");
}

// Gemeenschappelijke toegangscontrole van de drie script-endpoints (functions/api/mail/nieuwsbrief/*).
export async function scriptAccess(request: Request, env: CommEnv) {
  if (!env.DB || !env.MAIL_API_TOKEN || env.MAIL_API_TOKEN.length < 32) return fail(503, "NIET_GECONFIGUREERD", "Mailkoppeling niet ingesteld.");
  if (!(await bearerMatches(request, env.MAIL_API_TOKEN))) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  return null;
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

async function detail(db: D1Database, env: CommEnv, row: NewsletterRow): Promise<NewsletterDetail> {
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
    images: Object.fromEntries(images.map((i) => [i.id, toImage(i)])),
    messageBytes: messageBytes(rendered, rendered.inline.map((i) => i.bytes)),
    sends: await sendSummaries(db, sends),
    log: logRows,
    storage: Boolean(fileStore(env)),
  };
}

async function createNewsletter(db: D1Database, body: Record<string, unknown>) {
  const eventId = body.eventId;
  const kind = body.kind as Kind;
  if (!validEventId(eventId) || !KINDS.includes(kind)) return fail(400, "VALIDATIE", "Kies een evenement en een soort mail.");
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

async function approve(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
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
  const size = messageBytes(rendered, rendered.inline.map((i) => i.bytes));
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

async function sendTest(db: D1Database, row: NewsletterRow, body: Record<string, unknown>) {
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
  if (waiting) return fail(409, "VERBODEN", "Er staat al een testmail klaar. Het script verstuurt ze binnen 5 minuten.");
  const to = await testRecipients(db);
  const now = nowIso();
  const key = `test:${crypto.randomUUID()}`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO comm_sends (newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at)
         VALUES (?1, NULL, 'test', 'test', ?2, ?3, 'bezig', ?4, ?5, ?4)`,
      )
      .bind(row.id, row.version, row.content, now, key),
    db
      .prepare(
        `INSERT INTO comm_recipients (send_id, email, status, updated_at)
         SELECT s.id, j.value, 'wachtend', ?3 FROM comm_sends s, json_each(?2) j WHERE s.idempotency_key = ?1`,
      )
      .bind(key, JSON.stringify(to), now),
    log(db, row.id, "testmail klaargezet", `Versie ${row.version} naar ${to.length} testadres(sen)`),
  ]);
  const send = await db.prepare("SELECT id FROM comm_sends WHERE idempotency_key = ?1").bind(key).first<{ id: number }>();
  return json({ sendId: send!.id, recipients: to.length });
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
  if (!validEventId(target)) return fail(400, "VALIDATIE", "Kies een geldig evenement.");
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

async function history(db: D1Database, row: NewsletterRow): Promise<SendHistory> {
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
async function uploadImage(request: Request, env: CommEnv, db: D1Database, row: NewsletterRow) {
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
  return json(toImage(image!), 201);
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
          .prepare("SELECT * FROM comm_images WHERE (?1 IS NULL OR event_id = ?1) ORDER BY id DESC LIMIT 200")
          .bind(validEventId(eventId) ? eventId : null)
          .all<ImageRow>();
        return json(results.map(toImage));
      }
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
      if (!action && method === "DELETE") return await deleteImage(env, db, id);
      if ((action === "mail" || action === "origineel") && method === "GET") return await serveImage(env, db, id, action);
    }
    if (sub === "verzendingen" && action === "opnieuw" && method === "POST") {
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1) return fail(404, "NIET_GEVONDEN", "Onbekende verzending.");
      return await retryFailed(db, id, body);
    }
    if (sub === "nieuwsbrieven") {
      if (!key && method === "GET") {
        const eventId = new URL(request.url).searchParams.get("evenement");
        const { results } = await db
          .prepare("SELECT * FROM comm_newsletters WHERE (?1 IS NULL OR event_id = ?1) ORDER BY year DESC, id DESC")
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
      if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende mail.");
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

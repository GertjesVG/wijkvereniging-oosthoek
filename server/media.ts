// Kleurplaten en afbeeldingen per evenementjaar. Gegevens óver de bestanden in D1 (migratie 0015), de bestanden zelf in
// Workers KV (binding MEDIA, zie server/opslag.ts en wrangler.toml). Regels en types: src/media/regels.ts.
//
// Beheer: /api/beheer/media/*, achter de bestaande beheerlogin (sessiecookie). Uploads zijn ruwe bytes per bestand (geen
// multipart: het gratis Workers-plan geeft 10 ms rekentijd per verzoek, en een formulier uitpluizen kost er meer dan dat).
// Ze moeten van de eigen site komen én de kop X-Oosthoek-Upload dragen (een ander domein kan die kop niet meesturen zonder
// voorafgaande CORS-toestemming, die er nooit is), én een Content-Length hebben. Alle andere wijzigingen: JSON.
//   - Een jaarafbeelding is één bestand: POST /beelden/<jaar>/<hero|bedankt>?breedte=&hoogte=.
//   - Een kleurplaat bestaat uit twee of drie bestanden onder één upload-id (UUID uit de browser): POST
//     /kleurplaten/delen/<id>/<origineel|a4|voorbeeld>?jaar=, daarna JSON POST /kleurplaten die ze tot één kleurplaat maakt.
// Openbaar: /api/media/* (functions/api/media/[[pad]].ts). Bij elke aanvraag kijkt de server opnieuw of de kleurplaat of
// het beeld gepubliceerd is en of het evenementjaar zelf gepubliceerd ("gepland") is: verbergen werkt meteen (de browser
// bewaart een bestand hoogstens 5 minuten). Een conceptjaar is nooit openbaar bereikbaar.
//
// Zonder binding MEDIA (KV nog niet aangemaakt): het beheer meldt "opslag nog niet ingesteld" (503) en de website gebruikt
// de vaste kleurplaat en afbeeldingen. Zonder migratie 0015 idem.
import { errorMessage, fail, json, nowIso, readJson, type Env } from "./basis.ts";
import { trustedMutation, validSession } from "./beheer.ts";
import { fileResponse, fileStore, type FileStore, type StoreEnv } from "./opslag.ts";
import { computePhase, type EventYear } from "../src/evenement/fase.ts";
import {
  ALLOWED,
  LIMITS,
  cleanText,
  extensionOf,
  sniffType,
  validDay,
  validPart,
  validSide,
  validUploadId,
  validYear,
  type AdminColouring,
  type AdminImage,
  type AdminMedia,
  type ColouringPart,
  type ImageSlot,
  type MediaType,
  type PublicImage,
  type SiteMedia,
} from "../src/media/regels.ts";

export type MediaEnv = Env & StoreEnv;

export const STORAGE_OFF =
  "Bestandsopslag nog niet ingesteld. Kleurplaten en afbeeldingen worden bewaard in Cloudflare Workers KV; die opslag " +
  "moet de vereniging eerst aanmaken en koppelen (stappen in wrangler.toml). Tot dan toont de website de vaste " +
  "kleurplaat en afbeeldingen. Er gaat niets verloren.";
const MIGRATION_OFF = "Het mediabeheer is nog niet ingesteld: de databasemigratie 0015 ontbreekt.";
const PUBLIC_CACHE = "private, max-age=300";

const missingTable = (error: unknown) => errorMessage(error).includes("no such table: media_");

// ---------- Rijen ----------

type ColouringRow = {
  id: number;
  year: number;
  version: string;
  published: number;
  original_name: string | null;
  original_key: string;
  original_type: MediaType;
  original_size: number;
  a4_key: string;
  a4_size: number;
  preview_key: string;
  preview_type: MediaType;
  preview_width: number;
  preview_height: number;
  contest_text: string | null;
  starts_on: string | null;
  ends_on: string | null;
  created_at: string;
};
type ImageRow = {
  year: number;
  slot: ImageSlot;
  version: string;
  file_key: string;
  file_type: MediaType;
  file_size: number;
  width: number;
  height: number;
  updated_at: string;
};

function toAdminColouring(c: ColouringRow): AdminColouring {
  const base = `/api/beheer/media/kleurplaten/${c.id}`;
  return {
    id: c.id,
    year: c.year,
    published: c.published === 1,
    originalName: c.original_name,
    originalType: c.original_type,
    originalSize: c.original_size,
    original: `${base}/origineel?v=${c.version}`,
    a4: `${base}/a4?v=${c.version}`,
    preview: { src: `${base}/voorbeeld?v=${c.version}`, width: c.preview_width, height: c.preview_height },
    text: c.contest_text,
    startsOn: c.starts_on,
    endsOn: c.ends_on,
    createdAt: c.created_at,
  };
}

const toAdminImage = (r: ImageRow): AdminImage => ({
  year: r.year,
  slot: r.slot,
  src: `/api/beheer/media/beelden/${r.year}/${r.slot}?v=${r.version}`,
  width: r.width,
  height: r.height,
  updatedAt: r.updated_at,
});

// ---------- Het actieve evenementjaar ----------

type YearRow = { year: number; title: string; event_date: string | null; season_open: string; closing: string | null; prep_from: string | null; status: "concept" | "gepland" };

// Kleurplaten en eigen jaarafbeeldingen zijn pas openbaar als hun evenementjaar gepubliceerd ("gepland") is: wat bij een
// conceptjaar hoort, blijft verborgen. Zonder tabel event_years: niet openbaar.
export async function yearPublished(db: D1Database, year: number) {
  try {
    return Boolean(await db.prepare("SELECT 1 AS n FROM event_years WHERE year = ?1 AND status = 'gepland'").bind(year).first());
  } catch {
    return false;
  }
}

// Het jaar dat de website nu toont (zelfde planning als server/evenement.ts); null zonder evenementjaren.
export async function activeYear(db: D1Database): Promise<number | null> {
  try {
    const { results } = await db.prepare("SELECT * FROM event_years ORDER BY year").all<YearRow>();
    const years: EventYear[] = results.map((r) => ({
      year: r.year,
      title: r.title,
      eventDate: r.event_date,
      seasonOpen: r.season_open,
      closing: r.closing,
      prepFrom: r.prep_from,
      status: r.status,
    }));
    return computePhase(years, { auto: true, override: null, overrideAt: null, overrideUntil: null }, Date.now(), false).year;
  } catch (error) {
    if (errorMessage(error).includes("no such table: event_")) return null;
    throw error;
  }
}

// ---------- Bestanden ----------

export type Part = { bytes: ArrayBuffer; type: MediaType };

// Leest het ruwe bestand uit de aanvraag en controleert grootte en type (magische bytes, nooit de opgegeven kop).
// Zonder Content-Length (chunked) zou arrayBuffer() alles inlezen vóór de grens: weigeren (411).
async function readRaw(request: Request, kind: keyof typeof ALLOWED, limit: number): Promise<Part | Response> {
  return readRawBytes(request, ALLOWED[kind], limit);
}

// Ook gebruikt door de kleurplatengalerij (server/galerij.ts).
export async function readRawBytes(request: Request, allowed: readonly MediaType[], limit: number): Promise<Part | Response> {
  const header = request.headers.get("Content-Length");
  const length = header === null ? Number.NaN : Number(header);
  if (!Number.isInteger(length) || length < 0) return fail(411, "VALIDATIE", "De upload mist zijn grootte.");
  const tooBig = () => fail(413, "VALIDATIE", `Het bestand is te groot (hoogstens ${Math.round(limit / 1024 / 1024)} MB).`);
  if (length > limit) return tooBig();
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) return fail(400, "VALIDATIE", "Het bestand is leeg.");
  if (bytes.byteLength > limit) return tooBig();
  const type = sniffType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!type || !allowed.includes(type)) return fail(400, "VALIDATIE", "Dit bestandstype wordt niet aanvaard.");
  return { bytes, type };
}

const numberParam = (url: URL, name: string) => Number(url.searchParams.get(name));
const fileName = (url: URL) => cleanText(url.searchParams.get("naam"), 200) ?? null;
// De versie in het adres (?v=…): nieuw bij elke upload, zodat een vervangen bestand nooit uit een oude cache komt.
const newVersion = (id: string) => id.replace(/-/g, "").slice(0, 16);

const notFound = () => fail(404, "NIET_GEVONDEN", "Dit bestand bestaat niet (meer).");

async function serve(store: FileStore, key: string, type: string, cache: string, download?: string) {
  const file = await store.get(key);
  return file ? fileResponse(file, type, cache, download) : notFound();
}

// Uploads: van de eigen site en met de eigen kop (zie bovenaan).
export function trustedUpload(request: Request) {
  const origin = request.headers.get("Origin");
  return (!origin || origin === new URL(request.url).origin) && request.headers.get("X-Oosthoek-Upload") === "1";
}

// ---------- Beheer: overzicht ----------

async function overview(db: D1Database): Promise<AdminMedia> {
  const [colourings, images] = await db.batch([
    db.prepare("SELECT * FROM media_colourings ORDER BY year DESC, id DESC"),
    db.prepare("SELECT * FROM media_images ORDER BY year DESC, slot"),
  ]);
  let eventYears: number[] = [];
  try {
    const { results } = await db.prepare("SELECT year FROM event_years").all<{ year: number }>();
    eventYears = results.map((r) => r.year);
  } catch (error) {
    if (!errorMessage(error).includes("no such table: event_")) throw error;
  }
  const colouringRows = colourings.results as ColouringRow[];
  const imageRows = images.results as ImageRow[];
  const years = [...new Set([...eventYears, ...colouringRows.map((c) => c.year), ...imageRows.map((i) => i.year)])].sort((a, b) => b - a);
  return { years, activeYear: await activeYear(db), colourings: colouringRows.map(toAdminColouring), images: imageRows.map(toAdminImage) };
}

// ---------- Beheer: kleurplaten ----------

const partKey = (year: number, id: string, part: ColouringPart) => `kleurplaten/${year}/${id}-${part}`;

// Eén bestand van een nieuwe kleurplaat. Het wordt pas een kleurplaat als createColouring de delen samenbrengt.
async function uploadPart(request: Request, store: FileStore, url: URL, id: string, part: ColouringPart) {
  const year = numberParam(url, "jaar");
  if (!validYear(year)) return fail(400, "VALIDATIE", "Onbekend evenementjaar.");
  const kind = part === "origineel" ? "colouring" : part === "a4" ? "a4" : "preview";
  const file = await readRaw(request, kind, kind === "preview" ? LIMITS.preview : LIMITS.colouring);
  if (file instanceof Response) return file;
  await store.put(partKey(year, id, part), file.bytes, file.type);
  return json({ part, type: file.type, size: file.bytes.byteLength }, 201);
}

// Een afgebroken upload opruimen. Nooit de delen van een kleurplaat die al bestaat.
async function discardParts(db: D1Database, store: FileStore, url: URL, id: string) {
  const year = numberParam(url, "jaar");
  if (!validYear(year)) return fail(400, "VALIDATIE", "Onbekend evenementjaar.");
  const used = await db.prepare("SELECT 1 AS n FROM media_colourings WHERE original_key = ?1").bind(partKey(year, id, "origineel")).first();
  if (used) return fail(409, "VERBODEN", "Deze kleurplaat bestaat al.");
  await store.delete((["origineel", "a4", "voorbeeld"] as const).map((part) => partKey(year, id, part)));
  return json({ id });
}

async function createColouring(request: Request, db: D1Database, store: FileStore) {
  const body = (await readJson(request)) ?? {};
  const { jaar: year, id, breedte: width, hoogte: height } = body;
  if (!validYear(year) || !validUploadId(id) || !validSide(width) || !validSide(height)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const name = cleanText(body.naam, 200) ?? null;
  const originalKey = partKey(year, id, "origineel");
  const previewKey = partKey(year, id, "voorbeeld");
  if (await db.prepare("SELECT 1 AS n FROM media_colourings WHERE original_key = ?1").bind(originalKey).first())
    return fail(409, "DUBBEL", "Deze kleurplaat bestaat al.");
  const [original, preview] = await Promise.all([store.head(originalKey), store.head(previewKey)]);
  if (!original || !preview) return fail(400, "VALIDATIE", "De upload is onvolledig: een bestand ontbreekt.");
  // Een pdf is zelf de A4-versie; bij een afbeelding maakt het beheer een A4-pdf.
  const originalType = original.contentType as MediaType;
  let a4Key = originalKey;
  let a4Size = original.size;
  if (originalType !== "application/pdf") {
    const a4 = await store.head(partKey(year, id, "a4"));
    if (!a4) return fail(400, "VALIDATIE", "A4-versie: er ontbreekt een bestand in de upload.");
    a4Key = partKey(year, id, "a4");
    a4Size = a4.size;
  }
  const row = await db
    .prepare(
      `INSERT INTO media_colourings (year, version, published, original_name, original_key, original_type, original_size, a4_key, a4_size,
         preview_key, preview_type, preview_width, preview_height, created_at, updated_at)
       VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13) RETURNING *`,
    )
    .bind(year, newVersion(id), name, originalKey, originalType, original.size, a4Key, a4Size, previewKey, preview.contentType, width, height, nowIso())
    .first<ColouringRow>();
  return json(toAdminColouring(row!), 201);
}

async function patchColouring(request: Request, db: D1Database, id: number) {
  const body = (await readJson(request)) ?? {};
  const row = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
  const fields: Record<string, string> = {};
  let text = row.contest_text;
  let starts = row.starts_on;
  let ends = row.ends_on;
  if (body.text !== undefined) {
    const value = cleanText(body.text, 1000);
    if (value === undefined) fields.text = "De wedstrijdtekst is te lang (hoogstens 1000 tekens).";
    else text = value;
  }
  for (const [key, label] of [["startsOn", "begindatum"], ["endsOn", "einddatum"]] as const) {
    if (body[key] === undefined) continue;
    const value = body[key];
    if (value !== null && value !== "" && !validDay(value)) fields[key] = `Ongeldige ${label}.`;
    else if (key === "startsOn") starts = (value as string) || null;
    else ends = (value as string) || null;
  }
  if (starts && ends && ends < starts) fields.endsOn ??= "De einddatum ligt vóór de begindatum.";
  if (body.published !== undefined && typeof body.published !== "boolean") fields.published = "Ongeldige waarde.";
  if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Kijk de gemarkeerde velden na.", { fields });
  const now = nowIso();
  const statements = [
    db.prepare("UPDATE media_colourings SET contest_text = ?2, starts_on = ?3, ends_on = ?4, updated_at = ?5 WHERE id = ?1").bind(id, text, starts, ends, now),
  ];
  // Hoogstens één gepubliceerde kleurplaat per jaar: publiceren verbergt de andere van hetzelfde jaar.
  if (body.published === true)
    statements.push(
      db.prepare("UPDATE media_colourings SET published = 0, updated_at = ?3 WHERE year = ?1 AND id <> ?2 AND published = 1").bind(row.year, id, now),
      db.prepare("UPDATE media_colourings SET published = 1, updated_at = ?2 WHERE id = ?1").bind(id, now),
    );
  if (body.published === false) statements.push(db.prepare("UPDATE media_colourings SET published = 0, updated_at = ?2 WHERE id = ?1").bind(id, now));
  await db.batch(statements);
  const fresh = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
  return json(toAdminColouring(fresh!));
}

async function deleteColouring(db: D1Database, store: FileStore, id: number) {
  const row = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
  if (row.published) return fail(409, "VERBODEN", "Verberg deze kleurplaat eerst; een gepubliceerde kleurplaat wordt niet verwijderd.");
  await db.prepare("DELETE FROM media_colourings WHERE id = ?1").bind(id).run();
  await store.delete([...new Set([row.original_key, row.a4_key, row.preview_key])]);
  return json({ id });
}

// ---------- Beheer: afbeeldingen per jaar ----------

const validSlot = (value: unknown): value is ImageSlot => value === "hero" || value === "bedankt";

async function uploadImage(request: Request, db: D1Database, store: FileStore, url: URL, year: number, slot: ImageSlot) {
  const width = numberParam(url, "breedte");
  const height = numberParam(url, "hoogte");
  if (!validSide(width) || !validSide(height)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const file = await readRaw(request, "image", LIMITS.image);
  if (file instanceof Response) return file;
  const previous = await db.prepare("SELECT file_key FROM media_images WHERE year = ?1 AND slot = ?2").bind(year, slot).first<{ file_key: string }>();
  const id = crypto.randomUUID();
  const key = `beelden/${year}/${slot}-${id}`;
  await store.put(key, file.bytes, file.type);
  try {
    const row = await db
      .prepare(
        `INSERT INTO media_images (year, slot, version, file_key, file_type, file_size, width, height, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (year, slot) DO UPDATE SET version = excluded.version, file_key = excluded.file_key, file_type = excluded.file_type,
           file_size = excluded.file_size, width = excluded.width, height = excluded.height, updated_at = excluded.updated_at
         RETURNING *`,
      )
      .bind(year, slot, newVersion(id), key, file.type, file.bytes.byteLength, width, height, nowIso())
      .first<ImageRow>();
    if (previous && previous.file_key !== key) await store.delete(previous.file_key);
    return json(toAdminImage(row!), 201);
  } catch (error) {
    await store.delete(key);
    throw error;
  }
}

async function deleteImage(db: D1Database, store: FileStore, year: number, slot: ImageSlot) {
  const row = await db.prepare("DELETE FROM media_images WHERE year = ?1 AND slot = ?2 RETURNING file_key").bind(year, slot).first<{ file_key: string }>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Voor dit jaar staat de vaste afbeelding al ingesteld.");
  await store.delete(row.file_key);
  return json({ year, slot });
}

// ---------- Beheer: router (/api/beheer/media/...) ----------

export async function handleMediaAdmin(request: Request, env: MediaEnv, path: string[]) {
  const method = request.method;
  // Een upload is een POST met ruwe bytes; al het andere dat wijzigt is JSON.
  const upload = method === "POST" && !(request.headers.get("Content-Type") ?? "").startsWith("application/json");
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request)))
    return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (!(await validSession(env, request.headers.get("Cookie")))) return fail(401, "NIET_INGELOGD", "Log opnieuw in.");
  const db = env.DB!;
  const url = new URL(request.url);
  const [, sub, key, action, extra, ...rest] = path;
  try {
    const store = fileStore(env);
    if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
    if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    if (!sub && method === "GET") return json(await overview(db));

    if (sub === "kleurplaten") {
      if (key === "delen" && validUploadId(action)) {
        if (upload && validPart(extra)) return await uploadPart(request, store, url, action, extra);
        if (method === "DELETE" && !extra) return await discardParts(db, store, url, action);
        return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
      }
      if (!key && method === "POST" && !upload) return await createColouring(request, db, store);
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1 || extra) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
      if (!action && method === "PATCH") return await patchColouring(request, db, id);
      if (!action && method === "DELETE") return await deleteColouring(db, store, id);
      if ((action === "origineel" || action === "a4" || action === "voorbeeld") && method === "GET") {
        const c = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
        if (!c) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
        if (action === "voorbeeld") return await serve(store, c.preview_key, c.preview_type, "private, no-store");
        const file = action === "a4" ? { key: c.a4_key, type: "application/pdf" } : { key: c.original_key, type: c.original_type };
        const name = `Oosthoek-kleurplaat-${c.year}${action === "a4" ? "-A4" : ""}.${extensionOf(file.type as MediaType)}`;
        return await serve(store, file.key, file.type, "private, no-store", name);
      }
    }
    if (sub === "beelden" && !extra) {
      const year = Number(key);
      if (!validYear(year) || !validSlot(action)) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
      if (upload) return await uploadImage(request, db, store, url, year, action);
      if (method === "DELETE") return await deleteImage(db, store, year, action);
      if (method === "GET") {
        const r = await db.prepare("SELECT * FROM media_images WHERE year = ?1 AND slot = ?2").bind(year, action).first<ImageRow>();
        if (!r) return fail(404, "NIET_GEVONDEN", "Geen eigen afbeelding voor dit jaar.");
        return await serve(store, r.file_key, r.file_type, "private, no-store");
      }
    }
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// ---------- Openbaar (/api/media/...) ----------

const publicImage = (r: ImageRow): PublicImage => ({
  src: `/api/media/beeld/${r.year}/${r.slot}?v=${r.version}`,
  width: r.width,
  height: r.height,
});

async function siteMedia(env: MediaEnv, requested: number | null): Promise<SiteMedia> {
  const db = env.DB;
  const empty: SiteMedia = { year: null, colouring: null, hero: null, farewell: null };
  if (!db) return empty;
  const year = requested ?? (await activeYear(db));
  if (year === null || !env.MEDIA) return { ...empty, year };
  // Een conceptjaar is nooit openbaar: ook geen gepubliceerde kleurplaat of beeld van dat jaar.
  if (!(await yearPublished(db, year))) return { ...empty, year };
  const [colourings, images] = await db.batch([
    db.prepare("SELECT * FROM media_colourings WHERE year = ?1 AND published = 1 ORDER BY updated_at DESC, id DESC LIMIT 1").bind(year),
    db.prepare("SELECT * FROM media_images WHERE year = ?1").bind(year),
  ]);
  const c = (colourings.results as ColouringRow[])[0];
  const imageRows = images.results as ImageRow[];
  const image = (slot: ImageSlot) => {
    const row = imageRows.find((r) => r.slot === slot);
    return row ? publicImage(row) : null;
  };
  return {
    year,
    colouring: c
      ? {
          year: c.year,
          preview: { src: `/api/media/kleurplaat/${c.id}/voorbeeld?v=${c.version}`, width: c.preview_width, height: c.preview_height },
          download: `/api/media/kleurplaat/${c.id}/a4?v=${c.version}`,
          text: c.contest_text,
          startsOn: c.starts_on,
          endsOn: c.ends_on,
        }
      : null,
    hero: image("hero"),
    farewell: image("bedankt"),
  };
}

export async function handleMediaPublic(request: Request, env: MediaEnv, path: string[]) {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "VERBODEN", "Alleen lezen.");
  const url = new URL(request.url);
  const yearParam = url.searchParams.get("jaar");
  const requested = yearParam !== null && validYear(Number(yearParam)) ? Number(yearParam) : null;
  const [section, key, action, ...rest] = path;
  try {
    if (section === "site" && !key) return json(await siteMedia(env, requested));
    const store = fileStore(env);
    if (!env.DB || !store || rest.length) return notFound();
    const db = env.DB;
    const id = Number(key);
    if (section === "kleurplaat" && Number.isInteger(id) && (action === "a4" || action === "voorbeeld")) {
      const c = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1 AND published = 1").bind(id).first<ColouringRow>();
      if (!c || !(await yearPublished(db, c.year))) return notFound();
      if (action === "voorbeeld") return await serve(store, c.preview_key, c.preview_type, PUBLIC_CACHE);
      return await serve(store, c.a4_key, "application/pdf", PUBLIC_CACHE, `Oosthoek-kleurplaat-${c.year}.pdf`);
    }
    if (section === "beeld" && validYear(id) && validSlot(action)) {
      if (!(await yearPublished(db, id))) return notFound();
      const r = await db.prepare("SELECT * FROM media_images WHERE year = ?1 AND slot = ?2").bind(id, action).first<ImageRow>();
      if (!r) return notFound();
      return await serve(store, r.file_key, r.file_type, PUBLIC_CACHE);
    }
    return notFound();
  } catch (error) {
    // Zonder migratie 0015: alsof er nog niets is (de website gebruikt haar vaste bestanden).
    if (missingTable(error)) {
      if (section === "site") return json({ year: requested, colouring: null, hero: null, farewell: null } satisfies SiteMedia);
      return notFound();
    }
    throw error;
  }
}

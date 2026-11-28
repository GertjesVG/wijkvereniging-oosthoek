// Fotoalbums, kleurplaten en afbeeldingen per evenementjaar. Gegevens óver de bestanden in D1 (migratie 0015), de
// bestanden zelf in R2 (binding MEDIA; zie wrangler.toml). Regels en types: src/fotos/regels.ts.
//
// Beheer: /api/beheer/media/*, achter de bestaande beheerlogin (sessiecookie). Uploads komen als multipart/form-data
// en zijn daarom geen JSON: die moeten van de eigen site komen én de kop X-Oosthoek-Upload dragen (een ander domein
// kan die kop niet meesturen zonder voorafgaande CORS-toestemming, die er nooit is). Alle andere wijzigingen: JSON,
// zoals in de rest van het beheer.
// Openbaar: /api/media/* (functions/api/media/[[pad]].ts). Bij elke aanvraag kijkt de server opnieuw of de foto en het
// album gepubliceerd zijn: verbergen werkt meteen (de browser bewaart een bestand hoogstens 5 minuten).
//
// Zonder binding MEDIA (R2 nog niet geactiveerd): het beheer meldt "Foto-opslag nog niet geactiveerd" (503), het
// fotoalbum is leeg en de website gebruikt de vaste kleurplaat en afbeeldingen. Zonder migratie 0015 idem.
import { errorMessage, fail, json, nowIso, readJson, type Env } from "./basis.ts";
import { trustedMutation, validSession } from "./beheer.ts";
import { computePhase, type EventYear } from "../src/evenement/fase.ts";
import {
  ALLOWED,
  LIMITS,
  cleanText,
  coverOf,
  extensionOf,
  reorder,
  sniffType,
  validDay,
  validHash,
  validSide,
  validYear,
  type AdminAlbum,
  type AdminColouring,
  type AdminImage,
  type AdminMedia,
  type AdminPhoto,
  type ImageSlot,
  type MediaCount,
  type MediaType,
  type PublicAlbum,
  type PublicImage,
  type SiteMedia,
} from "../src/fotos/regels.ts";

export type MediaEnv = Env & { MEDIA?: R2Bucket };

export const STORAGE_OFF =
  "Foto-opslag nog niet geactiveerd. Foto's, kleurplaten en afbeeldingen worden bewaard in Cloudflare R2; die opslag " +
  "moet de vereniging eerst activeren. Tot dan toont de website de vaste kleurplaat en afbeeldingen, en het fotoalbum " +
  "de melding dat de foto's eraan komen. Er gaat niets verloren.";
const MIGRATION_OFF = "Het fotobeheer is nog niet ingesteld: de databasemigratie 0015 ontbreekt.";
const PUBLIC_CACHE = "private, max-age=300";

const missingTable = (error: unknown) => errorMessage(error).includes("no such table: media_");

async function hexDigest(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Rijen ----------

type PhotoRow = {
  id: number;
  year: number;
  source_hash: string;
  version: string;
  position: number;
  published: number;
  caption: string | null;
  original_name: string | null;
  full_key: string;
  full_type: MediaType;
  full_size: number;
  width: number;
  height: number;
  thumb_key: string;
  thumb_type: MediaType;
  thumb_size: number;
  thumb_width: number;
  thumb_height: number;
  created_at: string;
};
type AlbumRow = { year: number; published: number; cover_photo_id: number | null };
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

const photoUrls = (base: string, p: PhotoRow) => ({
  src: `${base}/fotos/${p.id}/groot?v=${p.version}`,
  thumb: `${base}/fotos/${p.id}/klein?v=${p.version}`,
});

function toAdminPhoto(p: PhotoRow): AdminPhoto {
  return {
    id: p.id,
    ...photoUrls("/api/beheer/media", p),
    width: p.width,
    height: p.height,
    thumbWidth: p.thumb_width,
    thumbHeight: p.thumb_height,
    caption: p.caption,
    published: p.published === 1,
    originalName: p.original_name,
    size: p.full_size,
    createdAt: p.created_at,
  };
}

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

// Eigen jaarafbeeldingen (hero, bedankpagina) zijn pas openbaar als hun evenementjaar gepubliceerd ("gepland") is:
// een beeld voor een conceptjaar blijft verborgen. Zonder tabel event_years: niet openbaar.
async function yearPublished(db: D1Database, year: number) {
  try {
    return Boolean(await db.prepare("SELECT 1 AS n FROM event_years WHERE year = ?1 AND status = 'gepland'").bind(year).first());
  } catch {
    return false;
  }
}

// Het jaar dat de website nu toont (zelfde planning als server/evenement.ts); null zonder evenementjaren.
async function activeYear(db: D1Database): Promise<number | null> {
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

type Part = { bytes: ArrayBuffer; type: MediaType; name: string };

// Leest één bestand uit de upload en controleert grootte en type (magische bytes). Fout = tekst voor de beheerder.
async function filePart(form: FormData, field: string, kind: keyof typeof ALLOWED, limit: number): Promise<Part | string> {
  const part = form.get(field);
  if (!part || typeof part === "string") return "Er ontbreekt een bestand in de upload.";
  if (part.size === 0) return "Het bestand is leeg.";
  if (part.size > limit) return `Het bestand is te groot (hoogstens ${Math.round(limit / 1024 / 1024)} MB).`;
  const bytes = await part.arrayBuffer();
  const type = sniffType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!type || !ALLOWED[kind].includes(type)) return "Dit bestandstype wordt niet aanvaard.";
  return { bytes, type, name: part.name };
}

async function readUpload(request: Request): Promise<FormData | Response> {
  // Zonder Content-Length (chunked) zou formData() alles inlezen vóór de grens per bestand: weigeren. Browsers sturen
  // bij een FormData-upload altijd een Content-Length mee.
  const header = request.headers.get("Content-Length");
  const length = header === null ? Number.NaN : Number(header);
  if (!Number.isFinite(length)) return fail(411, "VALIDATIE", "De upload mist zijn grootte.");
  if (length > LIMITS.request) return fail(413, "VALIDATIE", "De upload is te groot.");
  if (!(request.headers.get("Content-Type") ?? "").startsWith("multipart/form-data"))
    return fail(400, "VALIDATIE", "Verwacht een bestandsupload.");
  try {
    return await request.formData();
  } catch {
    return fail(400, "VALIDATIE", "De upload kon niet gelezen worden.");
  }
}

const numberField = (form: FormData, field: string) => Number(form.get(field));
const fileName = (form: FormData, fallback: string) => cleanText(form.get("naam") ?? fallback, 200) ?? null;

function serveObject(object: R2ObjectBody | null, type: string, cache: string, download?: string) {
  if (!object) return fail(404, "NIET_GEVONDEN", "Dit bestand bestaat niet (meer).");
  return new Response(object.body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(object.size),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Disposition": download ? `attachment; filename="${download}"` : "inline",
    },
  });
}

// Uploads: van de eigen site en met de eigen kop (zie bovenaan).
function trustedUpload(request: Request) {
  const origin = request.headers.get("Origin");
  return (!origin || origin === new URL(request.url).origin) && request.headers.get("X-Oosthoek-Upload") === "1";
}

// ---------- Beheer: overzicht ----------

async function overview(db: D1Database): Promise<AdminMedia> {
  const [albums, colourings, images] = await db.batch([
    db.prepare(
      `SELECT y.year, COALESCE(a.published, 0) AS published,
         (SELECT COUNT(*) FROM media_photos p WHERE p.year = y.year) AS total,
         (SELECT COUNT(*) FROM media_photos p WHERE p.year = y.year AND p.published = 1) AS visible
       FROM (SELECT year FROM media_albums UNION SELECT year FROM media_photos) y
       LEFT JOIN media_albums a ON a.year = y.year ORDER BY y.year DESC`,
    ),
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
  const albumRows = albums.results as { year: number; published: number; total: number; visible: number }[];
  const colouringRows = colourings.results as ColouringRow[];
  const imageRows = images.results as ImageRow[];
  const years = [
    ...new Set([
      ...eventYears,
      ...albumRows.map((a) => a.year),
      ...colouringRows.map((c) => c.year),
      ...imageRows.map((i) => i.year),
    ]),
  ].sort((a, b) => b - a);
  return {
    years,
    albums: albumRows.map((a) => ({ year: a.year, published: a.published === 1, total: a.total, visible: a.visible })),
    colourings: colouringRows.map(toAdminColouring),
    images: imageRows.map(toAdminImage),
  };
}

// De telling in het Sinterklaasbeheer: werkt ook zonder opslag of migratie (dan 0).
async function count(env: MediaEnv): Promise<MediaCount> {
  const db = env.DB!;
  const year = await activeYear(db);
  const empty = { storage: Boolean(env.MEDIA), year, visible: 0, total: 0, albumPublished: false };
  if (year === null) return empty;
  try {
    const row = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM media_photos WHERE year = ?1) AS total,
           (SELECT COUNT(*) FROM media_photos WHERE year = ?1 AND published = 1) AS published,
           (SELECT published FROM media_albums WHERE year = ?1) AS album`,
      )
      .bind(year)
      .first<{ total: number; published: number; album: number | null }>();
    const albumPublished = row?.album === 1;
    return { ...empty, total: row?.total ?? 0, visible: albumPublished ? (row?.published ?? 0) : 0, albumPublished };
  } catch (error) {
    if (missingTable(error)) return empty;
    throw error;
  }
}

// ---------- Beheer: fotoalbum ----------

async function loadAlbum(db: D1Database, year: number): Promise<AdminAlbum> {
  const [album, photos] = await db.batch([
    db.prepare("SELECT year, published, cover_photo_id FROM media_albums WHERE year = ?1").bind(year),
    db.prepare("SELECT * FROM media_photos WHERE year = ?1 ORDER BY position, id").bind(year),
  ]);
  const row = (album.results as AlbumRow[])[0];
  return {
    year,
    published: row?.published === 1,
    coverId: row?.cover_photo_id ?? null,
    photos: (photos.results as PhotoRow[]).map(toAdminPhoto),
  };
}

const ensureAlbum = (db: D1Database, year: number) => db.prepare("INSERT OR IGNORE INTO media_albums (year) VALUES (?1)").bind(year);

async function patchAlbum(request: Request, db: D1Database, year: number) {
  const body = (await readJson(request)) ?? {};
  const statements: D1PreparedStatement[] = [ensureAlbum(db, year)];
  if (body.published !== undefined) {
    if (typeof body.published !== "boolean") return fail(400, "VALIDATIE", "Ongeldige waarde voor publiceren.");
    statements.push(
      db.prepare("UPDATE media_albums SET published = ?2, updated_at = ?3 WHERE year = ?1").bind(year, body.published ? 1 : 0, nowIso()),
    );
  }
  if (body.coverId !== undefined) {
    if (body.coverId !== null && !(typeof body.coverId === "number" && Number.isInteger(body.coverId)))
      return fail(400, "VALIDATIE", "Ongeldige omslagfoto.");
    if (body.coverId !== null) {
      const exists = await db.prepare("SELECT id FROM media_photos WHERE id = ?1 AND year = ?2").bind(body.coverId, year).first();
      if (!exists) return fail(404, "NIET_GEVONDEN", "Deze foto staat niet in dit album.");
    }
    statements.push(
      db.prepare("UPDATE media_albums SET cover_photo_id = ?2, updated_at = ?3 WHERE year = ?1").bind(year, body.coverId, nowIso()),
    );
  }
  if (body.order !== undefined) {
    if (!Array.isArray(body.order) || body.order.length > 2000 || !body.order.every((id) => Number.isInteger(id)))
      return fail(400, "VALIDATIE", "Ongeldige volgorde.");
    const { results } = await db.prepare("SELECT id FROM media_photos WHERE year = ?1 ORDER BY position, id").bind(year).all<{ id: number }>();
    reorder(results.map((r) => r.id), body.order as number[]).forEach((id, index) =>
      statements.push(db.prepare("UPDATE media_photos SET position = ?2 WHERE id = ?1").bind(id, index + 1)),
    );
  }
  await db.batch(statements);
  return json(await loadAlbum(db, year));
}

async function uploadPhoto(request: Request, db: D1Database, media: R2Bucket, year: number) {
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const hash = form.get("hash");
  const width = numberField(form, "breedte");
  const height = numberField(form, "hoogte");
  const thumbWidth = numberField(form, "kbreedte");
  const thumbHeight = numberField(form, "khoogte");
  if (!validHash(hash) || ![width, height, thumbWidth, thumbHeight].every(validSide))
    return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const full = await filePart(form, "groot", "photo", LIMITS.photo);
  if (typeof full === "string") return fail(400, "VALIDATIE", full);
  const thumb = await filePart(form, "klein", "thumb", LIMITS.thumb);
  if (typeof thumb === "string") return fail(400, "VALIDATIE", thumb);
  const existing = await db.prepare("SELECT id FROM media_photos WHERE year = ?1 AND source_hash = ?2").bind(year, hash).first<{ id: number }>();
  if (existing) return fail(409, "DUBBEL", "Deze foto staat al in het album.");

  const version = (await hexDigest(full.bytes)).slice(0, 16);
  const id = crypto.randomUUID();
  const fullKey = `fotos/${year}/${id}-groot.${extensionOf(full.type)}`;
  const thumbKey = `fotos/${year}/${id}-klein.${extensionOf(thumb.type)}`;
  await media.put(fullKey, full.bytes, { httpMetadata: { contentType: full.type } });
  await media.put(thumbKey, thumb.bytes, { httpMetadata: { contentType: thumb.type } });
  try {
    const [, inserted] = await db.batch([
      ensureAlbum(db, year),
      db
        .prepare(
          `INSERT INTO media_photos (year, source_hash, version, position, published, original_name, full_key, full_type, full_size,
             width, height, thumb_key, thumb_type, thumb_size, thumb_width, thumb_height, created_at, updated_at)
           VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), 0) + 1 FROM media_photos WHERE year = ?1), 0, ?4, ?5, ?6, ?7,
             ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)
           RETURNING *`,
        )
        .bind(year, hash, version, fileName(form, full.name), fullKey, full.type, full.bytes.byteLength, width, height, thumbKey, thumb.type,
          thumb.bytes.byteLength, thumbWidth, thumbHeight, nowIso()),
    ]);
    return json(toAdminPhoto((inserted.results as PhotoRow[])[0]), 201);
  } catch (error) {
    await media.delete([fullKey, thumbKey]);
    if (errorMessage(error).includes("UNIQUE")) return fail(409, "DUBBEL", "Deze foto staat al in het album.");
    throw error;
  }
}

async function patchPhoto(request: Request, db: D1Database, id: number) {
  const body = (await readJson(request)) ?? {};
  const photo = await db.prepare("SELECT * FROM media_photos WHERE id = ?1").bind(id).first<PhotoRow>();
  if (!photo) return fail(404, "NIET_GEVONDEN", "Onbekende foto.");
  let published = photo.published;
  let caption = photo.caption;
  if (body.published !== undefined) {
    if (typeof body.published !== "boolean") return fail(400, "VALIDATIE", "Ongeldige waarde voor publiceren.");
    published = body.published ? 1 : 0;
  }
  if (body.caption !== undefined) {
    const value = cleanText(body.caption, 300);
    if (value === undefined) return fail(400, "VALIDATIE", "Het onderschrift is te lang (hoogstens 300 tekens).");
    caption = value;
  }
  const row = await db
    .prepare("UPDATE media_photos SET published = ?2, caption = ?3, updated_at = ?4 WHERE id = ?1 RETURNING *")
    .bind(id, published, caption, nowIso())
    .first<PhotoRow>();
  return json(toAdminPhoto(row!));
}

async function deletePhotos(db: D1Database, media: R2Bucket, ids: number[]) {
  if (!ids.length) return;
  const marks = ids.map((_, i) => `?${i + 1}`).join(", ");
  const { results } = await db.prepare(`SELECT full_key, thumb_key FROM media_photos WHERE id IN (${marks})`).bind(...ids).all<{ full_key: string; thumb_key: string }>();
  // Eerst uit de database (meteen offline), dan de bestanden.
  await db.batch([
    db.prepare(`UPDATE media_albums SET cover_photo_id = NULL WHERE cover_photo_id IN (${marks})`).bind(...ids),
    db.prepare(`DELETE FROM media_photos WHERE id IN (${marks})`).bind(...ids),
  ]);
  const keys = results.flatMap((r) => [r.full_key, r.thumb_key]);
  if (keys.length) await media.delete(keys);
}

// Meerdere foto's tegelijk: publiceren, verbergen of verwijderen.
async function bulkPhotos(request: Request, db: D1Database, media: R2Bucket) {
  const body = (await readJson(request)) ?? {};
  const ids = body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 90 || !ids.every((id) => Number.isInteger(id) && id > 0))
    return fail(400, "VALIDATIE", "Kies tussen 1 en 90 foto's.");
  const list = [...new Set(ids as number[])];
  const marks = list.map((_, i) => `?${i + 3}`).join(", ");
  if (body.action === "publiceren" || body.action === "verbergen")
    await db
      .prepare(`UPDATE media_photos SET published = ?1, updated_at = ?2 WHERE id IN (${marks})`)
      .bind(body.action === "publiceren" ? 1 : 0, nowIso(), ...list)
      .run();
  else if (body.action === "verwijderen") {
    if (body.confirm !== "VERWIJDEREN") return fail(400, "VALIDATIE", "Bevestig het verwijderen.");
    await deletePhotos(db, media, list);
  } else return fail(400, "VALIDATIE", "Onbekende handeling.");
  return json({ ok: true, count: list.length });
}

// ---------- Beheer: kleurplaten ----------

async function uploadColouring(request: Request, db: D1Database, media: R2Bucket) {
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const year = numberField(form, "jaar");
  const width = numberField(form, "breedte");
  const height = numberField(form, "hoogte");
  if (!validYear(year) || !validSide(width) || !validSide(height)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const original = await filePart(form, "origineel", "colouring", LIMITS.colouring);
  if (typeof original === "string") return fail(400, "VALIDATIE", original);
  const preview = await filePart(form, "voorbeeld", "preview", LIMITS.preview);
  if (typeof preview === "string") return fail(400, "VALIDATIE", preview);
  // Een pdf is zelf de A4-versie; bij een afbeelding maakt het beheer een A4-pdf.
  let a4: Part | null = null;
  if (original.type !== "application/pdf") {
    const part = await filePart(form, "a4", "a4", LIMITS.colouring);
    if (typeof part === "string") return fail(400, "VALIDATIE", `A4-versie: ${part}`);
    a4 = part;
  }
  const version = (await hexDigest(original.bytes)).slice(0, 16);
  const id = crypto.randomUUID();
  const originalKey = `kleurplaten/${year}/${id}-origineel.${extensionOf(original.type)}`;
  const a4Key = a4 ? `kleurplaten/${year}/${id}-a4.pdf` : originalKey;
  const previewKey = `kleurplaten/${year}/${id}-voorbeeld.${extensionOf(preview.type)}`;
  await media.put(originalKey, original.bytes, { httpMetadata: { contentType: original.type } });
  if (a4) await media.put(a4Key, a4.bytes, { httpMetadata: { contentType: "application/pdf" } });
  await media.put(previewKey, preview.bytes, { httpMetadata: { contentType: preview.type } });
  try {
    const row = await db
      .prepare(
        `INSERT INTO media_colourings (year, version, published, original_name, original_key, original_type, original_size, a4_key, a4_size,
           preview_key, preview_type, preview_width, preview_height, created_at, updated_at)
         VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13) RETURNING *`,
      )
      .bind(year, version, fileName(form, original.name), originalKey, original.type, original.bytes.byteLength, a4Key,
        (a4 ?? original).bytes.byteLength, previewKey, preview.type, width, height, nowIso())
      .first<ColouringRow>();
    return json(toAdminColouring(row!), 201);
  } catch (error) {
    await media.delete([...new Set([originalKey, a4Key, previewKey])]);
    throw error;
  }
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

async function deleteColouring(db: D1Database, media: R2Bucket, id: number) {
  const row = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
  if (row.published) return fail(409, "VERBODEN", "Verberg deze kleurplaat eerst; een gepubliceerde kleurplaat wordt niet verwijderd.");
  await db.prepare("DELETE FROM media_colourings WHERE id = ?1").bind(id).run();
  await media.delete([...new Set([row.original_key, row.a4_key, row.preview_key])]);
  return json({ id });
}

// ---------- Beheer: afbeeldingen per jaar ----------

const validSlot = (value: unknown): value is ImageSlot => value === "hero" || value === "bedankt";

async function uploadImage(request: Request, db: D1Database, media: R2Bucket, year: number, slot: ImageSlot) {
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const width = numberField(form, "breedte");
  const height = numberField(form, "hoogte");
  if (!validSide(width) || !validSide(height)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const file = await filePart(form, "bestand", "image", LIMITS.image);
  if (typeof file === "string") return fail(400, "VALIDATIE", file);
  const previous = await db.prepare("SELECT file_key FROM media_images WHERE year = ?1 AND slot = ?2").bind(year, slot).first<{ file_key: string }>();
  const version = (await hexDigest(file.bytes)).slice(0, 16);
  const key = `beelden/${year}/${slot}-${crypto.randomUUID()}.${extensionOf(file.type)}`;
  await media.put(key, file.bytes, { httpMetadata: { contentType: file.type } });
  const row = await db
    .prepare(
      `INSERT INTO media_images (year, slot, version, file_key, file_type, file_size, width, height, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (year, slot) DO UPDATE SET version = excluded.version, file_key = excluded.file_key, file_type = excluded.file_type,
         file_size = excluded.file_size, width = excluded.width, height = excluded.height, updated_at = excluded.updated_at
       RETURNING *`,
    )
    .bind(year, slot, version, key, file.type, file.bytes.byteLength, width, height, nowIso())
    .first<ImageRow>();
  if (previous && previous.file_key !== key) await media.delete(previous.file_key);
  return json(toAdminImage(row!), 201);
}

async function deleteImage(db: D1Database, media: R2Bucket, year: number, slot: ImageSlot) {
  const row = await db.prepare("DELETE FROM media_images WHERE year = ?1 AND slot = ?2 RETURNING file_key").bind(year, slot).first<{ file_key: string }>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Voor dit jaar staat de vaste afbeelding al ingesteld.");
  await media.delete(row.file_key);
  return json({ year, slot });
}

// ---------- Beheer: router (/api/beheer/media/...) ----------

export async function handleMediaAdmin(request: Request, env: MediaEnv, path: string[]) {
  const method = request.method;
  const upload = method === "POST" && (request.headers.get("Content-Type") ?? "").startsWith("multipart/form-data");
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request)))
    return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (!(await validSession(env, request.headers.get("Cookie")))) return fail(401, "NIET_INGELOGD", "Log opnieuw in.");
  const db = env.DB!;
  const [, sub, key, action, ...rest] = path;
  try {
    if (sub === "telling" && !key && method === "GET") return json(await count(env));
    if (!env.MEDIA) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
    const media = env.MEDIA;
    if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    if (!sub && method === "GET") return json(await overview(db));

    if (sub === "albums") {
      const year = Number(key);
      if (!validYear(year)) return fail(404, "NIET_GEVONDEN", "Onbekend evenementjaar.");
      if (!action && method === "GET") return json(await loadAlbum(db, year));
      if (!action && method === "PATCH") return await patchAlbum(request, db, year);
      if (action === "fotos" && upload) return await uploadPhoto(request, db, media, year);
    }
    if (sub === "fotos" && key === "acties" && !action && method === "POST") return await bulkPhotos(request, db, media);
    if (sub === "fotos") {
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1) return fail(404, "NIET_GEVONDEN", "Onbekende foto.");
      if (!action && method === "PATCH") return await patchPhoto(request, db, id);
      if (!action && method === "DELETE") {
        await deletePhotos(db, media, [id]);
        return json({ id });
      }
      if ((action === "groot" || action === "klein") && method === "GET") {
        const p = await db.prepare("SELECT * FROM media_photos WHERE id = ?1").bind(id).first<PhotoRow>();
        if (!p) return fail(404, "NIET_GEVONDEN", "Onbekende foto.");
        const big = action === "groot";
        return serveObject(await media.get(big ? p.full_key : p.thumb_key), big ? p.full_type : p.thumb_type, "private, no-store");
      }
    }
    if (sub === "kleurplaten") {
      if (!key && upload) return await uploadColouring(request, db, media);
      const id = Number(key);
      if (!Number.isInteger(id) || id < 1) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
      if (!action && method === "PATCH") return await patchColouring(request, db, id);
      if (!action && method === "DELETE") return await deleteColouring(db, media, id);
      if ((action === "origineel" || action === "a4" || action === "voorbeeld") && method === "GET") {
        const c = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1").bind(id).first<ColouringRow>();
        if (!c) return fail(404, "NIET_GEVONDEN", "Onbekende kleurplaat.");
        if (action === "voorbeeld") return serveObject(await media.get(c.preview_key), c.preview_type, "private, no-store");
        const file = action === "a4" ? { key: c.a4_key, type: "application/pdf" } : { key: c.original_key, type: c.original_type };
        const name = `Oosthoek-kleurplaat-${c.year}${action === "a4" ? "-A4" : ""}.${extensionOf(file.type as MediaType)}`;
        return serveObject(await media.get(file.key), file.type, "private, no-store", name);
      }
    }
    if (sub === "beelden") {
      const year = Number(key);
      if (!validYear(year) || !validSlot(action)) return fail(404, "NIET_GEVONDEN", "Onbekende afbeelding.");
      if (upload) return await uploadImage(request, db, media, year, action);
      if (method === "DELETE") return await deleteImage(db, media, year, action);
      if (method === "GET") {
        const r = await db.prepare("SELECT * FROM media_images WHERE year = ?1 AND slot = ?2").bind(year, action).first<ImageRow>();
        if (!r) return fail(404, "NIET_GEVONDEN", "Geen eigen afbeelding voor dit jaar.");
        return serveObject(await media.get(r.file_key), r.file_type, "private, no-store");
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
  const [colourings, images] = await db.batch([
    db.prepare("SELECT * FROM media_colourings WHERE year = ?1 AND published = 1 ORDER BY updated_at DESC, id DESC LIMIT 1").bind(year),
    db.prepare("SELECT * FROM media_images WHERE year = ?1").bind(year),
  ]);
  const c = (colourings.results as ColouringRow[])[0];
  const imageRows = (await yearPublished(db, year)) ? (images.results as ImageRow[]) : [];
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

async function publicAlbum(env: MediaEnv, requested: number | null): Promise<PublicAlbum> {
  const db = env.DB;
  if (!db || !env.MEDIA) return { years: [], year: requested, cover: null, photos: [] };
  const { results: yearRows } = await db
    .prepare(
      `SELECT a.year FROM media_albums a WHERE a.published = 1
         AND EXISTS (SELECT 1 FROM media_photos p WHERE p.year = a.year AND p.published = 1) ORDER BY a.year DESC`,
    )
    .all<{ year: number }>();
  const years = yearRows.map((r) => r.year);
  const year = requested ?? years[0] ?? null;
  if (year === null || !years.includes(year)) return { years, year, cover: null, photos: [] };
  const [album, photos] = await db.batch([
    db.prepare("SELECT year, published, cover_photo_id FROM media_albums WHERE year = ?1").bind(year),
    db.prepare("SELECT * FROM media_photos WHERE year = ?1 AND published = 1 ORDER BY position, id").bind(year),
  ]);
  const rows = photos.results as PhotoRow[];
  const cover = coverOf(rows, (album.results as AlbumRow[])[0]?.cover_photo_id ?? null);
  return {
    years,
    year,
    cover: cover?.id ?? null,
    photos: rows.map((p) => ({
      id: p.id,
      ...photoUrls("/api/media", p),
      width: p.width,
      height: p.height,
      thumbWidth: p.thumb_width,
      thumbHeight: p.thumb_height,
      caption: p.caption,
    })),
  };
}

const notFound = () => fail(404, "NIET_GEVONDEN", "Dit bestand bestaat niet (meer).");

export async function handleMediaPublic(request: Request, env: MediaEnv, path: string[]) {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "VERBODEN", "Alleen lezen.");
  const url = new URL(request.url);
  const yearParam = url.searchParams.get("jaar");
  const requested = yearParam !== null && validYear(Number(yearParam)) ? Number(yearParam) : null;
  const [section, key, action, ...rest] = path;
  try {
    if (section === "site" && !key) return json(await siteMedia(env, requested));
    if (section === "fotos" && !key) return json(await publicAlbum(env, requested));
    if (!env.DB || !env.MEDIA || rest.length) return notFound();
    const db = env.DB;
    const media = env.MEDIA;
    const id = Number(key);
    if (section === "fotos" && Number.isInteger(id) && (action === "groot" || action === "klein")) {
      // Bij elke aanvraag opnieuw: alleen een gepubliceerde foto in een gepubliceerd album.
      const p = await db
        .prepare(
          `SELECT p.* FROM media_photos p JOIN media_albums a ON a.year = p.year
           WHERE p.id = ?1 AND p.published = 1 AND a.published = 1`,
        )
        .bind(id)
        .first<PhotoRow>();
      if (!p) return notFound();
      const big = action === "groot";
      return serveObject(await media.get(big ? p.full_key : p.thumb_key), big ? p.full_type : p.thumb_type, PUBLIC_CACHE);
    }
    if (section === "kleurplaat" && Number.isInteger(id) && (action === "a4" || action === "voorbeeld")) {
      const c = await db.prepare("SELECT * FROM media_colourings WHERE id = ?1 AND published = 1").bind(id).first<ColouringRow>();
      if (!c) return notFound();
      if (action === "voorbeeld") return serveObject(await media.get(c.preview_key), c.preview_type, PUBLIC_CACHE);
      return serveObject(await media.get(c.a4_key), "application/pdf", PUBLIC_CACHE, `Oosthoek-kleurplaat-${c.year}.pdf`);
    }
    if (section === "beeld" && validYear(id) && validSlot(action)) {
      if (!(await yearPublished(db, id))) return notFound();
      const r = await db.prepare("SELECT * FROM media_images WHERE year = ?1 AND slot = ?2").bind(id, action).first<ImageRow>();
      if (!r) return notFound();
      return serveObject(await media.get(r.file_key), r.file_type, PUBLIC_CACHE);
    }
    return notFound();
  } catch (error) {
    // Zonder migratie 0015: alsof er nog niets is (de website gebruikt haar vaste bestanden).
    if (missingTable(error)) {
      if (section === "site") return json({ year: requested, colouring: null, hero: null, farewell: null } satisfies SiteMedia);
      if (section === "fotos" && !key) return json({ years: [], year: requested, cover: null, photos: [] } satisfies PublicAlbum);
      return notFound();
    }
    throw error;
  }
}

// Kleurplatengalerij: de ingekleurde tekeningen van de kinderen per evenementjaar. Gegevens óver de bestanden in D1
// (migratie 0019), de bestanden zelf in Workers KV (binding MEDIA, server/opslag.ts). Regels: src/galerij/regels.ts.
//
// Beheer: /api/beheer/galerij/*, achter de beheerlogin. Uploads zijn ruwe bytes met de kop X-Oosthoek-Upload (zoals
// server/media.ts); de rest is JSON.
//   - POST /scan/<sha256>?jaar=&naam=     de oorspronkelijke scan (ongewijzigd). Al aanwezig = niets opnieuw schrijven.
//   - POST /delen/<uuid>/<beeld|miniatuur>?jaar=   de openbare versie en de miniatuur (uit de browser, al bewerkt).
//   - POST /  (JSON)                      maakt er een kunstwerkje van; standaard NIET openbaar. Dubbel = 409.
//   - PUT /<id>/versie (JSON)             nieuwe bewerking: nieuwe openbare versie en miniatuur, de scan blijft.
//   - PATCH /<id>, POST /publiceren, POST /volgorde, DELETE /<id>, POST /scans-archiveren.
// Openbaar: /api/galerij?jaar= en /api/galerij/<id>/<beeld|miniatuur>. Alleen een openbaar kunstwerkje van een
// gepubliceerd evenementjaar; de server kijkt dat bij elke aanvraag opnieuw na, zodat offline halen meteen werkt (de
// browser bewaart een beeld hoogstens 10 minuten). De oorspronkelijke scan heeft geen openbaar adres.
import { errorMessage, fail, json, nowIso, readJson } from "./basis.ts";
import { trustedMutation, validSession } from "./beheer.ts";
import { activeYear, readRawBytes, STORAGE_OFF, trustedUpload, yearPublished, type MediaEnv } from "./media.ts";
import { fileStore, type FileStore } from "./opslag.ts";
import { cleanText, validSide, validUploadId, validYear } from "../src/media/regels.ts";
import {
  GALLERY_LIMITS,
  GALLERY_MAX_PER_YEAR,
  NO_EDITS,
  validEdits,
  validHash,
  validPage,
  type AdminArtwork,
  type AdminGallery,
  type Edits,
  type PublicArtwork,
  type PublicGallery,
  type SourceType,
} from "../src/galerij/regels.ts";

const MIGRATION_OFF = "De kleurplatengalerij is nog niet ingesteld: de databasemigratie 0019 ontbreekt.";
const PUBLIC_CACHE = "private, max-age=600";
const missingTable = (error: unknown) => errorMessage(error).includes("no such table: gallery_");
const notFound = () => fail(404, "NIET_GEVONDEN", "Dit kunstwerkje bestaat niet (meer).");

type Row = {
  id: number;
  year: number;
  position: number;
  published: number;
  version: string;
  source_hash: string;
  source_page: number | null;
  source_name: string | null;
  source_key: string | null;
  source_type: SourceType;
  source_size: number;
  image_key: string;
  image_type: string;
  image_size: number;
  image_width: number;
  image_height: number;
  thumb_key: string;
  thumb_type: string;
  thumb_size: number;
  thumb_width: number;
  thumb_height: number;
  edits: string | null;
  published_at: string | null;
  created_at: string;
};

const sourceKey = (year: number, hash: string) => `galerij/${year}/scan/${hash}`;
const partKey = (year: number, id: string, part: "beeld" | "miniatuur") => `galerij/${year}/${part}/${id}`;
const newVersion = (id: string) => id.replace(/-/g, "").slice(0, 16);

function parseEdits(text: string | null): Edits {
  try {
    const value = text ? JSON.parse(text) : null;
    return validEdits(value) ? value : NO_EDITS;
  } catch {
    return NO_EDITS;
  }
}

function toPublic(r: Row, base: string): PublicArtwork {
  return {
    id: r.id,
    src: `${base}/${r.id}/beeld?v=${r.version}`,
    width: r.image_width,
    height: r.image_height,
    thumb: `${base}/${r.id}/miniatuur?v=${r.version}`,
    thumbWidth: r.thumb_width,
    thumbHeight: r.thumb_height,
  };
}

function toAdmin(r: Row): AdminArtwork {
  return {
    ...toPublic(r, "/api/beheer/galerij"),
    year: r.year,
    position: r.position,
    published: r.published === 1,
    sourceHash: r.source_hash,
    sourcePage: r.source_page,
    sourceName: r.source_name,
    sourceType: r.source_type,
    sourceSize: r.source_size,
    source: r.source_key ? `/api/beheer/galerij/scan/${r.source_hash}?jaar=${r.year}` : null,
    edits: parseEdits(r.edits),
    imageSize: r.image_size,
    thumbSize: r.thumb_size,
    createdAt: r.created_at,
    publishedAt: r.published_at,
  };
}

async function serve(store: FileStore, key: string, type: string, cache: string, download?: string) {
  const file = await store.get(key);
  if (!file) return notFound();
  return new Response(file.body, {
    headers: {
      "Content-Type": type,
      ...(file.size ? { "Content-Length": String(file.size) } : {}),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Disposition": download ? `attachment; filename="${download}"` : "inline",
    },
  });
}

// ---------- Beheer ----------

async function overview(db: D1Database, url: URL): Promise<AdminGallery> {
  const active = await activeYear(db);
  const asked = Number(url.searchParams.get("jaar"));
  const year = validYear(asked) ? asked : (active ?? new Date().getFullYear());
  const [items, years] = await db.batch([
    db.prepare("SELECT * FROM gallery_artworks WHERE year = ?1 ORDER BY position, id").bind(year),
    db.prepare("SELECT DISTINCT year FROM gallery_artworks"),
  ]);
  let eventYears: number[] = [];
  try {
    const { results } = await db.prepare("SELECT year FROM event_years").all<{ year: number }>();
    eventYears = results.map((r) => r.year);
  } catch (error) {
    if (!errorMessage(error).includes("no such table: event_")) throw error;
  }
  const all = [...new Set([year, ...eventYears, ...(years.results as { year: number }[]).map((r) => r.year)])].sort((a, b) => b - a);
  return { year, years: all, activeYear: active, yearPublished: await yearPublished(db, year), items: (items.results as Row[]).map(toAdmin) };
}

async function uploadSource(request: Request, store: FileStore, url: URL, hash: string) {
  const year = Number(url.searchParams.get("jaar"));
  if (!validYear(year)) return fail(400, "VALIDATIE", "Onbekend evenementjaar.");
  const key = sourceKey(year, hash);
  const existing = await store.head(key);
  if (existing) {
    await request.body?.cancel();
    return json({ hash, type: existing.contentType, size: existing.size, existing: true });
  }
  const file = await readRawBytes(request, ["image/jpeg", "image/png", "image/webp", "application/pdf"], GALLERY_LIMITS.source);
  if (file instanceof Response) return file;
  await store.put(key, file.bytes, file.type);
  return json({ hash, type: file.type, size: file.bytes.byteLength, existing: false }, 201);
}

async function uploadPart(request: Request, store: FileStore, url: URL, id: string, part: "beeld" | "miniatuur") {
  const year = Number(url.searchParams.get("jaar"));
  if (!validYear(year)) return fail(400, "VALIDATIE", "Onbekend evenementjaar.");
  const file = await readRawBytes(request, ["image/webp", "image/jpeg", "image/png"], part === "beeld" ? GALLERY_LIMITS.image : GALLERY_LIMITS.thumb);
  if (file instanceof Response) return file;
  await store.put(partKey(year, id, part), file.bytes, file.type);
  return json({ part, type: file.type, size: file.bytes.byteLength }, 201);
}

type Parts = { image: { size: number; type: string }; thumb: { size: number; type: string } };

// De twee delen van een upload-id moeten in de opslag staan.
async function partsOf(store: FileStore, year: number, id: string): Promise<Parts | null> {
  const [image, thumb] = await Promise.all([store.head(partKey(year, id, "beeld")), store.head(partKey(year, id, "miniatuur"))]);
  if (!image || !thumb) return null;
  return { image: { size: image.size, type: image.contentType }, thumb: { size: thumb.size, type: thumb.contentType } };
}

const sizes = (body: Record<string, unknown>) => {
  const { breedte, hoogte, mBreedte, mHoogte } = body;
  return validSide(breedte) && validSide(hoogte) && validSide(mBreedte) && validSide(mHoogte)
    ? { width: breedte, height: hoogte, thumbWidth: mBreedte, thumbHeight: mHoogte }
    : null;
};

async function createArtwork(request: Request, db: D1Database, store: FileStore) {
  const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
  const { jaar: year, id, bron: hash } = body;
  const page = body.pagina ?? null;
  const dims = sizes(body);
  const edits = body.bewerking ?? NO_EDITS;
  if (!validYear(year) || !validUploadId(id) || !validHash(hash) || !validPage(page) || !dims || !validEdits(edits))
    return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const count = await db.prepare("SELECT COUNT(*) AS n FROM gallery_artworks WHERE year = ?1").bind(year).first<{ n: number }>();
  if ((count?.n ?? 0) >= GALLERY_MAX_PER_YEAR) return fail(400, "VALIDATIE", `Hoogstens ${GALLERY_MAX_PER_YEAR} kunstwerkjes per jaar.`);
  if (body.toch !== true) {
    const twin = await db
      .prepare("SELECT id FROM gallery_artworks WHERE year = ?1 AND source_hash = ?2 AND IFNULL(source_page, 0) = ?3")
      .bind(year, hash, page ?? 0)
      .first<{ id: number }>();
    if (twin) return fail(409, "DUBBEL", `Deze scan (en pagina) staat al in de galerij van dit jaar (kunstwerkje ${twin.id}).`);
  }
  const source = await store.head(sourceKey(year, hash));
  const parts = await partsOf(store, year, id);
  if (!source || !parts) return fail(400, "VALIDATIE", "De upload is onvolledig: een bestand ontbreekt.");
  const now = nowIso();
  const row = await db
    .prepare(
      `INSERT INTO gallery_artworks (year, position, published, version, source_hash, source_page, source_name, source_key, source_type,
         source_size, image_key, image_type, image_size, image_width, image_height, thumb_key, thumb_type, thumb_size, thumb_width,
         thumb_height, edits, created_at, updated_at)
       VALUES (?1, (SELECT IFNULL(MAX(position), 0) + 1 FROM gallery_artworks WHERE year = ?1), 0, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
         ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?20)
       RETURNING *`,
    )
    .bind(
      year, newVersion(id), hash, page, cleanText(body.naam, 200) ?? null, sourceKey(year, hash), source.contentType, source.size,
      partKey(year, id, "beeld"), parts.image.type, parts.image.size, dims.width, dims.height,
      partKey(year, id, "miniatuur"), parts.thumb.type, parts.thumb.size, dims.thumbWidth, dims.thumbHeight, JSON.stringify(edits), now,
    )
    .first<Row>();
  return json(toAdmin(row!), 201);
}

// Nieuwe bewerking: de openbare versie en de miniatuur vervangen. De oorspronkelijke scan blijft altijd ongewijzigd.
async function replaceVersion(request: Request, db: D1Database, store: FileStore, artwork: number) {
  const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
  const row = await db.prepare("SELECT * FROM gallery_artworks WHERE id = ?1").bind(artwork).first<Row>();
  if (!row) return notFound();
  const dims = sizes(body);
  if (!validUploadId(body.id) || !dims || !validEdits(body.bewerking)) return fail(400, "VALIDATIE", "De upload is onvolledig.");
  const parts = await partsOf(store, row.year, body.id);
  if (!parts) return fail(400, "VALIDATIE", "De upload is onvolledig: een bestand ontbreekt.");
  const fresh = await db
    .prepare(
      `UPDATE gallery_artworks SET version = ?2, image_key = ?3, image_type = ?4, image_size = ?5, image_width = ?6, image_height = ?7,
         thumb_key = ?8, thumb_type = ?9, thumb_size = ?10, thumb_width = ?11, thumb_height = ?12, edits = ?13, updated_at = ?14
       WHERE id = ?1 RETURNING *`,
    )
    .bind(
      artwork, newVersion(body.id), partKey(row.year, body.id, "beeld"), parts.image.type, parts.image.size, dims.width, dims.height,
      partKey(row.year, body.id, "miniatuur"), parts.thumb.type, parts.thumb.size, dims.thumbWidth, dims.thumbHeight,
      JSON.stringify(body.bewerking), nowIso(),
    )
    .first<Row>();
  await store.delete([row.image_key, row.thumb_key]);
  return json(toAdmin(fresh!));
}

// Een afgebroken upload opruimen (alleen delen die nog bij geen kunstwerkje horen).
async function discardParts(db: D1Database, store: FileStore, url: URL, id: string) {
  const year = Number(url.searchParams.get("jaar"));
  if (!validYear(year)) return fail(400, "VALIDATIE", "Onbekend evenementjaar.");
  const used = await db.prepare("SELECT 1 AS n FROM gallery_artworks WHERE image_key = ?1").bind(partKey(year, id, "beeld")).first();
  if (used) return fail(409, "VERBODEN", "Dit kunstwerkje bestaat al.");
  await store.delete([partKey(year, id, "beeld"), partKey(year, id, "miniatuur")]);
  return json({ id });
}

const validIds = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= GALLERY_MAX_PER_YEAR && value.every((v) => Number.isInteger(v) && v > 0);

async function setPublished(db: D1Database, ids: number[], published: boolean) {
  const now = nowIso();
  await db.batch(
    ids.map((id) =>
      db
        .prepare(
          published
            ? "UPDATE gallery_artworks SET published = 1, published_at = IFNULL(published_at, ?2), updated_at = ?2 WHERE id = ?1"
            : "UPDATE gallery_artworks SET published = 0, updated_at = ?2 WHERE id = ?1",
        )
        .bind(id, now),
    ),
  );
}

async function publish(request: Request, db: D1Database) {
  const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
  if (!validIds(body.ids) || typeof body.openbaar !== "boolean") return fail(400, "VALIDATIE", "Ongeldige keuze.");
  await setPublished(db, body.ids, body.openbaar);
  return json({ ids: body.ids, published: body.openbaar });
}

// Nieuwe volgorde van (een deel van) de kunstwerkjes van één jaar: de opgegeven lijst krijgt posities 1, 2, 3 …
async function reorder(request: Request, db: D1Database) {
  const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
  if (!validYear(body.jaar) || !validIds(body.ids) || new Set(body.ids).size !== body.ids.length) return fail(400, "VALIDATIE", "Ongeldige volgorde.");
  const { results } = await db.prepare("SELECT id FROM gallery_artworks WHERE year = ?1").bind(body.jaar).all<{ id: number }>();
  const known = new Set(results.map((r) => r.id));
  if (body.ids.length !== known.size || !body.ids.every((id) => known.has(id)))
    return fail(409, "VERBODEN", "De galerij werd intussen gewijzigd. Laad opnieuw en probeer nog eens.");
  const now = nowIso();
  await db.batch(body.ids.map((id, i) => db.prepare("UPDATE gallery_artworks SET position = ?2, updated_at = ?3 WHERE id = ?1").bind(id, i + 1, now)));
  return json({ ids: body.ids });
}

async function deleteArtwork(db: D1Database, store: FileStore, id: number) {
  const row = await db.prepare("DELETE FROM gallery_artworks WHERE id = ?1 RETURNING *").bind(id).first<Row>();
  if (!row) return notFound();
  const keys = [row.image_key, row.thumb_key];
  // De scan alleen weg als geen ander kunstwerkje (bv. een andere pdf-pagina) ze nog gebruikt.
  if (row.source_key) {
    const other = await db.prepare("SELECT 1 AS n FROM gallery_artworks WHERE source_key = ?1").bind(row.source_key).first();
    if (!other) keys.push(row.source_key);
  }
  await store.delete(keys);
  return json({ id });
}

// Na archivering (zelf de scans downloaden): de oorspronkelijke scans van een jaar uit de online opslag halen. De
// openbare versies blijven. Vraagt het woord ARCHIVEREN; komt in het logboek van het wissen (zonder namen).
async function archiveSources(request: Request, db: D1Database, store: FileStore) {
  const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
  if (!validYear(body.jaar) || body.bevestiging !== "ARCHIVEREN") return fail(400, "VALIDATIE", "Typ ARCHIVEREN om te bevestigen.");
  const { results } = await db
    .prepare("SELECT DISTINCT source_key FROM gallery_artworks WHERE year = ?1 AND source_key IS NOT NULL")
    .bind(body.jaar)
    .all<{ source_key: string }>();
  const now = nowIso();
  await db.prepare("UPDATE gallery_artworks SET source_key = NULL, updated_at = ?2 WHERE year = ?1").bind(body.jaar, now).run();
  await store.delete(results.map((r) => r.source_key));
  try {
    await db
      .prepare("INSERT INTO erase_log (at, event_id, kind, detail) VALUES (?1, ?2, 'galerij-scans', ?3)")
      .bind(now, `sinterklaas-${body.jaar}`, JSON.stringify({ scans: results.length }))
      .run();
  } catch (error) {
    if (!errorMessage(error).includes("no such table: erase_log")) throw error;
  }
  return json({ year: body.jaar, removed: results.length });
}

export async function handleGalleryAdmin(request: Request, env: MediaEnv, path: string[]) {
  const method = request.method;
  const upload = method === "POST" && !(request.headers.get("Content-Type") ?? "").startsWith("application/json");
  if (method !== "GET" && !(upload ? trustedUpload(request) : trustedMutation(request))) return fail(403, "VERBODEN", "Verzoek geweigerd.");
  if (!(await validSession(env, request.headers.get("Cookie")))) return fail(401, "NIET_INGELOGD", "Log opnieuw in.");
  const db = env.DB!;
  const url = new URL(request.url);
  const [, sub, a, b, ...rest] = path;
  try {
    const store = fileStore(env);
    if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
    if (rest.length) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    if (!sub && method === "GET") return json(await overview(db, url));
    if (!sub && method === "POST" && !upload) return await createArtwork(request, db, store);
    if (sub === "scan" && validHash(a) && !b) {
      if (upload) return await uploadSource(request, store, url, a);
      if (method === "GET") {
        const year = Number(url.searchParams.get("jaar"));
        if (!validYear(year)) return notFound();
        const row = await db
          .prepare("SELECT source_type, source_name FROM gallery_artworks WHERE year = ?1 AND source_hash = ?2 AND source_key IS NOT NULL LIMIT 1")
          .bind(year, a)
          .first<{ source_type: string; source_name: string | null }>();
        if (!row) return notFound();
        return await serve(store, sourceKey(year, a), row.source_type, "private, no-store");
      }
    }
    if (sub === "delen" && validUploadId(a)) {
      if (upload && (b === "beeld" || b === "miniatuur")) return await uploadPart(request, store, url, a, b);
      if (method === "DELETE" && !b) return await discardParts(db, store, url, a);
    }
    if (sub === "publiceren" && !a && method === "POST" && !upload) return await publish(request, db);
    if (sub === "volgorde" && !a && method === "POST" && !upload) return await reorder(request, db);
    if (sub === "scans-archiveren" && !a && method === "POST" && !upload) return await archiveSources(request, db, store);
    const id = Number(sub);
    if (Number.isInteger(id) && id > 0 && !b) {
      if (a === "versie" && method === "PUT") return await replaceVersion(request, db, store, id);
      if (!a && method === "DELETE") return await deleteArtwork(db, store, id);
      if (!a && method === "PATCH") {
        const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
        if (typeof body.openbaar !== "boolean") return fail(400, "VALIDATIE", "Ongeldige keuze.");
        const exists = await db.prepare("SELECT 1 AS n FROM gallery_artworks WHERE id = ?1").bind(id).first();
        if (!exists) return notFound();
        await setPublished(db, [id], body.openbaar);
        const fresh = await db.prepare("SELECT * FROM gallery_artworks WHERE id = ?1").bind(id).first<Row>();
        return json(toAdmin(fresh!));
      }
      if ((a === "beeld" || a === "miniatuur") && method === "GET") {
        const row = await db.prepare("SELECT * FROM gallery_artworks WHERE id = ?1").bind(id).first<Row>();
        if (!row) return notFound();
        return a === "beeld"
          ? await serve(store, row.image_key, row.image_type, "private, no-store")
          : await serve(store, row.thumb_key, row.thumb_type, "private, no-store");
      }
    }
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// ---------- Openbaar (/api/galerij) ----------

async function publicGallery(db: D1Database, requested: number | null): Promise<PublicGallery> {
  // Jaren met minstens één openbaar kunstwerkje; alleen gepubliceerde evenementjaren.
  const { results } = await db
    .prepare(
      `SELECT g.year AS year FROM gallery_artworks g JOIN event_years e ON e.year = g.year
       WHERE g.published = 1 AND e.status = 'gepland' GROUP BY g.year ORDER BY g.year DESC`,
    )
    .all<{ year: number }>();
  const years = results.map((r) => r.year);
  const year = requested !== null && years.includes(requested) ? requested : (years[0] ?? null);
  if (year === null) return { years, year: requested, count: 0, items: [] };
  const rows = await db.prepare("SELECT * FROM gallery_artworks WHERE year = ?1 AND published = 1 ORDER BY position, id").bind(year).all<Row>();
  const items = rows.results.map((r) => toPublic(r, "/api/galerij"));
  return { years, year, count: items.length, items };
}

export async function handleGalleryPublic(request: Request, env: MediaEnv, path: string[]) {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "VERBODEN", "Alleen lezen.");
  const url = new URL(request.url);
  const asked = url.searchParams.get("jaar");
  const requested = asked !== null && validYear(Number(asked)) ? Number(asked) : null;
  const empty: PublicGallery = { years: [], year: requested, count: 0, items: [] };
  const [key, action, ...rest] = path;
  try {
    if (!key) {
      if (!env.DB || !env.MEDIA) return json(empty, 200, { "Cache-Control": "no-store" });
      return json(await publicGallery(env.DB, requested), 200, { "Cache-Control": "no-store" });
    }
    const store = fileStore(env);
    const id = Number(key);
    if (!env.DB || !store || rest.length || !Number.isInteger(id) || id < 1 || (action !== "beeld" && action !== "miniatuur")) return notFound();
    const row = await env.DB.prepare("SELECT * FROM gallery_artworks WHERE id = ?1 AND published = 1").bind(id).first<Row>();
    if (!row || !(await yearPublished(env.DB, row.year))) return notFound();
    return action === "beeld"
      ? await serve(store, row.image_key, row.image_type, PUBLIC_CACHE)
      : await serve(store, row.thumb_key, row.thumb_type, PUBLIC_CACHE);
  } catch (error) {
    if (missingTable(error) || errorMessage(error).includes("no such table: event_")) return key ? notFound() : json(empty, 200, { "Cache-Control": "no-store" });
    throw error;
  }
}

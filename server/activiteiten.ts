// Vaste activiteiten (eerst Breien & Spellen): teksten, dagen, uren, beelden, flyer en afzonderlijke uitzonderingen.
// Gegevens in D1 (migratie 0022), beelden en flyer in Workers KV (binding MEDIA, server/opslag.ts). Regels en types:
// src/activiteiten/regels.ts. Geen inschrijvingen, geen betalingen, geen persoonsgegevens.
//
// Openbaar: GET /api/activiteiten/<id> en GET /api/activiteiten/<id>/bestand/<pagina|tegel|flyer>.
// Beheer (hoofdbeheerder, achter de beheerlogin, zie server/beheer.ts): /api/beheer/activiteiten/<id>
//   GET                          alles, voor het beheerscherm
//   PUT  (JSON)                  teksten, dagen, uren en "flyer tonen"
//   POST /uitzonderingen (JSON)  één namiddag annuleren of verplaatsen (bestaat ze al: vervangen)
//   DELETE /uitzonderingen/<dag> de namiddag gaat weer gewoon door
//   POST /bestand/<slot>         ruwe bytes (kop X-Oosthoek-Upload): een eigen beeld of flyer; het vorige verdwijnt uit KV
//   DELETE /bestand/<slot>       terug naar het vaste beeld, of geen flyer meer
// Zonder migratie 0022 of zonder database toont de website gewoon de standaardinstellingen uit de code.
import { errorMessage, fail, json, nowIso, readJson, type Env } from "./basis.ts";
import { readRawBytes, STORAGE_OFF } from "./media.ts";
import { fileResponse, fileStore, type StoreEnv } from "./opslag.ts";
import { extensionOf, type MediaType } from "../src/media/regels.ts";
import {
  addDays,
  BREIEN_ID,
  cleanException,
  cleanSettings,
  FLYER_LIMIT,
  IMAGE_LIMIT,
  MAX_EXCEPTIONS,
  settingsFrom,
  validDay,
  type ActivityException,
  type AdminActivity,
  type PublicActivity,
} from "../src/activiteiten/regels.ts";

type ActivityEnv = Env & StoreEnv;
const KNOWN = new Set([BREIEN_ID]);
const SLOTS = { pagina: "page_image", tegel: "tile_image", flyer: "flyer" } as const;
type Slot = keyof typeof SLOTS;
const isSlot = (value: unknown): value is Slot => typeof value === "string" && Object.hasOwn(SLOTS, value);

type StoredFile = { key: string; type: MediaType; size: number; width: number; height: number; name: string };
type Row = { id: string; settings: string; page_image: string | null; tile_image: string | null; flyer: string | null; updated_at: string };
type ExceptionRow = { date: string; kind: "geannuleerd" | "verplaatst"; new_date: string | null; new_start: string | null; new_end: string | null; note: string };

const MIGRATION_OFF = "Vaste activiteiten zijn nog niet ingesteld: de databasemigratie 0022 ontbreekt.";
const missingTable = (error: unknown) => errorMessage(error).includes("no such table: activit");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());

const fileOf = (value: string | null): StoredFile | null => {
  if (!value) return null;
  try {
    return JSON.parse(value) as StoredFile;
  } catch {
    return null;
  }
};
const toException = (r: ExceptionRow): ActivityException => ({
  date: r.date,
  kind: r.kind,
  newDate: r.new_date,
  newStart: r.new_start,
  newEnd: r.new_end,
  note: r.note,
});

async function load(db: D1Database | undefined, id: string, all = false) {
  if (!db) return { row: null, exceptions: [] as ActivityException[] };
  try {
    const [rows, exceptions] = await db.batch([
      db.prepare("SELECT * FROM activities WHERE id = ?1").bind(id),
      // De website heeft alleen de recente en komende uitzonderingen nodig; het beheer krijgt alles.
      db
        .prepare(
          `SELECT date, kind, new_date, new_start, new_end, note FROM activity_exceptions
           WHERE activity_id = ?1 AND (?2 = 1 OR date >= ?3 OR new_date >= ?3) ORDER BY date LIMIT ${MAX_EXCEPTIONS}`,
        )
        .bind(id, all ? 1 : 0, addDays(today(), -62)),
    ]);
    return { row: (rows.results[0] as Row | undefined) ?? null, exceptions: (exceptions.results as ExceptionRow[]).map(toException) };
  } catch (error) {
    if (missingTable(error)) return { row: null, exceptions: [] as ActivityException[] };
    throw error;
  }
}

const fileUrl = (id: string, slot: Slot, file: StoredFile) => `/api/activiteiten/${id}/bestand/${slot}?v=${file.key.slice(-12)}`;

function view(id: string, row: Row | null, exceptions: ActivityException[]): PublicActivity {
  const page = fileOf(row?.page_image ?? null);
  const tile = fileOf(row?.tile_image ?? null);
  const flyer = fileOf(row?.flyer ?? null);
  return {
    id,
    settings: settingsFrom(row?.settings ?? null),
    exceptions,
    images: {
      page: page && { url: fileUrl(id, "pagina", page), width: page.width, height: page.height },
      tile: tile && { url: fileUrl(id, "tegel", tile), width: tile.width, height: tile.height },
    },
    flyer: flyer && { url: fileUrl(id, "flyer", flyer), name: flyer.name, type: flyer.type, size: flyer.size },
  };
}

// ---------- Openbaar ----------

export async function handleActivitiesPublic(request: Request, env: ActivityEnv, path: string[]) {
  if (request.method !== "GET") return fail(405, "VALIDATIE", "Alleen lezen.");
  const [id, section, slot] = path;
  if (!id || !KNOWN.has(id)) return fail(404, "NIET_GEVONDEN", "Onbekende activiteit.");
  const { row, exceptions } = await load(env.DB, id);
  if (!section) return json(view(id, row, exceptions), 200, { "Cache-Control": "public, max-age=60" });
  if (section !== "bestand" || !isSlot(slot) || path.length !== 3) return fail(404, "NIET_GEVONDEN", "Niet gevonden.");
  const file = fileOf(row?.[SLOTS[slot]] ?? null);
  const store = fileStore(env);
  if (!file || !store) return fail(404, "NIET_GEVONDEN", "Dit bestand bestaat niet (meer).");
  const stored = await store.get(file.key);
  if (!stored) return fail(404, "NIET_GEVONDEN", "Dit bestand bestaat niet (meer).");
  const download = slot === "flyer" ? `breien-en-spellen-flyer.${extensionOf(file.type)}` : undefined;
  return fileResponse(stored, file.type, "public, max-age=300", download);
}

// ---------- Beheer ----------

async function adminView(db: D1Database, id: string): Promise<AdminActivity> {
  const { row, exceptions } = await load(db, id, true);
  return { ...view(id, row, exceptions), updatedAt: row?.updated_at ?? null, stored: row !== null };
}

// Zorgt dat er een rij is (met de huidige instellingen), zodat een beeld of uitzondering ook zonder tekstwijziging kan.
const ensureRow = (db: D1Database, id: string) =>
  db.prepare("INSERT INTO activities (id, settings) VALUES (?1, ?2) ON CONFLICT (id) DO NOTHING").bind(id, JSON.stringify(settingsFrom(null)));

export async function handleActivitiesAdmin(request: Request, env: ActivityEnv, path: string[]) {
  const db = env.DB!;
  const method = request.method;
  const [, id, section, sub] = path;
  if (!id || !KNOWN.has(id)) return fail(404, "NIET_GEVONDEN", "Onbekende activiteit.");
  try {
    if (!section && method === "GET") return json(await adminView(db, id));
    if (!section && method === "PUT") {
      const body = await readJson(request);
      const result = cleanSettings(body?.settings);
      if (!result.ok) return fail(400, "VALIDATIE", result.message);
      await db
        .prepare(
          `INSERT INTO activities (id, settings, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at`,
        )
        .bind(id, JSON.stringify(result.settings), nowIso())
        .run();
      return json(await adminView(db, id));
    }
    if (section === "uitzonderingen" && !sub && method === "POST") {
      const body = await readJson(request);
      const { row } = await load(db, id);
      const result = cleanException(body, settingsFrom(row?.settings ?? null));
      if (!result.ok) return fail(400, "VALIDATIE", result.message);
      const x = result.exception;
      const count = await db.prepare("SELECT COUNT(*) AS n FROM activity_exceptions WHERE activity_id = ?1").bind(id).first<{ n: number }>();
      if ((count?.n ?? 0) >= MAX_EXCEPTIONS) return fail(400, "VALIDATIE", "Er staan te veel uitzonderingen. Verwijder eerst oude.");
      await db.batch([
        ensureRow(db, id),
        db
          .prepare(
            `INSERT INTO activity_exceptions (activity_id, date, kind, new_date, new_start, new_end, note, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT (activity_id, date) DO UPDATE SET kind = excluded.kind, new_date = excluded.new_date,
               new_start = excluded.new_start, new_end = excluded.new_end, note = excluded.note, updated_at = excluded.updated_at`,
          )
          .bind(id, x.date, x.kind, x.newDate, x.newStart, x.newEnd, x.note, nowIso()),
      ]);
      return json(await adminView(db, id));
    }
    if (section === "uitzonderingen" && validDay(sub) && path.length === 4 && method === "DELETE") {
      await db.prepare("DELETE FROM activity_exceptions WHERE activity_id = ?1 AND date = ?2").bind(id, sub).run();
      return json(await adminView(db, id));
    }
    if (section === "bestand" && isSlot(sub) && path.length === 4 && (method === "POST" || method === "DELETE")) {
      const store = fileStore(env);
      if (!store) return fail(503, "NIET_GECONFIGUREERD", STORAGE_OFF);
      const column = SLOTS[sub];
      const { row } = await load(db, id);
      const previous = fileOf(row?.[column] ?? null);
      let next: StoredFile | null = null;
      if (method === "POST") {
        const flyer = sub === "flyer";
        const allowed: MediaType[] = flyer ? ["application/pdf", "image/jpeg", "image/png", "image/webp"] : ["image/jpeg", "image/png", "image/webp"];
        const part = await readRawBytes(request, allowed, flyer ? FLYER_LIMIT : IMAGE_LIMIT);
        if (part instanceof Response) return part;
        const url = new URL(request.url);
        const width = Number(url.searchParams.get("breedte") ?? 0);
        const height = Number(url.searchParams.get("hoogte") ?? 0);
        if (!flyer && (!Number.isInteger(width) || !Number.isInteger(height) || width < 200 || height < 100 || width > 4000 || height > 4000))
          return fail(400, "VALIDATIE", "De maat van het beeld ontbreekt of klopt niet.");
        const name = (url.searchParams.get("naam") ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 80) || `flyer.${extensionOf(part.type)}`;
        next = {
          key: `activiteiten/${id}/${sub}/${crypto.randomUUID()}.${extensionOf(part.type)}`,
          type: part.type,
          size: part.bytes.byteLength,
          width: flyer ? 0 : width,
          height: flyer ? 0 : height,
          name,
        };
        await store.put(next.key, part.bytes, part.type);
      }
      try {
        await db.batch([
          ensureRow(db, id),
          db.prepare(`UPDATE activities SET ${column} = ?2, updated_at = ?3 WHERE id = ?1`).bind(id, next ? JSON.stringify(next) : null, nowIso()),
        ]);
      } catch (error) {
        if (next) await store.delete(next.key);
        throw error;
      }
      if (previous) await store.delete(previous.key);
      return json(await adminView(db, id));
    }
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missingTable(error)) return fail(503, "NIET_GECONFIGUREERD", MIGRATION_OFF);
    throw error;
  }
}

// Gereden routes (beheer → "Gereden routes"): de opgenomen GPS-route per evenementjaar lezen, de sessies indelen (rondrit, testsessie, uitgesloten),
// routes importeren en het routeplan voor een volgend jaar bewaren en publiceren. Migratie 0014.
// - De oorspronkelijke metingen (gps_track, gps_track_log, gps_live) worden hier alleen GELEZEN, nooit gewijzigd.
// - Alles onder /api/beheer/routes zit achter de beheerlogin (server/beheer.ts controleert sessie en herkomst).
// - Openbaar is alleen een GEPUBLICEERD routeplan (GET /api/route?jaar=, publicRoutePlan hieronder), nooit een gereden route.
// Het rekenwerk (statistieken, opschonen, exports) gebeurt in het beheer zelf (src/route/), niet op de server.
import { isSessionKind, type SessionKind } from "../src/route/analyse.ts";
import type { CompactPoint, RouteImportData, RouteImportSummary, RouteYearData, RouteYearSummary } from "../src/route/api.ts";
import { fingerprintText, MAX_IMPORT_BYTES, parseRouteFile } from "../src/route/formaten.ts";
import { validatePlan, type AdminPlan, type PublicRoutePlan, type RoutePlan } from "../src/route/plan.ts";
import { errorMessage, fail, json, nowIso, sha256Hex, type Env } from "./basis.ts";

const eventOf = (year: number) => `sinterklaas-${year}`;
const yearOf = (eventId: string) => {
  const m = /^sinterklaas-(\d{4})$/.exec(eventId);
  return m ? Number(m[1]) : null;
};
const validYear = (text: string | undefined) => {
  const year = Number(text);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
};
const missing = (error: unknown, table: string) => errorMessage(error).includes(`no such table: ${table}`);
const MIGRATION = "De databasemigratie 0014 (gereden routes) ontbreekt nog.";

// JSON-verzoek met een eigen, ruimere grens dan readJson (20 kB): een import of routeplan is groter.
async function readBody(request: Request, maxBytes: number): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get("Content-Type") ?? "").startsWith("application/json")) return null;
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > maxBytes) return null;
  const text = await request.text();
  if (text.length > maxBytes) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---------- Lezen ----------

async function optional<T>(table: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (missing(error, table)) return fallback;
    throw error;
  }
}

async function overview(db: D1Database): Promise<RouteYearSummary[]> {
  const tracks = await optional(
    "gps_track",
    async () =>
      (
        await db
          .prepare(
            "SELECT event_id, COUNT(*) AS points, COUNT(DISTINCT session_since) AS sessions, MIN(fix_at) AS first, MAX(fix_at) AS last FROM gps_track GROUP BY event_id",
          )
          .all<{ event_id: string; points: number; sessions: number; first: string; last: string }>()
      ).results,
    [],
  );
  const imports = await optional(
    "route_imports",
    async () => (await db.prepare("SELECT year, COUNT(*) AS n FROM route_imports GROUP BY year").all<{ year: number; n: number }>()).results,
    [],
  );
  const plans = await optional(
    "route_plans",
    async () =>
      (await db.prepare("SELECT year, updated_at, published_at FROM route_plans").all<{ year: number; updated_at: string; published_at: string | null }>())
        .results,
    [],
  );
  const years = await optional(
    "event_years",
    async () => (await db.prepare("SELECT year FROM event_years").all<{ year: number }>()).results.map((r) => r.year),
    [] as number[],
  );
  const all = new Set<number>([...years, ...imports.map((i) => i.year), ...plans.map((p) => p.year)]);
  for (const t of tracks) {
    const y = yearOf(t.event_id);
    if (y !== null) all.add(y);
  }
  return [...all]
    .sort((a, b) => b - a)
    .map((year) => {
      const t = tracks.find((r) => r.event_id === eventOf(year));
      const p = plans.find((r) => r.year === year);
      return {
        year,
        eventId: eventOf(year),
        points: t?.points ?? 0,
        sessions: t?.sessions ?? 0,
        first: t?.first ?? null,
        last: t?.last ?? null,
        imports: imports.find((i) => i.year === year)?.n ?? 0,
        plan: p ? { updatedAt: p.updated_at, publishedAt: p.published_at } : null,
      };
    });
}

type TrackRow = {
  session_since: string;
  segment_since: string;
  fix_at: string;
  lat: number;
  lon: number;
  accuracy: number | null;
  speed: number | null;
  course: number | null;
  altitude: number | null;
};

const trackRows = async (db: D1Database, eventId: string) =>
  optional(
    "gps_track",
    async () =>
      (
        await db
          .prepare(
            `SELECT session_since, segment_since, fix_at, lat, lon, accuracy, speed, course, altitude FROM gps_track
             WHERE event_id = ?1 ORDER BY session_since, segment_since, fix_at`,
          )
          .bind(eventId)
          .all<TrackRow>()
      ).results,
    [] as TrackRow[],
  );

type PlanRow = { year: number; data: string; version: number; updated_at: string; published_data: string | null; published_at: string | null };
const toPlan = (r: PlanRow): AdminPlan => ({
  year: r.year,
  plan: JSON.parse(r.data) as RoutePlan,
  version: r.version,
  updatedAt: r.updated_at,
  publishedAt: r.published_at,
  published: r.published_data ? (JSON.parse(r.published_data) as RoutePlan) : null,
});
const loadPlan = (db: D1Database, year: number) =>
  optional(
    "route_plans",
    async () => {
      const row = await db.prepare("SELECT * FROM route_plans WHERE year = ?1").bind(year).first<PlanRow>();
      return row ? toPlan(row) : null;
    },
    null,
  );

type ImportRow = {
  id: number;
  year: number;
  name: string;
  format: "gpx" | "kml" | "geojson";
  points: number;
  segment_count: number;
  timed: number;
  imported_at: string;
  segments?: string;
};
const toImport = (r: ImportRow): RouteImportSummary => ({
  id: r.id,
  year: r.year,
  name: r.name,
  format: r.format,
  points: r.points,
  segments: r.segment_count,
  timed: r.timed === 1,
  importedAt: r.imported_at,
});

async function yearData(db: D1Database, year: number): Promise<RouteYearData> {
  const eventId = eventOf(year);
  const rows = await trackRows(db, eventId);
  const sessions: RouteYearData["sessions"] = [];
  for (const r of rows) {
    let s = sessions[sessions.length - 1];
    if (!s || s.since !== r.session_since) sessions.push((s = { since: r.session_since, segments: [] }));
    let seg = s.segments[s.segments.length - 1];
    if (!seg || seg.since !== r.segment_since) s.segments.push((seg = { since: r.segment_since, points: [] }));
    seg.points.push([Date.parse(r.fix_at), r.lat, r.lon, r.accuracy, r.speed, r.course, r.altitude] satisfies CompactPoint);
  }
  const log = await optional(
    "gps_track_log",
    async () =>
      (
        await db
          .prepare("SELECT session_since, kind, at, until FROM gps_track_log WHERE event_id = ?1 ORDER BY at")
          .bind(eventId)
          .all<{ session_since: string; kind: string; at: string; until: string | null }>()
      ).results.map((r) => ({ session: r.session_since, kind: r.kind, at: r.at, until: r.until })),
    [],
  );
  const flags = await optional(
    "route_session_flags",
    async () =>
      Object.fromEntries(
        (
          await db
            .prepare("SELECT session_since, kind FROM route_session_flags WHERE event_id = ?1")
            .bind(eventId)
            .all<{ session_since: string; kind: SessionKind }>()
        ).results.map((r) => [r.session_since, r.kind]),
      ),
    {} as Record<string, SessionKind>,
  );
  const imports = await optional(
    "route_imports",
    async () =>
      (
        await db
          .prepare("SELECT id, year, name, format, points, segment_count, timed, imported_at FROM route_imports WHERE year = ?1 ORDER BY id")
          .bind(year)
          .all<ImportRow>()
      ).results.map(toImport),
    [],
  );
  return { year, eventId, sessions, log, flags, imports, plan: await loadPlan(db, year), nextPlan: await loadPlan(db, year + 1) };
}

// ---------- Testsessies ----------

async function setFlag(request: Request, db: D1Database, year: number) {
  const body = (await readBody(request, 2_000)) ?? {};
  const session = body.session;
  if (typeof session !== "string" || !session) return fail(400, "VALIDATIE", "Kies een sessie.");
  if (body.kind !== null && !isSessionKind(body.kind)) return fail(400, "VALIDATIE", "Kies werkelijke rondrit, testsessie of uitgesloten van statistieken.");
  const eventId = eventOf(year);
  const exists = await db.prepare("SELECT 1 AS ok FROM gps_track WHERE event_id = ?1 AND session_since = ?2 LIMIT 1").bind(eventId, session).first();
  if (!exists) return fail(404, "NIET_GEVONDEN", "Onbekende sessie.");
  if (body.kind === null)
    await db.prepare("DELETE FROM route_session_flags WHERE event_id = ?1 AND session_since = ?2").bind(eventId, session).run();
  else
    await db
      .prepare(
        `INSERT INTO route_session_flags (event_id, session_since, kind, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (event_id, session_since) DO UPDATE SET kind = excluded.kind, updated_at = excluded.updated_at`,
      )
      .bind(eventId, session, body.kind, nowIso())
      .run();
  return json(await yearData(db, year));
}

// ---------- Import ----------

// D1 bewaart hooguit 2 MB per waarde; de punten van een import blijven daar ruim onder.
const MAX_STORED = 1_900_000;

async function importRoute(request: Request, db: D1Database, year: number) {
  const body = await readBody(request, MAX_IMPORT_BYTES + 10_000);
  if (!body) return fail(400, "VALIDATIE", "Het bestand is te groot of onleesbaar (hooguit 5 MB).");
  const content = typeof body.content === "string" ? body.content : "";
  const fileName = typeof body.name === "string" ? body.name.replace(/[\u0000-\u001f]/g, "").slice(0, 120) : "";
  const parsed = parseRouteFile(content, fileName);
  if (typeof parsed === "string") return fail(400, "VALIDATIE", parsed);
  const all = parsed.segments.flat();
  const fingerprint = await sha256Hex(fingerprintText(all));
  // Dezelfde route als een opname (bv. de eigen GPX-export opnieuw ingelezen)? Dan niet nog eens als import.
  const rows = await trackRows(db, eventOf(year));
  if (rows.length) {
    const recorded = await sha256Hex(fingerprintText(rows.map((r) => ({ lat: r.lat, lon: r.lon, t: Date.parse(r.fix_at) }))));
    if (recorded === fingerprint)
      return fail(409, "DUBBEL", `Dit bestand is de opgenomen GPS-route van ${year}; die staat al in het beheer.`);
  }
  const existing = await db.prepare("SELECT year, name FROM route_imports WHERE fingerprint = ?1").bind(fingerprint).first<{ year: number; name: string }>();
  if (existing) return fail(409, "DUBBEL", `Deze route is al geïmporteerd (${existing.name}, ${existing.year}).`);
  const data = JSON.stringify(
    parsed.segments.map((s) => s.map((p) => [p.lat, p.lon, p.t, p.ele === null ? null : Math.round(p.ele * 10) / 10])),
  );
  if (data.length > MAX_STORED) return fail(400, "VALIDATIE", "Het bestand bevat te veel punten om te bewaren.");
  const name = (fileName || parsed.name || `Import ${parsed.format.toUpperCase()}`).trim();
  try {
    await db
      .prepare(
        `INSERT INTO route_imports (year, name, format, fingerprint, points, segment_count, timed, segments, imported_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .bind(year, name, parsed.format, fingerprint, parsed.points, parsed.segments.length, parsed.timed ? 1 : 0, data, nowIso())
      .run();
  } catch (error) {
    // Twee gelijktijdige imports van hetzelfde bestand: de UNIQUE-regel houdt de tweede tegen.
    if (errorMessage(error).includes("UNIQUE")) return fail(409, "DUBBEL", "Deze route is al geïmporteerd.");
    throw error;
  }
  return json(await yearData(db, year), 201);
}

async function importData(db: D1Database, id: number) {
  const row = await db.prepare("SELECT * FROM route_imports WHERE id = ?1").bind(id).first<ImportRow>();
  if (!row) return fail(404, "NIET_GEVONDEN", "Onbekende import.");
  return json({ ...toImport(row), data: JSON.parse(row.segments!) } satisfies RouteImportData);
}

// ---------- Routeplan ----------

const MAX_PLAN_BYTES = 600_000;

async function planAction(request: Request, db: D1Database, year: number) {
  const body = await readBody(request, MAX_PLAN_BYTES);
  if (!body) return fail(400, "VALIDATIE", "Ongeldig of te groot verzoek.");
  const now = nowIso();
  const current = await loadPlan(db, year);
  const sameVersion = () => typeof body.version === "number" && current?.version === body.version;
  if (body.action === "create" || body.action === "save") {
    const plan = validatePlan(body.plan);
    if (typeof plan === "string") return fail(400, "VALIDATIE", plan);
    const data = JSON.stringify(plan);
    if (body.action === "create") {
      if (current && body.replace !== true)
        return fail(409, "DUBBEL", `Er bestaat al een routeconcept voor ${year}. Bevestig om het concept te vervangen.`);
      if (current)
        await db.prepare("UPDATE route_plans SET data = ?1, version = version + 1, updated_at = ?2 WHERE year = ?3").bind(data, now, year).run();
      else
        await db
          .prepare("INSERT INTO route_plans (year, data, version, created_at, updated_at) VALUES (?1, ?2, 1, ?3, ?3)")
          .bind(year, data, now)
          .run();
    } else {
      if (!current) return fail(404, "NIET_GEVONDEN", `Er is nog geen routeconcept voor ${year}.`);
      const result = await db
        .prepare("UPDATE route_plans SET data = ?1, version = version + 1, updated_at = ?2 WHERE year = ?3 AND version = ?4")
        .bind(data, now, year, body.version)
        .run();
      if (!result.meta?.changes)
        return fail(409, "VERBODEN", "Het concept werd intussen elders gewijzigd. Laad het opnieuw voor u verder werkt.");
    }
    return json(await loadPlan(db, year));
  }
  if (body.action === "publish") {
    if (body.confirm !== "PUBLICEREN") return fail(400, "VALIDATIE", "Bevestig de publicatie.");
    if (!current) return fail(404, "NIET_GEVONDEN", `Er is nog geen routeconcept voor ${year}.`);
    if (!sameVersion()) return fail(409, "VERBODEN", "Het concept werd intussen gewijzigd. Bekijk het opnieuw voor u publiceert.");
    const published = await db
      .prepare("UPDATE route_plans SET published_data = data, published_at = ?1 WHERE year = ?2 AND version = ?3")
      .bind(now, year, body.version)
      .run();
    // Intussen gewijzigd (andere versie): niets gepubliceerd, dus geen 200.
    if (!published.meta.changes)
      return fail(409, "VERBODEN", "Het concept werd intussen gewijzigd. Bekijk het opnieuw voor u publiceert.");
    return json(await loadPlan(db, year));
  }
  if (body.action === "unpublish") {
    if (!current) return fail(404, "NIET_GEVONDEN", `Er is nog geen routeconcept voor ${year}.`);
    await db.prepare("UPDATE route_plans SET published_data = NULL, published_at = NULL WHERE year = ?1").bind(year).run();
    return json(await loadPlan(db, year));
  }
  return fail(400, "VALIDATIE", "Onbekende actie.");
}

// ---------- Router ----------

// path = ["routes", …]: GET routes · GET routes/<jaar> · POST routes/<jaar>/sessies · POST routes/<jaar>/import ·
// GET routes/import/<id> · GET/POST routes/<jaar>/plan
export async function handleRoutesAdmin(request: Request, db: D1Database, path: string[]) {
  const [, key, action] = path;
  const method = request.method;
  try {
    if (!key && method === "GET") return json(await overview(db));
    if (key === "import" && action && method === "GET" && path.length === 3) {
      const id = Number(action);
      return Number.isInteger(id) && id > 0 ? await importData(db, id) : fail(404, "NIET_GEVONDEN", "Onbekende import.");
    }
    const year = validYear(key);
    if (year === null || path.length > 3) return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
    if (!action && method === "GET") return json(await yearData(db, year));
    if (action === "sessies" && method === "POST") return await setFlag(request, db, year);
    if (action === "import" && method === "POST") return await importRoute(request, db, year);
    if (action === "plan" && method === "GET") return json(await loadPlan(db, year));
    if (action === "plan" && method === "POST") return await planAction(request, db, year);
    return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
  } catch (error) {
    if (missing(error, "route_")) return fail(503, "NIET_GECONFIGUREERD", MIGRATION);
    throw error;
  }
}

// Openbaar: het gepubliceerde routeplan van een jaar, of null (dan toont de website de vaste kaart, route-kaart.json).
export async function publicRoutePlan(request: Request, env: Env) {
  const year = validYear(new URL(request.url).searchParams.get("jaar") ?? undefined);
  if (year === null) return fail(400, "VALIDATIE", "Ongeldig jaar.");
  let plan: RoutePlan | null = null;
  if (env.DB) {
    const row = await optional(
      "route_plans",
      () => env.DB!.prepare("SELECT published_data FROM route_plans WHERE year = ?1").bind(year).first<{ published_data: string | null }>(),
      null,
    );
    plan = row?.published_data ? (JSON.parse(row.published_data) as RoutePlan) : null;
  }
  return json({ year, plan } satisfies PublicRoutePlan);
}

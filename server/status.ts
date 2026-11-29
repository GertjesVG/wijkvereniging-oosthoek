// Beheer › Instellingen: opslaggebruik en technische verbindingsstatus (GET /api/beheer/status/{opslag,verbinding}).
// Alleen lezen, alleen aantallen en ja/nee: nooit een geheim, sleutel of persoonsgegeven.
// Opslaggebruik = de som van de bestandsgroottes die bij elke upload in D1 bewaard worden. Workers KV zelf telt niet
// zonder "list"-bewerkingen (gratis: 1.000 per dag); die gebruiken we hier bewust niet.
import { errorMessage, json, type Env } from "./basis.ts";
import type { StoreEnv } from "./opslag.ts";

export const KV_FREE_BYTES = 1024 * 1024 * 1024; // 1 GB opslag op het gratis Workers-plan (developers.cloudflare.com/kv/platform/pricing)

type StatusEnv = Env & StoreEnv & { MAIL_API_TOKEN?: string; GPS_DEVICE_TOKEN?: string; TURNSTILE_SECRET?: string };

async function sum(db: D1Database, sql: string): Promise<{ files: number; bytes: number } | null> {
  try {
    const row = await db.prepare(sql).first<{ files: number | null; bytes: number | null }>();
    return { files: row?.files ?? 0, bytes: row?.bytes ?? 0 };
  } catch (error) {
    if (errorMessage(error).includes("no such table")) return null;
    throw error;
  }
}

export type StorageGroup = { key: string; label: string; files: number; bytes: number } | { key: string; label: string; files: null; bytes: null };
export type StorageAnswer = {
  kv: boolean;
  limit: number;
  total: number;
  groups: StorageGroup[];
  gallery: { year: number; artworks: number; sources: number; sourceBytes: number; publicBytes: number }[];
};

async function storage(env: StatusEnv): Promise<StorageAnswer> {
  const db = env.DB!;
  const parts: [string, string, string][] = [
    ["galerij-scans", "Kleurplatengalerij: oorspronkelijke scans",
      "SELECT COUNT(*) AS files, SUM(size) AS bytes FROM (SELECT source_key, MAX(source_size) AS size FROM gallery_artworks WHERE source_key IS NOT NULL GROUP BY source_key)"],
    ["galerij-beelden", "Kleurplatengalerij: openbare versies", "SELECT COUNT(*) AS files, SUM(image_size) AS bytes FROM gallery_artworks"],
    ["galerij-miniaturen", "Kleurplatengalerij: miniaturen", "SELECT COUNT(*) AS files, SUM(thumb_size) AS bytes FROM gallery_artworks"],
    ["kleurplaten", "Kleurwedstrijd: blanco kleurplaten (origineel + A4-pdf)",
      "SELECT COUNT(*) AS files, SUM(original_size + CASE WHEN a4_key <> original_key THEN a4_size ELSE 0 END) AS bytes FROM media_colourings"],
    ["beelden", "Websiteafbeeldingen", "SELECT COUNT(*) AS files, SUM(file_size) AS bytes FROM media_images"],
    ["nieuwsbrief", "Nieuwsbriefafbeeldingen (origineel + mailversie)", "SELECT COUNT(*) AS files, SUM(original_bytes + mail_bytes) AS bytes FROM comm_images"],
    ["activiteiten", "Vaste activiteiten: eigen beelden en flyer",
      `SELECT COUNT(f) AS files, SUM(json_extract(f, '$.size')) AS bytes FROM
         (SELECT page_image AS f FROM activities UNION ALL SELECT tile_image FROM activities UNION ALL SELECT flyer FROM activities) WHERE f IS NOT NULL`],
  ];
  const groups: StorageGroup[] = [];
  for (const [key, label, sql] of parts) {
    const found = await sum(db, sql);
    groups.push(found ? { key, label, ...found } : { key, label, files: null, bytes: null });
  }
  let gallery: StorageAnswer["gallery"] = [];
  try {
    const { results } = await db
      .prepare(
        `SELECT year, COUNT(*) AS artworks, SUM(image_size + thumb_size) AS publicBytes,
           (SELECT COUNT(*) FROM (SELECT DISTINCT source_key FROM gallery_artworks s WHERE s.year = g.year AND s.source_key IS NOT NULL)) AS sources,
           (SELECT IFNULL(SUM(size), 0) FROM (SELECT MAX(source_size) AS size FROM gallery_artworks s WHERE s.year = g.year AND s.source_key IS NOT NULL GROUP BY source_key)) AS sourceBytes
         FROM gallery_artworks g GROUP BY year ORDER BY year DESC`,
      )
      .all<StorageAnswer["gallery"][number]>();
    gallery = results;
  } catch (error) {
    if (!errorMessage(error).includes("no such table")) throw error;
  }
  const total = groups.reduce((n, g) => n + (g.bytes ?? 0), 0);
  return { kv: Boolean(env.MEDIA), limit: KV_FREE_BYTES, total, groups, gallery };
}

export type ConnectionAnswer = {
  database: boolean;
  migrations: { name: string; applied: boolean }[] | null;
  storage: boolean;
  mailScript: { configured: boolean; lastContact: string | null };
  gpsDevice: boolean;
  turnstile: boolean;
};

// Migraties die de nieuwe onderdelen nodig hebben, met een tabel die ze aanmaken.
const NEEDED: [string, string][] = [
  ["0013 evenementfasen", "event_years"],
  ["0014 gereden routes", "route_plans"],
  ["0015 kleurplaat en afbeeldingen", "media_colourings"],
  ["0016 jaarbeheer", "site_texts_year"],
  ["0017 evenementencommunicatie", "comm_newsletters"],
  ["0018 bewaren en wissen", "erase_log"],
  ["0019 kleurplatengalerij", "gallery_artworks"],
  ["0020 garageverkoop en beheeraccounts", "garage_events"],
  ["0021 garageverkoopcommunicatie", "comm_garage"],
  ["0022 vaste activiteiten", "activities"],
];

async function connection(env: StatusEnv): Promise<ConnectionAnswer> {
  const db = env.DB!;
  let database = true;
  let tables = new Set<string>();
  try {
    const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
    tables = new Set(results.map((r) => r.name));
  } catch {
    database = false;
  }
  let lastContact: string | null = null;
  if (tables.has("comm_settings")) {
    const row = await db.prepare("SELECT value FROM comm_settings WHERE key = 'script_contact'").first<{ value: string }>();
    lastContact = row?.value ?? null;
  }
  return {
    database,
    migrations: database ? NEEDED.map(([name, table]) => ({ name, applied: tables.has(table) })) : null,
    storage: Boolean(env.MEDIA),
    mailScript: { configured: Boolean(env.MAIL_API_TOKEN && env.MAIL_API_TOKEN.length >= 32), lastContact },
    gpsDevice: Boolean(env.GPS_DEVICE_TOKEN),
    turnstile: Boolean(env.TURNSTILE_SECRET),
  };
}

// Sessie en herkomst controleert server/beheer.ts al vóór deze aanroep.
export async function handleStatusAdmin(request: Request, env: StatusEnv, path: string[]) {
  const [, key, ...rest] = path;
  if (request.method !== "GET" || rest.length) return json({ error: "NIET_GEVONDEN", message: "Onbekende beheeropdracht." }, 404);
  if (key === "opslag") return json(await storage(env));
  if (key === "verbinding") return json(await connection(env));
  return json({ error: "NIET_GEVONDEN", message: "Onbekende beheeropdracht." }, 404);
}

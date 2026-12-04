// Verzendverbinding per wijkvereniging (migratie 0024, opdracht 04-12-2026 C5). Geen tweede mailsysteem: elke wijk
// draait dezelfde code van mail/apps-script.js in haar EIGEN Google-account en haalt bij dezelfde wachtrij uitsluitend
// haar eigen berichten op (server/communicatie.ts).
//
// Wie roept aan?
// - Bearer = het Cloudflare-geheim MAIL_API_TOKEN → de centrale verbinding "oosthoek" (het bestaande script van
//   vzwoosthoek@gmail.com): Sinterklaas, uitnodigingen, alle niet-garagemails en de garagemails van Oosthoek.
// - Een andere Bearer-sleutel → SHA-256 tijdsconstant vergelijken met mail_connections.token_hash → die wijk. De sleutel
//   zelf staat nergens: het beheer toont ze één keer (koppelsleutel), daarna bestaat alleen de hash.
// - Anders 403 (of 503 als er helemaal geen verbinding ingesteld is), zoals vroeger.
// Zonder migratie 0024 bestaat alleen de centrale verbinding: alles werkt dan zoals vroeger.
import { bearerMatches, errorMessage, fail, nowIso, sameText, sha256Hex, type Env } from "./basis.ts";
import { connectionState, type ConnectionState } from "../src/communicatie/verbinding.ts";

export const CENTRAL = "oosthoek";

export type ConnectionRow = {
  association_id: string;
  token_hash: string | null;
  token_created_at: string | null;
  token_created_by: number | null;
  sending: number;
  auto_receipt: number;
  auto_approval: number;
  signature: string | null;
  account_email: string | null;
  last_contact_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  quota_remaining: number | null;
  quota_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Connections = Map<string, ConnectionRow>;

export const noConnectionTable = (error: unknown) => /no such (table: mail_connections|column: (sender|registration_id))|comm_garage_approvals/.test(errorMessage(error));

// Alle verbindingen; null = migratie 0024 ontbreekt (dan alles centraal, zoals vroeger).
export async function loadConnections(db: D1Database): Promise<Connections | null> {
  try {
    const { results } = await db.prepare("SELECT * FROM mail_connections").all<ConnectionRow>();
    return new Map(results.map((r) => [r.association_id, r]));
  } catch (error) {
    if (noConnectionTable(error)) return null;
    throw error;
  }
}

export type ScriptCaller = { sender: string; central: boolean };

const centralConfigured = (env: Env) => Boolean(env.MAIL_API_TOKEN && env.MAIL_API_TOKEN.length >= 32);

// Gemeenschappelijke toegangscontrole van alle script-endpoints (functions/api/mail/**).
export async function scriptCaller(request: Request, env: Env): Promise<ScriptCaller | Response> {
  if (!env.DB) return fail(503, "NIET_GECONFIGUREERD", "Mailkoppeling niet ingesteld.");
  if (centralConfigured(env) && (await bearerMatches(request, env.MAIL_API_TOKEN!))) return { sender: CENTRAL, central: true };
  const header = request.headers.get("Authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (given.length >= 32) {
    const connections = await loadConnections(env.DB);
    const hash = await sha256Hex(given);
    let found: string | null = null;
    // Alle sleutels vergelijken (het zijn er een handvol), zonder vroegtijdig te stoppen.
    for (const c of connections?.values() ?? [])
      if (c.association_id !== CENTRAL && c.token_hash && sameText(hash, c.token_hash)) found = c.association_id;
    if (found) return { sender: found, central: false };
  }
  if (!centralConfigured(env)) return fail(503, "NIET_GECONFIGUREERD", "Mailkoppeling niet ingesteld.");
  return fail(403, "VERBODEN", "Verzoek geweigerd.");
}

// Wat het script bij het ophalen of terugmelden over zichzelf meldt (beide optioneel: het huidige Oosthoek-script stuurt
// ze niet mee). Alleen een getal en een e-mailadres; al de rest wordt genegeerd.
export type ScriptInfo = { quota: number | null; account: string | null };
export function scriptInfo(body: Record<string, unknown> | null): ScriptInfo {
  const q = body?.quota;
  const a = body?.account;
  return {
    quota: typeof q === "number" && Number.isInteger(q) && q >= 0 && q <= 100_000 ? q : null,
    account: typeof a === "string" && a.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(a) ? a.toLowerCase() : null,
  };
}

// Laatste contact (en quotum, account) per verbinding. De centrale verbinding houdt ook comm_settings.script_contact bij
// (Instellingen › Opslag en verbindingen, server/status.ts).
export async function recordContact(db: D1Database, caller: ScriptCaller, info: ScriptInfo, connections: Connections | null) {
  const now = nowIso();
  if (caller.central)
    await db
      .prepare(
        "INSERT INTO comm_settings (key, value, updated_at) VALUES ('script_contact', ?1, ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .bind(now)
      .run();
  if (!connections) return;
  await db
    .prepare(
      `INSERT INTO mail_connections (association_id, last_contact_at, quota_remaining, quota_at, account_email, created_at, updated_at)
       SELECT ?1, ?2, ?3, CASE WHEN ?3 IS NULL THEN NULL ELSE ?2 END, ?4, ?2, ?2 WHERE EXISTS (SELECT 1 FROM associations WHERE id = ?1)
       ON CONFLICT (association_id) DO UPDATE SET last_contact_at = excluded.last_contact_at,
         quota_remaining = COALESCE(excluded.quota_remaining, mail_connections.quota_remaining),
         quota_at = COALESCE(excluded.quota_at, mail_connections.quota_at),
         account_email = COALESCE(excluded.account_email, mail_connections.account_email), updated_at = excluded.updated_at`,
    )
    .bind(caller.sender, now, info.quota, info.account)
    .run();
}

// Na een terugmelding: laatste geslaagde verzending, of (als ALLES in die terugmelding mislukte) de laatste fout.
export async function recordResults(db: D1Database, sender: string, ok: number, failed: number, error: string | null, info: ScriptInfo) {
  const now = nowIso();
  try {
    await db
      .prepare(
        `UPDATE mail_connections SET
           last_success_at = CASE WHEN ?2 > 0 THEN ?4 ELSE last_success_at END,
           last_error = CASE WHEN ?2 > 0 THEN NULL WHEN ?3 > 0 THEN ?5 ELSE last_error END,
           quota_remaining = COALESCE(?6, quota_remaining), quota_at = CASE WHEN ?6 IS NULL THEN quota_at ELSE ?4 END,
           account_email = COALESCE(?7, account_email), updated_at = ?4
         WHERE association_id = ?1`,
      )
      .bind(sender, ok, failed, now, error ? error.slice(0, 300) : null, info.quota, info.account)
      .run();
  } catch (error) {
    if (!noConnectionTable(error)) throw error;
  }
}

// De toestand van een verbinding. Oosthoek heeft een "sleutel" als het Cloudflare-geheim ingesteld is.
export function stateOf(env: Env, id: string, row: ConnectionRow | undefined, now = Date.now()): ConnectionState {
  const keySet = id === CENTRAL ? centralConfigured(env) : Boolean(row?.token_hash);
  return connectionState({ keySet, lastContactAt: row?.last_contact_at ?? null, lastError: row?.last_error ?? null }, now);
}

export const keySetOf = (env: Env, id: string, row: ConnectionRow | undefined) => (id === CENTRAL ? centralConfigured(env) : Boolean(row?.token_hash));

// Een nieuwe koppelsleutel: 30 willekeurige bytes = 40 tekens (A-Z, a-z, 0-9, - en _). Alleen de hash wordt bewaard.
export function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(30));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

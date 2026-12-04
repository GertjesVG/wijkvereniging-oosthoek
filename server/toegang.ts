// Toegang tot /api/beheer: het verenigingswachtwoord (ADMIN_PASSWORD) en persoonlijke accounts met een rol
// (migratie 0020, ontwerp §1). Alleen wisbare TypeScript (Node-tests draaien dit rechtstreeks).
//
// Sessiecookie (naam oosthoek_beheer, Path /api/beheer, HttpOnly, Secure, SameSite=Strict, 8 uur), ondertekend met HMAC
// (sleutel afgeleid van ADMIN_PASSWORD; een nieuw wachtwoord maakt alle sessies ongeldig):
//   - verenigingswachtwoord: "<vervaltijd>.<handtekening>" (ongewijzigd);
//   - persoonlijk account:   "u.<id>.<session_version>.<vervaltijd>.<handtekening>".
// Elke aanvraag leest het account opnieuw: gedeactiveerd of session_version verhoogd ⇒ meteen niet meer aangemeld.
// Het verenigingswachtwoord werkt zolang admin_settings.legacy_login niet op '0' staat.
//
// Wachtwoorden kiest niemand zelf: het systeem maakt er een van 20 willekeurige tekens (> 100 bits). Daarom volstaat
// een gezouten SHA-256 (geen PBKDF2: het gratis plan geeft 10 ms CPU per aanvraag). Activatiecodes: 12 tekens
// (± 60 bits), 72 uur geldig, één keer bruikbaar; alleen hun SHA-256 staat in de database.
import type { ActivationResult, AdminMe, AdminRights, AdminRole, AdminUser, AdminUsersOverview, AuditEntry, InviteMailStatus, InviteResult } from "../src/garage/api.ts";
import { ROLES, type Actor } from "../src/garage/regels.ts";
import { connectionOf, errorMessage, fail, json, nowIso, readJson, sameText, sha256Hex, type Env } from "./basis.ts";
import { mailColumnsMissing, sealCode } from "./uitnodiging.ts";
import { cleanEmail, cleanText } from "./validatie.ts";

export const COOKIE = "oosthoek_beheer";
export const SESSION_SECONDS = 8 * 3600;
const WINDOW_MS = 15 * 60_000;
// Per internetaansluiting; geen grens over iedereen samen, anders kan een buitenstaander het beheer blokkeren.
const MAX_ATTEMPTS_PER_CLIENT = 10;
export const INVITE_HOURS = 72;
const encoder = new TextEncoder();

// Zonder 0/O/1/I (en l): makkelijk over te typen.
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export const CODE_LENGTH = 12;
export const PASSWORD_LENGTH = 20;

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

async function sign(env: Env, payload: string) {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(`oosthoek-beheer-sessie\n${env.ADMIN_PASSWORD}`));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
}

// Sessie met het verenigingswachtwoord (zelfde vorm als vroeger).
export async function createSession(env: Env, nowMs = Date.now()) {
  const expires = Math.floor(nowMs / 1000) + SESSION_SECONDS;
  return `${expires}.${await sign(env, `beheer.${expires}`)}`;
}

// Sessie van een persoonlijk account.
export async function createUserSession(env: Env, id: number, version: number, nowMs = Date.now()) {
  const expires = Math.floor(nowMs / 1000) + SESSION_SECONDS;
  return `u.${id}.${version}.${expires}.${await sign(env, `beheer.u.${id}.${version}.${expires}`)}`;
}

export const sessionCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/api/beheer; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

type Session = { kind: "legacy" } | { kind: "user"; id: number; version: number };

const positive = (text: string | undefined) => (/^\d{1,12}$/.test(text ?? "") ? Number(text) : Number.NaN);

// Controleert handtekening en vervaltijd; zegt nog niets over het account (zie actorFromCookie).
export async function readSession(env: Env, cookieHeader: string | null, nowMs = Date.now()): Promise<Session | null> {
  if (!env.ADMIN_PASSWORD) return null;
  const value = cookieHeader
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const parts = (value ?? "").split(".");
  if (parts.length === 2) {
    const [expiresText, signed] = parts;
    const expires = Number(expiresText);
    if (!signed || !Number.isInteger(expires) || expires * 1000 <= nowMs) return null;
    return sameText(signed, await sign(env, `beheer.${expires}`)) ? { kind: "legacy" } : null;
  }
  if (parts.length === 5 && parts[0] === "u") {
    const [, idText, versionText, expiresText, signed] = parts;
    const id = positive(idText);
    const version = positive(versionText);
    const expires = positive(expiresText);
    if (!signed || !Number.isInteger(id) || !Number.isInteger(version) || !Number.isInteger(expires) || expires * 1000 <= nowMs)
      return null;
    return sameText(signed, await sign(env, `beheer.u.${id}.${version}.${expires}`)) ? { kind: "user", id, version } : null;
  }
  return null;
}

const missingTable = (error: unknown) => errorMessage(error).includes("no such table");

// Staat het verenigingswachtwoord aan? Zonder database of zonder migratie 0020: ja (zoals vroeger).
export async function legacyLoginOn(db: D1Database | undefined) {
  if (!db) return true;
  try {
    const row = await db.prepare("SELECT value FROM admin_settings WHERE key = 'legacy_login'").first<{ value: string }>();
    return row?.value !== "0";
  } catch (error) {
    if (missingTable(error)) return true;
    throw error;
  }
}

type UserRow = {
  id: number;
  name: string;
  email: string;
  association_id: string | null;
  association_name?: string | null;
  role: AdminRole;
  rights: string;
  secret_salt: string | null;
  secret_hash: string | null;
  session_version: number;
  active: number;
  created_at: string;
  activated_at: string | null;
  last_login_at: string | null;
  deactivated_at: string | null;
  invite_expires_at?: string | null;
  mail_status?: InviteMailStatus | null;
  mail_created_at?: string | null;
  mail_at?: string | null;
  mail_error?: string | null;
};

export function parseRights(text: string | null | undefined): AdminRights {
  try {
    return cleanRights(JSON.parse(text ?? "{}")) ?? {};
  } catch {
    return {};
  }
}

// Alleen de gekende rechten; events = lijst "garageverkoop-<jaar>" (leeg = geen jaar; alle jaren alleen met alle_jaren).
// null = ongeldig.
export function cleanRights(value: unknown): AdminRights | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const rights: AdminRights = {};
  for (const flag of ["alle_wijken_lezen", "alle_wijken_exporteren", "gezamenlijke_communicatie", "alle_jaren"] as const) {
    if (v[flag] === undefined) continue;
    if (typeof v[flag] !== "boolean") return null;
    if (v[flag]) rights[flag] = true;
  }
  if (v.events !== undefined) {
    if (!Array.isArray(v.events) || v.events.length > 20 || !v.events.every((e) => typeof e === "string" && /^garageverkoop-\d{4}$/.test(e)))
      return null;
    if (v.events.length) rights.events = [...new Set(v.events as string[])];
  }
  return rights;
}

const LEGACY_ACTOR: Actor = {
  id: null,
  name: "Verenigingswachtwoord",
  email: null,
  role: "hoofdbeheerder",
  associationId: null,
  associationName: null,
  rights: {},
  legacy: true,
};

const USER_SQL = `SELECT u.*, a.name AS association_name FROM admin_users u LEFT JOIN associations a ON a.id = u.association_id
  WHERE u.id = ?1`;

// Wie is aangemeld? null = niemand (of een sessie die niet meer geldt).
export async function actorFromCookie(env: Env, cookieHeader: string | null, nowMs = Date.now()): Promise<Actor | null> {
  const session = await readSession(env, cookieHeader, nowMs);
  if (!session) return null;
  if (session.kind === "legacy") return (await legacyLoginOn(env.DB)) ? LEGACY_ACTOR : null;
  if (!env.DB) return null;
  let row: UserRow | null;
  try {
    row = await env.DB.prepare(USER_SQL).bind(session.id).first<UserRow>();
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  if (!row || row.active !== 1 || !row.secret_hash || row.session_version !== session.version) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    associationId: row.association_id,
    associationName: row.association_name ?? null,
    rights: parseRights(row.rights),
    legacy: false,
  };
}

export const actorOf = (request: Request, env: Env) => actorFromCookie(env, request.headers.get("Cookie"));

// ---------- Willekeurige codes en wachtwoorden ----------

// Gelijk verdeeld over het alfabet: bytes boven het laatste volle veelvoud worden overgeslagen.
export function randomText(alphabet: string, length: number) {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

export const newPassword = () => randomText(PASSWORD_ALPHABET, PASSWORD_LENGTH);
export const newCode = () => randomText(CODE_ALPHABET, CODE_LENGTH);
// "abcd-efgh jklm" → "ABCDEFGHJKLM": streepjes, spaties en kleine letters mogen bij het overtypen.
export const cleanCode = (value: unknown) => (typeof value === "string" ? value.toUpperCase().replace(/[^A-Z0-9]/g, "") : "");
export const formatCode = (code: string) => code.match(/.{1,4}/g)!.join("-");
export const codeHash = (code: string) => sha256Hex(`beheer-activatie\n${code}`);
export const passwordHash = (salt: string, password: string) => sha256Hex(`beheer-wachtwoord\n${salt}\n${password}`);
export const newSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function passwordMatches(salt: string | null, hash: string | null, given: string) {
  if (!salt || !hash || !given) return false;
  return sameText(await passwordHash(salt, given), hash);
}

// ---------- Logboek (zonder persoonsgegevens van deelnemers) ----------

export const auditStatement = (
  db: D1Database,
  actor: Actor | null,
  action: string,
  target: string | null = null,
  eventId: string | null = null,
  associationId: string | null = null,
) =>
  db
    .prepare("INSERT INTO admin_audit (at, user_id, action, target, event_id, association_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(nowIso(), actor?.id ?? null, action, target, eventId, associationId);

type AuditRow = { id: number; at: string; user_id: number | null; user_name: string | null; action: string; target: string | null; event_id: string | null; association_id: string | null };

export const toAudit = (r: AuditRow): AuditEntry => ({
  id: r.id,
  at: r.at,
  userId: r.user_id,
  userName: r.user_name,
  action: r.action,
  target: r.target,
  eventId: r.event_id,
  associationId: r.association_id,
});

export const AUDIT_SQL = `SELECT l.id, l.at, l.user_id, u.name AS user_name, l.action, l.target, l.event_id, l.association_id
  FROM admin_audit l LEFT JOIN admin_users u ON u.id = l.user_id`;

// ---------- Aanmelden en activeren ----------

// Eerst de poging noteren en dan pas tellen: zo krijgt ook een salvo gelijktijdige pogingen er samen hooguit 10.
async function tooManyAttempts(db: D1Database, request: Request, purpose: string) {
  const client = (await sha256Hex(`${purpose}\n${connectionOf(request.headers.get("CF-Connecting-IP"))}`)).slice(0, 32);
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE attempted_at < ?1").bind(nowIso(-WINDOW_MS)),
    db.prepare("INSERT INTO login_attempts (client_key, attempted_at) VALUES (?1, ?2)").bind(client, nowIso()),
  ]);
  const tally = await db.prepare("SELECT COUNT(*) AS mine FROM login_attempts WHERE client_key = ?1").bind(client).first<{ mine: number }>();
  return { client, blocked: (tally?.mine ?? 0) > MAX_ATTEMPTS_PER_CLIENT };
}

// Aanmelden: { password } = verenigingswachtwoord (zolang legacy_login aan staat), { email, password } = persoonlijk account.
export async function login(request: Request, env: Env) {
  const db = env.DB!;
  const body = await readJson(request);
  const { client, blocked } = await tooManyAttempts(db, request, "beheer-login");
  if (blocked) return fail(429, "TE_VEEL_POGINGEN", "Te veel mislukte pogingen. Probeer het over een kwartier opnieuw.");
  const given = typeof body?.password === "string" ? body.password : "";
  const email = typeof body?.email === "string" && body.email.trim() ? body.email.trim() : null;
  let value: string | null = null;
  if (email === null) {
    const match = given.length > 0 && sameText(await sha256Hex(given), await sha256Hex(env.ADMIN_PASSWORD!));
    if (match && (await legacyLoginOn(db))) value = await createSession(env);
  } else {
    let row: UserRow | null = null;
    try {
      row = await db.prepare("SELECT * FROM admin_users WHERE email = ?1 COLLATE NOCASE").bind(email).first<UserRow>();
    } catch (error) {
      if (!missingTable(error)) throw error;
    }
    if (row && row.active === 1 && (await passwordMatches(row.secret_salt, row.secret_hash, given))) {
      value = await createUserSession(env, row.id, row.session_version);
      const actor = { ...LEGACY_ACTOR, id: row.id, legacy: false };
      await db.batch([
        db.prepare("UPDATE admin_users SET last_login_at = ?2 WHERE id = ?1").bind(row.id, nowIso()),
        auditStatement(db, actor, "aanmelden", `gebruiker ${row.id}`),
      ]);
    }
  }
  if (!value) return fail(401, "NIET_INGELOGD", email === null ? "Onjuist wachtwoord." : "Onjuist e-mailadres of wachtwoord.");
  await db.prepare("DELETE FROM login_attempts WHERE client_key = ?1").bind(client).run();
  return json(null, 204, { "Set-Cookie": sessionCookie(value, SESSION_SECONDS) });
}

// Activeren met de code uit de uitnodiging: het systeem maakt het persoonlijke wachtwoord en toont het één keer.
// De code is daarna opgebruikt; een vervallen, gebruikte of vervangen code werkt niet. Ook meteen aangemeld.
export async function activate(request: Request, env: Env) {
  const db = env.DB!;
  const body = await readJson(request);
  const { client, blocked } = await tooManyAttempts(db, request, "beheer-activeren");
  if (blocked) return fail(429, "TE_VEEL_POGINGEN", "Te veel mislukte pogingen. Probeer het over een kwartier opnieuw.");
  const code = cleanCode(body?.code);
  const invalid = () => fail(400, "VALIDATIE", "Deze activatiecode is ongeldig, al gebruikt of vervallen. Vraag een nieuwe uitnodiging.");
  if (code.length !== CODE_LENGTH) return invalid();
  const now = nowIso();
  const invite = await db
    .prepare(
      `SELECT i.id, i.user_id FROM admin_invites i JOIN admin_users u ON u.id = i.user_id
       WHERE i.code_hash = ?1 AND i.used_at IS NULL AND i.expires_at > ?2 AND u.active = 1`,
    )
    .bind(await codeHash(code), now)
    .first<{ id: number; user_id: number }>();
  if (!invite) return invalid();
  // Eerst de code opgebruiken (één statement): twee gelijktijdige pogingen krijgen er samen hooguit één wachtwoord uit.
  const used = await db.prepare("UPDATE admin_invites SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL").bind(invite.id, now).run();
  if (!used.meta.changes) return invalid();
  const password = newPassword();
  const salt = newSalt();
  const row = await db
    .prepare(
      `UPDATE admin_users SET secret_salt = ?2, secret_hash = ?3, session_version = session_version + 1,
         activated_at = COALESCE(activated_at, ?4), last_login_at = ?4 WHERE id = ?1 AND active = 1
       RETURNING id, name, email, session_version`,
    )
    .bind(invite.user_id, salt, await passwordHash(salt, password), now)
    .first<{ id: number; name: string; email: string; session_version: number }>();
  if (!row) return invalid();
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE client_key = ?1").bind(client),
    auditStatement(db, { ...LEGACY_ACTOR, id: row.id, legacy: false }, "activeren", `gebruiker ${row.id}`),
  ]);
  const value = await createUserSession(env, row.id, row.session_version);
  return json({ name: row.name, email: row.email, password } satisfies ActivationResult, 200, {
    "Set-Cookie": sessionCookie(value, SESSION_SECONDS),
  });
}

export const me = (actor: Actor): AdminMe => ({
  id: actor.id,
  name: actor.name,
  email: actor.email,
  role: actor.role,
  associationId: actor.associationId,
  associationName: actor.associationName,
  rights: actor.rights,
  legacy: actor.legacy,
});

// ---------- Gebruikersbeheer (alleen hoofdbeheerder; server/beheer.ts controleert de rol) ----------

const USERS_SQL = `SELECT u.*, (SELECT MAX(i.expires_at) FROM admin_invites i WHERE i.user_id = u.id AND i.used_at IS NULL
    AND i.expires_at > ?1) AS invite_expires_at FROM admin_users u`;
// Met de status van de laatste uitnodigingsmail (migratie 0023).
const USERS_MAIL_SQL = `SELECT u.*, (SELECT MAX(i.expires_at) FROM admin_invites i WHERE i.user_id = u.id AND i.used_at IS NULL
    AND i.expires_at > ?1) AS invite_expires_at, m.mail_status, m.created_at AS mail_created_at, m.mail_at, m.mail_error
  FROM admin_users u LEFT JOIN admin_invites m
    ON m.id = (SELECT MAX(x.id) FROM admin_invites x WHERE x.user_id = u.id AND x.mail_status IS NOT NULL)`;

// Zonder migratie 0023: zoals vroeger, zonder mailstatus.
async function usersQuery<T>(run: (sql: string) => Promise<T>) {
  try {
    return await run(USERS_MAIL_SQL);
  } catch (error) {
    if (!mailColumnsMissing(error)) throw error;
    return run(USERS_SQL);
  }
}

const toUser = (r: UserRow): AdminUser => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  associationId: r.association_id,
  rights: parseRights(r.rights),
  active: r.active === 1,
  activated: r.secret_hash !== null,
  createdAt: r.created_at,
  activatedAt: r.activated_at,
  lastLoginAt: r.last_login_at,
  deactivatedAt: r.deactivated_at,
  inviteExpiresAt: r.invite_expires_at ?? null,
  inviteMail: r.mail_status
    ? { status: r.mail_status, createdAt: r.mail_created_at!, at: r.mail_at ?? null, error: r.mail_error ?? null }
    : null,
});

async function userById(db: D1Database, id: number) {
  const row = await usersQuery((sql) => db.prepare(`${sql} WHERE u.id = ?2`).bind(nowIso(), id).first<UserRow>());
  return row ? toUser(row) : null;
}

async function overview(db: D1Database): Promise<AdminUsersOverview> {
  const { results } = await usersQuery((sql) => db.prepare(`${sql} ORDER BY u.name COLLATE NOCASE, u.id`).bind(nowIso()).all<UserRow>());
  return { users: results.map(toUser), settings: { legacyLogin: await legacyLoginOn(db) } };
}

const MAIL_BUSY = "De vorige uitnodigingsmail wordt op dit moment verstuurd. Probeer het over enkele minuten opnieuw.";
const busyIndex = (error: unknown) => /UNIQUE constraint failed: admin_invites\.user_id/.test(errorMessage(error));

// Nieuwe uitnodiging: maakt eerdere, nog niet gebruikte uitnodigingen van die gebruiker ongeldig en annuleert hun nog
// wachtende mail. De nieuwe mail gaat via de bestaande mailwachtrij (server/uitnodiging.ts); zonder migratie 0023 of
// zonder mailkoppeling blijft alleen het handmatig bezorgen.
async function invite(env: Env, actor: Actor, userId: number, origin: string): Promise<InviteResult | Response> {
  const db = env.DB!;
  const code = newCode();
  const now = nowIso();
  const expiresAt = nowIso(INVITE_HOURS * 3600_000);
  const hash = await codeHash(code);
  const expireOld = () =>
    db.prepare("UPDATE admin_invites SET expires_at = ?2 WHERE user_id = ?1 AND used_at IS NULL AND expires_at > ?2").bind(userId, now);
  const audit = () => auditStatement(db, actor, "uitnodigen", `gebruiker ${userId}`);
  let mail: InviteResult["mail"] = "niet_ingesteld";
  try {
    const busy = await db.prepare("SELECT 1 AS ok FROM admin_invites WHERE user_id = ?1 AND mail_status = 'in_verwerking'").bind(userId).first();
    if (busy) return fail(409, "DUBBEL", MAIL_BUSY);
    const mailOn = Boolean(env.MAIL_API_TOKEN && env.MAIL_API_TOKEN.length >= 32);
    await db.batch([
      expireOld(),
      db.prepare("UPDATE admin_invites SET mail_status = 'geannuleerd', mail_code = NULL WHERE user_id = ?1 AND mail_status = 'wachtend'").bind(userId),
      db
        .prepare(
          `INSERT INTO admin_invites (user_id, code_hash, expires_at, created_at, created_by, mail_status, mail_code, mail_base)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        )
        .bind(userId, hash, expiresAt, now, actor.id, mailOn ? "wachtend" : null, mailOn ? await sealCode(env, code) : null, mailOn ? origin : null),
      audit(),
    ]);
    if (mailOn) mail = "wachtrij";
  } catch (error) {
    if (busyIndex(error)) return fail(409, "DUBBEL", MAIL_BUSY);
    if (!mailColumnsMissing(error)) throw error;
    await db.batch([
      expireOld(),
      db
        .prepare("INSERT INTO admin_invites (user_id, code_hash, expires_at, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(userId, hash, expiresAt, now, actor.id),
      audit(),
    ]);
  }
  return { user: (await userById(db, userId))!, code: formatCode(code), expiresAt, link: `${origin}/beheer/#activeren`, mail };
}

const inviteAnswer = (result: InviteResult | Response) => (result instanceof Response ? result : json(result, 201));

type UserInput = { name: string; email: string; role: AdminRole; associationId: string | null; rights: AdminRights };

async function cleanUser(db: D1Database, body: Record<string, unknown>, current: UserInput | null) {
  const fields: Record<string, string> = {};
  const next: UserInput = current ? { ...current } : { name: "", email: "", role: "alleen_lezen", associationId: null, rights: {} };
  if (body.name !== undefined || !current) {
    const value = cleanText(body.name, 2, 100);
    if (value) next.name = value;
    else fields.name = "Vul een naam in (2 tot 100 tekens).";
  }
  if (body.email !== undefined || !current) {
    const value = cleanEmail(body.email);
    if (value) next.email = value.toLowerCase();
    else fields.email = "Vul een geldig e-mailadres in.";
  }
  if (body.role !== undefined || !current) {
    if (typeof body.role === "string" && (ROLES as string[]).includes(body.role)) next.role = body.role as AdminRole;
    else fields.role = "Kies een rol.";
  }
  if (body.associationId !== undefined) next.associationId = typeof body.associationId === "string" && body.associationId ? body.associationId : null;
  if (body.rights !== undefined) {
    const rights = cleanRights(body.rights);
    if (rights) next.rights = rights;
    else fields.rights = "Ongeldige rechten.";
  }
  if (next.role === "hoofdbeheerder") next.associationId = null;
  else if (!next.associationId) fields.associationId = "Kies de wijk van deze gebruiker.";
  else if (!(await db.prepare("SELECT 1 AS ok FROM associations WHERE id = ?1").bind(next.associationId).first()))
    fields.associationId = "Onbekende wijk.";
  return { next, fields };
}

// Blijft er na de wijziging nog een manier om als hoofdbeheerder binnen te komen?
async function mainAccessLeft(db: D1Database, legacyOn: boolean) {
  if (legacyOn) return true;
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'hoofdbeheerder' AND active = 1 AND secret_hash IS NOT NULL")
    .first<{ n: number }>();
  return (row?.n ?? 0) > 0;
}

const LOCKOUT = "Zo kan niemand meer als hoofdbeheerder aanmelden. Activeer eerst een ander hoofdbeheerdersaccount of laat het verenigingswachtwoord aan.";

export async function handleUsersAdmin(request: Request, env: Env, actor: Actor, path: string[]) {
  const db = env.DB!;
  const method = request.method;
  const [, key, action] = path;
  const origin = new URL(request.url).origin;
  if (!key && method === "GET") return json(await overview(db));
  if (key === "logboek" && !action && method === "GET") {
    const { results } = await db.prepare(`${AUDIT_SQL} ORDER BY l.id DESC LIMIT 500`).all<AuditRow>();
    return json(results.map(toAudit));
  }
  if (key === "instellingen" && !action && method === "PATCH") {
    const body = (await readJson(request)) ?? {};
    if (typeof body.legacyLogin !== "boolean") return fail(400, "VALIDATIE", "Ongeldige waarde.");
    if (!body.legacyLogin && !(await mainAccessLeft(db, false))) return fail(409, "VERBODEN", LOCKOUT);
    await db.batch([
      db
        .prepare("INSERT INTO admin_settings (key, value) VALUES ('legacy_login', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
        .bind(body.legacyLogin ? "1" : "0"),
      auditStatement(db, actor, body.legacyLogin ? "verenigingswachtwoord aan" : "verenigingswachtwoord uit"),
    ]);
    return json((await overview(db)).settings);
  }
  if (!key && method === "POST") {
    const body = (await readJson(request)) ?? {};
    const { next, fields } = await cleanUser(db, body, null);
    if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });
    const exists = await db.prepare("SELECT 1 AS ok FROM admin_users WHERE email = ?1 COLLATE NOCASE").bind(next.email).first();
    if (exists) return fail(409, "DUBBEL", "Er is al een gebruiker met dit e-mailadres.");
    const row = await db
      .prepare(
        `INSERT INTO admin_users (name, email, association_id, role, rights, created_at, created_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
      )
      .bind(next.name, next.email, next.associationId, next.role, JSON.stringify(next.rights), nowIso(), actor.id)
      .first<{ id: number }>();
    await auditStatement(db, actor, "gebruiker aangemaakt", `gebruiker ${row!.id}`).run();
    return inviteAnswer(await invite(env, actor, row!.id, origin));
  }
  const id = /^\d{1,9}$/.test(key ?? "") ? Number(key) : 0;
  const current = id ? await db.prepare("SELECT * FROM admin_users WHERE id = ?1").bind(id).first<UserRow>() : null;
  if (!current) return fail(404, "NIET_GEVONDEN", "Onbekende gebruiker.");
  if (!action && method === "GET") return json(await userById(db, id));
  if (!action && method === "PATCH") {
    const body = (await readJson(request)) ?? {};
    const { next, fields } = await cleanUser(db, body, {
      name: current.name,
      email: current.email,
      role: current.role,
      associationId: current.association_id,
      rights: parseRights(current.rights),
    });
    if (body.active !== undefined && typeof body.active !== "boolean") fields.active = "Ongeldige waarde.";
    if (Object.keys(fields).length) return fail(400, "VALIDATIE", "Controleer de gemarkeerde velden.", { fields });
    const active = body.active === undefined ? current.active === 1 : (body.active as boolean);
    if (next.email !== current.email.toLowerCase()) {
      const taken = await db.prepare("SELECT 1 AS ok FROM admin_users WHERE email = ?1 COLLATE NOCASE AND id <> ?2").bind(next.email, id).first();
      if (taken) return fail(409, "DUBBEL", "Er is al een gebruiker met dit e-mailadres.");
    }
    const losesMain = current.role === "hoofdbeheerder" && (next.role !== "hoofdbeheerder" || !active);
    if (losesMain && !(await legacyLoginOn(db))) {
      const others = await db
        .prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'hoofdbeheerder' AND active = 1 AND secret_hash IS NOT NULL AND id <> ?1")
        .bind(id)
        .first<{ n: number }>();
      if (!others?.n) return fail(409, "VERBODEN", LOCKOUT);
    }
    const now = nowIso();
    // Deactiveren: meteen ook alle sessies ongeldig (session_version + 1). Rol en rechten gelden meteen, want elke
    // aanvraag leest het account opnieuw.
    const deactivate = current.active === 1 && !active;
    await db.batch([
      db
        .prepare(
          `UPDATE admin_users SET name = ?2, email = ?3, role = ?4, association_id = ?5, rights = ?6, active = ?7,
             deactivated_at = CASE WHEN ?7 = 1 THEN NULL WHEN active = 1 THEN ?8 ELSE deactivated_at END,
             session_version = session_version + ?9 WHERE id = ?1`,
        )
        .bind(id, next.name, next.email, next.role, next.associationId, JSON.stringify(next.rights), active ? 1 : 0, now, deactivate ? 1 : 0),
      auditStatement(db, actor, deactivate ? "gebruiker gedeactiveerd" : "gebruiker gewijzigd", `gebruiker ${id}`),
    ]);
    // Gedeactiveerd: een nog wachtende uitnodigingsmail vertrekt niet meer (ook het ophalen slaat ze over).
    if (deactivate)
      await db
        .prepare("UPDATE admin_invites SET mail_status = 'geannuleerd', mail_code = NULL WHERE user_id = ?1 AND mail_status = 'wachtend'")
        .bind(id)
        .run()
        .catch((error: unknown) => {
          if (!mailColumnsMissing(error)) throw error;
        });
    return json(await userById(db, id));
  }
  if (action === "uitnodigen" && method === "POST") {
    if (current.active !== 1) return fail(409, "VERBODEN", "Activeer eerst de gebruiker.");
    return inviteAnswer(await invite(env, actor, id, origin));
  }
  if (action === "intrekken" && method === "POST") {
    await db.batch([
      db.prepare("UPDATE admin_users SET session_version = session_version + 1 WHERE id = ?1").bind(id),
      auditStatement(db, actor, "sessies ingetrokken", `gebruiker ${id}`),
    ]);
    return json(await userById(db, id));
  }
  return fail(404, "NIET_GEVONDEN", "Onbekende beheeropdracht.");
}

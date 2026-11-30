// Uitnodigingsmails van het gebruikersbeheer (migratie 0023). Geen tweede mailsysteem: het bestaande Apps Script haalt ze
// op samen met de evenementmails (POST /api/mail/nieuwsbrief/wachtrij, server/communicatie.ts) en meldt ze terug via
// /api/mail/nieuwsbrief/resultaat. Het script hoeft daarvoor niet te veranderen: een uitnodigingsmail heeft als
// recipientId het NEGATIEVE id van de uitnodiging (evenementmails hebben altijd een positief id) en verzendsleutel
// "uitn:<id>", die het script net als elke andere sleutel maar één keer verstuurt.
//
// Tegen dubbele mails: per gebruiker hoogstens één uitnodigingsmail wachtend of onderweg (unieke index); een nieuwe
// uitnodiging annuleert de wachtende; ophalen claimt met één UPDATE … RETURNING en een lease; een lease zonder
// terugmelding wordt "onzeker" en nooit automatisch opnieuw verstuurd (zoals bij de evenementmails).
// De activatiecode staat versleuteld in de rij zolang de mail wacht (sleutel afgeleid van ADMIN_PASSWORD) en wordt gewist
// zodra het script de mail ophaalt. In de database staat verder alleen de SHA-256 van de code.
import { errorMessage, nowIso, type Env } from "./basis.ts";
import { LOGO } from "../src/communicatie/opmaak.ts";
import { SENDER } from "../src/communicatie/inhoud.ts";
import { renderInvitation } from "../src/communicatie/uitnodiging.ts";
import { ROLE_LABELS, accessOf } from "../src/garage/regels.ts";
import type { AdminRights, AdminRole } from "../src/garage/api.ts";

export const INVITE_LEASE_MS = 10 * 60_000;
const UNCERTAIN = "Geen terugmelding van het mailscript binnen de wachttijd: de mail is misschien toch vertrokken. Wordt niet automatisch opnieuw verstuurd.";
const encoder = new TextEncoder();

// Migratie 0023 (nog) niet uitgevoerd: dan werkt alles zoals vroeger, zonder mail.
export const mailColumnsMissing = (error: unknown) => /no such (column|table)/.test(errorMessage(error)) && /mail_|admin_invites/.test(errorMessage(error));

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function codeKey(env: Env) {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode(`oosthoek-uitnodigingsmail\n${env.ADMIN_PASSWORD}`));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

// "<iv>.<versleuteld>" in base64.
export async function sealCode(env: Env, code: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await codeKey(env), encoder.encode(code));
  return `${b64(iv)}.${b64(new Uint8Array(sealed))}`;
}

// null = niet (meer) te openen, bv. omdat ADMIN_PASSWORD intussen veranderde.
export async function openCode(env: Env, sealed: string | null) {
  try {
    const [iv, data] = (sealed ?? "").split(".");
    if (!iv || !data) return null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await codeKey(env), unb64(data));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export type InviteJob = {
  id: string;
  recipientId: number;
  generation: number;
  to: string;
  subject: string;
  fromName: string;
  html: string;
  text: string;
  images: { cid: string; path: string; name: string; type: string; bearer: boolean }[];
};

type Claimed = {
  id: number;
  mail_code: string | null;
  mail_base: string | null;
  expires_at: string;
  name: string;
  email: string;
  role: AdminRole;
  rights: string;
  activated: number;
  association_name: string | null;
};

const formatted = (code: string) => code.match(/.{1,4}/g)!.join("-");

function parseRights(text: string): AdminRights {
  try {
    const v = JSON.parse(text) as AdminRights;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

// Haalt de uitnodigingsmails op die nu verstuurd mogen worden (hoogstens max). Leeg zonder migratie 0023.
export async function claimInviteMails(env: Env, max: number): Promise<InviteJob[]> {
  const db = env.DB!;
  const now = nowIso();
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE admin_invites SET mail_status = 'onzeker', mail_lease_until = NULL, mail_code = NULL, mail_error = ?2
           WHERE mail_status = 'in_verwerking' AND mail_lease_until <= ?1`,
        )
        .bind(now, UNCERTAIN),
      // Code al gebruikt (bv. via WhatsApp), vervallen of account gedeactiveerd: de mail heeft geen zin meer.
      db
        .prepare(
          `UPDATE admin_invites SET mail_status = 'geannuleerd', mail_code = NULL
           WHERE mail_status = 'wachtend' AND (used_at IS NOT NULL OR expires_at <= ?1
             OR user_id IN (SELECT id FROM admin_users WHERE active <> 1))`,
        )
        .bind(now),
    ]);
    if (max < 1) return [];
    const { results: ids } = await db
      .prepare(
        `UPDATE admin_invites SET mail_status = 'in_verwerking', mail_attempts = mail_attempts + 1, mail_lease_until = ?1
         WHERE id IN (SELECT id FROM admin_invites WHERE mail_status = 'wachtend' ORDER BY id LIMIT ?2)
         RETURNING id`,
      )
      .bind(nowIso(INVITE_LEASE_MS), Math.min(max, 50))
      .all<{ id: number }>();
    const jobs: InviteJob[] = [];
    for (const { id } of ids.sort((a, b) => a.id - b.id)) {
      const row = await db
        .prepare(
          `SELECT i.id, i.mail_code, i.mail_base, i.expires_at, u.name, u.email, u.role, u.rights,
             (u.secret_hash IS NOT NULL) AS activated, a.name AS association_name
           FROM admin_invites i JOIN admin_users u ON u.id = i.user_id LEFT JOIN associations a ON a.id = u.association_id
           WHERE i.id = ?1`,
        )
        .bind(id)
        .first<Claimed>();
      // Vanaf hier staat de code nergens meer in de database, ook niet versleuteld.
      await db.prepare("UPDATE admin_invites SET mail_code = NULL WHERE id = ?1").bind(id).run();
      const code = row && (await openCode(env, row.mail_code));
      if (!row || !code || !row.mail_base) {
        await db
          .prepare("UPDATE admin_invites SET mail_status = 'mislukt', mail_lease_until = NULL, mail_error = ?2 WHERE id = ?1")
          .bind(id, "De code kon niet meer gelezen worden. Verstuur de uitnodiging opnieuw.")
          .run();
        continue;
      }
      const rights = parseRights(row.rights);
      const mail = renderInvitation({
        name: row.name,
        email: row.email,
        roleLabel: ROLE_LABELS[row.role] ?? row.role,
        wijk: row.role === "hoofdbeheerder" ? null : row.association_name,
        access: accessOf({ role: row.role, rights }),
        code: formatted(code),
        expiresAt: row.expires_at,
        base: row.mail_base,
        reset: row.activated === 1,
      });
      jobs.push({
        id: `uitn:${id}`,
        recipientId: -id,
        generation: 1,
        to: row.email,
        subject: mail.subject,
        fromName: SENDER.name,
        html: mail.html,
        text: mail.text,
        images: [{ cid: LOGO.cid, path: LOGO.path, name: LOGO.name, type: LOGO.type, bearer: false }],
      });
    }
    return jobs;
  } catch (error) {
    if (mailColumnsMissing(error)) return [];
    throw error;
  }
}

export type InviteMailResult = { recipientId: number; ok: boolean; error?: string; at?: string };

// Terugmelding van het script (recipientId < 0). Een tweede terugmelding van dezelfde mail verandert niets meer.
export async function reportInviteMails(env: Env, results: InviteMailResult[]) {
  let updated = 0;
  for (const r of results) {
    const at = r.at && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : nowIso();
    const res = await env
      .DB!.prepare(
        `UPDATE admin_invites SET mail_status = ?2, mail_at = ?3, mail_error = ?4, mail_lease_until = NULL, mail_code = NULL
         WHERE id = ?1 AND mail_status IN ('in_verwerking', 'onzeker')`,
      )
      .bind(-r.recipientId, r.ok ? "aanvaard" : "mislukt", r.ok ? at : null, r.ok ? null : (r.error || "Onbekende mailfout.").slice(0, 300))
      .run();
    updated += res.meta.changes ?? 0;
  }
  return updated;
}

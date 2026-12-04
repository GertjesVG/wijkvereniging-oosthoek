// Evenementencommunicatie voor de Garageverkoop (B4): sjablonen, rechten per rol en wijk, ontvangers, testmail,
// dubbelzendbeveiliging, de automatische inschrijvingsbevestiging (confirm_mail) en de scheiding met Sinterklaas.
// Alleen fictieve gegevens; SQLite in het geheugen met alle migraties, de echte beheer-API (handleAdmin) en de echte
// wachtrij van het Apps Script (claimNewsletters). Er wordt niets verstuurd.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handleAdmin } from "../server/beheer.ts";
import { claimNewsletters, reportNewsletters } from "../server/communicatie.ts";
import { createSession, createUserSession } from "../server/toegang.ts";
import {
  GARAGE_TEMPLATES,
  GARAGE_TEMPLATE_KIND,
  cleanStatuses,
  dateLine,
  defaultStatuses,
  formatEventDate,
  garageDefaultContent,
} from "../src/communicatie/garage.ts";
import { KINDS, approvalProblem, cleanContent, plainText } from "../src/communicatie/inhoud.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

// D1 genoeg nagebootst: batch = één transactie, met results en meta.changes per statement (zoals D1).
function d1(sqlite) {
  const statement = (sql, args = []) => ({
    sql,
    args,
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args), meta: { changes: 0 } }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const item of list) {
          const st = sqlite.prepare(item.sql);
          const results = st.columns().length ? st.all(...item.args) : (st.run(...item.args), []);
          out.push({ results, meta: { changes: Number(sqlite.prepare("SELECT changes() AS c").get().c) } });
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const EVENT = "garageverkoop-2027";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of files) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  const env = { DB: d1(sqlite), ADMIN_PASSWORD: randomBytes(24).toString("hex") };
  sqlite
    .prepare("INSERT INTO garage_events (id, year, title, status) VALUES (?, 2027, 'Garageverkoop 2027', 'gepland')")
    .run(EVENT);
  sqlite.exec(`INSERT INTO garage_event_associations (event_id, association_id) VALUES ('${EVENT}', 'oosthoek'), ('${EVENT}', 'hemelrijk')`);
  const users = {};
  const add = (key, role, association, rights = { alle_jaren: true }) => {
    const email = `${key}.${randomUUID().slice(0, 8)}@example.org`;
    const id = Number(
      sqlite
        .prepare("INSERT INTO admin_users (name, email, association_id, role, rights, secret_salt, secret_hash) VALUES (?, ?, ?, ?, ?, 's', 'h')")
        .run(`Fictief ${key}`, email, association, role, JSON.stringify(rights)).lastInsertRowid,
    );
    users[key] = { id, email };
  };
  add("hoofd", "hoofdbeheerder", null);
  add("hemelrijk", "garage_beheerder", "hemelrijk");
  add("samen", "garage_beheerder", "hemelrijk", { gezamenlijke_communicatie: true, alle_jaren: true });
  add("oosthoek", "garage_beheerder", "oosthoek");
  add("lezer", "alleen_lezen", "hemelrijk");
  add("ander_jaar", "garage_beheerder", "hemelrijk", { events: ["garageverkoop-2028"] });
  let seq = 0;
  const reg = (association, status = "nieuw", createdAt = "2026-01-01T00:00:00.000Z", email = null) => {
    seq++;
    const mail = email ?? `verkoper${seq}@example.org`;
    const id = Number(
      sqlite
        .prepare(
          `INSERT INTO garage_registrations (event_id, seq, reference, first_name, last_name, email, association_id, street, house_number, status, created_at, updated_at)
           VALUES (?, ?, ?, 'Testverkoper', 'Fictief', ?, ?, 'Teststraat', ?, ?, ?, ?)`,
        )
        .run(EVENT, seq, `GV27-${String(seq).padStart(4, "0")}`, mail, association, String(seq), status, createdAt, createdAt).lastInsertRowid,
    );
    return { id, email: mail };
  };
  return { sqlite, env, users, reg };
}

async function cookieOf(env, user) {
  return `oosthoek_beheer=${user === "legacy" ? await createSession(env) : await createUserSession(env, user.id, 1)}`;
}

async function call(env, cookie, method, url, body) {
  const request = new Request(`https://site.example/api/beheer/${url}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handleAdmin(request, env, url.split("?")[0].split("/"));
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function as(env, users) {
  const c = {};
  for (const [key, user] of Object.entries(users)) c[key] = await cookieOf(env, user);
  c.legacy = await cookieOf(env, "legacy");
  return (who) => ({
    get: (url) => call(env, c[who], "GET", `garage/communicatie/${url}`),
    post: (url, body = {}) => call(env, c[who], "POST", `garage/communicatie/${url}`, body),
    patch: (url, body) => call(env, c[who], "PATCH", `garage/communicatie/${url}`, body),
    raw: (method, url, body) => call(env, c[who], method, url, body),
  });
}

async function approveAndSend(api, id, key = randomUUID()) {
  const detail = (await api.get(`nieuwsbrieven/${id}`)).data;
  const approved = await api.post(`nieuwsbrieven/${id}/goedkeuren`, { version: detail.version });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  return api.post(`nieuwsbrieven/${id}/versturen`, { version: approved.data.version, idempotencyKey: key });
}

// ---------- Sjablonen ----------

test("sjablonen: alle zeven geldig en goed te keuren, met de soort uit migratie 0017; nooit een verzonnen datum", () => {
  assert.equal(GARAGE_TEMPLATES.length, 7);
  const info = { title: "Garageverkoop 2027", year: 2027, date: null, startTime: null, endTime: null };
  for (const t of GARAGE_TEMPLATES) {
    assert.ok(KINDS.includes(GARAGE_TEMPLATE_KIND[t]), t);
    const content = garageDefaultContent(t, info);
    const clean = cleanContent(content);
    assert.ok(clean.ok, t);
    assert.deepEqual(clean.content, content, `${t}: al in de vaste vorm (zelfde hash)`);
    assert.equal(approvalProblem(content), null, t);
    assert.ok(content.subject.includes("Garageverkoop 2027"), t);
    const text = JSON.stringify(content);
    assert.ok(!/€|euro|prijs/i.test(text), `${t}: geen prijs`);
    assert.ok(!/\b20\d\d-\d\d-\d\d\b|\b\d{1,2} (januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b/.test(text), `${t}: geen datum`);
  }
  assert.equal(dateLine(info), "**Datum:** datum volgt.");
  assert.equal(dateLine({ ...info, date: "2027-05-02", startTime: "09:00", endTime: "16:00" }), "**Datum:** zondag 2 mei 2027, van 09:00 tot 16:00.");
  assert.equal(formatEventDate("2027-02-30"), null);
  const dated = garageDefaultContent("herinnering", { ...info, date: "2027-05-02", startTime: "09:00", endTime: null });
  assert.ok(dated.blocks.some((b) => plainText(b) === "Datum: zondag 2 mei 2027, vanaf 09:00."));
  assert.deepEqual(defaultStatuses(false), ["nieuw", "te_controleren", "goedgekeurd", "bevestigd"]);
  assert.deepEqual(defaultStatuses(true), ["nieuw", "te_controleren", "goedgekeurd", "bevestigd", "geannuleerd"]);
  assert.deepEqual(cleanStatuses(["bevestigd", "nieuw", "nieuw"]), ["nieuw", "bevestigd"]);
  assert.equal(cleanStatuses([]), null);
  assert.equal(cleanStatuses(["afgemeld"]), null);
});

// ---------- Rechten ----------

test("alleen_lezen, ander jaar en Sinterklaasmails: 403; Garageverkoopmails niet via de Sinterklaasingang", async () => {
  const { env, users, reg } = setup();
  reg("hemelrijk");
  const who = await as(env, users);
  for (const url of ["evenementen", `nieuwsbrieven?evenement=${EVENT}`, `opties?evenement=${EVENT}`, "nieuwsbrieven/1", `afbeeldingen?evenement=${EVENT}`])
    assert.equal((await who("lezer").get(url)).status, 403, `lezer ${url}`);
  assert.equal((await who("lezer").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).status, 403);
  // Mail 1 = de Sinterklaasbedankmail uit migratie 0017.
  for (const key of ["hemelrijk", "samen", "hoofd", "legacy"]) {
    assert.equal((await who(key).get("nieuwsbrieven/1")).status, 403, `${key}: Sinterklaasmail`);
    assert.equal((await who(key).post("nieuwsbrieven/1/test", { version: 1 })).status, 403, `${key}: Sinterklaastest`);
  }
  assert.equal((await who("hemelrijk").raw("GET", "communicatie/nieuwsbrieven")).status, 403, "Sinterklaasingang blijft dicht");
  assert.equal((await who("ander_jaar").get(`nieuwsbrieven?evenement=${EVENT}`)).status, 403, "niet toegekend jaar");
  assert.deepEqual((await who("ander_jaar").get("evenementen")).data, []);

  const made = await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" });
  assert.equal(made.status, 201);
  assert.equal((await who("legacy").raw("GET", `communicatie/nieuwsbrieven/${made.data.id}`)).status, 404);
  const old = (await who("legacy").raw("GET", "communicatie/nieuwsbrieven")).data;
  assert.ok(old.every((n) => !n.eventId.startsWith("garageverkoop-")), "Sinterklaaslijst zonder Garageverkoop");
  assert.ok((await who("legacy").raw("GET", "communicatie/evenementen")).data.every((e) => !e.id.startsWith("garageverkoop-")));
  assert.equal((await who("legacy").raw("POST", "communicatie/nieuwsbrieven", { eventId: EVENT, kind: "mededeling" })).status, 400);
});

test("Hemelrijk ziet en mailt alleen Hemelrijk; gezamenlijk alleen met het recht; ontvangers en historiek gefilterd", async () => {
  const { env, users, reg } = setup();
  const h1 = reg("hemelrijk");
  const h2 = reg("hemelrijk", "bevestigd");
  reg("hemelrijk", "geannuleerd");
  const o1 = reg("oosthoek");
  const o2 = reg("oosthoek", "bevestigd");
  const unassigned = reg(null, "te_controleren");
  const who = await as(env, users);

  assert.equal((await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "oosthoek" })).status, 403);
  assert.equal((await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: null })).status, 403);
  assert.deepEqual((await who("hemelrijk").get(`opties?evenement=${EVENT}`)).data, { associations: [{ id: "hemelrijk", name: "Wijk Hemelrijk" }], joint: false });
  const own = await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "herinnering", associationId: "hemelrijk" });
  assert.equal(own.status, 201, JSON.stringify(own.data));
  assert.deepEqual([own.data.garage.template, own.data.kind, own.data.garage.associationId], ["herinnering", "herinnering", "hemelrijk"]);
  assert.match(own.data.images ? own.data.name : "", /Herinnering Garageverkoop 2027 – Wijk Hemelrijk/);

  const recipients = (await who("hemelrijk").get(`nieuwsbrieven/${own.data.id}/ontvangers`)).data;
  assert.deepEqual(recipients.rows.map((r) => r.email).sort(), [h1.email, h2.email].sort(), "geannuleerd en andere wijk niet");
  assert.equal(recipients.hidden, 0);
  assert.equal((await who("oosthoek").get(`nieuwsbrieven/${own.data.id}`)).status, 403);
  assert.equal((await who("samen").get(`nieuwsbrieven/${own.data.id}`)).status, 200, "zelfde wijk");
  assert.equal((await who("hemelrijk").patch(`nieuwsbrieven/${own.data.id}`, { associationId: "oosthoek" })).status, 403);
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${own.data.id}/uitsluiten`, { email: o1.email, excluded: true })).status, 403);

  const joint = await who("samen").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: null });
  assert.equal(joint.status, 201);
  assert.equal((await who("hemelrijk").get(`nieuwsbrieven/${joint.data.id}`)).status, 403, "gezamenlijk zonder recht");
  const seen = (await who("samen").get(`nieuwsbrieven/${joint.data.id}/ontvangers`)).data;
  assert.equal(seen.sendable, 5, "alle wijken samen, zonder geannuleerde");
  assert.deepEqual(seen.rows.map((r) => r.email).sort(), [h1.email, h2.email].sort(), "alleen de eigen adressen zichtbaar");
  assert.equal(seen.hidden, 3);
  assert.ok(![o1, o2, unassigned].some((r) => JSON.stringify(seen).includes(r.email)));
  const all = (await who("hoofd").get(`nieuwsbrieven/${joint.data.id}/ontvangers`)).data;
  assert.equal(all.rows.length, 5);
  assert.equal(all.hidden, undefined);

  // Lijst per gebruiker.
  assert.deepEqual((await who("hemelrijk").get(`nieuwsbrieven?evenement=${EVENT}`)).data.map((n) => n.id), [own.data.id]);
  assert.deepEqual((await who("oosthoek").get(`nieuwsbrieven?evenement=${EVENT}`)).data, []);
  assert.equal((await who("hoofd").get(`nieuwsbrieven?evenement=${EVENT}`)).data.length, 2);

  // Gezamenlijk versturen en de historiek: elk adres één keer; de Hemelrijkbeheerder ziet alleen Hemelrijk.
  const sent = await approveAndSend(who("samen"), joint.data.id);
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const history = (await who("samen").get(`nieuwsbrieven/${joint.data.id}/historiek`)).data;
  assert.equal(history[0].counts.total, 5);
  assert.deepEqual(history[0].recipients.map((r) => r.email).sort(), [h1.email, h2.email].sort());
  assert.equal((await who("hoofd").get(`nieuwsbrieven/${joint.data.id}/historiek`)).data[0].recipients.length, 5);
});

test("één deelnemer contacteren: alleen eigen wijk; testmail naar eigen adres of ingevuld adres, nooit naar een andere wijk", async () => {
  const { sqlite, env, users, reg } = setup();
  const h1 = reg("hemelrijk", "geannuleerd");
  const o1 = reg("oosthoek");
  const who = await as(env, users);
  assert.equal((await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "wijziging", registrationId: o1.id })).status, 403);
  const single = await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "annulering", registrationId: h1.id });
  assert.equal(single.status, 201);
  assert.deepEqual([single.data.garage.registrationId, single.data.garage.reference], [h1.id, "GV27-0001"]);
  const recipients = (await who("hemelrijk").get(`nieuwsbrieven/${single.data.id}/ontvangers`)).data;
  assert.deepEqual(recipients.rows.map((r) => r.email), [h1.email], "ook geannuleerd: antwoorden op een annulering");
  assert.equal((await who("oosthoek").get(`nieuwsbrieven/${single.data.id}`)).status, 403);

  const version = single.data.version;
  const test1 = await who("hemelrijk").post(`nieuwsbrieven/${single.data.id}/test`, { version });
  assert.equal(test1.status, 200);
  const sendTo = (sendId) => sqlite.prepare("SELECT email FROM comm_recipients WHERE send_id = ?").all(sendId).map((r) => r.email);
  assert.deepEqual(sendTo(test1.data.sendId), [users.hemelrijk.email], "standaard het eigen accountadres");
  sqlite.prepare("UPDATE comm_recipients SET status = 'aanvaard' WHERE send_id = ?").run(test1.data.sendId);
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${single.data.id}/test`, { version, to: o1.email.toUpperCase() })).status, 403);
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${single.data.id}/test`, { version, to: "geen-adres" })).status, 400);
  const test2 = await who("hemelrijk").post(`nieuwsbrieven/${single.data.id}/test`, { version, to: " Test.Adres@Example.org " });
  assert.equal(test2.status, 200);
  assert.deepEqual(sendTo(test2.data.sendId), ["test.adres@example.org"]);
  const legacyTest = (await who("legacy").get("instellingen")).data;
  assert.deepEqual([legacyTest.testRecipients.length > 0, legacyTest.unsubscribes], [true, []], "geen afmeldlijst via de Garageverkoopingang");
  assert.deepEqual((await who("hemelrijk").get("instellingen")).data.testRecipients, [users.hemelrijk.email]);

  // Communicatiehistoriek van de deelnemer (Deelnemersbeheer).
  const sent = await approveAndSend(who("hemelrijk"), single.data.id);
  assert.equal(sent.status, 200);
  const historyOf = (await who("hemelrijk").get(`deelnemers/${h1.id}/historiek`)).data;
  assert.deepEqual([historyOf.reference, historyOf.canContact, historyOf.messages.length], ["GV27-0001", true, 1]);
  assert.deepEqual([historyOf.messages[0].templateLabel, historyOf.messages[0].status], ["Annuleringsbericht", "wachtend"]);
  assert.deepEqual(historyOf.newsletters.map((n) => n.id), [single.data.id]);
  assert.equal((await who("oosthoek").get(`deelnemers/${h1.id}/historiek`)).status, 403);
  assert.equal((await who("lezer").get(`deelnemers/${h1.id}/historiek`)).status, 403);
  assert.equal((await who("hemelrijk").get(`deelnemers/${o1.id}/historiek`)).status, 403);
});

test("dubbele verzending geweigerd; het script krijgt elk adres één keer, alleen van de juiste wijk", async () => {
  const { env, users, reg } = setup();
  const h1 = reg("hemelrijk");
  reg("hemelrijk", "goedgekeurd", undefined, h1.email.toUpperCase());
  const h2 = reg("hemelrijk", "bevestigd");
  reg("oosthoek");
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "deelnamebevestiging", associationId: "hemelrijk" })).data;
  const key = randomUUID();
  const first = await approveAndSend(who("hemelrijk"), mail.id, key);
  assert.deepEqual(first.data, { sendId: first.data.sendId, created: true });
  const again = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/versturen`, { version: mail.version, idempotencyKey: key });
  assert.deepEqual(again.data, { sendId: first.data.sendId, created: false }, "dezelfde klik opnieuw");
  const other = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/versturen`, { version: mail.version, idempotencyKey: randomUUID() });
  assert.equal(other.status, 409, "een tweede verzending van dezelfde versie");
  const jobs = await claimNewsletters(env, 50);
  assert.deepEqual(jobs.map((j) => j.to).sort(), [h1.email, h2.email].sort(), "samengevoegd, alleen Hemelrijk");
  assert.ok(jobs.every((j) => j.subject === "Je deelname aan Garageverkoop 2027 is bevestigd"));
  assert.ok(jobs[0].html.includes("GARAGEVERKOOP 2027"), "evenementlabel uit garage_events");
  assert.deepEqual(await claimNewsletters(env, 50), [], "nooit twee keer opgehaald");
  assert.equal(await reportNewsletters(env, jobs.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: true }))), 2);
  assert.equal((await who("hemelrijk").get(`nieuwsbrieven/${mail.id}`)).data.status, "verzonden");
});

test("inschrijvingsbevestiging: confirm_mail uit = geen bericht; aan = één keer per nieuwe inschrijving via dezelfde wachtrij", async () => {
  const { sqlite, env, users, reg } = setup();
  const before = reg("hemelrijk");
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "inschrijvingsbevestiging", associationId: "hemelrijk" })).data;
  const approved = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/goedkeuren`, { version: mail.version });
  assert.equal(approved.status, 200);
  const later = () => new Date(Date.now() + 1000).toISOString();
  const fresh = reg("hemelrijk", "nieuw", later());
  reg("oosthoek", "nieuw", later());
  reg("hemelrijk", "geannuleerd", later());

  assert.equal(sqlite.prepare("SELECT confirm_mail FROM garage_events WHERE id = ?").get(EVENT).confirm_mail, 0, "standaard uit");
  assert.deepEqual(await claimNewsletters(env, 50), [], "confirm_mail uit: niets");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_confirmations WHERE send_id IS NOT NULL").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_sends WHERE newsletter_id = ?").get(mail.id).n, 0);

  // Aanzetten stuurt niets achteraf naar wie inschreef terwijl het uit stond.
  sqlite.prepare("UPDATE garage_events SET confirm_mail = 1 WHERE id = ?").run(EVENT);
  assert.deepEqual(await claimNewsletters(env, 50), [], "geen bevestiging achteraf");
  const fresh2 = reg("hemelrijk", "nieuw", later());
  const jobs = await claimNewsletters(env, 50);
  assert.deepEqual(jobs.map((j) => j.to), [fresh2.email], "alleen de nieuwe Hemelrijkinschrijving van ná het aanzetten");
  assert.ok(jobs[0].id.startsWith("nb:"));
  assert.ok(![before.email, fresh.email].some((e) => JSON.stringify(jobs).includes(e)));
  assert.deepEqual(await claimNewsletters(env, 50), [], "niet opnieuw");
  // Dezelfde persoon schrijft nog eens in: geen tweede mail in dezelfde verzending.
  reg("hemelrijk", "nieuw", later(), fresh2.email);
  const third = reg("hemelrijk", "nieuw", later());
  assert.deepEqual((await claimNewsletters(env, 50)).map((j) => j.to), [third.email]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_confirmations WHERE send_id IS NOT NULL").get().n, 3);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_sends WHERE newsletter_id = ? AND kind = 'definitief'").get(mail.id).n, 1, "één verzendactie");
  const history = (await who("hemelrijk").get(`nieuwsbrieven/${mail.id}/historiek`)).data;
  assert.equal(history[0].confirmation, true);
  // Gestopt = geen automatische bevestigingen meer.
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/stoppen`, { confirm: "STOPPEN" })).status, 200);
  reg("hemelrijk", "nieuw", later());
  assert.deepEqual(await claimNewsletters(env, 50), []);
});

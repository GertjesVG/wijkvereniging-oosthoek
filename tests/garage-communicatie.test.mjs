// Evenementencommunicatie voor de Garageverkoop (B4): sjablonen, rechten per rol en wijk, ontvangers, testmail,
// dubbelzendbeveiliging, de automatische inschrijvingsbevestiging (confirm_mail) en de scheiding met Sinterklaas.
// Mail per wijk (C5, migratie 0024): elke wijk alleen via de eigen verbinding (koppelsleutel), nooit via Oosthoek;
// wachten zonder verbinding, pauze, onzeker ≠ mislukt, beelden per verbinding, persoonlijke velden, automatische
// ontvangst- en deelnamebevestiging, en alles zonder migratie 0024 zoals vroeger.
// Alleen fictieve gegevens; SQLite in het geheugen met alle migraties, de echte beheer-API (handleAdmin) en de echte
// wachtrij van het Apps Script (claimNewsletters). Er wordt niets verstuurd.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { onRequestPost as sinterklaasQueue } from "../functions/api/mail/wachtrij.ts";
import { onRequestPost as newsletterQueue } from "../functions/api/mail/nieuwsbrief/wachtrij.ts";
import { onRequestPost as newsletterResult } from "../functions/api/mail/nieuwsbrief/resultaat.ts";
import { handleAdmin } from "../server/beheer.ts";
import { claimNewsletters, reportNewsletters, serveScriptImage } from "../server/communicatie.ts";
import { scriptCaller } from "../server/mailverbinding.ts";
import { createSession, createUserSession } from "../server/toegang.ts";
import {
  GARAGE_TEMPLATES,
  GARAGE_TEMPLATE_KIND,
  cleanStatuses,
  dateLine,
  defaultStatuses,
  formatEventDate,
  garageDefaultContent,
  garageValues,
  hasPersonalFields,
  perRegistration,
  personalize,
  sampleValues,
} from "../src/communicatie/garage.ts";
import { KINDS, approvalProblem, cleanContent, plainText } from "../src/communicatie/inhoud.ts";
import { toBrusselsInput } from "../src/inschrijving/periode.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
// De verbindingen: centraal (Oosthoek, MAIL_API_TOKEN) en de koppelsleutel van Hemelrijk.
const CENTRAL = { sender: "oosthoek", central: true };
const HEMELRIJK = { sender: "hemelrijk", central: false };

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

function setup({ without0024 = false } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of files) if (!(without0024 && f.startsWith("0024_"))) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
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
  // Datum en uren zijn velden: pas ingevuld bij het versturen, met de status van de datum (opdracht Gert 05-12-2026).
  const reminder = garageDefaultContent("herinnering", info);
  assert.ok(reminder.blocks.some((b) => plainText(b) === "Datum: {datum}\nUren: {uren}"));
  const dated = { ...info, date: "2027-05-02", startTime: "09:00", endTime: null };
  const confirmed = personalize(reminder, garageValues({ ...dated, confirmed: true }, null));
  assert.ok(confirmed.blocks.some((b) => plainText(b) === "Datum: zondag 2 mei 2027 (bevestigd)\nUren: vanaf 09:00"));
  const unconfirmed = personalize(reminder, garageValues(dated, null));
  assert.ok(unconfirmed.blocks.some((b) => plainText(b) === "Datum: zondag 2 mei 2027 (voorlopige datum, kan nog wijzigen)\nUren: vanaf 09:00"), "niet bevestigd = voorlopig");
  assert.ok(personalize(reminder, garageValues(info, null)).blocks.some((b) => plainText(b) === "Datum: volgt nog\nUren: volgen nog"), "geen datum: volgt nog");
  // Ontvangstbevestiging: alles wat de opdracht vraagt, en duidelijk geen goedkeuring.
  const receipt = JSON.stringify(garageDefaultContent("inschrijvingsbevestiging", info));
  for (const field of ["{voornaam}", "{inschrijvingsnummer}", "{familienaam}", "{verkoopadres}", "{wijk}", "{status}", "{datum}", "{uren}", "{voorwaarden}", "{contact}"])
    assert.ok(receipt.includes(field), field);
  assert.match(receipt, /Bedankt voor je inschrijving – Garageverkoop 2027/);
  assert.match(receipt, /Belangrijke telefoonnummers/);
  const approval = JSON.stringify(garageDefaultContent("deelnamebevestiging", info));
  for (const field of ["{locatienummer}", "{datum}", "{uren}"]) assert.ok(approval.includes(field), field);
  assert.match(approval, /kaart en de flyer/);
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
  assert.equal(seen.sendable, 4, "alle wijken samen, zonder geannuleerde; zonder wijk wacht op controle");
  assert.equal(seen.noWijk, 1);
  assert.equal(seen.audience.label, "Beide wijken");
  assert.deepEqual(
    seen.audience.groups.map((g) => [g.associationId, g.messages, g.waiting]),
    [
      ["oosthoek", 2, "Wacht op verbinding Oosthoek"],
      ["hemelrijk", 2, "Wacht op verbinding Hemelrijk"],
    ],
  );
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
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  const key = randomUUID();
  const first = await approveAndSend(who("hemelrijk"), mail.id, key);
  assert.deepEqual(first.data, { sendId: first.data.sendId, created: true });
  const again = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/versturen`, { version: mail.version, idempotencyKey: key });
  assert.deepEqual(again.data, { sendId: first.data.sendId, created: false }, "dezelfde klik opnieuw");
  const other = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/versturen`, { version: mail.version, idempotencyKey: randomUUID() });
  assert.equal(other.status, 409, "een tweede verzending van dezelfde versie");
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "nooit via Oosthoek");
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => j.to).sort(), [h1.email, h2.email].sort(), "samengevoegd, alleen Hemelrijk");
  assert.ok(jobs.every((j) => j.subject === "Praktische informatie over Garageverkoop 2027"));
  assert.ok(jobs.every((j) => j.fromName === "Wijk Hemelrijk"), "afzendernaam van de wijk");
  assert.ok(jobs[0].html.includes("GARAGEVERKOOP 2027"), "evenementlabel uit garage_events");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "nooit twee keer opgehaald");
  const results = jobs.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: true }));
  assert.equal(await reportNewsletters(env, results, CENTRAL), 0, "Oosthoek kan geen bericht van Hemelrijk melden");
  assert.equal(await reportNewsletters(env, results, HEMELRIJK), 2);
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
  // De schakelaar van de wijk (E-mailverbindingen) staat standaard ook uit.
  assert.equal(sqlite.prepare("SELECT auto_receipt FROM mail_connections WHERE association_id = 'hemelrijk'").get().auto_receipt, 0);
  sqlite.exec("UPDATE mail_connections SET auto_receipt = 1 WHERE association_id = 'hemelrijk'");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "confirm_mail uit: niets");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_confirmations WHERE send_id IS NOT NULL").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_sends WHERE newsletter_id = ?").get(mail.id).n, 0);

  // Aanzetten stuurt niets achteraf naar wie inschreef terwijl het uit stond.
  sqlite.prepare("UPDATE garage_events SET confirm_mail = 1 WHERE id = ?").run(EVENT);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "geen bevestiging achteraf");
  const fresh2 = reg("hemelrijk", "nieuw", later());
  const noWijk = reg(null, "te_controleren", later());
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "nooit via Oosthoek");
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => j.to), [fresh2.email], "alleen de nieuwe Hemelrijkinschrijving van ná het aanzetten");
  assert.ok(jobs[0].id.startsWith("nb:"));
  assert.ok(jobs[0].subject.startsWith("Bedankt voor je inschrijving"), "onderwerp van Gert");
  assert.ok(jobs[0].html.includes("GV27-0005"), "eigen inschrijvingsnummer in de mail");
  assert.ok(jobs[0].html.includes("Beste Testverkoper,") && jobs[0].html.includes("nog niet goedgekeurd"));
  assert.ok(![before.email, fresh.email].some((e) => JSON.stringify(jobs).includes(e)));
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "niet opnieuw");
  // Zonder wijk: wacht. Krijgt ze later Hemelrijk, dan volgt haar bevestiging (van na de goedkeuring) alsnog.
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_confirmations WHERE registration_id = ?").get(noWijk.id).n, 0);
  // Een wijk maar nog "te controleren" (bv. een adres buiten de indeling): nog geen wijkgebonden mail (review A3).
  sqlite.prepare("UPDATE garage_registrations SET association_id = 'hemelrijk' WHERE id = ?").run(noWijk.id);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "te controleren: wacht, ook met een wijk");
  // Nagekeken (status nieuw): nu volgt de bevestiging.
  sqlite.prepare("UPDATE garage_registrations SET status = 'nieuw' WHERE id = ?").run(noWijk.id);
  assert.deepEqual((await claimNewsletters(env, 50, HEMELRIJK)).map((j) => j.to), [noWijk.email]);
  // Dezelfde persoon schrijft nog eens in: een eigen bevestiging met het eigen nummer (nooit twee van dezelfde inschrijving).
  const dup = reg("hemelrijk", "nieuw", later(), fresh2.email);
  const third = reg("hemelrijk", "nieuw", later());
  const more = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(more.map((j) => j.to).sort(), [fresh2.email, third.email].sort());
  assert.deepEqual(more.map((j) => /GV27-\d{4}/.exec(j.html)[0]).sort(), ["GV27-0007", "GV27-0008"], `inschrijving ${dup.id} met haar eigen nummer`);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_confirmations WHERE send_id IS NOT NULL").get().n, 4);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_sends WHERE newsletter_id = ? AND kind = 'definitief'").get(mail.id).n, 1, "één verzendactie");
  const history = (await who("hemelrijk").get(`nieuwsbrieven/${mail.id}/historiek`)).data;
  assert.equal(history[0].confirmation, true);
  // Gestopt = geen automatische bevestigingen meer.
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/stoppen`, { confirm: "STOPPEN" })).status, 200);
  reg("hemelrijk", "nieuw", later());
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), []);
});

// ---------- Mail per wijk (migratie 0024): eigen verbinding per wijk ----------

const okAll = (jobs) => jobs.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: true }));
const bearer = (key) =>
  new Request("https://site.example/api/mail/nieuwsbrief/wachtrij", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: "{}",
  });
async function connectHemelrijk(who) {
  const made = await who("hemelrijk").raw("POST", "garage/mailverbindingen/hemelrijk/koppelsleutel", { confirm: true });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  return made.data.key;
}

test("E-mailverbindingen: koppelsleutel één keer getoond, alleen de hash bewaard; rechten per wijk; Oosthoek zonder sleutel", async () => {
  const { sqlite, env, users } = setup();
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const who = await as(env, users);
  const list = await who("hemelrijk").raw("GET", "garage/mailverbindingen");
  assert.equal(list.status, 200);
  const byId = (answer) => Object.fromEntries(answer.connections.map((c) => [c.associationId, c]));
  const seen = byId(list.data);
  assert.deepEqual(Object.keys(seen), ["hemelrijk"], "Hemelrijk ziet alleen de eigen verbinding, niet die van Oosthoek");
  assert.deepEqual([seen.hemelrijk.central, seen.hemelrijk.canManage, seen.hemelrijk.keySet, seen.hemelrijk.state], [false, true, false, "niet_verbonden"]);
  const all = byId((await who("hoofd").raw("GET", "garage/mailverbindingen")).data);
  assert.deepEqual([all.oosthoek.central, all.oosthoek.canManage, all.oosthoek.state], [true, true, "niet_verbonden"]);
  assert.ok(list.data.connections.every((c) => c.technical === undefined), "technische details alleen voor de hoofdbeheerder");
  assert.equal((await who("lezer").raw("GET", "garage/mailverbindingen")).status, 403);
  assert.equal((await who("hemelrijk").raw("PATCH", "garage/mailverbindingen/oosthoek", { sending: false })).status, 403);
  assert.equal((await who("hemelrijk").raw("POST", "garage/mailverbindingen/oosthoek/testmail", {})).status, 403);
  const central = await who("hoofd").raw("POST", "garage/mailverbindingen/oosthoek/koppelsleutel", { confirm: true });
  assert.equal(central.status, 400);
  assert.match(central.data.message, /MAIL_API_TOKEN/);
  assert.equal((await who("hemelrijk").raw("POST", "garage/mailverbindingen/hemelrijk/koppelsleutel", {})).status, 400, "eerst bevestigen");

  const key = await connectHemelrijk(who);
  assert.match(key, /^[A-Za-z0-9_-]{40}$/);
  assert.equal(sqlite.prepare("SELECT token_hash FROM mail_connections WHERE association_id = 'hemelrijk'").get().token_hash, createHash("sha256").update(key).digest("hex"));
  const stored = JSON.stringify(sqlite.prepare("SELECT * FROM admin_audit").all()) + JSON.stringify(sqlite.prepare("SELECT * FROM mail_connections").all());
  assert.equal(stored.includes(key), false, "de sleutel zelf staat nergens");
  assert.ok(sqlite.prepare("SELECT 1 FROM admin_audit WHERE action = 'koppelsleutel e-mailverbinding aangemaakt' AND target = 'wijk hemelrijk'").get());

  // Wie roept aan? De koppelsleutel = Hemelrijk, het Cloudflare-geheim = Oosthoek, al de rest: 403.
  assert.deepEqual(await scriptCaller(bearer(key), env), HEMELRIJK);
  assert.deepEqual(await scriptCaller(bearer(env.MAIL_API_TOKEN), env), CENTRAL);
  assert.equal((await scriptCaller(bearer(randomBytes(30).toString("base64url")), env)).status, 403);
  // De Sinterklaasbevestigingen blijven centraal: een wijksleutel krijgt daar niets.
  const res = await sinterklaasQueue({ request: bearer(key), env });
  assert.deepEqual([res.status, await res.json()], [200, { jobs: [] }]);
  // Een nieuwe sleutel: de vorige werkt meteen niet meer.
  const second = await connectHemelrijk(who);
  assert.notEqual(second, key);
  assert.equal((await scriptCaller(bearer(key), env)).status, 403);
  assert.deepEqual(await scriptCaller(bearer(second), env), HEMELRIJK);

  // Instellingen van de eigen wijk; de handtekening mag regeleinden hebben.
  const patched = await who("hemelrijk").raw("PATCH", "garage/mailverbindingen/hemelrijk", { autoReceipt: true, signature: "Het bestuur\nWijk Hemelrijk" });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.deepEqual([patched.data.autoReceipt, patched.data.autoApproval, patched.data.signature], [true, false, "Het bestuur\nWijk Hemelrijk"]);
  assert.equal((await who("hemelrijk").raw("PATCH", "garage/mailverbindingen/hemelrijk", { signature: "x".repeat(501) })).status, 400);
  assert.equal((await who("hemelrijk").raw("PATCH", "garage/mailverbindingen/hemelrijk", { sending: "nee" })).status, 400);
  const main = byId((await who("hoofd").raw("GET", "garage/mailverbindingen")).data).hemelrijk;
  assert.ok(main.technical.keyCreatedAt);
  assert.equal(main.technical.keyCreatedBy, "Fictief hemelrijk");
});

test("gezamenlijke mail: elke wijk alleen via de eigen verbinding; niet verbonden of gepauzeerd = wachten, nooit via Oosthoek", async () => {
  const { sqlite, env, users, reg } = setup();
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const h1 = reg("hemelrijk");
  const o1 = reg("oosthoek");
  reg("oosthoek", "nieuw", undefined, h1.email); // hetzelfde adres ook bij Oosthoek, later ingeschreven
  reg(null, "te_controleren");
  const who = await as(env, users);
  const joint = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: null })).data;
  assert.deepEqual(joint.mail.senders.map((s) => [s.associationId, s.values.voornaam]).sort(), [["hemelrijk", "Sam"], ["oosthoek", "Sam"]]);
  // Testmail van een gezamenlijke mail: één per wijk, elk via de eigen verbinding.
  const t = await who("hoofd").post(`nieuwsbrieven/${joint.id}/test`, { version: joint.version, to: "test@example.org" });
  assert.equal(t.data.recipients, 2);
  const tests = await claimNewsletters(env, 50, CENTRAL);
  assert.deepEqual(tests.map((j) => [j.to, j.fromName, j.subject.startsWith("TEST – ")]), [["test@example.org", "VZW Wijkvereniging Oosthoek", true]]);
  assert.ok(tests[0].html.includes("Beste Sam,"), "fictieve voorbeeldwaarden, geen echte deelnemer");
  await reportNewsletters(env, okAll(tests), CENTRAL);

  assert.equal((await approveAndSend(who("hoofd"), joint.id)).status, 200);
  const central = await claimNewsletters(env, 50, CENTRAL);
  // Gezamenlijke algemene mail (besluit Gert 05-12-2026): één bericht per adres, via de wijk van de oudste inschrijving
  // (h1 = Hemelrijk). Het adres dat ook bij Oosthoek staat, krijgt dus niets via Oosthoek.
  assert.deepEqual(central.map((j) => j.to), [o1.email], "Oosthoek: alleen wie niet eerst bij Hemelrijk inschreef");
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id WHERE s.kind = 'definitief' AND r.email = ?").get(h1.email).n,
    1,
    "één bericht voor het adres in beide wijken",
  );
  assert.ok(central.every((j) => j.fromName === "VZW Wijkvereniging Oosthoek"));
  // Hemelrijk is nog niet verbonden: die berichten wachten, met de reden in de historiek.
  let history = (await who("hoofd").get(`nieuwsbrieven/${joint.id}/historiek`)).data;
  let final = history.find((s) => s.kind === "definitief");
  assert.deepEqual(
    final.recipients.filter((r) => r.status === "wachtend").map((r) => [r.email, r.sender, r.senderName, r.waiting]),
    [[h1.email, "hemelrijk", "Wijk Hemelrijk", "Wacht op verbinding Hemelrijk"]],
  );
  assert.equal(final.recipients.find((r) => r.status === "overgeslagen").reason, "Wijk nog niet gekend");
  await reportNewsletters(env, okAll(central), CENTRAL);

  // Hemelrijk koppelt, maar pauzeert: dan alleen de testmail.
  await connectHemelrijk(who);
  sqlite.exec("UPDATE mail_connections SET sending = 0 WHERE association_id = 'hemelrijk'");
  const paused = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(paused.map((j) => [j.to, j.fromName, j.subject.startsWith("TEST – ")]), [["test@example.org", "Wijk Hemelrijk", true]]);
  history = (await who("hoofd").get(`nieuwsbrieven/${joint.id}/historiek`)).data;
  final = history.find((s) => s.kind === "definitief");
  assert.equal(final.recipients.find((r) => r.status === "wachtend").waiting, "Wacht: verzending Hemelrijk staat op pauze");
  sqlite.exec("UPDATE mail_connections SET sending = 1 WHERE association_id = 'hemelrijk'");
  const own = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(own.map((j) => [j.to, j.fromName]), [[h1.email, "Wijk Hemelrijk"]]);
  assert.ok(!own[0].images.some((i) => i.cid === "oosthoek-logo"), "geen logo van Oosthoek");
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "Oosthoek neemt niets van Hemelrijk over");

  // Onzeker ≠ mislukt: een verlopen lease wordt onzeker en gaat nooit vanzelf opnieuw; "opnieuw" raakt alleen mislukte.
  sqlite.exec("UPDATE comm_recipients SET lease_until = '2000-01-01T00:00:00.000Z' WHERE status = 'in_verwerking'");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), []);
  assert.equal(sqlite.prepare("SELECT status FROM comm_recipients WHERE id = ?").get(own[0].recipientId).status, "onzeker");
  assert.equal((await who("hoofd").post(`verzendingen/${final.id}/opnieuw`, { confirm: "OPNIEUW" })).data.requeued, 0);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "onzeker wordt nooit opnieuw verstuurd");
  assert.equal(await reportNewsletters(env, okAll(own), CENTRAL), 0, "een late melding van een andere verbinding telt niet");

  const connections = (await who("hoofd").raw("GET", "garage/mailverbindingen")).data.connections;
  const hem = connections.find((c) => c.associationId === "hemelrijk");
  assert.deepEqual([hem.state, hem.counts.onzeker, hem.counts.wachtend], ["verbonden", 2, 0]);
  const oost = connections.find((c) => c.associationId === "oosthoek");
  assert.deepEqual([oost.state, oost.counts.aanvaard], ["verbonden", 2]);
});

test("gezamenlijke mail met persoonlijke gegevens: elke inschrijving apart, elk via de eigen wijk; ontvangers tonen één adres per algemene mail", async () => {
  const { env, users, reg } = setup();
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const o1 = reg("oosthoek", "goedgekeurd");
  reg("hemelrijk", "goedgekeurd", undefined, o1.email);
  const who = await as(env, users);
  const general = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: null })).data;
  const g = (await who("hoofd").get(`nieuwsbrieven/${general.id}/ontvangers`)).data;
  assert.deepEqual(g.rows.filter((r) => r.state === "ok").map((r) => [r.email, r.sender]), [[o1.email, "oosthoek"]], "oudste inschrijving = Oosthoek");
  assert.equal(g.merged, 1);
  const personal = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "deelnamebevestiging", associationId: null })).data;
  const p = (await who("hoofd").get(`nieuwsbrieven/${personal.id}/ontvangers`)).data;
  assert.deepEqual(
    p.rows.filter((r) => r.state === "ok").map((r) => r.sender).sort(),
    ["hemelrijk", "oosthoek"],
    "deelnamebevestiging: per inschrijving, nooit samengevoegd",
  );
});

test("Gmail Hemelrijk tijdelijk onbereikbaar: foutmelding van het script = mislukt (wijk ziet het); opnieuw = weer via Hemelrijk, nooit via Oosthoek", async () => {
  const { sqlite, env, users, reg } = setup();
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const h1 = reg("hemelrijk");
  const who = await as(env, users);
  await connectHemelrijk(who);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  assert.equal((await approveAndSend(who("hemelrijk"), mail.id)).status, 200);
  const first = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(first.map((j) => j.to), [h1.email]);
  // Gmail van Hemelrijk antwoordt niet: het script meldt een fout.
  const failed = first.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: false, error: "Service unavailable" }));
  assert.equal(await reportNewsletters(env, failed, HEMELRIJK), 1, "de melding van de eigen verbinding telt");
  let final = (await who("hemelrijk").get(`nieuwsbrieven/${mail.id}/historiek`)).data.find((s) => s.kind === "definitief");
  assert.deepEqual(final.recipients.map((r) => r.status), ["mislukt"]);
  const hem = (await who("hemelrijk").raw("GET", "garage/mailverbindingen")).data.connections.find((c) => c.associationId === "hemelrijk");
  assert.equal(hem.counts.mislukt, 1, "de wijk ziet de mislukte mail");
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "Oosthoek neemt de mislukte mail nooit over");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "mislukt gaat niet vanzelf opnieuw");
  // Na herstel: "opnieuw" zet alleen de mislukte terug; die vertrekt weer via Hemelrijk.
  assert.equal((await who("hemelrijk").post(`verzendingen/${final.id}/opnieuw`, { confirm: "OPNIEUW" })).data.requeued, 1);
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), []);
  const again = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(again.map((j) => [j.to, j.fromName]), [[h1.email, "Wijk Hemelrijk"]]);
  await reportNewsletters(env, okAll(again), HEMELRIJK);
  final = (await who("hemelrijk").get(`nieuwsbrieven/${mail.id}/historiek`)).data.find((s) => s.kind === "definitief");
  assert.deepEqual(final.recipients.map((r) => r.status), ["aanvaard"]);
  // Logboek (§18): wie goedkeurde, verstuurde en opnieuw zette; alleen het mailnummer en de wijk, geen adressen.
  const audit = sqlite.prepare("SELECT action, target, association_id, user_id FROM admin_audit WHERE target = ? ORDER BY id").all(`mail ${mail.id}`);
  assert.deepEqual(audit.map((a) => a.action), ["mail goedgekeurd", "mail verstuurd", "mislukte mails opnieuw"]);
  assert.ok(audit.every((a) => a.association_id === "hemelrijk" && a.user_id !== null));
  assert.ok(!JSON.stringify(audit).includes("@"), "geen e-mailadres in het logboek");
});

test("achterwaarts compatibel: het live Apps Script van Oosthoek (da52a5c, zonder quotum en account) werkt na 0024 en 0025 ongewijzigd", async () => {
  const { env, users, reg } = setup();
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const o1 = reg("oosthoek");
  const h1 = reg("hemelrijk");
  const who = await as(env, users);
  for (const wijk of ["oosthoek", "hemelrijk"]) {
    const mail = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: wijk })).data;
    assert.equal((await approveAndSend(who("hoofd"), mail.id)).status, 200);
  }
  // Exact de aanvragen van de live scriptversie (git show da52a5c:mail/apps-script.js, regels 83 en 89): alleen max en results.
  const post = (handler, body) =>
    handler({
      request: new Request("https://site.example/api/mail/nieuwsbrief/x", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.MAIL_API_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    });
  const queue = await post(newsletterQueue, { max: 20 });
  assert.equal(queue.status, 200);
  const jobs = (await queue.json()).jobs;
  assert.deepEqual(jobs.map((j) => [j.to, j.fromName]), [[o1.email, "VZW Wijkvereniging Oosthoek"]], "alleen Oosthoek; Hemelrijk wacht op de eigen verbinding");
  assert.ok(!jobs.some((j) => j.to === h1.email));
  const result = await post(newsletterResult, { results: jobs.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: true, at: new Date().toISOString() })) });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).updated, 1);
  const oost = (await who("hoofd").raw("GET", "garage/mailverbindingen")).data.connections.find((c) => c.associationId === "oosthoek");
  assert.equal(oost.counts.aanvaard, 1);
  assert.equal(oost.state, "verbonden", "ook zonder quotum en account telt het laatste contact");
});

test("beelden voor het script: een verbinding alleen die van de eigen mails; Sinterklaasbeelden alleen centraal", async () => {
  const { sqlite, env, users } = setup();
  const files = new Map();
  env.MEDIA = {
    getWithMetadata: async (k) =>
      files.has(k) ? { value: new Blob([files.get(k)]).stream(), metadata: { type: "image/jpeg", size: 3 } } : { value: null, metadata: null },
  };
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  const image = (eventId, newsletterId) => {
    const key = `nieuwsbrief-${randomUUID()}-mail.jpg`;
    files.set(key, new Uint8Array([1, 2, 3]));
    sqlite
      .prepare(
        `INSERT INTO comm_images (event_id, year, newsletter_id, original_key, original_type, original_bytes, original_sha256, mail_key, mail_type,
           mail_bytes, mail_sha256, width, height, created_at)
         VALUES (?, 2027, ?, ?, 'image/jpeg', 3, 'x', ?, 'image/jpeg', 3, 'x', 1, 1, '2027-01-01T00:00:00.000Z')`,
      )
      .run(eventId, newsletterId, `origineel-${key}`, key);
    return key;
  };
  const garageKey = image(EVENT, mail.id);
  const sinterklaasKey = image("sinterklaas-2026", 1);
  assert.equal((await serveScriptImage(env, garageKey, HEMELRIJK)).status, 200);
  assert.equal((await serveScriptImage(env, garageKey, CENTRAL)).status, 403, "Oosthoek: geen beeld van een Hemelrijkmail");
  assert.equal((await serveScriptImage(env, sinterklaasKey, CENTRAL)).status, 200);
  assert.equal((await serveScriptImage(env, sinterklaasKey, HEMELRIJK)).status, 403);
  assert.equal((await serveScriptImage(env, "nieuwsbrief-onbekend-mail.jpg", HEMELRIJK)).status, 404);
});

test("persoonlijke velden per inschrijving; transactioneel negeert de afmeldlijst (bedankmail niet); datum met status", async () => {
  const { sqlite, env, users, reg } = setup();
  const a1 = reg("hemelrijk", "goedgekeurd");
  const a2 = reg("hemelrijk", "goedgekeurd", undefined, a1.email);
  sqlite.prepare("INSERT INTO comm_unsubscribes (email, created_at) VALUES (?, ?)").run(a1.email, "2026-01-01T00:00:00.000Z");
  sqlite.prepare("UPDATE garage_events SET event_date = '2027-05-02', start_time = '09:00', end_time = '16:00' WHERE id = ?").run(EVENT);
  const who = await as(env, users);
  const thanks = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "bedankmail", associationId: "hemelrijk" })).data;
  assert.deepEqual((await who("hemelrijk").get(`nieuwsbrieven/${thanks.id}/ontvangers`)).data.rows.map((r) => r.state), ["afgemeld"]);
  assert.equal(thanks.mail.transactional, false);

  const approval = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "deelnamebevestiging", associationId: "hemelrijk" })).data;
  assert.ok(hasPersonalFields(approval.content) && perRegistration(approval.content));
  const rows = (await who("hemelrijk").get(`nieuwsbrieven/${approval.id}/ontvangers`)).data.rows;
  assert.deepEqual(rows.map((r) => [r.state, r.registrationId, r.sender]), [["ok", a1.id, "hemelrijk"], ["ok", a2.id, "hemelrijk"]], "een eigen bericht per inschrijving");
  const sender = approval.mail.senders[0];
  assert.deepEqual([approval.mail.senders.length, sender.associationId, sender.name, approval.mail.transactional], [1, "hemelrijk", "Wijk Hemelrijk", true]);
  assert.deepEqual([sender.values.voornaam, sender.values.datum, sender.values.locatienummer], ["Sam", "zondag 2 mei 2027 (voorlopige datum, kan nog wijzigen)", "H-001"]);
  assert.equal((await approveAndSend(who("hemelrijk"), approval.id)).status, 200);
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => j.to), [a1.email, a1.email]);
  assert.ok(jobs[0].html.includes("GV27-0001") && jobs[1].html.includes("GV27-0002"), "elk het eigen nummer");
  assert.ok(jobs.every((j) => j.text.includes("Datum: zondag 2 mei 2027 (voorlopige datum")), "datum niet bevestigd: als voorlopig in de mail");
  assert.ok(jobs.every((j) => !j.text.includes("afmelden")), "transactioneel: geen afmeldregel");
  assert.ok(jobs.every((j) => j.text.includes("Verkooplocatie: volgt na goedkeuring")));

  // Migratie 0025 (andere stroom) voegt date_confirmed toe: pas dan staan datum en uren erin.
  if (!sqlite.prepare("SELECT 1 FROM pragma_table_info('garage_events') WHERE name = 'date_confirmed'").get())
    sqlite.exec("ALTER TABLE garage_events ADD COLUMN date_confirmed INTEGER NOT NULL DEFAULT 0");
  sqlite.prepare("UPDATE garage_events SET date_confirmed = 1 WHERE id = ?").run(EVENT);
  const values = (await who("hemelrijk").get(`nieuwsbrieven/${approval.id}`)).data.mail.senders[0].values;
  assert.deepEqual([values.datum, values.uren], ["zondag 2 mei 2027 (bevestigd)", "van 09:00 tot 16:00"]);
  assert.deepEqual(
    [garageValues({ title: "x", year: 2027, date: null, startTime: null, endTime: null, confirmed: true }, null).datum, sampleValues({ title: "x", year: 2027, date: null, startTime: null, endTime: null }, null).inschrijvingsnummer],
    ["volgt nog", "GV27-0001"],
  );
});

test("automatische deelnamebevestiging: één keer per goedgekeurde inschrijving, via de eigen wijk, alleen met alles aan", async () => {
  const { sqlite, env, users, reg } = setup();
  const already = reg("hemelrijk", "goedgekeurd");
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "deelnamebevestiging", associationId: "hemelrijk" })).data;
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/goedkeuren`, { version: mail.version })).status, 200);
  sqlite.prepare("UPDATE garage_events SET confirm_mail = 1 WHERE id = ?").run(EVENT);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "schakelaar van de wijk uit: niets");
  sqlite.exec("UPDATE mail_connections SET auto_approval = 1");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "geen mail achteraf voor wie al goedgekeurd was");
  const next = reg("hemelrijk");
  const oost = reg("oosthoek");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "nog niet goedgekeurd");
  sqlite.prepare("UPDATE garage_registrations SET status = 'goedgekeurd' WHERE id IN (?, ?)").run(next.id, oost.id);
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "Oosthoek: geen goedgekeurde deelnamebevestiging, en nooit die van Hemelrijk");
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => [j.to, j.subject]), [[next.email, "Je deelname aan Garageverkoop 2027 is bevestigd"]]);
  sqlite.prepare("UPDATE garage_registrations SET status = 'bevestigd' WHERE id = ?").run(next.id);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "van goedgekeurd naar bevestigd: niet nog eens");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_garage_approvals WHERE send_id IS NOT NULL").get().n, 1);
  assert.equal(sqlite.prepare("SELECT newsletter_id FROM comm_garage_approvals WHERE registration_id = ?").get(already.id).newsletter_id, null);
  assert.equal(sqlite.prepare("SELECT newsletter_id FROM comm_garage_approvals WHERE registration_id = ?").get(oost.id).newsletter_id, null);
  const history = (await who("hemelrijk").get(`nieuwsbrieven/${mail.id}/historiek`)).data;
  assert.deepEqual([history[0].confirmation, history[0].mode], [true, "automatisch"]);
});

test("testmail van een verbinding: alleen via die wijk; de systeemmail staat in geen enkele lijst", async () => {
  const { env, users } = setup();
  const who = await as(env, users);
  const first = await who("hemelrijk").raw("POST", "garage/mailverbindingen/hemelrijk/testmail", {});
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.recipients, 1);
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "nooit via Oosthoek");
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => [j.to, j.fromName]), [[users.hemelrijk.email, "Wijk Hemelrijk"]]);
  assert.match(jobs[0].subject, /^TEST – Testmail van de e-mailverbinding van Wijk Hemelrijk$/);
  assert.equal((await who("hemelrijk").raw("POST", "garage/mailverbindingen/hemelrijk/testmail", {})).status, 409, "er loopt er al een");
  await reportNewsletters(env, okAll(jobs), HEMELRIJK);
  assert.equal((await who("hemelrijk").raw("POST", "garage/mailverbindingen/hemelrijk/testmail", { to: "ander@example.org" })).status, 200);
  assert.ok((await who("legacy").raw("GET", "communicatie/nieuwsbrieven")).data.every((n) => !n.eventId.startsWith("mailverbinding-")));
  assert.ok((await who("legacy").raw("GET", "communicatie/evenementen")).data.every((e) => !e.id.startsWith("mailverbinding-")));
  assert.equal((await who("legacy").raw("POST", "communicatie/nieuwsbrieven", { eventId: "mailverbinding-hemelrijk", kind: "mededeling" })).status, 400);
  assert.deepEqual((await who("hemelrijk").get(`nieuwsbrieven?evenement=${EVENT}`)).data, []);
});

test("deelnemer zonder wijk: een bericht aan die ene deelnemer vertrekt nooit via Oosthoek, ook niet als de wijk na het plannen gewist werd (review A2)", async () => {
  const { sqlite, env, users, reg } = setup();
  const loose = reg(null, "te_controleren");
  const h1 = reg("hemelrijk");
  const who = await as(env, users);
  assert.equal((await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "annulering", registrationId: loose.id })).status, 403, "alleen de hoofdbeheerder");
  const single = await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "annulering", registrationId: loose.id });
  assert.equal(single.status, 201, JSON.stringify(single.data));
  const seen = (await who("hoofd").get(`nieuwsbrieven/${single.data.id}/ontvangers`)).data;
  assert.deepEqual([seen.sendable, seen.noWijk], [0, 1]);
  assert.deepEqual(seen.rows.map((r) => [r.email, r.state, r.sender]), [[loose.email, "geen_wijk", null]], "wacht op controle, geen afzender");
  const approved = await who("hoofd").post(`nieuwsbrieven/${single.data.id}/goedkeuren`, { version: single.data.version });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  const sent = await who("hoofd").post(`nieuwsbrieven/${single.data.id}/versturen`, { version: approved.data.version, idempotencyKey: randomUUID() });
  assert.equal(sent.status, 409, "niets te versturen zolang de wijk niet gekend is");
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "nooit via Oosthoek");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), []);

  // Gepland met een wijk; daarna wordt de wijk leeggemaakt (adres bleek fout). Bij de start: geen afzender, overgeslagen.
  const planned = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "wijziging", registrationId: h1.id })).data;
  const ok = await who("hoofd").post(`nieuwsbrieven/${planned.id}/goedkeuren`, { version: planned.version });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const plan = await who("hoofd").post(`nieuwsbrieven/${planned.id}/plannen`, { version: ok.data.version, at: toBrusselsInput(new Date(Date.now() + 3600_000).toISOString()) });
  assert.equal(plan.status, 200, JSON.stringify(plan.data));
  sqlite.prepare("UPDATE garage_registrations SET association_id = NULL, status = 'te_controleren' WHERE id = ?").run(h1.id);
  sqlite.prepare("UPDATE comm_newsletters SET scheduled_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), planned.id);
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), [], "nooit via Oosthoek als vervangende afzender");
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "en ook niet meer via de vroegere wijk");
  // De mail hoort bij de wijk van het moment van aanmaken: zonder die wijk valt de deelnemer buiten de verzending,
  // en de historiek zegt dat er niemand was.
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id WHERE s.newsletter_id = ?").get(planned.id).n, 0);
  assert.ok(sqlite.prepare("SELECT 1 FROM comm_log WHERE newsletter_id = ? AND action = 'geplande verzending gestart' AND detail LIKE '%0 ontvanger(s)'").get(planned.id));
});

test("historiek per deelnemer: hetzelfde adres in twee wijken toont alleen de mails van de eigen wijk", async () => {
  const { env, users, reg } = setup();
  const h1 = reg("hemelrijk");
  const o1 = reg("oosthoek", "nieuw", undefined, h1.email);
  const h2 = reg("hemelrijk", "goedgekeurd", undefined, h1.email); // tweede inschrijving, zelfde adres, zelfde wijk
  const who = await as(env, users);
  const history = async (user, id) => (await who(user).get(`deelnemers/${id}/historiek`)).data.messages.map((m) => m.newsletterId);
  const oost = (await who("oosthoek").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "oosthoek" })).data;
  assert.equal((await approveAndSend(who("oosthoek"), oost.id)).status, 200);
  assert.deepEqual(await history("hemelrijk", h1.id), [], "geen mails van Oosthoek bij Hemelrijk");
  assert.deepEqual(await history("oosthoek", o1.id), [oost.id]);
  const hem = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  assert.equal((await approveAndSend(who("hemelrijk"), hem.id)).status, 200);
  assert.deepEqual(await history("hemelrijk", h1.id), [hem.id]);
  assert.deepEqual(await history("hemelrijk", h2.id), [hem.id], "één samengevoegde mail per adres en wijk: bij elke inschrijving van die wijk");
  assert.deepEqual(await history("oosthoek", o1.id), [oost.id]);
  assert.deepEqual(await history("hoofd", h1.id), [hem.id], "ook voor de hoofdbeheerder: per inschrijving alleen de eigen wijk");
});

test("groottecontrole bij goedkeuren telt het logo van de afzendende wijk (tot 1 MB), niet alleen het kleine Oosthoek-logo", async () => {
  const { sqlite, env, users } = setup();
  let logoSize = 1_000_000;
  env.MEDIA = { getWithMetadata: async () => ({ value: new Blob([new Uint8Array([1])]).stream(), metadata: { type: "image/png", size: logoSize } }) };
  sqlite.exec("UPDATE associations SET logo_key = 'garage/logo/hemelrijk/test' WHERE id = 'hemelrijk'");
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  // Twee grote foto's (samen 3 MB): met het Oosthoek-logo onder de 5 MB, met een wijklogo van 1 MB erover.
  const ids = [1, 2].map((n) =>
    Number(
      sqlite
        .prepare(
          `INSERT INTO comm_images (event_id, year, newsletter_id, original_key, original_type, original_bytes, original_sha256, mail_key, mail_type,
             mail_bytes, mail_sha256, width, height, created_at)
           VALUES (?, 2027, ?, ?, 'image/jpeg', 1500000, 'x', ?, 'image/jpeg', 1500000, 'x', 1200, 800, '2027-01-01T00:00:00.000Z')`,
        )
        .run(EVENT, mail.id, `origineel-groot-${n}`, `nieuwsbrief-groot-${n}-mail.jpg`).lastInsertRowid,
    ),
  );
  const content = { ...mail.content, images: ids.map((id) => ({ id, caption: "", alt: "Foto van de garageverkoop" })) };
  sqlite.prepare("UPDATE comm_newsletters SET content = ? WHERE id = ?").run(JSON.stringify(content), mail.id);
  const tooBig = await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/goedkeuren`, { version: mail.version });
  assert.equal(tooBig.status, 400, JSON.stringify(tooBig.data));
  assert.match(tooBig.data.message, /te groot/);
  logoSize = 20_000;
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${mail.id}/goedkeuren`, { version: mail.version })).status, 200, "klein wijklogo: past");
});

test("opmaak mislukt (database of logo-opslag hapert): niets verloren, nooit onzeker; volgende ronde vertrekken de berichten (review A4)", async (t) => {
  const { sqlite, env, users, reg } = setup();
  const h1 = reg("hemelrijk");
  const h2 = reg("hemelrijk", "goedgekeurd");
  const who = await as(env, users);
  const mail = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "praktisch", associationId: "hemelrijk" })).data;
  assert.equal((await approveAndSend(who("hemelrijk"), mail.id)).status, 200);
  const errors = t.mock.method(console, "error", () => {});
  // De database hapert alleen tijdens de opmaak (die leest de verzendactie op), dus ná het claimen.
  const db = env.DB;
  let broken = true;
  env.DB = {
    ...db,
    prepare: (sql) => {
      if (!broken || sql !== "SELECT * FROM comm_sends WHERE id = ?1") return db.prepare(sql);
      const fail = async () => {
        throw new Error("D1 hapert (test)");
      };
      return { bind: () => ({ first: fail, all: fail, run: fail }) };
    },
  };
  const rows = () =>
    sqlite
      .prepare("SELECT r.status, r.attempts, r.generation, r.lease_until FROM comm_recipients r JOIN comm_sends s ON s.id = r.send_id WHERE s.newsletter_id = ? ORDER BY r.id")
      .all(mail.id)
      .map((r) => [r.status, r.attempts, r.generation, r.lease_until]);
  const before = rows();
  assert.deepEqual(before.map((r) => r[0]), ["wachtend", "wachtend"]);
  assert.deepEqual(await claimNewsletters(env, 50, HEMELRIJK), [], "niets aan het script meegegeven");
  assert.equal(errors.mock.callCount(), 1, "de fout wordt gelogd");
  assert.deepEqual(rows(), before, "terug naar wachtend: zelfde poging, geen lease, dus nooit onzeker");
  broken = false;
  const jobs = await claimNewsletters(env, 50, HEMELRIJK);
  assert.deepEqual(jobs.map((j) => j.to), [h1.email, h2.email], "volgende ronde: gewoon verstuurd");
  assert.deepEqual(jobs.map((j) => j.generation), before.map((r) => r[2]), "dezelfde poging (zelfde verzendsleutel)");
  assert.equal(await reportNewsletters(env, okAll(jobs), HEMELRIJK), 2);

  // Logo van de wijk: met werkende opslag in de mail; hapert de opslag, dan vertrekt de mail zonder logo.
  sqlite.exec("UPDATE associations SET logo_key = 'garageverkoop-logo-hemelrijk.png' WHERE id = 'hemelrijk'");
  let storeDown = false;
  env.MEDIA = {
    getWithMetadata: async () => {
      if (storeDown) throw new Error("opslag hapert (test)");
      return { value: new Blob([new Uint8Array([1, 2, 3])]).stream(), metadata: { type: "image/png", size: 3 } };
    },
  };
  const second = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "herinnering", associationId: "hemelrijk" })).data;
  const testJob = async () => {
    assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${second.id}/test`, { version: second.version })).status, 200);
    const [job, ...rest] = await claimNewsletters(env, 50, HEMELRIJK);
    assert.equal(rest.length, 0);
    await reportNewsletters(env, okAll([job]), HEMELRIJK);
    return job;
  };
  const withLogo = await testJob();
  assert.ok(withLogo.images.some((i) => i.cid === "logo-hemelrijk"), JSON.stringify(withLogo.images));
  storeDown = true;
  const withoutLogo = await testJob();
  assert.equal(withoutLogo.to, users.hemelrijk.email, "de mail vertrekt toch");
  assert.ok(!withoutLogo.images.some((i) => i.cid === "logo-hemelrijk"), "zonder logo");
  assert.equal(errors.mock.callCount(), 1, "geen opmaakfout");
});

test("zonder migratie 0024: alles centraal zoals vroeger, geen automatische bevestigingen, geen wijksleutels", async () => {
  const { sqlite, env, users, reg } = setup({ without0024: true });
  env.MAIL_API_TOKEN = randomBytes(24).toString("hex");
  const h1 = reg("hemelrijk");
  reg("hemelrijk", "goedgekeurd", undefined, h1.email);
  const o1 = reg("oosthoek");
  reg(null);
  const who = await as(env, users);
  const joint = (await who("hoofd").post("nieuwsbrieven", { eventId: EVENT, template: "deelnamebevestiging", associationId: null })).data;
  assert.deepEqual(joint.mail.senders.map((s) => s.associationId), [null]);
  const seen = (await who("hoofd").get(`nieuwsbrieven/${joint.id}/ontvangers`)).data;
  assert.deepEqual([seen.sendable, seen.noWijk, seen.audience], [2, 1, undefined], "één bericht per adres; zonder wijk overgeslagen");
  assert.equal((await approveAndSend(who("hoofd"), joint.id)).status, 200);
  const jobs = await claimNewsletters(env, 50, CENTRAL);
  assert.deepEqual(jobs.map((j) => j.to).sort(), [h1.email, o1.email].sort());
  assert.ok(jobs.every((j) => j.fromName === "VZW Wijkvereniging Oosthoek"));
  assert.equal(await reportNewsletters(env, okAll(jobs), CENTRAL), 2);
  const history = (await who("hoofd").get(`nieuwsbrieven/${joint.id}/historiek`)).data;
  assert.ok(history[0].recipients.every((r) => r.sender === undefined && r.waiting === undefined));
  assert.equal((await scriptCaller(bearer(randomBytes(30).toString("base64url")), env)).status, 403);
  const list = (await who("hoofd").raw("GET", "garage/mailverbindingen")).data;
  assert.deepEqual([list.available, list.connections], [false, []]);
  assert.equal((await who("hoofd").raw("POST", "garage/mailverbindingen/hemelrijk/koppelsleutel", { confirm: true })).status, 503);
  // Automatische bevestigingen: uit (ze zouden via Oosthoek vertrekken).
  const receipt = (await who("hemelrijk").post("nieuwsbrieven", { eventId: EVENT, template: "inschrijvingsbevestiging", associationId: "hemelrijk" })).data;
  assert.equal((await who("hemelrijk").post(`nieuwsbrieven/${receipt.id}/goedkeuren`, { version: receipt.version })).status, 200);
  sqlite.prepare("UPDATE garage_events SET confirm_mail = 1 WHERE id = ?").run(EVENT);
  reg("hemelrijk", "nieuw", new Date(Date.now() + 1000).toISOString());
  assert.deepEqual(await claimNewsletters(env, 50, CENTRAL), []);
});

// De privacyverklaring belooft dat de code van de internetverbinding hoogstens een dag bewaard wordt, ook als er daarna
// geen nieuwe inschrijving of aanmelding meer komt. Op een echte SQLite-database in het geheugen (D1 is SQLite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { countPersonalData, eraseEvent, eraseExpired, eraseSteps } from "../server/wissen.ts";
import { registrationEvents } from "../src/inschrijving/evenementen.ts";

const dir = new URL("../migrations/", import.meta.url);

// Genoeg van de D1-interface voor eraseExpired.
function d1(db) {
  const prepare = (sql) => {
    const statement = {
      args: [],
      bind(...args) {
        statement.args = args;
        return statement;
      },
      run: async () => db.prepare(sql).run(...statement.args),
      first: async () => db.prepare(sql).get(...statement.args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...statement.args) }),
    };
    return statement;
  };
  return {
    prepare,
    batch: async (statements) => {
      for (const statement of statements) await statement.run();
    },
  };
}

test("de wachtrijronde ruimt misbruiklogboeken ouder dan een dag op, ook zonder nieuwe inschrijving of aanmelding", async () => {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort())
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  const hoursAgo = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
  const insertSubmit = db.prepare("INSERT INTO submit_log (client_key, created_at) VALUES (?1, ?2)");
  const insertLogin = db.prepare("INSERT INTO login_attempts (client_key, attempted_at) VALUES (?1, ?2)");
  insertSubmit.run("oud", hoursAgo(25));
  insertSubmit.run("recent", hoursAgo(23));
  insertLogin.run("oud", hoursAgo(25));
  insertLogin.run("recent", hoursAgo(23));

  await eraseExpired(d1(db));

  const keys = (table) => db.prepare(`SELECT client_key FROM ${table} ORDER BY client_key`).all().map((row) => row.client_key);
  assert.deepEqual(keys("submit_log"), ["recent"]);
  assert.deepEqual(keys("login_attempts"), ["recent"]);
});

// ---------- Aantallen vóór het wissen, logboek en het uitbreidingspunt eraseSteps ----------
function filled() {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(file, dir), "utf8"));
  const now = new Date().toISOString();
  // De databaseregels laten inschrijvingen alleen toe binnen een open periode: eerst open, na het vullen dicht.
  const opens = new Date(Date.now() - 86400_000).toISOString();
  const closes = new Date(Date.now() + 86400_000).toISOString();
  db.exec(`INSERT INTO events (id, capacity, capacity_limited, status, registration_opens_at, registration_closes_at) VALUES ('sinterklaas-2027', 0, 0, 'open', '${opens}', '${closes}'), ('sinterklaas-2026', 0, 0, 'open', '${opens}', '${closes}')`);
  const reg = db.prepare("INSERT INTO registrations (event_id, submission_id, seq, reference, parent_name, email, street, house_number, address_key, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'Fictiefstraat', '1', ?7, ?8, ?8)");
  reg.run("sinterklaas-2027", "a", 1, "SINT27-0001", "Fictieve ouder A", "Gezin@Example.invalid", "fictiefstraat|1|", now);
  reg.run("sinterklaas-2027", "b", 2, "SINT27-0002", "Fictieve ouder B", "gezin@example.invalid", "fictiefstraat|2|", now);
  reg.run("sinterklaas-2026", "c", 1, "SINT26-0001", "Fictieve ouder C", "ander@example.invalid", "fictiefstraat|3|", now);
  const child = db.prepare("INSERT INTO participants (registration_id, event_id, name, age, child_key, created_at, updated_at) VALUES (?1, ?2, ?3, 6, ?4, ?5, ?5)");
  child.run(1, "sinterklaas-2027", "Fictief kind A", "a|1", now);
  child.run(1, "sinterklaas-2027", "Fictief kind B", "b|1", now);
  child.run(2, "sinterklaas-2027", "Fictief kind C", "c|2", now);
  child.run(3, "sinterklaas-2026", "Fictief kind D", "d|3", now);
  db.exec(`INSERT INTO mail_outbox (registration_id, status, next_attempt_at) VALUES (1, 'sent', '${now}'), (2, 'pending', '${now}')`);
  db.exec(`INSERT INTO address_locations (event_id, address_key, status, lat, lon, checked_at) VALUES ('sinterklaas-2027', 'fictiefstraat|1|', 'gevonden', 51.3, 4.8, '${now}')`);
  db.exec("UPDATE events SET status = 'closed'");
  return db;
}

test("aantallen vóór het wissen: per soort, alleen het gevraagde evenement, e-mailadressen ontdubbeld", async () => {
  const db = filled();
  assert.deepEqual(await countPersonalData(d1(db), "sinterklaas-2027"), {
    children: 3,
    mailRecords: 2,
    registrations: 2,
    emails: 1, // dezelfde ouder met hoofdletters telt één keer
    addresses: 2,
    newsletterRecords: 0,
    addressLocations: 1,
  });
  assert.equal((await countPersonalData(d1(db), "sinterklaas-2026")).children, 1);
  assert.deepEqual(Object.values(await countPersonalData(d1(db), "bestaat-niet")), [0, 0, 0, 0, 0, 0, 0]);
});

test("wissen: persoonsgegevens weg, historiek blijft, één logregel met aantallen (zonder persoonsgegevens)", async () => {
  const db = filled();
  const counts = await eraseEvent(d1(db), "sinterklaas-2027", "handmatig");
  assert.equal(counts.children, 3);
  assert.deepEqual(await countPersonalData(d1(db), "sinterklaas-2027"), { children: 0, mailRecords: 2, registrations: 0, emails: 0, addresses: 0, newsletterRecords: 0, addressLocations: 0 });
  // Leeftijden en aantallen blijven; de mailwachtrij verliest alleen wat nog moest vertrekken.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM participants WHERE event_id = 'sinterklaas-2027' AND age = 6").get().n, 3);
  assert.deepEqual(db.prepare("SELECT status FROM mail_outbox ORDER BY id").all().map((r) => r.status), ["sent", "failed"]);
  // Een ander evenement blijft onaangeroerd.
  assert.equal(db.prepare("SELECT parent_name FROM registrations WHERE event_id = 'sinterklaas-2026'").get().parent_name, "Fictieve ouder C");
  assert.equal(db.prepare("SELECT personal_data_erased_at FROM events WHERE id = 'sinterklaas-2026'").get().personal_data_erased_at, null);
  const log = db.prepare("SELECT kind, event_id, detail FROM erase_log").all();
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].kind, log[0].event_id], ["gewist-handmatig", "sinterklaas-2027"]);
  assert.deepEqual(JSON.parse(log[0].detail), counts);
  assert.doesNotMatch(log[0].detail, /Fictieve|Fictief|example|straat/i);
  // Nog eens wissen: geen tweede logregel.
  await eraseEvent(d1(db), "sinterklaas-2027", "handmatig");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM erase_log").get().n, 1);
});

test("automatisch wissen: alleen met akkoord en op de wisdatum, en het logboek zegt automatisch", async () => {
  const db = filled();
  const original = { ...registrationEvents["sinterklaas-2026"] };
  try {
    registrationEvents["sinterklaas-2027"] = { ...original, id: "sinterklaas-2027", deleteBy: "2000-01-01", autoErase: false };
    registrationEvents["sinterklaas-2026"] = { ...original, deleteBy: "2999-01-01", autoErase: true };
    await eraseExpired(d1(db));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM erase_log").get().n, 0, "zonder akkoord of voor de wisdatum wist niets");
    registrationEvents["sinterklaas-2027"].autoErase = true;
    await eraseExpired(d1(db));
    assert.deepEqual(db.prepare("SELECT kind, event_id FROM erase_log").all().map((r) => ({ ...r })), [{ kind: "gewist-automatisch", event_id: "sinterklaas-2027" }]);
    assert.equal(db.prepare("SELECT personal_data_erased_at FROM events WHERE id = 'sinterklaas-2026'").get().personal_data_erased_at, null);
  } finally {
    registrationEvents["sinterklaas-2026"] = original;
    delete registrationEvents["sinterklaas-2027"];
  }
});

test("uitbreidingspunt: een extra stap in eraseSteps wordt geteld, gewist en gelogd, zonder iets anders aan te passen", async () => {
  const db = filled();
  db.exec("CREATE TABLE nieuwsbrief_verzonden (id INTEGER PRIMARY KEY, event_id TEXT NOT NULL, adres TEXT NOT NULL)");
  db.exec("INSERT INTO nieuwsbrief_verzonden (event_id, adres) VALUES ('sinterklaas-2027', 'a@example.invalid'), ('sinterklaas-2027', 'b@example.invalid'), ('sinterklaas-2026', 'c@example.invalid')");
  eraseSteps.push({
    key: "nieuwsbrief",
    labels: { newsletter: "Nieuwsbriefverzendingen" },
    count: (d, eventId) => d.prepare("SELECT COUNT(*) AS newsletter FROM nieuwsbrief_verzonden WHERE event_id = ?1").bind(eventId),
    erase: (d, eventId) => [d.prepare("DELETE FROM nieuwsbrief_verzonden WHERE event_id = ?1").bind(eventId)],
  });
  try {
    assert.equal((await countPersonalData(d1(db), "sinterklaas-2027")).newsletter, 2);
    await eraseEvent(d1(db), "sinterklaas-2027", "handmatig");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM nieuwsbrief_verzonden WHERE event_id = 'sinterklaas-2027'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM nieuwsbrief_verzonden WHERE event_id = 'sinterklaas-2026'").get().n, 1);
    assert.equal(JSON.parse(db.prepare("SELECT detail FROM erase_log").get().detail).newsletter, 2);
  } finally {
    eraseSteps.pop();
  }
});

test("zonder migratie 0018 gaat het wissen gewoon door, zonder logboek", async () => {
  const db = filled();
  db.exec("DROP TABLE erase_log");
  await eraseEvent(d1(db), "sinterklaas-2027", "handmatig");
  assert.equal(db.prepare("SELECT parent_name FROM registrations WHERE submission_id = 'a'").get().parent_name, "[gewist]");
});

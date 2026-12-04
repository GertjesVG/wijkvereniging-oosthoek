// Garageverkoop (B1): wijktoewijzing tegen de 51 regels van migratie 0020, stabiele nummering, de openbare kaartfilter,
// rechten per rol, en wachtwoorden, activatiecodes en sessies van de beheeraccounts. Alleen fictieve gegevens en
// willekeurige proefwaarden; de database is een SQLite in het geheugen met alle migraties.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, mock, test } from "node:test";
import { assignAssociation, houseNumberValue, officialStreet, streetKey } from "../src/garage/wijk.ts";
import { STRATEN_BEERSE } from "../src/garage/straten-beerse.ts";
import {
  canEditIn,
  canSeeEvent,
  exportScope,
  formatLabel,
  mapPublic,
  personalScope,
  publicMap,
  referenceOf,
  registrationState,
  registrationVisible,
  seesUnassigned,
} from "../src/garage/regels.ts";
import { parseHouseNumber } from "../server/locaties.ts";
import { handleAdmin, validSession } from "../server/beheer.ts";
import {
  CODE_ALPHABET,
  PASSWORD_ALPHABET,
  actorFromCookie,
  cleanCode,
  createSession,
  createUserSession,
  newCode,
  newPassword,
  newSalt,
  passwordHash,
  passwordMatches,
} from "../server/toegang.ts";
import { ensureLocation, loadEvent } from "../server/garage.ts";
import { claimNewsletters, reportNewsletters } from "../server/communicatie.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

// Genoeg van de D1-interface: voorbereide statements, en batch = één transactie, net als D1.
function d1(sqlite) {
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const item of list) results.push(await item.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of files) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  return sqlite;
}

const rulesOf = (sqlite) =>
  sqlite
    .prepare("SELECT id, association_id, street, parity, from_number, to_number FROM association_streets ORDER BY id")
    .all()
    .map((r) => ({ id: r.id, associationId: r.association_id, street: r.street, parity: r.parity, from: r.from_number, to: r.to_number }));

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

// ---------- Wijktoewijzing ----------

test("migratie 0020: exact 51 straatregels (30 Oosthoek, 21 Hemelrijk), twee wijken, verenigingswachtwoord aan", () => {
  const sqlite = database();
  const rules = rulesOf(sqlite);
  assert.equal(rules.length, 51);
  assert.equal(rules.filter((r) => r.associationId === "oosthoek").length, 30);
  assert.equal(rules.filter((r) => r.associationId === "hemelrijk").length, 21);
  assert.deepEqual(sqlite.prepare("SELECT id, prefix FROM associations ORDER BY sort").all().map((r) => [r.id, r.prefix]), [["oosthoek", "O"], ["hemelrijk", "H"]]);
  assert.equal(sqlite.prepare("SELECT value FROM admin_settings WHERE key = 'legacy_login'").get().value, "1");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_events").get().n, 0, "geen jaar met verzonnen datum");
  assert.ok(rules.every((r) => sqlite.prepare("SELECT source FROM association_streets WHERE id = ?").get(r.id).source === "gemeente-beerse-2017"));
});

test("elke regel van de 51: een nummer binnen de regel hoort zeker bij de juiste wijk", () => {
  const rules = rulesOf(database());
  for (const rule of rules) {
    const numbers =
      rule.from === null
        ? ["1", "2", "15", "120A", "7 bus 2"]
        : [rule.from, rule.to, rule.from + 2 <= rule.to ? rule.from + 2 : rule.from].map(String);
    for (const n of numbers) {
      const result = assignAssociation(rules, rule.street, n);
      assert.equal(result.associationId, rule.associationId, `${rule.street} ${n}`);
      assert.equal(result.street, rule.street);
      assert.equal(result.reason, null);
    }
  }
});

test("gedeeltelijke straten, grensnummers en gaten volgens WIJKINDELING", () => {
  const rules = rulesOf(database());
  const wijk = (street, n) => assignAssociation(rules, street, String(n)).associationId;
  const cases = [
    // Steenbakkersdam: 10 tot 48 (even en oneven) Oosthoek; 1-9 Heilaar.
    ["Steenbakkersdam", 9, null], ["Steenbakkersdam", 10, "oosthoek"], ["Steenbakkersdam", 11, "oosthoek"], ["Steenbakkersdam", 48, "oosthoek"], ["Steenbakkersdam", 49, null],
    // Steenovensstraat: 51-57 oneven en 46-68 even Oosthoek; 1-45 oneven en 2-44 even Krommenhof; 47 en 49 = gat.
    ["Steenovensstraat", 45, null], ["Steenovensstraat", 47, null], ["Steenovensstraat", 49, null], ["Steenovensstraat", 51, "oosthoek"],
    ["Steenovensstraat", 57, "oosthoek"], ["Steenovensstraat", 59, null], ["Steenovensstraat", 44, null], ["Steenovensstraat", 46, "oosthoek"],
    ["Steenovensstraat", 68, "oosthoek"], ["Steenovensstraat", 70, null], ["Steenovensstraat", 53, "oosthoek"], ["Steenovensstraat", 52, "oosthoek"],
    // Antwerpseweg: 2-76 even Hemelrijk; 78 = gat; oneven nooit Hemelrijk.
    ["Antwerpseweg", 2, "hemelrijk"], ["Antwerpseweg", 76, "hemelrijk"], ["Antwerpseweg", 78, null], ["Antwerpseweg", 80, null], ["Antwerpseweg", 1, null], ["Antwerpseweg", 75, null], ["Antwerpseweg", 101, null],
    // Brugstraat: 47-65 oneven en 48-78 even.
    ["Brugstraat", 35, null], ["Brugstraat", 45, null], ["Brugstraat", 47, "hemelrijk"], ["Brugstraat", 65, "hemelrijk"], ["Brugstraat", 67, null],
    ["Brugstraat", 46, null], ["Brugstraat", 48, "hemelrijk"], ["Brugstraat", 78, "hemelrijk"], ["Brugstraat", 80, null],
    // Nieuwe Dreef: 1 (oneven) en 2-38 even; 3-9 = gat; 40 Westhoek.
    ["Nieuwe Dreef", 1, "hemelrijk"], ["Nieuwe Dreef", 3, null], ["Nieuwe Dreef", 9, null], ["Nieuwe Dreef", 11, null],
    ["Nieuwe Dreef", 2, "hemelrijk"], ["Nieuwe Dreef", 38, "hemelrijk"], ["Nieuwe Dreef", 40, null],
    // Sint-Corneliusstraat: 45-87 oneven en 54-72 even; 37-43 oneven en 46-52 even = gat.
    ["Sint-Corneliusstraat", 35, null], ["Sint-Corneliusstraat", 37, null], ["Sint-Corneliusstraat", 43, null], ["Sint-Corneliusstraat", 45, "hemelrijk"],
    ["Sint-Corneliusstraat", 87, "hemelrijk"], ["Sint-Corneliusstraat", 89, null], ["Sint-Corneliusstraat", 46, null], ["Sint-Corneliusstraat", 52, null],
    ["Sint-Corneliusstraat", 54, "hemelrijk"], ["Sint-Corneliusstraat", 72, "hemelrijk"], ["Sint-Corneliusstraat", 74, null],
  ];
  for (const [street, n, expected] of cases) assert.equal(wijk(street, n), expected, `${street} ${n}`);
  const gap = assignAssociation(rules, "Antwerpseweg", "78");
  assert.equal(gap.street, "Antwerpseweg");
  assert.match(gap.reason, /valt buiten/);
});

test("schrijfwijzen, letters en bus; onbekende straten en de niet-Hemelrijkstraten uit de voorlopige lijst", () => {
  const rules = rulesOf(database());
  assert.deepEqual(assignAssociation(rules, "dr paul janssenstraat", "4"), { associationId: "oosthoek", street: "Dr. Paul Janssenstraat", matches: 1, reason: null });
  assert.equal(assignAssociation(rules, "Sint Lambertusstraat", "3").associationId, "hemelrijk");
  assert.equal(assignAssociation(rules, "  SINT-LAMBERTUSSTRAAT ", "3").street, "Sint-Lambertusstraat");
  assert.equal(assignAssociation(rules, "Steenovensstraat", "51B").associationId, "oosthoek");
  assert.equal(assignAssociation(rules, "Steenovensstraat", "47 bus 2").associationId, null);
  assert.equal(assignAssociation(rules, "Brugstraat", "geen nummer").associationId, null);
  for (const street of ["Salamanderstraat", "Kikkerstraat", "Tempelstraat", "Bestaatnietstraat", ""]) {
    const result = assignAssociation(rules, street, "5");
    assert.equal(result.associationId, null, street);
    assert.equal(result.street, null);
    assert.match(result.reason, /stratenlijst/);
  }
});

test("een wijk die niet meedoet telt niet; twee passende regels = te controleren", () => {
  const rules = rulesOf(database());
  assert.equal(assignAssociation(rules, "Stadionlaan", "10", ["oosthoek"]).associationId, null);
  assert.equal(assignAssociation(rules, "Zandstraat", "10", ["oosthoek"]).associationId, "oosthoek");
  const double = [...rules, { associationId: "oosthoek", street: "Stadionlaan", parity: "even", from: 2, to: 20 }];
  const result = assignAssociation(double, "Stadionlaan", "10");
  assert.equal(result.associationId, null);
  assert.equal(result.matches, 2);
  assert.equal(assignAssociation(double, "Stadionlaan", "11").associationId, "hemelrijk");
});

test("huisnummer als getal = de cijfers van parseHouseNumber; straatsleutel zonder accenten en leestekens", () => {
  for (const raw of ["12", "12A", "12 a", "12 bus 3", "12/3", "12-3", "007", " 51b", "12 bte 3"])
    assert.equal(houseNumberValue(raw), Number(/^\d+/.exec(parseHouseNumber(raw).number)[0]), raw);
  assert.equal(houseNumberValue("bus 3"), null);
  assert.equal(streetKey("Dr. Paul Janssenstraat"), streetKey("dr paul  janssen-straat"));
  assert.equal(streetKey("Édward Woutersstraat"), "edwardwoutersstraat");
});

// ---------- Publicatie en kaartfilter ----------

const timing = (over = {}) => ({
  status: "gepland",
  event_date: "2027-05-01",
  reg_opens_at: "2027-03-01T00:00:00.000Z",
  reg_closes_at: "2027-04-20T00:00:00.000Z",
  conditions_text: "Voorwaarden",
  conditions_version: "v1",
  map_published_at: null,
  map_publish_at: null,
  ...over,
});

test("inschrijven open alleen gepland, met datum, periode en voorwaarden; begin inbegrepen, einde niet", () => {
  const now = "2027-03-10T10:00:00.000Z";
  assert.equal(registrationState(timing(), now), "open");
  assert.equal(registrationState(timing(), "2027-03-01T00:00:00.000Z"), "open");
  assert.equal(registrationState(timing(), "2027-04-20T00:00:00.000Z"), "closed");
  assert.equal(registrationState(timing(), "2027-02-28T23:59:59.999Z"), "upcoming");
  for (const over of [{ status: "concept" }, { status: "afgesloten" }, { event_date: null }, { reg_opens_at: null }, { conditions_text: null }, { conditions_version: null }])
    assert.equal(registrationState(timing(over), now), "closed", JSON.stringify(over));
});

test("kaart openbaar: gepland én (gepubliceerd of publicatiemoment voorbij)", () => {
  assert.equal(mapPublic(timing(), "2027-04-01T00:00:00.000Z"), false);
  assert.equal(mapPublic(timing({ map_published_at: "2027-04-01T00:00:00.000Z" })), true);
  assert.equal(mapPublic(timing({ map_publish_at: "2027-04-25T08:00:00.000Z" }), "2027-04-25T07:59:59.999Z"), false);
  assert.equal(mapPublic(timing({ map_publish_at: "2027-04-25T08:00:00.000Z" }), "2027-04-25T08:00:00.000Z"), true);
  assert.equal(mapPublic(timing({ status: "concept", map_published_at: "2027-04-01T00:00:00.000Z" })), false);
  assert.equal(mapPublic(timing({ status: "afgesloten", map_published_at: "2027-04-01T00:00:00.000Z" })), false);
});

test("openbare kaartfilter: alleen goedgekeurd/bevestigd, publiek, adresmelding aanvaard, niet ingetrokken, meedoende wijk; alleen toegelaten velden", () => {
  const associations = [
    { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", sort: 1 },
    { id: "hemelrijk", name: "Wijk Hemelrijk", color: null, sort: 2 },
  ];
  const loc = (id, association_id, seq, street) => ({ id, association_id, label: `${association_id === "oosthoek" ? "O" : "H"}-00${seq}`, seq, street, house_number: String(id), box: null, lat: 51.3, lon: 4.8 });
  const locations = [loc(1, "oosthoek", 1, "Zandstraat"), loc(2, "oosthoek", 2, "Opstal"), loc(3, "hemelrijk", 1, "Stadionlaan"), loc(4, "hemelrijk", 2, "Laakstraat"), loc(5, "oosthoek", 3, "Veldstraat"), loc(6, "oosthoek", 4, "Leemstraat"), loc(7, "oosthoek", 5, "Gorenstraat")];
  const reg = (location_id, over = {}) => ({ location_id, status: "goedgekeurd", publish: 1, address_notice_ack_at: "2027-03-02T10:00:00.000Z", publication_withdrawn_at: null, erased_at: null, categories: '["boeken"]', ...over });
  const registrations = [
    reg(1),
    reg(1, { status: "bevestigd", categories: '["Boeken","speelgoed"]' }),
    reg(2, { status: "nieuw" }),
    reg(3),
    reg(4, { publish: 0 }),
    reg(5, { address_notice_ack_at: null }),
    reg(6, { publication_withdrawn_at: "2027-04-01T00:00:00.000Z", publish: 0 }),
    reg(7, { status: "geannuleerd" }),
    { ...reg(null) },
  ];
  assert.deepEqual(publicMap(false, associations, locations, registrations), []);
  const shown = publicMap(true, associations, locations, registrations);
  assert.deepEqual(shown.map((l) => l.label), ["O-001", "H-001"]);
  assert.deepEqual(shown[0], { label: "O-001", street: "Zandstraat", number: "1", box: null, association: "Wijkvereniging Oosthoek", color: "#24583d", lat: 51.3, lon: 4.8, categories: ["boeken", "speelgoed"] });
  for (const l of shown) assert.deepEqual(Object.keys(l).sort(), ["association", "box", "categories", "color", "label", "lat", "lon", "number", "street"]);
  // Een wijk die niet (meer) meedoet: niet op de kaart.
  assert.deepEqual(publicMap(true, associations.slice(0, 1), locations, registrations).map((l) => l.label), ["O-001"]);
  assert.equal(registrationVisible(reg(1, { erased_at: "2028-01-01T00:00:00.000Z" })), false);
});

test("labels en inschrijvingsnummers", () => {
  assert.equal(formatLabel({ pattern: "{prefix}-{nr}", digits: 3 }, "O", 7), "O-007");
  assert.equal(formatLabel({ pattern: "{prefix}{nr}", digits: 2 }, "H", 123), "H123");
  assert.equal(referenceOf(2027, 1), "GV27-0001");
  assert.equal(referenceOf(2030, 12345), "GV30-12345");
});

// ---------- Rechten ----------

const actor = (role, associationId = null, rights = {}) => ({ id: 1, name: "Fictief", email: null, role, associationId, associationName: null, rights, legacy: false });
const ALL = ["oosthoek", "hemelrijk"];

test("rechten per rol: persoonsgegevens, wijzigen, export, jaren", () => {
  const main = actor("hoofdbeheerder");
  const hemelrijk = actor("garage_beheerder", "hemelrijk");
  const allSeeing = actor("garage_beheerder", "hemelrijk", { alle_wijken_lezen: true });
  const reader = actor("alleen_lezen", "oosthoek", { alle_wijken_lezen: true });
  assert.deepEqual(personalScope(main, ALL), ALL);
  assert.deepEqual(personalScope(hemelrijk, ALL), ["hemelrijk"]);
  assert.deepEqual(personalScope(allSeeing, ALL), ALL);
  assert.deepEqual(personalScope(reader, ALL), [], "alleen_lezen nooit persoonsgegevens, ook niet met alle_wijken_lezen");
  // Inschrijvingen zonder wijk: alleen de hoofdbeheerder, ook niet met alle_wijken_lezen (opdracht 04-12-2026).
  assert.deepEqual([seesUnassigned(main), seesUnassigned(hemelrijk), seesUnassigned(allSeeing), seesUnassigned(reader)], [true, false, false, false]);
  assert.deepEqual([canEditIn(hemelrijk, "hemelrijk"), canEditIn(hemelrijk, "oosthoek"), canEditIn(hemelrijk, null), canEditIn(allSeeing, "oosthoek"), canEditIn(reader, "oosthoek")], [true, false, false, false, false]);
  assert.deepEqual(exportScope(main, ALL), ALL);
  assert.deepEqual(exportScope(hemelrijk, ALL), ["hemelrijk"]);
  assert.equal(exportScope(hemelrijk, ALL, "oosthoek"), null);
  // Lezen van de andere wijk geeft op zichzelf geen export; pas met alle_wijken_exporteren erbij.
  assert.deepEqual(exportScope(allSeeing, ALL), ["hemelrijk"]);
  assert.equal(exportScope(allSeeing, ALL, "oosthoek"), null);
  const allExport = actor("garage_beheerder", "hemelrijk", { alle_wijken_lezen: true, alle_wijken_exporteren: true });
  assert.deepEqual(exportScope(allExport, ALL, "oosthoek"), ["oosthoek"]);
  assert.deepEqual(exportScope(actor("garage_beheerder", "hemelrijk", { alle_wijken_exporteren: true }), ALL), ["hemelrijk"], "export zonder leesrecht: alleen eigen wijk");
  assert.equal(exportScope(reader, ALL), null);
  // Jaren: een lege lijst geeft GEEN toegang (ook niet tot toekomstige edities); alle jaren alleen uitdrukkelijk.
  const limited = actor("garage_beheerder", "hemelrijk", { events: ["garageverkoop-2027"] });
  const everyYear = actor("garage_beheerder", "hemelrijk", { alle_jaren: true });
  assert.deepEqual([canSeeEvent(limited, "garageverkoop-2027"), canSeeEvent(limited, "garageverkoop-2028"), canSeeEvent(hemelrijk, "garageverkoop-2027")], [true, false, false]);
  assert.deepEqual([canSeeEvent(everyYear, "garageverkoop-2031"), canSeeEvent(main, "garageverkoop-2031")], [true, true]);
});

// ---------- Wachtwoorden, codes en sessies ----------

test("wachtwoord: 20 tekens uit het alfabet, gezouten SHA-256; activatiecode 12 tekens zonder 0/O/1/I", async () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const password = newPassword();
    assert.equal(password.length, 20);
    assert.ok([...password].every((c) => PASSWORD_ALPHABET.includes(c)));
    seen.add(password);
    const code = newCode();
    assert.equal(code.length, 12);
    assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
    assert.ok([...code].every((c) => CODE_ALPHABET.includes(c)));
  }
  assert.equal(seen.size, 50);
  assert.ok(20 * Math.log2(PASSWORD_ALPHABET.length) >= 100);
  assert.ok(Math.abs(12 * Math.log2(CODE_ALPHABET.length) - 60) < 1);
  const salt = newSalt();
  const password = newPassword();
  const hash = await passwordHash(salt, password);
  assert.equal(await passwordMatches(salt, hash, password), true);
  assert.equal(await passwordMatches(salt, hash, `${password}x`), false);
  assert.equal(await passwordMatches(newSalt(), hash, password), false, "ander zout = andere hash");
  assert.equal(await passwordMatches(null, null, password), false);
  assert.equal(cleanCode(" abcd-efgh jkmn "), "ABCDEFGHJKMN");
});

function userEnv() {
  const sqlite = database();
  const env = { DB: d1(sqlite), ADMIN_PASSWORD: randomBytes(24).toString("hex") };
  const add = (role, association = null, active = 1) =>
    Number(
      sqlite
        .prepare("INSERT INTO admin_users (name, email, association_id, role, secret_salt, secret_hash, active) VALUES (?, ?, ?, ?, 's', 'h', ?)")
        .run(`Fictief ${role}`, `${randomUUID()}@example.org`, association, role, active).lastInsertRowid,
    );
  return { sqlite, env, add };
}

test("sessie: gebruiker opnieuw gelezen; gedeactiveerd of versie verhoogd = meteen weg; vervalst of vervallen = weg", async () => {
  const { sqlite, env, add } = userEnv();
  const main = add("hoofdbeheerder");
  const garage = add("garage_beheerder", "hemelrijk");
  const now = Date.now();
  const cookie = async (id) => `oosthoek_beheer=${await createUserSession(env, id, 1, now)}`;
  const mainCookie = await cookie(main);
  const garageCookie = await cookie(garage);
  assert.equal((await actorFromCookie(env, mainCookie, now)).role, "hoofdbeheerder");
  assert.deepEqual(
    (({ id, role, associationId, legacy }) => ({ id, role, associationId, legacy }))(await actorFromCookie(env, garageCookie, now)),
    { id: garage, role: "garage_beheerder", associationId: "hemelrijk", legacy: false },
  );
  assert.equal(await validSession(env, mainCookie, now), true);
  assert.equal(await validSession(env, garageCookie, now), false, "validSession alleen voor een hoofdbeheerder");
  assert.equal(await actorFromCookie(env, garageCookie, now + 8 * 3600_000 + 1000), null);
  assert.equal(await actorFromCookie({ ...env, ADMIN_PASSWORD: randomBytes(24).toString("hex") }, garageCookie, now), null);
  const [, id, version, expires, signed] = garageCookie.split("=")[1].split(".");
  assert.equal(await actorFromCookie(env, `oosthoek_beheer=u.${main}.${version}.${expires}.${signed}`, now), null, "ander id met dezelfde handtekening");
  assert.equal(await actorFromCookie(env, `oosthoek_beheer=u.${id}.${Number(version) + 1}.${expires}.${signed}`, now), null);
  sqlite.prepare("UPDATE admin_users SET session_version = 2 WHERE id = ?").run(garage);
  assert.equal(await actorFromCookie(env, garageCookie, now), null, "toegang ingetrokken");
  assert.equal((await actorFromCookie(env, `oosthoek_beheer=${await createUserSession(env, garage, 2, now)}`, now)).id, garage);
  sqlite.prepare("UPDATE admin_users SET active = 0 WHERE id = ?").run(main);
  assert.equal(await actorFromCookie(env, mainCookie, now), null, "gedeactiveerd");
  sqlite.prepare("UPDATE admin_users SET active = 1, secret_hash = NULL WHERE id = ?").run(main);
  assert.equal(await actorFromCookie(env, mainCookie, now), null, "zonder wachtwoord (niet geactiveerd)");
});

test("verenigingswachtwoord: werkt als hoofdbeheerder zolang legacy_login aan staat; zonder database zoals vroeger", async () => {
  const { sqlite, env } = userEnv();
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  const me = await actorFromCookie(env, legacy);
  assert.deepEqual([me.role, me.legacy, me.id], ["hoofdbeheerder", true, null]);
  assert.equal(await validSession({ ADMIN_PASSWORD: env.ADMIN_PASSWORD }, legacy), true);
  sqlite.prepare("UPDATE admin_settings SET value = '0' WHERE key = 'legacy_login'").run();
  assert.equal(await actorFromCookie(env, legacy), null);
  assert.equal(await validSession(env, legacy), false);
});

// Beheer-API zonder netwerk: handleAdmin met een Request en de SQLite-database.
async function admin(env, cookie, method, url, body) {
  const request = new Request(`https://site.example/api/beheer/${url}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handleAdmin(request, env, url.split("?")[0].split("/"));
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}

test("activatiecode: eenmalig, vervalt na 72 uur, nieuwe uitnodiging maakt de oude ongeldig; daarna aanmelden met e-mail", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-10T12:00:00.000Z") });
  const { sqlite, env } = userEnv();
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  const made = await admin(env, legacy, "POST", "gebruikers", { name: "Fictieve Beheerder", email: "beheer.h@example.org", role: "garage_beheerder", associationId: "hemelrijk" });
  assert.equal(made.status, 201);
  assert.match(made.data.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(made.data.expiresAt, "2027-01-13T12:00:00.000Z");
  const stored = sqlite.prepare("SELECT code_hash FROM admin_invites").get().code_hash;
  assert.match(stored, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_invites").all()).includes(cleanCode(made.data.code)), "de code zelf staat niet in de database");
  // Een nieuwe uitnodiging maakt de eerste ongeldig.
  const second = await admin(env, legacy, "POST", `gebruikers/${made.data.user.id}/uitnodigen`, {});
  assert.equal(second.status, 201);
  assert.equal((await admin(env, null, "POST", "activeren", { code: made.data.code })).status, 400);
  // Vervallen na 72 uur.
  mock.timers.setTime(Date.parse("2027-01-13T12:00:00.001Z"));
  assert.equal((await admin(env, null, "POST", "activeren", { code: second.data.code })).status, 400);
  mock.timers.setTime(Date.parse("2027-01-13T11:59:00.000Z"));
  const ok = await admin(env, null, "POST", "activeren", { code: second.data.code.toLowerCase() });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.password.length, 20);
  assert.match(ok.cookie, /^oosthoek_beheer=u\./);
  assert.equal((await admin(env, null, "POST", "activeren", { code: second.data.code })).status, 400, "eenmalig");
  const row = sqlite.prepare("SELECT secret_salt, secret_hash FROM admin_users WHERE id = ?").get(made.data.user.id);
  assert.notEqual(row.secret_hash, ok.data.password);
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_users").all()).includes(ok.data.password), "het wachtwoord zelf staat niet in de database");
  const login = await admin(env, null, "POST", "login", { email: "BEHEER.H@example.org", password: ok.data.password });
  assert.equal(login.status, 204);
  assert.equal((await admin(env, null, "POST", "login", { email: "beheer.h@example.org", password: "fout" })).status, 401);
  const me = await admin(env, login.cookie, "GET", "ik");
  assert.deepEqual([me.data.role, me.data.associationId, me.data.associationName], ["garage_beheerder", "hemelrijk", "Wijk Hemelrijk"]);
  assert.equal((await admin(env, login.cookie, "GET", "evenementen")).status, 403);
  assert.equal((await admin(env, login.cookie, "GET", "gebruikers")).status, 403);
  // Het logboek noemt alleen gebruikers bij nummer.
  assert.ok(sqlite.prepare("SELECT target FROM admin_audit").all().every((r) => r.target === null || /^gebruiker \d+$/.test(r.target)));
});

test("uitnodigingsmail: via de bestaande wachtrij, code versleuteld tot ophalen, nooit dubbel, opnieuw versturen maakt de oude code ongeldig", async () => {
  const { sqlite, env: base } = userEnv();
  const env = { ...base, MAIL_API_TOKEN: randomBytes(24).toString("hex") };
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  const inviteJobs = async () => (await claimNewsletters(env, 50)).filter((j) => j.id.startsWith("uitn:"));
  const rows = () => sqlite.prepare("SELECT id, user_id, mail_status, mail_code FROM admin_invites ORDER BY id").all();
  const made = await admin(env, legacy, "POST", "gebruikers", { name: "Fictieve Hemelrijker", email: "uitn.h@example.org", role: "garage_beheerder", associationId: "hemelrijk" });
  assert.equal(made.status, 201);
  assert.equal(made.data.mail, "wachtrij");
  assert.equal(made.data.user.inviteMail.status, "wachtend");
  assert.ok(!JSON.stringify(rows()).includes(cleanCode(made.data.code)), "de code staat niet leesbaar in de database");
  // Opnieuw versturen: de wachtende mail wordt geannuleerd, de oude code werkt niet meer.
  const second = await admin(env, legacy, "POST", `gebruikers/${made.data.user.id}/uitnodigen`, {});
  assert.equal(second.status, 201);
  assert.deepEqual(rows().map((r) => r.mail_status), ["geannuleerd", "wachtend"]);
  assert.equal(rows()[0].mail_code, null);
  assert.equal((await admin(env, null, "POST", "activeren", { code: made.data.code })).status, 400);
  // Het script haalt precies één uitnodigingsmail op, met de nieuwe code en zonder wachtwoord.
  const jobs = await inviteJobs();
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  assert.deepEqual([job.to, job.recipientId < 0, job.generation, job.images.map((i) => [i.cid, i.bearer])], ["uitn.h@example.org", true, 1, [["oosthoek-logo", false]]]);
  assert.ok(job.html.includes(second.data.code) && job.text.includes(second.data.code));
  assert.ok(!job.html.includes(made.data.code), "niet de vervangen code");
  assert.ok(job.html.includes(`https://site.example/beheer/?code=${cleanCode(second.data.code)}#activeren`));
  for (const piece of ["Mijn account activeren", "Welkom, Fictieve Hemelrijker!", "Wijk Hemelrijk", "Garageverkoopbeheerder", "72 uur", "cid:oosthoek-logo", "#f5ce37"])
    assert.ok(job.html.includes(piece), piece);
  assert.ok(!/wachtwoord\s*:/i.test(job.text), "geen wachtwoord in de mail");
  assert.equal(rows()[1].mail_code, null, "na het ophalen staat de code nergens meer");
  // Onderweg: geen tweede uitnodiging (en dus geen tweede mail) tot het script terugmeldt; niets dubbel opgehaald.
  assert.equal((await admin(env, legacy, "POST", `gebruikers/${made.data.user.id}/uitnodigen`, {})).status, 409);
  assert.deepEqual(await inviteJobs(), []);
  assert.equal(await reportNewsletters(env, [{ recipientId: job.recipientId, generation: 1, ok: true, at: "2027-01-10T12:01:00.000Z" }]), 1);
  assert.equal(await reportNewsletters(env, [{ recipientId: job.recipientId, generation: 1, ok: true }]), 0, "tweede terugmelding verandert niets");
  const listed = (await admin(env, legacy, "GET", "gebruikers")).data.users.find((u) => u.id === made.data.user.id);
  assert.deepEqual([listed.inviteMail.status, listed.inviteMail.at], ["aanvaard", "2027-01-10T12:01:00.000Z"]);
  assert.equal((await admin(env, null, "POST", "activeren", { code: second.data.code })).status, 200, "de code uit de mail werkt");

  // Zelf bezorgd (WhatsApp) en al geactiveerd voor het script langskwam: de mail vertrekt niet meer.
  const quick = await admin(env, legacy, "POST", "gebruikers", { name: "Fictieve Snelle", email: "uitn.s@example.org", role: "alleen_lezen", associationId: "oosthoek" });
  assert.equal((await admin(env, null, "POST", "activeren", { code: quick.data.code })).status, 200);
  // Gedeactiveerd met een wachtende mail: ook niet.
  const gone = await admin(env, legacy, "POST", "gebruikers", { name: "Fictieve Weg", email: "uitn.w@example.org", role: "alleen_lezen", associationId: "oosthoek" });
  assert.equal((await admin(env, legacy, "PATCH", `gebruikers/${gone.data.user.id}`, { active: false })).status, 200);
  assert.deepEqual(await inviteJobs(), []);
  assert.deepEqual(rows().slice(2).map((r) => r.mail_status), ["geannuleerd", "geannuleerd"]);

  // Geen terugmelding binnen de wachttijd: onzeker, nooit automatisch opnieuw; opnieuw versturen mag dan wel.
  const lost = await admin(env, legacy, "POST", "gebruikers", { name: "Fictieve Stille", email: "uitn.l@example.org", role: "hoofdbeheerder" });
  assert.equal((await inviteJobs()).length, 1);
  sqlite.prepare("UPDATE admin_invites SET mail_lease_until = '2000-01-01T00:00:00.000Z' WHERE mail_status = 'in_verwerking'").run();
  assert.deepEqual(await inviteJobs(), []);
  assert.equal(rows().at(-1).mail_status, "onzeker");
  const again = await admin(env, legacy, "POST", `gebruikers/${lost.data.user.id}/uitnodigen`, {});
  assert.equal(again.status, 201);
  const [last] = await inviteJobs();
  assert.ok(last.html.includes("Alle evenementen") && last.html.includes("VZW Wijkvereniging Oosthoek"), "hoofdbeheerder: alle evenementen");

  // Zonder mailkoppeling: geen mail, alleen zelf bezorgen.
  const manual = await admin(base, legacy, "POST", "gebruikers", { name: "Fictieve Zonder", email: "uitn.z@example.org", role: "alleen_lezen", associationId: "oosthoek" });
  assert.deepEqual([manual.status, manual.data.mail, manual.data.user.inviteMail], [201, "niet_ingesteld", null]);
});

test("zonder migratie 0023: uitnodigen, overzicht en de mailwachtrij werken zoals vroeger (zonder mail)", async () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const f of files.filter((f) => !f.startsWith("0023"))) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  const env = { DB: d1(sqlite), ADMIN_PASSWORD: randomBytes(24).toString("hex"), MAIL_API_TOKEN: randomBytes(24).toString("hex") };
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  const made = await admin(env, legacy, "POST", "gebruikers", { name: "Fictief Oud", email: "oud@example.org", role: "alleen_lezen", associationId: "oosthoek" });
  assert.deepEqual([made.status, made.data.mail, made.data.user.inviteMail], [201, "niet_ingesteld", null]);
  assert.equal((await admin(env, legacy, "GET", "gebruikers")).status, 200);
  assert.equal((await admin(env, legacy, "PATCH", `gebruikers/${made.data.user.id}`, { active: false })).status, 200);
  assert.deepEqual(await claimNewsletters(env, 50), []);
});

test("verenigingswachtwoord uitzetten kan pas met een actief hoofdbeheerdersaccount", async () => {
  const { env, add } = userEnv();
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  assert.equal((await admin(env, legacy, "PATCH", "gebruikers/instellingen", { legacyLogin: false })).status, 409);
  add("hoofdbeheerder");
  assert.equal((await admin(env, legacy, "PATCH", "gebruikers/instellingen", { legacyLogin: false })).status, 200);
  assert.equal((await admin(env, legacy, "GET", "ik")).status, 401, "de sessie met het verenigingswachtwoord vervalt meteen");
  assert.equal((await admin(env, null, "POST", "login", { password: env.ADMIN_PASSWORD })).status, 401);
});

test("nieuw jaar kopieert titel, teksten, voorwaarden, nummering en wijken; nooit datums, inschrijvingen of locaties", async () => {
  const { sqlite, env } = userEnv();
  const legacy = `oosthoek_beheer=${await createSession(env)}`;
  assert.equal((await admin(env, legacy, "POST", "garage/evenementen", { jaar: 2027 })).status, 201);
  const set = await admin(env, legacy, "PATCH", "garage/evenementen/2027", {
    title: "Garageverkoop 2027 Oosthoek & Hemelrijk",
    eventDate: "2027-05-02",
    startTime: "09:00",
    endTime: "16:00",
    priceText: "Fictieve prijstekst",
    conditionsText: "Fictieve voorwaarden",
    texts: { praktisch: "Fictief" },
    numbering: { pattern: "{prefix}{nr}", digits: 2 },
    associations: { hemelrijk: false },
    dateConfirmed: true,
    status: "gepland",
  });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  sqlite.exec(`INSERT INTO garage_registrations (event_id, seq, reference, first_name, last_name, email, street, house_number)
    VALUES ('garageverkoop-2027', 1, 'GV27-0001', 'Fictief', 'Persoon', 'fictief@example.org', 'Zandstraat', '1')`);
  const next = await admin(env, legacy, "POST", "garage/evenementen", { jaar: 2028 });
  assert.equal(next.status, 201);
  assert.deepEqual(
    [next.data.title, next.data.status, next.data.eventDate, next.data.period, next.data.startTime, next.data.priceText, next.data.conditions.text, next.data.texts, next.data.numbering, next.data.confirmMail],
    ["Garageverkoop 2028 Oosthoek & Hemelrijk", "concept", null, null, "09:00", "Fictieve prijstekst", "Fictieve voorwaarden", { praktisch: "Fictief" }, { pattern: "{prefix}{nr}", digits: 2 }, false],
  );
  assert.deepEqual(next.data.associations, [{ id: "hemelrijk", active: false }, { id: "oosthoek", active: true }]);
  assert.equal(next.data.dateConfirmed, false, "een nieuw jaar start altijd met een onbevestigde datum");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_registrations WHERE event_id = 'garageverkoop-2028'").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_locations WHERE event_id = 'garageverkoop-2028'").get().n, 0);
  // Een wijk die niet meedoet: zo'n adres is te controleren, ook al staat de straat in de lijst.
  const test2027 = await admin(env, legacy, "GET", "garage/straten/test?straat=Stadionlaan&huisnummer=3&jaar=2027");
  assert.equal(test2027.data.associationId, null);
});

// ---------- Stabiele nummering ----------

test("nummering: eerste goedkeuring geeft het volgende nummer per wijk; zelfde adres = één locatie; nooit hergebruikt", async () => {
  const { sqlite, env } = userEnv();
  const db = env.DB;
  sqlite.exec(`INSERT INTO garage_events (id, year, title) VALUES ('garageverkoop-2027', 2027, 'Garageverkoop 2027');
    INSERT INTO garage_event_associations (event_id, association_id) VALUES ('garageverkoop-2027', 'oosthoek'), ('garageverkoop-2027', 'hemelrijk');`);
  let seq = 0;
  const register = (association, street, number, extra = {}) => {
    seq++;
    return Number(
      sqlite
        .prepare(
          `INSERT INTO garage_registrations (event_id, seq, reference, first_name, last_name, email, association_id, street, house_number, box, sale_street, sale_number, status)
           VALUES ('garageverkoop-2027', ?, ?, 'Fictief', 'Persoon', 'fictief@example.org', ?, ?, ?, ?, ?, ?, 'goedgekeurd')`,
        )
        .run(seq, referenceOf(2027, seq), association, street, number, extra.box ?? null, extra.saleStreet ?? null, extra.saleNumber ?? null).lastInsertRowid,
    );
  };
  const event = await loadEvent(db, "garageverkoop-2027");
  const label = async (id) => (await ensureLocation(db, event, id))?.label;
  const a = register("oosthoek", "Zandstraat", "12");
  const b = register("hemelrijk", "Stadionlaan", "3");
  const c = register("oosthoek", "Opstal", "5");
  const d = register("oosthoek", "zandstraat", "12 ");
  assert.equal(await label(a), "O-001");
  assert.equal(await label(b), "H-001");
  assert.equal(await label(c), "O-002");
  assert.equal(await label(d), "O-001", "zelfde adres, andere schrijfwijze = dezelfde locatie");
  assert.equal(await label(a), "O-001", "opnieuw goedkeuren verandert niets");
  // Annuleren laat de locatie en haar nummer staan; een nieuwe deelnemer krijgt het volgende nummer, niet 002.
  sqlite.prepare("UPDATE garage_registrations SET status = 'geannuleerd' WHERE id = ?").run(c);
  const e = register("oosthoek", "Veldstraat", "8");
  assert.equal(await label(e), "O-003");
  // Bus en verkoopadres: het verkoopadres telt.
  const f = register("oosthoek", "Leemstraat", "4", { box: "2" });
  const g = register("oosthoek", "Leemstraat", "4");
  const h = register("oosthoek", "Ergensanders", "1", { saleStreet: "Veldstraat", saleNumber: "8" });
  assert.deepEqual([await label(f), await label(g), await label(h)], ["O-004", "O-005", "O-003"]);
  // Zelfs als het hoogste nummer verdwijnt, gaat de teller niet terug.
  sqlite.prepare("UPDATE garage_registrations SET location_id = NULL").run();
  sqlite.prepare("DELETE FROM garage_locations WHERE label = 'O-005'").run();
  assert.equal(await label(register("oosthoek", "Opstal", "9")), "O-006");
  assert.equal(sqlite.prepare("SELECT next_number FROM garage_event_associations WHERE association_id = 'oosthoek'").get().next_number, 7);
  // Een adres met al een locatie van een andere wijk: geen tweede locatie.
  assert.equal(await ensureLocation(db, event, register("hemelrijk", "Zandstraat", "12")), null);
});

// ---------- Wijkindeling: randgevallen (opdracht §7) ----------

test("wijkindeling: de 51 regels zijn ongewijzigd (vingerafdruk) en de bron is de gemeente Beerse 2017", () => {
  const sqlite = database();
  const rows = sqlite
    .prepare("SELECT association_id, street, parity, from_number, to_number FROM association_streets ORDER BY association_id, street, parity, from_number")
    .all()
    .map((r) => [r.association_id, r.street, r.parity, r.from_number, r.to_number].join("|"));
  assert.equal(rows.length, 51);
  assert.equal(createHash("sha256").update(rows.join("\n")).digest("hex"), "25c7bd469a3499905d135a9e798109f4490b26ec3a30415915d2351e45123a13");
});

test("wijkindeling: letters, bus en schrijfwijzen van het huisnummer tellen met hun cijfers mee (12A, 12 bus 3, 12/3)", () => {
  const rules = rulesOf(database());
  const wijk = (street, n) => assignAssociation(rules, street, n).associationId;
  // Een volledige straat: elke schrijfwijze van het huisnummer, ook zonder huisnummer.
  for (const n of ["12", "12A", "12a", "12 A", "12 bus 3", "12/3", "12-3", "012", "  12  ", "12 bte 3", ""]) assert.equal(wijk("Zandstraat", n), "oosthoek", `Zandstraat ${n}`);
  // Een bereik: de letter of bus verandert het nummer niet; de grens is inclusief.
  assert.equal(wijk("Steenbakkersdam", "10A"), "oosthoek");
  assert.equal(wijk("Steenbakkersdam", "48A"), "oosthoek");
  assert.equal(wijk("Steenbakkersdam", "48 bus 2"), "oosthoek");
  assert.equal(wijk("Steenbakkersdam", "9A"), null);
  assert.equal(wijk("Steenbakkersdam", "49/1"), null);
  assert.equal(wijk("Brugstraat", "65B"), "hemelrijk");
  assert.equal(wijk("Brugstraat", "67A"), null);
  assert.equal(wijk("Nieuwe Dreef", "1 bus 2"), "hemelrijk");
  assert.equal(wijk("Nieuwe Dreef", "3/1"), null);
  // Zonder bruikbaar huisnummer bij een gedeeltelijke straat: nooit gokken.
  for (const n of ["", "   ", "A12", "bus 3", "geen"]) {
    const result = assignAssociation(rules, "Steenbakkersdam", n);
    assert.equal(result.associationId, null, `Steenbakkersdam "${n}"`);
    assert.match(result.reason, /Geen huisnummer/);
  }
});

test("wijkindeling: even en oneven in dezelfde straat (Sint-Corneliusstraat, Steenovensstraat, Brugstraat) en gaten", () => {
  const rules = rulesOf(database());
  const wijk = (street, n) => assignAssociation(rules, street, String(n)).associationId;
  // Een straat die over meer dan één wijk loopt: per kant en per reeks een eigen uitkomst.
  const corneliusOdd = [43, 45, 65, 87, 89];
  assert.deepEqual(corneliusOdd.map((n) => wijk("Sint-Corneliusstraat", n)), [null, "hemelrijk", "hemelrijk", "hemelrijk", null]);
  assert.deepEqual([52, 53, 54, 55, 72, 73, 74].map((n) => wijk("Sint-Corneliusstraat", n)), [null, "hemelrijk", "hemelrijk", "hemelrijk", "hemelrijk", "hemelrijk", null]);
  assert.deepEqual([44, 46, 47, 48, 50, 51, 56, 57, 58, 68, 69, 70].map((n) => wijk("Steenovensstraat", n)), [null, "oosthoek", null, "oosthoek", "oosthoek", "oosthoek", "oosthoek", "oosthoek", "oosthoek", "oosthoek", null, null]);
  assert.deepEqual([46, 47, 48, 64, 65, 66, 77, 78, 79].map((n) => wijk("Brugstraat", n)), [null, "hemelrijk", "hemelrijk", "hemelrijk", "hemelrijk", "hemelrijk", null, "hemelrijk", null]);
  // Elk gat is "te controleren" met een reden, en het systeem noemt de straat in de officiële schrijfwijze.
  for (const [street, n] of [["Antwerpseweg", 78], ["Steenovensstraat", 49], ["Nieuwe Dreef", 5], ["Sint-Corneliusstraat", 50], ["Brugstraat", 46]]) {
    const result = assignAssociation(rules, street.toLowerCase(), String(n));
    assert.equal(result.associationId, null, `${street} ${n}`);
    assert.match(result.reason, /valt buiten/);
    assert.equal(result.street, street);
  }
  assert.equal(assignAssociation(rules, "antwerpseweg", "78").associationId, null);
  assert.equal(assignAssociation(rules, "ANTWERPSEWEG", "78").street, "Antwerpseweg");
});

test("wijkindeling: schrijfwijzen van de straat (leestekens, hoofdletters, accenten, dubbele spaties) en de officiële lijst van Beerse", () => {
  const rules = rulesOf(database());
  for (const spelling of ["Dr. Paul Janssenstraat", "Dr Paul Janssenstraat", "dr. paul janssenstraat", "DR PAUL JANSSENSTRAAT", "dr paul  janssenstraat", "Dr.Paul Janssenstraat", "drpauljanssenstraat"]) {
    const result = assignAssociation(rules, spelling, "4");
    assert.deepEqual([result.associationId, result.street], ["oosthoek", "Dr. Paul Janssenstraat"], spelling);
  }
  for (const spelling of ["Sint-Lambertusstraat", "Sint Lambertusstraat", "sint lambertusstraat", "St-Lambertusstraat"])
    assert.equal(assignAssociation(rules, spelling, "3").associationId, spelling.startsWith("St-") ? null : "hemelrijk", spelling);
  assert.equal(assignAssociation(rules, "Rerum Novarumlaan", "2").associationId, "hemelrijk");
  assert.equal(assignAssociation(rules, "Rerum-Novarumlaan", "2").associationId, "hemelrijk");
  assert.equal(assignAssociation(rules, "Edward Woutersstraat", "2").associationId, "oosthoek");
  assert.equal(assignAssociation(rules, "Èdward Woutersstraat", "2").associationId, "oosthoek");
  // Elke straat uit de wijkindeling staat ook in de officiële lijst van Beerse (één centrale bron voor het formulier).
  for (const rule of rules) assert.equal(officialStreet(STRATEN_BEERSE, rule.street)?.toLowerCase().replace(/[^a-z0-9]/g, ""), rule.street.toLowerCase().replace(/[^a-z0-9]/g, ""), rule.street);
});

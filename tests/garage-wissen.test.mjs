// Garageverkoop: persoonsgegevens wissen (AVG). Eén inschrijving of alle inschrijvingen van een afgesloten jaar, alleen door de
// hoofdbeheerder, met het woord WISSEN als bevestiging. De database is een SQLite in het geheugen met alle migraties; de
// geolocatiedienst en Turnstile zijn nabootsingen (geen echt netwerk). Alleen fictieve gegevens (@example.org).
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, mock, test } from "node:test";
import { handleAdmin } from "../server/beheer.ts";
import { createSession, createUserSession } from "../server/toegang.ts";
import { handleGaragePublic } from "../server/garage-publiek.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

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

afterEach(() => {
  mock.restoreAll();
  delete globalThis.caches;
});

const GEO = "https://geo.example.test/geolocation/v4/Location";
const testKey = (n) => `${n}x${"0".repeat(31)}AA`;
const dummyAnswer = ["XXXX", "DUMMY", "TOKEN", "XXXX"].join(".");
const baseEnv = (sqlite) => ({
  DB: d1(sqlite),
  ADMIN_PASSWORD: randomBytes(24).toString("hex"),
  TURNSTILE_SECRET: testKey(1),
  TURNSTILE_SITE_KEY: testKey(1),
  GEOLOCATIE_URL: GEO,
});

async function admin(env, cookie, method, url, body) {
  const request = new Request(`https://site.example/api/beheer/${url}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handleAdmin(request, env, url.split("?")[0].split("/"));
  const text = await res.text();
  return { status: res.status, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null, text };
}

const hit = (street, number, lat, lon) => ({
  Municipality: "Beerse",
  Zipcode: "2340",
  Thoroughfarename: street,
  Housenumber: number,
  FormattedAddress: `${street} ${number}, 2340 Beerse`,
  Location: { Lat_WGS84: lat, Lon_WGS84: lon },
  LocationType: "crab_huisnummer_afgeleidVanGebouw",
});

// Bekende adressen: "Straat huisnummer" → [lat, lon]. Het antwoord bevat de gevraagde zoekopdrachten (om te zien wat opgezocht wordt).
function fakeServices(known = {}) {
  const geoQueries = [];
  mock.method(globalThis, "fetch", async (input) => {
    const url = String(input);
    if (url.includes("siteverify")) return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });
    if (!url.startsWith(GEO)) throw new Error(`onverwachte aanroep: ${url}`);
    const q = new URL(url).searchParams.get("q") ?? "";
    geoQueries.push(q);
    const head = q.split(",")[0];
    const match = Object.entries(known).find(([address]) => head === address);
    const list = match ? [hit(match[0].replace(/ \S+$/, ""), match[0].split(" ").at(-1), match[1][0], match[1][1])] : [];
    return new Response(JSON.stringify({ LocationResult: list }), { headers: { "Content-Type": "application/json" } });
  });
  return geoQueries;
}

let counter = 0;
function planned(sqlite) {
  sqlite.exec(`INSERT INTO garage_events (id, year, title, status, event_date, start_time, end_time, reg_opens_at, reg_closes_at, conditions_text, conditions_version,
      address_notice_text, address_notice_version, date_confirmed)
    VALUES ('garageverkoop-2027', 2027, 'Garageverkoop 2027', 'gepland', '2027-05-02', '09:00', '16:00', '2020-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z',
      'Fictieve voorwaarden', 'v1', 'Fictieve melding', 'a1', 1);
    INSERT INTO garage_event_associations (event_id, association_id) VALUES ('garageverkoop-2027', 'oosthoek'), ('garageverkoop-2027', 'hemelrijk');`);
}

function form(street, houseNumber, over = {}) {
  const n = ++counter;
  return {
    submissionId: randomUUID(),
    firstName: `Wisvoornaam${n}`,
    lastName: `Wisfamilienaam${n}`,
    email: `wisser${n}@example.org`,
    street,
    houseNumber,
    categories: ["boeken"],
    publish: true,
    confirmations: { conditions: true, addressNotice: true, privacy: true },
    conditionsVersion: "v1",
    addressNoticeVersion: "a1",
    turnstileToken: dummyAnswer,
    ...over,
  };
}

async function register(env, body) {
  const request = new Request("https://site.example/api/garageverkoop/2027/inschrijven", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.18.7.${++counter}` },
    body: JSON.stringify(body),
  });
  const res = await handleGaragePublic(request, env, ["2027", "inschrijven"]);
  return { status: res.status, data: await res.json() };
}

const row = (sqlite, reference) => sqlite.prepare("SELECT * FROM garage_registrations WHERE reference = ?").get(reference);

// Hoofdbeheerder + een hemelrijk-beheerder (11), een oosthoek-beheerder (12) en een alleen-lezen (13).
async function setup() {
  const sqlite = database();
  planned(sqlite);
  const env = baseEnv(sqlite);
  const main = `oosthoek_beheer=${await createSession(env)}`;
  const user = (id, role, association) =>
    sqlite.prepare("INSERT INTO admin_users (id, name, email, association_id, role, rights, secret_salt, secret_hash) VALUES (?, ?, ?, ?, ?, '{\"alle_jaren\":true}', 's', 'h')").run(id, `Fictief ${id}`, `u${id}@example.org`, association, role);
  user(11, "garage_beheerder", "hemelrijk");
  user(12, "garage_beheerder", "oosthoek");
  user(13, "alleen_lezen", "oosthoek");
  const cookie = async (id) => `oosthoek_beheer=${await createUserSession(env, id, 1)}`;
  return { sqlite, env, main, cookie };
}

// Vier Oosthoek-inschrijvingen en één Hemelrijk-inschrijving, allemaal goedgekeurd:
//   A: Zandstraat 12, a@  - deelt de locatie met B
//   B: Zandstraat 12, b@  - deelt de locatie met A
//   C: woont Laakstraat 5, verkoopt Zandstraat 20, c@ - eigen locatie
//   D: Zandstraat 30, hetzelfde e-mailadres als A (a@) - eigen locatie
//   H: Stadionlaan 3 (Hemelrijk), h@
async function fill() {
  const ctx = await setup();
  const { sqlite, env, main } = ctx;
  fakeServices({ "Zandstraat 12": [51.3301, 4.8702], "Zandstraat 20": [51.3401, 4.8802], "Zandstraat 30": [51.3501, 4.8902], "Stadionlaan 3": [51.3151, 4.8302] });
  const a = (await register(env, form("Zandstraat", "12", { email: "a@example.org", phone: "0470 00 00 01", note: "Fictieve opmerking A" }))).data;
  const b = (await register(env, form("Zandstraat", "12", { email: "b@example.org" }))).data;
  const c = (await register(env, form("Laakstraat", "5", { email: "c@example.org", sale: { street: "Zandstraat", houseNumber: "20" } }))).data;
  const d = (await register(env, form("Zandstraat", "30", { email: "a@example.org" }))).data;
  const h = (await register(env, form("Stadionlaan", "3", { email: "h@example.org" }))).data;
  for (const r of [a, b, c, d, h]) assert.ok(r.reference, JSON.stringify(r));
  const id = (r) => row(sqlite, r.reference).id;
  for (const r of [a, b, c, d, h]) assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${id(r)}`, { status: "goedgekeurd" })).status, 200);
  assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${id(a)}`, { internalNote: "Fictieve interne notitie" })).status, 200);
  // Eén locatie voor A en B; de andere hebben een eigen locatie.
  assert.equal(row(sqlite, a.reference).location_id, row(sqlite, b.reference).location_id);
  assert.notEqual(row(sqlite, a.reference).location_id, row(sqlite, c.reference).location_id);
  return { ...ctx, a, b, c, d, h, id };
}

// Mails van de garageverkoop (en één van Sinterklaas, dat nooit geraakt wordt).
function mails(sqlite, ids) {
  sqlite.exec(`INSERT INTO comm_newsletters (id, event_id, event_key, year, kind, name, content) VALUES
      (501, 'garageverkoop-2027', 'garageverkoop', 2027, 'mededeling', 'Fictieve garagemail', '{}'),
      (502, 'sinterklaas-2026', 'sinterklaas', 2026, 'mededeling', 'Fictieve sinterklaasmail', '{}');
    INSERT INTO comm_garage (newsletter_id, event_id, template, created_at) VALUES (501, 'garageverkoop-2027', 'praktisch', '2027-01-01T00:00:00.000Z');
    INSERT INTO comm_sends (id, newsletter_id, kind, mode, version, content, status, send_after, idempotency_key, created_at) VALUES
      (601, 501, 'test', 'test', 1, '{}', 'bezig', '2027-01-01T00:00:00.000Z', 'wis-1', '2027-01-01T00:00:00.000Z'),
      (602, 502, 'test', 'test', 1, '{}', 'bezig', '2026-01-01T00:00:00.000Z', 'wis-2', '2026-01-01T00:00:00.000Z');`);
  const rec = sqlite.prepare("INSERT INTO comm_recipients (id, send_id, email, status, lease_until, error, registration_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '2027-01-01T00:00:00.000Z')");
  rec.run(701, 601, "a@example.org", "in_verwerking", "2027-01-01T01:00:00.000Z", "fictieve fout", ids.a);
  rec.run(702, 601, "a@example.org", "aanvaard", null, null, null); // zonder inschrijving, adres van A én D
  rec.run(703, 601, "b@example.org", "wachtend", null, null, ids.b);
  rec.run(704, 601, "a@example.org", "wachtend", null, null, ids.d); // andere inschrijving, zelfde adres
  rec.run(705, 601, "c@example.org", "wachtend", null, null, ids.c);
  rec.run(706, 601, "c@example.org", "aanvaard", null, null, null); // zonder inschrijving, adres van C
  rec.run(707, 602, "a@example.org", "wachtend", null, null, null); // Sinterklaas: nooit geraakt
  sqlite.exec(`INSERT INTO comm_exclusions (id, newsletter_id, email, created_at) VALUES
    (801, 501, 'a@example.org', '2027-01-01T00:00:00.000Z'), (802, 501, 'b@example.org', '2027-01-01T00:00:00.000Z'),
    (803, 501, 'c@example.org', '2027-01-01T00:00:00.000Z'), (804, 502, 'a@example.org', '2026-01-01T00:00:00.000Z')`);
}

const recipients = (sqlite) => Object.fromEntries(sqlite.prepare("SELECT * FROM comm_recipients").all().map((r) => [r.id, { ...r }]));
const exclusions = (sqlite) => Object.fromEntries(sqlite.prepare("SELECT id, email FROM comm_exclusions").all().map((r) => [r.id, r.email]));
const WIS = { confirm: "WISSEN" };

// ---------- (a) Eén inschrijving wissen ----------

test("één inschrijving wissen: velden, mails, uitsluitingen, locaties en logboek; de rest blijft", async () => {
  const { sqlite, env, main, a, b, c, d, id } = await fill();
  mails(sqlite, { a: id(a), b: id(b), c: id(c), d: id(d) });
  const before = row(sqlite, a.reference);
  const locationA = before.location_id;
  // Voorbeeld van de export vóór het wissen: de naam staat erin (dan bewijst "niet meer" ook iets).
  const exportBefore = await admin(env, main, "GET", "garage/evenementen/2027/export");
  assert.ok(exportBefore.text.includes(before.last_name), "de export bevat de naam vóór het wissen");
  assert.ok(exportBefore.text.includes("a@example.org"));

  const done = await admin(env, main, "POST", `garage/inschrijvingen/${before.id}/wissen`, WIS);
  assert.equal(done.status, 200, done.text);
  // A: 1 inschrijving; mails: 701 (eigen) - 702 blijft want D heeft hetzelfde adres; uitsluiting 801 blijft om dezelfde reden; locatie gedeeld met B.
  assert.deepEqual(done.data, { registrations: 1, mails: 1, exclusions: 0, locations: 0 });

  const after = row(sqlite, a.reference);
  for (const column of ["first_name", "last_name", "email", "street", "house_number"]) assert.equal(after[column], "[gewist]", column);
  for (const column of ["phone", "box", "sale_street", "sale_number", "sale_box", "participant_note", "internal_note", "lat", "lon", "geo_status", "geo_detail", "geo_checked_at", "source_detail"])
    assert.equal(after[column], null, column);
  assert.ok(after.erased_at, "erased_at gezet");
  assert.equal(after.updated_at, after.erased_at);
  // Behouden: nummer, wijk, status, categorieën, locatie, tijdstempels.
  for (const column of ["id", "reference", "event_id", "association_id", "status", "categories", "seq", "location_id", "created_at", "publish", "address_notice_ack_at", "conditions_ack_at"])
    assert.equal(after[column], before[column], column);

  const rec = recipients(sqlite);
  assert.deepEqual([rec[701].email, rec[701].status, rec[701].reason, rec[701].lease_until, rec[701].error], ["[gewist]", "overgeslagen", "Gegevens gewist vóór verzending", null, null]);
  assert.deepEqual([rec[702].email, rec[702].status], ["a@example.org", "aanvaard"], "D heeft hetzelfde adres: de rij zonder inschrijving blijft");
  assert.deepEqual([rec[703].email, rec[703].status], ["b@example.org", "wachtend"], "andere inschrijving blijft");
  assert.deepEqual([rec[704].email, rec[704].status], ["a@example.org", "wachtend"], "rij van D met hetzelfde adres blijft");
  assert.equal(rec[707].email, "a@example.org", "andere evenementen blijven ongemoeid");
  assert.deepEqual(exclusions(sqlite), { 801: "a@example.org", 802: "b@example.org", 803: "c@example.org", 804: "a@example.org" });

  // De gedeelde locatie blijft zolang B ze gebruikt.
  const shared = sqlite.prepare("SELECT street, house_number FROM garage_locations WHERE id = ?").get(locationA);
  assert.deepEqual({ ...shared }, { street: "Zandstraat", house_number: "12" });

  // Niet meer in lijst, export, deelnemerslijst, kaart; de fiche toont geen persoonsgegevens maar wel dat ze gewist zijn.
  const exportAfter = await admin(env, main, "GET", "garage/evenementen/2027/export");
  assert.ok(!exportAfter.text.includes(before.last_name) && !exportAfter.text.includes(before.first_name), "export zonder naam");
  assert.ok(!exportAfter.text.includes("0470 00 00 01") && !exportAfter.text.includes("Fictieve interne notitie") && !exportAfter.text.includes("Fictieve opmerking A"));
  const list = await admin(env, main, "GET", "garage/evenementen/2027/deelnemerslijst");
  assert.ok(!list.text.includes(before.last_name), "deelnemerslijst zonder naam");
  assert.ok(list.data.rows.every((r) => r.reference !== a.reference), "gewiste inschrijving staat niet in de deelnemerslijst");
  const fiche = (await admin(env, main, "GET", `garage/inschrijvingen/${before.id}`)).data;
  assert.equal(fiche.firstName, "[gewist]");
  assert.equal(fiche.email, "[gewist]");
  assert.equal(fiche.phone, null);
  assert.equal(fiche.participantNote, null);
  assert.equal(fiche.internalNote, null);
  assert.equal(fiche.erasedAt, after.erased_at);
  assert.equal(fiche.location.label, "O-001", "het nummer blijft");
  assert.ok(!JSON.stringify(fiche).includes(before.last_name));
  const all = await admin(env, main, "GET", "garage/evenementen/2027/inschrijvingen");
  assert.ok(!all.text.includes(before.last_name) && !all.text.includes("0470 00 00 01"));
  const map = await admin(env, main, "GET", "garage/evenementen/2027/kaart");
  assert.ok(!map.text.includes(before.last_name));
  // Een gewiste inschrijving laat zich niet meer wijzigen of een positie geven.
  assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${before.id}`, { firstName: "Nieuw" })).status, 409);
  assert.equal((await admin(env, main, "POST", `garage/inschrijvingen/${before.id}/positie`, { lat: 51.3, lon: 4.8 })).status, 409);
  assert.equal(row(sqlite, a.reference).lat, null);

  // D wissen (zelfde adres als A): nu heeft geen niet-gewiste inschrijving a@ meer; D heeft een eigen locatie.
  const locD = row(sqlite, d.reference).location_id;
  const doneD = await admin(env, main, "POST", `garage/inschrijvingen/${id(d)}/wissen`, WIS);
  assert.deepEqual(doneD.data, { registrations: 1, mails: 2, exclusions: 1, locations: 1 });
  const rec2 = recipients(sqlite);
  assert.deepEqual([rec2[702].email, rec2[704].email], ["[gewist]", "[gewist]"]);
  assert.equal(rec2[704].status, "overgeslagen");
  assert.equal(rec2[702].status, "aanvaard", "een verstuurde mail behoudt haar status");
  assert.equal(rec2[703].email, "b@example.org");
  assert.equal(exclusions(sqlite)[801], "[gewist]");
  assert.equal(exclusions(sqlite)[802], "b@example.org");
  assert.equal(exclusions(sqlite)[804], "a@example.org", "uitsluiting van een ander evenement blijft");
  assert.equal(sqlite.prepare("SELECT street FROM garage_locations WHERE id = ?").get(locD).street, "[gewist]");

  // C wissen: de eigen locatie (Zandstraat 20) verdwijnt, met nummer en label behouden en een unieke, nietszeggende sleutel.
  const locC = { ...sqlite.prepare("SELECT * FROM garage_locations WHERE id = ?").get(row(sqlite, c.reference).location_id) };
  assert.equal(locC.street, "Zandstraat");
  const publicBefore = await admin(env, main, "GET", "garage/evenementen/2027/publieke-dataset");
  assert.ok(publicBefore.text.includes("Zandstraat"), "controle: het adres staat vóór het wissen in de publieke dataset");
  const doneC = await admin(env, main, "POST", `garage/inschrijvingen/${id(c)}/wissen`, WIS);
  assert.deepEqual(doneC.data, { registrations: 1, mails: 2, exclusions: 1, locations: 1 });
  const wiped = { ...sqlite.prepare("SELECT * FROM garage_locations WHERE id = ?").get(locC.id) };
  assert.deepEqual([wiped.street, wiped.house_number, wiped.box, wiped.lat, wiped.lon, wiped.geo_status, wiped.geo_detail], ["[gewist]", "[gewist]", null, null, null, null, null]);
  assert.equal(wiped.address_key, `gewist-${locC.id}`);
  assert.deepEqual([wiped.label, wiped.seq, wiped.association_id], [locC.label, locC.seq, locC.association_id], "nummer blijft");
  const publicAfter = (await admin(env, main, "GET", "garage/evenementen/2027/publieke-dataset")).data;
  assert.ok(publicAfter.locations.every((l) => l.label !== locC.label && !(l.street === "Zandstraat" && l.number === "20")), "Zandstraat 20 staat niet meer in de publieke dataset");
  assert.ok(publicAfter.locations.some((l) => l.street === "Zandstraat" && l.number === "12"), "de gedeelde locatie van B staat er nog");
  // Opnieuw opzoeken pakt een gewiste locatie nooit op.
  const queries = fakeServices({});
  assert.equal((await admin(env, main, "POST", "garage/evenementen/2027/opzoeken", {})).status, 200);
  assert.ok(!queries.some((q) => q.includes("gewist")), "geen opzoeking van een gewist adres");
  assert.equal((await admin(env, main, "POST", `garage/locaties/${locC.id}/positie`, { lat: 51.3, lon: 4.8 })).status, 409);

  // Logboek: één regel per wissing, alleen met het nummer van de inschrijving, nooit naam of e-mail.
  const audit = sqlite.prepare("SELECT action, target FROM admin_audit WHERE action = 'persoonsgegevens gewist' ORDER BY id").all().map((r) => ({ ...r }));
  assert.deepEqual(audit, [before.id, id(d), id(c)].map((n) => ({ action: "persoonsgegevens gewist", target: `inschrijving ${n}` })));
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_audit").all()).match(/Wisvoornaam|Wisfamilienaam|example\.org/));
  // De tellingen (status per wijk) blijven kloppen.
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_registrations WHERE status = 'goedgekeurd'").get().n, 5);
});

// ---------- (b) Rechten, bevestiging, dubbel wissen ----------

test("wissen: alleen de hoofdbeheerder; zonder bevestiging 400; een tweede keer 409; niets gewijzigd bij een weigering", async () => {
  const { sqlite, main, cookie, env, a, h, id } = await fill();
  const snapshot = () => JSON.stringify(sqlite.prepare("SELECT * FROM garage_registrations ORDER BY id").all());
  const start = snapshot();
  // Hemelrijk-beheerder (ook op de eigen inschrijving), Oosthoek-beheerder en alleen-lezen: 403.
  for (const [who, target] of [[11, h], [11, a], [12, a], [13, a]]) {
    const res = await admin(env, await cookie(who), "POST", `garage/inschrijvingen/${id(target)}/wissen`, WIS);
    assert.equal(res.status, 403, `gebruiker ${who}`);
  }
  assert.equal((await admin(env, await cookie(11), "POST", "garage/evenementen/2027/wissen", WIS)).status, 403);
  assert.equal((await admin(env, await cookie(13), "POST", "garage/evenementen/2027/wissen", WIS)).status, 403);
  assert.equal((await admin(env, null, "POST", `garage/inschrijvingen/${id(a)}/wissen`, WIS)).status, 401, "zonder aanmelding");
  // Zonder of met een verkeerde bevestiging: 400.
  for (const body of [null, {}, { confirm: "wissen" }, { confirm: "JA" }, { confirm: true }]) {
    const res = await admin(env, main, "POST", `garage/inschrijvingen/${id(a)}/wissen`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await admin(env, main, "POST", "garage/evenementen/2027/wissen", {})).status, 400);
  assert.equal(snapshot(), start, "niets gewijzigd");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'persoonsgegevens gewist'").get().n, 0);
  // Onbekende inschrijving: 404.
  assert.equal((await admin(env, main, "POST", "garage/inschrijvingen/99999/wissen", WIS)).status, 404);
  // Elke jaarstatus is goed voor één inschrijving (AVG-verzoek): ook op een gepland jaar.
  assert.equal((await admin(env, main, "POST", `garage/inschrijvingen/${id(a)}/wissen`, WIS)).status, 200);
  // Een tweede keer: 409 met duidelijke melding, en geen tweede logregel.
  const again = await admin(env, main, "POST", `garage/inschrijvingen/${id(a)}/wissen`, WIS);
  assert.equal(again.status, 409);
  assert.match(again.data.message, /al gewist/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'persoonsgegevens gewist'").get().n, 1);
});

// ---------- (c) Een heel jaar wissen ----------

test("jaar wissen: alleen als afgesloten; daarna alles gewist en blijven de tellingen per status kloppen", async () => {
  const { sqlite, main, env, a, b, c, d, h, id } = await fill();
  mails(sqlite, { a: id(a), b: id(b), c: id(c), d: id(d) });
  // Een geannuleerde inschrijving telt mee in de statusaantallen en wordt ook gewist.
  assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${id(h)}`, { status: "geannuleerd" })).status, 200);
  const dashboard = async () => (await admin(env, main, "GET", "garage/evenementen/2027/dashboard")).data;
  const countsBefore = await dashboard();
  const statusCounts = () => sqlite.prepare("SELECT status, COUNT(*) AS n FROM garage_registrations GROUP BY status ORDER BY status").all().map((r) => ({ ...r }));
  const before = statusCounts();
  const locationsBefore = sqlite.prepare("SELECT id, label, seq, association_id FROM garage_locations ORDER BY id").all().map((r) => ({ ...r }));

  // Gepland: 409 met de uitleg; zonder bevestiging 400 (ook voor een afgesloten jaar).
  const early = await admin(env, main, "POST", "garage/evenementen/2027/wissen", WIS);
  assert.equal(early.status, 409);
  assert.equal(early.data.message, "Wis pas na de garageverkoop: zet het jaar eerst op afgesloten.");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_registrations WHERE erased_at IS NOT NULL").get().n, 0);
  sqlite.exec("UPDATE garage_events SET status = 'afgesloten' WHERE id = 'garageverkoop-2027'");
  assert.equal((await admin(env, main, "POST", "garage/evenementen/2027/wissen", { confirm: "nee" })).status, 400);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_registrations WHERE erased_at IS NOT NULL").get().n, 0);

  const done = await admin(env, main, "POST", "garage/evenementen/2027/wissen", WIS);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(done.data, { registrations: 5, mails: 6, exclusions: 3, locations: locationsBefore.length });

  // Alles gewist; nummers, statussen en tellingen blijven.
  const rows = sqlite.prepare("SELECT * FROM garage_registrations").all();
  assert.equal(rows.length, 5);
  for (const r of rows) {
    assert.deepEqual([r.first_name, r.last_name, r.email, r.street, r.house_number], Array(5).fill("[gewist]"));
    assert.ok(r.erased_at);
    for (const column of ["phone", "box", "sale_street", "sale_number", "sale_box", "participant_note", "internal_note", "lat", "lon", "geo_status", "geo_detail", "source_detail"]) assert.equal(r[column], null, column);
  }
  assert.deepEqual(statusCounts(), before, "statusaantallen ongewijzigd");
  const locationsAfter = sqlite.prepare("SELECT id, label, seq, association_id, street, house_number, box, lat, lon, address_key FROM garage_locations ORDER BY id").all().map((r) => ({ ...r }));
  assert.deepEqual(locationsAfter.map((l) => [l.id, l.label, l.seq, l.association_id]), locationsBefore.map((l) => [l.id, l.label, l.seq, l.association_id]), "nummers blijven");
  for (const l of locationsAfter) assert.deepEqual([l.street, l.house_number, l.box, l.lat, l.lon, l.address_key], ["[gewist]", "[gewist]", null, null, null, `gewist-${l.id}`]);
  assert.equal(new Set(locationsAfter.map((l) => l.address_key)).size, locationsAfter.length, "address_key blijft uniek");
  // Mails en uitsluitingen van de garageverkoop: alles gewist; wat nog wachtte is overgeslagen; Sinterklaas blijft.
  const rec = recipients(sqlite);
  for (const n of [701, 702, 703, 704, 705, 706]) assert.equal(rec[n].email, "[gewist]", String(n));
  for (const n of [701, 703, 704, 705]) assert.deepEqual([rec[n].status, rec[n].reason, rec[n].lease_until, rec[n].error], ["overgeslagen", "Gegevens gewist vóór verzending", null, null], String(n));
  assert.deepEqual([rec[702].status, rec[706].status], ["aanvaard", "aanvaard"]);
  assert.equal(rec[707].email, "a@example.org");
  assert.deepEqual(exclusions(sqlite), { 801: "[gewist]", 802: "[gewist]", 803: "[gewist]", 804: "a@example.org" });
  // Het dashboard telt hetzelfde (en geen locaties "zonder positie" door het wissen).
  const countsAfter = await dashboard();
  assert.deepEqual(countsAfter.associations.map((x) => [x.id, x.byStatus, x.locations]), countsBefore.associations.map((x) => [x.id, x.byStatus, x.locations]));
  assert.ok(countsAfter.associations.every((x) => x.withoutPosition === 0));
  assert.equal(countsAfter.total, countsBefore.total);
  // Geen persoonsgegevens meer in de beheerantwoorden of het logboek.
  for (const url of ["inschrijvingen", "export", "deelnemerslijst", "kaart", "publieke-dataset"]) {
    const res = await admin(env, main, "GET", `garage/evenementen/2027/${url}`);
    assert.equal(res.status, 200, url);
    assert.ok(!res.text.match(/Wisvoornaam|Wisfamilienaam|example\.org|Zandstraat|Laakstraat|Stadionlaan/), `${url} bevat nog persoonsgegevens`);
  }
  const audit = sqlite.prepare("SELECT action, target FROM admin_audit WHERE action = 'persoonsgegevens gewist'").all().map((r) => ({ ...r }));
  assert.deepEqual(audit, [{ action: "persoonsgegevens gewist", target: "jaar 2027" }]);
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_audit").all()).match(/Wisvoornaam|Wisfamilienaam|example\.org/));
  // Opnieuw: niets meer te wissen, geen fout.
  const second = await admin(env, main, "POST", "garage/evenementen/2027/wissen", WIS);
  assert.deepEqual(second.data, { registrations: 0, mails: 0, exclusions: 0, locations: 0 });
});

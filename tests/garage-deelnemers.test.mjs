// Garageverkoop 2027 (deelnemers): datum bevestigen, inschrijven met straatlijst en adrescontrole, positie per inschrijving,
// signaal "zelfde verkoopadres", status van de bevestigingsmail, deelnemerslijsten met de rechten van de export en de
// openbare antwoorden. Alleen fictieve gegevens; de database is een SQLite in het geheugen met alle migraties, de
// geolocatiedienst en Turnstile zijn nabootsingen (geen echt netwerk).
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, mock, test } from "node:test";
import { STRATEN_BEERSE, STRATEN_BRON, STRATEN_OPGEHAALD } from "../src/garage/straten-beerse.ts";
import { officialStreet, streetKey } from "../src/garage/wijk.ts";
import { GEO_NOT_FOUND, dateConfirmedOf, flyerPublic, geoOutcome, isDraft, listVersion } from "../src/garage/regels.ts";
import { handleAdmin } from "../server/beheer.ts";
import { createSession, createUserSession } from "../server/toegang.ts";
import { duplicateMap, saleKeyOf } from "../server/garage.ts";
import { handleGaragePublic } from "../server/garage-publiek.ts";
import { GARAGE_LINKS, linkPage } from "../garage-links.mjs";
import { routeUrl } from "../src/garage/publiek/route.ts";
import { DRAFT_TEXT, MAP_URL, REGISTRATION_QR_URL, momentText } from "../src/garage/flyer/gegevens.ts";
import {
  allowedDownloads,
  allowedRegistrationDownloads,
  buildModel,
  downloadAllowed,
  drawDetail,
  drawFront,
  drawList,
  drawRegistration,
  drawRegistrationSocial,
  joinNames,
  layoutList,
  registrationQrSvg,
  shortName,
  SIZES,
  SOCIAL,
} from "../src/garage/flyer/maak.ts";
import { textWidth } from "../src/route/pdf.ts";
import { qrDrawing } from "../src/qr.ts";
import { FLYER_RULES, GARAGE_PHONES } from "../src/garage/teksten.ts";
import { registrationEnded } from "../src/garage/regels.ts";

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

function database(skip = []) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of files.filter((name) => !skip.some((s) => name.startsWith(s)))) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  return sqlite;
}

afterEach(() => {
  mock.restoreAll();
  delete globalThis.caches;
});

const GEO = "https://geo.example.test/geolocation/v4/Location";
// Testsleutels in de vorm van de Turnstile-documentatie (de nabootsing keurt alles goed) en een willekeurig beheerwachtwoord.
const testKey = (n) => `${n}x${"0".repeat(31)}AA`;
const dummyAnswer = ["XXXX", "DUMMY", "TOKEN", "XXXX"].join(".");
const baseEnv = (sqlite) => {
  const beheerWachtwoord = randomBytes(24).toString("hex");
  return { DB: d1(sqlite), ADMIN_PASSWORD: beheerWachtwoord, TURNSTILE_SECRET: testKey(1), TURNSTILE_SITE_KEY: testKey(1), GEOLOCATIE_URL: GEO };
};

async function admin(env, cookie, method, url, body) {
  const request = new Request(`https://site.example/api/beheer/${url}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await handleAdmin(request, env, url.split("?")[0].split("/"));
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null, text };
}

// ---------- Nabootsing van Turnstile en de geolocatiedienst ----------

const hit = (street, number, lat, lon, type = "crab_huisnummer_afgeleidVanGebouw") => ({
  Municipality: "Beerse",
  Zipcode: "2340",
  Thoroughfarename: street,
  Housenumber: number,
  FormattedAddress: `${street} ${number}, 2340 Beerse`,
  Location: { Lat_WGS84: lat, Lon_WGS84: lon },
  LocationType: type,
});

// Bekende adressen: "Straat huisnummer" → [lat, lon, type?]. Al het andere: de dienst antwoordt met een lege lijst ("niet gevonden").
function fakeServices(known = {}, { down = false } = {}) {
  const geoQueries = [];
  mock.method(globalThis, "fetch", async (input) => {
    const url = String(input);
    if (url.includes("siteverify")) return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });
    if (!url.startsWith(GEO)) throw new Error(`onverwachte aanroep: ${url}`);
    if (down) throw new Error("dienst onbereikbaar");
    const q = new URL(url).searchParams.get("q") ?? "";
    geoQueries.push(q);
    const head = q.split(",")[0];
    const match = Object.entries(known).find(([address]) => head === address);
    const list = match ? [hit(match[0].replace(/ \S+( bus .*)?$/, ""), match[0].replace(/ bus .*/, "").split(" ").at(-1), match[1][0], match[1][1], match[1][2])] : [];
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
    firstName: `Testvoornaam${n}`,
    lastName: `Testfamilienaam${n}`,
    email: `verkoper${n}@example.org`,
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

async function register(env, body, year = 2027) {
  const request = new Request(`https://site.example/api/garageverkoop/${year}/inschrijven`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.18.9.${++counter}` },
    body: JSON.stringify(body),
  });
  const res = await handleGaragePublic(request, env, [String(year), "inschrijven"]);
  return { status: res.status, data: await res.json() };
}

const row = (sqlite, reference) => sqlite.prepare("SELECT * FROM garage_registrations WHERE reference = ?").get(reference);

// ---------- Migratie 0025 en de officiële straatlijst ----------

test("migratie 0025: alleen toevoegingen; een nieuw jaar start onbevestigd; geen jaar en geen 24-04-2027 in de code", () => {
  const sqlite = database();
  const columns = (table) => sqlite.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const c of ["date_confirmed", "flyer_publish_at"]) assert.ok(columns("garage_events").includes(c), c);
  for (const c of ["source_detail", "privacy_ack_at", "lat", "lon", "geo_status", "geo_detail", "geo_checked_at"]) assert.ok(columns("garage_registrations").includes(c), c);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_events").get().n, 0, "geen jaar aangemaakt");
  assert.ok(files.includes("0025_garageverkoop_2027.sql"), "0025 bestaat");
  assert.equal(new Set(files.map((f) => f.slice(0, 4))).size, files.length, "elk migratienummer één keer (0024 = mail per wijk)");
  sqlite.exec("INSERT INTO garage_events (id, year, title) VALUES ('garageverkoop-2030', 2030, 'x')");
  assert.equal(sqlite.prepare("SELECT date_confirmed FROM garage_events").get().date_confirmed, 0);
  assert.throws(() => sqlite.exec("UPDATE garage_events SET date_confirmed = 2"));
  assert.throws(() => sqlite.exec("INSERT INTO garage_registrations (event_id, seq, reference, first_name, last_name, email, street, house_number, geo_status) VALUES ('garageverkoop-2030', 1, 'GV30-0001', 'a', 'b', 'c@example.org', 's', '1', 'verzonnen')"));
  // De voorlopige datum staat nergens vast in de code (alleen in het dossier).
  const root = decodeURIComponent(new URL("../", import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
  const walk = (path) =>
    statSync(path).isDirectory()
      ? readdirSync(path).flatMap((name) => (name === "node_modules" || name.startsWith(".") ? [] : walk(`${path}/${name}`)))
      : /\.(ts|tsx|mjs|sql|css|html)$/.test(path)
        ? [path]
        : [];
  for (const folder of ["server", "src", "migrations", "functions", "public"])
    for (const file of walk(`${root}${folder}`)) assert.ok(!/2027-04-24|24-04-2027|24 april 2027/i.test(readFileSync(file, "utf8")), `${file} legt de voorlopige datum vast`);
});

test("straatlijst van Beerse: één centrale bron met bronvermelding, uniek, met alle straten van de wijkindeling; schrijfwijzen gelijk", () => {
  assert.match(STRATEN_BRON, /Adressenregister/);
  assert.match(STRATEN_OPGEHAALD, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(STRATEN_BEERSE.length > 200 && STRATEN_BEERSE.length < 400);
  assert.equal(new Set(STRATEN_BEERSE.map(streetKey)).size, STRATEN_BEERSE.length, "elke straat één keer");
  assert.ok(STRATEN_BEERSE.every((s) => typeof s === "string" && s.trim() === s && s.length > 2));
  const rules = database().prepare("SELECT DISTINCT street FROM association_streets").all();
  for (const { street } of rules) assert.ok(officialStreet(STRATEN_BEERSE, street), `${street} staat in de lijst`);
  assert.equal(officialStreet(STRATEN_BEERSE, "Dr Paul Janssenstraat"), "Dr. Paul Janssenstraat");
  assert.equal(officialStreet(STRATEN_BEERSE, "dr. paul janssenstraat"), "Dr. Paul Janssenstraat");
  assert.equal(officialStreet(STRATEN_BEERSE, "Fantasiestraat"), null);
  assert.equal(officialStreet(STRATEN_BEERSE, ""), null);
  assert.equal(officialStreet(STRATEN_BEERSE, "  "), null);
});

// ---------- Editie: datum bevestigen, flyerplanning ----------

test("editie: een jaar kan pas gepland zijn met een bevestigde datum; wijzigen van de datum vraagt opnieuw bevestiging", async () => {
  const sqlite = database();
  const env = baseEnv(sqlite);
  const main = `oosthoek_beheer=${await createSession(env)}`;
  const made = await admin(env, main, "POST", "garage/evenementen", { jaar: 2027 });
  assert.deepEqual([made.status, made.data.dateConfirmed, made.data.eventDate, made.data.flyerPublishAt], [201, false, null, null]);
  const full = {
    eventDate: "2027-05-02",
    startTime: "09:00",
    endTime: "16:00",
    period: { opensAt: "2027-01-01T00:00", closesAt: "2027-04-01T00:00" },
    conditionsText: "Fictieve voorwaarden",
  };
  // Zonder bevestiging: duidelijke melding, niets gewijzigd.
  const refused = await admin(env, main, "PATCH", "garage/evenementen/2027", { ...full, status: "gepland" });
  assert.equal(refused.status, 400);
  assert.match(refused.data.fields.status, /datum is nog niet bevestigd/);
  assert.equal(sqlite.prepare("SELECT status FROM garage_events").get().status, "concept");
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { dateConfirmed: true })).status, 400, "geen datum om te bevestigen");
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { dateConfirmed: "ja" })).status, 400);
  // Een hoofdbeheerder bevestigt en plant in één keer.
  const ok = await admin(env, main, "PATCH", "garage/evenementen/2027", { ...full, dateConfirmed: true, status: "gepland" });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual([ok.data.dateConfirmed, ok.data.status], [true, "gepland"]);
  // De datum wijzigen zonder opnieuw te bevestigen: geweigerd, want ze is niet meer bevestigd.
  const changed = await admin(env, main, "PATCH", "garage/evenementen/2027", { eventDate: "2027-05-09" });
  assert.equal(changed.status, 400);
  assert.match(changed.data.fields.status, /niet meer bevestigd/);
  assert.equal(sqlite.prepare("SELECT event_date FROM garage_events").get().event_date, "2027-05-02");
  const again = await admin(env, main, "PATCH", "garage/evenementen/2027", { eventDate: "2027-05-09", dateConfirmed: true });
  assert.deepEqual([again.status, again.data.eventDate, again.data.dateConfirmed], [200, "2027-05-09", true]);
  // Terug naar concept en dan de datum wijzigen: de bevestiging vervalt vanzelf.
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { status: "concept" })).status, 200);
  const back = await admin(env, main, "PATCH", "garage/evenementen/2027", { eventDate: "2027-05-16" });
  assert.deepEqual([back.status, back.data.dateConfirmed], [200, false]);
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { status: "gepland" })).status, 400);
  // Een nieuw jaar neemt de bevestiging nooit over.
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { dateConfirmed: true })).data.dateConfirmed, true);
  assert.equal((await admin(env, main, "POST", "garage/evenementen", { jaar: 2028 })).data.dateConfirmed, false);
  // Alleen de hoofdbeheerder bevestigt.
  sqlite.exec(`INSERT INTO admin_users (id, name, email, association_id, role, rights, secret_salt, secret_hash)
    VALUES (90, 'Fictief Hemelrijk', 'h90@example.org', 'hemelrijk', 'garage_beheerder', '{"alle_jaren":true}', 's', 'h')`);
  const wijk = `oosthoek_beheer=${await createUserSession(env, 90, 1)}`;
  assert.equal((await admin(env, wijk, "PATCH", "garage/evenementen/2027", { dateConfirmed: true })).status, 403);
  assert.equal((await admin(env, wijk, "GET", "garage/evenementen/2027")).data.dateConfirmed, true, "wel te zien");
});

test("editie: flyer plannen naast de kaart; de flyer kan niet openbaar zonder bevestigde datum; flyer uit wist de planning", async () => {
  const sqlite = database();
  const env = baseEnv(sqlite);
  const main = `oosthoek_beheer=${await createSession(env)}`;
  await admin(env, main, "POST", "garage/evenementen", { jaar: 2027 });
  assert.equal((await admin(env, main, "POST", "garage/evenementen/2027/flyer-publiceren", { published: true })).status, 409, "een concept kan geen flyer publiceren");
  const planned1 = await admin(env, main, "PATCH", "garage/evenementen/2027", {
    eventDate: "2027-05-02",
    dateConfirmed: true,
    status: "gepland",
    mapPublishAt: "2027-03-01T00:00",
    flyerPublishAt: "2027-03-15T08:30",
  });
  assert.equal(planned1.status, 200, planned1.text);
  assert.equal(planned1.data.mapPublishAt, "2027-02-28T23:00:00.000Z");
  assert.equal(planned1.data.flyerPublishAt, "2027-03-15T07:30:00.000Z", "Belgische tijd (CET) naar UTC");
  assert.equal((await admin(env, main, "PATCH", "garage/evenementen/2027", { flyerPublishAt: "morgen" })).status, 400);
  const timing = sqlite.prepare("SELECT * FROM garage_events").get();
  assert.deepEqual([flyerPublic(timing, "2027-03-15T07:29:59.000Z"), flyerPublic(timing, "2027-03-15T07:30:00.000Z")], [false, true]);
  const on = await admin(env, main, "POST", "garage/evenementen/2027/flyer-publiceren", { published: true });
  assert.equal(on.status, 200);
  assert.equal(on.data.flyerPublic, true);
  const off = await admin(env, main, "POST", "garage/evenementen/2027/flyer-publiceren", { published: false });
  assert.deepEqual([off.data.flyerPublic, off.data.flyerPublishAt, off.data.flyerPublishedAt], [false, null, null]);
  // Zonder de kolommen van migratie 0025 (oude database) werkt de rest zoals vroeger.
  const legacyDb = database(["0025"]);
  const legacyEnv = baseEnv(legacyDb);
  const legacy = `oosthoek_beheer=${await createSession(legacyEnv)}`;
  assert.equal((await admin(legacyEnv, legacy, "POST", "garage/evenementen", { jaar: 2027 })).data.dateConfirmed, true, "zonder de kolom geldt het gedrag van vroeger");
  assert.equal((await admin(legacyEnv, legacy, "PATCH", "garage/evenementen/2027", { eventDate: "2027-05-02", status: "gepland" })).status, 200);
  assert.equal((await admin(legacyEnv, legacy, "PATCH", "garage/evenementen/2027", { dateConfirmed: true })).status, 503);
  assert.equal((await admin(legacyEnv, legacy, "POST", "garage/evenementen/2027/flyer-publiceren", { published: true })).status, 200);
  assert.equal((await admin(legacyEnv, legacy, "POST", "garage/evenementen/2027/flyer-publiceren", { published: false })).status, 200);
});

test("regels: dateConfirmedOf, isDraft en flyerPublic zijn zuiver", () => {
  const base = { status: "gepland", date_confirmed: 1, flyer_published_at: null, flyer_publish_at: null };
  assert.deepEqual([dateConfirmedOf({ date_confirmed: 0 }), dateConfirmedOf({ date_confirmed: 1 }), dateConfirmedOf({})], [false, true, true]);
  assert.equal(isDraft(base), false);
  assert.equal(isDraft({ ...base, date_confirmed: 0 }), true, "datum niet bevestigd = ontwerp");
  assert.equal(isDraft({ ...base, status: "concept" }), true, "niet gepland = ontwerp");
  assert.equal(isDraft({ ...base, status: "afgesloten" }), true);
  assert.equal(flyerPublic({ ...base, flyer_published_at: "2027-01-01T00:00:00.000Z" }), true);
  assert.equal(flyerPublic({ ...base, status: "concept", flyer_published_at: "2027-01-01T00:00:00.000Z" }), false);
  assert.equal(flyerPublic({ status: "gepland" }), false, "kolommen ontbreken = niet openbaar");
});

// ---------- Inschrijven: straatlijst, wijk op het verkoopadres, adrescontrole ----------

test("inschrijven: straat uit de officiële lijst; een onbekende straat wordt geweigerd; schrijfwijze volgt de lijst; geen aanroep van de dienst", async () => {
  const sqlite = database();
  planned(sqlite);
  const env = baseEnv(sqlite);
  const queries = fakeServices({ "Dr. Paul Janssenstraat 5": [51.31, 4.86] });
  const bad = await register(env, form("Fantasiestraat", "1"));
  assert.equal(bad.status, 400);
  assert.match(bad.data.fields.street, /lijst van Beerse/);
  const badSale = await register(env, form("Zandstraat", "1", { sale: { street: "Verzonnenlaan", houseNumber: "3" } }));
  assert.equal(badSale.status, 400);
  assert.match(badSale.data.fields["sale.street"], /lijst van Beerse/);
  assert.equal(queries.length, 0, "geen aanroep van de adresdienst bij een ongeldige invoer");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM garage_registrations").get().n, 0);
  // Woont buiten Beerse en verkoopt in Beerse: het woonadres hoeft niet in de lijst, het verkoopadres wel.
  const elsewhere = await register(env, form("Fantasiestraat", "1", { sale: { street: "dr paul janssenstraat", houseNumber: "5" } }));
  assert.equal(elsewhere.status, 201, JSON.stringify(elsewhere.data));
  const away = row(sqlite, elsewhere.data.reference);
  assert.deepEqual([away.street, away.sale_street, away.association_id], ["Fantasiestraat", "Dr. Paul Janssenstraat", "oosthoek"]);
  sqlite.exec("DELETE FROM garage_registrations");
  queries.length = 0;
  const ok = await register(env, form("dr paul janssenstraat", "5"));
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  const stored = row(sqlite, ok.data.reference);
  assert.deepEqual([stored.street, stored.association_id, stored.status, stored.geo_status], ["Dr. Paul Janssenstraat", "oosthoek", "nieuw", "gevonden"]);
  assert.deepEqual([stored.lat, stored.lon], [51.31, 4.86]);
  assert.deepEqual(queries, ["Dr. Paul Janssenstraat 5, 2340 Beerse"], "alleen het adres naar de dienst");
});

test("inschrijven: wijk op het VERKOOPadres; positie bij een exacte treffer; onbekend huisnummer = te controleren zonder wijk en positie", async () => {
  const sqlite = database();
  planned(sqlite);
  const env = baseEnv(sqlite);
  fakeServices({
    "Zandstraat 12": [51.3301, 4.8702],
    "Stadionlaan 3": [51.3151, 4.8302],
    "Steenovensstraat 47": [51.33, 4.88],
    "Zandstraat 4 bus 2": [51.332, 4.871],
  });
  const made = {};
  for (const [key, body] of Object.entries({
    oost: form("Zandstraat", "12"),
    hemel: form("Stadionlaan", "3"),
    gat: form("Steenovensstraat", "47"),
    // Woont in Oosthoek, verkoopt in Hemelrijk: de wijk volgt het verkoopadres.
    verkoop: form("Zandstraat", "12", { sale: { street: "Stadionlaan", houseNumber: "3" } }),
    onbekend: form("Opstal", "999"),
    bus: form("Zandstraat", "4", { box: "2" }),
  })) {
    const res = await register(env, body);
    assert.equal(res.status, 201, `${key}: ${JSON.stringify(res.data)}`);
    made[key] = { ...row(sqlite, res.data.reference), response: res.data };
  }
  const pick = (r) => [r.association_id, r.status, r.geo_status, r.lat, r.lon];
  assert.deepEqual(pick(made.oost), ["oosthoek", "nieuw", "gevonden", 51.3301, 4.8702]);
  assert.deepEqual(pick(made.hemel), ["hemelrijk", "nieuw", "gevonden", 51.3151, 4.8302]);
  assert.deepEqual(pick(made.verkoop), ["hemelrijk", "nieuw", "gevonden", 51.3151, 4.8302], "verkoopadres telt, niet het woonadres");
  assert.deepEqual([made.verkoop.street, made.verkoop.sale_street], ["Zandstraat", "Stadionlaan"], "beide adressen blijven bewaard");
  assert.deepEqual(pick(made.bus), ["oosthoek", "nieuw", "gevonden", 51.332, 4.871]);
  // Gat in de wijkindeling maar de dienst kent het adres: geen wijk, wel de betrouwbare positie.
  assert.deepEqual(pick(made.gat), [null, "te_controleren", "gevonden", 51.33, 4.88]);
  assert.equal(made.gat.response.review, true);
  // De dienst kent het huisnummer niet: geen wijk gokken, geen positie, de reden bewaard.
  assert.deepEqual(pick(made.onbekend), [null, "te_controleren", "niet_gevonden", null, null]);
  assert.equal(made.onbekend.geo_detail, GEO_NOT_FOUND);
  assert.ok(made.onbekend.geo_checked_at);
  assert.equal(made.onbekend.response.association, null);
});

test("inschrijven: dienst onbereikbaar of een onzekere positie: de wijk uit de regels blijft, geen positie verzonnen; herkomst qr/link", async () => {
  const sqlite = database();
  planned(sqlite);
  const env = baseEnv(sqlite);
  fakeServices({}, { down: true });
  const down = await register(env, form("Zandstraat", "12", { source: "qr" }));
  assert.equal(down.status, 201);
  const a = row(sqlite, down.data.reference);
  assert.deepEqual([a.association_id, a.status, a.geo_status, a.lat, a.source, a.source_detail], ["oosthoek", "nieuw", null, null, "qr", null]);
  // De verplichte kennisname van de privacyverklaring wordt met het moment bewaard (ook als de adresdienst onbereikbaar is).
  assert.ok(a.privacy_ack_at && Math.abs(Date.parse(a.privacy_ack_at) - Date.now()) < 60_000, String(a.privacy_ack_at));
  mock.restoreAll();
  // Een geïnterpoleerde (geschatte) positie is geen exacte treffer: geen positie, wel de wijk (het adres bestaat).
  fakeServices({ "Zandstraat 14": [51.33, 4.87, "crab_huisnummer_geïnterpoleerd"] });
  const guess = await register(env, form("Zandstraat", "14", { source: "website", sourceDetail: "link" }));
  const b = row(sqlite, guess.data.reference);
  assert.deepEqual([b.association_id, b.status, b.geo_status, b.lat, b.source, b.source_detail], ["oosthoek", "nieuw", "niet_gevonden", null, "website", "link"]);
  assert.notEqual(b.geo_detail, GEO_NOT_FOUND);
  const other = await register(env, form("Zandstraat", "16", { sourceDetail: "facebook" }));
  assert.equal(row(sqlite, other.data.reference).source_detail, null, "alleen bekende herkomst-details worden bewaard");
});

test("inschrijven zonder migratie 0025: de inschrijving werkt zoals vroeger (zonder positie en herkomst in detail)", async () => {
  const sqlite = database(["0025"]);
  sqlite.exec(`INSERT INTO garage_events (id, year, title, status, event_date, reg_opens_at, reg_closes_at, conditions_text, conditions_version, address_notice_text, address_notice_version)
    VALUES ('garageverkoop-2027', 2027, 'Garageverkoop 2027', 'gepland', '2027-05-02', '2020-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'v', 'v1', 'm', 'a1');
    INSERT INTO garage_event_associations (event_id, association_id) VALUES ('garageverkoop-2027', 'oosthoek');`);
  const env = baseEnv(sqlite);
  fakeServices({ "Zandstraat 12": [51.33, 4.87] });
  const res = await register(env, form("Zandstraat", "12"));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const stored = row(sqlite, res.data.reference);
  assert.deepEqual([stored.association_id, stored.status], ["oosthoek", "nieuw"]);
  const main = `oosthoek_beheer=${await createSession(env)}`;
  const list = await admin(env, main, "GET", "garage/evenementen/2027/inschrijvingen");
  assert.equal(list.status, 200, list.text);
  assert.deepEqual([list.data[0].geo.status, list.data[0].mail, list.data[0].duplicates, list.data[0].sourceDetail], [null, null, [], null]);
  assert.equal((await admin(env, main, "POST", `garage/inschrijvingen/${list.data[0].id}/positie`, { lat: 51.3, lon: 4.8 })).status, 503);
  assert.equal((await admin(env, main, "POST", "garage/evenementen/2027/opzoeken", {})).status, 200);
});

test("geoOutcome: exacte treffer, onbekend adres, bestaand adres zonder betrouwbare positie, dienst onbereikbaar", () => {
  assert.deepEqual(geoOutcome({ status: "gevonden", lat: 51.1, lon: 4.2, matched: "x", detail: "ok" }), { geoStatus: "gevonden", lat: 51.1, lon: 4.2, detail: "ok", addressUnknown: false });
  assert.deepEqual(geoOutcome({ status: "niet_gevonden", lat: null, lon: null, matched: null, detail: "Geen exact adres" }), { geoStatus: "niet_gevonden", lat: null, lon: null, detail: GEO_NOT_FOUND, addressUnknown: true });
  assert.deepEqual(geoOutcome({ status: "onzeker", lat: 51.1, lon: 4.2, matched: "x", detail: "Geschatte positie" }), { geoStatus: "niet_gevonden", lat: null, lon: null, detail: "Geschatte positie", addressUnknown: false });
  assert.equal(geoOutcome({ status: "niet_gevonden", lat: null, lon: null, matched: "x", detail: "geen coördinaten" }).addressUnknown, false);
  assert.deepEqual(geoOutcome(null), { geoStatus: null, lat: null, lon: null, detail: null, addressUnknown: false });
});

// ---------- Beheer: positie, goedkeuring, overzicht ----------

async function beheerSetup() {
  const sqlite = database();
  planned(sqlite);
  const env = baseEnv(sqlite);
  const main = `oosthoek_beheer=${await createSession(env)}`;
  const user = (id, role, association, rights = '{"alle_jaren":true}') =>
    sqlite.prepare("INSERT INTO admin_users (id, name, email, association_id, role, rights, secret_salt, secret_hash) VALUES (?, ?, ?, ?, ?, ?, 's', 'h')").run(id, `Fictief ${id}`, `u${id}@example.org`, association, role, rights);
  user(11, "garage_beheerder", "hemelrijk");
  user(12, "garage_beheerder", "oosthoek");
  user(13, "alleen_lezen", "oosthoek");
  user(14, "garage_beheerder", "hemelrijk", '{"alle_jaren":true,"alle_wijken_lezen":true}');
  user(15, "garage_beheerder", "hemelrijk", '{"alle_jaren":true,"alle_wijken_lezen":true,"alle_wijken_exporteren":true}');
  const cookie = async (id) => `oosthoek_beheer=${await createUserSession(env, id, 1)}`;
  return { sqlite, env, main, cookie };
}

test("positie van een inschrijving: bij goedkeuring neemt de locatie ze over (zonder een eigen positie te overschrijven); handmatig met de rechten van de locatie", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  fakeServices({ "Zandstraat 12": [51.3301, 4.8702], "Zandstraat 20": [51.34, 4.88], "Stadionlaan 3": [51.3151, 4.8302] });
  const a = (await register(env, form("Zandstraat", "12"))).data;
  const b = (await register(env, form("Zandstraat", "20"))).data;
  const c = (await register(env, form("Stadionlaan", "3"))).data;
  const id = (reference) => row(sqlite, reference).id;
  // De locatie van b had al een eigen (handmatige) positie: die blijft.
  sqlite.exec(`INSERT INTO garage_locations (event_id, association_id, street, house_number, address_key, seq, label, lat, lon, geo_status)
    VALUES ('garageverkoop-2027', 'oosthoek', 'Zandstraat', '20', 'zandstraat|20|', 5, 'O-005', 51.5, 4.9, 'handmatig')`);
  sqlite.exec("UPDATE garage_event_associations SET next_number = 6 WHERE association_id = 'oosthoek'");
  const approve = (ref) => admin(env, main, "PATCH", `garage/inschrijvingen/${id(ref)}`, { status: "goedgekeurd" });
  assert.equal((await approve(a.reference)).status, 200);
  assert.equal((await approve(b.reference)).status, 200);
  const loc = (label) => ({ ...sqlite.prepare("SELECT lat, lon, geo_status FROM garage_locations WHERE label = ?").get(label) });
  assert.deepEqual(loc("O-006"), { lat: 51.3301, lon: 4.8702, geo_status: "gevonden" }, "positie van de inschrijving overgenomen");
  assert.deepEqual(loc("O-005"), { lat: 51.5, lon: 4.9, geo_status: "handmatig" }, "een eigen positie blijft");
  // In de lijst geldt de positie van de locatie.
  const list = (await admin(env, main, "GET", "garage/evenementen/2027/inschrijvingen")).data;
  const byRef = Object.fromEntries(list.map((r) => [r.reference, r]));
  assert.deepEqual([byRef[a.reference].location.label, byRef[a.reference].geo.lat], ["O-006", 51.3301]);
  assert.deepEqual([byRef[b.reference].location.label, byRef[b.reference].geo.status, byRef[b.reference].geo.lat], ["O-005", "handmatig", 51.5]);
  // Handmatig aanduiden: de eigen wijk mag, een andere wijk of alleen-lezen niet.
  const pos = (who, ref, body) => admin(env, who, "POST", `garage/inschrijvingen/${id(ref)}/positie`, body);
  assert.equal((await pos(await cookie(12), c.reference, { lat: 51.3, lon: 4.8 })).status, 403, "andere wijk");
  assert.equal((await pos(await cookie(13), a.reference, { lat: 51.3, lon: 4.8 })).status, 403, "alleen lezen");
  assert.equal((await pos(await cookie(11), c.reference, { lat: 51.3, lon: 4.8 })).status, 204, "eigen wijk");
  assert.equal((await pos(await cookie(11), c.reference, { lat: 123, lon: 4.8 })).status, 400);
  assert.equal((await pos(await cookie(11), c.reference, { lat: "x", lon: 4.8 })).status, 400);
  assert.equal(row(sqlite, c.reference).geo_status, "handmatig");
  assert.equal((await pos(main, a.reference, { lat: 51.4, lon: 4.85 })).status, 204);
  assert.deepEqual(loc("O-006"), { lat: 51.4, lon: 4.85, geo_status: "handmatig" }, "één positie per verkoopadres: de locatie volgt");
  assert.equal((await pos(main, a.reference, { reset: true })).status, 204);
  assert.deepEqual(loc("O-006"), { lat: null, lon: null, geo_status: null });
  // Een ander verkoopadres wist de oude positie van de inschrijving.
  assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${id(c.reference)}`, { street: "Laakstraat", houseNumber: "5" })).status, 200);
  const moved = row(sqlite, c.reference);
  assert.deepEqual([moved.geo_status, moved.lat, moved.lon], [null, null, null]);
  // Het logboek bevat geen persoonsgegevens.
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_audit").all()).match(/Testvoornaam|Testfamilienaam|example\.org/));
});

test("migratie 0025: een jaar dat al gepland of afgesloten was, telt als bevestigd; een concept niet", () => {
  const sqlite = database(["0025"]);
  sqlite.exec(`INSERT INTO garage_events (id, year, title, status) VALUES ('garageverkoop-2025', 2025, 'a', 'afgesloten'), ('garageverkoop-2026', 2026, 'b', 'gepland'), ('garageverkoop-2027', 2027, 'c', 'concept')`);
  sqlite.exec(readFileSync(new URL("0025_garageverkoop_2027.sql", dir), "utf8"));
  assert.deepEqual(sqlite.prepare("SELECT year, date_confirmed FROM garage_events ORDER BY year").all().map((r) => [r.year, r.date_confirmed]), [[2025, 1], [2026, 1], [2027, 0]]);
});

test("positie en wijk: een inschrijving verplaatst nooit de locatie van een andere wijk; een geweigerde wijkwissel wordt volledig teruggedraaid", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  fakeServices({ "Zandstraat 12": [51.3301, 4.8702], "Stadionlaan 3": [51.3151, 4.8302] });
  const a = (await register(env, form("Zandstraat", "12"))).data;
  const h = (await register(env, form("Stadionlaan", "3"))).data;
  const id = (reference) => row(sqlite, reference).id;
  for (const r of [a, h]) assert.equal((await admin(env, main, "PATCH", `garage/inschrijvingen/${id(r.reference)}`, { status: "goedgekeurd" })).status, 200);
  const before = row(sqlite, a.reference);
  const hb = row(sqlite, h.reference);
  assert.deepEqual([before.association_id, hb.association_id], ["oosthoek", "hemelrijk"]);
  const location = (lid) => ({ ...sqlite.prepare("SELECT association_id, lat, lon FROM garage_locations WHERE id = ?").get(lid) });
  // Een Hemelrijk-inschrijving die (door een fout) aan de Oosthoek-locatie hangt, verplaatst die locatie niet.
  sqlite.prepare("UPDATE garage_registrations SET location_id = ? WHERE id = ?").run(before.location_id, hb.id);
  assert.equal((await admin(env, await cookie(11), "POST", `garage/inschrijvingen/${hb.id}/positie`, { lat: 51.2, lon: 4.2 })).status, 204);
  assert.deepEqual(location(before.location_id), { association_id: "oosthoek", lat: 51.3301, lon: 4.8702 }, "de Oosthoek-locatie bleef staan");
  sqlite.prepare("UPDATE garage_registrations SET location_id = ? WHERE id = ?").run(hb.location_id, hb.id);
  // Verkoopadres van a naar een adres met een Hemelrijk-locatie, maar a bij Oosthoek houden: 409 en alles terug zoals het was.
  const swap = await admin(env, main, "PATCH", `garage/inschrijvingen/${before.id}`, { street: "Stadionlaan", houseNumber: "3", associationId: "oosthoek" });
  assert.equal(swap.status, 409, JSON.stringify(swap.data));
  const after = row(sqlite, a.reference);
  assert.deepEqual(
    [after.association_id, after.street, after.house_number, after.status, after.location_id],
    [before.association_id, before.street, before.house_number, before.status, before.location_id],
  );
});

test("posities opzoeken: ook nog niet goedgekeurde inschrijvingen; onbekend huisnummer = te controleren; handmatige blijven", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  fakeServices({}, { down: true });
  const a = (await register(env, form("Zandstraat", "12"))).data;
  const b = (await register(env, form("Zandstraat", "13"))).data;
  const c = (await register(env, form("Stadionlaan", "3"))).data;
  assert.deepEqual([a, b, c].map((r) => row(sqlite, r.reference).geo_status), [null, null, null], "dienst onbereikbaar: nog niet gecontroleerd");
  mock.restoreAll();
  const geo = fakeServices({ "Zandstraat 12": [51.33, 4.87], "Stadionlaan 3": [51.31, 4.83] });
  sqlite.prepare("UPDATE garage_registrations SET geo_status = 'handmatig', lat = 51.1, lon = 4.1 WHERE reference = ?").run(c.reference);
  assert.equal((await admin(env, await cookie(13), "POST", "garage/evenementen/2027/opzoeken", {})).status, 403);
  const res = await admin(env, main, "POST", "garage/evenementen/2027/opzoeken", {});
  assert.deepEqual([res.status, res.data], [200, { checked: 2, failed: 0, remaining: 0 }]);
  assert.deepEqual([...geo].sort(), ["Zandstraat 12, 2340 Beerse", "Zandstraat 13, 2340 Beerse"]);
  const A = row(sqlite, a.reference);
  const B = row(sqlite, b.reference);
  assert.deepEqual([A.geo_status, A.lat, A.status, A.association_id], ["gevonden", 51.33, "nieuw", "oosthoek"]);
  assert.deepEqual([B.geo_status, B.lat, B.status, B.association_id, B.geo_detail], ["niet_gevonden", null, "te_controleren", null, GEO_NOT_FOUND], "geen wijk gokken: de hoofdbeheerder kijkt het na");
  // De wijkbeheerder van Oosthoek ziet die inschrijving niet meer (wijk onzeker).
  const own = (await admin(env, await cookie(12), "GET", "garage/evenementen/2027/inschrijvingen")).data.map((r) => r.reference);
  assert.ok(own.includes(a.reference) && !own.includes(b.reference), "alleen wat zeker bij de eigen wijk hoort");
  assert.deepEqual([row(sqlite, c.reference).geo_status, row(sqlite, c.reference).lat], ["handmatig", 51.1]);
});

test("overzicht: zelfde verkoopadres als een andere inschrijving, kaartstatus en bron; geannuleerde tellen niet; alleen wat je mag lezen", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  fakeServices({ "Stadionlaan 3": [51.3151, 4.8302], "Stadionlaan 5": [51.3152, 4.8303], "Zandstraat 12": [51.33, 4.87] });
  const refs = [];
  for (const body of [
    form("Stadionlaan", "3"),
    // Woont elders, verkoopt op hetzelfde adres (andere schrijfwijze van de straat).
    form("Zandstraat", "12", { sale: { street: "stadionlaan", houseNumber: "3" } }),
    form("Stadionlaan", "5"),
    form("Zandstraat", "12"),
    form("Stadionlaan", "3", { box: "A" }),
  ])
    refs.push((await register(env, body)).data.reference);
  const [h1, h2, h3, o1, hbus] = refs;
  const dups = async (who) => Object.fromEntries((await admin(env, who, "GET", "garage/evenementen/2027/inschrijvingen")).data.map((r) => [r.reference, r.duplicates]));
  const all = await dups(main);
  assert.deepEqual([all[h1], all[h2], all[h3], all[o1], all[hbus]], [[h2], [h1], [], [], []], "een andere bus is een ander adres");
  // Geannuleerd telt niet meer als dubbel.
  assert.equal((await admin(env, main, "POST", `garage/inschrijvingen/${row(sqlite, h2).id}/annuleren`, {})).status, 200);
  const after = await dups(main);
  assert.deepEqual([after[h1], after[h2]], [[], []]);
  // Dezelfde sleutel als de locaties: "12 A" = "12a", "12 bus 3" = "12/3".
  const key = (street, n, box = null) => saleKeyOf({ street, house_number: n, box, sale_street: null, sale_number: null, sale_box: null });
  assert.equal(key("Zandstraat", "12 A"), key("zandstraat", "12a"));
  assert.equal(key("Zandstraat", "12 bus 3"), key("Zandstraat", "12/3"));
  assert.equal(key("Zandstraat", "12", "3"), key("Zandstraat", "12 bus 3"));
  assert.notEqual(key("Zandstraat", "12"), key("Zandstraat", "12", "3"));
  const map = duplicateMap([
    { id: 1, reference: "GV27-0001", status: "nieuw", street: "Zandstraat", house_number: "12", box: null, sale_street: null, sale_number: null, sale_box: null },
    { id: 2, reference: "GV27-0002", status: "goedgekeurd", street: "Anders", house_number: "1", box: null, sale_street: "Zandstraat", sale_number: "12A", sale_box: null },
    { id: 3, reference: "GV27-0003", status: "goedgekeurd", street: "Zandstraat", house_number: "12A", box: null, sale_street: null, sale_number: null, sale_box: null },
    { id: 4, reference: "GV27-0004", status: "geannuleerd", street: "Zandstraat", house_number: "12A", box: null, sale_street: null, sale_number: null, sale_box: null },
  ]);
  assert.deepEqual([map.get(1), map.get(2), map.get(3), map.get(4)], [undefined, ["GV27-0003"], ["GV27-0002"], undefined]);
  // Een wijkbeheerder ziet alleen inschrijvingen van de eigen wijk, dus ook alleen die in het signaal.
  const own = await dups(await cookie(11));
  // (De bus-variant vindt de dienst niet: die heeft nog geen wijk en is dus alleen voor de hoofdbeheerder.)
  assert.deepEqual(Object.keys(own).sort(), [h1, h2, h3].sort(), "Hemelrijk: de eigen inschrijvingen");
  assert.ok(hbus in all, "de hoofdbeheerder ziet ook die zonder wijk");
  assert.equal((await admin(env, await cookie(13), "GET", "garage/evenementen/2027/inschrijvingen")).status, 403);
  // Herkomst en kaartstatus staan in het overzicht.
  const one = (await admin(env, main, "GET", `garage/inschrijvingen/${row(sqlite, h1).id}`)).data;
  assert.deepEqual([one.source, one.sourceDetail, one.geo.status, one.mail], ["website", null, "gevonden", null]);
});

test("status van de bevestigingsmail uit de bestaande tabellen: null-veilig, en de nieuwe kolom registration_id wordt gebruikt als ze bestaat", async () => {
  const { sqlite, env, main } = await beheerSetup();
  sqlite.exec("PRAGMA foreign_keys = OFF");
  fakeServices({});
  const refs = [];
  for (const body of [form("Zandstraat", "1"), form("Zandstraat", "2"), form("Zandstraat", "3"), form("Zandstraat", "4")]) refs.push((await register(env, body)).data.reference);
  const ids = refs.map((r) => row(sqlite, r).id);
  const emails = refs.map((r) => row(sqlite, r).email.toLowerCase());
  const status = async () => Object.fromEntries((await admin(env, main, "GET", "garage/evenementen/2027/inschrijvingen")).data.map((r) => [r.reference, r.mail]));
  // Zonder bevestigingen: overal "—" (null).
  assert.deepEqual(Object.values(await status()), [null, null, null, null]);
  sqlite.exec("INSERT INTO comm_sends (id, newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at) VALUES (7, 1, NULL, 'test', 'test', 1, '{}', 'bezig', 'n', 'k7', 'n')");
  sqlite.exec(`INSERT INTO comm_recipients (send_id, email, status, accepted_at, reason, updated_at) VALUES
    (7, '${emails[0]}', 'aanvaard', '2027-02-01T10:00:00.000Z', NULL, 'n'),
    (7, '${emails[1]}', 'overgeslagen', NULL, 'afgemeld', 'n'),
    (7, '${emails[2]}', 'mislukt', NULL, NULL, 'n')`);
  sqlite.exec(`INSERT INTO comm_garage_confirmations (registration_id, newsletter_id, send_id, created_at) VALUES
    (${ids[0]}, 1, 7, 'n'), (${ids[1]}, 1, 7, 'n'), (${ids[2]}, 1, 7, 'n'), (${ids[3]}, NULL, NULL, 'n')`);
  const a = await status();
  assert.deepEqual(a[refs[0]], { state: "aanvaard", at: "2027-02-01T10:00:00.000Z", reason: null });
  assert.deepEqual(a[refs[1]], { state: "overgeslagen", at: null, reason: "afgemeld" });
  assert.equal(a[refs[2]].state, "mislukt");
  assert.deepEqual(a[refs[3]], { state: "geen", at: null, reason: null }, "ingeschreven terwijl de bevestiging uit stond");
  // Migratie 0024 (mail per wijk) voegt comm_recipients.registration_id toe: de nieuwste mail aan die inschrijving geldt.
  if (!sqlite.prepare("SELECT 1 FROM pragma_table_info('comm_recipients') WHERE name = 'registration_id'").get())
    sqlite.exec("ALTER TABLE comm_recipients ADD COLUMN registration_id INTEGER");
  sqlite.exec(`INSERT INTO comm_recipients (send_id, email, status, updated_at, registration_id) VALUES (7, 'ander@example.org', 'wachtend', 'n', ${ids[2]})`);
  assert.equal((await status())[refs[2]].state, "wachtend");
  // Ontbrekende tabel: de lijst werkt gewoon, alleen met wat de kolom registration_id nog kent.
  sqlite.exec("DROP TABLE comm_garage_confirmations");
  const rest = await status();
  assert.deepEqual([rest[refs[0]], rest[refs[3]], rest[refs[2]].state], [null, null, "wachtend"]);
  sqlite.exec("DROP TABLE comm_recipients");
  assert.deepEqual(Object.values(await status()), [null, null, null, null]);
});

test("overzicht: mails per wijk alleen als aantallen (verzonden, wachtend, mislukt, onzeker), voor elke rol en zonder adressen", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  sqlite.exec("PRAGMA foreign_keys = OFF");
  fakeServices({ "Zandstraat 1": [51.33, 4.87], "Zandstraat 2": [51.331, 4.871], "Stadionlaan 3": [51.31, 4.83] });
  const refs = [];
  for (const body of [form("Zandstraat", "1"), form("Zandstraat", "2"), form("Stadionlaan", "3")]) refs.push((await register(env, body)).data.reference);
  const [o1, o2, h1] = refs.map((r) => row(sqlite, r));
  assert.deepEqual([o1.association_id, o2.association_id, h1.association_id], ["oosthoek", "oosthoek", "hemelrijk"]);
  const dashboard = async (who) => (await admin(env, who, "GET", "garage/evenementen/2027/dashboard")).data;
  const mails = (d) => Object.fromEntries(d.associations.map((a) => [a.id, a.mail]));
  assert.deepEqual(mails(await dashboard(main)), { oosthoek: { sent: 0, waiting: 0, failed: 0, uncertain: 0 }, hemelrijk: { sent: 0, waiting: 0, failed: 0, uncertain: 0 } });
  sqlite.exec("INSERT INTO comm_sends (id, newsletter_id, snapshot_id, kind, mode, version, content, status, send_after, idempotency_key, created_at) VALUES (8, 1, NULL, 'test', 'test', 1, '{}', 'bezig', 'n', 'k8', 'n')");
  sqlite.exec(`INSERT INTO comm_recipients (send_id, email, status, accepted_at, updated_at, registration_id) VALUES
    (8, 'x1@example.org', 'aanvaard', '2027-02-01T10:00:00.000Z', 'n', ${o1.id}),
    (8, 'x2@example.org', 'onzeker', NULL, 'n', ${o2.id}),
    (8, 'x3@example.org', 'wachtend', NULL, 'n', ${h1.id})`);
  const expected = { oosthoek: { sent: 1, waiting: 0, failed: 0, uncertain: 1 }, hemelrijk: { sent: 0, waiting: 1, failed: 0, uncertain: 0 } };
  assert.deepEqual(mails(await dashboard(main)), expected);
  // Alleen lezen en Hemelrijk krijgen dezelfde aantallen, maar nooit een adres of naam.
  for (const id of [13, 11]) {
    const d = await dashboard(await cookie(id));
    assert.deepEqual(mails(d), expected, `gebruiker ${id}`);
    assert.ok(!JSON.stringify(d).includes("@") && !JSON.stringify(d).includes("Testvoornaam"), `gebruiker ${id}: geen persoonsgegevens`);
  }
});

// ---------- Deelnemerslijst ----------

test("deelnemerslijst: dezelfde rechten als de export; de server beslist; versie en datum; geannuleerde staan er niet in", async () => {
  const { sqlite, env, main, cookie } = await beheerSetup();
  fakeServices({ "Zandstraat 12": [51.33, 4.87], "Stadionlaan 3": [51.31, 4.83] });
  const o = (await register(env, form("Zandstraat", "12"))).data.reference;
  const h = (await register(env, form("Stadionlaan", "3"))).data.reference;
  const x = (await register(env, form("Opstal", "999"))).data.reference;
  const gone = (await register(env, form("Zandstraat", "30"))).data.reference;
  await admin(env, main, "POST", `garage/inschrijvingen/${row(sqlite, gone).id}/annuleren`, {});
  await admin(env, main, "PATCH", `garage/inschrijvingen/${row(sqlite, o).id}`, { status: "goedgekeurd" });
  const list = (who, wijk = "") => admin(env, who, "GET", `garage/evenementen/2027/deelnemerslijst${wijk ? `?wijk=${wijk}` : ""}`);
  const all = await list(main);
  assert.equal(all.status, 200);
  assert.deepEqual(all.data.rows.map((r) => r.reference), [o, h, x], "Oosthoek, Hemelrijk, dan wie nog een wijk nodig heeft; geannuleerd niet");
  assert.deepEqual(all.data.associations, ["Wijkvereniging Oosthoek", "Wijk Hemelrijk", "nog te kiezen"]);
  assert.deepEqual([all.data.rows[0].locationLabel, all.data.rows[0].saleAddress, all.data.draft], ["O-001", "Zandstraat 12", false]);
  assert.match(all.data.version, /^[0-9A-F]{6}$/);
  assert.ok(!Number.isNaN(Date.parse(all.data.generatedAt)));
  assert.equal((await list(main)).data.version, all.data.version, "dezelfde gegevens, dezelfde versie");
  assert.equal((await list(main, "hemelrijk")).data.rows.length, 1);
  // Eigen wijk wel, andere wijk en inschrijvingen zonder wijk niet.
  const own = await list(await cookie(11));
  assert.deepEqual(own.data.rows.map((r) => r.reference), [h]);
  assert.equal((await list(await cookie(11), "oosthoek")).status, 403);
  // Lezen van alle wijken geeft op zichzelf geen lijst van de andere wijk (zoals de export); met beide rechten wel.
  assert.deepEqual((await list(await cookie(14))).data.rows.map((r) => r.reference), [h]);
  assert.equal((await list(await cookie(14), "oosthoek")).status, 403);
  const both = await list(await cookie(15));
  assert.deepEqual(both.data.rows.map((r) => r.reference), [o, h], "beide wijken, nooit de inschrijvingen zonder wijk");
  assert.equal((await list(await cookie(13))).status, 403, "alleen lezen krijgt nooit een lijst");
  assert.equal((await admin(env, null, "GET", "garage/evenementen/2027/deelnemerslijst")).status, 401);
  assert.ok(sqlite.prepare("SELECT 1 FROM admin_audit WHERE action = 'deelnemerslijst'").get(), "elke lijst staat in het logboek");
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT * FROM admin_audit").all()).includes("Testvoornaam"));
  assert.notEqual(listVersion(["a|b"]), listVersion(["a|c"]));
  assert.equal(listVersion(["x", "y"]), listVersion(["y", "x"]));
});

// ---------- Openbare antwoorden: alleen toegelaten velden ----------

test("openbaar: het evenement, de kaart en de inschrijving geven uitsluitend toegelaten velden (geen persoonsgegevens, posities of interne velden)", async () => {
  const { sqlite, env, main } = await beheerSetup();
  fakeServices({ "Zandstraat 12": [51.33, 4.87] });
  const res = await register(env, form("Zandstraat", "12", { note: "Geheime opmerking", phone: "0400 00 00 00" }));
  assert.deepEqual(Object.keys(res.data).sort(), ["association", "reference", "review"], "alleen nummer, wijk en of het nagekeken wordt");
  await admin(env, main, "PATCH", `garage/inschrijvingen/${row(sqlite, res.data.reference).id}`, { status: "goedgekeurd" });
  sqlite.exec("UPDATE garage_events SET map_published_at = '2027-01-01T00:00:00.000Z', flyer_published_at = '2027-01-01T00:00:00.000Z'");
  const get = async (path) => {
    const response = await handleGaragePublic(new Request(`https://site.example${path}`, { headers: { "Cache-Control": "no-cache" } }), env, path.split("/").slice(3).filter(Boolean));
    return { status: response.status, text: await response.text() };
  };
  const event = await get("/api/garageverkoop");
  assert.deepEqual(
    Object.keys(JSON.parse(event.text)).sort(),
    ["addressNotice", "associations", "conditions", "confirmedLocations", "endTime", "eventDate", "flyerPublished", "id", "mapPublic", "period", "priceText", "registration", "startTime", "texts", "title", "turnstileSiteKey", "year"],
  );
  const map = await get("/api/garageverkoop/2027/kaart");
  const locations = JSON.parse(map.text);
  assert.equal(locations.length, 1);
  assert.deepEqual(Object.keys(locations[0]).sort(), ["association", "box", "categories", "color", "label", "lat", "lon", "number", "street"]);
  for (const text of [event.text, map.text, JSON.stringify(res.data)])
    assert.ok(!text.match(/Testvoornaam|Testfamilienaam|example\.org|0400|Geheime|source|geo_|submission|internal|erased|"id":\d/), `onverwacht veld in: ${text.slice(0, 200)}`);
  assert.ok(!event.text.includes("GV27") && !map.text.includes("GV27"), "geen inschrijfnummers in openbare lijsten");
  assert.equal(JSON.parse(event.text).flyerPublished, true);
});

// ---------- Permanente links ----------

test("permanente links: /garageverkoop/inschrijven en /garageverkoop/qr gaan naar de inschrijfpagina van het actuele jaar, met herkomst", () => {
  assert.deepEqual(GARAGE_LINKS.map((l) => [l.path, l.target]), [
    ["garageverkoop/inschrijven", "/#/garageverkoop/inschrijven?bron=link"],
    ["garageverkoop/qr", "/#/garageverkoop/inschrijven?bron=qr"],
  ]);
  const escape = (text) => text.replace(/[?.#/]/g, "\\$&");
  for (const link of GARAGE_LINKS) {
    const html = linkPage(link.target);
    assert.match(html, new RegExp(`<meta http-equiv="refresh" content="0; url=${escape(link.target)}">`));
    assert.ok(html.includes(`location.replace(${JSON.stringify(link.target)})`));
    assert.match(html, /noindex/);
    assert.match(html, new RegExp(`<a href="${escape(link.target)}">`), "ook zonder script bruikbaar");
    assert.ok(!/\b20\d\d\b/.test(html), "geen jaartal: de link werkt ook in de toekomst");
  }
});

// ---------- Flyer: ontwerp tot de datum bevestigd is; QR naar de permanente link ----------

// Een tekenvlak dat alleen noteert wat er getekend wordt.
function recorder() {
  const texts = [];
  const items = [];
  const rects = [];
  const surface = {
    text: (x, top, size, text, opts = {}) => {
      texts.push(text);
      items.push({ x, top, size, text, bold: opts.bold === true, align: opts.align ?? "left" });
    },
    rect: (x, top, w, h, opts) => rects.push({ x, top, w, h, fill: opts.fill }),
    line() {},
    circle() {},
    image() {},
    roundRect() {},
    photo() {},
  };
  return { surface, texts, items, rects };
}

test("flyer: zolang de datum niet bevestigd is staat op elke pagina de ontwerpvermelding en is er geen drukklare download", () => {
  const associations = [
    { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", logo: null },
    { id: "hemelrijk", name: "Wijk Hemelrijk", color: "#1f7aab", logo: null },
  ];
  const location = { label: "O-001", street: "Zandstraat", number: "12", box: null, association: "Wijkvereniging Oosthoek", color: "#24583d", categories: [], lat: 51.33, lon: 4.87 };
  const event = { year: 2027, title: "Garageverkoop 2027", eventDate: "2027-05-02", startTime: "09:00", endTime: "16:00", texts: {}, priceText: null, associations };
  const pagesOf = (model) => {
    const size = SIZES.A4;
    const list = layoutList(model, size);
    const assets = { logos: [], overview: null, details: [] };
    const out = [];
    for (const draw of [
      (s) => drawFront(s, model, assets, size, 1, 3),
      (s) => drawList(s, model, size, list.pages[0], list, 2, 3, true),
      (s) => drawDetail(s, model, model.groups[0], null, size, 3, 3),
    ]) {
      const r = recorder();
      draw(r.surface);
      out.push(r.texts);
    }
    return out;
  };
  const draft = buildModel({ event: { ...event, draft: true }, locations: [location] });
  assert.equal(draft.draft, true);
  for (const texts of pagesOf(draft)) assert.ok(texts.some((t) => t.includes(DRAFT_TEXT)), "elke pagina van een ontwerp heeft de vermelding");
  assert.equal(downloadAllowed(draft), false);
  assert.deepEqual(allowedDownloads(draft), ["pdf-a4"], "alleen een ontwerp-pdf");
  const final = buildModel({ event: { ...event, draft: false }, locations: [location] });
  const noFlag = buildModel({ event, locations: [location] });
  for (const model of [final, noFlag]) {
    assert.equal(model.draft, false);
    for (const texts of pagesOf(model)) assert.ok(!texts.some((t) => t.includes("ONTWERP")), "een bevestigde flyer heeft geen ontwerpmerk");
    assert.equal(downloadAllowed(model), true);
    assert.equal(allowedDownloads(model).length, 6);
  }
  // Generatiedatum en versie staan op elke pagina (voettekst).
  for (const texts of pagesOf(final)) assert.ok(texts.some((t) => /Gemaakt .* versie [0-9A-F]{6}/.test(t)), "generatiedatum en versie");
});

test("twee soorten flyer: inschrijvingsflyer (formulier, periode, geen adressen) en bezoekersflyer (QR naar de kaart)", () => {
  const associations = [
    { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", logo: null },
    { id: "hemelrijk", name: "Wijk Hemelrijk", color: "#1f7aab", logo: null },
  ];
  const location = { label: "O-001", street: "Zandstraat", number: "12", box: null, association: "Wijkvereniging Oosthoek", color: "#24583d", categories: [], lat: 51.33, lon: 4.87 };
  const period = { opensAt: "2027-02-01T08:00:00.000Z", closesAt: "2027-04-10T21:59:00.000Z" };
  const event = { year: 2027, title: "Garageverkoop 2027", eventDate: "2027-04-24", startTime: "09:00", endTime: "16:00", texts: { verkopersinfo: "Je verkoopt aan je eigen huis." }, priceText: "gratis", associations, period };
  const textsOf = (model) => {
    const r = recorder();
    drawRegistration(r.surface, model, model.groups.map((g) => ({ name: g.association.name, color: g.color, bitmap: null })), SIZES.A4);
    return r.texts;
  };
  const model = buildModel({ event, locations: [location] });
  const texts = textsOf(model);
  assert.ok(texts.includes("Schrijf je in"));
  assert.ok(texts.includes("GARAGEVERKOOP 2027") && texts.includes("Oosthoek & Hemelrijk – Beerse"), "titel en de wijken in het kort");
  assert.ok(texts.includes("Zaterdag 24 april 2027") && texts.includes("van 9.00 uur tot 16.00 uur"), "datum en uren");
  assert.ok(!texts.some((t) => t.includes("Voorlopige datum")), "een bevestigde datum is niet voorlopig");
  assert.ok(texts.some((t) => t.includes("Inschrijven kan van maandag 1 februari 2027, 9.00 uur")), "inschrijvingsperiode in Belgische tijd");
  assert.ok(texts.join("").includes("wijkvereniging-oosthoek.pages.dev/garageverkoop/inschrijven"), "de permanente link staat erbij (desnoods over twee regels)");
  assert.ok(texts.includes("OOSTHOEK") && texts.includes("HEMELRIJK"), "beide wijken (zonder logo: de naam in een vak)");
  assert.ok(texts.some((t) => t.includes("Je verkoopt aan je eigen huis.")) && texts.some((t) => t.includes("Deelname: gratis")));
  assert.ok(!texts.some((t) => t.includes("Zandstraat") || t.includes("O-001")), "geen adressen of nummers op de inschrijvingsflyer");
  assert.ok(!texts.some((t) => t.includes("ONTWERP")));
  assert.deepEqual(allowedRegistrationDownloads(model), ["inschrijving-a4", "inschrijving-a3", "inschrijving-png", "inschrijving-social"]);
  // Geen periode: "volgt"; ontwerp: rode vermelding, voorlopige datum en alleen een ontwerp-pdf en een ontwerpbeeld voor sociale media.
  const draft = buildModel({ event: { ...event, period: null, draft: true }, locations: [] });
  assert.ok(textsOf(draft).includes("De inschrijvingsperiode wordt nog bekendgemaakt."));
  assert.ok(textsOf(draft).some((t) => t.includes(DRAFT_TEXT)));
  assert.ok(textsOf(draft).includes("Voorlopige datum: zaterdag 24 april 2027") && textsOf(draft).includes("De datum kan nog aangepast worden."));
  assert.deepEqual(allowedRegistrationDownloads(draft), ["inschrijving-a4", "inschrijving-social"]);
  // Inschrijven voorbij: geen inschrijvingsflyer meer.
  assert.deepEqual(allowedRegistrationDownloads(buildModel({ event: { ...event, registrationEnded: true }, locations: [] })), []);
  // De bezoekersflyer verwijst alleen naar de kaart, nooit naar het formulier.
  assert.equal(model.qrUrl, MAP_URL);
  const front = recorder();
  drawFront(front.surface, model, { logos: [], overview: null, details: [] }, SIZES.A4, 1, 1);
  assert.ok(!front.texts.some((t) => t.includes("garageverkoop/qr") || t.includes("garageverkoop/inschrijven") || t.includes("Schrijf je in")));
  assert.equal(momentText("2027-04-10T21:59:00.000Z"), "zaterdag 10 april 2027, 23.59 uur");
});

test("inschrijvingsflyer A4, A3 en sociale media: inhoud uit de instellingen, contact per wijk, grote QR, niets afgekapt of buiten de pagina", () => {
  const associations = [
    { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", logo: null, email: "fictief@oosthoek.test" },
    { id: "hemelrijk", name: "Wijk Hemelrijk", color: null, logo: null, email: null },
  ];
  const event = { year: 2027, title: "Garageverkoop 2027", eventDate: "2027-04-24", startTime: "09:00", endTime: "16:00", texts: {}, priceText: null, associations, draft: true, period: null };
  const model = buildModel({ event, locations: [] });
  assert.equal(model.subtitle, "Oosthoek & Hemelrijk – Beerse");
  assert.deepEqual(model.contacts, [{ name: "Oosthoek", email: "fictief@oosthoek.test" }], "alleen wijken met een ingevuld adres");
  assert.deepEqual([shortName("Wijkvereniging Oosthoek"), shortName("Wijk Hemelrijk"), shortName("De Kern")], ["Oosthoek", "Hemelrijk", "De Kern"]);
  assert.equal(joinNames(["A", "B", "C"]), "A, B & C");
  const logos = model.groups.map((g) => ({ name: g.association.name, color: g.color, bitmap: null }));
  const qrModules = qrDrawing(REGISTRATION_QR_URL).size;
  const draws = [
    ["A4", SIZES.A4, (s) => drawRegistration(s, model, logos, SIZES.A4)],
    ["A3", SIZES.A3, (s) => drawRegistration(s, model, logos, SIZES.A3)],
    ["sociaal", SOCIAL, (s) => drawRegistrationSocial(s, model, logos, SOCIAL)],
  ];
  for (const [name, size, draw] of draws) {
    const r = recorder();
    draw(r.surface);
    const all = r.texts.join("\n");
    assert.ok(!r.texts.some((t) => t.endsWith("…")), `${name}: niets afgekapt: ${r.texts.filter((t) => t.endsWith("…")).join(" | ")}`);
    for (const t of r.items) {
      const w = textWidth(t.text, t.size, t.bold);
      const left = t.align === "center" ? t.x - w / 2 : t.align === "right" ? t.x - w : t.x;
      assert.ok(left >= 0 && left + w <= size.width + 0.01 && t.top <= size.height, `${name}: binnen de pagina: ${t.text}`);
    }
    assert.ok(r.texts.includes("GARAGEVERKOOP 2027") && r.texts.includes("Oosthoek & Hemelrijk – Beerse"), `${name}: titel en wijken`);
    assert.ok(r.texts.includes("Voorlopige datum: zaterdag 24 april 2027") && r.texts.includes("van 9.00 uur tot 16.00 uur"), `${name}: voorlopige datum en uren`);
    assert.ok(all.includes(DRAFT_TEXT), `${name}: ontwerpvermelding`);
    assert.ok(r.texts.join("").includes("wijkvereniging-oosthoek.pages.dev/garageverkoop/inschrijven"), `${name}: de korte link`);
    // De QR-code: een wit vierkant met de stille zone; op papier is de code zelf minstens ± 55 mm.
    const qr = Math.max(...r.rects.filter((q) => q.w === q.h && q.fill && q.fill.every((c) => c === 255)).map((q) => q.w));
    if (name !== "sociaal") assert.ok(((qr * (qrModules - 8)) / qrModules / 72) * 25.4 * (595 / size.width) >= 55, `${name}: QR-code groot genoeg (${qr} pt)`);
    else assert.ok(qr >= 170, "sociaal: QR-code groot");
    if (name === "sociaal") continue;
    assert.ok(all.includes("Regels in het kort") && all.includes("Na je inschrijving") && all.includes("Vragen?"));
    assert.ok(r.texts.includes("Oosthoek:") && r.texts.includes("fictief@oosthoek.test") && !r.texts.includes("Hemelrijk:"), `${name}: alleen ingevulde e-mailadressen`);
    for (const p of GARAGE_PHONES) assert.ok(r.texts.includes(`${p.label}:`) && r.texts.includes(p.number), `${name}: ${p.label}`);
    assert.ok(r.texts.join(" ").includes(FLYER_RULES[0]), `${name}: zonder eigen info voor verkopers de korte regels`);
  }
  // Zonder datum en uren: niets verzonnen; bevestigd: geen ontwerpmerk.
  const bare = buildModel({ event: { ...event, eventDate: null, startTime: null, endTime: null, draft: false }, locations: [] });
  for (const draw of [(s) => drawRegistration(s, bare, logos, SIZES.A4), (s) => drawRegistrationSocial(s, bare, logos, SOCIAL)]) {
    const r = recorder();
    draw(r.surface);
    assert.ok(r.texts.includes("Datum volgt") && !r.texts.some((t) => /Voorlopige|uur\b|ONTWERP/.test(t)), r.texts.join(" | "));
  }
});

test("bezoekersflyer, voorkant met twee wijken: datum, uren en het webadres onder de QR staan er volledig (niets afgekapt)", () => {
  // Browsercontrole 05-12-2026: met twee logo's werd de kop "… van 9.00 uur tot 16.00…" en het adres onder de QR "…/#/garag…".
  const associations = [
    { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", logo: null },
    { id: "hemelrijk", name: "Wijk Hemelrijk", color: "#1f7aab", logo: null },
  ];
  const location = { label: "O-001", street: "Zandstraat", number: "12", box: null, association: "Wijkvereniging Oosthoek", color: "#24583d", categories: [], lat: 51.33, lon: 4.87 };
  const event = { year: 2027, title: "Garageverkoop 2027", eventDate: "2027-04-24", startTime: "09:00", endTime: "16:00", texts: {}, priceText: null, associations };
  const model = buildModel({ event, locations: [location] });
  const logos = associations.map((a) => ({ name: a.name, color: a.color, bitmap: null }));
  for (const size of [SIZES.A4, SIZES.A3]) {
    const r = recorder();
    drawFront(r.surface, model, { logos, overview: null, details: [] }, size, 1, 1);
    assert.ok(!r.texts.some((t) => t.endsWith("…")), `niets afgekapt: ${r.texts.filter((t) => t.endsWith("…")).join(" | ")}`);
    const all = r.texts.join("\n");
    assert.ok(all.includes("zaterdag 24 april 2027") && all.includes("van 9.00 uur tot 16.00 uur"), "datum en volledige uren");
    assert.ok(r.texts.join("").includes(MAP_URL.replace(/^https?:\/\//, "")), "het volledige webadres van de kaart, over hooguit twee regels");
  }
});

test("inschrijven voorbij: pas na het einde van de periode en als de inschrijving niet meer openstaat", () => {
  const e = { status: "gepland", event_date: "2027-04-24", reg_opens_at: "2027-02-01T08:00:00.000Z", reg_closes_at: "2027-04-10T21:59:00.000Z", conditions_text: "x", conditions_version: "1", auto_open: 1, auto_close: 1 };
  assert.equal(registrationEnded(e, "2027-03-01T00:00:00.000Z"), false, "tijdens de periode");
  assert.equal(registrationEnded(e, "2027-04-11T00:00:00.000Z"), true, "na het einde");
  assert.equal(registrationEnded({ ...e, auto_close: 0 }, "2027-04-11T00:00:00.000Z"), false, "blijft open tot een beheerder sluit");
  assert.equal(registrationEnded({ ...e, reg_closes_at: null, reg_opens_at: null }, "2027-04-11T00:00:00.000Z"), false, "zonder periode niet voorbij");
  assert.equal(registrationEnded({ ...e, status: "concept" }, "2026-12-05T00:00:00.000Z"), false, "concept vóór het einde: ontwerp, niet voorbij");
});

test("flyer: de inschrijf-QR verwijst naar de permanente link zonder jaartal", () => {
  assert.equal(REGISTRATION_QR_URL, "https://wijkvereniging-oosthoek.pages.dev/garageverkoop/qr");
  assert.ok(!/20\d\d/.test(REGISTRATION_QR_URL));
  const svg = registrationQrSvg();
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.ok(svg.includes("<path d=\"M"), "met QR-modules");
  assert.ok(GARAGE_LINKS.some((l) => REGISTRATION_QR_URL.endsWith(`/${l.path}`) && l.target.includes("bron=qr")), "de link bestaat en geeft herkomst qr mee");
});

test("navigatieknop op de openbare kaart: een link met alleen de coordinaten of het adres, nooit een naam", () => {
  const at = routeUrl({ label: "O-001", street: "Zandstraat", number: "12", box: null, association: "x", color: "#24583d", categories: [], lat: 51.33, lon: 4.87 });
  assert.equal(new URL(at).searchParams.get("destination"), "51.33,4.87");
  const without = routeUrl({ label: "O-002", street: "Zandstraat", number: "12", box: "3", association: "x", color: "#24583d", categories: [], lat: null, lon: null });
  assert.match(decodeURIComponent(without), /Zandstraat 12.*2340 Beerse/);
  assert.ok(!/GV27|@/.test(at + without));
});

// Garageverkoop (B1) lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van wrangler, met een verse
// lokale database, uitsluitend fictieve gegevens en willekeurige testwaarden. Turnstile-siteverify en de geolocatiedienst
// zijn lokale nabootsingen (alleen in de tijdelijke kopie omgeleid). Gebruik: npm run test:garage.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBrusselsInput } from "../../src/inschrijving/periode.ts";
import { DEFAULT_CONDITIONS } from "../../src/garage/teksten.ts";
import { readXlsx } from "../xlsx-lezen.mjs";

const PORT = 8851;
const VERIFY_PORT = 8852;
const GEO_PORT = 8853;
const BASE = `http://127.0.0.1:${PORT}`;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-garage-"));
const state = path.join(work, "state");
const dir = path.join(work, "site");
const beheerWachtwoord = randomBytes(24).toString("hex");
// Testsleutels uit de Turnstile-documentatie: 1x… keurt altijd goed.
const spamSleutel = (n) => `${n}x${"0".repeat(31)}AA`;
const siteKey = `1x${"0".repeat(20)}AA`;
const dummyAnswer = ["XXXX", "DUMMY", "TOKEN", "XXXX"].join(".");

// ---------- Nabootsingen ----------

const fakeSiteverify = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData().catch(() => null);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: String(form?.get("secret") ?? "").startsWith("1x") && Boolean(form?.get("response")) }));
  });
});
const geoCalls = [];
const result = (street, number, lat, lon) => ({
  Municipality: "Beerse",
  Zipcode: "2340",
  Thoroughfarename: street,
  Housenumber: number,
  FormattedAddress: `${street} ${number}, 2340 Beerse`,
  Location: { Lat_WGS84: lat, Lon_WGS84: lon },
  LocationType: "crab_huisnummer_afgeleidVanGebouw",
});
const fakeGeo = createServer((req, res) => {
  const q = new URL(req.url, "http://x").searchParams.get("q") ?? "";
  geoCalls.push(q);
  // Alleen deze adressen zijn exact bekend (de inschrijving controleert het huisnummer bij het register); Steenovensstraat 47
  // geeft alleen een buur terug, alle andere adressen bestaan niet.
  const known = {
    "Zandstraat 12": [51.3301, 4.8702],
    "Stadionlaan 3": [51.3151, 4.8302],
    "Nieuwe Dreef 2": [51.3202, 4.8403],
    "Brugstraat 50": [51.3253, 4.8504],
    "Opstal 7": [51.3354, 4.8605],
    "Veldstraat 8": [51.3405, 4.8706],
  };
  const hit = Object.keys(known).find((a) => q.startsWith(`${a},`));
  const list = hit
    ? [result(hit.slice(0, hit.lastIndexOf(" ")), hit.slice(hit.lastIndexOf(" ") + 1), known[hit][0], known[hit][1])]
    : q.startsWith("Steenovensstraat 47,")
      ? [result("Steenovensstraat", "49", 51.33, 4.88)]
      : [];
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ LocationResult: list }));
});
await new Promise((r) => fakeSiteverify.listen(VERIFY_PORT, "127.0.0.1", r));
await new Promise((r) => fakeGeo.listen(GEO_PORT, "127.0.0.1", r));

// ---------- Lokale server ----------

function prepare() {
  for (const part of ["functions", "server", "src", "migrations", "wrangler.toml"]) cpSync(path.join(repo, part), path.join(dir, part), { recursive: true });
  const serverFile = path.join(dir, "server/inschrijven.ts");
  const source = readFileSync(serverFile, "utf8");
  const local = source.replace("https://challenges.cloudflare.com/turnstile/v0/siteverify", `http://127.0.0.1:${VERIFY_PORT}/siteverify`);
  assert.notEqual(local, source, "siteverify-adres niet gevonden");
  writeFileSync(serverFile, local);
  mkdirSync(path.join(dir, "_site"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", state], { cwd: dir, env: wranglerEnv, encoding: "utf8" });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

// Alleen voor de proef op het vervallen van een code: rechtstreeks in de lokale testdatabase (server gestopt).
function localSql(sql) {
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "execute", "oosthoek-inschrijvingen", "--local", "--persist-to", state, "--command", sql], { cwd: dir, env: wranglerEnv, encoding: "utf8" });
  assert.equal(run.status, 0, `sql mislukt:\n${run.stdout}\n${run.stderr}`);
}

async function start() {
  const vars = [
    ["ADMIN_PASSWORD", beheerWachtwoord],
    ["TURNSTILE_SITE_KEY", siteKey],
    ["TURNSTILE_SECRET", spamSleutel(1)],
    ["GEOLOCATIE_URL", `http://127.0.0.1:${GEO_PORT}/geolocation/v4/Location`],
  ];
  const bindings = vars.flatMap(([k, v]) => ["--binding", `${k}=${v}`]);
  const args = ["pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", state, "--show-interactive-dev-session=false", "--log-level", "warn", "--kv", "MEDIA", ...bindings];
  const child = spawn(process.execPath, [wranglerBin, ...args], { cwd: dir, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/api/garageverkoop`)).status === 200) return child;
    } catch {}
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  stop(child);
  throw new Error(`wrangler startte niet:\n${output.slice(-2000)}`);
}

function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

// ---------- Hulpjes ----------

const cookies = {};
async function call(method, url, body, who, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      // De openbare GET's staan 60 s in de cache (server/garage-publiek.ts); deze test wil elke verandering meteen zien.
      "Cache-Control": "no-cache",
      ...(body !== undefined ? { "Content-Type": "application/json", Origin: BASE } : {}),
      ...(who && cookies[who] ? { Cookie: cookies[who] } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, data, text, headers: res.headers, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}
const g = (who, method, url, body) => call(method, `/api/beheer/garage${url}`, body, who);
const loginMet = (email, pw) => call("POST", "/api/beheer/login", email === null ? { password: pw } : { email, password: pw });
async function download(url, who) {
  const res = await fetch(BASE + url, { headers: { Cookie: cookies[who] } });
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
}

let ip = 0;
// Fictieve verkopers; elke inschrijving via een andere (fictieve) aansluiting, zodat de misbruikgrens niet meespeelt.
const people = [];
function seller(street, houseNumber, over = {}) {
  const n = people.length + 1;
  const person = { firstName: `Testverkoper${n}`, lastName: `Fictief${n}`, email: `verkoper${n}@example.org`, phone: `0400 00 00 ${String(n).padStart(2, "0")}`, note: `Opmerking van verkoper ${n}` };
  people.push(person);
  return {
    submissionId: randomUUID(),
    ...person,
    street,
    houseNumber,
    categories: ["boeken", "speelgoed"],
    publish: true,
    confirmations: { conditions: true, addressNotice: true, privacy: true },
    conditionsVersion: event.conditions.version,
    addressNoticeVersion: event.addressNotice.version,
    turnstileToken: dummyAnswer,
    ...over,
  };
}
const register = (body, year = 2027) => call("POST", `/api/garageverkoop/${year}/inschrijven`, body, null, { "CF-Connecting-IP": `198.18.7.${++ip}` });
// Geen enkele naam, e-mail, telefoon of opmerking van een verkoper in deze tekst.
function noPersonalData(text, label, list = people) {
  for (const p of list) for (const value of [p.firstName, p.lastName, p.email, p.phone, p.note]) assert.ok(!text.includes(value), `${label} bevat ${value}`);
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

let child;
let event;
const reg = {};
const users = {};
try {
  prepare();
  child = await start();

  await step("zonder aanmelding 401; openbaar zonder gepland jaar: 'Datum volgt'", async () => {
    assert.equal((await call("GET", "/api/beheer/ik")).status, 401);
    assert.equal((await g(null, "GET", "/wijken")).status, 401);
    const pub = await call("GET", "/api/garageverkoop");
    assert.equal(pub.status, 200);
    assert.equal(pub.data.year, null);
    assert.equal(pub.data.registration, "closed");
  });

  await step("oud verenigingswachtwoord met de bestaande loginvorm {password} = hoofdbeheerder", async () => {
    const login = await loginMet(null, beheerWachtwoord);
    assert.equal(login.status, 204);
    cookies.main = login.cookie;
    const me = await call("GET", "/api/beheer/ik", undefined, "main");
    assert.deepEqual([me.data.role, me.data.legacy, me.data.id], ["hoofdbeheerder", true, null]);
    assert.equal((await call("GET", "/api/beheer/evenementen", undefined, "main")).status, 200, "Sinterklaas blijft open voor de hoofdbeheerder");
    assert.equal((await g("main", "GET", "/wijken")).data.length, 2);
    const streets = (await g("main", "GET", "/straten")).data;
    assert.equal(streets.length, 51);
    assert.equal(streets.filter((s) => s.associationId === "oosthoek").length, 30);
    assert.equal((await g("main", "GET", "/straten/test?straat=Steenovensstraat&huisnummer=47")).data.associationId, null);
    assert.equal((await g("main", "GET", "/straten/test?straat=Stadionlaan&huisnummer=3")).data.associationId, "hemelrijk");
  });

  await step("nieuw jaar = concept met voorlopige datum, zonder prijs, met het standaardreglement, inschrijven dicht; daarna ingevuld en gepland", async () => {
    // Meteen met een voorlopige datum (opdracht 05-12): die moet in hetzelfde jaar liggen en blijft onbevestigd.
    assert.equal((await g("main", "POST", "/evenementen", { jaar: 2027, eventDate: "2028-04-22" })).status, 400);
    assert.equal((await g("main", "POST", "/evenementen", { jaar: 2027, eventDate: "2027-02-30" })).status, 400);
    const made = await g("main", "POST", "/evenementen", { jaar: 2027, eventDate: "2027-04-24" });
    assert.equal(made.status, 201);
    assert.deepEqual(
      [made.data.status, made.data.eventDate, made.data.dateConfirmed, made.data.registration, made.data.priceText, made.data.conditions?.text, made.data.confirmMail],
      ["concept", "2027-04-24", false, "closed", null, DEFAULT_CONDITIONS, false],
    );
    assert.equal((await g("main", "POST", "/evenementen", { jaar: 2027 })).status, 409);
    assert.equal((await call("GET", "/api/garageverkoop")).data.year, null, "een concept is niet openbaar");
    const period = { opensAt: toBrusselsInput(new Date(Date.now() - 86400_000).toISOString()), closesAt: toBrusselsInput(new Date(Date.now() + 30 * 86400_000).toISOString()) };
    // Een voorlopige datum kan niet openbaar: eerst bevestigen (alleen de hoofdbeheerder).
    const early = await g("main", "PATCH", "/evenementen/2027", { eventDate: "2027-05-02", status: "gepland" });
    assert.equal(early.status, 400, "gepland zonder bevestigde datum wordt geweigerd");
    assert.match(JSON.stringify(early.data), /datum/);
    assert.equal((await g("main", "GET", "/evenementen")).data.find((e) => e.year === 2027).status, "concept");
    const res = await g("main", "PATCH", "/evenementen/2027", {
      eventDate: "2027-05-02",
      dateConfirmed: true,
      startTime: "09:00",
      endTime: "16:00",
      period,
      conditionsText: "Fictieve voorwaarden voor de test.\nTweede regel.",
      addressNoticeText: "Je adres komt op de openbare kaart en de flyer.",
      texts: { praktisch: "Fictieve praktische info." },
      status: "gepland",
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    event = res.data;
    assert.equal(event.registration, "open");
    const pub = (await call("GET", "/api/garageverkoop")).data;
    assert.deepEqual([pub.year, pub.registration, pub.turnstileSiteKey, pub.mapPublic, pub.associations.length], [2027, "open", siteKey, false, 2]);
    assert.equal(pub.conditions.version, event.conditions.version);
  });

  await step("openbaar inschrijven: Turnstile, verplichte bevestigingen, wijk automatisch of 'te controleren'", async () => {
    assert.equal((await register({ ...seller("Zandstraat", "1"), turnstileToken: "" })).status, 400);
    assert.equal((await register({ ...seller("Zandstraat", "1"), confirmations: { conditions: false, addressNotice: true, privacy: true } })).status, 400);
    assert.equal((await register({ ...seller("Zandstraat", "1"), conditionsVersion: "oud" })).status, 409);
    people.length = 0;
    for (const [key, street, number, over] of [
      ["a", "Zandstraat", "12"],
      ["a2", "zandstraat", "12"],
      ["b", "Stadionlaan", "3"],
      ["c", "Steenovensstraat", "47"],
      ["d", "Nieuwe Dreef", "2"],
      ["e", "Brugstraat", "50", { publish: false, confirmations: { conditions: true, addressNotice: false, privacy: true } }],
      ["f", "Opstal", "7"],
    ]) {
      const body = seller(street, number, over);
      const res = await register(body);
      assert.equal(res.status, 201, JSON.stringify(res.data));
      reg[key] = { ...res.data, body, person: people.at(-1) };
    }
    assert.deepEqual(
      Object.fromEntries(Object.entries(reg).map(([k, r]) => [k, r.association?.id ?? null])),
      { a: "oosthoek", a2: "oosthoek", b: "hemelrijk", c: null, d: "hemelrijk", e: "hemelrijk", f: "oosthoek" },
    );
    assert.equal(reg.c.review, true);
    assert.match(reg.a.reference, /^GV27-\d{4}$/);
    const again = await register(reg.b.body);
    assert.deepEqual([again.status, again.data.reference], [200, reg.b.reference], "zelfde inzending = zelfde inschrijving");
    noPersonalData(JSON.stringify((await call("GET", "/api/garageverkoop")).data), "openbare evenementinfo");
  });

  await step("gebruikers: uitnodigen (code één keer), activeren (eenmalig), aanmelden met e-mail en wachtwoord", async () => {
    for (const [key, name, role, associationId] of [
      ["hemelrijk", "Fictieve Beheerder Hemelrijk", "garage_beheerder", "hemelrijk"],
      ["lezer", "Fictieve Lezer Oosthoek", "alleen_lezen", "oosthoek"],
      ["laat", "Fictieve Laatkomer", "garage_beheerder", "oosthoek"],
    ]) {
      const res = await call("POST", "/api/beheer/gebruikers", { name, email: `${key}@example.org`, role, associationId, rights: { alle_jaren: true } }, "main");
      assert.equal(res.status, 201, JSON.stringify(res.data));
      users[key] = { id: res.data.user.id, code: res.data.code, email: `${key}@example.org` };
    }
    const list = (await call("GET", "/api/beheer/gebruikers", undefined, "main")).data;
    assert.ok(!JSON.stringify(list).includes(users.hemelrijk.code), "de code staat niet in het overzicht");
    for (const key of ["hemelrijk", "lezer"]) {
      const res = await call("POST", "/api/beheer/activeren", { code: users[key].code });
      assert.equal(res.status, 200);
      const pw = res.data.password;
      assert.equal(pw.length, 20);
      users[key].pw = pw;
      assert.equal((await call("POST", "/api/beheer/activeren", { code: users[key].code })).status, 400, "code eenmalig");
      const login = await loginMet(users[key].email, pw);
      assert.equal(login.status, 204);
      cookies[key] = login.cookie;
    }
    const me = (await call("GET", "/api/beheer/ik", undefined, "hemelrijk")).data;
    assert.deepEqual([me.role, me.associationId, me.legacy], ["garage_beheerder", "hemelrijk", false]);
    assert.equal((await loginMet(users.hemelrijk.email, randomBytes(10).toString("hex"))).status, 401);
  });

  await step("hoofdbeheerder ziet alles; Hemelrijk-beheerder alleen Hemelrijk (lijst, detail, wijzigen, export)", async () => {
    const all = (await g("main", "GET", "/evenementen/2027/inschrijvingen")).data;
    assert.equal(all.length, 7);
    const c = all.find((r) => r.reference === reg.c.reference);
    assert.deepEqual([c.status, c.associationId], ["te_controleren", null]);
    assert.match(c.associationReason, /Huisnummer niet gevonden in het officiële adressenregister/);
    for (const r of all) reg[Object.keys(reg).find((k) => reg[k].reference === r.reference)].id = r.id;
    const own = await g("hemelrijk", "GET", "/evenementen/2027/inschrijvingen");
    assert.equal(own.status, 200);
    assert.deepEqual(own.data.map((r) => r.reference).sort(), [reg.b, reg.d, reg.e].map((r) => r.reference).sort());
    noPersonalData(own.text, "lijst Hemelrijk", ["a", "a2", "c", "f"].map((k) => reg[k].person));
    assert.equal((await g("hemelrijk", "GET", "/evenementen/2027/inschrijvingen?wijk=oosthoek")).status, 403);
    for (const key of ["a", "c"]) {
      assert.equal((await g("hemelrijk", "GET", `/inschrijvingen/${reg[key].id}`)).status, 403);
      assert.equal((await g("hemelrijk", "PATCH", `/inschrijvingen/${reg[key].id}`, { status: "goedgekeurd" })).status, 403);
    }
    assert.equal((await g("hemelrijk", "GET", `/inschrijvingen/${reg.b.id}`)).data.email, reg.b.person.email);
    const book = await download("/api/beheer/garage/evenementen/2027/export", "hemelrijk");
    assert.equal(book.status, 200);
    const rows = readXlsx(book.bytes).Inschrijvingen.rows;
    assert.deepEqual(rows.slice(1).map((r) => r[0]).sort(), [reg.b, reg.d, reg.e].map((r) => r.reference).sort());
    assert.equal((await download("/api/beheer/garage/evenementen/2027/export?wijk=oosthoek", "hemelrijk")).status, 403);
    assert.equal(readXlsx((await download("/api/beheer/garage/evenementen/2027/export", "main")).bytes).Inschrijvingen.rows.length, 8);
  });

  await step("Hemelrijk-beheerder en alleen-lezen krijgen 403 op ALLE Sinterklaasroutes en op gebruikersbeheer", async () => {
    const routes = [
      "/evenementen", "/evenementen/sinterklaas-2026/inschrijvingen", "/evenementen/sinterklaas-2026/export", "/gps", "/sinterklaas",
      "/media", "/media/kleurplaten", "/galerij", "/galerij/2026", "/communicatie", "/communicatie/nieuwsbrieven", "/routes", "/bewaren",
      "/status", "/status/opslag", "/teksten", "/statistieken", "/gebruikers", "/gebruikers/logboek",
    ];
    for (const who of ["hemelrijk", "lezer"])
      for (const route of routes) assert.equal((await call("GET", `/api/beheer${route}`, undefined, who)).status, 403, `${who} ${route}`);
    assert.equal((await call("PATCH", "/api/beheer/evenementen/sinterklaas-2026", { status: "open" }, "hemelrijk")).status, 403);
    assert.equal((await call("POST", "/api/beheer/gebruikers", { name: "X", email: "x@example.org", role: "hoofdbeheerder" }, "hemelrijk")).status, 403);
    assert.equal((await g("hemelrijk", "POST", "/evenementen", { jaar: 2028 })).status, 403);
    assert.equal((await g("hemelrijk", "PATCH", "/evenementen/2027", { status: "concept" })).status, 403);
  });

  await step("alleen-lezen: dashboard en tellingen zonder namen; geen inschrijvingen, details of export", async () => {
    const dash = await g("lezer", "GET", "/evenementen/2027/dashboard");
    assert.equal(dash.status, 200);
    assert.equal(dash.data.total, 7);
    assert.equal(dash.data.unassigned, 1);
    assert.equal(dash.data.associations.find((a) => a.id === "hemelrijk").byStatus.nieuw, 3);
    noPersonalData(dash.text, "dashboard");
    assert.equal((await g("lezer", "GET", "/evenementen/2027/inschrijvingen")).status, 403);
    assert.equal((await g("lezer", "GET", `/inschrijvingen/${reg.f.id}`)).status, 403);
    assert.equal((await download("/api/beheer/garage/evenementen/2027/export", "lezer")).status, 403);
    assert.equal((await g("lezer", "GET", "/logboek")).status, 403);
    const map = await g("lezer", "GET", "/evenementen/2027/kaart");
    assert.deepEqual([map.status, map.data.locations.length], [200, 0]);
    noPersonalData(JSON.stringify((await g("lezer", "GET", "/evenementen/2027")).data), "evenement");
  });

  await step("goedkeuren: vaste nummers per wijk, zelfde adres = één locatie; wijk kiezen bij 'te controleren'", async () => {
    const approve = async (who, key, extra = {}) => g(who, "PATCH", `/inschrijvingen/${reg[key].id}`, { status: "goedgekeurd", ...extra });
    for (const [key, label] of [["b", "H-001"], ["d", "H-002"], ["e", "H-003"]]) assert.equal((await approve("hemelrijk", key)).data.location.label, label);
    assert.equal((await approve("hemelrijk", "a")).status, 403);
    assert.equal((await approve("main", "a")).data.location.label, "O-001");
    assert.equal((await approve("main", "a2")).data.location.label, "O-001", "tweede verkoper, zelfde adres");
    assert.equal((await approve("main", "c")).status, 409, "eerst de wijk kiezen");
    const c = await approve("main", "c", { associationId: "oosthoek" });
    assert.deepEqual([c.status, c.data.associationId, c.data.location.label], [200, "oosthoek", "O-002"]);
  });

  await step("openbare kaart: eerst 404; daarna alleen goedgekeurde, publieke locaties met de toegelaten velden", async () => {
    assert.equal((await call("GET", "/api/garageverkoop/2027/kaart")).status, 404);
    // Gezamenlijke interne kaart al tijdens de voorbereiding: Hemelrijk ziet de gedeelde locaties van Oosthoek (zelfde regels als
    // de openbare kaart: goedgekeurd en publiek), zonder namen of contactgegevens, terwijl de openbare kaart nog dicht is.
    const shared = await g("hemelrijk", "GET", "/evenementen/2027/kaart");
    assert.equal(shared.status, 200);
    assert.deepEqual(shared.data.others.map((l) => l.label).sort(), ["O-001", "O-002"]);
    noPersonalData(JSON.stringify(shared.data.others), "gedeelde locaties andere wijk");
    assert.equal((await g("hemelrijk", "POST", "/evenementen/2027/kaart-publiceren", { published: true })).status, 403);
    assert.equal((await g("main", "POST", "/evenementen/2027/kaart-publiceren", { published: true })).status, 200);
    const map = await call("GET", "/api/garageverkoop/2027/kaart");
    assert.equal(map.status, 200);
    assert.equal(map.headers.get("cache-control"), "public, max-age=60");
    // e = niet publiek, f = nog niet goedgekeurd.
    assert.deepEqual(map.data.map((l) => l.label), ["O-001", "O-002", "H-001", "H-002"]);
    for (const l of map.data) assert.deepEqual(Object.keys(l).sort(), ["association", "box", "categories", "color", "label", "lat", "lon", "number", "street"]);
    assert.deepEqual(map.data[0].categories, ["boeken", "speelgoed"]);
    noPersonalData(map.text, "openbare kaart");
    assert.doesNotMatch(map.text, /GV27-|"id"|email|phone|note/);
    assert.equal((await call("GET", "/api/garageverkoop")).data.confirmedLocations, 5);
    const adminMap = (await g("lezer", "GET", "/evenementen/2027/kaart")).data;
    assert.deepEqual([adminMap.locations.length, adminMap.others.length], [0, 4]);
  });

  await step("geocodering: alleen een exacte treffer; handmatige correctie alleen in de eigen wijk", async () => {
    assert.equal((await g("lezer", "POST", "/evenementen/2027/opzoeken", {})).status, 403);
    const res = await g("main", "POST", "/evenementen/2027/opzoeken", {});
    assert.equal(res.status, 200, JSON.stringify(res.data));
    // De positie van de goedgekeurde inschrijvingen gaat bij het goedkeuren mee naar de locatie; alleen O-002 (een buur is geen treffer) moet nog opgezocht worden.
    assert.deepEqual(res.data, { checked: 1, failed: 0, remaining: 0 });
    assert.ok(geoCalls.every((q) => !people.some((p) => q.includes(p.lastName) || q.includes(p.email))), "naar de dienst gaat alleen het adres");
    const own = (await g("main", "GET", "/evenementen/2027/kaart")).data.locations;
    const by = Object.fromEntries(own.map((l) => [l.label, l]));
    assert.deepEqual([by["O-001"].geoStatus, by["O-001"].lat], ["gevonden", 51.3301]);
    assert.deepEqual([by["O-002"].geoStatus, by["O-002"].lat], ["niet_gevonden", null], "een buur is geen treffer");
    assert.equal((await g("hemelrijk", "POST", `/locaties/${by["O-002"].id}/positie`, { lat: 51.33, lon: 4.88 })).status, 403);
    assert.equal((await g("hemelrijk", "POST", `/locaties/${by["H-002"].id}/positie`, { lat: 51.316, lon: 4.831 })).status, 204);
    const pub = (await call("GET", "/api/garageverkoop/2027/kaart")).data;
    assert.deepEqual(pub.find((l) => l.label === "H-002").lat, 51.316);
  });

  await step("positie per inschrijving, deelnemerslijst met de rechten van de export", async () => {
    const f = (await g("main", "GET", `/inschrijvingen/${reg.f.id}`)).data;
    assert.deepEqual([f.geo.status, f.geo.lat, f.sourceDetail, f.duplicates], ["gevonden", 51.3354, null, []], "nog niet goedgekeurd, wel een betrouwbare positie");
    assert.equal((await g("hemelrijk", "POST", `/inschrijvingen/${reg.f.id}/positie`, { lat: 51.3, lon: 4.8 })).status, 403, "andere wijk");
    assert.equal((await g("main", "POST", `/inschrijvingen/${reg.f.id}/positie`, { lat: 51.3361, lon: 4.8611 })).status, 204);
    const moved = (await g("main", "GET", `/inschrijvingen/${reg.f.id}`)).data;
    assert.deepEqual([moved.geo.status, moved.geo.lat, moved.geo.lon], ["handmatig", 51.3361, 4.8611]);
    const own = await g("hemelrijk", "GET", "/evenementen/2027/deelnemerslijst");
    assert.equal(own.status, 200);
    assert.deepEqual(own.data.rows.map((r) => r.reference).sort(), [reg.b, reg.d, reg.e].map((r) => r.reference).sort());
    assert.equal(own.data.associations.length, 1);
    assert.equal(own.data.draft, false);
    assert.equal((await g("hemelrijk", "GET", "/evenementen/2027/deelnemerslijst?wijk=oosthoek")).status, 403);
    assert.equal((await g("lezer", "GET", "/evenementen/2027/deelnemerslijst")).status, 403);
    const all = (await g("main", "GET", "/evenementen/2027/deelnemerslijst")).data;
    assert.equal(all.rows.length, 7);
    assert.match(all.version, /^[0-9A-Fa-f]{6}$/);
    assert.ok((await g("main", "GET", "/logboek")).data.some((e) => e.action === "deelnemerslijst"));
  });

  await step("intrekken: antwoord altijd gelijk; de locatie verdwijnt meteen van de kaart", async () => {
    const wrong = await call("POST", "/api/garageverkoop/2027/intrekken", { reference: reg.d.reference, email: "iemand.anders@example.org" });
    const unknown = await call("POST", "/api/garageverkoop/2027/intrekken", { reference: "GV27-9999", email: reg.d.person.email });
    const right = await call("POST", "/api/garageverkoop/2027/intrekken", { reference: reg.d.reference.toLowerCase(), email: reg.d.person.email.toUpperCase() });
    const nonsense = await call("POST", "/api/garageverkoop/2027/intrekken", { foo: 1 });
    for (const r of [wrong, unknown, nonsense]) assert.deepEqual([r.status, r.text], [right.status, right.text]);
    assert.equal(right.status, 200);
    const labels = (await call("GET", "/api/garageverkoop/2027/kaart")).data.map((l) => l.label);
    assert.deepEqual(labels, ["O-001", "O-002", "H-001"]);
    const d = (await g("hemelrijk", "GET", `/inschrijvingen/${reg.d.id}`)).data;
    assert.equal(d.publish, false);
    assert.ok(d.publicationWithdrawnAt);
    assert.equal(d.location.label, "H-002", "het nummer blijft bij het adres");
  });

  await step("annuleren verandert geen nummers; een nieuwe locatie krijgt het volgende nummer", async () => {
    assert.equal((await g("main", "POST", `/inschrijvingen/${reg.a.id}/annuleren`, {})).data.status, "geannuleerd");
    assert.equal((await g("main", "POST", `/inschrijvingen/${reg.c.id}/annuleren`, {})).data.status, "geannuleerd");
    const labels = (await call("GET", "/api/garageverkoop/2027/kaart")).data.map((l) => l.label);
    assert.deepEqual(labels, ["O-001", "H-001"], "O-001 blijft (tweede verkoper), O-002 weg");
    const g1 = await register(seller("Veldstraat", "8"));
    assert.equal(g1.status, 201);
    const id = (await g("main", "GET", "/evenementen/2027/inschrijvingen")).data.find((r) => r.reference === g1.data.reference).id;
    assert.equal((await g("main", "PATCH", `/inschrijvingen/${id}`, { status: "bevestigd" })).data.location.label, "O-003");
    assert.equal((await g("main", "PATCH", `/inschrijvingen/${reg.c.id}`, { status: "goedgekeurd" })).data.location.label, "O-002", "heractiveren: zelfde nummer");
    assert.deepEqual((await call("GET", "/api/garageverkoop/2027/kaart")).data.map((l) => l.label), ["O-001", "O-002", "O-003", "H-001"]);
  });

  await step("handmatig toevoegen door de wijkbeheerder; logo-upload in de bestandsopslag", async () => {
    const own = await g("hemelrijk", "POST", "/evenementen/2027/inschrijvingen", { firstName: "Handmatig", lastName: "Fictief", email: "handmatig@example.org", street: "Laakstraat", houseNumber: "5", publish: true, addressNoticeAck: true });
    assert.equal(own.status, 201, JSON.stringify(own.data));
    assert.deepEqual([own.data.associationId, own.data.source, own.data.status], ["hemelrijk", "handmatig", "nieuw"]);
    const other = await g("hemelrijk", "POST", "/evenementen/2027/inschrijvingen", { firstName: "Ander", lastName: "Fictief", email: "ander@example.org", street: "Zandstraat", houseNumber: "30", publish: true });
    assert.equal(other.status, 403, "adres van de andere wijk");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(200)]);
    const upload = (wijk) => fetch(`${BASE}/api/beheer/garage/wijken/${wijk}/logo`, { method: "POST", headers: { Cookie: cookies.hemelrijk, "Content-Type": "image/png", Origin: BASE, "X-Oosthoek-Upload": "1" }, body: png });
    assert.equal((await upload("hemelrijk")).status, 201);
    const logo = (await call("GET", "/api/garageverkoop")).data.associations.find((a) => a.id === "hemelrijk").logo;
    const shown = await fetch(BASE + logo);
    assert.deepEqual([shown.status, shown.headers.get("content-type")], [200, "image/png"]);
    assert.deepEqual(new Uint8Array(await shown.arrayBuffer()), png);
    assert.equal((await upload("oosthoek")).status, 403);
  });

  await step("logboek zonder persoonsgegevens van deelnemers", async () => {
    const log = await g("main", "GET", "/logboek");
    assert.equal(log.status, 200);
    assert.ok(log.data.some((e) => e.action === "publicatie ingetrokken door deelnemer"));
    assert.ok(log.data.some((e) => e.action === "export"));
    noPersonalData(log.text, "logboek");
    assert.doesNotMatch(log.text, /handmatig@example\.org|Laakstraat/);
    const own = (await g("hemelrijk", "GET", "/logboek")).data;
    assert.ok(own.length > 0 && own.every((e) => e.associationId === "hemelrijk"));
  });

  await step("deactiveren werkt meteen: de lopende sessie en een nieuwe aanmelding worden geweigerd", async () => {
    assert.equal((await call("GET", "/api/beheer/ik", undefined, "hemelrijk")).status, 200);
    assert.equal((await call("PATCH", `/api/beheer/gebruikers/${users.hemelrijk.id}`, { active: false }, "main")).status, 200);
    assert.equal((await call("GET", "/api/beheer/ik", undefined, "hemelrijk")).status, 401);
    assert.equal((await g("hemelrijk", "GET", "/evenementen/2027/inschrijvingen")).status, 401);
    assert.equal((await loginMet(users.hemelrijk.email, users.hemelrijk.pw)).status, 401);
  });

  await step("activatiecode vervalt (na 72 uur); sessies blijven geldig na een herstart", async () => {
    stop(child);
    child = null;
    await new Promise((r) => setTimeout(r, 1000));
    localSql("UPDATE admin_invites SET expires_at = '2000-01-01T00:00:00.000Z' WHERE used_at IS NULL");
    child = await start();
    assert.equal((await call("POST", "/api/beheer/activeren", { code: users.laat.code })).status, 400);
    assert.equal((await call("GET", "/api/beheer/ik", undefined, "lezer")).status, 200);
    const fresh = await call("POST", `/api/beheer/gebruikers/${users.laat.id}/uitnodigen`, {}, "main");
    assert.equal(fresh.status, 201);
    assert.equal((await call("POST", "/api/beheer/activeren", { code: fresh.data.code })).status, 200);
  });
} finally {
  stop(child);
  fakeSiteverify.close();
  fakeGeo.close();
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows houdt de map soms nog even vast na het stoppen van wrangler.
  }
}
console.log(`\n${results.length} stappen geslaagd`);

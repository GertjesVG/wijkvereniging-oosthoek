// Garageverkoop, openbaar deel (B3), lokaal via de echte Pages Functions + D1, met een verse lokale database en uitsluitend
// fictieve gegevens: de publieke dataset voor de flyer (toegang per rol, alleen toegelaten velden, dezelfde nummers als de
// openbare kaart), de cache van 60 seconden van de openbare antwoorden en auto_open/auto_close. Gebruik: npm run test:garage-publiek.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBrusselsInput } from "../../src/inschrijving/periode.ts";

const PORT = 8841;
const VERIFY_PORT = 8842;
const GEO_PORT = 8843;
const BASE = `http://127.0.0.1:${PORT}`;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-garage-publiek-"));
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
    "Opstal 7": [51.3354, 4.8605],
    "Brugstraat 50": [51.3253, 4.8504],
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
// Een openbare GET zoals een bezoeker: zonder no-cache, dus met de cache.
async function visitor(url) {
  const res = await fetch(BASE + url);
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text, headers: res.headers };
}
const ALLOWED = ["association", "box", "categories", "color", "label", "lat", "lon", "number", "street"];

let child;
let event;
const reg = {};
try {
  prepare();
  child = await start();

  await step("inrichten: jaar 2027 gepland met twee wijken, vier verkopers, vier goedgekeurd (een zonder publicatie)", async () => {
    const login = await loginMet(null, beheerWachtwoord);
    assert.equal(login.status, 204);
    cookies.main = login.cookie;
    assert.equal((await g("main", "POST", "/evenementen", { jaar: 2027 })).status, 201);
    assert.equal((await g("main", "POST", "/evenementen", { jaar: 2028 })).status, 201);
    const period = { opensAt: toBrusselsInput(new Date(Date.now() - 86400_000).toISOString()), closesAt: toBrusselsInput(new Date(Date.now() + 30 * 86400_000).toISOString()) };
    const res = await g("main", "PATCH", "/evenementen/2027", {
      eventDate: "2027-05-02",
      dateConfirmed: true,
      startTime: "09:00",
      endTime: "16:00",
      period,
      conditionsText: "Fictieve voorwaarden voor de test.",
      addressNoticeText: "Je adres komt op de openbare kaart en de flyer.",
      texts: { praktisch: "Fictieve praktische info.", sponsors: "Fictieve sponsor" },
      status: "gepland",
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    event = res.data;
    for (const [key, street, number, over] of [
      ["a", "Zandstraat", "12"],
      ["b", "Stadionlaan", "3"],
      ["c", "Opstal", "7"],
      ["d", "Brugstraat", "50", { publish: false, confirmations: { conditions: true, addressNotice: false, privacy: true } }],
    ]) {
      const body = seller(street, number, over);
      const made = await register(body);
      assert.equal(made.status, 201, JSON.stringify(made.data));
      reg[key] = { ...made.data, body, person: people.at(-1) };
    }
    const all = (await g("main", "GET", "/evenementen/2027/inschrijvingen")).data;
    for (const r of all) reg[Object.keys(reg).find((k) => reg[k].reference === r.reference)].id = r.id;
    for (const key of ["a", "b", "c", "d"]) assert.equal((await g("main", "PATCH", `/inschrijvingen/${reg[key].id}`, { status: "goedgekeurd" })).status, 200);
  });

  await step("gebruikers: Hemelrijk-beheerder, alleen-lezen en een beheerder die alleen 2028 mag zien", async () => {
    for (const [key, name, role, associationId, rights] of [
      ["hemelrijk", "Fictieve Beheerder Hemelrijk", "garage_beheerder", "hemelrijk", { alle_jaren: true }],
      ["lezer", "Fictieve Lezer Oosthoek", "alleen_lezen", "oosthoek", { alle_jaren: true }],
      ["jaar28", "Fictieve Beheerder 2028", "garage_beheerder", "oosthoek", { events: ["garageverkoop-2028"] }],
    ]) {
      const made = await call("POST", "/api/beheer/gebruikers", { name, email: `${key}@example.org`, role, associationId, rights }, "main");
      assert.equal(made.status, 201, JSON.stringify(made.data));
      const activated = await call("POST", "/api/beheer/activeren", { code: made.data.code });
      assert.equal(activated.status, 200);
      const login = await loginMet(`${key}@example.org`, activated.data.password);
      assert.equal(login.status, 204);
      cookies[key] = login.cookie;
    }
  });

  await step("publieke-dataset: zonder aanmelding 401, buiten de eigen jaren 403, onbekend jaar 404, schrijven kan niet", async () => {
    assert.equal((await g(null, "GET", "/evenementen/2027/publieke-dataset")).status, 401);
    assert.equal((await g("jaar28", "GET", "/evenementen/2027/publieke-dataset")).status, 403);
    assert.equal((await g("main", "GET", "/evenementen/2031/publieke-dataset")).status, 404);
    assert.equal((await g("jaar28", "GET", "/evenementen/2028/publieke-dataset")).status, 200);
    for (const method of ["POST", "PATCH", "DELETE"]) assert.ok([404, 405].includes((await g("main", method, "/evenementen/2027/publieke-dataset", {})).status), method);
  });

  await step("publieke-dataset: elke rol die het jaar ziet krijgt hetzelfde antwoord, ook vóór publicatie van de kaart", async () => {
    const answers = {};
    for (const who of ["main", "hemelrijk", "lezer"]) {
      const res = await g(who, "GET", "/evenementen/2027/publieke-dataset");
      assert.equal(res.status, 200, who);
      answers[who] = res.data;
    }
    const main = answers.main;
    assert.equal(main.published, false, "nog niet gepubliceerd");
    assert.equal(main.flyerPublished, false);
    assert.deepEqual(main.locations.map((l) => l.label), ["O-001", "O-002", "H-001"]);
    for (const who of ["hemelrijk", "lezer"]) assert.deepEqual({ ...answers[who], generatedAt: 0 }, { ...main, generatedAt: 0 }, `${who} ziet dezelfde dataset`);
    for (const l of main.locations) assert.deepEqual(Object.keys(l).sort(), ALLOWED);
    assert.deepEqual(Object.keys(main).sort(), ["event", "flyerPublished", "generatedAt", "locations", "published"]);
    // period en registrationEnded: voor de inschrijvingsflyer (besluit Gert 05-12-2026); geen persoonsgegevens.
    assert.deepEqual(Object.keys(main.event).sort(), ["associations", "draft", "endTime", "eventDate", "period", "priceText", "registrationEnded", "startTime", "texts", "title", "year"]);
    assert.equal(main.event.draft, false, "datum bevestigd en jaar gepland: geen ontwerp");
    assert.deepEqual([main.event.year, main.event.eventDate], [2027, "2027-05-02"]);
    // Geen persoonsgegevens, geen inschrijvingsnummers, geen interne id's, ook niet voor de alleen-lezen gebruiker.
    for (const who of ["main", "lezer"]) {
      const text = JSON.stringify(answers[who]);
      noPersonalData(text, `publieke dataset (${who})`);
      assert.doesNotMatch(text, /GV27-|"id":\d|email|phone|note|Brugstraat/);
    }
    // De openbare kaart is er nog niet (404), de dataset wel.
    assert.equal((await call("GET", "/api/garageverkoop/2027/kaart")).status, 404);
  });

  await step("na publicatie zijn dataset en openbare kaart gelijk (zelfde nummers, zelfde velden)", async () => {
    assert.equal((await g("main", "POST", "/evenementen/2027/kaart-publiceren", { published: true })).status, 200);
    assert.equal((await g("main", "POST", "/evenementen/2027/flyer-publiceren", { published: true })).status, 200);
    const map = await call("GET", "/api/garageverkoop/2027/kaart");
    const dataset = (await g("lezer", "GET", "/evenementen/2027/publieke-dataset")).data;
    assert.deepEqual([dataset.published, dataset.flyerPublished], [true, true]);
    assert.deepEqual(dataset.locations, map.data);
    assert.equal((await call("GET", "/api/garageverkoop")).data.flyerPublished, true);
  });

  await step("cache: een bezoeker krijgt MISS dan HIT; wie ververst (no-cache) ziet een ingetrokken locatie meteen weg", async () => {
    const first = await visitor("/api/garageverkoop/2027/kaart");
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "public, max-age=60");
    assert.ok(["MISS", "HIT"].includes(first.headers.get("x-garage-cache")), String(first.headers.get("x-garage-cache")));
    const second = await visitor("/api/garageverkoop/2027/kaart");
    assert.equal(second.headers.get("x-garage-cache"), "HIT");
    assert.deepEqual(second.data.map((l) => l.label), ["O-001", "O-002", "H-001"]);
    assert.equal(first.headers.get("set-cookie"), null, "een bezoeker krijgt geen cookie");
    // Intrekken: wie vers leest ziet de locatie meteen niet meer, wie de cache gebruikt hooguit na een minuut.
    const withdraw = await call("POST", "/api/garageverkoop/2027/intrekken", { reference: reg.b.reference, email: reg.b.person.email });
    assert.equal(withdraw.status, 200);
    const fresh = await call("GET", "/api/garageverkoop/2027/kaart");
    assert.equal(fresh.headers.get("x-garage-cache"), "BYPASS");
    assert.deepEqual(fresh.data.map((l) => l.label), ["O-001", "O-002"]);
    assert.deepEqual((await visitor("/api/garageverkoop/2027/kaart")).data.map((l) => l.label), ["O-001", "O-002"], "de cache is ververst");
    // De dataset voor de flyer (beheer) staat niet in de gedeelde cache en volgt de intrekking meteen.
    const dataset = await g("lezer", "GET", "/evenementen/2027/publieke-dataset");
    assert.deepEqual(dataset.data.locations.map((l) => l.label), ["O-001", "O-002"]);
    assert.doesNotMatch(String(dataset.headers.get("cache-control")), /public/);
  });

  await step("auto_open uit: de inschrijving opent niet vanzelf; weer aan: open. auto_close uit: blijft open na het einde", async () => {
    const state = async () => (await call("GET", "/api/garageverkoop")).data.registration;
    assert.equal(await state(), "open");
    assert.equal((await g("main", "PATCH", "/evenementen/2027", { autoOpen: false })).status, 200);
    assert.equal(await state(), "upcoming");
    assert.equal((await g("main", "PATCH", "/evenementen/2027", { autoOpen: true })).status, 200);
    assert.equal(await state(), "open");
    const past = { opensAt: toBrusselsInput(new Date(Date.now() - 20 * 86400_000).toISOString()), closesAt: toBrusselsInput(new Date(Date.now() - 86400_000).toISOString()) };
    assert.equal((await g("main", "PATCH", "/evenementen/2027", { period: past })).status, 200);
    assert.equal(await state(), "closed");
    assert.equal((await g("main", "PATCH", "/evenementen/2027", { autoClose: false })).status, 200);
    assert.equal(await state(), "open", "sluit niet vanzelf");
    assert.equal((await g("main", "PATCH", "/evenementen/2027", { autoClose: true })).status, 200);
    assert.equal(await state(), "closed");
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

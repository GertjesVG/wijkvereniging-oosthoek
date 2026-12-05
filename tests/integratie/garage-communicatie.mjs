// Evenementencommunicatie Garageverkoop (B4) lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van
// wrangler: verse lokale database, uitsluitend fictieve gegevens en willekeurige testwaarden. Turnstile-siteverify en de
// geolocatiedienst zijn lokale nabootsingen; het Apps Script is nagebootst met fetch op de bestaande wachtrij-route.
// Er wordt nooit echt gemaild. Gebruik: npm run test:garage-communicatie (eigen poorten 8856-8858).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBrusselsInput } from "../../src/inschrijving/periode.ts";

const PORT = 8856;
const VERIFY_PORT = 8857;
const GEO_PORT = 8858;
const BASE = `http://127.0.0.1:${PORT}`;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-garage-comm-"));
const state = path.join(work, "state");
const dir = path.join(work, "site");
const beheerWachtwoord = randomBytes(24).toString("hex");
const mailSleutel = randomBytes(24).toString("hex");
const siteKey = `1x${"0".repeat(20)}AA`;
const turnstileSleutel = `1x${"0".repeat(31)}AA`;
const dummyAnswer = ["XXXX", "DUMMY", "TOKEN", "XXXX"].join(".");

// ---------- Nabootsingen ----------

const fakeSiteverify = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: true }));
  });
});
const known = { "Zandstraat 12": [51.3301, 4.8702], "Opstal 7": [51.331, 4.871], "Stadionlaan 3": [51.3151, 4.8302], "Stadionlaan 5": [51.3152, 4.8303], "Stadionlaan 9": [51.3153, 4.8304] };
const fakeGeo = createServer((req, res) => {
  const q = new URL(req.url, "http://x").searchParams.get("q") ?? "";
  const hit = Object.entries(known).find(([k]) => q.startsWith(`${k},`));
  const list = hit
    ? [{ Municipality: "Beerse", Zipcode: "2340", Thoroughfarename: hit[0].split(" ")[0], Housenumber: hit[0].split(" ")[1], FormattedAddress: `${hit[0]}, 2340 Beerse`, Location: { Lat_WGS84: hit[1][0], Lon_WGS84: hit[1][1] }, LocationType: "crab_huisnummer_afgeleidVanGebouw" }]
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
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout.slice(-1500)}\n${run.stderr.slice(-1500)}`);
}

// Alleen om confirm_mail aan te zetten (daar is nog geen beheerscherm voor): rechtstreeks in de lokale testdatabase.
function localSql(sql) {
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "execute", "oosthoek-inschrijvingen", "--local", "--persist-to", state, "--command", sql], { cwd: dir, env: wranglerEnv, encoding: "utf8" });
  assert.equal(run.status, 0, `sql mislukt:\n${run.stdout.slice(-1500)}\n${run.stderr.slice(-1500)}`);
}

async function start() {
  const vars = [
    ["ADMIN_PASSWORD", beheerWachtwoord],
    ["MAIL_API_TOKEN", mailSleutel],
    ["TURNSTILE_SITE_KEY", siteKey],
    ["TURNSTILE_SECRET", turnstileSleutel],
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
  return { status: res.status, data, text, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] };
}
const c = (who, method, url, body) => call(method, `/api/beheer/garage/communicatie/${url}`, body, who);

const bearer = { Authorization: `Bearer ${mailSleutel}`, "Content-Type": "application/json" };
// De centrale verbinding (Oosthoek, MAIL_API_TOKEN) en die van Hemelrijk (koppelsleutel uit het beheer, alleen in deze
// variabele; nooit getoond of gelogd).
let hemelrijkSleutel = "";
async function claimWith(sleutel, body) {
  const res = await fetch(`${BASE}/api/mail/nieuwsbrief/wachtrij`, {
    method: "POST",
    headers: { Authorization: `Bearer ${sleutel}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  return (await res.json()).jobs;
}
const claim = (max = 50) => claimWith(mailSleutel, { max });
const claimHemelrijk = (max = 50) => claimWith(hemelrijkSleutel, { max, quota: 80, account: "hemelrijk.test@example.org" });

let ip = 0;
let event;
const people = {};
async function register(key, street, houseNumber) {
  const n = Object.keys(people).length + 1;
  const person = { firstName: `Testverkoper${n}`, lastName: `Fictief${n}`, email: `verkoper${n}.${randomUUID().slice(0, 6)}@example.org`, phone: `0400 00 00 ${String(n).padStart(2, "0")}` };
  const body = {
    submissionId: randomUUID(),
    ...person,
    street,
    houseNumber,
    categories: ["boeken"],
    publish: true,
    confirmations: { conditions: true, addressNotice: true, privacy: true },
    conditionsVersion: event.conditions.version,
    addressNoticeVersion: event.addressNotice.version,
    turnstileToken: dummyAnswer,
  };
  const res = await call("POST", "/api/garageverkoop/2027/inschrijven", body, null, { "CF-Connecting-IP": `198.18.9.${++ip}` });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const list = (await call("GET", "/api/beheer/garage/evenementen/2027/inschrijvingen", undefined, "main")).data;
  const row = list.find((r) => r.reference === res.data.reference);
  people[key] = { ...person, id: row.id, reference: row.reference, associationId: row.associationId };
  return people[key];
}

async function approveAndSend(who, id, key = randomUUID()) {
  const detail = (await c(who, "GET", `nieuwsbrieven/${id}`)).data;
  const approved = await c(who, "POST", `nieuwsbrieven/${id}/goedkeuren`, { version: detail.version });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  return c(who, "POST", `nieuwsbrieven/${id}/versturen`, { version: approved.data.version, idempotencyKey: key });
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

let child;
const users = {};
const mails = {};
try {
  prepare();
  child = await start();

  await step("hoofdbeheerder, jaar 2027 gepland, gebruikers Hemelrijk, Hemelrijk+gezamenlijk en alleen-lezen", async () => {
    const login = await call("POST", "/api/beheer/login", { password: beheerWachtwoord });
    assert.equal(login.status, 204);
    cookies.main = login.cookie;
    assert.equal((await call("POST", "/api/beheer/garage/evenementen", { jaar: 2027 }, "main")).status, 201);
    const period = { opensAt: toBrusselsInput(new Date(Date.now() - 86400_000).toISOString()), closesAt: toBrusselsInput(new Date(Date.now() + 30 * 86400_000).toISOString()) };
    const res = await call("PATCH", "/api/beheer/garage/evenementen/2027", {
      eventDate: "2027-05-02",
      startTime: "09:00",
      endTime: "16:00",
      period,
      conditionsText: "Fictieve voorwaarden voor de test.",
      addressNoticeText: "Fictieve adresmelding voor de test.",
      dateConfirmed: true,
      status: "gepland",
    }, "main");
    assert.equal(res.status, 200, JSON.stringify(res.data));
    event = res.data;
    assert.equal(event.confirmMail, false, "confirm_mail standaard uit");
    for (const [key, role, associationId, rights] of [
      ["hemelrijk", "garage_beheerder", "hemelrijk", { alle_jaren: true }],
      ["samen", "garage_beheerder", "hemelrijk", { gezamenlijke_communicatie: true, alle_jaren: true }],
      ["lezer", "alleen_lezen", "hemelrijk", { alle_jaren: true }],
    ]) {
      const email = `${key}.${randomUUID().slice(0, 6)}@example.org`;
      const made = await call("POST", "/api/beheer/gebruikers", { name: `Fictief ${key}`, email, role, associationId, rights }, "main");
      assert.equal(made.status, 201, JSON.stringify(made.data));
      const act = await call("POST", "/api/beheer/activeren", { code: made.data.code });
      assert.equal(act.status, 200);
      const login2 = await call("POST", "/api/beheer/login", { email, password: act.data.password });
      assert.equal(login2.status, 204);
      cookies[key] = login2.cookie;
      users[key] = { email };
    }
    // Hemelrijk koppelt een eigen verbinding (koppelsleutel, één keer getoond).
    const made = await call("POST", "/api/beheer/garage/mailverbindingen/hemelrijk/koppelsleutel", { confirm: true }, "hemelrijk");
    assert.equal(made.status, 200);
    assert.match(made.data.key, /^[A-Za-z0-9_-]{40}$/);
    hemelrijkSleutel = made.data.key;
    assert.equal((await call("POST", "/api/beheer/garage/mailverbindingen/oosthoek/koppelsleutel", { confirm: true }, "hemelrijk")).status, 403);
  });

  await step("inschrijvingsbevestiging goedgekeurd vóór de inschrijvingen; confirm_mail uit = niets in de wachtrij", async () => {
    const made = await c("hemelrijk", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "inschrijvingsbevestiging", associationId: "hemelrijk" });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    // Datum en uren zijn velden: pas ingevuld bij het versturen, en alleen als de datum bevestigd is (migratie 0025).
    assert.ok(JSON.stringify(made.data.content).includes("{datum}"));
    assert.equal(made.data.mail.senders[0].associationId, "hemelrijk");
    const ok = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/goedkeuren`, { version: made.data.version });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    mails.bevestiging = made.data.id;
    await new Promise((r) => setTimeout(r, 20));
    await register("o1", "Zandstraat", "12");
    await register("o2", "Opstal", "7");
    await register("h1", "Stadionlaan", "3");
    await register("h2", "Stadionlaan", "5");
    assert.deepEqual([people.o1.associationId, people.o2.associationId, people.h1.associationId, people.h2.associationId], ["oosthoek", "oosthoek", "hemelrijk", "hemelrijk"]);
    assert.deepEqual(await claim(), [], "confirm_mail uit: geen enkele mail");
    assert.deepEqual(await claimHemelrijk(), [], "ook niet via Hemelrijk");
  });

  await step("alleen-lezen 403; Hemelrijk 403 op Oosthoek-ontvangers, gezamenlijk en Sinterklaasmails", async () => {
    for (const url of ["evenementen", "nieuwsbrieven?evenement=garageverkoop-2027", "opties?evenement=garageverkoop-2027", `deelnemers/${people.h1.id}/historiek`])
      assert.equal((await c("lezer", "GET", url)).status, 403, `lezer ${url}`);
    assert.equal((await c("lezer", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "praktisch", associationId: "hemelrijk" })).status, 403);
    assert.equal((await c("hemelrijk", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "praktisch", associationId: "oosthoek" })).status, 403);
    assert.equal((await c("hemelrijk", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "wijziging", registrationId: people.o1.id })).status, 403);
    assert.equal((await c("hemelrijk", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "praktisch", associationId: null })).status, 403);
    assert.equal((await c("hemelrijk", "GET", `deelnemers/${people.o1.id}/historiek`)).status, 403);
    // Mail 1 = de Sinterklaasbedankmail uit migratie 0017.
    for (const who of ["hemelrijk", "samen"]) {
      assert.equal((await c(who, "GET", "nieuwsbrieven/1")).status, 403);
      assert.equal((await c(who, "POST", "nieuwsbrieven/1/test", { version: 1 })).status, 403);
      assert.equal((await call("GET", "/api/beheer/communicatie/nieuwsbrieven", undefined, who)).status, 403, "Sinterklaasingang");
    }
  });

  await step("Hemelrijk ziet en mailt alleen Hemelrijk; testmail naar Oosthoek-adres 403; dubbel versturen geweigerd", async () => {
    const made = await c("hemelrijk", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "praktisch", associationId: "hemelrijk" });
    assert.equal(made.status, 201);
    mails.praktisch = made.data.id;
    const rec = (await c("hemelrijk", "GET", `nieuwsbrieven/${made.data.id}/ontvangers`)).data;
    assert.deepEqual(rec.rows.map((r) => r.email).sort(), [people.h1.email, people.h2.email].sort());
    assert.ok(!rec.rows.some((r) => [people.o1.email, people.o2.email].includes(r.email)));
    assert.equal((await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/test`, { version: made.data.version, to: people.o1.email })).status, 403);
    const t = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/test`, { version: made.data.version });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    assert.deepEqual(await claim(), [], "nooit via Oosthoek");
    const testJobs = await claimHemelrijk();
    assert.deepEqual(testJobs.map((j) => [j.to, j.fromName]), [[users.hemelrijk.email, "Wijk Hemelrijk"]], "testmail naar het eigen account, via Hemelrijk");
    assert.ok(testJobs[0].subject.startsWith("TEST"));
    const key = randomUUID();
    const approved = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/goedkeuren`, { version: made.data.version });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    const version = approved.data.version;
    const sent = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/versturen`, { version, idempotencyKey: key });
    assert.deepEqual([sent.status, sent.data.created], [200, true], JSON.stringify(sent.data));
    const again = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/versturen`, { version, idempotencyKey: key });
    assert.deepEqual([again.status, again.data.sendId, again.data.created], [200, sent.data.sendId, false], "zelfde klik opnieuw: geen tweede verzending");
    const second = await c("hemelrijk", "POST", `nieuwsbrieven/${made.data.id}/versturen`, { version, idempotencyKey: randomUUID() });
    assert.equal(second.status, 409, "tweede verzending geweigerd");
    assert.deepEqual(await claim(), [], "Oosthoek krijgt niets van Hemelrijk");
    const jobs = await claimHemelrijk();
    assert.deepEqual(jobs.map((j) => j.to).sort(), [people.h1.email, people.h2.email].sort(), "het script van Hemelrijk krijgt alleen Hemelrijk, elk één keer");
    assert.deepEqual(await claimHemelrijk(), []);
    // Terugmelden kan alleen de eigen verbinding.
    const report = (sleutel) =>
      fetch(`${BASE}/api/mail/nieuwsbrief/resultaat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sleutel}`, "Content-Type": "application/json" },
        body: JSON.stringify({ results: jobs.map((j) => ({ recipientId: j.recipientId, generation: j.generation, ok: true })), quota: 78 }),
      }).then((r) => r.json());
    assert.equal((await report(mailSleutel)).updated, 0);
    assert.equal((await report(hemelrijkSleutel)).updated, 2);
  });

  await step("gezamenlijk alleen met het recht; de beheerder ziet alleen adressen van de eigen wijk", async () => {
    const joint = await c("samen", "POST", "nieuwsbrieven", { eventId: "garageverkoop-2027", template: "herinnering", associationId: null });
    assert.equal(joint.status, 201, JSON.stringify(joint.data));
    assert.equal((await c("hemelrijk", "GET", `nieuwsbrieven/${joint.data.id}`)).status, 403);
    const rec = (await c("samen", "GET", `nieuwsbrieven/${joint.data.id}/ontvangers`)).data;
    assert.equal(rec.sendable, 4);
    assert.equal(rec.hidden, 2);
    assert.ok(!JSON.stringify(rec).includes(people.o1.email));
    const sent = await approveAndSend("samen", joint.data.id);
    assert.equal(sent.status, 200);
    assert.deepEqual((await claim()).map((j) => j.to).sort(), [people.o1.email, people.o2.email].sort(), "Oosthoek via de centrale verbinding");
    assert.deepEqual((await claimHemelrijk()).map((j) => j.to).sort(), [people.h1.email, people.h2.email].sort(), "Hemelrijk via de eigen verbinding");
    const hist = (await c("samen", "GET", `nieuwsbrieven/${joint.data.id}/historiek`)).data;
    assert.deepEqual(hist[0].recipients.map((r) => r.email).sort(), [people.h1.email, people.h2.email].sort());
  });

  await step("confirm_mail aan: één bevestiging per nieuwe inschrijving, via dezelfde wachtrij; historiek per deelnemer", async () => {
    // De schakelaar van de wijk (E-mailverbindingen) en confirm_mail van het jaar.
    const on = await call("PATCH", "/api/beheer/garage/mailverbindingen/hemelrijk", { autoReceipt: true }, "hemelrijk");
    assert.deepEqual([on.status, on.data.autoReceipt], [200, true]);
    stop(child);
    child = null;
    await new Promise((r) => setTimeout(r, 1000));
    localSql("UPDATE garage_events SET confirm_mail = 1 WHERE id = 'garageverkoop-2027'");
    child = await start();
    const h3 = await register("h3", "Stadionlaan", "9");
    await register("o3", "Zandstraat", "12");
    assert.deepEqual((await claim()).filter((j) => !j.id.startsWith("uitn:")), [], "nooit via Oosthoek");
    const jobs = await claimHemelrijk();
    assert.deepEqual(jobs.map((j) => j.to), [h3.email], "alleen de nieuwe Hemelrijk-inschrijving; niets achteraf voor wie inschreef toen het uit stond");
    assert.match(jobs[0].subject, /Garageverkoop 2027/);
    assert.ok(jobs[0].html.includes(h3.reference), "eigen inschrijvingsnummer");
    // De aanvaarde voorwaarden (tekst bewaard bij het inschrijven, migratie 0026) staan volledig in de bevestiging.
    assert.ok(jobs[0].text.includes("Fictieve voorwaarden voor de test."), "aanvaarde voorwaarden in de mail");
    assert.deepEqual(await claimHemelrijk(), [], "niet opnieuw");
    const hist = (await c("hemelrijk", "GET", `deelnemers/${h3.id}/historiek`)).data;
    assert.deepEqual(hist.messages.map((m) => m.templateLabel), ["Inschrijvingsbevestiging"]);
    const h1 = (await c("hemelrijk", "GET", `deelnemers/${people.h1.id}/historiek`)).data;
    assert.equal(h1.messages.length, 2, "praktische info + herinnering");
    assert.equal(h1.canContact, true);
  });

  await step("E-mailverbindingen: status per wijk, quotum en account uit het script; onbekende sleutel 403; wijksleutel krijgt geen Sinterklaasbevestigingen", async () => {
    const list = (await call("GET", "/api/beheer/garage/mailverbindingen", undefined, "hemelrijk")).data;
    const hem = list.connections.find((c) => c.associationId === "hemelrijk");
    assert.deepEqual([hem.state, hem.account, hem.canManage, hem.technical], ["verbonden", "hemelrijk.test@example.org", true, undefined]);
    assert.equal(hem.counts.aanvaard, 2);
    assert.equal(list.connections.find((c) => c.associationId === "oosthoek"), undefined, "Hemelrijk ziet de verbinding van Oosthoek niet");
    // Dagquotum op: alleen een statusmelding (max 0), niets ophalen.
    assert.deepEqual(await claimWith(hemelrijkSleutel, { max: 0, quota: 0 }), []);
    const after = (await call("GET", "/api/beheer/garage/mailverbindingen", undefined, "main")).data.connections.find((c) => c.associationId === "hemelrijk");
    assert.deepEqual([after.quota.remaining, after.quota.reached], [0, true]);
    assert.ok(after.technical.keyCreatedAt);
    const unknown = await fetch(`${BASE}/api/mail/nieuwsbrief/wachtrij`, {
      method: "POST",
      headers: { Authorization: `Bearer ${randomBytes(30).toString("base64url")}`, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(unknown.status, 403);
    const sint = await fetch(`${BASE}/api/mail/wachtrij`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hemelrijkSleutel}`, "Content-Type": "application/json" },
      body: JSON.stringify({ max: 5 }),
    });
    assert.deepEqual([sint.status, await sint.json()], [200, { jobs: [] }]);
  });

  await step("uitnodigingsmail: aanmaken zet ze in dezelfde wachtrij; script haalt ze één keer op en meldt terug; status in Gebruikersbeheer", async () => {
    const email = `nieuw.${randomUUID().slice(0, 6)}@example.org`;
    const made = await call("POST", "/api/beheer/gebruikers", { name: "Fictieve Nieuwe", email, role: "garage_beheerder", associationId: "hemelrijk" }, "main");
    assert.deepEqual([made.status, made.data.mail], [201, "wachtrij"]);
    const jobs = await claim();
    assert.deepEqual(jobs.map((j) => [j.to, j.id.startsWith("uitn:"), j.recipientId < 0]), [[email, true, true]]);
    assert.ok(jobs[0].html.includes(made.data.code) && jobs[0].html.includes("Mijn account activeren"));
    // Het logo haalt het script openbaar op, zelfde pad als bij de evenementmails.
    assert.deepEqual(jobs[0].images.map((i) => [i.path, i.bearer]), [["/sinterklaas/email/oosthoek-logo-mail.png", false]]);
    assert.deepEqual(await claim(), [], "niet opnieuw");
    const res = await fetch(`${BASE}/api/mail/nieuwsbrief/resultaat`, {
      method: "POST",
      headers: bearer,
      body: JSON.stringify({ results: [{ recipientId: jobs[0].recipientId, generation: jobs[0].generation, ok: true, at: new Date().toISOString() }] }),
    });
    assert.deepEqual([res.status, (await res.json()).updated], [200, 1]);
    const user = (await call("GET", "/api/beheer/gebruikers", undefined, "main")).data.users.find((u) => u.email === email);
    assert.equal(user.inviteMail.status, "aanvaard");
    assert.equal((await call("POST", "/api/beheer/activeren", { code: made.data.code })).status, 200);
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

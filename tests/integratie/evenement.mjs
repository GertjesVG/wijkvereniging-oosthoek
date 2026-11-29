// Sinterklaasbeheer lokaal: evenementfasen, afsluiten, heropenen en planning via de echte Pages Functions + D1
// (wrangler pages dev, lokale database op een tijdelijke kopie). Uitsluitend fictieve gegevens. Gebruik:
// npm run test:evenement.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { msToBrussels } from "../../src/evenement/fase.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-evenement-"));
const PORT = Number(process.env.EVENEMENT_TEST_PORT ?? 8831);
const BASE = `http://127.0.0.1:${PORT}`;
const beheerWachtwoord = randomBytes(24).toString("hex");
const gpsSleutel = randomBytes(24).toString("hex");
const stateOf = (dir) => path.join(work, "state", path.basename(dir));

function prepare(dir, { withEventMigration = true, withYearMigration = true } = {}) {
  for (const part of ["functions", "server", "src", "migrations", "wrangler.toml"])
    cpSync(path.join(repo, part), path.join(dir, part), { recursive: true });
  for (const file of ["inschrijving/api.ts", "inschrijving/evenementen.ts", "inschrijving/periode.ts", "inschrijving/bevestigingsmail.ts", "gps/api.ts", "bezoek/paginas.ts", "content/event.ts", "evenement/fase.ts"]) {
    mkdirSync(path.dirname(path.join(dir, "src", file)), { recursive: true });
    cpSync(path.join(repo, "src", file), path.join(dir, "src", file));
  }
  if (!withEventMigration) rmSync(path.join(dir, "migrations", "0013_evenementfasen.sql"));
  if (!withEventMigration || !withYearMigration) rmSync(path.join(dir, "migrations", "0016_jaarbeheer.sql"));
  mkdirSync(path.join(dir, "_site"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", stateOf(dir)], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

function sql(dir, command) {
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "execute", "oosthoek-inschrijvingen", "--local", "--persist-to", stateOf(dir), "--json", "--command", command], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `query mislukt:\n${run.stdout}\n${run.stderr}`);
  return JSON.parse(run.stdout)[0].results;
}

async function start(dir) {
  const vars = { ADMIN_PASSWORD: beheerWachtwoord, GPS_DEVICE_TOKEN: gpsSleutel };
  const bindings = Object.entries(vars).flatMap(([k, v]) => ["--binding", `${k}=${v}`]);
  const child = spawn(
    process.execPath,
    [wranglerBin, "pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", stateOf(dir), "--show-interactive-dev-session=false", "--log-level", "warn", ...bindings],
    { cwd: dir, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/api/evenement`)).status === 200) return child;
    } catch {}
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  stop(child);
  throw new Error(`wrangler startte niet:\n${output.slice(-2000)}`);
}

function stop(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

let cookie = "";
async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json", Origin: BASE } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, data };
}
async function login() {
  const res = await fetch(`${BASE}/api/beheer/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ password: beheerWachtwoord }),
  });
  assert.equal(res.status, 204);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}
const shown = async () => (await call("GET", "/api/evenement")).data;
const act = (action) => call("POST", "/api/beheer/sinterklaas", { action });
const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

const dir = path.join(work, "site");
const old = path.join(work, "zonder-0013");
let child;
try {
  prepare(dir);
  // Een fictief routepunt van een eerdere sessie: mag door niets in dit beheer verdwijnen.
  sql(dir, "INSERT INTO gps_track (event_id, session_since, segment_since, fix_at, lat, lon, received_at) VALUES ('sinterklaas-2026', '2026-11-28T09:00:00.000Z', '2026-11-28T09:00:00.000Z', '2026-11-28T09:00:05.000Z', 51.3191, 4.854, '2026-11-28T09:00:06.000Z')");
  child = await start(dir);

  await step("beheer zonder aanmelding: 401", async () => {
    assert.equal((await call("GET", "/api/beheer/sinterklaas")).status, 401);
  });
  await login();
  await step("status toont de jaren 2026 (gepland) en 2027 (concept) en het routepunt", async () => {
    const res = await call("GET", "/api/beheer/sinterklaas");
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.years.map((y) => [y.year, y.status]), [[2026, "gepland"], [2027, "concept"]]);
    assert.equal(res.data.gps.track.points, 1);
  });

  const past = msToBrussels(Date.now() - 120_000);
  await step("afsluitingstijd voorbij en GPS uit: bezoekers krijgen de bedankpagina", async () => {
    const res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2026", { closing: past });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.phase.show, "bedankt");
    const { show, year, refreshSeconds } = await shown();
    assert.deepEqual({ show, year, refreshSeconds }, { show: "bedankt", year: 2026, refreshSeconds: 300 });
  });

  await step("loopt de live GPS, dan wacht de afsluiting (stoet niet onderbreken)", async () => {
    assert.equal((await call("POST", "/api/beheer/gps", { action: "start", hours: 1 })).status, 200);
    assert.equal((await shown()).show, "site");
    const res = await call("GET", "/api/beheer/sinterklaas");
    assert.equal(res.data.phase.closingPending, true);
    assert.equal(res.data.phase.next.waitsForGps, true);
    // Ook gepauzeerd blijft de website staan.
    assert.equal((await call("POST", "/api/beheer/gps", { action: "pause" })).status, 200);
    assert.equal((await shown()).show, "site");
  });

  await step("Sluit Sinterklaasstoet af: GPS gestopt, bedankpagina, routepunten bewaard", async () => {
    const res = await act("afsluiten");
    assert.equal(res.status, 200);
    assert.equal(res.data.gps.busy, false);
    assert.equal(res.data.phase.show, "bedankt");
    assert.equal((await shown()).show, "bedankt");
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM gps_track")[0].n, 1);
    assert.equal(sql(dir, "SELECT public_since FROM gps_live")[0].public_since, null);
  });

  await step("heropenen gaat voor; terug naar automatisch geeft weer de bedankpagina", async () => {
    let res = await act("site");
    assert.equal(res.data.phase.show, "site");
    assert.equal(res.data.phase.source, "handmatig");
    assert.equal(res.data.phase.overrideUntil, null);
    assert.equal((await shown()).show, "site");
    res = await act("automatisch");
    assert.equal(res.data.phase.source, "automatisch");
    assert.equal((await shown()).show, "bedankt");
  });

  await step("planning uit houdt de weergave vast, ook na een gewijzigde afsluiting", async () => {
    let res = await act("planning-uit");
    assert.equal(res.data.control.auto, false);
    res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2026", { closing: "2026-12-31T20:00" });
    assert.equal(res.data.phase.show, "bedankt");
    res = await act("planning-aan");
    assert.equal(res.data.control.auto, true);
    assert.equal(res.data.phase.show, "site");
    await call("PATCH", "/api/beheer/sinterklaas/jaren/2026", { closing: past });
  });

  await step("publiceren zonder datum kan niet; nieuw jaar = concept zonder inschrijvingen of GPS", async () => {
    let res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", { status: "gepland" });
    assert.equal(res.status, 400);
    assert.ok(res.data.fields.eventDate);
    res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2026", { closing: "2026-09-01T00:00" });
    assert.equal(res.status, 400);
    res = await act("nieuw-jaar");
    assert.equal(res.status, 200);
    const y2028 = res.data.years.find((y) => y.year === 2028);
    assert.equal(y2028.status, "concept");
    assert.equal(y2028.seasonOpen, "2028-10-01T00:00");
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM gps_track")[0].n, 1);
    assert.ok(res.data.log.length >= 5);
  });

  // ---------- Jaarbeheer (migratie 0016) ----------
  await step("evenementgegevens 2026 uit de database = de waarden van de huidige website", async () => {
    const res = await shown();
    assert.deepEqual(res.event, {
      year: 2026,
      title: "Sinterklaas in Oosthoek 2026",
      date: "2026-11-28",
      departureTime: "10.30",
      departurePlace: "Wijkhuis Oosthoek, Oosteneinde, bij de kanaalbrug, 2340 Beerse",
      registrationId: "sinterklaas-2026",
    });
    assert.deepEqual(res.texts, {});
  });

  await step("concept 2027 blijft onzichtbaar, ook na zijn seizoensopening; voorvertoning alleen voor het beheer", async () => {
    let res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", {
      eventDate: "2027-11-27",
      seasonOpen: msToBrussels(Date.now() - 3600_000),
      closing: "2027-11-27T20:00",
      departureTime: "11:00",
      departurePlace: "Fictieve vertrekplaats",
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const y = res.data.years.find((x) => x.year === 2027);
    assert.equal(y.departureTime, "11.00");
    const pub = await shown();
    assert.equal(pub.year, 2026);
    assert.equal(pub.event.year, 2026);
    assert.doesNotMatch(JSON.stringify(pub), /Fictieve vertrekplaats/);
    res = await call("GET", "/api/beheer/sinterklaas/jaren/2027");
    assert.equal(res.status, 200);
    assert.equal(res.data.event.departurePlace, "Fictieve vertrekplaats");
    assert.equal(res.data.event.registrationId, "sinterklaas-2027");
    const saved = cookie;
    cookie = "";
    assert.equal((await call("GET", "/api/beheer/sinterklaas/jaren/2027")).status, 401);
    cookie = saved;
    res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", { departureTime: "half elf" });
    assert.equal(res.status, 400);
    assert.ok(res.data.fields.departureTime);
  });

  await step("teksten per jaar: alleen het getoonde jaar is publiek; nieuw jaar neemt ze over", async () => {
    let res = await call("PATCH", "/api/beheer/teksten/sint.bedankt.titel?jaar=2026", { value: "Fictieve titel 2026" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    res = await call("PATCH", "/api/beheer/teksten/sint.home.intro?jaar=2027", { value: "Fictieve inleiding 2027" });
    assert.equal(res.status, 200);
    const pub = await shown();
    assert.deepEqual(pub.texts, { "sint.bedankt.titel": "Fictieve titel 2026" });
    // De algemene teksten blijven onaangeroerd.
    assert.deepEqual((await call("GET", "/api/beheer/teksten")).data, []);
    assert.equal((await call("GET", "/api/beheer/teksten?jaar=2027")).data[0].value, "Fictieve inleiding 2027");
    assert.equal((await call("POST", "/api/beheer/teksten/sint.home.intro/vorige?jaar=2027", {})).status, 200);
    assert.equal((await call("GET", "/api/beheer/teksten?jaar=2027")).data[0].value, null);
    assert.equal((await call("GET", "/api/beheer/teksten?jaar=abc")).status, 404);
  });

  await step("inschrijving per jaar: 2027 krijgt een eigen, dicht evenement zonder de inschrijvingen van 2026", async () => {
    // Een fictieve inschrijving van 2026 (de databaseregels laten dat alleen toe binnen een open periode).
    const day = 86400_000;
    sql(
      dir,
      `INSERT OR REPLACE INTO events (id, status, capacity, capacity_limited, registration_opens_at, registration_closes_at) VALUES ('sinterklaas-2026', 'open', 0, 0, '${new Date(Date.now() - day).toISOString()}', '${new Date(Date.now() + day).toISOString()}')`,
    );
    sql(
      dir,
      `INSERT INTO registrations (event_id, submission_id, seq, reference, parent_name, email, created_at, updated_at) VALUES ('sinterklaas-2026', 'fictief-1', 1, 'SINT26-0001', 'Fictieve ouder', 'fictief@example.invalid', '${new Date().toISOString()}', '${new Date().toISOString()}')`,
    );
    sql(dir, "UPDATE events SET status = 'closed' WHERE id = 'sinterklaas-2026'");
    const res = await call("GET", "/api/beheer/evenementen");
    assert.equal(res.status, 200);
    const e2026 = res.data.find((e) => e.id === "sinterklaas-2026");
    const e2027 = res.data.find((e) => e.id === "sinterklaas-2027");
    assert.equal(e2026.registrations, 1);
    assert.equal(e2026.deleteBy, "2027-01-31");
    assert.equal(e2027.title, "Sinterklaas in Oosthoek 2027");
    assert.equal(e2027.date, "2027-11-27");
    assert.equal(e2027.status, "closed");
    assert.equal(e2027.registrations, 0);
    assert.equal(e2027.period, null);
    assert.equal(e2027.deleteBy, "2028-01-31");
    // Openbaar: dicht tot het beheer een periode instelt en opent.
    const status = await call("GET", "/api/evenementen/sinterklaas-2027");
    assert.equal(status.status, 200);
    assert.equal(status.data.status, "closed");
    // Uitzetten kan niet meer zodra het evenement bestaat.
    const off = await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", { registration: false });
    assert.equal(off.status, 400);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM registrations WHERE event_id = 'sinterklaas-2026'")[0].n, 1);
  });

  await step("de datum van een jaar met inschrijvingsevenement leegmaken kan niet: de inschrijving blijft in beheer en wisprocedure", async () => {
    for (const [year, event] of [[2027, "sinterklaas-2027"], [2026, "sinterklaas-2026"]]) {
      for (const empty of [null, ""]) {
        const res = await call("PATCH", `/api/beheer/sinterklaas/jaren/${year}`, { eventDate: empty });
        assert.equal(res.status, 400, `${year} ${JSON.stringify(empty)}: ${JSON.stringify(res.data)}`);
        assert.ok(res.data.fields.eventDate, "melding bij het veld datum");
      }
      assert.notEqual(sql(dir, `SELECT event_date FROM event_years WHERE year = ${year}`)[0].event_date, null, `datum ${year} bewaard`);
      // De inschrijving staat nog in het beheer, met haar wisdatum (zo ziet de automatische wisprocedure ze ook).
      const list = await call("GET", "/api/beheer/evenementen");
      const found = list.data.find((e) => e.id === event);
      assert.ok(found, `${event} nog in het beheer`);
      assert.match(found.deleteBy, /^\d{4}-01-31$/);
    }
    // Het evenement zelf en de inschrijvingen blijven ongemoeid.
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM registrations WHERE event_id = 'sinterklaas-2026'")[0].n, 1);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM events WHERE id IN ('sinterklaas-2026', 'sinterklaas-2027')")[0].n, 2);
    // Een jaar zonder inschrijvingsevenement mag de datum wel leegmaken (en weer invullen).
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM events WHERE id = 'sinterklaas-2028'")[0].n, 0);
    let res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2028", { eventDate: "2028-11-25" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2028", { eventDate: null });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.years.find((y) => y.year === 2028).eventDate, null);
  });

  await step("bewaren en wissen: 2026 vast, 2027 instelbaar met automatisch wissen uit; overzicht, bevestiging en logboek", async () => {
    const now = new Date().toISOString();
    // Fictieve inschrijving van 2027 met twee kinderen, een mailregel en een adreslocatie (de databaseregels laten dat
    // alleen toe binnen een open periode; daarna weer dicht).
    sql(dir, `UPDATE events SET status = 'open', registration_opens_at = '${new Date(Date.now() - 86400_000).toISOString()}', registration_closes_at = '${new Date(Date.now() + 86400_000).toISOString()}' WHERE id = 'sinterklaas-2027'`);
    sql(dir, `INSERT INTO registrations (event_id, submission_id, seq, reference, parent_name, email, street, house_number, address_key, created_at, updated_at) VALUES ('sinterklaas-2027', 'fictief-2027', 1, 'SINT27-0001', 'Fictieve ouder 2027', 'Fictief@Example.invalid', 'Fictiefstraat', '1', 'fictiefstraat|1|', '${now}', '${now}')`);
    const registrationId = sql(dir, "SELECT id FROM registrations WHERE submission_id = 'fictief-2027'")[0].id;
    for (const name of ["Fictief kind A", "Fictief kind B"])
      sql(dir, `INSERT INTO participants (registration_id, event_id, name, age, child_key, created_at, updated_at) VALUES (${registrationId}, 'sinterklaas-2027', '${name}', 5, '${name}|x', '${now}', '${now}')`);
    sql(dir, `INSERT INTO mail_outbox (registration_id, status, next_attempt_at) VALUES (${registrationId}, 'sent', '${now}')`);
    sql(dir, `INSERT INTO address_locations (event_id, address_key, status, lat, lon, checked_at) VALUES ('sinterklaas-2027', 'fictiefstraat|1|', 'gevonden', 51.32, 4.86, '${now}')`);
    sql(dir, "UPDATE events SET status = 'closed' WHERE id = 'sinterklaas-2027'");

    let res = await call("GET", "/api/beheer/bewaren");
    assert.equal(res.status, 200);
    assert.equal(res.data.settings, true);
    const byId = (data, id) => data.events.find((e) => e.id === id);
    const e2026 = byId(res.data, "sinterklaas-2026");
    const e2027 = byId(res.data, "sinterklaas-2027");
    // 2026: goedgekeurde wisregel uit de code, ongewijzigd (automatisch aan, 31 januari 2027).
    assert.deepEqual([e2026.fixed, e2026.autoErase, e2026.deleteBy], [true, true, "2027-01-31"]);
    assert.equal(e2026.counts.registrations, 1);
    assert.equal(e2026.counts.emails, 1);
    // 2027: voorstel 31 januari na het evenement, automatisch wissen UIT.
    assert.deepEqual([e2027.fixed, e2027.autoErase, e2027.deleteBy, e2027.proposedDeleteBy], [false, false, "2028-01-31", "2028-01-31"]);
    assert.deepEqual(e2027.counts, { children: 2, mailRecords: 1, newsletterRecords: 0, registrations: 1, emails: 1, addresses: 1, addressLocations: 1 });
    assert.ok(res.data.labels.children && res.data.labels.addressLocations, "labels per soort");
    assert.deepEqual(res.data.log, []);

    // Vaste editie en ongeldige invoer.
    assert.equal((await call("PATCH", "/api/beheer/bewaren/sinterklaas-2026", { autoErase: false })).status, 409);
    assert.equal((await call("PATCH", "/api/beheer/bewaren/onbekend", { autoErase: false })).status, 404);
    for (const body of [{ deleteBy: "2027-11-01" }, { deleteBy: "geen datum" }, { deleteBy: "2040-01-31" }, { autoErase: true }, { autoErase: "ja", approved: true }]) {
      const bad = await call("PATCH", "/api/beheer/bewaren/sinterklaas-2027", body);
      assert.equal(bad.status, 400, JSON.stringify(body));
    }
    res = await call("GET", "/api/beheer/bewaren");
    assert.deepEqual([byId(res.data, "sinterklaas-2027").autoErase, byId(res.data, "sinterklaas-2027").deleteBy], [false, "2028-01-31"]);

    // Instellen: eerst alleen de datum, dan automatisch wissen met uitdrukkelijk akkoord. Alles komt in het logboek.
    res = await call("PATCH", "/api/beheer/bewaren/sinterklaas-2027", { deleteBy: "2028-02-15" });
    assert.equal(res.status, 200);
    assert.deepEqual([byId(res.data, "sinterklaas-2027").autoErase, byId(res.data, "sinterklaas-2027").deleteBy], [false, "2028-02-15"]);
    res = await call("PATCH", "/api/beheer/bewaren/sinterklaas-2027", { autoErase: true, approved: true });
    assert.equal(res.status, 200);
    const list = (await call("GET", "/api/beheer/evenementen")).data;
    const summary = list.find((e) => e.id === "sinterklaas-2027");
    assert.deepEqual([summary.autoErase, summary.deleteBy], [true, "2028-02-15"]);
    assert.equal(res.data.log.filter((l) => l.kind === "instelling").length, 2);
    // Terug naar uit.
    res = await call("PATCH", "/api/beheer/bewaren/sinterklaas-2027", { autoErase: false });
    assert.equal(byId(res.data, "sinterklaas-2027").autoErase, false);
    // 2026 is onaangeroerd.
    assert.deepEqual(list.find((e) => e.id === "sinterklaas-2026").autoErase, true);

    // Wissen: eerst dicht, bevestiging vereist, daarna alles weg en één logregel met de aantallen.
    assert.equal(sql(dir, "SELECT status FROM events WHERE id = 'sinterklaas-2027'")[0].status, "closed");
    assert.equal((await call("POST", "/api/beheer/evenementen/sinterklaas-2027/wissen", {})).status, 400);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM address_locations WHERE event_id = 'sinterklaas-2027'")[0].n, 1);
    assert.equal((await call("POST", "/api/beheer/evenementen/sinterklaas-2027/wissen", { confirm: "WISSEN" })).status, 200);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM address_locations WHERE event_id = 'sinterklaas-2027'")[0].n, 0);
    assert.deepEqual(sql(dir, "SELECT parent_name, email, street FROM registrations WHERE submission_id = 'fictief-2027'")[0], { parent_name: "[gewist]", email: "[gewist]", street: null });
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM participants WHERE event_id = 'sinterklaas-2027' AND name = '[gewist]'")[0].n, 2);
    // De aantallen en leeftijden blijven; de mailregel blijft als telling.
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM participants WHERE event_id = 'sinterklaas-2027' AND age = 5")[0].n, 2);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM mail_outbox WHERE registration_id = " + registrationId)[0].n, 1);
    res = await call("GET", "/api/beheer/bewaren");
    const erasedLog = res.data.log.filter((l) => l.kind === "gewist-handmatig");
    assert.equal(erasedLog.length, 1);
    assert.deepEqual(erasedLog[0].detail, { children: 2, mailRecords: 1, newsletterRecords: 0, registrations: 1, emails: 1, addresses: 1, addressLocations: 1 });
    assert.equal(erasedLog[0].eventId, "sinterklaas-2027");
    assert.doesNotMatch(JSON.stringify(res.data.log), /Fictieve ouder|Fictiefstraat|example\.invalid/i, "het logboek bevat geen persoonsgegevens");
    assert.equal(byId(res.data, "sinterklaas-2027").personalDataErased, true);
    assert.equal(byId(res.data, "sinterklaas-2027").counts, null);
    // Opnieuw wissen verandert niets aan het logboek; instellen van een gewist evenement kan niet.
    assert.equal((await call("POST", "/api/beheer/evenementen/sinterklaas-2027/wissen", { confirm: "WISSEN" })).status, 200);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM erase_log WHERE kind = 'gewist-handmatig'")[0].n, 1);
    assert.equal((await call("PATCH", "/api/beheer/bewaren/sinterklaas-2027", { autoErase: true, approved: true })).status, 409);
    // 2026 bleef staan: die inschrijving is niet gewist.
    assert.equal(sql(dir, "SELECT parent_name FROM registrations WHERE event_id = 'sinterklaas-2026'")[0].parent_name, "Fictieve ouder");
  });

  await step("GPS per jaar: na goedkeuring van 2027 komen nieuwe punten bij 2027, die van 2026 blijven", async () => {
    // 2027 goedkeuren met een voorbereiding die al begonnen is en een seizoensopening later.
    let res = await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", {
      prepFrom: msToBrussels(Date.now() - 3600_000),
      seasonOpen: msToBrussels(Date.now() + 30 * 86400_000),
      closing: msToBrussels(Date.now() + 40 * 86400_000),
      status: "gepland",
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    // Gepland, maar nog niet open: bezoekers zien nog de bedankpagina van 2026.
    assert.equal((await shown()).year, 2026);
    assert.equal(res.data.phase.next.year, 2027);
    assert.equal((await call("POST", "/api/beheer/gps", { action: "start", hours: 1 })).status, 200);
    await new Promise((r) => setTimeout(r, 1200));
    const auth = { Authorization: `Basic ${Buffer.from(`sinterklaas:${gpsSleutel}`).toString("base64")}` };
    const pos = await fetch(`${BASE}/api/gps/positie`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ _type: "location", lat: 51.31912, lon: 4.85401, acc: 6, tst: Math.floor(Date.now() / 1000), tid: "SK" }),
    });
    assert.equal(pos.status, 200);
    assert.equal((await call("POST", "/api/beheer/gps", { action: "stop" })).status, 200);
    const rows = sql(dir, "SELECT event_id, COUNT(*) AS n FROM gps_track GROUP BY event_id ORDER BY event_id");
    assert.deepEqual(rows, [
      { event_id: "sinterklaas-2026", n: 1 },
      { event_id: "sinterklaas-2027", n: 1 },
    ]);
    const gps = await call("GET", "/api/beheer/gps");
    assert.equal(gps.data.track.eventId, "sinterklaas-2027");
  });

  await step("nieuw evenementjaar neemt vertrek, inschrijvingskeuze en jaarteksten over, geen inschrijvingen of GPS", async () => {
    // 2028 bestaat al (vorige stap, toen zonder jaarinstellingen van 2027); 2029 komt van 2028.
    await call("PATCH", "/api/beheer/sinterklaas/jaren/2028", { departureTime: "10.45", departurePlace: "Plaats 2028", registration: true });
    await call("PATCH", "/api/beheer/teksten/sint.home.intro?jaar=2028", { value: "Inleiding 2028" });
    const res = await act("nieuw-jaar");
    assert.equal(res.status, 200);
    const y2029 = res.data.years.find((y) => y.year === 2029);
    assert.deepEqual(
      [y2029.status, y2029.eventDate, y2029.departureTime, y2029.departurePlace, y2029.registration],
      ["concept", null, "10.45", "Plaats 2028", true],
    );
    assert.equal((await call("GET", "/api/beheer/teksten?jaar=2029")).data[0].value, "Inleiding 2028");
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM events WHERE id = 'sinterklaas-2029'")[0].n, 0);
    // Alleen de fictieve (inmiddels gewiste) inschrijving van 2027 uit de stap "bewaren en wissen" bestaat naast die van 2026.
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM registrations WHERE event_id NOT IN ('sinterklaas-2026', 'sinterklaas-2027')")[0].n, 0);
    assert.equal(sql(dir, "SELECT COUNT(*) AS n FROM gps_track WHERE event_id = 'sinterklaas-2029'")[0].n, 0);
  });
  stop(child);
  child = undefined;

  const zonder0016 = path.join(work, "zonder-0016");
  prepare(zonder0016, { withYearMigration: false });
  child = await start(zonder0016);
  await step("zonder migratie 0016: website en beheer zoals voorheen (geen jaargegevens, GPS bij 2026)", async () => {
    const pub = await shown();
    assert.equal(pub.event, undefined);
    assert.equal(pub.texts, undefined);
    await login();
    const res = await call("GET", "/api/beheer/sinterklaas");
    assert.equal(res.status, 200);
    assert.equal(res.data.yearSettings, false);
    assert.equal((await call("PATCH", "/api/beheer/sinterklaas/jaren/2027", { departureTime: "10.30" })).status, 503);
    assert.equal((await call("GET", "/api/beheer/evenementen")).status, 200);
    assert.equal((await call("GET", "/api/beheer/gps")).data.track.eventId, "sinterklaas-2026");
  });
  stop(child);
  child = undefined;

  prepare(old, { withEventMigration: false });
  child = await start(old);
  await step("zonder migratie 0013: website zoals voorheen, beheer meldt de ontbrekende migratie", async () => {
    assert.deepEqual(await shown(), { show: "site", year: null, refreshSeconds: 300 });
    await login();
    const res = await call("GET", "/api/beheer/sinterklaas");
    assert.equal(res.status, 503);
    assert.match(res.data.message, /0013/);
  });
} finally {
  if (child) stop(child);
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows houdt de map soms nog even vast na het stoppen van wrangler; de tijdelijke map wist het systeem later.
  }
}
console.log(`\n${results.length} stappen geslaagd`);

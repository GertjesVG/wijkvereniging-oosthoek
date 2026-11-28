// Gereden routes lokaal: Pages Functions + D1 (wrangler pages dev, lokale database in een tijdelijke map), met
// uitsluitend fictieve GPS-punten. Gebruik: npm run test:routes.
// Bewijst o.a.: alles achter de login (401), testsessies omzetten, import met dubbele-importbescherming, een concept is
// niet publiek tot het gepubliceerd is, en gps_track, gps_track_log en gps_live blijven byte-gelijk na alle acties.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-routes-"));
const state = path.join(work, "state");
const PORT = 8811;
const BASE = `http://127.0.0.1:${PORT}`;
const beheerWachtwoord = randomBytes(24).toString("hex");

function prepare() {
  for (const part of ["functions", "server", "migrations", "wrangler.toml", "src"])
    cpSync(path.join(repo, part), path.join(work, part), { recursive: true });
  mkdirSync(path.join(work, "_site"), { recursive: true });
  writeFileSync(path.join(work, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", state], {
    cwd: work,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

function d1(args) {
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "execute", "oosthoek-inschrijvingen", "--local", "--persist-to", state, "--json", ...args], {
    cwd: work,
    env: wranglerEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(run.status, 0, `query mislukt:\n${run.stdout.slice(0, 2000)}\n${run.stderr.slice(0, 2000)}`);
  return JSON.parse(run.stdout)[0].results;
}
const sql = (command) => d1(["--command", command]);

// ---------- fictieve opname (evenement sinterklaas-2026, alleen in deze tijdelijke database) ----------

const EVENT = "sinterklaas-2026";
const TEST = "2026-11-28T08:24:16.000Z";
const RIT = "2026-11-28T09:34:00.000Z";
const SEG2 = "2026-11-28T12:20:00.000Z";
const LAT = 51.32;
const LON = 4.87;
function fixture() {
  const rows = [];
  const add = (session, segment, ms, lat, lon) =>
    rows.push(`('${EVENT}', '${session}', '${segment}', '${new Date(ms).toISOString()}', ${lat.toFixed(7)}, ${lon.toFixed(7)}, 12, NULL, NULL, 40, '${new Date(ms + 50).toISOString()}')`);
  // Testsessie: 2 punten op 3 s.
  add(TEST, TEST, Date.parse(TEST) + 7000, LAT, LON);
  add(TEST, TEST, Date.parse(TEST) + 10_000, LAT, LON + 0.000001);
  // Rondrit: 30 min oostwaarts (om de 5 s), pauze, daarna 20 min noordwaarts.
  for (let s = 0; s <= 1800; s += 5) add(RIT, RIT, Date.parse(RIT) + 1000 + s * 1000, LAT, LON + s * 0.0000215);
  for (let s = 0; s <= 1200; s += 5) add(RIT, SEG2, Date.parse(SEG2) + 1000 + s * 1000, LAT + s * 0.0000136, LON + 0.0387);
  const log = [
    `('${EVENT}', '${TEST}', 'start', '${TEST}', NULL)`,
    `('${EVENT}', '${TEST}', 'stop', '2026-11-28T08:24:33.000Z', NULL)`,
    `('${EVENT}', '${RIT}', 'start', '${RIT}', NULL)`,
    `('${EVENT}', '${RIT}', 'pause', '2026-11-28T10:10:00.000Z', NULL)`,
    `('${EVENT}', '${RIT}', 'resume', '${SEG2}', NULL)`,
    `('${EVENT}', '${RIT}', 'stop', '2026-11-28T12:45:00.000Z', NULL)`,
  ];
  const file = path.join(work, "fixture.sql");
  writeFileSync(
    file,
    [
      // Per 100 rijen: één reuzeninstructie is te lang voor SQLite.
      ...Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) =>
        `INSERT INTO gps_track (event_id, session_since, segment_since, fix_at, lat, lon, accuracy, speed, course, altitude, received_at) VALUES\n${rows.slice(i * 100, i * 100 + 100).join(",\n")};`,
      ),
      `INSERT INTO gps_track_log (event_id, session_since, kind, at, until) VALUES\n${log.join(",\n")};`,
      `UPDATE gps_live SET track_points = ${rows.length - 2}, track_segments = 2, track_last_at = '2026-11-28T12:40:01.000Z' WHERE id = 1;`,
    ].join("\n"),
  );
  d1(["--file", file]);
  return rows.length;
}

// Momentopname van de oorspronkelijke GPS-tabellen: elke kolom van elke rij, als tekst.
const snapshot = () =>
  JSON.stringify([
    sql("SELECT * FROM gps_track ORDER BY id"),
    sql("SELECT * FROM gps_track_log ORDER BY id"),
    sql("SELECT * FROM gps_live ORDER BY id"),
  ]);

// ---------- server ----------

async function start() {
  const child = spawn(
    process.execPath,
    [wranglerBin, "pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", state,
      "--show-interactive-dev-session=false", "--log-level", "warn", "--binding", `ADMIN_PASSWORD=${beheerWachtwoord}`],
    { cwd: work, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/api/route?jaar=2027`)).status === 200) return child;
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
async function call(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, data, text, type: res.headers.get("content-type") ?? "" };
}
async function login() {
  const res = await fetch(`${BASE}/api/beheer/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: beheerWachtwoord }),
  });
  assert.equal(res.status, 204);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

const gpx = (points) =>
  `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Proef</name><trkseg>${points
    .map(([lat, lon, t]) => `<trkpt lat="${lat}" lon="${lon}"><time>${t}</time></trkpt>`)
    .join("")}</trkseg></trk></gpx>`;
const plan = (note = "") => ({
  source: "proef",
  lines: [[[LAT, LON], [LAT, LON + 0.01], [LAT + 0.005, LON + 0.01]]],
  streets: [{ name: "Proefstraat", skip: false, time: "10:45", label: [LAT, LON + 0.005] }],
  places: [{ kind: "ontmoeting", name: "Plein", lat: LAT, lon: LON + 0.002, time: "10:50" }],
  start: { name: "Wijkhuis", lat: LAT, lon: LON, time: "10:30" },
  note,
});

let server = null;
let failed = false;
try {
  prepare();
  const total = fixture();
  const before = snapshot();
  server = await start();

  await step("zonder login: 401 op elke beheeropdracht voor gereden routes", async () => {
    for (const [method, url, body] of [
      ["GET", "/api/beheer/routes"],
      ["GET", "/api/beheer/routes/2026"],
      ["GET", "/api/beheer/routes/import/1"],
      ["POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind: "rondrit" }],
      ["POST", "/api/beheer/routes/2026/import", { name: "x.gpx", content: gpx([[LAT, LON, RIT]]) }],
      ["POST", "/api/beheer/routes/2027/plan", { action: "create", plan: plan() }],
    ]) {
      const res = await call(method, url, body);
      assert.equal(res.status, 401, `${method} ${url}`);
      assert.ok(!res.text.includes("fix_at") && !res.text.includes(String(LAT)), "geen gegevens zonder login");
    }
    // Ook de bestaande GPX-export blijft achter de login.
    assert.equal((await call("GET", "/api/beheer/gps?export=gpx")).status, 401);
  });

  await login();

  await step("overzicht en jaargegevens: alle punten, sessies en het logboek", async () => {
    const years = (await call("GET", "/api/beheer/routes")).data;
    const y = years.find((r) => r.year === 2026);
    assert.equal(y.points, total);
    assert.equal(y.sessions, 2);
    const data = (await call("GET", "/api/beheer/routes/2026")).data;
    assert.equal(data.sessions.length, 2);
    assert.equal(data.sessions.reduce((n, s) => n + s.segments.reduce((m, g) => m + g.points.length, 0), 0), total);
    assert.equal(data.sessions[1].segments.length, 2);
    assert.equal(data.log.length, 6);
    assert.deepEqual(data.flags, {});
    assert.equal(data.plan, null);
  });

  await step("sessie indelen (rondrit, testsessie, uitgesloten) en terug naar de standaard (apart bewaard, niet in gps_track)", async () => {
    let res = await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind: "rondrit" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.flags, { [TEST]: "rondrit" });
    assert.equal(sql("SELECT COUNT(*) AS n FROM route_session_flags")[0].n, 1);
    for (const kind of ["uitgesloten", "test"]) {
      res = await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind });
      assert.deepEqual(res.data.flags, { [TEST]: kind });
    }
    assert.equal(sql("SELECT kind FROM route_session_flags")[0].kind, "test");
    res = await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind: null });
    assert.deepEqual(res.data.flags, {});
    assert.equal((await call("POST", "/api/beheer/routes/2026/sessies", { session: "bestaat-niet", kind: "test" })).status, 404);
    for (const kind of ["ja", true, false, undefined])
      assert.equal((await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind })).status, 400, String(kind));
    assert.equal(sql("SELECT COUNT(*) AS n FROM route_session_flags")[0].n, 0);
  });

  await step("import: GPX aanvaard, dubbel geweigerd, eigen opname geweigerd, onzin geweigerd", async () => {
    const pts = Array.from({ length: 30 }, (_, i) => [LAT + i * 0.0001, LON - 0.01, new Date(Date.parse("2025-11-29T09:00:00Z") + i * 5000).toISOString()]);
    let res = await call("POST", "/api/beheer/routes/2025/import", { name: "rit-2025.gpx", content: gpx(pts) });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.imports.length, 1);
    assert.equal(res.data.imports[0].points, 30);
    assert.equal(res.data.imports[0].timed, true);
    const id = res.data.imports[0].id;
    // Zelfde traject, andere opmaak en ander bestandstype: toch dubbel.
    const geo = JSON.stringify({ type: "Feature", geometry: { type: "LineString", coordinates: pts.map(([lat, lon]) => [lon, lat]) }, properties: { times: pts.map((p) => p[2]) } });
    res = await call("POST", "/api/beheer/routes/2025/import", { name: "zelfde.geojson", content: geo });
    assert.equal(res.status, 409);
    assert.equal(res.data.error, "DUBBEL");
    res = await call("POST", "/api/beheer/routes/2027/import", { name: "nogmaals.gpx", content: gpx(pts) });
    assert.equal(res.status, 409, "ook niet in een ander jaar");
    // De bestaande export van de opname opnieuw inlezen: dat is de opname zelf.
    const exported = await call("GET", "/api/beheer/gps?export=gpx");
    assert.equal(exported.status, 200);
    res = await call("POST", "/api/beheer/routes/2026/import", { name: "export.gpx", content: exported.text });
    assert.equal(res.status, 409, res.text);
    assert.match(res.data.message, /opgenomen GPS-route/);
    assert.equal((await call("POST", "/api/beheer/routes/2026/import", { name: "x.txt", content: "geen route" })).status, 400);
    assert.equal((await call("POST", "/api/beheer/routes/2026/import", { name: "x.gpx", content: "<gpx></gpx>" })).status, 400);
    const one = await call("GET", `/api/beheer/routes/import/${id}`);
    assert.equal(one.status, 200);
    assert.equal(one.data.data[0].length, 30);
    assert.equal(sql("SELECT COUNT(*) AS n FROM route_imports")[0].n, 1);
  });

  await step("routeconcept: niet publiek tot publicatie; versiecontrole; intrekken", async () => {
    const pub = async () => (await call("GET", "/api/route?jaar=2027")).data;
    assert.deepEqual(await pub(), { year: 2027, plan: null });
    let res = await call("POST", "/api/beheer/routes/2027/plan", { action: "create", plan: plan("eerste") });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.data.version, 1);
    assert.equal(res.data.published, null);
    assert.deepEqual(await pub(), { year: 2027, plan: null }, "concept is niet publiek");
    assert.equal((await call("POST", "/api/beheer/routes/2027/plan", { action: "create", plan: plan() })).status, 409, "bestaand concept niet stil overschrijven");
    assert.equal((await call("POST", "/api/beheer/routes/2027/plan", { action: "save", plan: plan(), version: 99 })).status, 409);
    assert.equal((await call("POST", "/api/beheer/routes/2027/plan", { action: "save", plan: { ...plan(), lines: "x" }, version: 1 })).status, 400);
    res = await call("POST", "/api/beheer/routes/2027/plan", { action: "save", plan: plan("tweede"), version: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.data.version, 2);
    assert.equal((await call("POST", "/api/beheer/routes/2027/plan", { action: "publish", version: 2 })).status, 400, "zonder bevestiging");
    assert.equal((await call("POST", "/api/beheer/routes/2027/plan", { action: "publish", confirm: "PUBLICEREN", version: 1 })).status, 409);
    assert.deepEqual(await pub(), { year: 2027, plan: null });
    res = await call("POST", "/api/beheer/routes/2027/plan", { action: "publish", confirm: "PUBLICEREN", version: 2 });
    assert.equal(res.status, 200);
    assert.ok(res.data.publishedAt);
    let p = await pub();
    assert.equal(p.plan.note, "tweede");
    // Verder werken aan het concept verandert de publieke versie niet.
    await call("POST", "/api/beheer/routes/2027/plan", { action: "save", plan: plan("derde"), version: 2 });
    p = await pub();
    assert.equal(p.plan.note, "tweede");
    // Het publieke antwoord bevat alleen het plan, nooit metingen.
    const raw = (await call("GET", "/api/route?jaar=2027")).text;
    assert.ok(!raw.includes("fix_at") && !raw.includes("session"));
    assert.deepEqual(await call("GET", "/api/route?jaar=2026").then((r) => r.data), { year: 2026, plan: null }, "geen plan 2026: de vaste kaart blijft");
    assert.equal((await call("GET", "/api/route")).status, 400);
    res = await call("POST", "/api/beheer/routes/2027/plan", { action: "unpublish" });
    assert.equal(res.status, 200);
    assert.deepEqual(await pub(), { year: 2027, plan: null });
    // Vervangen na bevestiging.
    res = await call("POST", "/api/beheer/routes/2027/plan", { action: "create", plan: plan("vervangen"), replace: true });
    assert.equal(res.status, 200);
    assert.equal(res.data.plan.note, "vervangen");
  });

  await step("wijzigingen vanaf een ander domein geweigerd", async () => {
    const res = await call("POST", "/api/beheer/routes/2027/plan", { action: "unpublish" }, { Origin: "https://kwaadwillig.example" });
    assert.equal(res.status, 403);
  });

  await step("de oorspronkelijke metingen zijn alleen-lezen: geen enkele route kan ze wijzigen of verwijderen", async () => {
    const stand = snapshot();
    // Er bestaat geen schrijfroute voor metingen; elke poging (andere werkwoorden, andere paden) wordt geweigerd.
    for (const method of ["DELETE", "PUT", "PATCH"]) {
      for (const url of ["/api/beheer/routes", "/api/beheer/routes/2026", "/api/beheer/routes/2026/sessies", "/api/beheer/routes/2026/metingen", "/api/beheer/routes/2026/punten", "/api/beheer/routes/2026/plan", "/api/beheer/routes/2026/import"]) {
        const res = await call(method, url, { confirm: "WISSEN", all: true });
        assert.ok([404, 405].includes(res.status), `${method} ${url}: ${res.status}`);
      }
    }
    for (const url of ["/api/beheer/routes/2026/metingen", "/api/beheer/routes/2026/punten", "/api/beheer/routes/2026/schoon", "/api/beheer/routes/2026/opschonen"]) {
      assert.equal((await call("POST", url, { delete: true })).status, 404, url);
    }
    // Het plan en de indeling raken alleen hun eigen tabellen, ook met meegestuurde meetgegevens.
    const sent = await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind: "uitgesloten", points: [], delete: true });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    await call("POST", "/api/beheer/routes/2027/plan", { action: "save", plan: { lines: [], streets: [], places: [], start: null, note: "", gps_track: [], points: [{ lat: 1, lon: 2 }] }, version: 99 });
    // Terugzetten van de indeling (de enige schrijfactie hierboven) laat de metingen eveneens ongemoeid.
    assert.equal((await call("POST", "/api/beheer/routes/2026/sessies", { session: TEST, kind: null })).status, 200);
    assert.equal(snapshot(), stand, "de metingen zijn niet veranderd");
  });

  await step("gps_track, gps_track_log en gps_live byte-gelijk na alle acties", async () => {
    assert.equal(snapshot(), before);
  });
} catch (error) {
  failed = true;
  console.error(`niet ok - ${error?.stack ?? error}`);
} finally {
  if (server) stop(server);
}
console.log(`${results.length} stappen geslaagd${failed ? ", met een fout" : ""}. Werkmap: ${work}`);
if (!failed) {
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {}
}
process.exit(failed ? 1 : 0);

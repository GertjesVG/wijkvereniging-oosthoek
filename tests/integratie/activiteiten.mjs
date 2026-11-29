// Vaste activiteiten (Breien & Spellen) lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van wrangler
// (tijdelijke map). Synthetische bestanden en willekeurige testgeheimen. Gebruik: npm run test:activiteiten.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-activiteiten-"));
const PORT = 8833;
const BASE = `http://127.0.0.1:${PORT}`;
const beheerWachtwoord = randomBytes(24).toString("hex");
const state = path.join(work, "state");

function prepare(dir) {
  for (const part of ["functions", "server", "src", "migrations", "wrangler.toml"])
    cpSync(path.join(repo, part), path.join(dir, part), { recursive: true });
  mkdirSync(path.join(dir, "_site"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", state], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

async function start(dir) {
  const args = ["pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", state, "--show-interactive-dev-session=false", "--log-level", "warn", "--binding", `ADMIN_PASSWORD=${beheerWachtwoord}`, "--kv", "MEDIA"];
  const child = spawn(process.execPath, [wranglerBin, ...args], { cwd: dir, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] });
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
async function upload(url, bytes, { header = true } = {}) {
  const res = await fetch(BASE + url, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", Origin: BASE, ...(header ? { "X-Oosthoek-Upload": "1" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: bytes,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}
async function file(url, { asAdmin = false } = {}) {
  const res = await fetch(BASE + url, { headers: asAdmin && cookie ? { Cookie: cookie } : {} });
  return { status: res.status, type: res.headers.get("content-type"), cache: res.headers.get("cache-control"), bytes: new Uint8Array(await res.arrayBuffer()) };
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

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const fake = (head, size = 2048) => new Uint8Array([...head, ...randomBytes(size)]);
const webp = () => fake([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBPVP8 ")]);
const jpeg = () => fake([0xff, 0xd8, 0xff, 0xe0]);
const pdf = () => fake(ascii("%PDF-1.4\n"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

const a = "/api/beheer/activiteiten/breien-en-spellen";
const pub = "/api/activiteiten/breien-en-spellen";

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

const dir = path.join(work, "site");
let child;
try {
  prepare(dir);
  child = await start(dir);

  await step("openbaar zonder aanpassingen: de standaardinstellingen; beheer zonder aanmelding 401", async () => {
    const r = await call("GET", pub);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.settings.weekdays, [4]);
    assert.equal(r.data.settings.showSchedule, false);
    assert.equal(r.data.settings.start, "13:00");
    assert.equal(r.data.flyer, null);
    assert.equal((await call("GET", a)).status, 401);
    assert.equal((await call("GET", "/api/activiteiten/iets-anders")).status, 404);
    assert.equal((await upload(`${a}/bestand/flyer`, pdf())).status, 401);
  });

  await login();

  await step("instellingen opslaan; ongeldige invoer geweigerd", async () => {
    const now = (await call("GET", a)).data;
    assert.equal(now.stored, false);
    const bad = await call("PUT", a, { settings: { ...now.settings, end: "12:00" } });
    assert.equal(bad.status, 400);
    const ok = await call("PUT", a, { settings: { ...now.settings, weekdays: [2, 4, 5], start: "13:30", showSchedule: true, whenNote: "" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.stored, true);
    const p = await call("GET", pub);
    assert.deepEqual(p.data.settings.weekdays, [2, 4, 5]);
    assert.equal(p.data.settings.start, "13:30");
    assert.equal(p.data.settings.showSchedule, true);
    assert.equal(p.data.settings.whenNote, "");
    // Terug naar de standaard.
    assert.equal((await call("PUT", a, { settings: now.settings })).status, 200);
  });

  await step("een namiddag annuleren, verplaatsen en terugzetten", async () => {
    assert.equal((await call("POST", `${a}/uitzonderingen`, { date: "2030-01-02", kind: "geannuleerd" })).status, 400, "woensdag");
    const c = await call("POST", `${a}/uitzonderingen`, { date: "2030-01-03", kind: "geannuleerd", note: "Proef" });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const m = await call("POST", `${a}/uitzonderingen`, { date: "2030-01-10", kind: "verplaatst", newDate: "2030-01-11", newStart: "14:00", newEnd: "17:00" });
    assert.equal(m.status, 200, JSON.stringify(m.data));
    const p = await call("GET", pub);
    assert.deepEqual(p.data.exceptions.map((x) => [x.date, x.kind, x.newDate]), [["2030-01-03", "geannuleerd", null], ["2030-01-10", "verplaatst", "2030-01-11"]]);
    assert.equal((await call("DELETE", `${a}/uitzonderingen/2030-01-03`, {})).status, 200);
    assert.equal((await call("GET", pub)).data.exceptions.length, 1);
  });

  await step("eigen beeld en flyer: opladen, openbaar bereikbaar, vervangen en verwijderen", async () => {
    assert.equal((await upload(`${a}/bestand/flyer`, pdf(), { header: false })).status, 403, "zonder eigen kop");
    assert.equal((await upload(`${a}/bestand/tegel`, pdf())).status, 400, "pdf als beeld");
    assert.equal((await upload(`${a}/bestand/tegel`, webp())).status, 400, "zonder maat");
    const t = await upload(`${a}/bestand/tegel?breedte=1536&hoogte=1024`, webp());
    assert.equal(t.status, 200, JSON.stringify(t.data));
    const f1 = await upload(`${a}/bestand/flyer?naam=flyer.pdf`, pdf());
    assert.equal(f1.status, 200, JSON.stringify(f1.data));
    const p = (await call("GET", pub)).data;
    assert.ok(p.images.tile.url.startsWith("/api/activiteiten/breien-en-spellen/bestand/tegel"));
    const flyer = await file(p.flyer.url);
    assert.equal(flyer.status, 200);
    assert.equal(flyer.type, "application/pdf");
    const second = pdf();
    const f2 = await upload(`${a}/bestand/flyer?naam=nieuw.pdf`, second);
    assert.equal(f2.status, 200);
    assert.deepEqual((await file((await call("GET", pub)).data.flyer.url)).bytes, second);
    const opslag = await call("GET", "/api/beheer/status/opslag");
    assert.equal(opslag.data.groups.find((x) => x.key === "activiteiten").files, 2);
    assert.equal((await call("DELETE", `${a}/bestand/flyer`, {})).status, 200);
    assert.equal((await call("DELETE", `${a}/bestand/tegel`, {})).status, 200);
    const after = (await call("GET", pub)).data;
    assert.equal(after.flyer, null);
    assert.equal(after.images.tile, null);
    assert.equal((await file("/api/activiteiten/breien-en-spellen/bestand/flyer")).status, 404);
  });

  await step("verbindingsstatus kent migratie 0022", async () => {
    const v = await call("GET", "/api/beheer/status/verbinding");
    assert.ok(v.data.migrations.find((m) => m.name.startsWith("0022")).applied);
  });
} finally {
  if (child) stop(child);
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows houdt de map soms nog even vast na het stoppen van wrangler.
  }
}
console.log(`
${results.length} stappen geslaagd`);

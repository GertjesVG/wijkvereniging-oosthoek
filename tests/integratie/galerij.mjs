// Kleurplatengalerij lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van wrangler (wrangler pages dev
// --kv MEDIA, tijdelijke map). Synthetische bestanden en willekeurige testgeheimen. Gebruik: npm run test:galerij.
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
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-galerij-"));
const PORT = 8831;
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

const g = "/api/beheer/galerij";
const NO_EDITS = { rotate: 0, straighten: 0, crop: null, masks: [] };
// Een kunstwerkje zoals het beheer het maakt: scan (één keer), openbare versie + miniatuur, dan één JSON-aanvraag.
async function artwork(year, scan, { page = null, toch, edits = NO_EDITS } = {}) {
  const hash = sha(scan);
  const src = await upload(`${g}/scan/${hash}?jaar=${year}&naam=scan.pdf`, scan);
  assert.ok(src.status === 201 || src.status === 200, JSON.stringify(src.data));
  const id = randomUUID();
  for (const part of ["beeld", "miniatuur"]) assert.equal((await upload(`${g}/delen/${id}/${part}?jaar=${year}`, webp())).status, 201);
  return call("POST", g, { jaar: year, id, bron: hash, pagina: page, naam: "scan.pdf", bewerking: edits, toch, breedte: 1414, hoogte: 2000, mBreedte: 396, mHoogte: 560 });
}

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

  await step("zonder aanmelding: 401; zonder eigen kop: 403", async () => {
    assert.equal((await call("GET", g)).status, 401);
    assert.equal((await upload(`${g}/scan/${"a".repeat(64)}?jaar=2026`, pdf())).status, 401);
    await login();
    assert.equal((await upload(`${g}/scan/${"a".repeat(64)}?jaar=2026`, pdf(), { header: false })).status, 403);
  });

  await step("lege galerij: openbaar niets, beheer kent de jaren", async () => {
    assert.deepEqual((await call("GET", "/api/galerij")).data, { years: [], year: null, count: 0, items: [] });
    const own = await call("GET", `${g}?jaar=2026`);
    assert.equal(own.status, 200);
    assert.equal(own.data.year, 2026);
    assert.equal(own.data.yearPublished, true);
    assert.deepEqual(own.data.items, []);
  });

  await step("verkeerd bestand geweigerd (GIF als scan, pdf als openbare versie, onvolledige aanvraag)", async () => {
    const gif = fake(ascii("GIF89a"));
    assert.equal((await upload(`${g}/scan/${sha(gif)}?jaar=2026`, gif)).status, 400);
    assert.equal((await upload(`${g}/delen/${randomUUID()}/beeld?jaar=2026`, pdf())).status, 400);
    const res = await call("POST", g, { jaar: 2026, id: randomUUID(), bron: "a".repeat(64), breedte: 1, hoogte: 1, mBreedte: 1, mHoogte: 1 });
    assert.equal(res.status, 400);
  });

  const scanA = pdf();
  let a1, a2, b;
  await step("nieuw kunstwerkje is niet openbaar; pdf-pagina's apart; dubbel = 409", async () => {
    a1 = (await artwork(2026, scanA, { page: 1 })).data;
    a2 = (await artwork(2026, scanA, { page: 2 })).data;
    b = (await artwork(2026, jpeg())).data;
    assert.equal(a1.published, false);
    assert.deepEqual([a1.position, a2.position, b.position], [1, 2, 3]);
    assert.equal(a1.sourceHash, a2.sourceHash);
    const twin = await artwork(2026, scanA, { page: 1 });
    assert.equal(twin.status, 409);
    assert.equal(twin.data.error, "DUBBEL");
    // Bewust toch toevoegen kan, daarna meteen weer weg.
    const forced = await artwork(2026, scanA, { page: 1, toch: true });
    assert.equal(forced.status, 201);
    assert.equal((await call("DELETE", `${g}/${forced.data.id}`, {})).status, 200);
    assert.equal((await call("GET", "/api/galerij")).data.count, 0);
    for (const part of ["beeld", "miniatuur"]) assert.equal((await file(`/api/galerij/${a1.id}/${part}`)).status, 404);
  });

  await step("de oorspronkelijke scan: alleen in het beheer, ongewijzigd, geen openbaar adres", async () => {
    const own = await file(a1.source, { asAdmin: true });
    assert.equal(own.status, 200);
    assert.equal(own.type, "application/pdf");
    assert.equal(own.cache, "private, no-store");
    assert.deepEqual(own.bytes, scanA);
    assert.equal((await file(a1.source)).status, 401);
    for (const url of [`/api/galerij/${a1.id}/scan`, `/api/galerij/${a1.id}/bron`, `/api/galerij/scan/${a1.sourceHash}?jaar=2026`]) assert.equal((await file(url)).status, 404);
  });

  await step("publiceren (één en meerdere), volgorde, offline halen", async () => {
    assert.equal((await call("PATCH", `${g}/${b.id}`, { openbaar: true })).status, 200);
    let pub = (await call("GET", "/api/galerij")).data;
    assert.deepEqual([pub.years, pub.year, pub.count], [[2026], 2026, 1]);
    const shown = await file(pub.items[0].src);
    assert.equal(shown.status, 200);
    assert.equal(shown.cache, "private, max-age=600");
    assert.equal((await file(pub.items[0].thumb)).status, 200);
    assert.equal((await call("POST", `${g}/publiceren`, { ids: [a1.id, a2.id], openbaar: true })).status, 200);
    assert.equal((await call("POST", `${g}/volgorde`, { jaar: 2026, ids: [b.id, a2.id, a1.id] })).status, 200);
    pub = (await call("GET", "/api/galerij")).data;
    assert.deepEqual(pub.items.map((i) => i.id), [b.id, a2.id, a1.id]);
    // Een onvolledige volgorde (iemand anders voegde intussen iets toe) wordt geweigerd.
    assert.equal((await call("POST", `${g}/volgorde`, { jaar: 2026, ids: [b.id, a1.id] })).status, 409);
    // Het openbare antwoord bevat geen naam of scan.
    assert.doesNotMatch(JSON.stringify(pub), /scan\.pdf|sourceHash|source/);
    assert.equal((await call("PATCH", `${g}/${a2.id}`, { openbaar: false })).status, 200);
    assert.deepEqual((await call("GET", "/api/galerij")).data.items.map((i) => i.id), [b.id, a1.id]);
    assert.equal((await file(`/api/galerij/${a2.id}/beeld`)).status, 404, "offline = meteen weg bij een nieuwe aanvraag");
  });

  await step("nieuwe bewerking: nieuwe versie en adres, scan blijft dezelfde", async () => {
    const old = (await call("GET", "/api/galerij")).data.items.find((i) => i.id === a1.id);
    const id = randomUUID();
    for (const part of ["beeld", "miniatuur"]) assert.equal((await upload(`${g}/delen/${id}/${part}?jaar=2026`, webp())).status, 201);
    const edits = { rotate: 90, straighten: 2, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, masks: [{ color: "wit", points: [[0, 0], [0.3, 0], [0.3, 0.1]] }] };
    const res = await call("PUT", `${g}/${a1.id}/versie`, { id, bewerking: edits, breedte: 2000, hoogte: 1414, mBreedte: 560, mHoogte: 396 });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual(res.data.edits, edits);
    assert.equal(res.data.width, 2000);
    assert.notEqual(res.data.src, a1.src);
    assert.equal((await file(old.src)).status, 200, "het adres toont de huidige versie");
    assert.deepEqual((await file(a1.source, { asAdmin: true })).bytes, scanA);
  });

  await step("een conceptjaar is niet openbaar, ook niet met openbare kunstwerkjes", async () => {
    const c = (await artwork(2027, jpeg())).data;
    assert.equal((await call("PATCH", `${g}/${c.id}`, { openbaar: true })).status, 200);
    assert.equal((await call("GET", `${g}?jaar=2027`)).data.yearPublished, false);
    const pub = (await call("GET", "/api/galerij?jaar=2027")).data;
    assert.deepEqual(pub.years, [2026]);
    assert.equal(pub.year, 2026);
    assert.equal((await file(`/api/galerij/${c.id}/beeld`)).status, 404);
    assert.equal((await file(`${g}/${c.id}/beeld`, { asAdmin: true })).status, 200);
  });

  await step("verwijderen: de scan blijft zolang een andere pagina ze gebruikt", async () => {
    assert.equal((await call("DELETE", `${g}/${a2.id}`, {})).status, 200);
    assert.equal((await file(a1.source, { asAdmin: true })).status, 200);
    assert.equal((await call("DELETE", `${g}/${a2.id}`, {})).status, 404);
  });

  await step("scans archiveren: vraagt ARCHIVEREN, openbare versies blijven, logregel zonder namen", async () => {
    assert.equal((await call("POST", `${g}/scans-archiveren`, { jaar: 2026, bevestiging: "ja" })).status, 400);
    const res = await call("POST", `${g}/scans-archiveren`, { jaar: 2026, bevestiging: "ARCHIVEREN" });
    assert.equal(res.status, 200);
    assert.equal(res.data.removed, 2);
    const own = (await call("GET", `${g}?jaar=2026`)).data.items;
    assert.ok(own.every((i) => i.source === null));
    assert.equal((await file(a1.source, { asAdmin: true })).status, 404);
    assert.equal((await call("GET", "/api/galerij")).data.count, 2);
    const entry = (await call("GET", "/api/beheer/bewaren")).data.log.find((e) => e.kind === "galerij-scans");
    assert.deepEqual(entry.detail, { scans: 2 });
    assert.doesNotMatch(JSON.stringify(entry), /scan\.pdf/);
  });

  await step("opslaggebruik en verbindingsstatus: alleen cijfers en ja/nee", async () => {
    const opslag = await call("GET", "/api/beheer/status/opslag");
    assert.equal(opslag.status, 200);
    assert.equal(opslag.data.kv, true);
    assert.equal(opslag.data.groups.find((x) => x.key === "galerij-scans").files, 1, "alleen 2026 gearchiveerd; de scan van 2027 blijft");
    assert.equal(opslag.data.groups.find((x) => x.key === "galerij-beelden").files, 3);
    const verbinding = await call("GET", "/api/beheer/status/verbinding");
    assert.equal(verbinding.status, 200);
    assert.ok(verbinding.data.migrations.every((m) => m.applied));
    assert.doesNotMatch(JSON.stringify(verbinding.data), new RegExp(beheerWachtwoord));
  });
} finally {
  if (child) stop(child);
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows houdt de map soms nog even vast na het stoppen van wrangler.
  }
}
console.log(`\n${results.length} stappen geslaagd`);

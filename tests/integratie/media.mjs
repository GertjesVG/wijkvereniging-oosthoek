// Foto's, kleurplaten en afbeeldingen lokaal via de echte Pages Functions + D1 + de lokale R2-nabootsing van wrangler
// (wrangler pages dev --r2 MEDIA, tijdelijke map). Synthetische bestanden en willekeurige testgeheimen. Daarna dezelfde
// site zonder MEDIA-binding (zoals productie zolang R2 niet geactiveerd is). Gebruik: npm run test:media.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-media-"));
const PORT = 8821;
const BASE = `http://127.0.0.1:${PORT}`;
const beheerWachtwoord = randomBytes(24).toString("hex");
const stateOf = (dir) => path.join(work, "state", path.basename(dir));

function prepare(dir) {
  for (const part of ["functions", "server", "src", "migrations", "wrangler.toml"])
    cpSync(path.join(repo, part), path.join(dir, part), { recursive: true });
  for (const file of ["inschrijving/api.ts", "inschrijving/evenementen.ts", "inschrijving/periode.ts", "inschrijving/bevestigingsmail.ts", "gps/api.ts", "bezoek/paginas.ts", "content/event.ts", "evenement/fase.ts", "fotos/regels.ts"]) {
    mkdirSync(path.dirname(path.join(dir, "src", file)), { recursive: true });
    cpSync(path.join(repo, "src", file), path.join(dir, "src", file));
  }
  mkdirSync(path.join(dir, "_site"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", stateOf(dir)], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

async function start(dir, { r2 }) {
  const args = ["pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", stateOf(dir), "--show-interactive-dev-session=false", "--log-level", "warn", "--binding", `ADMIN_PASSWORD=${beheerWachtwoord}`];
  if (r2) args.push("--r2", "MEDIA");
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
  // Zonder ruwe verzoekkoppen: alleen het einde van de wrangler-uitvoer.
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
async function upload(url, fields, { origin = BASE, header = true } = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields))
    if (value instanceof Uint8Array) form.append(key, new Blob([value]), key);
    else form.append(key, String(value));
  const res = await fetch(BASE + url, {
    method: "POST",
    headers: { Origin: origin, ...(header ? { "X-Oosthoek-Upload": "1" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: form,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}
async function file(url) {
  const res = await fetch(BASE + url, { headers: cookie && url.startsWith("/api/beheer") ? { Cookie: cookie } : {} });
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

// Synthetische bestanden: de juiste magische bytes met willekeurige inhoud (de server decodeert niets).
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const fake = (head, size = 2048) => new Uint8Array([...head, ...randomBytes(size)]);
const webp = () => fake([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBPVP8 ")]);
const jpeg = () => fake([0xff, 0xd8, 0xff, 0xe0]);
const pdf = () => fake(ascii("%PDF-1.4\n"));
const hash = () => createHash("sha256").update(randomBytes(32)).digest("hex");
const photoFields = (h = hash()) => ({ groot: webp(), klein: webp(), hash: h, naam: "IMG_0001.HEIC", breedte: 2560, hoogte: 1707, kbreedte: 640, khoogte: 427 });

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

const dir = path.join(work, "site");
const without = path.join(work, "zonder-r2");
let child;
try {
  prepare(dir);
  child = await start(dir, { r2: true });

  await step("zonder aanmelding: 401 (lezen en uploaden)", async () => {
    assert.equal((await call("GET", "/api/beheer/media")).status, 401);
    assert.equal((await upload("/api/beheer/media/albums/2026/fotos", photoFields())).status, 401);
    assert.equal((await call("GET", "/api/beheer/media/telling")).status, 401);
  });
  await login();

  await step("upload zonder eigen kop of van een ander domein: 403", async () => {
    assert.equal((await upload("/api/beheer/media/albums/2026/fotos", photoFields(), { header: false })).status, 403);
    assert.equal((await upload("/api/beheer/media/albums/2026/fotos", photoFields(), { origin: "https://example.org" })).status, 403);
  });

  await step("verkeerd bestandstype geweigerd (GIF, HTML met fotonaam, pdf als foto)", async () => {
    for (const bad of [fake(ascii("GIF89a")), new TextEncoder().encode("<html><script>alert(1)</script></html>"), pdf()]) {
      const res = await upload("/api/beheer/media/albums/2026/fotos", { ...photoFields(), groot: bad });
      assert.equal(res.status, 400, JSON.stringify(res.data));
      assert.match(res.data.message, /bestandstype/);
    }
  });

  let photo;
  const firstHash = hash();
  const fields = photoFields(firstHash);
  await step("upload is standaard niet publiek; dubbele upload herkend", async () => {
    const res = await upload("/api/beheer/media/albums/2026/fotos", fields);
    assert.equal(res.status, 201, JSON.stringify(res.data));
    photo = res.data;
    assert.equal(photo.published, false);
    assert.equal((await upload("/api/beheer/media/albums/2026/fotos", photoFields(firstHash))).status, 409);
    const album = await call("GET", "/api/media/fotos?jaar=2026");
    assert.equal(album.status, 200);
    assert.deepEqual(album.data.photos, []);
    assert.equal((await file(`/api/media/fotos/${photo.id}/groot`)).status, 404);
    // De beheerder ziet ze wel.
    const own = await file(photo.src);
    assert.equal(own.status, 200);
    assert.deepEqual(own.bytes, fields.groot);
  });

  await step("pas zichtbaar als foto én album gepubliceerd zijn", async () => {
    assert.equal((await call("PATCH", `/api/beheer/media/fotos/${photo.id}`, { published: true, caption: "Sint zwaait" })).status, 200);
    assert.equal((await file(`/api/media/fotos/${photo.id}/groot`)).status, 404);
    const album = await call("PATCH", "/api/beheer/media/albums/2026", { published: true });
    assert.equal(album.status, 200);
    const pub = await call("GET", "/api/media/fotos?jaar=2026");
    assert.deepEqual(pub.data.years, [2026]);
    assert.equal(pub.data.photos.length, 1);
    assert.equal(pub.data.photos[0].caption, "Sint zwaait");
    const big = await file(pub.data.photos[0].src);
    assert.equal(big.status, 200);
    assert.equal(big.type, "image/webp");
    assert.equal(big.cache, "private, max-age=300");
    assert.deepEqual(big.bytes, fields.groot);
    assert.equal((await file(pub.data.photos[0].thumb)).status, 200);
    const count = await call("GET", "/api/beheer/media/telling");
    assert.deepEqual([count.data.storage, count.data.year, count.data.visible, count.data.total], [true, 2026, 1, 1]);
  });

  await step("verbergen of album offline: meteen 404", async () => {
    await call("PATCH", `/api/beheer/media/fotos/${photo.id}`, { published: false });
    assert.equal((await file(`/api/media/fotos/${photo.id}/groot`)).status, 404);
    assert.deepEqual((await call("GET", "/api/media/fotos?jaar=2026")).data.photos, []);
    await call("PATCH", `/api/beheer/media/fotos/${photo.id}`, { published: true });
    assert.equal((await file(`/api/media/fotos/${photo.id}/klein`)).status, 200);
    await call("PATCH", "/api/beheer/media/albums/2026", { published: false });
    assert.equal((await file(`/api/media/fotos/${photo.id}/klein`)).status, 404);
  });

  await step("selectie verwijderen: weg uit database en opslag", async () => {
    const second = await upload("/api/beheer/media/albums/2026/fotos", photoFields());
    assert.equal(second.status, 201);
    let res = await call("PATCH", "/api/beheer/media/albums/2026", { order: [second.data.id], coverId: second.data.id });
    assert.deepEqual(res.data.photos.map((p) => p.id), [second.data.id, photo.id]);
    assert.equal(res.data.coverId, second.data.id);
    assert.equal((await call("POST", "/api/beheer/media/fotos/acties", { ids: [photo.id, second.data.id], action: "verwijderen" })).status, 400);
    res = await call("POST", "/api/beheer/media/fotos/acties", { ids: [photo.id, second.data.id], action: "verwijderen", confirm: "VERWIJDEREN" });
    assert.equal(res.status, 200);
    assert.equal((await file(photo.src)).status, 404);
    res = await call("GET", "/api/beheer/media/albums/2026");
    assert.deepEqual([res.data.photos.length, res.data.coverId], [0, null]);
  });

  await step("kleurplaat: verborgen na upload, publiceren vervangt de vorige, historiek blijft", async () => {
    let site = await call("GET", "/api/media/site");
    assert.deepEqual(site.data, { year: 2026, colouring: null, hero: null, farewell: null });
    const original = pdf();
    const first = await upload("/api/beheer/media/kleurplaten", { jaar: 2026, naam: "kleurplaat.pdf", origineel: original, voorbeeld: webp(), breedte: 990, hoogte: 1400 });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(first.data.published, false);
    assert.equal((await call("GET", "/api/media/site")).data.colouring, null);
    // Een afbeelding als origineel vraagt een A4-pdf.
    assert.equal((await upload("/api/beheer/media/kleurplaten", { jaar: 2026, origineel: jpeg(), voorbeeld: webp(), breedte: 990, hoogte: 1400 })).status, 400);
    const second = await upload("/api/beheer/media/kleurplaten", { jaar: 2026, origineel: jpeg(), a4: pdf(), voorbeeld: webp(), breedte: 990, hoogte: 1400 });
    assert.equal(second.status, 201);
    assert.equal((await call("PATCH", `/api/beheer/media/kleurplaten/${first.data.id}`, { published: true, text: "Kleur mee!", startsOn: "2026-11-01", endsOn: "2026-11-27" })).status, 200);
    site = await call("GET", "/api/media/site");
    assert.equal(site.data.colouring.text, "Kleur mee!");
    assert.match(site.data.colouring.download, /\?v=[0-9a-f]{16}$/);
    const download = await file(site.data.colouring.download);
    assert.equal(download.status, 200);
    assert.equal(download.type, "application/pdf");
    assert.deepEqual(download.bytes, original);
    assert.equal((await call("PATCH", `/api/beheer/media/kleurplaten/${second.data.id}`, { published: true })).status, 200);
    const overview = await call("GET", "/api/beheer/media");
    assert.deepEqual(overview.data.colourings.map((c) => [c.id, c.published]), [[second.data.id, true], [first.data.id, false]]);
    assert.notEqual((await call("GET", "/api/media/site")).data.colouring.download, site.data.colouring.download);
    assert.equal((await file(site.data.colouring.download)).status, 404);
    assert.equal((await call("DELETE", `/api/beheer/media/kleurplaten/${second.data.id}`, {})).status, 409);
    assert.equal((await call("PATCH", `/api/beheer/media/kleurplaten/${first.data.id}`, { startsOn: "2026-11-27", endsOn: "2026-11-01" })).status, 400);
  });

  await step("afbeelding per jaar: vervangen en terug naar de vaste", async () => {
    const res = await upload("/api/beheer/media/beelden/2026/hero", { bestand: webp(), breedte: 2400, hoogte: 1144 });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const site = await call("GET", "/api/media/site");
    assert.equal(site.data.hero.width, 2400);
    assert.equal((await file(site.data.hero.src)).status, 200);
    assert.equal(site.data.farewell, null);
    assert.equal((await call("DELETE", "/api/beheer/media/beelden/2026/hero", {})).status, 200);
    assert.equal((await call("GET", "/api/media/site")).data.hero, null);
    assert.equal((await file(site.data.hero.src)).status, 404);
  });
  stop(child);
  child = undefined;

  prepare(without);
  child = await start(without, { r2: false });
  await step("zonder MEDIA-binding: beheer 503 met uitleg, publieke site gewoon", async () => {
    await login();
    const res = await call("GET", "/api/beheer/media");
    assert.equal(res.status, 503);
    assert.match(res.data.message, /Foto-opslag nog niet geactiveerd/);
    assert.equal((await upload("/api/beheer/media/albums/2026/fotos", photoFields())).status, 503);
    const count = await call("GET", "/api/beheer/media/telling");
    assert.deepEqual([count.status, count.data.storage, count.data.visible], [200, false, 0]);
    assert.deepEqual((await call("GET", "/api/media/site")).data, { year: 2026, colouring: null, hero: null, farewell: null });
    assert.deepEqual((await call("GET", "/api/media/fotos?jaar=2026")).data, { years: [], year: 2026, cover: null, photos: [] });
    assert.equal((await file("/api/media/fotos/1/groot")).status, 404);
    assert.equal((await call("GET", "/api/evenement")).status, 200);
    assert.equal((await file("/")).status, 200);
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

// Kleurplaten en afbeeldingen per jaar lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van wrangler
// (wrangler pages dev --kv MEDIA, tijdelijke map). Synthetische bestanden en willekeurige testgeheimen. Daarna dezelfde
// site zonder MEDIA-binding (zoals productie zolang de opslag niet is aangemaakt). Gebruik: npm run test:media.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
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
  mkdirSync(path.join(dir, "_site"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "migrations", "apply", "oosthoek-inschrijvingen", "--local", "--persist-to", stateOf(dir)], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `migraties mislukt:\n${run.stdout}\n${run.stderr}`);
}

// wrangler.toml zonder het blok [[kv_namespaces]] (binding MEDIA); faalt luid als het blok niet gevonden wordt.
function withoutKv(toml) {
  const out = toml.replace(/\[\[kv_namespaces\]\]\nbinding = "MEDIA"\nid = "[^"]*"\n/, "");
  assert.notEqual(out, toml, "MEDIA-blok niet gevonden in wrangler.toml");
  return out;
}

async function start(dir, { kv }) {
  const args = ["pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", stateOf(dir), "--show-interactive-dev-session=false", "--log-level", "warn", "--binding", `ADMIN_PASSWORD=${beheerWachtwoord}`];
  if (kv) args.push("--kv", "MEDIA");
  // Sinds 29-11-2026 staat de MEDIA-binding in wrangler.toml; "zonder opslag" haalt ze uit de kopie van dit testgeval.
  else writeFileSync(path.join(dir, "wrangler.toml"), withoutKv(readFileSync(path.join(dir, "wrangler.toml"), "utf8")));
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
// Een upload is een bestand als ruwe bytes. De server kijkt zelf naar de eerste bytes, niet naar de opgegeven soort.
async function upload(url, bytes, { origin = BASE, header = true, type = "application/octet-stream" } = {}) {
  const res = await fetch(BASE + url, {
    method: "POST",
    headers: { "Content-Type": type, Origin: origin, ...(header ? { "X-Oosthoek-Upload": "1" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: bytes,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}
// Een upload zonder Content-Length (chunked), zoals een stroom zonder bekende grootte: de server moet die weigeren (411).
function chunkedUpload(url, bytes) {
  return new Promise((resolve, reject) => {
    const req = request(
      BASE + url,
      { method: "POST", headers: { "Transfer-Encoding": "chunked", "Content-Type": "image/webp", Origin: BASE, "X-Oosthoek-Upload": "1", Cookie: cookie } },
      (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode, data: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    req.write(bytes.subarray(0, 1024));
    req.end(bytes.subarray(1024));
  });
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

const media = "/api/beheer/media";
const imageUrl = (year, slot, size = "breedte=2400&hoogte=1144") => `${media}/beelden/${year}/${slot}?${size}`;
// Een kleurplaat zoals het beheer ze uploadt: de bestanden één voor één onder een upload-id, dan één JSON-aanvraag.
async function colouring(year, { original, a4, preview = webp(), name = "kleurplaat.pdf", skip } = {}) {
  const id = randomUUID();
  for (const [part, bytes] of [["origineel", original], ["a4", a4], ["voorbeeld", preview]]) {
    if (!bytes || part === skip) continue;
    const res = await upload(`${media}/kleurplaten/delen/${id}/${part}?jaar=${year}`, bytes);
    assert.equal(res.status, 201, JSON.stringify(res.data));
  }
  const res = await call("POST", `${media}/kleurplaten`, { jaar: year, id, naam: name, breedte: 990, hoogte: 1400 });
  return { id, ...res };
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

const dir = path.join(work, "site");
const without = path.join(work, "zonder-opslag");
let child;
try {
  prepare(dir);
  child = await start(dir, { kv: true });

  await step("zonder aanmelding: 401 (lezen en uploaden)", async () => {
    assert.equal((await call("GET", media)).status, 401);
    assert.equal((await upload(imageUrl(2026, "hero"), webp())).status, 401);
    assert.equal((await upload(`${media}/kleurplaten/delen/${randomUUID()}/origineel?jaar=2026`, pdf())).status, 401);
  });
  await login();

  await step("upload zonder eigen kop of van een ander domein: 403", async () => {
    assert.equal((await upload(imageUrl(2026, "hero"), webp(), { header: false })).status, 403);
    assert.equal((await upload(imageUrl(2026, "hero"), webp(), { origin: "https://example.org" })).status, 403);
    // Een gewone formulierpost (geen JSON, geen eigen kop) komt er ook niet door.
    assert.equal((await upload(imageUrl(2026, "hero"), "a=b", { header: false, type: "application/x-www-form-urlencoded" })).status, 403);
  });

  await step("upload zonder Content-Length: 411 (en niets opgeslagen)", async () => {
    const res = await chunkedUpload(imageUrl(2026, "hero"), webp());
    assert.equal(res.status, 411, JSON.stringify(res.data));
    assert.match(res.data.message, /grootte/);
    const part = await chunkedUpload(`${media}/kleurplaten/delen/${randomUUID()}/origineel?jaar=2026`, pdf());
    assert.equal(part.status, 411);
    assert.deepEqual((await call("GET", media)).data.images, []);
  });

  await step("verkeerd bestandstype of te groot geweigerd (GIF, HTML, pdf als afbeelding, jpeg als A4)", async () => {
    for (const bad of [fake(ascii("GIF89a")), new TextEncoder().encode("<html><script>alert(1)</script></html>"), pdf()]) {
      const res = await upload(imageUrl(2026, "hero"), bad);
      assert.equal(res.status, 400, JSON.stringify(res.data));
      assert.match(res.data.message, /bestandstype/);
    }
    assert.equal((await upload(`${media}/kleurplaten/delen/${randomUUID()}/a4?jaar=2026`, jpeg())).status, 400);
    assert.equal((await upload(imageUrl(2026, "hero"), new Uint8Array(0))).status, 400);
    const big = await upload(imageUrl(2026, "hero"), fake([0xff, 0xd8, 0xff, 0xe0], 10 * 1024 * 1024));
    assert.equal(big.status, 413);
    assert.equal((await upload(imageUrl(2026, "hero", "breedte=0&hoogte=10"), webp())).status, 400);
    assert.equal((await upload(`${media}/kleurplaten/delen/geen-uuid/origineel?jaar=2026`, pdf())).status, 404);
  });

  await step("het fotoalbum bestaat niet meer", async () => {
    for (const url of ["/api/media/fotos", "/api/media/fotos/1/groot", "/api/media/fotos?jaar=2026"]) assert.equal((await file(url)).status, 404);
    assert.equal((await call("GET", `${media}/albums/2026`)).status, 404);
    assert.equal((await call("GET", `${media}/telling`)).status, 404);
    assert.equal((await upload(`${media}/albums/2026/fotos`, webp())).status, 404);
  });

  let first;
  let second;
  await step("kleurplaat: verborgen na upload, publiceren vervangt de vorige, historiek blijft", async () => {
    let site = await call("GET", "/api/media/site");
    assert.deepEqual(site.data, { year: 2026, colouring: null, hero: null, farewell: null });
    const original = pdf();
    first = await colouring(2026, { original });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(first.data.published, false);
    assert.equal(first.data.originalType, "application/pdf");
    assert.equal((await call("GET", "/api/media/site")).data.colouring, null);
    // Een afbeelding als origineel vraagt een A4-pdf.
    const missing = await colouring(2026, { original: jpeg(), name: "kleurplaat.jpg" });
    assert.equal(missing.status, 400);
    assert.match(missing.data.message, /A4/);
    second = await colouring(2026, { original: jpeg(), a4: pdf(), name: "kleurplaat.jpg" });
    assert.equal(second.status, 201, JSON.stringify(second.data));
    // Zonder voorvertoning of dezelfde upload twee keer: geen kleurplaat.
    assert.equal((await colouring(2026, { original: pdf(), skip: "voorbeeld" })).status, 400);
    const again = await call("POST", `${media}/kleurplaten`, { jaar: 2026, id: second.id, breedte: 990, hoogte: 1400 });
    assert.equal(again.status, 409);
    // De beheerder krijgt het origineel ongewijzigd terug, de A4-pdf en de voorvertoning ook.
    const own = await file(second.data.original);
    assert.equal(own.status, 200);
    assert.equal(own.type, "image/jpeg");
    assert.equal((await file(second.data.a4)).type, "application/pdf");
    assert.equal((await file(second.data.preview.src)).status, 200);

    assert.equal((await call("PATCH", `${media}/kleurplaten/${first.data.id}`, { published: true, text: "Kleur mee!", startsOn: "2026-11-01", endsOn: "2026-11-27" })).status, 200);
    site = await call("GET", "/api/media/site");
    assert.equal(site.data.colouring.text, "Kleur mee!");
    assert.equal(site.data.colouring.startsOn, "2026-11-01");
    assert.match(site.data.colouring.download, /\?v=[0-9a-f]{16}$/);
    const download = await file(site.data.colouring.download);
    assert.equal(download.status, 200);
    assert.equal(download.type, "application/pdf");
    assert.equal(download.cache, "private, max-age=300");
    assert.deepEqual(download.bytes, original);
    assert.equal((await file(site.data.colouring.preview.src)).status, 200);
    assert.equal((await call("PATCH", `${media}/kleurplaten/${second.data.id}`, { published: true })).status, 200);
    const overview = await call("GET", media);
    assert.equal(overview.data.activeYear, 2026);
    assert.deepEqual(overview.data.colourings.map((c) => [c.id, c.published]), [[second.data.id, true], [first.data.id, false]]);
    assert.notEqual((await call("GET", "/api/media/site")).data.colouring.download, site.data.colouring.download);
    assert.equal((await file(site.data.colouring.download)).status, 404);
    assert.equal((await call("DELETE", `${media}/kleurplaten/${second.data.id}`, {})).status, 409);
    assert.equal((await call("PATCH", `${media}/kleurplaten/${first.data.id}`, { startsOn: "2026-11-27", endsOn: "2026-11-01" })).status, 400);
  });

  await step("een afgebroken upload ruimt op; een bestaande kleurplaat blijft staan", async () => {
    const id = randomUUID();
    assert.equal((await upload(`${media}/kleurplaten/delen/${id}/origineel?jaar=2026`, pdf())).status, 201);
    assert.equal((await call("DELETE", `${media}/kleurplaten/delen/${id}?jaar=2026`, {})).status, 200);
    assert.equal((await call("POST", `${media}/kleurplaten`, { jaar: 2026, id, breedte: 990, hoogte: 1400 })).status, 400);
    // De delen van een kleurplaat die al bestaat gaan er niet mee weg.
    assert.equal((await call("DELETE", `${media}/kleurplaten/delen/${second.id}?jaar=2026`, {})).status, 409);
    assert.equal((await file(second.data.original)).status, 200);
    // Een verborgen kleurplaat verwijderen: weg uit de database en de opslag.
    assert.equal((await call("DELETE", `${media}/kleurplaten/${first.data.id}`, {})).status, 200);
    assert.equal((await file(first.data.original)).status, 404);
    assert.equal((await call("GET", media)).data.colourings.length, 1);
  });

  await step("jaarafbeelding: vervangen en terug naar de vaste", async () => {
    const res = await upload(imageUrl(2026, "hero"), webp());
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const site = await call("GET", "/api/media/site");
    assert.equal(site.data.hero.width, 2400);
    assert.equal((await file(site.data.hero.src)).status, 200);
    assert.equal(site.data.farewell, null);
    const next = await upload(imageUrl(2026, "hero", "breedte=2000&hoogte=952"), jpeg());
    assert.equal(next.status, 201);
    const replaced = await call("GET", "/api/media/site");
    assert.equal(replaced.data.hero.width, 2000);
    assert.notEqual(replaced.data.hero.src, site.data.hero.src, "een nieuwe versie heeft een nieuw adres");
    assert.equal((await file(replaced.data.hero.src)).type, "image/jpeg");
    assert.equal((await call("DELETE", `${media}/beelden/2026/hero`, {})).status, 200);
    assert.equal((await call("GET", "/api/media/site")).data.hero, null);
    assert.equal((await file(replaced.data.hero.src)).status, 404);
  });

  await step("een conceptjaar is niet openbaar: ook niet met een gepubliceerde kleurplaat of eigen beelden", async () => {
    // 2027 is in de testdatabase een concept (migratie 0013). Alles wordt gepubliceerd; toch blijft het verborgen.
    const concept = await colouring(2027, { original: pdf() });
    assert.equal(concept.status, 201, JSON.stringify(concept.data));
    assert.equal((await call("PATCH", `${media}/kleurplaten/${concept.data.id}`, { published: true })).status, 200);
    for (const slot of ["hero", "bedankt"]) assert.equal((await upload(imageUrl(2027, slot), webp())).status, 201);
    const site = await call("GET", "/api/media/site?jaar=2027");
    assert.deepEqual(site.data, { year: 2027, colouring: null, hero: null, farewell: null });
    for (const part of ["a4", "voorbeeld"]) assert.equal((await file(`/api/media/kleurplaat/${concept.data.id}/${part}`)).status, 404);
    for (const slot of ["hero", "bedankt"]) assert.equal((await file(`/api/media/beeld/2027/${slot}`)).status, 404);
    // De beheerder ziet ze wel, en de website van het actieve jaar blijft onaangeroerd.
    const own = await call("GET", media);
    assert.equal(own.data.colourings.filter((c) => c.year === 2027 && c.published).length, 1);
    assert.equal((await file(concept.data.preview.src)).status, 200);
    assert.equal((await file(`${media}/beelden/2027/hero`)).status, 200);
    assert.equal((await call("GET", "/api/media/site")).data.hero, null);
    assert.equal((await call("GET", "/api/media/site")).data.colouring.year, 2026);
  });
  stop(child);
  child = undefined;

  prepare(without);
  child = await start(without, { kv: false });
  await step("zonder MEDIA-binding: beheer 503 met uitleg, publieke site gewoon", async () => {
    await login();
    const res = await call("GET", media);
    assert.equal(res.status, 503);
    assert.match(res.data.message, /opslag nog niet ingesteld/);
    assert.doesNotMatch(res.data.message, /R2/);
    assert.equal((await upload(imageUrl(2026, "hero"), webp())).status, 503);
    assert.equal((await upload(`${media}/kleurplaten/delen/${randomUUID()}/origineel?jaar=2026`, pdf())).status, 503);
    assert.deepEqual((await call("GET", "/api/media/site")).data, { year: 2026, colouring: null, hero: null, farewell: null });
    assert.equal((await file("/api/media/kleurplaat/1/a4")).status, 404);
    assert.equal((await file("/api/media/beeld/2026/hero")).status, 404);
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

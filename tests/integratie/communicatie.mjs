// Evenementencommunicatie lokaal via de echte Pages Functions + D1 + de lokale KV-nabootsing van wrangler
// (wrangler pages dev --kv MEDIA, tijdelijke map). Synthetische inschrijvingen en willekeurige testgeheimen; het Apps
// Script wordt hier nagebootst (ophalen, afbeeldingen halen, terugmelden): er wordt NIETS echt verstuurd.
// De echte groepsfoto (Originelen/sinterklaas-2026.jpg) gaat als lokale kopie door de upload-API.
// Bouwt ook één echte MIME-controle: een .eml met de opbouw die MailApp maakt, nagekeken met Python `email`.
// Gebruik: npm run test:communicatie.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBrusselsInput } from "../../src/inschrijving/periode.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wranglerBin = path.join(repo, "node_modules/wrangler/bin/wrangler.js");
const wranglerEnv = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const work = mkdtempSync(path.join(tmpdir(), "oosthoek-communicatie-"));
const PORT = 8851;
const BASE = `http://127.0.0.1:${PORT}`;
const EVENT = "sinterklaas-2026";
const beheerWachtwoord = randomBytes(24).toString("hex");
const mailSleutel = randomBytes(24).toString("hex");
const stateOf = (dir) => path.join(work, "state", path.basename(dir));
// De echte groepsfoto van 28 november 2026 (lokaal, niet in git); de test werkt op een kopie in de tijdelijke map.
const PHOTO = path.resolve(repo, "../../../Originelen/sinterklaas-2026.jpg");
const EML = path.join(tmpdir(), "oosthoek-communicatie-mime-controle.eml");

function sql(dir, command) {
  const run = spawnSync(process.execPath, [wranglerBin, "d1", "execute", "oosthoek-inschrijvingen", "--local", "--persist-to", stateOf(dir), "--json", "--command", command], {
    cwd: dir,
    env: wranglerEnv,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `query mislukt:\n${run.stdout}\n${run.stderr}`);
  return JSON.parse(run.stdout)[0].results;
}

function prepare(dir) {
  for (const part of ["functions", "server", "src", "migrations", "wrangler.toml"]) cpSync(path.join(repo, part), path.join(dir, part), { recursive: true });
  mkdirSync(path.join(dir, "_site/sinterklaas/email"), { recursive: true });
  writeFileSync(path.join(dir, "_site/index.html"), "<!doctype html><title>test</title>");
  // Het logo staat online op /sinterklaas/email/ (public/email); het script haalt het daar openbaar op.
  copyFileSync(path.join(repo, "public/email/oosthoek-logo-mail.png"), path.join(dir, "_site/sinterklaas/email/oosthoek-logo-mail.png"));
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
  const args = ["pages", "dev", "_site", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", stateOf(dir), "--show-interactive-dev-session=false", "--log-level", "warn",
    "--binding", `ADMIN_PASSWORD=${beheerWachtwoord}`, "--binding", `MAIL_API_TOKEN=${mailSleutel}`];
  if (kv) args.push("--kv", "MEDIA");
  // Sinds 29-11-2026 staat de MEDIA-binding in wrangler.toml; "zonder KV" haalt ze uit de kopie van dit testgeval.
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
  throw new Error(`wrangler startte niet:\n${output.slice(-2000)}`);
}

function stop(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

let cookie = "";
async function call(method, url, body, { withCookie = true } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json", Origin: BASE } : {}),
      ...(cookie && withCookie ? { Cookie: cookie } : {}),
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
const admin = (method, url, body) => call(method, `/api/beheer/communicatie${url}`, body);
async function login() {
  const res = await fetch(`${BASE}/api/beheer/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ password: beheerWachtwoord }),
  });
  assert.equal(res.status, 204);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}
async function upload(id, original, mail, meta, { header = true, origin = BASE, chunked = false } = {}) {
  const query = new URLSearchParams({ origineel: String(original.byteLength), breedte: String(meta.width), hoogte: String(meta.height), hash: meta.hash, naam: meta.name });
  const bytes = new Uint8Array([...original, ...mail]);
  const body = chunked
    ? new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      })
    : bytes;
  const res = await fetch(`${BASE}/api/beheer/communicatie/nieuwsbrieven/${id}/afbeeldingen?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", Origin: origin, ...(header ? { "X-Oosthoek-Upload": "1" } : {}), Cookie: cookie },
    body,
    ...(chunked ? { duplex: "half" } : {}),
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}
async function bytesOf(url, headers = {}) {
  const res = await fetch(BASE + url, { headers });
  return { status: res.status, type: res.headers.get("content-type"), bytes: new Uint8Array(await res.arrayBuffer()) };
}

// ---------- Nagebootst Apps Script ----------
const bearer = { Authorization: `Bearer ${mailSleutel}`, "Content-Type": "application/json" };
async function script(pathName, body, headers = bearer) {
  const res = await fetch(BASE + pathName, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const claim = async (max = 50) => {
  const res = await script("/api/mail/nieuwsbrief/wachtrij", { max });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.jobs;
};
const report = async (results) => {
  const res = await script("/api/mail/nieuwsbrief/resultaat", { results });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.updated;
};
const ok = (job) => ({ recipientId: job.recipientId, generation: job.generation, ok: true, at: new Date().toISOString() });

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
}

// Synthetische inschrijvingen: één ouder met drie inschrijvingen (andere schrijfwijze), een ongeldig adres, een
// geannuleerde inschrijving, en adressen om uit te sluiten of af te melden. Alleen @example.org.
const at = "2026-11-12T10:00:00.000Z";
const reg = (id, email, status = "active") =>
  `INSERT INTO registrations (id, event_id, submission_id, seq, reference, parent_name, email, status, created_at, updated_at)
   VALUES (${id}, '${EVENT}', 'sub-${id}', ${id}, 'SINT26-${String(id).padStart(4, "0")}', 'Testouder ${id}', '${email}', '${status}', '${at}', '${at}');`;
const seed = [
  `INSERT INTO events (id, capacity, capacity_limited, status, registration_opens_at, registration_closes_at, next_seq)
   VALUES ('${EVENT}', 0, 0, 'closed', '2026-11-09T23:00:00.000Z', '2026-11-27T23:00:00.000Z', 10);`,
  reg(1, "Ouder.Een@Example.org"),
  reg(2, " ouder.een@example.org "),
  reg(3, "OUDER.EEN@example.org"),
  reg(4, "twee@example.org"),
  reg(5, "drie@example.org"),
  reg(6, "ongeldig-adres"),
  reg(7, "geannuleerd@example.org", "cancelled"),
  reg(8, "afgemeld@example.org"),
  reg(9, "vier@example.org"),
].join("\n");

const dir = path.join(work, "site");
const without = path.join(work, "zonder-kv");
let child;
try {
  assert.ok(existsSync(PHOTO), `de groepsfoto ontbreekt: ${PHOTO}`);
  const photoCopy = path.join(work, "sinterklaas-2026.jpg");
  copyFileSync(PHOTO, photoCopy);
  const original = new Uint8Array(readFileSync(photoCopy));
  // E-mailversie zoals de browser ze maakt (lange zijde 1200 px, JPEG 0,85, zonder EXIF): hier met Python/Pillow.
  const mailCopy = path.join(work, "sinterklaas-2026-mail.jpg");
  const pil = spawnSync("py", ["-I", "-c", "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGB')\nim.thumbnail((1200,1200))\nim.save(sys.argv[2],'JPEG',quality=85)\nprint(im.size[0],im.size[1])", photoCopy, mailCopy], { encoding: "utf8" });
  assert.equal(pil.status, 0, `e-mailversie maken mislukt: ${pil.stderr}`);
  const [mailWidth, mailHeight] = pil.stdout.trim().split(" ").map(Number);
  const mailVersion = new Uint8Array(readFileSync(mailCopy));
  const meta = { width: mailWidth, height: mailHeight, hash: createHash("sha256").update(original).digest("hex"), name: "sinterklaas-2026.jpg" };

  prepare(dir);
  sql(dir, seed);
  child = await start(dir, { kv: true });

  let nb;
  await step("zonder aanmelding 401; met aanmelding staat het concept Bedankmail Sinterklaas 2026 klaar", async () => {
    assert.equal((await admin("GET", `/nieuwsbrieven?evenement=${EVENT}`)).status, 401);
    await login();
    const events = await admin("GET", "/evenementen");
    assert.equal(events.status, 200);
    assert.ok(events.data.some((e) => e.id === EVENT && e.newsletters === 1 && e.closing === "2026-11-28T20:00"));
    const list = await admin("GET", `/nieuwsbrieven?evenement=${EVENT}`);
    assert.deepEqual(list.data.map((n) => [n.name, n.kind, n.status, n.year]), [["Bedankmail Sinterklaas 2026", "bedankmail", "concept", 2026]]);
    const detail = await admin("GET", `/nieuwsbrieven/${list.data[0].id}`);
    nb = detail.data;
    assert.equal(nb.content.subject, "Bedankt voor de fantastische Sinterklaasdag in Oosthoek!");
    assert.deepEqual(nb.content.images, []);
    assert.equal(nb.storage, true);
    assert.equal(nb.approvalValid, false);
  });

  let image;
  await step("upload van de echte groepsfoto + e-mailversie (ruwe bytes; herkomst, type en lengte gecontroleerd)", async () => {
    assert.equal((await upload(nb.id, original, mailVersion, meta, { header: false })).status, 403);
    assert.equal((await upload(nb.id, original, mailVersion, meta, { origin: "https://example.org" })).status, 403);
    assert.equal((await upload(nb.id, original, mailVersion, meta, { chunked: true })).status, 411);
    const gif = new Uint8Array([...Buffer.from("GIF89a"), ...randomBytes(64)]);
    assert.equal((await upload(nb.id, gif, mailVersion, meta)).status, 400);
    const res = await upload(nb.id, original, mailVersion, meta);
    assert.equal(res.status, 201, JSON.stringify(res.data));
    image = res.data;
    assert.deepEqual([image.width, image.height, image.type, image.bytes, image.originalBytes, image.originalType], [mailWidth, mailHeight, "image/jpeg", mailVersion.byteLength, original.byteLength, "image/jpeg"]);
    // Origineel ongewijzigd bewaard, e-mailversie apart; alleen met beheersessie.
    assert.deepEqual((await bytesOf(`/api/beheer/communicatie/afbeeldingen/${image.id}/origineel`, { Cookie: cookie })).bytes, original);
    assert.deepEqual((await bytesOf(image.src, { Cookie: cookie })).bytes, mailVersion);
    assert.equal((await bytesOf(image.src)).status, 401);
    const saved = await admin("PATCH", `/nieuwsbrieven/${nb.id}`, {
      version: nb.version,
      content: { ...nb.content, images: [{ id: image.id, caption: "Sinterklaas en zijn Pieten in Oosthoek, 28 november 2026", alt: "Groepsfoto van Sinterklaas en de Pieten" }] },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.version, nb.version + 1);
    assert.ok(saved.data.images[image.id]);
    assert.ok(saved.data.messageBytes < 1.5 * 1024 * 1024, String(saved.data.messageBytes));
    // Een oudere versie opslaan (gelijktijdige wijziging): 409, niets overschreven.
    assert.equal((await admin("PATCH", `/nieuwsbrieven/${nb.id}`, { version: nb.version, content: nb.content })).status, 409);
    nb = saved.data;
  });

  await step("testadressen instelbaar (alleen geldige, hoogstens 3); afmeldlijst", async () => {
    assert.deepEqual((await admin("GET", "/instellingen")).data.testRecipients, ["gert.vg1984@gmail.com"]);
    assert.equal((await admin("PATCH", "/instellingen", { testRecipients: ["a@example.org", "b@example.org", "c@example.org", "d@example.org"] })).status, 400);
    assert.equal((await admin("PATCH", "/instellingen", { testRecipients: ["geen adres"] })).status, 400);
    const set = await admin("PATCH", "/instellingen", { testRecipients: [" Test@Example.org "] });
    assert.deepEqual(set.data.testRecipients, ["test@example.org"]);
    const off = await admin("PATCH", "/instellingen", { unsubscribe: "Afgemeld@Example.org" });
    assert.deepEqual(off.data.unsubscribes.map((u) => u.email), ["afgemeld@example.org"]);
  });

  let testJob;
  await step("testmail: eigen soort, alleen het testadres, onderwerp TEST –, telt niet als verzending", async () => {
    assert.equal((await admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version: nb.version, idempotencyKey: randomUUID() })).status, 409, "niet goedgekeurd");
    const res = await admin("POST", `/nieuwsbrieven/${nb.id}/test`, { version: nb.version });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.recipients, 1);
    assert.equal((await admin("POST", `/nieuwsbrieven/${nb.id}/test`, { version: nb.version })).status, 409, "één testmail tegelijk");
    const jobs = await claim();
    assert.equal(jobs.length, 1);
    testJob = jobs[0];
    assert.equal(testJob.to, "test@example.org");
    assert.equal(testJob.subject, "TEST – Bedankt voor de fantastische Sinterklaasdag in Oosthoek!");
    assert.equal(await report([ok(testJob)]), 1);
    const detail = await admin("GET", `/nieuwsbrieven/${nb.id}`);
    assert.equal(detail.data.status, "concept");
    assert.deepEqual(detail.data.sends.map((s) => [s.kind, s.counts.aanvaard, s.counts.total]), [["test", 1, 1]]);
    const recipients = await admin("GET", `/nieuwsbrieven/${nb.id}/ontvangers`);
    assert.equal(recipients.data.rows.some((r) => r.email === "test@example.org"), false);
  });

  await step("goedkeuren; een wijziging daarna maakt de goedkeuring ongeldig en verzenden wordt geweigerd", async () => {
    assert.equal((await admin("POST", `/nieuwsbrieven/${nb.id}/goedkeuren`, { version: nb.version - 1 })).status, 409);
    let res = await admin("POST", `/nieuwsbrieven/${nb.id}/goedkeuren`, { version: nb.version });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual([res.data.status, res.data.approvalValid, res.data.approval.version], ["goedgekeurd", true, nb.version]);
    // Automatisch opslaan van dezelfde inhoud laat de goedkeuring staan.
    res = await admin("PATCH", `/nieuwsbrieven/${nb.id}`, { version: nb.version, content: res.data.content });
    assert.deepEqual([res.data.version, res.data.approvalValid], [nb.version, true]);
    const changed = await admin("PATCH", `/nieuwsbrieven/${nb.id}`, { version: nb.version, content: { ...res.data.content, subtitle: "Gewijzigd na goedkeuring" } });
    assert.deepEqual([changed.data.status, changed.data.approvalValid, changed.data.version], ["concept", false, nb.version + 1]);
    for (const version of [nb.version, nb.version + 1]) {
      const refused = await admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version, idempotencyKey: randomUUID() });
      assert.equal(refused.status, 409, JSON.stringify(refused.data));
    }
    // Terug naar de oorspronkelijke tekst en opnieuw goedkeuren.
    const back = await admin("PATCH", `/nieuwsbrieven/${nb.id}`, { version: nb.version + 1, content: { ...changed.data.content, subtitle: nb.content.subtitle } });
    res = await admin("POST", `/nieuwsbrieven/${nb.id}/goedkeuren`, { version: back.data.version });
    assert.equal(res.data.approvalValid, true);
    nb = res.data;
  });

  await step("ontvangers: één ouder met drie inschrijvingen = 1, ongeldig, uitgesloten en afgemeld overgeslagen", async () => {
    const excluded = await admin("POST", `/nieuwsbrieven/${nb.id}/uitsluiten`, { email: "DRIE@example.org", excluded: true });
    assert.equal(excluded.status, 200);
    const r = (await admin("GET", `/nieuwsbrieven/${nb.id}/ontvangers`)).data;
    assert.deepEqual(
      [r.registrations, r.unique, r.sendable, r.merged, r.invalid, r.excluded, r.unsubscribed],
      [8, 6, 3, 2, 1, 1, 1],
    );
    assert.deepEqual(r.rows.find((x) => x.email === "ouder.een@example.org"), { email: "ouder.een@example.org", registrations: 3, state: "ok" });
    assert.equal(r.rows.some((x) => x.email.includes("geannuleerd")), false);
  });

  let send;
  await step("dubbelklik en gelijktijdige verzendacties: precies één definitieve actie", async () => {
    const key = randomUUID();
    const answers = await Promise.all([
      admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version: nb.version, idempotencyKey: key }),
      admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version: nb.version, idempotencyKey: key }),
      admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version: nb.version, idempotencyKey: randomUUID() }),
    ]);
    const okAnswers = answers.filter((a) => a.status === 200);
    assert.ok(okAnswers.length >= 1, JSON.stringify(answers.map((a) => a.data)));
    assert.equal(new Set(okAnswers.map((a) => a.data.sendId)).size, 1);
    assert.equal(okAnswers.filter((a) => a.data.created).length, 1);
    for (const a of answers.filter((a) => a.status !== 200)) assert.equal(a.status, 409, JSON.stringify(a.data));
    // Dezelfde klik nog eens: dezelfde actie, niets nieuws.
    const again = await admin("POST", `/nieuwsbrieven/${nb.id}/versturen`, { version: nb.version, idempotencyKey: key });
    assert.deepEqual([again.status, again.data.created], [200, false]);
    const history = (await admin("GET", `/nieuwsbrieven/${nb.id}/historiek`)).data;
    const finals = history.filter((s) => s.kind === "definitief");
    assert.equal(finals.length, 1);
    send = finals[0];
    assert.deepEqual([send.mode, send.counts.total, send.counts.wachtend, send.counts.overgeslagen], ["nu", 6, 3, 3]);
    assert.deepEqual(
      Object.fromEntries(send.recipients.map((x) => [x.email, x.status])),
      { "afgemeld@example.org": "overgeslagen", "drie@example.org": "overgeslagen", "ongeldig-adres": "overgeslagen", "ouder.een@example.org": "wachtend", "twee@example.org": "wachtend", "vier@example.org": "wachtend" },
    );
    assert.equal((await admin("GET", `/nieuwsbrieven/${nb.id}`)).data.status, "bezig");
    assert.equal((await admin("PATCH", `/nieuwsbrieven/${nb.id}`, { version: nb.version, content: nb.content })).status, 409, "verstuurde mail wijzigt niet meer");
  });

  let first;
  await step("nagebootst script: zonder geheim 403; claim geeft een job met cid-afbeeldingen die via het Bearer-endpoint op te halen zijn", async () => {
    assert.equal((await script("/api/mail/nieuwsbrief/wachtrij", { max: 1 }, { "Content-Type": "application/json" })).status, 403);
    assert.equal((await script("/api/mail/nieuwsbrief/wachtrij", { max: 1 }, { ...bearer, Authorization: `Bearer ${"x".repeat(48)}` })).status, 403);
    const jobs = await claim(1);
    assert.equal(jobs.length, 1);
    first = jobs[0];
    assert.equal(first.to, "ouder.een@example.org");
    assert.equal(first.subject, "Bedankt voor de fantastische Sinterklaasdag in Oosthoek!");
    assert.equal(first.fromName, "VZW Wijkvereniging Oosthoek");
    assert.match(first.id, /^nb:\d+:1$/);
    const cids = [...first.html.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(new Set(cids), new Set(first.images.map((i) => i.cid)));
    assert.doesNotMatch(first.html, /data:|file:|127\.0\.0\.1/);
    for (const img of first.images) {
      const headers = img.bearer ? { Authorization: `Bearer ${mailSleutel}` } : {};
      const got = await bytesOf(img.path, headers);
      assert.equal(got.status, 200, img.path);
      assert.equal(got.type, img.type);
      img.bytes = got.bytes;
    }
    const foto = first.images.find((i) => i.bearer);
    assert.deepEqual(foto.bytes, mailVersion);
    assert.equal(first.images.find((i) => !i.bearer).path, "/sinterklaas/email/oosthoek-logo-mail.png");
    // De foto is nooit openbaar: zonder geheim 403, via het beheer zonder sessie 401, en nergens anders te vinden.
    assert.equal((await bytesOf(foto.path)).status, 403);
    assert.equal((await bytesOf(foto.path, { Authorization: `Bearer ${"y".repeat(48)}` })).status, 403);
    assert.equal((await bytesOf(`/api/beheer/communicatie/afbeeldingen/${image.id}/mail`)).status, 401);
    const key = decodeURIComponent(foto.path.split("/").pop());
    // (Onbekende paden geven de statische terugvalpagina met 200; het gaat erom dat de fotobytes nergens terugkomen.)
    for (const url of [`/${key}`, `/sinterklaas/${key}`, `/api/media/${key}`, `/api/media/beeld/${key}`, `/api/media/bestand/${key}`]) {
      const got = await bytesOf(url);
      assert.ok(!got.type?.startsWith("image/"), url);
      assert.notDeepEqual(got.bytes, mailVersion, url);
    }
    // Een sleutel die niet van een nieuwsbriefafbeelding is: ook met geheim niet.
    assert.equal((await bytesOf(foto.path.replace("-mail.jpg", "-origineel.jpg"), { Authorization: `Bearer ${mailSleutel}` })).status, 404);
  });

  await step("MIME-controle: .eml met de opbouw van MailApp; elke cid gekoppeld (Python email)", async () => {
    const boundary = (n) => `=_oosthoek_${n}_${randomBytes(6).toString("hex")}`;
    const b64 = (buf) => Buffer.from(buf).toString("base64").replace(/.{76}/g, "$&\r\n");
    const alt = boundary("alt");
    const rel = boundary("rel");
    const parts = [
      `From: "${first.fromName}" <vzwoosthoek@gmail.com>`,
      `To: ${first.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(first.subject).toString("base64")}?=`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${alt}"`,
      "",
      `--${alt}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      b64(Buffer.from(first.text, "utf8")),
      `--${alt}`,
      `Content-Type: multipart/related; boundary="${rel}"`,
      "",
      `--${rel}`,
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      b64(Buffer.from(first.html, "utf8")),
      ...first.images.flatMap((img) => [
        `--${rel}`,
        `Content-Type: ${img.type}; name="${img.name}"`,
        "Content-Transfer-Encoding: base64",
        `Content-ID: <${img.cid}>`,
        `Content-Disposition: inline; filename="${img.name}"`,
        "",
        b64(img.bytes),
      ]),
      `--${rel}--`,
      `--${alt}--`,
      "",
    ];
    writeFileSync(EML, parts.join("\r\n"));
    const check = `
import email, json, re, sys
from email import policy
m = email.message_from_binary_file(open(sys.argv[1], 'rb'), policy=policy.default)
assert m.get_content_type() == 'multipart/alternative', m.get_content_type()
plain, related = list(m.iter_parts())
assert plain.get_content_type() == 'text/plain'
assert related.get_content_type() == 'multipart/related'
inner = list(related.iter_parts())
html = inner[0]
assert html.get_content_type() == 'text/html'
body = html.get_content()
cids = set(re.findall(r'src="cid:([^"]+)"', body))
images = {}
for p in inner[1:]:
    assert p.get_content_maintype() == 'image', p.get_content_type()
    assert p.get_content_disposition() == 'inline'
    data = p.get_payload(decode=True)
    assert data[:3] == b'\\xff\\xd8\\xff' or data[:8] == b'\\x89PNG\\r\\n\\x1a\\n'
    images[p['Content-ID'].strip('<>')] = (p.get_content_type(), p.get_filename(), len(data))
assert cids == set(images), (cids, set(images))
assert 'data:' not in body and 'file:' not in body
text = plain.get_content()
assert 'https://www.facebook.com/wijkverenigingoosthoek.beerse' in text and 'https://wijkvereniging-oosthoek.pages.dev/' in text
print(json.dumps({'cids': sorted(cids), 'images': images, 'subject': m['Subject']}, ensure_ascii=False))
`;
    const run = spawnSync("py", ["-I", "-c", check, EML], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    assert.deepEqual(out.cids, first.images.map((i) => i.cid).sort());
    assert.equal(out.subject, first.subject);
    console.log(`   .eml: ${EML} (${out.cids.join(", ")})`);
  });

  let failed;
  let uncertain;
  await step("terugmelden: dubbel melden verandert niets; mislukt, verlopen lease = onzeker en niet opnieuw geclaimd", async () => {
    assert.equal(await report([ok(first)]), 1);
    assert.equal(await report([ok(first)]), 0, "tweede terugmelding");
    [failed] = await claim(1);
    assert.equal(failed.to, "twee@example.org");
    assert.equal(await report([{ recipientId: failed.recipientId, generation: 1, ok: false, error: "Invalid email" }]), 1);
    // Twee gelijktijdige ophaalrondes: de laatste ontvanger maar één keer.
    const [a, b] = await Promise.all([claim(), claim()]);
    assert.equal(a.length + b.length, 1);
    uncertain = [...a, ...b][0];
    assert.equal(uncertain.to, "vier@example.org");
    // Geen terugmelding en de lease verloopt (de tijd verschuiven kan niet: de lease wordt in het verleden gezet).
    sql(dir, `UPDATE comm_recipients SET lease_until = '2000-01-01T00:00:00.000Z' WHERE id = ${uncertain.recipientId}`);
    assert.deepEqual(await claim(), []);
    assert.deepEqual(await claim(), []);
    const s = (await admin("GET", `/nieuwsbrieven/${nb.id}/historiek`)).data.find((x) => x.id === send.id);
    assert.deepEqual([s.counts.aanvaard, s.counts.mislukt, s.counts.onzeker, s.counts.wachtend, s.counts.in_verwerking], [1, 1, 1, 0, 0]);
    const byMail = Object.fromEntries(s.recipients.map((r) => [r.email, r]));
    assert.equal(byMail["ouder.een@example.org"].providerMessageId, null);
    assert.match(byMail["ouder.een@example.org"].sendKey, /^nb:\d+:1$/);
    assert.ok(byMail["ouder.een@example.org"].acceptedAt);
    assert.equal(byMail["twee@example.org"].error, "Invalid email");
    assert.match(byMail["vier@example.org"].error, /niet automatisch opnieuw/);
    // Alles afgehandeld (ook onzeker telt als afgehandeld): de mail staat op verzonden.
    assert.equal((await admin("GET", `/nieuwsbrieven/${nb.id}`)).data.status, "verzonden");
  });

  await step("mislukt opnieuw proberen: alleen na een bevestigde actie, alleen mislukt (niet onzeker), nieuwe verzendsleutel", async () => {
    assert.deepEqual(await claim(), [], "mislukt gaat niet vanzelf opnieuw");
    assert.equal((await admin("POST", `/verzendingen/${send.id}/opnieuw`, {})).status, 400);
    const res = await admin("POST", `/verzendingen/${send.id}/opnieuw`, { confirm: "OPNIEUW" });
    assert.deepEqual([res.status, res.data.requeued], [200, 1]);
    assert.equal((await admin("GET", `/nieuwsbrieven/${nb.id}`)).data.status, "bezig");
    const jobs = await claim();
    assert.deepEqual(jobs.map((j) => [j.to, j.generation]), [["twee@example.org", 2]]);
    assert.notEqual(jobs[0].id, failed.id);
    // Een late terugmelding van de eerste poging verandert niets.
    assert.equal(await report([{ recipientId: failed.recipientId, generation: 1, ok: true }]), 0);
    assert.equal(await report([ok(jobs[0])]), 1);
    assert.equal((await admin("GET", `/nieuwsbrieven/${nb.id}`)).data.status, "verzonden");
    // De afbeelding zit in een (verzonden) mail: verwijderen mag niet.
    assert.equal((await admin("DELETE", `/afbeeldingen/${image.id}`, {})).status, 409);
  });

  await step("gepland: in de toekomst wordt niets geclaimd, na het tijdstip wel; annuleren werkt", async () => {
    let copy = (await admin("POST", `/nieuwsbrieven/${nb.id}/dupliceren`, { eventId: EVENT })).data;
    assert.equal(copy.status, "concept");
    assert.deepEqual(copy.content.images.map((i) => i.id), [image.id], "kopie verwijst naar dezelfde afbeelding");
    copy = (await admin("POST", `/nieuwsbrieven/${copy.id}/goedkeuren`, { version: copy.version })).data;
    const past = await admin("POST", `/nieuwsbrieven/${copy.id}/plannen`, { version: copy.version, at: toBrusselsInput(new Date(Date.now() - 3600_000).toISOString()) });
    assert.equal(past.status, 400);
    const future = toBrusselsInput(new Date(Date.now() + 3 * 3600_000).toISOString());
    let res = await admin("POST", `/nieuwsbrieven/${copy.id}/plannen`, { version: copy.version, at: future });
    assert.deepEqual([res.status, res.data.status], [200, "gepland"]);
    res = await admin("POST", `/nieuwsbrieven/${copy.id}/annuleren`, {});
    assert.deepEqual([res.data.status, res.data.approvalValid], ["goedgekeurd", true]);
    res = await admin("POST", `/nieuwsbrieven/${copy.id}/plannen`, { version: copy.version, at: future });
    assert.equal(res.data.status, "gepland");
    assert.deepEqual(await claim(), []);
    sql(dir, `UPDATE comm_newsletters SET scheduled_at = '2000-01-01T00:00:00.000Z' WHERE id = ${copy.id}`);
    const jobs = await claim();
    // Andere mail, dus opnieuw naar iedereen behalve de afmeldlijst (uitsluitingen gelden per mail).
    assert.deepEqual(jobs.map((j) => j.to).sort(), ["drie@example.org", "ouder.een@example.org", "twee@example.org", "vier@example.org"]);
    await report(jobs.map(ok));
    const history = (await admin("GET", `/nieuwsbrieven/${copy.id}/historiek`)).data;
    assert.deepEqual(history.map((s) => [s.kind, s.mode, s.status]), [["definitief", "gepland", "klaar"]]);
  });

  await step("automatisch na afloop: alleen met goedkeuring én vinkje, en pas na de afsluiting van het evenementjaar", async () => {
    sql(dir, "UPDATE event_years SET closing = '2099-01-01T20:00' WHERE year = 2026");
    // (a) Goedgekeurd, maar vinkje uit.
    let a = (await admin("POST", `/nieuwsbrieven/${nb.id}/dupliceren`, { eventId: EVENT })).data;
    a = (await admin("POST", `/nieuwsbrieven/${a.id}/goedkeuren`, { version: a.version })).data;
    // (b) Vinkje aan, maar niet goedgekeurd.
    let b = (await admin("POST", `/nieuwsbrieven/${nb.id}/dupliceren`, { eventId: EVENT })).data;
    b = (await admin("PATCH", `/nieuwsbrieven/${b.id}`, { autoAfterEvent: true })).data;
    // (c) Vinkje aan en goedgekeurd.
    let c = (await admin("POST", `/nieuwsbrieven/${nb.id}/dupliceren`, { eventId: EVENT })).data;
    c = (await admin("PATCH", `/nieuwsbrieven/${c.id}`, { autoAfterEvent: true })).data;
    c = (await admin("POST", `/nieuwsbrieven/${c.id}/goedkeuren`, { version: c.version })).data;
    assert.equal(c.autoMoment.source, "evenementjaar");
    assert.deepEqual(await claim(), [], "afsluiting nog niet bereikt");
    sql(dir, "UPDATE event_years SET closing = '2026-01-01T20:00' WHERE year = 2026");
    const jobs = await claim();
    assert.equal(jobs.length, 4);
    await report(jobs.map(ok));
    const mode = async (id) => (await admin("GET", `/nieuwsbrieven/${id}/historiek`)).data.map((s) => s.mode);
    assert.deepEqual(await mode(a.id), []);
    assert.deepEqual(await mode(b.id), []);
    assert.deepEqual(await mode(c.id), ["automatisch"]);
    assert.equal((await admin("GET", `/nieuwsbrieven/${c.id}`)).data.status, "verzonden");
    // Nog een ronde: niets dubbel.
    assert.deepEqual(await claim(), []);
    // Een kopie naar volgend jaar: het origineel blijft ongewijzigd.
    const next = await admin("POST", `/nieuwsbrieven/${nb.id}/dupliceren`, { eventId: "sinterklaas-2027" });
    assert.deepEqual([next.status, next.data.eventId, next.data.year, next.data.name], [201, "sinterklaas-2027", 2027, "Bedankmail Sinterklaas 2027"]);
    assert.equal((await admin("GET", `/nieuwsbrieven/${nb.id}`)).data.version, nb.version);
  });

  await step("wissen van de persoonsgegevens: adressen in verzendregistraties en uitsluitingen worden [gewist]", async () => {
    const res = await call("POST", `/api/beheer/evenementen/${EVENT}/wissen`, { confirm: "WISSEN" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const history = (await admin("GET", `/nieuwsbrieven/${nb.id}/historiek`)).data;
    const emails = history.flatMap((s) => s.recipients.map((r) => r.email));
    assert.ok(emails.length > 0);
    assert.ok(emails.every((e) => e === "[gewist]"), emails.join(","));
    const final = history.find((s) => s.id === send.id);
    assert.deepEqual([final.counts.aanvaard, final.counts.onzeker, final.counts.overgeslagen], [2, 1, 3], "tellingen en statussen blijven");
    assert.deepEqual(sql(dir, "SELECT DISTINCT email FROM comm_exclusions").map((r) => r.email), ["[gewist]"]);
    const after = (await admin("GET", `/nieuwsbrieven/${nb.id}/ontvangers`)).data;
    assert.deepEqual([after.erased, after.sendable], [true, 0]);
  });
  stop(child);
  child = undefined;

  prepare(without);
  child = await start(without, { kv: false });
  await step("zonder KV-binding: nette melding bij uploaden, het concept blijft bewerkbaar", async () => {
    await login();
    const detail = (await admin("GET", "/nieuwsbrieven/1")).data;
    assert.equal(detail.storage, false);
    const res = await upload(1, original, mailVersion, meta);
    assert.equal(res.status, 503);
    assert.match(res.data.message, /opslag voor afbeeldingen is nog niet ingesteld/i);
    const saved = await admin("PATCH", "/nieuwsbrieven/1", { version: detail.version, content: { ...detail.content, subtitle: "Nog zonder foto" } });
    assert.deepEqual([saved.status, saved.data.version], [200, detail.version + 1]);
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

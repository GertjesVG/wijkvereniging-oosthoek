// Evenementencommunicatie: opmaak van de mail (src/communicatie/opmaak.ts), controle van de inhoud en de ontvangers
// (src/communicatie/inhoud.ts), het wissen van adressen (server/wissen.ts) en het Apps Script met nagebootste diensten.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import {
  FACEBOOK_URL,
  WEBSITE_URL,
  approvalValid,
  cleanContent,
  cleanTestRecipients,
  collectRecipients,
  contentHash,
  defaultContent,
  normalizeEmail,
  rich,
  sniffImage,
} from "../src/communicatie/inhoud.ts";
import { LOGO, messageBytes, renderNewsletter } from "../src/communicatie/opmaak.ts";
import { eraseStatements } from "../server/wissen.ts";

const migrations = new URL("../migrations/", import.meta.url);
function database() {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(file, migrations), "utf8"));
  return db;
}
const seed = () => JSON.parse(database().prepare("SELECT content FROM comm_newsletters WHERE id = 1").get().content);

const photo = { width: 1200, height: 900, type: "image/jpeg", bytes: 260_000 };
const withPhoto = (content, extra = {}) => ({ ...content, images: [{ id: 7, caption: "Sinterklaas en de Pieten", alt: "Groepsfoto", ...extra }] });
const mailOf = (content, images = { 7: photo }) => renderNewsletter(content, { mode: "mail", eventLabel: "Sinterklaas in Oosthoek 2026", images });

test("seed: het concept Bedankmail Sinterklaas 2026 staat er volledig en is een geldige inhoud", () => {
  const db = database();
  const row = db.prepare("SELECT event_id, year, kind, name, status, version FROM comm_newsletters WHERE id = 1").get();
  assert.deepEqual({ ...row }, { event_id: "sinterklaas-2026", year: 2026, kind: "bedankmail", name: "Bedankmail Sinterklaas 2026", status: "concept", version: 1 });
  const content = seed();
  const clean = cleanContent(content);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.content, content, "de seed is al in de vaste vorm (dezelfde hash na controle)");
  assert.equal(content.subject, "Bedankt voor de fantastische Sinterklaasdag in Oosthoek!");
  assert.equal(content.title, "Een enorme DANK U WEL!");
  assert.equal(content.subtitle, "Wat een fantastische Sinterklaasdag in onze wijk.");
  assert.equal(content.greeting, "Beste ouders,");
  assert.equal(content.blocks.length, 5);
  // Goedgekeurde galerijzin (GO Gert 29-11-2026): melding, geen toestemming.
  assert.match(content.blocks[2][0].text, /^De ingekleurde kleurplaten tonen we binnenkort zonder naam.*Kleurplatengalerij.*meteen weg\.$/);
  assert.deepEqual(content.blocks[4], [{ text: "Dit maakt ons supertrots en enorm blij!", bold: true }]);
  assert.equal(content.outlook.title, "Op naar een fantastisch 2027!");
  assert.equal(content.outlook.blocks.length, 3);
  assert.deepEqual(content.closing.map((l) => l.map((r) => r.text).join("")), ["Met warme groeten,", "Het bestuur en alle vrijwilligers van", "VZW Wijkvereniging Oosthoek"]);
  assert.equal(content.closing[2][0].bold, true);
  assert.deepEqual(content.buttons, { facebook: true, website: true });
  assert.deepEqual(content.images, []);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM comm_settings WHERE key = 'test_recipients'").get().value), ["gert.vg1984@gmail.com"]);
});

test("mail-HTML: geen data:-, file:- of lokale paden; elke cid hoort bij een afbeelding en omgekeerd", () => {
  const mail = mailOf(withPhoto(seed()));
  assert.doesNotMatch(mail.html, /data:/i);
  assert.doesNotMatch(mail.html, /file:/i);
  assert.doesNotMatch(mail.html, /[A-Za-z]:\\|\\\\|\/Users\/|127\.0\.0\.1|localhost/);
  assert.doesNotMatch(mail.html, /<script|<link |<iframe|@import|url\(/i, "geen scripts, externe stijlen of achtergrondbeelden");
  const cids = [...mail.html.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(cids), new Set(mail.inline.map((i) => i.cid)));
  assert.deepEqual(mail.inline.map((i) => i.cid).sort(), ["foto-7", "oosthoek-logo"]);
  // Alle afbeeldingen via cid, geen externe beelden (en dus ook geen trackingpixel).
  assert.equal([...mail.html.matchAll(/<img /g)].length, cids.length);
  assert.ok(mail.inline.find((i) => i.cid === "foto-7").name.endsWith(".jpg"));
});

test("mail-HTML: alt-teksten, breedte en hoogte, https-knoppen en een tabelopmaak van hoogstens 600 px", () => {
  const mail = mailOf(withPhoto(seed(), { alt: "" }));
  for (const img of mail.html.match(/<img [^>]+>/g)) {
    assert.match(img, / alt="[^"]+"/, img);
    assert.match(img, / width="\d+" height="\d+"/, img);
  }
  // Zonder beschrijving: het bijschrift als alt.
  assert.match(mail.html, /alt="Sinterklaas en de Pieten"/);
  // Verhouding van de foto: 1200 × 900 → 600 × 450.
  assert.match(mail.html, /width="600" height="450"/);
  const hrefs = [...mail.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  for (const href of hrefs) assert.match(href, /^(https:\/\/|mailto:vzwoosthoek@gmail\.com$)/, href);
  assert.ok(hrefs.includes(FACEBOOK_URL) && hrefs.includes(WEBSITE_URL));
  assert.match(mail.html, /max-width:600px/);
  assert.match(mail.html, /@media only screen and \(max-width:620px\)/);
  assert.match(mail.html, /<table role="presentation"/);
  assert.match(mail.html, />Volg ons op Facebook<\/a>/);
  assert.match(mail.html, /Antwoord op deze mail met &lsquo;afmelden&rsquo;/);
  assert.match(mail.html, /BE0553\.481\.505/);
  assert.match(mail.html, /Opstal 5, 2340 Beerse/);
  assert.match(mail.html, /#24583d/i, "groen van de wijkwebsite");
  assert.doesNotMatch(mail.html, /#a3172b|#a8002b/i, "niet de rode Sinterklaasstijl");
  assert.doesNotMatch(mail.html, /[\u{1F300}-\u{1FAFF}❤♥]/u, "geen emoji of hartjes");
});

test("gebruikersinhoud wordt altijd ge-escaped; alleen vet, cursief en https-links worden opmaak", () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>"\'&';
  const content = {
    ...seed(),
    subject: evil,
    title: evil,
    subtitle: evil,
    greeting: evil,
    blocks: [[{ text: evil, bold: true }, { text: "link", href: "https://example.org/?a=1&b=<2>" }]],
    outlook: { title: evil, blocks: [[{ text: evil }]] },
    closing: [[{ text: evil, italic: true }]],
  };
  const clean = cleanContent(content);
  assert.equal(clean.ok, true);
  const mail = mailOf(withPhoto(clean.content, { caption: evil, alt: evil }));
  assert.doesNotMatch(mail.html, /<script>|<img src=x/);
  // Ook in een attribuut blijft alles binnen de aanhalingstekens (geen nieuw attribuut zoals onerror).
  assert.ok(mail.html.includes('alt="&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;&quot;&#39;&amp;"'));
  assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(mail.html, /<strong style="font-weight:bold;">&lt;script&gt;/);
  assert.match(mail.html, /href="https:\/\/example\.org\/\?a=1&amp;b=%3C2%3E"/);
  // Gevaarlijke of onvolledige links worden geweigerd, nooit doorgegeven.
  for (const href of ["javascript:alert(1)", "http://example.org", "data:text/html,x", "https://user:pw@example.org", "//example.org"]) {
    const bad = cleanContent({ ...seed(), blocks: [[{ text: "x", href }]] });
    assert.equal(bad.ok, false, href);
    assert.match(bad.message, /https:\/\//);
  }
  // Onbekende velden en ruwe HTML-velden verdwijnen.
  const extra = cleanContent({ ...seed(), html: "<b>x</b>", blocks: [[{ text: "x", html: "<b>y</b>", style: "color:red" }]] });
  assert.equal(extra.ok, true);
  assert.deepEqual(extra.content.blocks, [[{ text: "x" }]]);
  assert.equal("html" in extra.content, false);
});

test("tekstversie: leesbaar, met de adressen van de knoppen en links voluit", () => {
  const content = { ...seed(), blocks: [...seed().blocks, [{ text: "Meer info", href: "https://example.org/info" }]] };
  const { text } = mailOf(withPhoto(content));
  assert.match(text, new RegExp(`Volg ons op Facebook: ${FACEBOOK_URL.replaceAll(".", "\\.")}`));
  assert.match(text, new RegExp(`Bezoek onze website: ${WEBSITE_URL.replaceAll(".", "\\.")}`));
  assert.match(text, /Meer info \(https:\/\/example\.org\/info\)/);
  assert.match(text, /^EEN ENORME DANK U WEL!/);
  assert.match(text, /Dit maakt ons supertrots en enorm blij!/);
  assert.match(text, /\[Foto: Sinterklaas en de Pieten\]/);
  assert.match(text, /Antwoord op deze mail met 'afmelden'/);
  assert.doesNotMatch(text, /<[a-z]/i);
  // Knoppen uit: dan ook niet in de tekst.
  const off = mailOf({ ...seed(), buttons: { facebook: false, website: true } });
  assert.doesNotMatch(off.text, /Facebook:/);
  assert.doesNotMatch(off.html, /Volg ons op Facebook/);
});

test("voorvertoning gebruikt beveiligde beheer-URL's; een ontbrekende afbeelding wordt overgeslagen", () => {
  const preview = renderNewsletter(withPhoto(seed()), {
    mode: "voorbeeld",
    eventLabel: "Sinterklaas in Oosthoek 2026",
    images: { 7: photo },
    imageUrl: (id) => `/api/beheer/communicatie/afbeeldingen/${id}/mail`,
  });
  assert.match(preview.html, /src="\/api\/beheer\/communicatie\/afbeeldingen\/7\/mail"/);
  assert.match(preview.html, new RegExp(`src="${LOGO.path}"`));
  assert.doesNotMatch(preview.html, /cid:/);
  assert.deepEqual(preview.inline, []);
  const missing = mailOf(withPhoto(seed()), {});
  assert.deepEqual(missing.missing, [7]);
  assert.doesNotMatch(missing.html, /cid:foto-7/);
});

test("het logo is het echte websitelogo als PNG met de vermelde grootte", () => {
  const file = new URL("../public/email/oosthoek-logo-mail.png", import.meta.url);
  const bytes = readFileSync(file);
  assert.equal(statSync(file).size, LOGO.bytes);
  assert.equal(sniffImage(new Uint8Array(bytes)), "image/png");
  assert.equal(bytes.readUInt32BE(16), LOGO.width);
  assert.equal(bytes.readUInt32BE(20), LOGO.height);
});

test("grootte van het bericht: foto's tellen in base64", () => {
  const mail = mailOf(withPhoto(seed()));
  const size = messageBytes(mail, mail.inline.map((i) => i.bytes));
  assert.ok(size > (260_000 + LOGO.bytes) * 4 / 3 && size < 1.5 * 1024 * 1024, String(size));
});

test("ontvangers: één per uniek adres (hoofdletters en spaties tellen niet), ongeldig en uitgesloten overgeslagen", () => {
  const overview = collectRecipients(
    ["Ouder@Example.org", " ouder@example.org ", "OUDER@example.org", "tweede@example.org", "geen-adres", "", "weg@example.org", "af@example.org", "al@example.org"],
    ["weg@example.org"],
    ["af@example.org"],
    ["al@example.org"],
  );
  assert.equal(overview.registrations, 9);
  assert.equal(overview.unique, 7);
  assert.equal(overview.merged, 2);
  assert.equal(overview.sendable, 2);
  assert.deepEqual(
    Object.fromEntries(overview.rows.map((r) => [r.email, [r.state, r.registrations]])),
    {
      "": ["ontbreekt", 1],
      "af@example.org": ["afgemeld", 1],
      "al@example.org": ["ontvangen", 1],
      "geen-adres": ["ongeldig", 1],
      "ouder@example.org": ["ok", 3],
      "tweede@example.org": ["ok", 1],
      "weg@example.org": ["uitgesloten", 1],
    },
  );
  assert.equal(normalizeEmail(" A.B@Example.ORG "), "a.b@example.org");
  assert.deepEqual(cleanTestRecipients([" Gert@Example.org", "gert@example.org"]), ["gert@example.org"]);
  assert.equal(cleanTestRecipients(["a@example.org", "b@example.org", "c@example.org", "d@example.org"]), null);
  assert.equal(cleanTestRecipients(["geen adres"]), null);
  assert.equal(cleanTestRecipients([]), null);
});

test("goedkeuring vervalt na elke inhoudelijke wijziging", async () => {
  const content = seed();
  const approved = { version: 3, approvedVersion: 3, approvedHash: await contentHash(content) };
  assert.equal(await approvalValid(approved, content), true);
  // Een andere inhoud met hetzelfde versienummer (mag niet voorkomen, maar de hash vangt het op).
  const changed = { ...content, subject: `${content.subject} ` };
  assert.equal(await approvalValid(approved, cleanContent({ ...content, title: "Andere titel" }).content), false);
  assert.equal(await approvalValid({ ...approved, version: 4 }, content), false, "nieuwe versie = niet meer goedgekeurd");
  assert.equal(await approvalValid({ ...approved, approvedVersion: null }, content), false);
  // Dezelfde inhoud na controle (spaties weg) = dezelfde hash: automatisch opslaan zonder wijziging laat de goedkeuring staan.
  assert.equal(await contentHash(cleanContent(changed).content), approved.approvedHash);
});

test("standaardtemplates per soort zijn geldig en vullen het evenement in", () => {
  for (const kind of ["inschrijvingsbevestiging", "herinnering", "mededeling", "wijziging", "bedankmail"]) {
    const content = defaultContent(kind, { eventTitle: "Garageverkoop Oosthoek 2027", year: 2027 });
    const clean = cleanContent(content);
    assert.equal(clean.ok, true, kind);
    assert.deepEqual(clean.content, content, kind);
    assert.match(JSON.stringify(content), /Garageverkoop Oosthoek 2027|Praktische|Belangrijke|Tot binnenkort|DANK U WEL/, kind);
  }
  assert.deepEqual(rich("a **b** c"), [{ text: "a " }, { text: "b", bold: true }, { text: " c" }]);
});

test("bestandstype van afbeeldingen komt uit de eerste bytes", () => {
  const pad = (...b) => new Uint8Array([...b, ...new Array(16).fill(0)]);
  assert.equal(sniffImage(pad(0xff, 0xd8, 0xff, 0xe1)), "image/jpeg");
  assert.equal(sniffImage(pad(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
  assert.equal(sniffImage(pad(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)), "image/webp");
  assert.equal(sniffImage(pad(...Buffer.from("GIF89a"))), null);
  assert.equal(sniffImage(pad(...Buffer.from("<svg xmlns="))), null);
});

// Genoeg van de D1-interface voor een batch met prepare().bind().
function d1(db) {
  return {
    prepare(sql) {
      const statement = { args: [], bind: (...args) => ((statement.args = args), statement), run: async () => db.prepare(sql).run(...statement.args) };
      return statement;
    },
  };
}

test("wissen: adressen in verzendregistraties en uitsluitingen van het evenement worden '[gewist]', tellingen blijven", async () => {
  const db = database();
  const now = new Date().toISOString();
  db.exec(`INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content) VALUES ('ander-2026', 'ander', 2026, 'herinnering', 'Ander', '{}')`);
  db.exec(`INSERT INTO comm_sends (newsletter_id, kind, mode, version, content, send_after, idempotency_key, created_at) VALUES
    (1, 'test', 'test', 1, '{}', '${now}', 'a', '${now}'), (2, 'test', 'test', 1, '{}', '${now}', 'b', '${now}')`);
  db.exec(`INSERT INTO comm_recipients (send_id, email, status, updated_at) VALUES
    (1, 'een@example.org', 'aanvaard', '${now}'), (1, 'twee@example.org', 'wachtend', '${now}'), (2, 'ander@example.org', 'wachtend', '${now}')`);
  db.exec(`INSERT INTO comm_exclusions (newsletter_id, email, created_at) VALUES (1, 'weg@example.org', '${now}'), (2, 'blijft@example.org', '${now}')`);
  db.exec(`INSERT INTO events (id, capacity) VALUES ('sinterklaas-2026', 0)`);
  for (const statement of eraseStatements(d1(db), "sinterklaas-2026", now)) await statement.run();
  assert.deepEqual(
    db.prepare("SELECT email, status, reason FROM comm_recipients ORDER BY id").all().map((r) => ({ ...r })),
    [
      { email: "[gewist]", status: "aanvaard", reason: null },
      { email: "[gewist]", status: "overgeslagen", reason: "Gegevens gewist vóór verzending" },
      { email: "ander@example.org", status: "wachtend", reason: null },
    ],
  );
  assert.deepEqual(db.prepare("SELECT email FROM comm_exclusions ORDER BY id").all().map((r) => r.email), ["[gewist]", "blijft@example.org"]);
});

// ---------- Apps Script met nagebootste Google-diensten ----------

const scriptSource = readFileSync(new URL("../mail/apps-script.js", import.meta.url), "utf8");
const BASE = "https://wijkvereniging-oosthoek.pages.dev";
const newsletterJob = (n, to = `ouder${n}@example.org`) => ({
  id: `nb:${n}:1`,
  recipientId: n,
  generation: 1,
  to,
  subject: "Bedankt!",
  fromName: "VZW Wijkvereniging Oosthoek",
  html: '<img src="cid:oosthoek-logo"><img src="cid:foto-7">',
  text: "tekst",
  images: [
    { cid: "oosthoek-logo", path: "/sinterklaas/email/oosthoek-logo-mail.png", name: "oosthoek-logo.png", type: "image/png", bearer: false },
    { cid: "foto-7", path: "/api/mail/nieuwsbrief/afbeelding/nieuwsbrief-x-mail.jpg", name: "foto-7.jpg", type: "image/jpeg", bearer: true },
  ],
});

function runScript({
  store = { BACKEND_BASE_URL: BASE, MAIL_API_TOKEN: randomBytes(24).toString("hex") },
  quota = 100,
  confirmations = [],
  newsletters = [],
  newsletterHttp = 200,
  badAddress = null,
  account = null,
}) {
  const seen = { posts: [], gets: [], sent: [] };
  let left = quota;
  const blob = (url) => {
    const b = { url, name: null, type: null, setName: (n) => ((b.name = n), b), setContentType: (t) => ((b.type = t), b) };
    return b;
  };
  const context = {
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => store[k] ?? null,
        setProperty: (k, v) => void (store[k] = v),
        getProperties: () => ({ ...store }),
        deleteProperty: (k) => void delete store[k],
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => left,
      sendEmail: (mail) => {
        if (mail.to === badAddress) throw new Error("Invalid email");
        left--;
        seen.sent.push(mail);
      },
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        if (options.method === "get") {
          seen.gets.push({ url, auth: options.headers.Authorization ?? null });
          return { getResponseCode: () => 200, getBlob: () => blob(url) };
        }
        const body = JSON.parse(options.payload);
        seen.posts.push({ url, body });
        const reply = url.endsWith("/api/mail/wachtrij")
          ? { jobs: confirmations }
          : url.endsWith("/api/mail/nieuwsbrief/wachtrij")
            ? { jobs: newsletters }
            : { updated: 1 };
        const code = url.includes("/nieuwsbrief/") ? newsletterHttp : 200;
        return { getResponseCode: () => code, getContentText: () => JSON.stringify(reply) };
      },
    },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({}) },
    // Het eigen Gmail-account (alleen om te tonen in het beheer); zonder: Session ontbreekt en het script meldt null.
    ...(account ? { Session: { getEffectiveUser: () => ({ getEmail: () => account }) } } : {}),
  };
  vm.createContext(context);
  vm.runInContext(scriptSource, context);
  let error = null;
  try {
    context.verwerkWachtrij();
  } catch (e) {
    error = e;
  }
  return { seen, store, error };
}

test("Apps Script: evenementmails na de bevestigingsmails, met ingebedde afbeeldingen en het resterende quotum", () => {
  const confirmation = { id: "SINT26-0001:1", outboxId: 1, generation: 1, to: "a@example.org", subject: "Bevestiging", fromName: "VZW", html: "<p>x</p>", text: "x" };
  const run = runScript({ quota: 10, confirmations: [confirmation], newsletters: [newsletterJob(1), newsletterJob(2, "fout@example.org")], badAddress: "fout@example.org" });
  assert.equal(run.error, null);
  const urls = run.seen.posts.map((p) => p.url.replace(BASE, ""));
  assert.deepEqual(urls, ["/api/mail/wachtrij", "/api/mail/resultaat", "/api/mail/nieuwsbrief/wachtrij", "/api/mail/nieuwsbrief/resultaat"]);
  // Rest van deze uitvoering (20 - 1) en van vandaag (10 - 1): 9. Daarbij het dagquotum en het account (alleen om te
  // tonen in Garageverkoop › E-mailverbindingen; zonder Session in deze nabootsing: null).
  assert.deepEqual(run.seen.posts[2].body, { max: 9, quota: 9, account: null });
  assert.equal(run.seen.posts[3].body.quota, 8, "quotum na de verzending mee in de terugmelding");
  assert.equal(run.seen.sent.length, 2);
  const mail = run.seen.sent[1];
  assert.equal(mail.to, "ouder1@example.org");
  assert.equal(mail.htmlBody, newsletterJob(1).html);
  assert.equal(mail.body, "tekst");
  assert.equal(mail.name, "VZW Wijkvereniging Oosthoek");
  assert.equal(mail.cc, undefined);
  assert.equal(mail.bcc, undefined);
  assert.deepEqual(Object.keys(mail.inlineImages).sort(), ["foto-7", "oosthoek-logo"]);
  assert.equal(mail.inlineImages["foto-7"].name, "foto-7.jpg");
  assert.equal(mail.inlineImages["foto-7"].type, "image/jpeg");
  // Elke afbeelding één keer per uitvoering opgehaald, alleen bij de eigen website; het geheim alleen voor de foto.
  assert.equal(run.seen.gets.length, 2);
  for (const get of run.seen.gets) assert.ok(get.url.startsWith(`${BASE}/`), get.url);
  assert.equal(run.seen.gets.find((g) => g.url.endsWith(".png")).auth, null);
  assert.match(run.seen.gets.find((g) => g.url.endsWith(".jpg")).auth, /^Bearer [0-9a-f]{48}$/);
  const results = run.seen.posts[3].body.results;
  assert.equal(results[0].recipientId, 1);
  assert.equal(results[0].ok, true);
  assert.match(results[0].at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(results[1], { recipientId: 2, generation: 1, ok: false, error: "Invalid email" });
  assert.ok(run.store["verstuurd:nb:1:1"]);
  assert.equal(run.store["verstuurd:nb:2:1"], undefined);

  // Dezelfde verzendsleutel nog eens (terugmelding ging verloren): niet opnieuw versturen, wel melden met het eerste tijdstip.
  const again = runScript({ store: run.store, newsletters: [newsletterJob(1)] });
  assert.equal(again.seen.sent.length, 0);
  assert.deepEqual(again.seen.posts.at(-1).body.results, [{ recipientId: 1, generation: 1, ok: true, at: run.store["verstuurd:nb:1:1"] }]);
});

test("Apps Script: geen quotum over = geen evenementmails; een website zonder evenementmails (404/503) breekt niets", () => {
  const full = runScript({ quota: 1, confirmations: [{ id: "S:1", outboxId: 1, generation: 1, to: "a@example.org", subject: "B", fromName: "V", html: "<p>x</p>", text: "x" }], newsletters: [newsletterJob(1)] });
  assert.equal(full.error, null);
  assert.equal(full.seen.posts.some((p) => p.url.includes("nieuwsbrief")), false);
  for (const code of [404, 503]) {
    const old = runScript({ newsletterHttp: code, newsletters: [newsletterJob(1)] });
    assert.equal(old.error, null, String(code));
    assert.equal(old.seen.sent.length, 0);
  }
  const broken = runScript({ newsletterHttp: 500 });
  assert.match(String(broken.error), /HTTP 500/);
  // Een ongeldig afbeeldingspad wordt niet opgehaald; die mail mislukt (en wordt dus niet verstuurd).
  const job = newsletterJob(3);
  job.images[1].path = "https://elders.example/x.jpg";
  const bad = runScript({ newsletters: [job] });
  assert.equal(bad.seen.sent.length, 0);
  assert.equal(bad.seen.posts.at(-1).body.results[0].ok, false);
});

test("Apps Script van een andere wijk: dezelfde code; meldt account en dagquotum; quotum op = alleen een statusmelding", () => {
  // Een wijk krijgt bij /api/mail/wachtrij een lege lijst (geen Sinterklaasbevestigingen) en haalt dan haar eigen mails op.
  const run = runScript({ quota: 50, newsletters: [newsletterJob(1)], account: "wijk.test@example.org" });
  assert.equal(run.error, null);
  const urls = run.seen.posts.map((p) => p.url.replace(BASE, ""));
  assert.deepEqual(urls, ["/api/mail/wachtrij", "/api/mail/nieuwsbrief/wachtrij", "/api/mail/nieuwsbrief/resultaat"]);
  assert.deepEqual(run.seen.posts[1].body, { max: 20, quota: 50, account: "wijk.test@example.org" });
  assert.equal(run.seen.posts[2].body.quota, 49);
  assert.equal(run.seen.sent.length, 1);
  const empty = runScript({ quota: 0, newsletters: [newsletterJob(1)], account: "wijk.test@example.org" });
  assert.equal(empty.error, null);
  assert.equal(empty.seen.sent.length, 0);
  assert.deepEqual(
    empty.seen.posts.map((p) => [p.url.replace(BASE, ""), p.body]),
    [["/api/mail/nieuwsbrief/wachtrij", { max: 0, quota: 0, account: "wijk.test@example.org" }]],
  );
  // Een oudere website kent max 0 niet (400): geen fout.
  assert.equal(runScript({ quota: 0, newsletterHttp: 400 }).error, null);
});

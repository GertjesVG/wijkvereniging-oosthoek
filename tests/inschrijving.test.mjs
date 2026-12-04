// Snelle controles van het inschrijfsysteem zonder database of netwerk: validatie, bevestigingsmail,
// beheersessie en het Apps Script (met nagebootste Google-diensten). De volledige keten met database
// staat in tests/integratie/inschrijving.mjs (npm run test:inschrijving).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import vm from "node:vm";
import { registrationEvents, sinterklaasRegistration } from "../src/inschrijving/evenementen.ts";
import { confirmationTemplates, joinNames, renderConfirmation, repliesInGmail } from "../src/inschrijving/bevestigingsmail.ts";
import { checkArea, cleanChildName, validateRegistration } from "../server/validatie.ts";
import { deleteByPassed, dueForAutoErase, todayInBelgium } from "../server/wissen.ts";
import { addressKey, connectionOf } from "../server/basis.ts";
import { createSession, validSession } from "../server/beheer.ts";
import { backoffMs } from "../server/mail.ts";

const doc = (name) => readFileSync(new URL(`../../../Documentatie/${name}`, import.meta.url), "utf8");
// Turnstile-testantwoord uit de Cloudflare-documentatie; werkt alleen met de testsleutels.
const dummyAnswer = ["XXXX", "DUMMY", "TOKEN", "XXXX"].join(".");

test("feestelijke mail volgt het aangeleverde sjabloon en de tekstversie, met de gegevens als tekst", () => {
  const template = confirmationTemplates["sinterklaas-2026"];
  // Aangeleverd sjabloon, op 3 november 2026 bewust aangepast: gegevens wit op een rood lint op het perkament (Gmail in
  // donkere modus) en lichtere JPG-beelden. Titel, alt-teksten en vaste teksten blijven die van het sjabloon.
  const original = doc("Oosthoek_Sinterklaas_Email_Template.html");
  const alts = (html) => [...html.matchAll(/alt="([^"]+)"/g)].map((m) => m[1]);
  const title = (html) => html.match(/<title>.*<\/title>/)[0];
  // Enige bewuste afwijking sinds de wijkwebsite (4 november 2026): de link gaat rechtstreeks naar de Sinterklaaswebsite,
  // want het kale /sinterklaas/ uit het sjabloon opent nu de wijkpagina.
  const sjabloonLink = (mail) => mail.replaceAll("/sinterklaas/#/home", "/sinterklaas/");
  assert.deepEqual(alts(sjabloonLink(template.html)), alts(original));
  assert.equal(title(template.html), title(original));
  for (const label of ["🎟️ Inschrijvingsnummer", "👧 Ingeschreven kind(eren)", "📅 Datum", "zaterdag 28 november 2026"])
    assert.ok(original.includes(label) && template.html.includes(label), label);
  assert.ok(!/<img[^>]*\{\{/.test(template.html), "geen ingevulde gegevens in een beeld");
  const text = doc("Oosthoek_Sinterklaas_Email_Tekstversie.txt").replace(/\r\n/g, "\n").replace(/^Onderwerp:.*\n\n/, "");
  assert.equal(sjabloonLink(template.text).trim(), text.trim());
  for (const part of [template.html, template.text, template.subject]) {
    const fields = part.match(/\{\{[^}]*\}\}/g) ?? [];
    assert.ok(fields.every((f) => f === "{{inschrijvingsnummer}}" || f === "{{kind_namen}}"), fields.join());
  }
  // Elke afbeelding (ook het perkament als achtergrond) komt van de eigen website en staat in public/email/;
  // boven- en onderbeeld samen onder 400 KB, zodat de mail op een gsm vlot laadt.
  const size = (file) => statSync(new URL(`../public/email/${file}`, import.meta.url)).size;
  for (const [, file] of template.html.matchAll(/https:\/\/wijkvereniging-oosthoek\.pages\.dev\/sinterklaas\/email\/([^"')]+)/g))
    assert.ok(size(file) > 1000, file);
  assert.ok(size("email-boven-2026.jpg") + size("email-onder.jpg") < 400_000);
  assert.equal([...template.html.matchAll(/<img /g)].length, 4);
  assert.equal([...template.html.matchAll(/alt="[^"]+"/g)].length, 4);
});

test("elk evenement met inschrijving heeft een eigen bevestigingsmail", () => {
  for (const id of Object.keys(registrationEvents)) assert.ok(confirmationTemplates[id], id);
});

test("Gmail-filter vangt de antwoorden en het beheer linkt naar het juiste label", () => {
  for (const [id, template] of Object.entries(confirmationTemplates)) {
    if (template.gmail) assert.ok(template.subject.includes(template.gmail.subjectFilter), id);
  }
  // Zelfde adres als het label in Gmail zelf (nagekeken op 2 november 2026).
  assert.equal(
    repliesInGmail("sinterklaas-2026"),
    "https://mail.google.com/mail/u/?authuser=vzwoosthoek@gmail.com#label/2026+-+Sinterklaas",
  );
  assert.equal(repliesInGmail("onbekend"), null);
});

test("mail vult inschrijvingsnummer en alle voornamen in, veilig als HTML", () => {
  assert.equal(joinNames(["Noor"]), "Noor");
  assert.equal(joinNames(["Noor", "Milan"]), "Noor en Milan");
  assert.equal(joinNames(["Noor", "Milan", "Lotte"]), "Noor, Milan en Lotte");
  const mail = renderConfirmation("sinterklaas-2026", {
    reference: "SINT26-0007",
    childNames: ["Noor", "Milan", "<b>Jan & Piet</b>"],
  });
  assert.ok(mail);
  assert.equal(mail.subject, "Bevestiging inschrijving — Sinterklaas Oosthoek 2026 — SINT26-0007");
  assert.match(mail.html, />SINT26-0007</);
  assert.match(mail.html, />Noor, Milan en &lt;b&gt;Jan &amp; Piet&lt;\/b&gt;</);
  assert.doesNotMatch(mail.html, /<b>Jan/);
  assert.match(mail.text, /Inschrijvingsnummer: SINT26-0007\nIngeschreven kind\(eren\): Noor, Milan en <b>Jan & Piet<\/b>\n/);
  assert.doesNotMatch(mail.html + mail.text + mail.subject, /\{\{/);
  // Geen dubbele aanhef, felicitatie of afsluiting in de tekstversie.
  for (const phrase of ["Beste mama", "Hoera", "Vrolijke groetjes", "Inschrijvingsnummer:"])
    assert.equal(mail.text.split(phrase).length - 1, 1, phrase);
  assert.equal(renderConfirmation("onbekend", { reference: "X", childNames: ["A"] }), null);
});

function form(overrides = {}) {
  return {
    eventId: "sinterklaas-2026",
    submissionId: randomUUID(),
    parent: { name: "Testouder Fictief", email: "ouder@example.org" },
    address: { street: "Teststraat", houseNumber: "12A", coParent: false },
    participants: [
      { name: "Noor", age: 6 },
      { name: "Milan", age: 9 },
    ],
    confirmations: { rules: true, privacy: true },
    rulesVersion: sinterklaasRegistration.rules.version,
    turnstileToken: dummyAnswer,
    ...overrides,
  };
}

test("validatie: geldig gezin met meerdere kinderen", () => {
  const result = validateRegistration(sinterklaasRegistration, form());
  assert.equal(result.ok, true);
  assert.equal(result.value.participants.length, 2);
  assert.equal(result.value.addressKey, "teststraat|12a");
  // Teststraat ligt niet in Wijk Oosthoek: aanvaard, maar na te kijken.
  assert.equal(result.value.addressReview, true);
  const inWijk = validateRegistration(sinterklaasRegistration, form({ address: { street: "dr paul janssenstraat", houseNumber: "3" } }));
  assert.equal(inWijk.value.addressReview, false);
  assert.equal(inWijk.value.street, "Dr. Paul Janssenstraat");
  assert.equal(inWijk.value.addressKey, "dr paul janssenstraat|3");
});

test("adrescontrole volgt de gemeentelijke stratenlijst en weigert nooit", () => {
  const area = sinterklaasRegistration.area;
  const review = (street, number) => checkArea(area, street, number).review;
  for (const [street, number] of [
    ["Zandstraat", "1"],
    ["edward wouters straat", "12"],
    ["Dr Paul Janssenstraat", "2"],
    ["Steenbakkersdam", "10"],
    ["Steenbakkersdam", "47 bus 2"],
    ["Steenovensstraat", "51"],
    ["Steenovensstraat", "55A"],
    ["Steenovensstraat", "46"],
    ["Steenovensstraat", "66"],
  ])
    assert.equal(review(street, number), null, `${street} ${number}`);
  // Volgens dezelfde lijst bij een andere wijk, bij geen enkele wijk, of het grensnummer: nakijken.
  for (const [street, number] of [
    ["Steenbakkersdam", "9"],
    ["Steenbakkersdam", "48"],
    ["Steenbakkersdam", "60"],
    ["Steenovensstraat", "45"],
    ["Steenovensstraat", "49"],
    ["Steenovensstraat", "57"],
    ["Steenovensstraat", "44"],
    ["Steenovensstraat", "68"],
    ["Steenovensstraat", "70"],
    ["Anjerstraat", "4"],
    ["Kongostraat", "1"],
  ])
    assert.ok(review(street, number), `${street} ${number}`);
  assert.match(review("Steenbakkersdam", "48"), /grensnummer/);
  assert.equal(checkArea(area, "steenovensstraat", "53").street, "Steenovensstraat");
  assert.equal(checkArea(area, "Fictieve Dreef", "1").street, "Fictieve Dreef");
});

test("validatie weigert ongeldige of te veel gegevens", () => {
  const fieldsOf = (body) => {
    const result = validateRegistration(sinterklaasRegistration, body);
    assert.equal(result.ok, false);
    return Object.keys(result.fields);
  };
  assert.deepEqual(fieldsOf(form({ parent: { name: "Testouder", email: "geen-mail" } })), ["parent.email"]);
  assert.deepEqual(fieldsOf(form({ participants: [{ name: "Noor", age: 13 }] })), ["participants.0.age"]);
  assert.deepEqual(fieldsOf(form({ participants: [{ name: "Noor", age: -1 }] })), ["participants.0.age"]);
  assert.match(validateRegistration(sinterklaasRegistration, form({ participants: [{ name: "Noor", age: 13 }] })).fields["participants.0.age"], /0 tot en met 12 jaar/);
  assert.equal(validateRegistration(sinterklaasRegistration, form({ participants: [{ name: "Noor", age: 0 }, { name: "Milan", age: 12 }] })).ok, true);
  assert.deepEqual(fieldsOf(form({ participants: [] })), ["participants"]);
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `Kind${"ABCDEFGHI"[i]}`, age: 5 }));
  assert.deepEqual(fieldsOf(form({ participants: nine })), ["participants"]);
  assert.deepEqual(fieldsOf(form({ participants: [{ name: "Noor", age: 5 }, { name: " noor ", age: 7 }] })), ["participants.1.name"]);
  assert.deepEqual(fieldsOf(form({ confirmations: { rules: true, privacy: false } })), ["confirmations.privacy"]);
  assert.deepEqual(fieldsOf(form({ website: "http://spam.example" })), ["website"]);
  assert.deepEqual(fieldsOf(form({ submissionId: "1" })), ["submissionId"]);
  assert.deepEqual(fieldsOf(form({ turnstileToken: "" })), ["turnstileToken"]);
  assert.deepEqual(fieldsOf(form({ address: { street: "Teststraat", houseNumber: "abc" } })), ["address.houseNumber"]);
  assert.deepEqual(fieldsOf(form({ participants: [{ name: "http://evil.be", age: 5 }] })), ["participants.0.name"]);
});

test("reglement: verklaring verplicht en de versie van het getoonde reglement wordt bewaard", () => {
  const fieldsOf = (body) => Object.keys(validateRegistration(sinterklaasRegistration, body).fields ?? {});
  assert.deepEqual(fieldsOf(form({ confirmations: { rules: false, privacy: true } })), ["confirmations.rules"]);
  assert.deepEqual(fieldsOf(form({ confirmations: { rules: "ja", privacy: true } })), ["confirmations.rules"]);
  assert.deepEqual(fieldsOf(form({ confirmations: { privacy: true } })), ["confirmations.rules"]);
  // Pagina geladen vóór een nieuwe versie van het reglement: opnieuw laden en het nieuwe reglement aanvaarden.
  assert.deepEqual(fieldsOf(form({ rulesVersion: "2020-01-01" })), ["rulesVersion"]);
  assert.deepEqual(fieldsOf(form({ rulesVersion: undefined })), ["rulesVersion"]);
  assert.match(validateRegistration(sinterklaasRegistration, form({ rulesVersion: "x" })).fields.rulesVersion, /opnieuw/);
  const ok = validateRegistration(sinterklaasRegistration, form());
  assert.equal(ok.value.rulesVersion, sinterklaasRegistration.rules.version);
});

test("co-ouderschap: het adres van de andere ouder of voogd in de wijk telt, zonder extra persoonsgegevens", () => {
  const check = (address) => validateRegistration(sinterklaasRegistration, form({ address }));
  // Andere ouder woont in de wijk: gewoon aanvaard, geen nakijken.
  const other = check({ street: "Zandstraat", houseNumber: "4", coParent: true });
  assert.equal(other.ok, true);
  assert.equal(other.value.coParent, true);
  assert.equal(other.value.addressReview, false);
  assert.equal(other.value.addressKey, "zandstraat|4");
  // Zelfde kind via de andere ouder op hetzelfde adres = dezelfde sleutel, dus geen tweede cadeautje.
  const self = check({ street: "zandstraat", houseNumber: "4", coParent: false });
  assert.equal(self.value.coParent, false);
  assert.deepEqual(other.value.participants.map((p) => p.childKey), self.value.participants.map((p) => p.childKey));
  // Twijfel over het adres: nooit geweigerd, wel nakijken (bestaande status).
  const unsure = check({ street: "Kongostraat", houseNumber: "1", coParent: true });
  assert.equal(unsure.ok, true);
  assert.equal(unsure.value.addressReview, true);
  // Alleen true telt; geen naam of adres van de inschrijver zelf nodig.
  assert.equal(check({ street: "Zandstraat", houseNumber: "4", coParent: "ja" }).value.coParent, false);
  assert.equal(check({ street: "Zandstraat", houseNumber: "4" }).value.coParent, false);
});

test("voornamen: alleen letters, spatie, - en ', dus geen links of code in de mail", () => {
  for (const ok of ["Noor", "Jean-Luc", "N'Golo", "Zoë", "Anne Marie", "Émile"]) assert.equal(cleanChildName(ok), ok);
  for (const bad of ["http://evil.be", "evil.be", "<b>Lotte</b>", "Kind1", "-Noor", "", "a".repeat(51)])
    assert.equal(cleanChildName(bad), null, bad);
});

test("adressleutel: schrijfwijzen gelijk, verschillende huisnummers verschillend", () => {
  assert.equal(addressKey("Fictieve Dreef", "12 B"), addressKey("fictieve  dreef", "12b"));
  assert.equal(addressKey("Fictieve Dreef", "12-3"), addressKey("Fictieve Dreef", "12/3"));
  assert.notEqual(addressKey("Fictieve Dreef", "12/3"), addressKey("Fictieve Dreef", "123"));
  assert.notEqual(addressKey("Fictieve Dreef", "1/23"), addressKey("Fictieve Dreef", "12/3"));
});

test("internetaansluiting: IPv4-adres apart, IPv6 per /64-blok", () => {
  assert.equal(connectionOf("203.0.113.9"), "203.0.113.9");
  assert.equal(connectionOf("2001:db8:1:2::5"), "2001:db8:1:2::/64");
  assert.equal(connectionOf("2001:0DB8:0001:0002:ffff:0:0:1"), "2001:db8:1:2::/64");
  assert.notEqual(connectionOf("2001:db8:1:2::5"), connectionOf("2001:db8:1:3::5"));
  assert.equal(connectionOf("::ffff:203.0.113.9"), "::ffff:203.0.113.9");
  assert.equal(connectionOf(null), "onbekend");
});

test("Sinterklaas 2026: beslissingen van de vereniging en de gemeentelijke stratenlijst", () => {
  const config = sinterklaasRegistration;
  assert.deepEqual(config.participant.age, { min: 0, max: 12 });
  // Datum van de tekst, met "-2", "-3" … voor een nieuwe tekst op dezelfde dag; nu de verkorte tekst van 3 november.
  assert.match(config.rules.version, /^\d{4}-\d{2}-\d{2}(-\d+)?$/);
  assert.equal(config.rules.version, "2026-11-03-2");
  assert.equal(config.rules.href, "#/kleurwedstrijd?reglement");
  assert.equal(config.date, "2026-11-28");
  // Geen vaste grens meer (de 150 was een schatting); een maximum stel je in het beheer in.
  assert.equal(config.defaultCapacity, null);
  assert.deepEqual(config.pendingDecisions, []);
  // 30 rijen "wijk Oosthoek" in de gemeentelijke lijst: 27 volledige straten en 2 straten met huisnummergrenzen.
  assert.equal(config.area.streets.length, 27);
  assert.deepEqual(Object.keys(config.area.partialStreets), ["Steenbakkersdam", "Steenovensstraat"]);
  assert.equal(new Set([...config.area.streets, ...Object.keys(config.area.partialStreets)]).size, 29);
  // Wisdatum goedgekeurd door de vereniging (Gert, 3 november 2026): vanaf die dag wist de server automatisch.
  assert.equal(config.deleteBy, "2027-01-31");
  assert.equal(config.autoErase, true);
  assert.equal(config.series, "Sinterklaas in Oosthoek");
});

test("bewaartermijn: automatisch wissen alleen met akkoord en vanaf de wisdatum (Belgische datum)", () => {
  const config = sinterklaasRegistration;
  assert.equal(todayInBelgium(new Date("2027-01-30T22:59:00Z")), "2027-01-30");
  assert.equal(todayInBelgium(new Date("2027-01-30T23:01:00Z")), "2027-01-31");
  assert.equal(deleteByPassed(config, "2027-01-30"), false);
  assert.equal(deleteByPassed(config, "2027-01-31"), true);
  assert.deepEqual(dueForAutoErase([{ ...config, autoErase: false }], "2027-06-01"), []);
  assert.deepEqual(dueForAutoErase([config], "2027-01-30"), []);
  assert.deepEqual(dueForAutoErase([config], "2027-01-31"), ["sinterklaas-2026"]);
});

test("beheersessie: alleen geldig met het juiste wachtwoord en binnen 8 uur", async () => {
  const env = { ADMIN_PASSWORD: randomBytes(24).toString("hex") };
  const other = { ADMIN_PASSWORD: randomBytes(24).toString("hex") };
  const now = Date.now();
  const value = await createSession(env, now);
  const cookie = `andere=1; oosthoek_beheer=${value}`;
  assert.equal(await validSession(env, cookie, now), true);
  assert.equal(await validSession(other, cookie, now), false);
  assert.equal(await validSession(env, cookie, now + 8 * 3600_000 + 1000), false);
  const [expires, signed] = value.split(".");
  assert.equal(await validSession(env, `oosthoek_beheer=${Number(expires) + 3600}.${signed}`, now), false);
  assert.equal(await validSession(env, null, now), false);
  assert.equal(await validSession(env, "oosthoek_beheer=", now), false);
});

test("herpogingen wachten steeds langer, tot een dag", () => {
  assert.deepEqual([1, 2, 3, 8, 9, 20].map((n) => backoffMs(n) / 60_000), [1, 5, 15, 1440, 1440, 1440]);
});

// ---------- Apps Script met nagebootste Google-diensten ----------

const scriptSource = readFileSync(new URL("../mail/apps-script.js", import.meta.url), "utf8");
const goodProps = () => ({ BACKEND_BASE_URL: "https://wijkvereniging-oosthoek.pages.dev", MAIL_API_TOKEN: randomBytes(24).toString("hex") });
const job = (n, to = `ouder${n}@example.org`) => ({
  id: `SINT26-000${n}:1`,
  outboxId: n,
  generation: 1,
  to,
  subject: `Bevestiging ${n}`,
  fromName: "VZW Wijkvereniging Oosthoek",
  html: "<p>html</p>",
  text: "tekst",
});

function runScript({ props = goodProps(), quota = 100, jobs = [], badAddress = null, http = 200, fn = "verwerkWachtrij" }) {
  const seen = { fetch: [], sent: [], created: [], deleted: 0 };
  const store = { ...props };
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
      getRemainingDailyQuota: () => quota,
      sendEmail: (mail) => {
        if (mail.to === badAddress) throw new Error("Invalid email");
        seen.sent.push(mail);
      },
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        seen.fetch.push({ url, options, body: JSON.parse(options.payload) });
        const reply = url.endsWith("/api/mail/wachtrij") ? { jobs } : { updated: 1 };
        return { getResponseCode: () => http, getContentText: () => JSON.stringify(reply) };
      },
    },
    ScriptApp: {
      getProjectTriggers: () => ["oud-1", "oud-2"],
      deleteTrigger: () => void seen.deleted++,
      newTrigger: (name) => ({
        timeBased: () => ({ everyMinutes: (m) => ({ create: () => void seen.created.push(`${name}/${m}`) }) }),
      }),
    },
  };
  vm.createContext(context);
  vm.runInContext(scriptSource, context);
  let error = null;
  try {
    context[fn]();
  } catch (e) {
    error = e;
  }
  return { seen, store, error };
}

test("Apps Script verstuurt elke opgehaalde mail één keer en meldt het resultaat", () => {
  const first = runScript({ jobs: [job(1), job(2, "fout@example.org")], badAddress: "fout@example.org" });
  assert.equal(first.error, null);
  assert.equal(first.seen.sent.length, 1);
  assert.deepEqual(
    { ...first.seen.sent[0] },
    { to: "ouder1@example.org", subject: "Bevestiging 1", body: "tekst", htmlBody: "<p>html</p>", name: "VZW Wijkvereniging Oosthoek" },
  );
  const [claim, report] = first.seen.fetch;
  assert.equal(claim.url, "https://wijkvereniging-oosthoek.pages.dev/api/mail/wachtrij");
  assert.match(claim.options.headers.Authorization, /^Bearer [0-9a-f]{48}$/);
  assert.equal(claim.options.followRedirects, false);
  assert.deepEqual(claim.body, { max: 20 });
  assert.deepEqual(report.body.results, [
    { outboxId: 1, generation: 1, ok: true },
    { outboxId: 2, generation: 1, ok: false, error: "Invalid email" },
  ]);
  // Dezelfde mail nog eens (bv. terugmelding mislukt): niet opnieuw versturen, wel als verstuurd melden.
  const again = runScript({ props: first.store, jobs: [job(1)] });
  assert.equal(again.seen.sent.length, 0);
  assert.deepEqual(again.seen.fetch[1].body.results, [{ outboxId: 1, generation: 1, ok: true }]);
});

test("Apps Script respecteert het dagquotum en stopt bij ontbrekende instellingen of fouten", () => {
  // Dagquotum op: niets ophalen of versturen, alleen een statusmelding (max 0) voor Garageverkoop › E-mailverbindingen.
  const empty = runScript({ quota: 0, jobs: [job(1)] });
  assert.equal(empty.error, null);
  assert.equal(empty.seen.sent.length, 0);
  assert.deepEqual(
    empty.seen.fetch.map((f) => [f.url.replace("https://wijkvereniging-oosthoek.pages.dev", ""), f.body]),
    [["/api/mail/nieuwsbrief/wachtrij", { max: 0, quota: 0, account: null }]],
  );
  assert.deepEqual(runScript({ quota: 3 }).seen.fetch[0].body, { max: 3 });
  const missing = runScript({ props: { BACKEND_BASE_URL: "https://wijkvereniging-oosthoek.pages.dev" } });
  assert.match(String(missing.error), /MAIL_API_TOKEN/);
  assert.equal(missing.seen.fetch.length, 0);
  const http = runScript({ http: 403, jobs: [job(1)] });
  assert.match(String(http.error), /HTTP 403/);
  assert.equal(http.seen.sent.length, 0);
});

test("installeerTrigger laat precies één tijdtrigger van 5 minuten over", () => {
  const { seen } = runScript({ fn: "installeerTrigger" });
  assert.equal(seen.deleted, 2);
  assert.deepEqual(seen.created, ["verwerkWachtrij/5"]);
});

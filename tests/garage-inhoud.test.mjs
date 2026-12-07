// Garageverkoop 2027, inhoud (opdracht Gert 05-12-2026, 20261205-garageverkoop-inhoud): standaardreglement, contact en
// voorwaarden in de bevestigingsmail.
import assert from "node:assert/strict";
import test from "node:test";
import { GARAGE_WEBSITE_URL, garageDefaultContent, garageValues, personalize } from "../src/communicatie/garage.ts";
import { autolinkHtml, renderNewsletter } from "../src/communicatie/opmaak.ts";
import { plainText } from "../src/communicatie/inhoud.ts";
import { DEFAULT_CONDITIONS, GARAGE_PHONES, conditionsBlocks } from "../src/garage/teksten.ts";

const info = {
  title: "Garageverkoop 2027",
  year: 2027,
  date: "2027-04-24",
  startTime: "09:00",
  endTime: "16:00",
  confirmed: false,
  conditions: DEFAULT_CONDITIONS,
  contacts: [
    { name: "Wijkvereniging Oosthoek", email: "vzwoosthoek@gmail.com" },
    { name: "Wijk Hemelrijk", email: null },
  ],
};
const registration = {
  firstName: "Sam",
  lastName: "Voorbeeld",
  reference: "GV27-0001",
  saleAddress: "Asterstraat 1, 2340 Beerse",
  associationName: "Wijkvereniging Oosthoek",
  status: "nieuw",
  locationLabel: null,
};

test("standaardreglement: titel, wettelijke verplichtingen en afspraken van de organisatie apart", () => {
  const blocks = conditionsBlocks(DEFAULT_CONDITIONS);
  assert.deepEqual(blocks.map((b) => b.heading), [null, "Wettelijke verplichtingen", "Afspraken van de organisatie"]);
  assert.deepEqual(blocks[0].lines, ["Deelnamevoorwaarden garageverkoop"]);
  assert.equal(blocks[1].lines.length + blocks[2].lines.length, 10);
  assert.deepEqual(conditionsBlocks("Vrije tekst\r\nop twee regels"), [{ heading: "Vrije tekst", lines: ["op twee regels"] }]);
  assert.deepEqual(GARAGE_PHONES.map((p) => p.number), ["0800 25 101", "014 61 10 03", "101", "112"]);
});

test("bevestigingsmail: tekst van Gert met datum + status, uren, aanvaarde voorwaarden en alleen ingevulde contactadressen", () => {
  const content = garageDefaultContent("inschrijvingsbevestiging", info);
  assert.equal(content.subject, "Bedankt voor je inschrijving – Garageverkoop 2027");
  const mail = personalize(content, garageValues(info, { ...registration, conditionsText: "Oude versie\n1. Alleen dit." }));
  const text = mail.blocks.map(plainText).join("\n\n");
  assert.match(text, /Inschrijvingsnummer: GV27-0001/);
  assert.match(text, /Datum: zaterdag 24 april 2027 \(voorlopige datum, kan nog wijzigen\)\nUren: van 09:00 tot 16:00/);
  assert.match(text, /Status: ontvangen, nog niet goedgekeurd/);
  assert.match(text, /Oude versie\n1\. Alleen dit\./, "de aanvaarde versie, niet de huidige");
  assert.ok(!text.includes("{voorwaarden}") && !text.includes("{contact}"));
  assert.match(text, /Wijkvereniging Oosthoek:\nvzwoosthoek@gmail\.com/);
  assert.ok(!text.includes("Wijk Hemelrijk:"), "Hemelrijk alleen met een ingevuld adres");
  assert.match(text, /Politie Regio Turnhout, algemene informatie: 0800 25 101\nPolitiekantoor Beerse: 014 61 10 03\nDringende politiehulp: 101\nAmbulance en brandweer: 112/);
  // In de mail zelf zijn e-mailadressen, telefoonnummers en de website aanklikbaar; een datum, uur of nummer wordt geen link.
  const html = renderNewsletter(mail, { mode: "mail", eventLabel: "Garageverkoop 2027", images: {}, website: { label: "Naar de garageverkoop", url: GARAGE_WEBSITE_URL }, transactional: true }).html;
  assert.match(html, /<a href="mailto:vzwoosthoek@gmail\.com"[^>]*>vzwoosthoek@gmail\.com<\/a>/);
  for (const [digits, shown] of [["080025101", "0800 25 101"], ["014611003", "014 61 10 03"], ["101", "101"], ["112", "112"]])
    assert.ok(html.includes(`<a href="tel:${digits}" style="color:`) && html.includes(`>${shown}</a>`), shown);
  assert.equal((html.match(/href="tel:/g) ?? []).length, 4, "alleen de vier telefoonnummers");
  assert.ok(html.includes(`href="${GARAGE_WEBSITE_URL}"`), "link naar de garageverkoopwebsite");
  assert.equal(autolinkHtml("Op 05.12.2026 om 09.00 uur, nr. GV27-0001, zie https://voorbeeld.be/a?b=1.", "#000"), 'Op 05.12.2026 om 09.00 uur, nr. GV27-0001, zie <a href="https://voorbeeld.be/a?b=1" target="_blank" style="color:#000;text-decoration:underline;">https://voorbeeld.be/a?b=1</a>.');
  // Het kopje van een blok voorwaarden is vet.
  const current = personalize(content, garageValues({ ...info, confirmed: true }, registration));
  assert.ok(current.blocks.some((b) => b[0]?.bold && b[0].text === "Wettelijke verplichtingen"));
  assert.match(current.blocks.map(plainText).join("\n"), /Datum: zaterdag 24 april 2027 \(bevestigd\)/);
  const both = garageValues({ ...info, contacts: [info.contacts[0], { name: "Wijk Hemelrijk", email: "hemelrijk@example.org" }] }, registration);
  assert.equal(both.contact, "Wijkvereniging Oosthoek:\nvzwoosthoek@gmail.com\n\nWijk Hemelrijk:\nhemelrijk@example.org");
});

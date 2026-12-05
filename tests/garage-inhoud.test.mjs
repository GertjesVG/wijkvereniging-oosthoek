// Garageverkoop 2027, inhoud (opdracht Gert 05-12-2026, 20261205-garageverkoop-inhoud): standaardreglement, contact en
// voorwaarden in de bevestigingsmail.
import assert from "node:assert/strict";
import test from "node:test";
import { garageDefaultContent, garageValues, personalize } from "../src/communicatie/garage.ts";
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
  assert.ok(!GARAGE_PHONES.some((p) => p.number === "0800 25 101"), "niet bevestigd nummer staat er niet in");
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
  assert.match(text, /Politie, dringend: 101/);
  // Het kopje van een blok voorwaarden is vet.
  const current = personalize(content, garageValues({ ...info, confirmed: true }, registration));
  assert.ok(current.blocks.some((b) => b[0]?.bold && b[0].text === "Wettelijke verplichtingen"));
  assert.match(current.blocks.map(plainText).join("\n"), /Datum: zaterdag 24 april 2027 \(bevestigd\)/);
  const both = garageValues({ ...info, contacts: [info.contacts[0], { name: "Wijk Hemelrijk", email: "hemelrijk@example.org" }] }, registration);
  assert.equal(both.contact, "Wijkvereniging Oosthoek:\nvzwoosthoek@gmail.com\n\nWijk Hemelrijk:\nhemelrijk@example.org");
});

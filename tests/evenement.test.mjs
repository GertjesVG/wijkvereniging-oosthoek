// Evenementfasen (src/evenement/fase.ts): automatische afsluiting, wachten op de live GPS, handmatige keuze, seizoensopening.
import assert from "node:assert/strict";
import test from "node:test";
import {
  brusselsToMs,
  computePhase,
  dayLabel,
  departureText,
  detailsOf,
  fillEventText,
  fillYear,
  gpsYear,
  msToBrussels,
  nextYearDraft,
  overrideUntilFor,
  publicPhase,
} from "../src/evenement/fase.ts";
import {
  registerSinterklaasEditions,
  registrationEvents,
  registrationFor,
  sinterklaasRegistration,
} from "../src/inschrijving/evenementen.ts";
import { renderConfirmation, templateFor } from "../src/inschrijving/bevestigingsmail.ts";
import { reglement, reglementFor } from "../src/content/reglement.ts";
import { event } from "../src/content/event.ts";

// Zoals migratie 0013 ze zet.
const y2026 = {
  year: 2026,
  title: "Sinterklaas in Oosthoek 2026",
  eventDate: "2026-11-28",
  seasonOpen: "2026-10-01T00:00",
  closing: "2026-11-28T20:00",
  prepFrom: "2026-09-01T00:00",
  status: "gepland",
};
const y2027 = {
  year: 2027,
  title: "Sinterklaas in Oosthoek 2027",
  eventDate: null,
  seasonOpen: "2027-10-01T00:00",
  closing: null,
  prepFrom: "2027-09-01T00:00",
  status: "concept",
};
const years = [y2026, y2027];
const auto = { auto: true, override: null, overrideAt: null, overrideUntil: null };
const at = (local) => brusselsToMs(local);

test("Belgische tijd: winter- en zomertijd", () => {
  assert.equal(new Date(at("2026-11-28T20:00")).toISOString(), "2026-11-28T19:00:00.000Z");
  assert.equal(new Date(at("2027-10-01T00:00")).toISOString(), "2027-09-30T22:00:00.000Z");
  assert.equal(msToBrussels(Date.parse("2026-11-28T19:00:00Z")), "2026-11-28T20:00");
  assert.equal(brusselsToMs("2026-02-30T10:00"), null);
  assert.equal(brusselsToMs("28-11-2026 20:00"), null);
});

test("vóór 20.00 uur de website, vanaf 20.00 uur de bedankpagina", () => {
  const before = computePhase(years, auto, at("2026-11-28T19:59"), false);
  assert.equal(before.show, "site");
  assert.equal(before.stage, "seizoen");
  assert.equal(before.next.at, "2026-11-28T19:00:00.000Z");
  assert.equal(before.next.show, "bedankt");
  const after = computePhase(years, auto, at("2026-11-28T20:00"), false);
  assert.equal(after.show, "bedankt");
  assert.equal(after.year, 2026);
  assert.equal(after.stage, "afgesloten");
  // 2027 is nog een concept: geen automatische opening gepland.
  assert.equal(after.next, null);
});

test("loopt de live GPS nog (of pauze), dan wacht de afsluiting tot de stoet gestopt is", () => {
  const busy = computePhase(years, auto, at("2026-11-28T20:30"), true);
  assert.equal(busy.show, "site");
  assert.equal(busy.closingPending, true);
  assert.equal(busy.stage, "afsluiting-wacht");
  assert.equal(busy.next.waitsForGps, true);
  assert.equal(computePhase(years, auto, at("2026-11-28T20:31"), false).show, "bedankt");
});

test("handmatige keuze gaat voor tot de volgende automatische wijziging", () => {
  // Bedankpagina om 18.00 uur: geldt tot 20.00 uur, daarna neemt de planning (ook bedankpagina) over.
  const until = overrideUntilFor(years, auto, at("2026-11-28T18:00"));
  assert.equal(until, "2026-11-28T19:00:00.000Z");
  const control = { auto: true, override: "bedankt", overrideAt: "x", overrideUntil: until };
  const manual = computePhase(years, control, at("2026-11-28T18:30"), true);
  assert.equal(manual.show, "bedankt");
  assert.equal(manual.source, "handmatig");
  assert.equal(computePhase(years, control, at("2026-11-28T20:00"), false).source, "automatisch");
  // Heropenen na de afsluiting: geen volgende wijziging gepland, dus tot de beheerder ze opheft.
  const reopen = { auto: true, override: "site", overrideAt: "x", overrideUntil: overrideUntilFor(years, auto, at("2026-11-28T21:00")) };
  assert.equal(reopen.overrideUntil, null);
  assert.equal(computePhase(years, reopen, at("2026-12-15T12:00"), false).show, "site");
});

test("gepubliceerd volgend jaar opent vanzelf op de seizoensopening", () => {
  const planned2027 = { ...y2027, eventDate: "2027-11-27", closing: "2027-11-27T20:00", status: "gepland" };
  const list = [y2026, planned2027];
  const sept = computePhase(list, auto, at("2027-09-15T12:00"), false);
  assert.equal(sept.show, "bedankt");
  assert.equal(sept.year, 2026);
  assert.equal(sept.stage, "voorbereiding");
  assert.equal(sept.next.at, "2027-09-30T22:00:00.000Z");
  const oct = computePhase(list, auto, at("2027-10-01T00:00"), false);
  assert.equal(oct.show, "site");
  assert.equal(oct.year, 2027);
});

test("bezoekers verversen uiterlijk vlak na de volgende wijziging", () => {
  const phase = computePhase(years, auto, at("2026-11-28T19:59"), false);
  assert.equal(publicPhase(phase, at("2026-11-28T19:59")).refreshSeconds, 60);
  const late = computePhase(years, auto, at("2026-11-28T19:59:30".slice(0, 16)), false);
  assert.ok(publicPhase(late, at("2026-11-28T19:59") + 50_000).refreshSeconds <= 60);
});

test("nieuw jaar voorbereiden kopieert alleen instellingen, een jaar later, als concept", () => {
  const draft = nextYearDraft({ ...y2026, departureTime: "10.30", departurePlace: "Wijkhuis", registration: true });
  assert.deepEqual(draft, {
    year: 2027,
    title: "Sinterklaas in Oosthoek 2027",
    eventDate: null,
    seasonOpen: "2027-10-01T00:00",
    closing: null,
    prepFrom: "2027-09-01T00:00",
    status: "concept",
    departureTime: "10.30",
    departurePlace: "Wijkhuis",
    registration: true,
  });
  // Zonder migratie 0016 (geen vertrek of inschrijving bekend).
  assert.equal(nextYearDraft(y2026).registration, false);
});

// ---------- Jaarbeheer (migratie 0016) ----------

test("levenscyclus: een concept blijft onzichtbaar, ook na zijn seizoensopening", () => {
  // 2027 als concept met een datum en een verstreken seizoensopening: bezoekers blijven de bedankpagina van 2026 zien.
  const concept = { ...y2027, eventDate: "2027-11-27", closing: "2027-11-27T20:00" };
  const oct = computePhase([y2026, concept], auto, at("2027-10-15T12:00"), false);
  assert.equal(oct.show, "bedankt");
  assert.equal(oct.year, 2026);
  assert.equal(oct.next, null);
  // Goedgekeurd (gepland): opent op de seizoensopening zonder verdere handeling, sluit na de stoet, daarna buiten seizoen.
  const planned = { ...concept, status: "gepland" };
  const list = [y2026, planned];
  assert.equal(computePhase(list, auto, at("2027-09-30T23:59"), false).show, "bedankt");
  const open = computePhase(list, auto, at("2027-10-01T00:00"), false);
  assert.deepEqual([open.show, open.year, open.stage], ["site", 2027, "seizoen"]);
  assert.equal(open.next.at, new Date(at("2027-11-27T20:00")).toISOString());
  assert.equal(computePhase(list, auto, at("2027-11-27T20:30"), true).stage, "afsluiting-wacht");
  const after = computePhase(list, auto, at("2027-11-27T20:30"), false);
  assert.deepEqual([after.show, after.year, after.stage], ["bedankt", 2027, "afgesloten"]);
  const winter = computePhase(list, auto, at("2028-03-01T12:00"), false);
  assert.deepEqual([winter.show, winter.year], ["bedankt", 2027]);
});

test("GPS per jaar: concept nooit, gepland vanaf de voorbereiding; oude jaren blijven bij hun jaar", () => {
  const planned = { ...y2027, eventDate: "2027-11-27", closing: "2027-11-27T20:00", status: "gepland" };
  assert.equal(gpsYear([y2026, y2027], at("2026-11-28T10:00")), 2026);
  // 2027 nog concept: nieuwe punten (bv. een proefrit) komen niet bij een onzichtbaar concept.
  assert.equal(gpsYear([y2026, y2027], at("2027-09-15T10:00")), 2026);
  assert.equal(gpsYear([y2026, planned], at("2027-08-31T23:00")), 2026);
  assert.equal(gpsYear([y2026, planned], at("2027-09-01T00:00")), 2027);
  assert.equal(gpsYear([], at("2027-09-01T00:00")), null);
});

test("evenementgegevens per jaar: 2026 uit de database geeft exact de huidige tekst", () => {
  const row = { ...y2026, departureTime: event.departureTime, departurePlace: event.departurePlace, registration: true };
  const details = detailsOf(row);
  assert.equal(departureText(details.departureTime, details.departurePlace), event.departure);
  assert.equal(dayLabel(details.date), "zaterdag 28 november 2026");
  assert.equal(details.registrationId, "sinterklaas-2026");
  assert.equal(detailsOf(y2027).registrationId, null);
  assert.equal(
    fillEventText("Breng je ingekleurde tekening mee op {datum}.", 2026, "2026-11-28"),
    "Breng je ingekleurde tekening mee op zaterdag 28 november 2026.",
  );
  assert.equal(fillEventText("Op {datum} in {jaar}", 2027, null), "Op datum volgt in 2027");
});

test("inschrijving per jaar: 2026 blijft ongewijzigd, 2027 is een eigen evenement zonder oude inschrijvingen", () => {
  const before = JSON.stringify(sinterklaasRegistration);
  assert.equal(registrationFor(2026, "2030-01-01"), sinterklaasRegistration);
  assert.equal(registrationFor(2027, null), null);
  const y = registrationFor(2027, "2027-11-27");
  assert.equal(y.id, "sinterklaas-2027");
  assert.equal(y.date, "2027-11-27");
  assert.equal(y.referencePrefix, "SINT27-");
  assert.equal(y.deleteBy, "2028-01-31");
  assert.equal(y.autoErase, true);
  assert.notEqual(y.rules.version, sinterklaasRegistration.rules.version);
  assert.deepEqual(y.area, sinterklaasRegistration.area);
  registerSinterklaasEditions([
    { year: 2026, date: "2030-01-01" },
    { year: 2027, date: "2027-11-27" },
    { year: 2028, date: null },
  ]);
  assert.equal(JSON.stringify(registrationEvents["sinterklaas-2026"]), before);
  assert.equal(registrationEvents["sinterklaas-2026"].deleteBy, "2027-01-31");
  assert.equal(registrationEvents["sinterklaas-2027"].date, "2027-11-27");
  assert.equal(registrationEvents["sinterklaas-2028"], undefined);
  // Bevestigingsmail: dezelfde goedgekeurde mail met het jaar en de datum van 2027; die van 2026 blijft gelijk.
  const mail = renderConfirmation("sinterklaas-2027", { reference: "SINT27-0001", childNames: ["Noor"] });
  assert.match(mail.subject, /Sinterklaas Oosthoek 2027 — SINT27-0001/);
  assert.match(mail.text, /Datum: zaterdag 27 november 2027/);
  assert.doesNotMatch(mail.html, /28 november 2026/);
  assert.equal(templateFor("sinterklaas-2027").gmail.label, "2027 - Sinterklaas");
  const old = renderConfirmation("sinterklaas-2026", { reference: "SINT26-0001", childNames: ["Noor"] });
  assert.match(old.text, /zaterdag 28 november 2026/);
});

test("reglement: voor 2026 letterlijk hetzelfde, voor 2027 met jaar en datum van 2027", () => {
  assert.deepEqual(reglementFor(2026, "zaterdag 28 november 2026", "28 november 2026"), reglement);
  const next = reglementFor(2027, "zaterdag 27 november 2027", "27 november 2027");
  assert.equal(next.title, "Wedstrijdreglement – Sinterklaas Oosthoek 2027");
  assert.equal(next.eventDate, "zaterdag 27 november 2027");
  assert.doesNotMatch(JSON.stringify(next), /2026/);
});

test("{jaar} en {volgend jaar} in teksten", () => {
  assert.equal(fillYear("Tot in {volgend jaar}!", 2026), "Tot in 2027!");
  assert.equal(fillYear("Fotoalbum van {jaar}", 2026), "Fotoalbum van 2026");
});

// Vaste activiteiten (Breien & Spellen): rooster, feestdagen, uitzonderingen en de controle van beheerinvoer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BREIEN_DEFAULTS,
  belgianHolidays,
  cleanException,
  cleanSettings,
  easter,
  hoursText,
  nextOccurrence,
  occurrences,
  settingsFrom,
  weekdayOf,
  weekdaysText,
} from "../src/activiteiten/regels.ts";

const s = BREIEN_DEFAULTS;

test("standaard: dinsdag en donderdag van 13.00 tot 16.00 uur, tekst van Gert", () => {
  assert.deepEqual(s.weekdays, [2, 4]);
  assert.equal(weekdaysText(s.weekdays), "Elke dinsdag en donderdag");
  assert.equal(hoursText(s.start, s.end), "13.00 tot 16.00 uur");
  assert.equal(s.title, "Samen breien, kaarten en gezellig samenzijn");
  assert.equal(s.email, "vzwoosthoek@gmail.com");
  assert.equal(s.location, "Wijkhuis Oosthoek, Oosteneinde, Beerse");
});

test("Pasen en de Belgische feestdagen", () => {
  assert.equal(easter(2026), "2026-04-05");
  assert.equal(easter(2027), "2027-03-28");
  assert.equal(easter(2028), "2028-04-16");
  const h = belgianHolidays(2026);
  assert.equal(h.get("2026-04-06"), "Paasmaandag");
  assert.equal(h.get("2026-05-14"), "O.L.H. Hemelvaart");
  assert.equal(h.get("2026-05-25"), "Pinkstermaandag");
  assert.equal(h.get("2026-12-25"), "Kerstmis");
  assert.equal(h.size, 12);
});

test("rooster: alleen dinsdagen en donderdagen; een feestdag wordt gesignaleerd, niet geannuleerd", () => {
  const list = occurrences(s, [], "2026-12-21", "2027-01-03");
  assert.deepEqual(list.map((o) => o.date), ["2026-12-22", "2026-12-24", "2026-12-29", "2026-12-31"]);
  assert.ok(list.every((o) => [2, 4].includes(weekdayOf(o.date)) && o.status === "gaat-door"));
  const xmas = occurrences(s, [], "2025-12-25", "2025-12-25")[0];
  assert.equal(xmas.holiday, "Kerstmis");
  assert.equal(xmas.status, "gaat-door");
});

test("annuleren en verplaatsen van één namiddag", () => {
  const exceptions = [
    { date: "2026-12-01", kind: "geannuleerd", newDate: null, newStart: null, newEnd: null, note: "Kerstmarkt" },
    { date: "2026-12-03", kind: "verplaatst", newDate: "2026-12-04", newStart: "14:00", newEnd: "17:00", note: "" },
  ];
  const list = occurrences(s, exceptions, "2026-12-01", "2026-12-08");
  assert.deepEqual(
    list.map((o) => [o.date, o.status, o.start]),
    [
      ["2026-12-01", "geannuleerd", "13:00"],
      ["2026-12-03", "verplaatst-weg", "13:00"],
      ["2026-12-04", "verplaatst", "14:00"],
      ["2026-12-08", "gaat-door", "13:00"],
    ],
  );
  // De eerstvolgende slaat de geannuleerde en de weggezette namiddag over.
  assert.equal(nextOccurrence(s, exceptions, "2026-12-01", "09:00").date, "2026-12-04");
  // Na het einduur telt de namiddag van vandaag niet meer.
  assert.equal(nextOccurrence(s, [], "2026-12-01", "16:30").date, "2026-12-03");
  assert.equal(nextOccurrence(s, [], "2026-12-01", "15:59").date, "2026-12-01");
});

test("beheerinvoer: geldige instellingen, en weigeren wat niet klopt", () => {
  assert.equal(cleanSettings({ ...s }).ok, true);
  assert.equal(cleanSettings({ ...s, weekdays: [] }).ok, false);
  assert.equal(cleanSettings({ ...s, weekdays: [8] }).ok, false);
  assert.equal(cleanSettings({ ...s, start: "16:00", end: "13:00" }).ok, false);
  assert.equal(cleanSettings({ ...s, email: "geen-adres" }).ok, false);
  assert.equal(cleanSettings({ ...s, title: "" }).ok, false);
  const r = cleanSettings({ ...s, weekdays: [4, 2, 2], intro: "  Kom\nlangs  " });
  assert.ok(r.ok);
  assert.deepEqual(r.settings.weekdays, [2, 4]);
  assert.equal(r.settings.intro, "Kom langs");
  // Kapotte opslag: terug naar de standaard.
  assert.deepEqual(settingsFrom("{kapot"), s);
  assert.deepEqual(settingsFrom(JSON.stringify({ ...s, start: "14:00" })).start, "14:00");
});

test("uitzondering: alleen op een gewone dag; verplaatsen met geldige uren", () => {
  assert.equal(cleanException({ date: "2026-12-02", kind: "geannuleerd" }, s).ok, false); // woensdag
  assert.equal(cleanException({ date: "2026-12-01", kind: "geannuleerd" }, s).ok, true);
  assert.equal(cleanException({ date: "2026-12-01", kind: "verplaatst", newDate: "2026-12-02" }, s).ok, true);
  assert.equal(cleanException({ date: "2026-12-01", kind: "verplaatst", newDate: "2026-12-01", newStart: "13:00", newEnd: "16:00" }, s).ok, false);
  assert.equal(cleanException({ date: "2026-12-01", kind: "verplaatst", newDate: "2026-12-02", newStart: "17:00", newEnd: "16:00" }, s).ok, false);
  assert.equal(cleanException({ date: "2026-12-01", kind: "weg" }, s).ok, false);
});

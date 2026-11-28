// Gereden routes: rekenwerk zonder database of browser (src/route/). Uitsluitend fictieve punten.
// Afstand, stilstand en pauzes, testsessies, opschonen, aankomsttijden per straat, GPX/KML/GeoJSON heen en terug,
// het routeplan en een geldige PDF. De volledige keten met database: tests/integratie/routes.mjs (npm run test:routes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, clean, distance, isAutoTest, LIMITS, simplify, streetVisits } from "../src/route/analyse.ts";
import { fingerprintText, parseRouteFile, toGeoJson, toGpx, toKml } from "../src/route/formaten.ts";
import { validatePlan } from "../src/route/plan.ts";
import { planFromTrack } from "../src/route/plan-maken.ts";
import { statRows } from "../src/route/overzicht.ts";
import { PdfDocument, PAGE } from "../src/route/pdf.ts";

const T0 = Date.parse("2030-12-07T09:00:00.000Z");
const LAT = 50.0;
const LON = 5.0;
// 1 m oostwaarts ≈ 1/(111320·cos 50°) graden.
const M_LON = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const M_LAT = 1 / 110_540;

const SESSION = "2030-12-07T08:59:50.000Z";
const SEG2 = "2030-12-07T10:00:00.000Z";

// Oostwaarts aan 1,5 m/s (5,4 km/u), een meting om de 5 s.
function walk({ from = 0, seconds, startMs, session = SESSION, segment = SESSION, northM = 0, acc = 8 }) {
  const pts = [];
  for (let s = 0; s <= seconds; s += 5)
    pts.push({ t: startMs + s * 1000, lat: LAT + northM * M_LAT, lon: LON + (from + 1.5 * s) * M_LON, acc, speed: null, course: null, alt: null, session, segment });
  return pts;
}
function standStill({ atM, seconds, startMs, session = SESSION, segment = SESSION }) {
  const pts = [];
  // Ruis van een paar meter rond dezelfde plaats.
  for (let s = 5; s <= seconds; s += 5)
    pts.push({ t: startMs + s * 1000, lat: LAT + ((s % 3) - 1) * 3 * M_LAT, lon: LON + (atM + ((s % 2) * 4 - 2)) * M_LON, acc: 10, speed: 0, course: null, alt: null, session, segment });
  return pts;
}

// Rondrit: 10 min rijden (900 m), 3 min stilstand, 10 min rijden (900 m) met een sprong, een onnauwkeurig punt en een
// dubbel punt, 5 min zonder metingen (onderbreking), 5 min rijden (450 m); pauze tot 10:00; daarna 5 min rijden.
function rondrit() {
  const a = walk({ seconds: 600, startMs: T0 });
  const b = standStill({ atM: 900, seconds: 180, startMs: T0 + 600_000 });
  const c = walk({ from: 900, seconds: 600, startMs: T0 + 780_000 });
  // Sprong: 500 m naar het noorden, 5 s later terug.
  const spike = { ...c[40], t: c[40].t + 2000, lat: c[40].lat + 500 * M_LAT };
  const inaccurate = { ...c[60], t: c[60].t + 2000, acc: 250, lat: c[60].lat + 80 * M_LAT };
  const dup = { ...c[80], t: c[80].t + 1000 };
  const d = walk({ from: 1800, seconds: 300, startMs: T0 + 1_380_000 + 300_000 });
  const e = walk({ from: 2250, seconds: 300, startMs: Date.parse(SEG2) + 5000, segment: SEG2 });
  return [...a, ...b, ...c, spike, inaccurate, dup, ...d, ...e];
}
const TEST_SESSION = "2030-12-07T08:30:00.000Z";
const testSession = walk({ seconds: 10, startMs: Date.parse(TEST_SESSION) + 1000, session: TEST_SESSION, segment: TEST_SESSION });
const LOG = [
  { session: SESSION, kind: "start", at: SESSION, until: null },
  { session: SESSION, kind: "pause", at: "2030-12-07T09:33:00.000Z", until: null },
  { session: SESSION, kind: "resume", at: SEG2, until: null },
  { session: SESSION, kind: "stop", at: "2030-12-07T10:06:00.000Z", until: null },
];

test("testsessie: kort of weinig punten, en de keuze van de beheerder gaat voor", () => {
  assert.equal(isAutoTest(3, 17_000), true);
  assert.equal(isAutoTest(500, 90_000), true);
  assert.equal(isAutoTest(9, 3_600_000), true);
  assert.equal(isAutoTest(500, 3_600_000), false);
  const all = [...testSession, ...rondrit()];
  const a = analyse(all, LOG);
  const t = a.sessions.find((s) => s.id === TEST_SESSION);
  assert.equal(t.test, true);
  assert.equal(t.kind, null);
  assert.equal(t.suggested, "test");
  assert.equal(t.effective, "test");
  assert.ok(!a.included.some((p) => p.session === TEST_SESSION), "testsessie telt niet mee");
  assert.equal(a.stats.start, rondrit()[0].t);
  const b = analyse(all, LOG, { [TEST_SESSION]: "rondrit" });
  assert.ok(b.included.some((p) => p.session === TEST_SESSION));
  const c = analyse(all, LOG, { [SESSION]: "test" });
  assert.equal(c.included.length, 0, "ook de rondrit kan als test aangeduid worden");
  // Derde indeling: uitgesloten telt net zo min mee als een testsessie, en een onbekende waarde wordt genegeerd.
  const d = analyse(all, LOG, { [SESSION]: "uitgesloten" });
  assert.equal(d.included.length, 0);
  assert.equal(d.sessions.find((s) => s.id === SESSION).effective, "uitgesloten");
  const e = analyse(all, LOG, { [SESSION]: "onzin" });
  assert.equal(e.sessions.find((s) => s.id === SESSION).kind, null);
  assert.equal(e.sessions.find((s) => s.id === SESSION).effective, "rondrit");
});

test("afstand, stilstand, middagpauze en onderbreking", () => {
  const a = analyse([...testSession, ...rondrit()], LOG);
  const s = a.stats;
  // 900 + 900 + 450 + 450 m gereden; de sprong en de onderbreking tellen niet.
  assert.ok(Math.abs(s.distanceM - 2700) < 60, `afstand ${s.distanceM}`);
  const stops = s.pauses.filter((p) => p.kind === "stilstand");
  assert.equal(stops.length, 1);
  assert.ok(stops[0].end - stops[0].start >= 170_000 && stops[0].end - stops[0].start <= 190_000);
  const lunch = s.pauses.filter((p) => p.kind === "middagpauze");
  assert.equal(lunch.length, 1);
  assert.equal(lunch[0].measured, true);
  assert.equal(lunch[0].end - lunch[0].start, Date.parse(SEG2) - Date.parse("2030-12-07T09:33:00.000Z"));
  assert.equal(s.interruptions, 1);
  assert.ok(Math.abs(s.gapMs - 305_000) <= 5000, `onderbreking ${s.gapMs}`);
  assert.equal(s.segments, 2);
  assert.ok(s.avgKmh > 4.5 && s.avgKmh < 6.5, `snelheid ${s.avgKmh}`);
  assert.equal(s.accuracy.over, 1);
  const rows = statRows(a);
  assert.equal(rows.find((r) => r.key === "afstand").kind, "afgeleid");
  assert.equal(rows.find((r) => r.key === "vertrek").kind, "gemeten");
  assert.equal(rows.find((r) => r.key === "middagpauze").kind, "gemeten");
});

test("opschonen: sprong, onnauwkeurig, dubbel en stilstandruis weg; gaten blijven open", () => {
  const pts = rondrit();
  const c = clean(pts);
  const spike = pts.find((p) => p.lat > LAT + 400 * M_LAT);
  const inaccurate = pts.find((p) => p.acc === 250);
  assert.equal(c.removed.get(spike), "sprong");
  assert.equal(c.removed.get(inaccurate), "onnauwkeurig");
  assert.ok(c.counts.dubbel >= 1);
  assert.ok(c.counts.stilstand >= 30);
  assert.ok(c.counts.overbodig > 0, "rechte stukken: tussenpunten overbodig");
  // Drie stukken: voor de onderbreking, erna, en na de pauze; nooit verbonden.
  assert.equal(c.pieces.length, 3);
  for (let i = 1; i < c.pieces.length; i++) {
    const prev = c.pieces[i - 1].line.at(-1);
    const next = c.pieces[i].line[0];
    assert.ok(next.t - prev.t > LIMITS.gapMs);
  }
  // Het origineel blijft ongemoeid.
  assert.equal(pts.length, rondrit().length);
  assert.ok(Object.isExtensible(pts[0]) && pts[0].lat === LAT);
});

test("opschonen behoudt een bocht en een pleinrondje", () => {
  const pts = [];
  // Rondje met straal 15 m: 24 punten.
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    pts.push({ t: T0 + i * 5000, lat: LAT + 15 * Math.sin(a) * M_LAT, lon: LON + 15 * Math.cos(a) * M_LON, acc: 5, speed: null, course: null, alt: null, session: SESSION, segment: SESSION });
  }
  const c = clean(pts);
  // Een rondje van 15 m straal blijft een rondje: punten in alle vier de kwadranten, hooguit 1,5 m naast het origineel.
  const line = c.pieces[0].line;
  assert.ok(line.length >= 8, `rondje behouden (${line.length} punten)`);
  const quadrants = new Set(line.map((p) => `${p.lat > LAT}|${p.lon > LON}`));
  assert.equal(quadrants.size, 4);
  const simple = simplify(pts, 6, (p) => [p.lat, p.lon]);
  assert.ok(simple.length >= 5, "ook bij 6 m blijft het rondje herkenbaar");
});

test("aankomsttijden per straat: alleen betrouwbaar, anders onbekend", () => {
  const pts = rondrit();
  const c = clean(pts);
  const street = (name, fromM, toM, northM = 0) => ({ naam: name, lijnen: [[[LAT + northM * M_LAT, LON + fromM * M_LON], [LAT + northM * M_LAT, LON + toM * M_LON]]] });
  const visits = streetVisits(c.pieces.map((p) => p.valid), [
    street("Eerste straat", 0, 600),
    street("Ver weg", 0, 600, 400),
    street("Kort geraakt", 1205, 1215, 13),
    street("Tweede straat", 1000, 1700),
  ]);
  assert.equal(visits[0].status, "gereden");
  assert.equal(visits[0].arrival, T0);
  assert.equal(visits[1].status, "niet");
  assert.equal(visits[1].arrival, null);
  assert.equal(visits[2].arrival, null, "straat van 10 m: te kort om betrouwbaar te zijn");
  assert.ok(visits[3].arrival > T0 + 780_000 && visits[3].arrival < T0 + 900_000);
});

test("GPX, GeoJSON en KML: heen en terug met dezelfde punten, tijden en vingerafdruk", () => {
  const pts = rondrit().slice(0, 50);
  const tracks = [{ name: "Sessie <1> & co", segments: [pts.slice(0, 20).map((p) => ({ lat: p.lat, lon: p.lon, t: p.t, ele: 12.5 })), pts.slice(20).map((p) => ({ lat: p.lat, lon: p.lon, t: p.t, ele: null }))] }];
  const want = fingerprintText(pts.map((p) => ({ lat: p.lat, lon: p.lon, t: p.t })));
  const gpx = parseRouteFile(toGpx(tracks, "Test"), "route.gpx");
  assert.equal(gpx.format, "gpx");
  assert.equal(gpx.segments.length, 2);
  assert.equal(gpx.points, 50);
  assert.equal(gpx.segments[0][0].ele, 12.5);
  assert.equal(fingerprintText(gpx.segments.flat()), want);
  const geo = parseRouteFile(toGeoJson(tracks, "Test"), "route.geojson");
  assert.equal(geo.format, "geojson");
  assert.equal(fingerprintText(geo.segments.flat()), want);
  const kmlText = toKml({ title: "Test", description: "", tracks, planned: [{ name: "Straat", lines: [[[LAT, LON], [LAT, LON + 0.001]]] }], places: [] });
  const kml = parseRouteFile(kmlText, "route.kml");
  assert.equal(kml.format, "kml");
  assert.equal(kml.timed, true);
  assert.equal(fingerprintText(kml.segments.flat()), want, "tijdspoor gaat voor; geplande straten worden geen route");
  // KML zonder tijdspoor: de lijnen zelf, zonder tijden.
  const plain = parseRouteFile('<?xml version="1.0"?><kml><Document><Placemark><LineString><coordinates>5,50,3 5.001,50.001</coordinates></LineString></Placemark></Document></kml>');
  assert.equal(plain.points, 2);
  assert.equal(plain.timed, false);
  assert.equal(plain.segments[0][0].lat, 50);
  // Onbruikbaar.
  assert.equal(typeof parseRouteFile("hallo", "x.txt"), "string");
  assert.equal(typeof parseRouteFile("<gpx></gpx>", "leeg.gpx"), "string");
  assert.equal(typeof parseRouteFile("{niet json", "x.geojson"), "string");
  assert.equal(typeof parseRouteFile('<gpx><trk><trkseg><trkpt lat="95" lon="5"/></trkseg></trk></gpx>'), "string");
});

test("routeplan: geldig plan blijft, fouten worden geweigerd", () => {
  const ok = {
    source: "test",
    lines: [[[50, 5], [50.001, 5.001]]],
    streets: [{ name: "Straat", skip: false, time: "10:45", label: [50, 5] }],
    places: [{ kind: "pauze", name: "Pauze", lat: 50, lon: 5, time: null }],
    start: { name: "Vertrek", lat: 50, lon: 5, time: "10:30" },
    note: "",
  };
  const v = validatePlan(ok);
  assert.equal(typeof v, "object");
  assert.equal(v.streets[0].time, "10:45");
  assert.equal(typeof validatePlan({ ...ok, streets: [{ ...ok.streets[0], time: "25:00" }] }), "string");
  assert.equal(typeof validatePlan({ ...ok, lines: [[[91, 5], [50, 5]]] }), "string");
  assert.equal(typeof validatePlan({ ...ok, places: [{ ...ok.places[0], kind: "kroeg" }] }), "string");
  assert.equal(typeof validatePlan({ ...ok, lines: [Array.from({ length: 5001 }, () => [50, 5])] }), "string");
  assert.equal(typeof validatePlan(null), "string");
});

test("concept uit de gereden route: vereenvoudigde lijnen, straten in gereden volgorde", () => {
  const a = analyse(rondrit(), LOG);
  const streetsIn = [
    { naam: "Tweede straat", lijnen: [[[LAT, LON + 1000 * M_LON], [LAT, LON + 1700 * M_LON]]], label: [LAT, LON + 1300 * M_LON] },
    { naam: "Eerste straat", lijnen: [[[LAT, LON], [LAT, LON + 600 * M_LON]]], label: [LAT, LON + 300 * M_LON] },
    { naam: "Niet gereden", lijnen: [[[LAT + 0.01, LON], [LAT + 0.01, LON + 0.01]]], label: [LAT + 0.01, LON] },
  ];
  const visits = streetVisits(a.cleaned.pieces.map((p) => p.valid), streetsIn);
  const plan = planFromTrack(a, visits, 2030, streetsIn, null);
  assert.equal(typeof validatePlan(plan), "object");
  assert.equal(plan.lines.length, 3);
  assert.ok(plan.lines.every((l) => l.length >= 2 && l.length < 20), "rechte stukken: weinig punten");
  assert.deepEqual(plan.streets.map((s) => [s.name, s.skip]), [["Eerste straat", false], ["Tweede straat", false], ["Niet gereden", true]]);
  assert.equal(plan.places.length, 1);
  assert.equal(plan.places[0].kind, "pauze");
});

test("PDF: geldige opbouw (kruisverwijzingen, pagina's, afbeelding, accenten)", () => {
  const doc = new PdfDocument("Sinterklaas – één test");
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const img = doc.addImage(fakeJpeg, 10, 10);
  const p1 = doc.addPage(PAGE.A4);
  p1.text(20, 40, 12, "Gereden route (Oosteneinde) – café \\ €", { bold: true });
  p1.image(img, 20, 60, 200, 100);
  p1.rect(10, 10, 50, 20, { fill: [168, 0, 43] });
  p1.circle(100, 100, 5, [255, 255, 255], [0, 0, 0]);
  p1.line(0, 0, 100, 100, [0, 0, 0], 1, [2, 2]);
  const p2 = doc.addPage(PAGE.A3);
  p2.text(20, 40, 10, "Pagina twee");
  const bytes = doc.build(new Date("2030-12-07T12:00:00Z"));
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)[1]);
  assert.equal(text.slice(startxref, startxref + 4), "xref");
  const [, count] = /xref\n0 (\d+)\n/.exec(text.slice(startxref));
  const entries = text.slice(startxref).split("\n").slice(3, 2 + Number(count));
  entries.forEach((line, i) => {
    const offset = Number(line.slice(0, 10));
    assert.equal(text.slice(offset, offset + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `object ${i + 1}`);
  });
  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 2);
  assert.ok(text.includes("/MediaBox [0 0 842 595]") && text.includes("/MediaBox [0 0 1191 842]"));
  assert.ok(text.includes("/Filter /DCTDecode /Length 9"));
  // Lengte van elke stroom klopt.
  for (const m of text.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    const begin = m.index + m[0].length;
    assert.equal(text.slice(begin + Number(m[1]), begin + Number(m[1]) + 10), "\nendstream");
  }
  // WinAnsi: é = \351, – = \226, € = \200; haakjes en backslash ge-escapet.
  assert.ok(text.includes("\\(Oosteneinde\\) \\226 caf\\351 \\\\ \\200"));
  assert.ok(text.includes("/Title <FEFF"));
});

test("afstand: één meter oostwaarts klopt", () => {
  const d = distance({ lat: LAT, lon: LON }, { lat: LAT, lon: LON + 100 * M_LON });
  assert.ok(Math.abs(d - 100) < 0.5, String(d));
});

// ---------- Editor: indicatieve tijden, straten herkennen, uitgebreid plan ----------

const east = (m, north = 0) => [LAT + north * M_LAT, LON + m * M_LON];
const flatPlan = (extra = {}) => ({
  source: "test",
  lines: [[east(0), east(1500), east(3000)]],
  streets: [
    { name: "Eerste", skip: false, time: null, label: east(600) },
    { name: "Tweede", skip: false, time: null, label: east(1200) },
    { name: "Overgeslagen", skip: true, time: null, label: east(1300), note: "moeilijk bereikbaar" },
    { name: "Derde", skip: false, time: null, label: east(2400) },
    { name: "Zonder nummer", skip: false, time: null, label: null },
  ],
  places: [{ kind: "pauze", name: "Pauze", lat: east(1500)[0], lon: east(1500)[1], time: null, minutes: 20 }],
  start: { name: "Wijkhuis", lat: LAT, lon: LON, time: "10:00" },
  note: "",
  ...extra,
});

test("indicatieve tijden: vertrektijd + afstand / snelheid + oponthoud, afgerond; handmatige tijden blijven", async () => {
  const { estimateTimes } = await import("../src/route/tijden.ts");
  // 6 km/u = 100 m/min; 2 min oponthoud per straat; pauze van 20 min bij 1500 m; afronden op 5 min.
  const r = estimateTimes(flatPlan(), { kmh: 6, dwellMinutes: 2, roundMinutes: 5, overwrite: false });
  const t = Object.fromEntries(r.plan.streets.map((s) => [s.name, s.time]));
  assert.equal(t.Eerste, "10:05", "600 m = 6 min");
  assert.equal(t.Tweede, "10:15", "1200 m = 12 min + 2 min oponthoud = 14 → 10:15");
  assert.equal(t.Overgeslagen, null, "overgeslagen straat krijgt geen tijd");
  assert.equal(r.plan.places[0].time, "10:20", "pauze bij 1500 m: 15 min + 4 min oponthoud = 10:19 → 10:20");
  assert.equal(t.Derde, "10:50", "2400 m: 24 min + 4 min oponthoud + 20 min pauze = 10:48 → 10:50");
  assert.equal(t["Zonder nummer"], null);
  assert.ok(r.warnings.some((w) => /Zonder nummer/.test(w)), "ontbrekende plaats wordt gemeld");
  assert.equal(r.plan.estimate.kmh, 6);
  assert.equal(r.endTime, "10:55", "3000 m: 30 + 6 (drie straten) + 20 min pauze = 10:56 → 10:55");
  // Een tijd die de beheerder zelf invulde, blijft zonder "vervangen"; mét vervangen verdwijnt hij.
  const manual = flatPlan();
  manual.streets[0].time = "10:07";
  assert.equal(estimateTimes(manual, { kmh: 6, dwellMinutes: 2, roundMinutes: 5, overwrite: false }).plan.streets[0].time, "10:07");
  assert.equal(estimateTimes(manual, { kmh: 6, dwellMinutes: 2, roundMinutes: 5, overwrite: true }).plan.streets[0].time, "10:05");
  // Zonder vertrektijd of route: niets berekend, wel een duidelijke melding.
  const noStart = estimateTimes(flatPlan({ start: null }), { kmh: 6, dwellMinutes: 0, roundMinutes: 5, overwrite: true });
  assert.ok(noStart.warnings[0].includes("vertrektijd"));
  assert.ok(noStart.plan.streets.every((s) => s.time === null));
  // Het invoerplan wordt niet gewijzigd.
  const input = flatPlan();
  estimateTimes(input, { kmh: 6, dwellMinutes: 2, roundMinutes: 5, overwrite: true });
  assert.deepEqual(input, flatPlan());
});

test("indicatieve tijden: een straat die de route twee keer passeert volgt de volgorde van de lijst", async () => {
  const { estimateTimes } = await import("../src/route/tijden.ts");
  // Heen en terug over dezelfde weg (1000 m heen, 1000 m terug): "Heen" en "Terug" liggen op dezelfde plaats.
  const plan = {
    source: "",
    lines: [[east(0), east(1000), east(0)]],
    streets: [
      { name: "Heen", skip: false, time: null, label: east(800, 5) },
      { name: "Keerpunt", skip: false, time: null, label: east(1000, 5) },
      { name: "Terug", skip: false, time: null, label: east(800, 5) },
    ],
    places: [],
    start: { name: "Start", lat: LAT, lon: LON, time: "09:00" },
    note: "",
  };
  const r = estimateTimes(plan, { kmh: 6, dwellMinutes: 0, roundMinutes: 1, overwrite: true });
  assert.equal(r.plan.streets[0].time, "09:08");
  assert.equal(r.plan.streets[1].time, "09:10");
  assert.equal(r.plan.streets[2].time, "09:12", "tweede passage: 1000 + 200 m = 12 min");
});

test("straten herkennen: zeker, onzeker en onbekend; nooit raden, nooit stil hernoemen", async () => {
  const { recognizeStreets, applyRecognition } = await import("../src/route/herkennen.ts");
  const street = (naam, a, b, north = 0) => ({ naam, lijnen: [[east(a, north), east(b, north)]], label: east((a + b) / 2, north) });
  const known = [
    street("Volledig", 100, 900), // helemaal op de route
    street("Half", 2000, 2800, 0), // 2000-2400 wel (50 %)
    street("Ver weg", 0, 800, 600), // 600 m naast de route
    street("Deels", 2400, 3600), // 2400-3000 op de route (50 %)
  ];
  const plan = { lines: [[east(0), east(1500), east(2400)]] };
  const found = recognizeStreets(plan.lines, known);
  const by = Object.fromEntries(found.map((f) => [f.name, f]));
  assert.equal(by.Volledig.status, "zeker");
  assert.equal(by["Ver weg"], undefined, "te ver van de route: niet voorgesteld");
  assert.ok(by.Half && by.Half.status === "onzeker", `Half: ${JSON.stringify(by.Half)}`);
  assert.equal(by.Deels, undefined, "de route stopt vóór deze straat");
  assert.ok(by.Volledig.along < by.Half.along, "gesorteerd langs de route");
  const streets = [
    { name: "volledig", skip: false, time: "10:05", label: null },
    { name: "Ver weg", skip: false, time: null, label: null },
    { name: "Mijn eigen straat", skip: false, time: null, label: null },
  ];
  const r = applyRecognition(streets, found, known.map((k) => k.naam));
  assert.equal(r.streets[0].uncertain, undefined, "zeker herkend: niet gemarkeerd");
  assert.equal(r.streets[1].uncertain, true, "bekende straat die de route niet volgt: gemarkeerd, niet verwijderd");
  assert.equal(r.streets[2].name, "Mijn eigen straat");
  assert.equal(r.streets[2].uncertain, undefined, "onbekende naam: ongemoeid");
  assert.deepEqual(r.unknown, ["Mijn eigen straat"]);
  assert.deepEqual(r.added, ["Half"]);
  assert.equal(r.streets.find((s) => s.name === "Half").uncertain, true, "onzeker herkend: toegevoegd én gemarkeerd");
  assert.equal(streets[1].uncertain, undefined, "het invoerplan blijft onaangeroerd");
  // De echte bekende straten van de website: de route van 2026 herkent ze (alle 24 liggen er zelf op).
});

test("routeplan: nieuwe velden (onzeker, reden, duur, instellingen) bewaard en gecontroleerd", async () => {
  const base = flatPlan({ estimate: { kmh: 5.5, dwellMinutes: 3, roundMinutes: 5 } });
  base.streets[0].uncertain = true;
  const ok = validatePlan(base);
  assert.equal(typeof ok, "object");
  assert.equal(ok.streets[0].uncertain, true);
  assert.equal(ok.streets[2].note, "moeilijk bereikbaar");
  assert.equal(ok.places[0].minutes, 20);
  assert.deepEqual(ok.estimate, { kmh: 5.5, dwellMinutes: 3, roundMinutes: 5 });
  assert.equal(ok.streets[1].uncertain, undefined, "niet gemarkeerd: geen veld");
  assert.equal(typeof validatePlan({ ...base, places: [{ ...base.places[0], minutes: -1 }] }), "string");
  assert.equal(typeof validatePlan({ ...base, places: [{ ...base.places[0], minutes: 1.5 }] }), "string");
  assert.equal(typeof validatePlan({ ...base, estimate: { kmh: 0, dwellMinutes: 0, roundMinutes: 5 } }), "string");
  // Oude plannen zonder de nieuwe velden blijven geldig en krijgen ze niet.
  const old = validatePlan({ ...flatPlan(), places: [{ kind: "ontmoeting", name: "Plein", lat: LAT, lon: LON, time: null }] });
  assert.equal(typeof old, "object");
  assert.equal("minutes" in old.places[0], false);
  assert.equal("estimate" in old, false);
});

test("openbare route: zonder plan de vaste lijst en vaste teksten; met plan lijst, tijden en aantal uit het plan", async () => {
  const { publicStops, planTexts, publicPlaces, timeLabel } = await import("../src/route/openbaar.ts");
  const { event } = await import("../src/content/event.ts");
  // Zonder gepubliceerd plan: exact de vaste straten van 2026, geen tijden, geen vervangteksten (website 2026 ongewijzigd).
  assert.deepEqual(publicStops(null, event.route.stops).map((s) => s.name), event.route.stops);
  assert.ok(publicStops(null, event.route.stops).every((s) => s.time === null));
  assert.equal(planTexts(null), undefined);
  assert.deepEqual(publicPlaces(null), []);
  // Met plan: overgeslagen straten verdwijnen, de volgorde en tijden komen uit het plan.
  const plan = {
    ...flatPlan(),
    streets: [
      { name: "Eerste", skip: false, time: "10:05", label: east(600) },
      { name: "Moeilijk", skip: true, time: null, label: east(700), note: "te smal" },
      { name: "Derde", skip: false, time: "10:50", label: east(2400) },
    ],
  };
  const stops = publicStops(plan, event.route.stops);
  assert.deepEqual(stops.map((s) => [s.name, s.time, s.index]), [["Eerste", "10:05", 0], ["Derde", "10:50", 2]]);
  const texts = planTexts(plan);
  assert.match(texts["sint.route.intro"], /door 2 straten van Oosthoek/);
  assert.match(texts["sint.praktisch.waar-tekst"], /door 2 straten van onze wijk/);
  assert.match(texts["sint.route.tijden"], /Indicatief.*Vertrek om 10\.00 uur/);
  assert.equal(timeLabel("10:05"), "10.05");
  assert.deepEqual(publicPlaces(plan), [{ kind: "pauze", name: "Pauze", time: null, minutes: 20 }]);
  // Zonder tijden geen aangepaste tijdtekst; het aantal straten volgt wel het plan.
  const noTimes = planTexts({ ...plan, streets: plan.streets.map((s) => ({ ...s, time: null })) });
  assert.equal(noTimes["sint.route.tijden"], undefined);
  assert.equal(planTexts({ ...plan, streets: [] }), undefined, "een plan zonder straten verandert niets");
});

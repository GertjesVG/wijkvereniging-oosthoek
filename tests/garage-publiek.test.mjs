// Garageverkoop, openbaar deel (B3): de publieke dataset voor kaart, flyer en lijst bevat alleen toegelaten velden, de nummers
// zijn overal gelijk, de inschrijvingsperiode volgt auto_open/auto_close, en de publieke antwoorden staan 60 s in de cache.
// Alleen fictieve gegevens; de database is een SQLite in het geheugen met alle migraties.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "node:test";
import { publicMap, registrationState } from "../src/garage/regels.ts";
import {
  LOCATION_KEYS,
  addressText,
  associationColors,
  cleanLocations,
  datasetFromPublic,
  datasetVersion,
  dateLong,
  groupLocations,
  hoursText,
  orderLocations,
  publicLocation,
} from "../src/garage/flyer/gegevens.ts";
import { MAX_TILES, buildModel, frontLayout, layoutList, SIZES, tileZoom, viewportFor } from "../src/garage/flyer/maak.ts";
import { ensureLocation, loadEvent, publicDataset, publicLocations } from "../server/garage.ts";
import { handleGaragePublic } from "../server/garage-publiek.ts";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

function d1(sqlite) {
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const item of list) results.push(await item.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of files) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  return sqlite;
}

const PERSONAL = ["Testvoornaam", "Testachternaam", "verkoper@example.org", "0400 00 00 00", "Geheime opmerking", "GV27-"];

// Een jaar met twee wijken en een paar fictieve verkopers (met naam, e-mail, telefoon en opmerking).
async function setup({ published = true } = {}) {
  const sqlite = database();
  const db = d1(sqlite);
  sqlite.exec(`INSERT INTO garage_events (id, year, title, status, event_date, start_time, end_time, texts, price_text)
    VALUES ('garageverkoop-2027', 2027, 'Garageverkoop 2027', 'gepland', '2027-05-02', '09:00', '16:00',
      '{"praktisch":"Fictieve praktische info.","sponsors":"Fictieve sponsor"}', 'Gratis (fictief)');
    INSERT INTO garage_event_associations (event_id, association_id) VALUES ('garageverkoop-2027', 'oosthoek'), ('garageverkoop-2027', 'hemelrijk');`);
  if (published) sqlite.exec("UPDATE garage_events SET map_published_at = '2027-01-01T00:00:00.000Z', flyer_published_at = '2027-01-01T00:00:00.000Z'");
  let seq = 0;
  const add = async (association, street, number, extra = {}) => {
    seq++;
    const id = Number(
      sqlite
        .prepare(
          `INSERT INTO garage_registrations (event_id, seq, reference, first_name, last_name, email, phone, participant_note, internal_note,
             association_id, street, house_number, categories, status, publish, address_notice_ack_at, address_notice_version, publication_withdrawn_at)
           VALUES ('garageverkoop-2027', ?, ?, 'Testvoornaam', 'Testachternaam', 'verkoper@example.org', '0400 00 00 00', 'Geheime opmerking', 'Geheime opmerking',
             ?, ?, ?, ?, ?, ?, ?, 'v1', ?)`,
        )
        .run(
          seq,
          `GV27-${String(seq).padStart(4, "0")}`,
          association,
          street,
          number,
          JSON.stringify(extra.categories ?? ["boeken"]),
          extra.status ?? "goedgekeurd",
          extra.publish ?? 1,
          extra.ack === null ? null : "2027-01-01T00:00:00.000Z",
          extra.withdrawn ?? null,
        ).lastInsertRowid,
    );
    const event = await loadEvent(db, "garageverkoop-2027");
    const location = await ensureLocation(db, event, id);
    if (location && extra.lat) sqlite.prepare("UPDATE garage_locations SET lat = ?, lon = ? WHERE id = ?").run(extra.lat, extra.lon, location.id);
    return { id, location };
  };
  return { sqlite, db, add, event: () => loadEvent(db, "garageverkoop-2027") };
}

const sample = (label, association, over = {}) => ({
  label,
  street: "Zandstraat",
  number: "12",
  box: null,
  association,
  color: null,
  lat: 51.33,
  lon: 4.87,
  categories: [],
  ...over,
});

// ---------- Periode: auto_open en auto_close ----------

test("registrationState: openen en sluiten volgen de periode als auto_open en auto_close aan staan", () => {
  const base = {
    status: "gepland",
    event_date: "2027-05-02",
    reg_opens_at: "2027-03-01T00:00:00.000Z",
    reg_closes_at: "2027-04-01T00:00:00.000Z",
    conditions_text: "Fictief",
    conditions_version: "v1",
    map_published_at: null,
    map_publish_at: null,
  };
  const at = (over, now) => registrationState({ ...base, ...over }, now);
  const before = "2027-02-15T12:00:00.000Z";
  const during = "2027-03-15T12:00:00.000Z";
  const after = "2027-04-15T12:00:00.000Z";
  // Zonder de velden (oude rijen, Sinterklaas-tests) en met beide aan: zoals voorheen.
  for (const over of [{}, { auto_open: 1, auto_close: 1 }]) assert.deepEqual([before, during, after].map((n) => at(over, n)), ["upcoming", "open", "closed"]);
  assert.equal(at({}, "2027-03-01T00:00:00.000Z"), "open", "begin inbegrepen");
  assert.equal(at({}, "2027-04-01T00:00:00.000Z"), "closed", "einde niet");
  // auto_open uit: de inschrijving opent niet vanzelf (ook niet als het begin voorbij is) en blijft zo tot het einde.
  assert.deepEqual([before, during, after].map((n) => at({ auto_open: 0 }, n)), ["upcoming", "upcoming", "closed"]);
  assert.deepEqual([before, during, after].map((n) => at({ auto_open: 0, auto_close: 0 }, n)), ["upcoming", "upcoming", "closed"]);
  // auto_close uit: een geopende inschrijving sluit niet vanzelf op het einde.
  assert.deepEqual([before, during, after].map((n) => at({ auto_close: 0 }, n)), ["upcoming", "open", "open"]);
  // Een beheerder zet auto_open aan en het begin op nu: ze is open.
  assert.equal(at({ auto_open: 1, reg_opens_at: during }, during), "open");
  // Altijd dicht zonder datum, periode, voorwaarden of publicatie, wat de schakelaars ook zeggen.
  for (const over of [{ event_date: null }, { reg_opens_at: null }, { conditions_text: null }, { status: "concept" }, { status: "afgesloten" }])
    assert.equal(at({ ...over, auto_open: 1, auto_close: 0 }, during), "closed");
});

// ---------- Witte lijst van velden ----------

test("publicLocation: alleen de toegelaten sleutels; naam, e-mail, telefoon, opmerking en id's verdwijnen", () => {
  const dirty = {
    ...sample("O-001", "Wijkvereniging Oosthoek"),
    firstName: "Testvoornaam",
    lastName: "Testachternaam",
    email: "verkoper@example.org",
    phone: "0400 00 00 00",
    note: "Geheime opmerking",
    participant_note: "Geheime opmerking",
    id: 7,
    registrationId: 9,
    reference: "GV27-0001",
  };
  const clean = publicLocation(dirty);
  assert.deepEqual(Object.keys(clean).sort(), [...LOCATION_KEYS].sort());
  for (const value of PERSONAL) assert.ok(!JSON.stringify(clean).includes(value), value);
  // Ongeldig: geen label, straat of nummer; een slecht type; coördinaten buiten de wereld.
  assert.equal(publicLocation({ ...dirty, label: "" }), null);
  assert.equal(publicLocation({ ...dirty, street: 5 }), null);
  assert.equal(publicLocation(null), null);
  assert.deepEqual([publicLocation({ ...dirty, lat: 400 }).lat, publicLocation({ ...dirty, lon: "x" }).lon], [null, null]);
  assert.deepEqual(cleanLocations([dirty, 5, null, { label: "x" }]).map((l) => l.label), ["O-001"]);
  assert.deepEqual(cleanLocations("geen lijst"), []);
});

test("publicMap en publicLocations geven exact dezelfde, toegelaten velden", async () => {
  const { add, db, event } = await setup();
  await add("oosthoek", "Zandstraat", "12", { lat: 51.33, lon: 4.87 });
  await add("hemelrijk", "Stadionlaan", "3", { lat: 51.31, lon: 4.83 });
  const shown = await publicLocations(db, await event());
  assert.equal(shown.length, 2);
  for (const l of shown) assert.deepEqual(Object.keys(l).sort(), [...LOCATION_KEYS].sort());
  assert.ok(!JSON.stringify(shown).match(/Testvoornaam|Testachternaam|verkoper@|0400|Geheime|GV27|"id"/));
  // De zuivere functie met een rij vol persoonsgegevens: ook daar komt alleen de witte lijst uit.
  const out = publicMap(
    true,
    [{ id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", sort: 1 }],
    [{ id: 1, association_id: "oosthoek", label: "O-001", seq: 1, street: "Zandstraat", house_number: "12", box: null, lat: 1, lon: 2, first_name: "Testvoornaam", email: "verkoper@example.org" }],
    [{ location_id: 1, status: "goedgekeurd", publish: 1, address_notice_ack_at: "x", publication_withdrawn_at: null, erased_at: null, categories: '["boeken"]', first_name: "Testvoornaam", phone: "0400 00 00 00" }],
  );
  assert.deepEqual(Object.keys(out[0]).sort(), [...LOCATION_KEYS].sort());
  assert.ok(!JSON.stringify(out).match(/Testvoornaam|verkoper@|0400/));
});

// ---------- De publieke dataset (flyer) ----------

test("publicDataset: dezelfde locaties als de openbare kaart, ook vóór publicatie; geen persoonsgegevens", async () => {
  const { add, db, event, sqlite } = await setup({ published: false });
  await add("oosthoek", "Zandstraat", "12", { lat: 51.33, lon: 4.87 });
  await add("oosthoek", "Opstal", "9");
  await add("hemelrijk", "Stadionlaan", "3", { lat: 51.31, lon: 4.83 });
  // Niet op de kaart: niet publiek, nog niet goedgekeurd, geen toestemming voor het adres, ingetrokken, geannuleerd.
  await add("oosthoek", "Verborgenstraat", "1", { publish: 0 });
  await add("oosthoek", "Nieuwstraat", "1", { status: "nieuw" });
  await add("oosthoek", "Zonderakkoordstraat", "1", { ack: null });
  await add("hemelrijk", "Ingetrokkenstraat", "1", { withdrawn: "2027-02-01T00:00:00.000Z" });
  await add("hemelrijk", "Geannuleerdstraat", "1", { status: "geannuleerd" });

  const before = await publicDataset(db, await event());
  assert.equal(before.published, false, "de kaart is nog niet gepubliceerd");
  assert.equal(before.flyerPublished, false);
  assert.deepEqual((await publicLocations(db, await event())), [], "de openbare kaart is nog leeg");
  assert.deepEqual(before.locations.map((l) => l.label), ["O-001", "O-002", "H-001"]);
  assert.deepEqual(before.locations, await publicLocations(db, await event(), true), "zelfde functie, zelfde velden");
  for (const l of before.locations) assert.deepEqual(Object.keys(l).sort(), [...LOCATION_KEYS].sort());
  assert.deepEqual(Object.keys(before.event).sort(), ["associations", "draft", "endTime", "eventDate", "period", "priceText", "registrationEnded", "startTime", "texts", "title", "year"]);
  assert.deepEqual(before.event.associations.map((a) => Object.keys(a).sort()), [["color", "id", "logo", "name"], ["color", "id", "logo", "name"]]);
  const text = JSON.stringify(before);
  for (const value of PERSONAL) assert.ok(!text.includes(value), `de dataset bevat ${value}`);
  assert.ok(!text.match(/Verborgenstraat|Nieuwstraat|Zonderakkoordstraat|Ingetrokkenstraat|Geannuleerdstraat/), "alleen wat openbaar zou zijn");

  // Na publicatie is de dataset gelijk aan de openbare kaart.
  sqlite.exec("UPDATE garage_events SET map_published_at = '2027-01-01T00:00:00.000Z', flyer_published_at = '2027-01-01T00:00:00.000Z'");
  const after = await publicDataset(db, await event());
  assert.deepEqual([after.published, after.flyerPublished], [true, true]);
  // Setup: datum niet bevestigd en jaar niet gepland: de flyer is een ontwerp; bevestigd en gepland is hij dat niet meer.
  assert.equal(before.event.draft, true);
  sqlite.exec("UPDATE garage_events SET date_confirmed = 1, status = 'gepland'");
  assert.equal((await publicDataset(db, await event())).event.draft, false);
  assert.deepEqual(after.locations, await publicLocations(db, await event()));

  // Intrekken: weg uit de dataset (en dus uit elke nieuwe flyer), het nummer van de anderen blijft.
  sqlite.prepare("UPDATE garage_registrations SET publish = 0, publication_withdrawn_at = ? WHERE street = 'Opstal'").run("2027-03-01T00:00:00.000Z");
  assert.deepEqual((await publicDataset(db, await event())).locations.map((l) => l.label), ["O-001", "H-001"]);
});

// ---------- Nummers overal gelijk ----------

const assocs = [
  { id: "oosthoek", name: "Wijkvereniging Oosthoek", color: "#24583d", logo: null },
  { id: "hemelrijk", name: "Wijk Hemelrijk", color: null, logo: null },
];
const locations = [
  sample("H-002", "Wijk Hemelrijk", { street: "Stadionlaan", number: "3", lat: 51.31, lon: 4.83 }),
  sample("O-010", "Wijkvereniging Oosthoek", { street: "Veldstraat", number: "8", box: "2" }),
  sample("O-002", "Wijkvereniging Oosthoek", { street: "Opstal", number: "9", lat: null, lon: null }),
  sample("O-001", "Wijkvereniging Oosthoek"),
  sample("H-001", "Wijk Hemelrijk", { street: "Stadionlaan", number: "1", lat: 51.311, lon: 4.831 }),
];
const event = { year: 2027, title: "Garageverkoop 2027", eventDate: "2027-05-02", startTime: "09:00", endTime: "16:00", texts: { praktisch: "Fictieve info.\n\nTweede alinea.", sponsors: "Fictieve sponsor" }, priceText: null, associations: assocs };

test("volgorde en nummers: kaart, lijst en flyer gebruiken dezelfde labels in dezelfde volgorde, ongeacht de invoer", () => {
  const expected = ["O-001", "O-002", "O-010", "H-001", "H-002"];
  assert.deepEqual(orderLocations(assocs, locations).map((l) => l.label), expected, "O-2 voor O-10: op getal, niet op tekst");
  assert.deepEqual(orderLocations(assocs, [...locations].reverse()).map((l) => l.label), expected);
  const model = buildModel({ event, locations });
  const inLists = model.groups.flatMap((g) => g.locations.map((l) => l.label));
  assert.deepEqual(inLists, expected);
  // Op de kaart staan alleen locaties met een plaats; hun labels zijn dezelfde, in dezelfde volgorde, als in de lijst.
  const onMap = model.groups.flatMap((g) => g.located.map((l) => l.label));
  assert.deepEqual(onMap, expected.filter((l) => l !== "O-002"));
  assert.equal(model.unmapped, 1);
  assert.equal(model.count, 5);
  // De adressenlijst van de flyer: elke locatie één keer, in dezelfde volgorde, op elk papierformaat.
  for (const size of [SIZES.A4, SIZES.A3]) {
    const list = layoutList(model, size);
    const labels = list.pages.flatMap((p) => p.columns.flat()).filter((i) => i.kind === "row").map((i) => i.location.label);
    assert.deepEqual(labels, expected);
  }
  assert.equal(addressText(locations[1]), "Veldstraat 8 bus 2");
});

test("lange lijst: alle nummers één keer, over meerdere pagina's en kolommen, koppen met vervolg, nooit een kop alleen onderaan", () => {
  const many = Array.from({ length: 330 }, (_, i) => sample(`O-${String(i + 1).padStart(3, "0")}`, "Wijkvereniging Oosthoek", { street: "Zandstraat", number: String(i + 1) }));
  const model = buildModel({ event, locations: many });
  const list = layoutList(model, SIZES.A4);
  assert.ok(list.pages.length > 1);
  const items = list.pages.flatMap((p) => p.columns.flat());
  assert.deepEqual(items.filter((i) => i.kind === "row").map((i) => i.location.label), many.map((l) => l.label));
  assert.ok(items.some((i) => i.kind === "head" && i.more), "een vervolgkop");
  for (const page of list.pages) for (const column of page.columns) assert.ok(column.length === 0 || column[column.length - 1].kind === "row", "een kolom eindigt niet op een kop");
});

test("flyermodel: geen persoonsgegevens, datum en uren, versie, QR naar de publieke kaart", () => {
  const model = buildModel({ event, locations, now: new Date("2027-04-20T10:30:00Z") });
  const text = JSON.stringify(model);
  for (const value of PERSONAL) assert.ok(!text.includes(value));
  assert.equal(model.dateLine, "zondag 2 mei 2027");
  assert.equal(model.hoursLine, "van 9.00 uur tot 16.00 uur");
  assert.deepEqual(model.practical, ["Fictieve info.", "Tweede alinea."]);
  assert.equal(model.sponsors, "Fictieve sponsor");
  assert.equal(model.qrUrl, "https://wijkvereniging-oosthoek.pages.dev/#/garageverkoop/kaart");
  assert.match(model.generated, /20\/04\/2027/);
  assert.equal(model.version, datasetVersion(locations));
  // Zonder datum, uren of teksten: niets verzonnen.
  const bare = buildModel({ event: { ...event, eventDate: null, startTime: null, endTime: null, texts: {} }, locations: [] });
  assert.deepEqual([bare.dateLine, bare.hoursLine, bare.practical, bare.sponsors, bare.count], ["Datum volgt", null, [], null, 0]);
});

test("versie: dezelfde gegevens geven dezelfde versie, een wijziging of intrekking een andere", () => {
  const v = datasetVersion(locations);
  assert.match(v, /^[0-9A-F]{6}$/);
  assert.equal(datasetVersion([...locations].reverse()), v);
  assert.notEqual(datasetVersion(locations.slice(1)), v);
  assert.notEqual(datasetVersion(locations.map((l, i) => (i ? l : { ...l, number: "99" }))), v);
});

test("wijkkleuren: een wijk zonder kleur krijgt een andere kleur dan de andere wijk", () => {
  const colors = associationColors(assocs, locations);
  assert.equal(colors.get("Wijkvereniging Oosthoek"), "#24583d");
  assert.notEqual(colors.get("Wijk Hemelrijk"), colors.get("Wijkvereniging Oosthoek"));
  assert.match(colors.get("Wijk Hemelrijk"), /^#[0-9a-f]{6}$/);
  assert.deepEqual(groupLocations(assocs, locations).map((g) => [g.association.name, g.locations.length]), [["Wijkvereniging Oosthoek", 3], ["Wijk Hemelrijk", 2]]);
  // Een wijk zonder locaties blijft in de legende.
  assert.deepEqual(groupLocations(assocs, locations.slice(0, 1)).map((g) => g.locations.length), [0, 1]);
});

test("datum en uren in gewone woorden; ontbrekend = Datum volgt", () => {
  assert.equal(dateLong("2027-05-02"), "zondag 2 mei 2027");
  assert.equal(dateLong(null), "Datum volgt");
  assert.equal(dateLong("2027-13-45"), "Datum volgt");
  assert.deepEqual([hoursText("09:00", "16:30"), hoursText("09:00", null), hoursText(null, "16:00"), hoursText(null, null)], ["van 9.00 uur tot 16.30 uur", "vanaf 9.00 uur", "tot 16.00 uur", null]);
});

test("datasetFromPublic: de openbare website-antwoorden worden dezelfde dataset; zonder evenement niets", () => {
  const garage = { year: 2027, id: "garageverkoop-2027", title: "Garageverkoop 2027", eventDate: "2027-05-02", startTime: "09:00", endTime: "16:00", associations: assocs, texts: {}, priceText: null, mapPublic: true, flyerPublished: true };
  const data = datasetFromPublic(garage, [{ ...locations[0], email: "verkoper@example.org" }]);
  assert.deepEqual(Object.keys(data.event).sort(), ["associations", "endTime", "eventDate", "period", "priceText", "registrationEnded", "startTime", "texts", "title", "year"]);
  assert.deepEqual(Object.keys(data.locations[0]).sort(), [...LOCATION_KEYS].sort());
  assert.deepEqual([data.published, data.flyerPublished], [true, true]);
  assert.equal(datasetFromPublic({ ...garage, year: null, title: null }, []), null);
});

// ---------- Indeling en kaartuitsnede ----------

test("voorkant: de vakken liggen binnen de pagina en overlappen niet; een overzichtskaart alleen bij meer dan één wijk", () => {
  for (const size of [SIZES.A4, SIZES.A3])
    for (const maps of [0, 1, 2, 3, 4]) {
      const layout = frontLayout(maps, size);
      const boxes = [...(layout.overview ? [layout.overview] : []), ...layout.details, layout.bottom];
      assert.equal(layout.overview !== null, maps > 1);
      assert.equal(layout.details.length, Math.max(1, maps));
      for (const b of boxes) assert.ok(b.x >= 0 && b.y >= layout.header.h && b.x + b.w <= size.width + 0.01 && b.y + b.h <= size.height + 0.01 && b.w > 50 && b.h > 50, `${maps} ${JSON.stringify(b)}`);
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          assert.ok(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01, `overlap ${i}/${j} bij ${maps} kaarten`);
        }
    }
});

test("kaartuitsnede: alle punten erin, ook bij één punt; nooit meer dan het maximum aantal tegels", () => {
  const points = [{ lat: 51.331, lon: 4.868 }, { lat: 51.327, lon: 4.874 }];
  for (const [w, h] of [[800, 600], [2400, 1900], [300, 500]]) {
    const view = viewportFor(points, w, h, 30);
    for (const p of points) {
      const x = (((p.lon + 180) / 360) - view.left) * view.scale;
      assert.ok(x >= 0 && x <= w, `x ${x}`);
    }
    const z = tileZoom(view);
    assert.ok(z >= 8 && z <= 18);
    const n = 2 ** z;
    const tilesX = Math.floor((view.left + w / view.scale) * n) - Math.floor(view.left * n) + 1;
    const tilesY = Math.floor((view.top + h / view.scale) * n) - Math.floor(view.top * n) + 1;
    assert.ok(tilesX * tilesY <= MAX_TILES, `${tilesX * tilesY} tegels`);
  }
  const single = viewportFor([points[0]], 800, 600, 30);
  assert.ok(Number.isFinite(single.scale) && single.scale > 0, "één punt geeft een bruikbare uitsnede");
});

// ---------- Cache (Cache API, 60 s) ----------

const originalCaches = globalThis.caches;
afterEach(() => {
  if (originalCaches === undefined) delete globalThis.caches;
  else globalThis.caches = originalCaches;
});

function fakeCache() {
  const store = new Map();
  return {
    puts: 0,
    async match(request) {
      const hit = store.get(request.url);
      return hit ? hit.clone() : undefined;
    },
    async put(request, response) {
      this.puts++;
      store.set(request.url, response);
    },
  };
}

test("cache: de kaart en het evenement staan kort in de cache; no-cache en een ander zoekdeel veranderen niets aan de sleutel", async () => {
  const { sqlite, db, add } = await setup();
  const first = await add("oosthoek", "Zandstraat", "12", { lat: 51.33, lon: 4.87 });
  await add("hemelrijk", "Stadionlaan", "3", { lat: 51.31, lon: 4.83 });
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  const env = { DB: db };
  const get = (path, headers = {}) => handleGaragePublic(new Request(`https://example.test${path}`, { headers }), env, path.split("?")[0].split("/").slice(3).filter(Boolean));
  const labels = async (response) => (await response.json()).map((l) => l.label);

  const one = await get("/api/garageverkoop/2027/kaart");
  assert.deepEqual([one.status, one.headers.get("x-garage-cache"), one.headers.get("cache-control")], [200, "MISS", "public, max-age=60"]);
  assert.deepEqual(await labels(one), ["O-001", "H-001"]);

  // Een locatie wordt ingetrokken: wie de cache gebruikt ziet nog de oude kaart (hoogstens 60 s), met een ander zoekdeel ook.
  sqlite.prepare("UPDATE garage_registrations SET publish = 0, publication_withdrawn_at = ? WHERE id = ?").run("2027-03-01T00:00:00.000Z", first.id);
  const cached = await get("/api/garageverkoop/2027/kaart?x=willekeurig");
  assert.equal(cached.headers.get("x-garage-cache"), "HIT");
  assert.deepEqual(await labels(cached), ["O-001", "H-001"]);
  assert.equal(cache.puts, 1);
  // Een harde vernieuwing (no-cache) leest opnieuw en ververst de cache: de ingetrokken locatie is weg.
  const fresh = await get("/api/garageverkoop/2027/kaart", { "Cache-Control": "no-cache" });
  assert.equal(fresh.headers.get("x-garage-cache"), "BYPASS");
  assert.deepEqual(await labels(fresh), ["H-001"]);
  assert.deepEqual(await labels(await get("/api/garageverkoop/2027/kaart")), ["H-001"], "daarna ziet iedereen de nieuwe stand");

  // Het evenement zelf staat ook in de cache; geen antwoord (404) wordt nooit bewaard.
  const event1 = await get("/api/garageverkoop");
  assert.deepEqual([event1.status, event1.headers.get("x-garage-cache"), (await event1.json()).flyerPublished], [200, "MISS", true]);
  assert.equal((await get("/api/garageverkoop")).headers.get("x-garage-cache"), "HIT");
  const puts = cache.puts;
  sqlite.exec("UPDATE garage_events SET map_published_at = NULL, map_publish_at = NULL");
  const gone = await get("/api/garageverkoop/2027/kaart", { "Cache-Control": "no-cache" });
  assert.equal(gone.status, 404);
  assert.equal(cache.puts, puts, "een 404 komt niet in de cache");

  // Zonder Cache API (lokaal, tests) gewoon vers.
  delete globalThis.caches;
  const plain = await get("/api/garageverkoop");
  assert.deepEqual([plain.status, plain.headers.get("x-garage-cache")], [200, "OFF"]);
});

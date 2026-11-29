import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { verifiedPublicUrl } from "../src/content/public-website.ts";
import { event } from "../src/content/event.ts";
import { reglement } from "../src/content/reglement.ts";
import { sinterklaasRegistration } from "../src/inschrijving/evenementen.ts";
import { sponsorLogos } from "../src/content/sponsor-logos.ts";
import { addressOnly, sponsorMapUrl } from "../src/content/sponsor-kaart.ts";
const sponsors = JSON.parse(
  readFileSync(
    new URL("../src/content/sponsors.json", import.meta.url),
    "utf8",
  ),
);
// ZEEPVENTJE stond van 17 tot 19 november 2026 niet op de sponsorlijst; sinds 19 november weer (opdracht Gert): 33 sponsors.
test("33 unieke officiële sponsors met echte brongegevens", () => {
  assert.equal(sponsors.length, 33);
  assert.equal(new Set(sponsors.map((s) => s.name)).size, 33);
  // Eén keer, met dezelfde gegevens als vóór 17 november.
  assert.deepEqual(
    sponsors.filter((s) => /zeepventje/i.test(s.name)),
    [
      {
        name: "ZEEPVENTJE",
        category: "Onderhouds- en schoonmaakproducten",
        address: "Opstal 7, Beerse",
        phones: [],
        email: "zeepventje@skynet.be",
        website: null,
      },
    ],
  );
  for (const s of sponsors) {
    assert.ok(s.name.length);
    assert.ok(s.address.includes(","));
    assert.ok(Array.isArray(s.phones));
    assert.ok(s.email === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email));
  }
  assert.equal(sponsors[0].name, "ZEEPVENTJE");
  assert.equal(sponsors[1].name, "Delaplace Tuinen");
  assert.equal(sponsors[32].name, "Stef Nuyens");
  assert.equal(sponsors[5].name, "Herenkapsalon Dooley’s");
});

test("alleen de 20 bevestigde eigen sponsorwebsites worden aangeboden", () => {
  const report = readFileSync(
    new URL(
      "../../../Documentatie/oosthoek-sponsors-websites-onderzoek.md",
      import.meta.url,
    ),
    "utf8",
  );
  const confirmed = new Map();
  for (const line of report.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells[3] !== "✅") continue;
    // Het onderzoek van 1 november gebruikt de naam van toen; Stevens heet sinds 16 november "Zwembaden Stevens J.".
    const renamed = {
      "Aerts (Grafzerken)": "Aerts",
      "Polyesterwerken Stevens J.": "Zwembaden Stevens J.",
    };
    const name = renamed[cells[2]] ?? cells[2];
    const url = cells[4].match(/\[Website\]\((https:\/\/[^)]+)\)/)?.[1];
    assert.ok(url);
    confirmed.set(name, url);
  }
  assert.equal(confirmed.size, 20);
  for (const sponsor of sponsors)
    assert.equal(
      sponsor.website,
      confirmed.get(sponsor.name) ?? null,
      sponsor.name,
    );
  assert.equal(
    sponsors.find((s) => s.name === "Tegeldiscount").address,
    "Turnhoutsebaan 132, Oostmalle",
  );
  assert.equal(
    sponsors.find((s) => s.name === "Zwembaden Stevens J.").address,
    "Steenbakkersdam 19B, 2340 Beerse",
  );
  assert.equal(
    sponsors.find((s) => s.name === "Zwembaden Stevens J.").category,
    "Zwembaden, zwemvijvers en vijvers",
  );
  assert.equal(
    sponsors.find((s) => s.name === "Bouwwerken Rombouts").address,
    "Ketelaarstraat 129, 2340 Beerse",
  );
  assert.equal(
    sponsors.find((s) => s.name === "Gipsmachinecenter G.M.C.").address,
    "Leemstraat 42, Beerse",
  );
});

test("sponsoradressen: 33 gecodeerde Google Maps-links met het volledige gepubliceerde adres", () => {
  const urls = new Set();
  for (const sponsor of sponsors) {
    const url = new URL(sponsorMapUrl(sponsor));
    assert.equal(`${url.origin}${url.pathname}`, "https://www.google.com/maps/search/");
    assert.equal(url.searchParams.get("api"), "1");
    const query = url.searchParams.get("query");
    assert.ok(query.endsWith(`${sponsor.address}, België`), sponsor.name);
    // Waar Google op de naam een ander adres of bedrijf toont, staat de naam niet in de zoekopdracht.
    assert.equal(query.includes(sponsor.name), !addressOnly.has(sponsor.name), sponsor.name);
    urls.add(url.href);
  }
  assert.equal(urls.size, 33);
  for (const name of addressOnly) assert.ok(sponsors.some((s) => s.name === name), name);
});

test("25 sponsorlogo’s op naam gekoppeld en als eigen bestand aanwezig; 8 sponsors krijgen een naamplaat", () => {
  const names = new Set(sponsors.map((s) => s.name));
  assert.equal(Object.keys(sponsorLogos).length, 25);
  // Het logo van ZEEPVENTJE is sinds 19 november 2026 terug: byte-gelijk aan het bestand van vóór 15 november.
  assert.equal(
    createHash("sha256")
      .update(readFileSync(new URL("../public/assets/sponsor-zeepventje.webp", import.meta.url)))
      .digest("hex"),
    "6151c577a17e5951800169523c7ab143eb78cfb3ad938c2cf335c2dd5170aa3f",
  );
  for (const [name, logo] of Object.entries(sponsorLogos)) {
    assert.ok(names.has(name), name);
    assert.match(logo.file, /^sponsor-[a-z0-9-]+\.(webp|svg)$/);
    const file = new URL(`../public/assets/${logo.file}`, import.meta.url);
    assert.ok(existsSync(file), logo.file);
    assert.ok(logo.width > 0 && logo.height > 0, name);
    if (logo.backdrop) assert.match(logo.backdrop, /^#[0-9a-f]{6}$/);
    // Een klein bestand wordt niet groter getoond dan het is.
    if (logo.maxWidth) assert.ok(logo.maxWidth <= logo.width, name);
    // Een externe svg: geen scripts, geen verwijzingen naar buiten.
    if (logo.file.endsWith(".svg"))
      assert.doesNotMatch(
        readFileSync(file, "utf8"),
        /<script|href\s*=|url\(|<image|<foreignObject|\son[a-z]+\s*=/i,
        logo.file,
      );
  }
  assert.deepEqual(
    sponsors.filter((s) => !sponsorLogos[s.name]).map((s) => s.name),
    [
      "Taxi Adrienne EDLIH",
      "GNP",
      "Tegeldiscount",
      "Garage Peeters Wim",
      "Scheyltjens Wim",
      "Grafico Printing",
      "SIS",
      "Selouco",
    ],
  );
});

test("flyer en diploma’s zijn geen openbare bestanden; originelen blijven behouden", () => {
  for (const file of [
    "downloads/sinterklaas-flyer.pdf",
    "downloads/hulp-pietendiploma.pdf",
    "downloads/hulp-pietendiploma.png",
    "assets/diploma.webp",
  ])
    assert.equal(
      existsSync(new URL("../public/" + file, import.meta.url)),
      false,
      file,
    );
  for (const file of [
    "Oosthoek_Sinterklaas_Dubbelzijdig_Kleurwedstrijd_A4.pdf",
    "Sinterklaas_diploma_A4_voorkant_achterkant_gelijk_groter_min_snijverlies (1).pdf",
    "Feestelijk Hulp-Pietendiploma met Sinterklaas.png",
  ])
    assert.equal(
      existsSync(new URL("../../../" + file, import.meta.url)),
      true,
      file,
    );
});

test("QR-doel is alleen het bevestigde vaste Sinterklaas-adres", () => {
  assert.equal(
    verifiedPublicUrl(event.publicWebsite),
    "https://wijkvereniging-oosthoek.pages.dev/sinterklaas/",
  );
  for (const url of [
    null,
    "http://localhost:5173/",
    "https://127.0.0.1/",
    "https://preview.local/",
    "https://preview.trycloudflare.com/",
    "https://demo.ngrok-free.app/",
    "geen adres",
  ])
    assert.equal(verifiedPublicUrl({ url, verified: true }), null);
  assert.equal(
    verifiedPublicUrl({
      url: "https://oosthoek.example.org/",
      verified: false,
    }),
    null,
  );
  assert.equal(
    verifiedPublicUrl({ url: "https://oosthoek.example.org/", verified: true }),
    "https://oosthoek.example.org/",
  );
});
test("downloads zijn bytegelijk aan de originele documenten", () => {
  const files = [["kleurplaat.pdf", "Oosthoek_Sinterklaas_Kleurplaat_A4.pdf"]];
  const hash = (b) => createHash("sha256").update(b).digest("hex");
  for (const [copy, original] of files)
    assert.equal(
      hash(
        readFileSync(new URL("../public/downloads/" + copy, import.meta.url)),
      ),
      hash(readFileSync(new URL("../../../" + original, import.meta.url))),
      copy,
    );
});

test("officieel wedstrijdreglement: verkorte tekst in vijf onderdelen letterlijk, met het anker van het inschrijfformulier", () => {
  assert.equal(reglement.title, "Wedstrijdreglement – Sinterklaas Oosthoek 2026");
  assert.equal(reglement.organiser, "VZW Wijkvereniging Oosthoek");
  assert.equal(reglement.eventDate, "zaterdag 28 november 2026");
  assert.deepEqual(reglement.articles.map((a) => a.title), [
    "1. Deelname",
    "2. Inschrijving",
    "3. Kleurwedstrijd en cadeautjes",
    "4. Controle en eerlijkheid",
    "5. Privacy en akkoord",
  ]);
  const text = reglement.articles.flatMap((a) => a.body.flat()).join("\n");
  // Leeftijdsgrens, co-ouderschap, één keer per kind, voorraad en adrescontrole: zoals het formulier en de server werken.
  for (const must of [
    "kinderen van 0 tot en met 12 jaar op 28 november 2026, van wie minstens één ouder of wettelijke voogd in Wijk Oosthoek woont.",
    "Dit geldt ook bij gescheiden ouders of co-ouderschap. Het kind hoeft niet op dat adres gedomicilieerd te zijn.",
    "Elk kind mag slechts één keer deelnemen.",
    "Er geldt maximaal één cadeautje per deelnemend kind, afhankelijk van de beschikbare voorraad.",
    "De vereniging mag bij twijfel een adres of dubbele inschrijving controleren.",
    "Zonder akkoord is inschrijven niet mogelijk.",
  ])
    assert.ok(text.includes(must), must);
  assert.equal(reglement.signature, "VZW Wijkvereniging Oosthoek – Beerse");
  // Eén reglement: alleen deze component toont het, op de kleurwedstrijdpagina.
  const pages = readFileSync(new URL("../src/Pages.tsx", import.meta.url), "utf8");
  assert.equal(pages.split("<Reglement />").length, 2);
  // Het formulier linkt naar "#/kleurwedstrijd?reglement"; App.tsx scrolt naar het element met dat id.
  assert.equal(sinterklaasRegistration.rules.href, "#/kleurwedstrijd?reglement");
  const components = readFileSync(
    new URL("../src/components.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(components.includes('id="reglement"'));
  assert.ok(
    !components.includes("event.rules"),
    "het oude korte regelblok is vervangen",
  );
});

test("centrale privacyverklaring: juiste rechtsgronden en verplichte informatie, geen beloftes die de werking niet waarmaakt", () => {
  const source = readFileSync(new URL("../src/wijk/Privacy.tsx", import.meta.url), "utf8");
  const privacy = source.replace(/\s+/g, " ");
  const part = (id) => {
    const from = privacy.indexOf(`<Section id="${id}">`);
    assert.ok(from > 0, id);
    return privacy.slice(from, privacy.indexOf("</Section>", from));
  };
  // Twaalf onderdelen, elk met een anker voor de inhoudsopgave en de verwijzingen vanuit de site.
  const ids = [...source.matchAll(/^\s*\["([a-z-]+)", "/gm)].map((m) => m[1]);
  assert.deepEqual(ids, ["verantwoordelijke", "website", "sinterklaas", "activiteiten", "publicaties", "lief-en-leed", "sponsors", "ontvangers", "bewaring", "rechten", "contact", "wijzigingen"]);
  for (const id of ids) part(id);
  for (const must of [
    "Bij Wijkvereniging Oosthoek vinden we het belangrijk dat iedereen zich welkom en gerespecteerd voelt. Daarom gaan we ook zorgvuldig om met je persoonsgegevens.",
    "Op deze pagina leggen we eenvoudig uit welke gegevens we gebruiken, waarom we dat doen en welke rechten je hebt.",
    "Voor onze website, activiteiten en sponsors",
    "artikel 6.1.b AVG",
    "artikel 6.1.c AVG",
    "versluierde code",
    "huwelijksjubileum",
    "behandelen we ook deze cijfers als persoonsgegevens",
    "duidelijk ongegrond of buitensporig",
    "artikel 6.1.f AVG",
    "korte notitie van een beheerder",
    "Dan blijft dat zo voor jouw inschrijving",
    "opgeslagen in de Europese Unie",
    "Alleen bevoegde personen",
    "papieren kopieën",
    "Google Ireland Limited",
    "https://www.dataprivacyframework.gov/list",
    "adequaatheidsbesluit",
    "binnen 30 dagen",
    "ongeveer twee maanden",
    "tot zes maanden",
    "Hoogstens een dag",
    "Alleen voor boekhoudstukken schrijft de wet zelf een bewaartermijn voor. De andere termijnen hieronder kozen we zelf",
    "uiterlijk tot 31 januari 2028",
    "uiterlijk drie maanden na ontvangst",
    "Uiterlijk zes maanden nadat je vraag is afgehandeld",
    "binnen drie maanden na de activiteit",
    "zo lang als de boekhoudwetgeving voorschrijft",
    "maar van de gemeente",
    "niet voor gegevens van overledenen",
    "in beginsel binnen één maand",
    "met hoogstens twee maanden verlengd",
    "Een verzoek is gratis",
  ])
    assert.ok(privacy.includes(must), must);
  // Contact: vriendelijke uitnodiging met werkende mailto; de klacht bij de GBA in één neutrale zin, geen voorwaarde.
  const contact = part("contact");
  assert.ok(contact.includes("Heb je een vraag over je gegevens, klopt er iets niet of merk je iets op aan onze website? Laat het ons gerust weten. We bekijken je bericht zorgvuldig en zoeken graag samen naar een passende oplossing."));
  assert.ok(contact.includes("href={`mailto:${org.email}`}"));
  assert.ok(contact.includes('Je hebt ook het recht om een klacht in te dienen bij de{" "} <External href="https://www.gegevensbeschermingsautoriteit.be">Gegevensbeschermingsautoriteit</External>.'));
  // Rechten: alle zes, plus intrekken; bezwaar alleen waar gerechtvaardigd belang geldt.
  const rights = part("rechten");
  for (const must of ["inzage", "verbetering", "verwijdering", "beperking", "bezwaar", "overdraagbaarheid", "intrekken van je toestemming", "Ouders en voogden"])
    assert.ok(rights.includes(must), must);
  // Sponsors: openbare vermelding op toestemming, intrekken eenvoudig, geen terugwerkende kracht; geen tweede grond ernaast.
  const sponsors = part("sponsors");
  for (const must of ["openbare sponsorpagina", "persoonsgegevens", "artikel 6.1.a AVG", "altijd eenvoudig intrekken, zonder een reden te geven", "doet geen afbreuk", "eigen website van de sponsor"])
    assert.ok(sponsors.includes(must), must);
  assert.ok(!sponsors.includes("6.1.f") && !sponsors.includes("gerechtvaardigd belang"), "sponsors: één grond");
  // Komende activiteiten: niets verzonnen; publicaties zijn een apart doel, niet inbegrepen in deelname.
  assert.ok(part("activiteiten").includes("liggen de datum en de manier van inschrijven nog niet vast"));
  // Kleurplatengalerij (GO Gert 29-11-2026): uitsluitend kleurplaten zonder persoonsgegevens; geen foto's of uitslagen.
  assert.ok(part("publicaties").includes("uitsluitend de ingekleurde kleurplaat zelf, zonder persoonsgegevens en zonder"));
  assert.ok(!/foto|uitslag/i.test(part("publicaties")));
  // Toestemming blijft alleen de grond van oude inschrijvingen; geen beweringen die de werking niet waarmaakt.
  // Niets wat de vereniging niet bevestigde: geen betalingen, geen Facebook, geen versleuteling die er niet is.
  for (const never of ["Dat doen we met je toestemming", "anoniem", "onomkeerbaar", "als verwerker", "GDPR-proof", "AVG-proof", "verzamelen geen", "binnen België", "delen nooit", "nooit gedeeld", "betaling", "Facebook", "versleuteld afgeleid", "waar dat nodig is", "nog geen vaste"])
    assert.ok(!privacy.includes(never), never);
  // Ook het beheer noemt de bewaarde cijfers niet anoniem: het inschrijvingsnummer blijft erbij staan.
  const dashboard = readFileSync(new URL("../src/beheer/Dashboard.tsx", import.meta.url), "utf8");
  assert.ok(!/anonieme/i.test(dashboard), "beheer: anonieme");
});

test("cadeauactie en kleurwedstrijd: inschrijving is open; niets over jury of winnaars zolang de vereniging dat niet bevestigde", () => {
  // De paginateksten staan sinds het tekstbeheer in src/content/teksten.ts.
  const pages = ["../src/Pages.tsx", "../src/content/teksten.ts"]
    .map((file) => readFileSync(new URL(file, import.meta.url), "utf8"))
    .join("\n")
    .replace(/\s+/g, " ");
  assert.ok(!pages.includes("zodra deze opengaat"));
  assert.ok(pages.includes("via het formulier op deze pagina"));
  assert.ok(!/jury|winnaar/i.test(pages));
  const text = reglement.articles.flatMap((a) => a.body.flat()).join("\n");
  assert.ok(!/jury|winnaar/i.test(text));
  assert.ok(text.includes("afhankelijk van de beschikbare voorraad"));
});

test("route 2026: de 24 bevestigde straten in volgorde, vertrek met definitief adres, kaart per straat", () => {
  // Letterlijk de definitieve volgorde van de vereniging (Gert, 3 november 2026).
  const confirmed = [
    "Gorenstraat", "Veldstraat", "Huffelenstraat", "Paddesteenstraat", "Zandstraat", "Veerpontstraat",
    "Leemstraat", "Rozenstraat", "Daliastraat", "Tulpenstraat", "Boterbloemstraat", "Asterstraat",
    "Leliestraat", "Korenbloemstraat", "Violierstraat", "Steenovensstraat", "Beukenlaan", "Kattespoelstraat",
    "Frans Lauwersstraat", "Jan Vaertenstraat", "Dr. Paul Janssenstraat", "Opstal", "Scheperstraat", "Oosteneinde",
  ];
  assert.deepEqual(event.route.stops, confirmed);
  assert.equal(event.date, "2026-11-28");
  // Vertrekplaats van Gert, 22 november 2026: het wijkhuis in Oosteneinde bij de brug, niet het zeteladres Opstal 5.
  assert.equal(
    event.departure,
    "Vertrek om 10.30 uur aan Wijkhuis Oosthoek, Oosteneinde, bij de kanaalbrug, 2340 Beerse.",
  );
  assert.doesNotMatch(event.departure, /Opstal/);
  assert.equal(event.route.transport, "Huifkar met paarden");
  assert.equal(
    event.route.turnNote,
    "In straten waar de huifkar moeilijk kan draaien, vragen we bewoners om aan het begin van de straat te komen.",
  );
  // Tot Gert de getekende rijweg nakeek, blijft de kaart "indicatief".
  assert.equal(event.route.mapChecked, false);
  // Alle straten van de rondrit liggen in wijk Oosthoek volgens de gemeentelijst (Steenovensstraat deels).
  const area = sinterklaasRegistration.area;
  for (const street of confirmed)
    assert.ok(area.streets.includes(street) || street in area.partialStreets, street);

  const map = JSON.parse(readFileSync(new URL("../src/content/route-kaart.json", import.meta.url), "utf8"));
  assert.match(map.bron, /OpenStreetMap/);
  assert.deepEqual(map.straten.map((s) => s.naam), confirmed);
  // Binnen Beerse-Oosthoek: geen verschoven of verwisselde coördinaten.
  const inArea = ([lat, lon]) => lat > 51.31 && lat < 51.345 && lon > 4.85 && lon < 4.895;
  for (const s of map.straten) {
    assert.ok(s.lijnen.length > 0 && s.lijnen.every((l) => l.length >= 2 && l.every(inArea)), s.naam);
    assert.ok(inArea(s.label), s.naam);
  }
  for (const v of map.verbindingen) {
    assert.ok(Number.isInteger(v.na) && v.na >= 1 && v.na < confirmed.length);
    assert.ok(v.via.length > 0 && v.via.every((name) => !confirmed.includes(name)), "alleen wegen buiten de route");
    assert.ok(v.lijnen.every((l) => l.length >= 2 && l.every(inArea)));
  }
  // Vertrek: het wijkhuis (zelfde punt als de wijkhuiskaart), aanloop over de brug en langs het kanaal aan de
  // Dijkstraatkant, eindigend precies op een knooppunt van straat 1.
  const start = map.vertrek;
  assert.deepEqual(start.punt, [51.32974, 4.86997]);
  assert.equal(start.naar, 1);
  assert.equal(start.lijnen.length, 1);
  const lead = start.lijnen[0];
  assert.ok(lead.length >= 2 && lead.every(inArea));
  // Begint op Oosteneinde naast het wijkhuis (± 20 m), ten noorden van het kanaal.
  const meters = ([a, b], [c, d]) => Math.hypot((a - c) * 111320, (b - d) * 111320 * Math.cos((51.33 * Math.PI) / 180));
  assert.ok(meters(lead[0], start.punt) < 30);
  // Steekt het kanaal één keer over (brug, lengtegraad ± 4.8702) en blijft daarna aan de zuidkant (Dijkstraat).
  // Het kanaal loopt hier van (51.32940, 4.87020) naar (51.33029, 4.87818).
  const canalLat = (lon) => 51.3294 + ((lon - 4.8702) * (51.33029 - 51.3294)) / (4.87818 - 4.8702);
  const north = lead.map(([lat, lon]) => lat > canalLat(lon));
  assert.equal(north[0], true);
  assert.equal(north.findIndex((n) => !n), north.lastIndexOf(true) + 1, "maar één oversteek");
  assert.ok(lead.filter(([, lon]) => lon > 4.8705).every(([lat, lon]) => lat < canalLat(lon)), "Dijkstraatkant");
  const firstStreet = map.straten[0].lijnen.flat();
  assert.ok(firstStreet.some(([lat, lon]) => lat === lead.at(-1)[0] && lon === lead.at(-1)[1]), "sluit aan op straat 1");
  // Eén plek voor de stratenlijst: geen tweede kopie in de andere pagina's of de startpagina.
  for (const file of ["../src/Pages.tsx", "../src/Home.tsx", "../src/components.tsx", "../src/content/teksten.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!source.includes("Paddesteenstraat"), file);
  }
});

test("publieke site: geen vaste grens van 150 en geen aantal vrije plaatsen, wel maximaal één cadeautje per kind", () => {
  for (const file of ["../src/Pages.tsx", "../src/Home.tsx", "../src/content/teksten.ts", "../src/inschrijving/RegistrationForm.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /150 cadeau|plaatsen vrij|Nog \$\{giftCount|laatste plaatsen|onbeperkt/i, file);
  }
  const form = readFileSync(new URL("../src/inschrijving/RegistrationForm.tsx", import.meta.url), "utf8");
  assert.ok(form.includes("is er maximaal één cadeautje"));
  assert.equal(sinterklaasRegistration.defaultCapacity, null);
});

// Beheernavigatie (B2): welke onderdelen elke rol ziet, en dat alle oude #-adressen van Sinterklaasbeheer blijven werken.
// Het menu is geen beveiliging (de server controleert elke aanvraag); dit bewaakt alleen wat getoond wordt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GARAGE_NAV, NAV, garageHref, garageNavFor, homeFor, routeOf, routeTitle, sectionsFor, viewOf } from "../src/beheer/navigatie.ts";

const ids = (role) => sectionsFor(role).map((s) => s.id);
const garageViews = (role) => garageNavFor(role).flatMap((g) => g.items.map((i) => i.view));

test("hoofdbeheerder ziet alle vijf onderdelen, in de afgesproken volgorde", () => {
  assert.deepEqual(ids("hoofdbeheerder"), ["sinterklaas", "garage", "website", "statistieken", "gebruikers"]);
  assert.deepEqual(
    sectionsFor("hoofdbeheerder").map((s) => s.label),
    ["Sinterklaasbeheer", "Garageverkoop", "Websitebeheer", "Bezoekersstatistieken", "Gebruikersbeheer"],
  );
});

test("garagebeheerder en alleen lezen zien uitsluitend Garageverkoop", () => {
  assert.deepEqual(ids("garage_beheerder"), ["garage"]);
  assert.deepEqual(ids("alleen_lezen"), ["garage"]);
});

test("Garageverkoop: alle dertien onderdelen voor de hoofdbeheerder", () => {
  assert.deepEqual(garageViews("hoofdbeheerder"), [
    "dashboard", "instellingen", "planning", "historiek", "wijken", "straten", "inschrijvingen", "deelnemers", "kaart", "verkoopkaart", "flyer", "communicatie", "verzendhistoriek",
  ]);
  assert.equal(GARAGE_NAV.flatMap((g) => g.items).length, 13);
});

test("Garageverkoop: een garagebeheerder ziet alles om de eigen deelnemers te beheren", () => {
  assert.deepEqual([...garageViews("garage_beheerder")].sort(), [...garageViews("hoofdbeheerder")].sort());
});

test("Garageverkoop: alleen lezen ziet geen deelnemers, geen communicatie en geen instellingen", () => {
  assert.deepEqual(garageViews("alleen_lezen"), ["dashboard", "historiek", "verkoopkaart", "flyer"]);
  for (const hidden of ["inschrijvingen", "deelnemers", "kaart", "instellingen", "communicatie", "verzendhistoriek", "wijken", "straten", "planning"])
    assert.ok(!garageViews("alleen_lezen").includes(hidden), hidden);
  // Lege groepen vallen weg.
  assert.ok(garageNavFor("alleen_lezen").every((g) => g.items.length > 0));
  assert.ok(!garageNavFor("alleen_lezen").some((g) => g.title === "Deelnemers" || g.title === "Wijken"));
});

test("Sinterklaasbeheer: de vijf groepen met alle onderdelen blijven bestaan", () => {
  assert.deepEqual(NAV.map((g) => g.title), ["Evenement", "Website", "Route en GPS", "Communicatie", "Instellingen"]);
  const views = NAV.flatMap((g) => g.items.map((i) => i.view));
  for (const view of [
    "dashboard", "instellingen", "planning", "inschrijvingen", "kaart", "historiek", "kleurwedstrijd", "galerij", "afbeeldingen", "bedankpagina", "teksten",
    "gps", "routes", "route-editor", "downloads", "communicatie", "nieuwsbrief", "verzendhistoriek", "privacy", "bewaren", "opslag", "verbinding",
  ])
    assert.ok(views.includes(view), view);
  // De teksten heten nu Sinterklaasteksten; de bezoekersstatistieken staan op het hoofdniveau.
  assert.equal(NAV.flatMap((g) => g.items).find((i) => i.view === "teksten").label, "Sinterklaasteksten");
  assert.ok(!views.includes("statistieken"));
});

test("alle oude adressen van Sinterklaasbeheer blijven werken", () => {
  for (const view of NAV.flatMap((g) => g.items.map((i) => i.view))) {
    assert.deepEqual(routeOf(`#${view}`, "hoofdbeheerder"), { section: "sinterklaas", view }, view);
    assert.equal(viewOf(`#${view}`), view);
  }
  assert.deepEqual(routeOf("#/inschrijvingen?x=1", "hoofdbeheerder"), { section: "sinterklaas", view: "inschrijvingen" });
  assert.deepEqual(routeOf("#sinterklaas", "hoofdbeheerder"), { section: "sinterklaas", view: "dashboard" });
  assert.deepEqual(routeOf("#kleurplaat", "hoofdbeheerder"), { section: "sinterklaas", view: "kleurwedstrijd" });
  assert.deepEqual(routeOf("", "hoofdbeheerder"), { section: "sinterklaas", view: "dashboard" });
  assert.deepEqual(routeOf("#onbekend", "hoofdbeheerder"), { section: "sinterklaas", view: "dashboard" });
});

test("de nieuwe adressen: #statistieken, #website, #gebruikers en #garage/<onderdeel>", () => {
  assert.deepEqual(routeOf("#statistieken", "hoofdbeheerder"), { section: "statistieken" });
  assert.deepEqual(routeOf("#website", "hoofdbeheerder"), { section: "website" });
  assert.deepEqual(routeOf("#gebruikers", "hoofdbeheerder"), { section: "gebruikers" });
  for (const view of garageViews("hoofdbeheerder")) {
    const route = routeOf(garageHref(view), "hoofdbeheerder");
    assert.equal(route.section, "garage");
    assert.equal(route.view, view);
    assert.equal(route.id, null);
  }
  const detail = routeOf("#garage/deelnemers/12", "garage_beheerder");
  assert.equal(detail.view, "deelnemers");
  assert.equal(detail.id, 12);
  const filtered = routeOf("#garage/inschrijvingen?status=te_controleren", "hoofdbeheerder");
  assert.equal(filtered.view, "inschrijvingen");
  assert.equal(filtered.query.get("status"), "te_controleren");
  assert.equal(routeOf("#garage", "hoofdbeheerder").view, "dashboard");
  assert.equal(routeOf("#garage/onbekend", "hoofdbeheerder").view, "dashboard");
  assert.equal(garageHref("deelnemers", 7), "#garage/deelnemers/7");
  assert.equal(garageHref("inschrijvingen", null, { status: "te_controleren" }), "#garage/inschrijvingen?status=te_controleren");
});

test("een rol die een onderdeel niet mag, valt terug op haar beginscherm", () => {
  assert.deepEqual(homeFor("hoofdbeheerder"), { section: "sinterklaas", view: "dashboard" });
  for (const role of ["garage_beheerder", "alleen_lezen"]) {
    for (const hash of ["", "#dashboard", "#inschrijvingen", "#teksten", "#statistieken", "#website", "#gebruikers", "#gps"]) {
      const route = routeOf(hash, role);
      assert.equal(route.section, "garage", `${role} ${hash}`);
      assert.equal(route.view, "dashboard", `${role} ${hash}`);
    }
  }
  // Binnen Garageverkoop: alleen lezen komt niet bij de deelnemers of de instellingen.
  for (const view of ["deelnemers", "inschrijvingen", "kaart", "instellingen", "communicatie", "wijken"]) {
    const route = routeOf(garageHref(view, 5), "alleen_lezen");
    assert.equal(route.view, "dashboard", view);
    assert.equal(route.id, null, view);
  }
  assert.equal(routeOf(garageHref("verkoopkaart"), "alleen_lezen").view, "verkoopkaart");
  assert.equal(routeOf(garageHref("deelnemers", 5), "garage_beheerder").view, "deelnemers");
});

test("paginatitels", () => {
  assert.equal(routeTitle(routeOf("#inschrijvingen", "hoofdbeheerder")), "Inschrijvingen");
  assert.equal(routeTitle(routeOf("#garage/kaart", "hoofdbeheerder")), "Deelnemers op kaart · Garageverkoop");
  assert.equal(routeTitle(routeOf("#gebruikers", "hoofdbeheerder")), "Gebruikersbeheer");
  assert.equal(routeTitle(routeOf("#website", "hoofdbeheerder")), "Websitebeheer");
  assert.equal(routeTitle(routeOf("#statistieken", "hoofdbeheerder")), "Bezoekersstatistieken");
});

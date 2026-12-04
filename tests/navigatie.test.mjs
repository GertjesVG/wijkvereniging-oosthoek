// Centrale beheernavigatie: drie groepen (Algemeen, Evenementen, Vereniging), welke onderdelen elke rol ziet, geen dubbele
// menu-onderdelen, en dat alle oude #-adressen blijven werken. Het menu is geen beveiliging (de server controleert elke
// aanvraag); dit bewaakt alleen wat getoond wordt.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMM_NAV,
  EVENTS,
  GARAGE_NAV,
  MENU,
  NAV,
  SETTINGS_NAV,
  commHref,
  garageHref,
  garageNavFor,
  homeFor,
  menuFor,
  routeOf,
  routeTitle,
  sectionsFor,
  subNavOf,
} from "../src/beheer/navigatie.ts";

const ids = (role) => sectionsFor(role).map((s) => s.id);
const garageViews = (role) => garageNavFor(role).flatMap((g) => g.items.map((i) => i.view));

test("hoofdbeheerder: Algemeen, Evenementen en Vereniging in de afgesproken volgorde", () => {
  assert.deepEqual(
    menuFor("hoofdbeheerder").map((g) => [g.title, g.items.map((i) => i.label)]),
    [
      ["Algemeen", ["Dashboard"]],
      ["Evenementen", ["Sinterklaas", "Garageverkoop", "Paasfeest", "Wijkfeest", "Jubilarissen"]],
      ["Vereniging", ["Activiteiten", "Communicatie", "Websitebeheer", "Bezoekersstatistieken", "Gebruikersbeheer", "Instellingen"]],
    ],
  );
  assert.ok(!JSON.stringify(MENU).includes("Sinterklaasbeheer"));
});

test("geen dubbele menu-onderdelen of adressen", () => {
  const labels = MENU.flatMap((g) => g.items.map((i) => i.label));
  assert.equal(new Set(labels).size, labels.length);
  const sub = [...NAV, ...GARAGE_NAV, ...COMM_NAV, ...SETTINGS_NAV];
  for (const g of sub) {
    const views = g.items.map((i) => i.view);
    assert.equal(new Set(views).size, views.length, g.title);
  }
  // Communicatie, verzendhistoriek en de algemene instellingen staan niet meer onder een evenement.
  const eventViews = [...NAV, ...GARAGE_NAV].flatMap((g) => g.items.map((i) => i.view));
  for (const hidden of ["communicatie", "nieuwsbrief", "verzendhistoriek", "privacy", "bewaren", "opslag", "verbinding"]) assert.ok(!eventViews.includes(hidden), hidden);
  assert.equal(EVENTS.filter((e) => e.state === "voorbereiding").map((e) => e.key).join(), "paasfeest,wijkfeest,jubilarissen");
});

test("Hemelrijk (garagebeheerder): alleen Garageverkoop en de mails daarvan; alleen lezen: alleen Garageverkoop", () => {
  assert.deepEqual(ids("garage_beheerder"), ["garage", "communicatie"]);
  assert.deepEqual(menuFor("garage_beheerder").map((g) => g.title), ["Evenementen", "Algemeen"]);
  assert.deepEqual(ids("alleen_lezen"), ["garage"]);
});

test("Sinterklaas: alle bestaande onderdelen blijven bestaan, in drie groepen", () => {
  assert.deepEqual(NAV.map((g) => g.title), ["Evenement", "Website", "Route en GPS"]);
  const views = NAV.flatMap((g) => g.items.map((i) => i.view));
  for (const view of ["dashboard", "instellingen", "planning", "inschrijvingen", "kaart", "historiek", "kleurwedstrijd", "galerij", "afbeeldingen", "bedankpagina", "teksten", "gps", "routes", "route-editor", "downloads"])
    assert.ok(views.includes(view), view);
  assert.equal(NAV.flatMap((g) => g.items).find((i) => i.view === "teksten").label, "Sinterklaasteksten");
});

test("Garageverkoop: twaalf onderdelen (met E-mailverbindingen); garagebeheerder ziet ze allemaal, alleen lezen vier", () => {
  assert.deepEqual(garageViews("hoofdbeheerder"), ["dashboard", "instellingen", "planning", "historiek", "wijken", "straten", "mail", "inschrijvingen", "deelnemers", "kaart", "verkoopkaart", "flyer"]);
  assert.deepEqual([...garageViews("garage_beheerder")].sort(), [...garageViews("hoofdbeheerder")].sort());
  assert.deepEqual(garageViews("alleen_lezen"), ["dashboard", "historiek", "verkoopkaart", "flyer"]);
  assert.ok(garageNavFor("alleen_lezen").every((g) => g.items.length > 0));
});

test("oude adressen blijven werken", () => {
  for (const view of NAV.flatMap((g) => g.items.map((i) => i.view)).filter((v) => v !== "dashboard" && v !== "instellingen")) {
    assert.deepEqual(routeOf(`#${view}`, "hoofdbeheerder"), { section: "sinterklaas", view }, view);
    assert.deepEqual(routeOf(`#sinterklaas/${view}`, "hoofdbeheerder"), { section: "sinterklaas", view }, view);
  }
  assert.deepEqual(routeOf("#/inschrijvingen?x=1", "hoofdbeheerder"), { section: "sinterklaas", view: "inschrijvingen" });
  assert.deepEqual(routeOf("#sinterklaas", "hoofdbeheerder"), { section: "sinterklaas", view: "dashboard" });
  assert.deepEqual(routeOf("#sinterklaas/instellingen", "hoofdbeheerder"), { section: "sinterklaas", view: "instellingen" });
  assert.deepEqual(routeOf("#kleurplaat", "hoofdbeheerder"), { section: "sinterklaas", view: "kleurwedstrijd" });
  // Communicatie en de algemene instellingen verhuisden naar Vereniging.
  assert.deepEqual(routeOf("#communicatie", "hoofdbeheerder"), { section: "communicatie", view: "berichten", eventId: null });
  assert.deepEqual(routeOf("#nieuwsbrief", "hoofdbeheerder"), { section: "communicatie", view: "berichten", eventId: null });
  assert.deepEqual(routeOf("#verzendhistoriek", "hoofdbeheerder"), { section: "communicatie", view: "historiek", eventId: null });
  assert.deepEqual(routeOf("#privacy", "hoofdbeheerder"), { section: "instellingen", view: "privacy" });
  assert.deepEqual(routeOf("#bewaren", "hoofdbeheerder"), { section: "instellingen", view: "bewaren" });
  assert.deepEqual(routeOf("#opslag", "hoofdbeheerder"), { section: "instellingen", view: "systeem" });
  assert.deepEqual(routeOf("#verbinding", "hoofdbeheerder"), { section: "instellingen", view: "systeem" });
  assert.deepEqual(routeOf("", "hoofdbeheerder"), { section: "overzicht" });
  assert.deepEqual(routeOf("#dashboard", "hoofdbeheerder"), { section: "overzicht" });
  assert.deepEqual(routeOf("#onbekend", "hoofdbeheerder"), { section: "overzicht" });
});

test("nieuwe adressen: evenementen, communicatie met context, instellingen", () => {
  for (const key of ["paasfeest", "wijkfeest", "jubilarissen", "activiteiten", "website", "statistieken", "gebruikers"]) assert.deepEqual(routeOf(`#${key}`, "hoofdbeheerder"), { section: key });
  assert.equal(commHref("berichten", "garageverkoop-2027"), "#communicatie?evenement=garageverkoop-2027");
  assert.equal(commHref("historiek"), "#communicatie/historiek");
  assert.deepEqual(routeOf(commHref("historiek", "sinterklaas-2026"), "hoofdbeheerder"), { section: "communicatie", view: "historiek", eventId: "sinterklaas-2026" });
  assert.deepEqual(routeOf("#instellingen/systeem", "hoofdbeheerder"), { section: "instellingen", view: "systeem" });
  for (const view of garageViews("hoofdbeheerder")) {
    const route = routeOf(garageHref(view), "hoofdbeheerder");
    assert.equal(route.section, "garage");
    assert.equal(route.view, view);
  }
  const detail = routeOf("#garage/deelnemers/12", "garage_beheerder");
  assert.equal(detail.view, "deelnemers");
  assert.equal(detail.id, 12);
  assert.equal(routeOf("#garage/inschrijvingen?status=te_controleren", "hoofdbeheerder").query.get("status"), "te_controleren");
  assert.equal(routeOf("#garage/communicatie", "hoofdbeheerder").view, "dashboard");
});

test("een rol die een onderdeel niet mag, valt terug op haar beginscherm", () => {
  assert.deepEqual(homeFor("hoofdbeheerder"), { section: "overzicht" });
  for (const role of ["garage_beheerder", "alleen_lezen"]) {
    for (const hash of ["", "#dashboard", "#sinterklaas", "#inschrijvingen", "#teksten", "#statistieken", "#website", "#gebruikers", "#gps", "#paasfeest", "#instellingen", "#privacy"]) {
      const route = routeOf(hash, role);
      assert.equal(route.section, "garage", `${role} ${hash}`);
      assert.equal(route.view, "dashboard", `${role} ${hash}`);
    }
  }
  // Hemelrijk mag de communicatie van Garageverkoop, niet de algemene testadressen en afmeldlijst.
  assert.equal(routeOf("#communicatie", "garage_beheerder").section, "communicatie");
  assert.equal(routeOf("#communicatie/instellingen", "garage_beheerder").view, "berichten");
  assert.equal(routeOf("#communicatie", "alleen_lezen").section, "garage");
  for (const view of ["deelnemers", "inschrijvingen", "kaart", "instellingen", "wijken"]) {
    const route = routeOf(garageHref(view, 5), "alleen_lezen");
    assert.equal(route.view, "dashboard", view);
    assert.equal(route.id, null, view);
  }
  assert.deepEqual(subNavOf(routeOf("#communicatie", "garage_beheerder"), "garage_beheerder")[0].items.map((i) => i.label), ["Berichten", "Verzendhistoriek"]);
});

test("paginatitels", () => {
  assert.equal(routeTitle(routeOf("#dashboard", "hoofdbeheerder")), "Dashboard");
  assert.equal(routeTitle(routeOf("#inschrijvingen", "hoofdbeheerder")), "Inschrijvingen · Sinterklaas");
  assert.equal(routeTitle(routeOf("#garage/kaart", "hoofdbeheerder")), "Deelnemers op kaart · Garageverkoop");
  assert.equal(routeTitle(routeOf("#gebruikers", "hoofdbeheerder")), "Gebruikersbeheer");
  assert.equal(routeTitle(routeOf("#communicatie/historiek", "hoofdbeheerder")), "Verzendhistoriek · Communicatie");
  assert.equal(routeTitle(routeOf("#instellingen/bewaren", "hoofdbeheerder")), "Bewaartermijnen · Instellingen");
  assert.equal(routeTitle(routeOf("#paasfeest", "hoofdbeheerder")), "Paasfeest");
});

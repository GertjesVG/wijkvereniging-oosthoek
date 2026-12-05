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
  garageTabsFor,
  homeFor,
  menuFor,
  routeOf,
  routeTitle,
  sectionsFor,
  subNavOf,
} from "../src/beheer/navigatie.ts";

const ids = (role) => sectionsFor(role).map((s) => s.id);
const garageViews = (role) => garageNavFor(role).flatMap((g) => g.items.map((i) => i.view));
const garageLabels = (role) => garageNavFor(role).flatMap((g) => g.items.map((i) => i.label));
const allGarageViews = GARAGE_NAV.flatMap((s) => s.tabs.map((t) => t.view));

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
  const sub = [...NAV, ...COMM_NAV, ...SETTINGS_NAV];
  for (const g of sub) {
    const views = g.items.map((i) => i.view);
    assert.equal(new Set(views).size, views.length, g.title);
  }
  assert.equal(new Set(allGarageViews).size, allGarageViews.length, "Garageverkoop: elk scherm één keer");
  // Communicatie en de algemene instellingen staan niet onder Sinterklaas; Garageverkoop heeft wel een eigen onderdeel
  // Communicatie (opdracht 04-12-2026 §4) maar geen algemene instellingen.
  const sintViews = NAV.flatMap((g) => g.items.map((i) => i.view));
  for (const hidden of ["communicatie", "nieuwsbrief", "verzendhistoriek", "privacy", "bewaren", "opslag", "verbinding"]) assert.ok(!sintViews.includes(hidden), hidden);
  for (const hidden of ["privacy", "bewaren", "opslag", "verbinding"]) assert.ok(!allGarageViews.includes(hidden), hidden);
  assert.equal(EVENTS.filter((e) => e.state === "voorbereiding").map((e) => e.key).join(), "paasfeest,wijkfeest,jubilarissen");
});

test("Hemelrijk (garagebeheerder) en alleen lezen: alleen Garageverkoop; de mails staan daarbinnen (geen dubbel menu)", () => {
  assert.deepEqual(ids("garage_beheerder"), ["garage"]);
  assert.deepEqual(menuFor("garage_beheerder").map((g) => g.title), ["Evenementen"]);
  assert.deepEqual(ids("alleen_lezen"), ["garage"]);
  assert.ok(ids("hoofdbeheerder").includes("communicatie"), "de hoofdbeheerder houdt de centrale module");
});

test("Sinterklaas: alle bestaande onderdelen blijven bestaan, in drie groepen", () => {
  assert.deepEqual(NAV.map((g) => g.title), ["Evenement", "Website", "Route en GPS"]);
  const views = NAV.flatMap((g) => g.items.map((i) => i.view));
  for (const view of ["dashboard", "instellingen", "planning", "inschrijvingen", "kaart", "historiek", "kleurwedstrijd", "galerij", "afbeeldingen", "bedankpagina", "teksten", "gps", "routes", "route-editor", "downloads"])
    assert.ok(views.includes(view), view);
  assert.equal(NAV.flatMap((g) => g.items).find((i) => i.view === "teksten").label, "Sinterklaasteksten");
});

test("Garageverkoop: zeven vaste onderdelen in de afgesproken volgorde (opdracht §4); alleen lezen ziet er drie", () => {
  const seven = ["Overzicht", "Inschrijvingen", "Deelnemers op kaart", "Communicatie", "Publieke kaart en flyer", "Jaarplanning", "Instellingen"];
  assert.deepEqual(garageLabels("hoofdbeheerder"), seven);
  assert.deepEqual(garageLabels("garage_beheerder"), seven);
  assert.deepEqual(garageViews("hoofdbeheerder"), ["dashboard", "inschrijvingen", "kaart", "communicatie", "verkoopkaart", "planning", "instellingen"]);
  assert.deepEqual(garageLabels("alleen_lezen"), ["Overzicht", "Publieke kaart en flyer", "Jaarplanning"]);
  assert.deepEqual(garageViews("alleen_lezen"), ["dashboard", "verkoopkaart", "historiek"], "Jaarplanning opent voor alleen lezen op de historiek");
  // Alle vroegere schermen bestaan nog, als tabblad binnen hun onderdeel.
  for (const view of ["dashboard", "instellingen", "planning", "historiek", "wijken", "straten", "mail", "inschrijvingen", "deelnemers", "kaart", "verkoopkaart", "flyer", "communicatie", "verzendhistoriek"])
    assert.ok(allGarageViews.includes(view), view);
});

test("Garageverkoop: tabbladen binnen een onderdeel, alleen wat de rol mag; het menu duidt het onderdeel aan", () => {
  const labels = (view, role) => garageTabsFor(view, role).map((t) => `${t.label}${t.current ? "*" : ""}`);
  assert.deepEqual(labels("wijken", "hoofdbeheerder"), ["Evenement", "Wijken*", "Straten"]);
  assert.deepEqual(labels("deelnemers", "garage_beheerder"), [], "de deelnemersfiche opent in de lijst: geen apart tabblad");
  assert.deepEqual(labels("inschrijvingen", "hoofdbeheerder"), []);
  assert.deepEqual(labels("mail", "garage_beheerder"), ["Berichten", "Verzendhistoriek", "E-mailverbinding*"]);
  assert.deepEqual(labels("flyer", "alleen_lezen"), ["Publieke kaart", "Flyer en QR-code*"]);
  assert.deepEqual(labels("historiek", "alleen_lezen"), [], "maar één scherm: geen tabbladen");
  assert.deepEqual(labels("dashboard", "hoofdbeheerder"), []);
  assert.equal(garageTabsFor("straten", "hoofdbeheerder").find((t) => t.label === "Straten").href, "#garage/straten");
  const current = (hash, role) => subNavOf(routeOf(hash, role), role)[0].items.filter((i) => i.current).map((i) => i.label);
  assert.deepEqual(current("#garage/straten", "hoofdbeheerder"), ["Instellingen"]);
  assert.deepEqual(current("#garage/deelnemers/12", "garage_beheerder"), ["Inschrijvingen"]);
  assert.deepEqual(current("#garage/verzendhistoriek", "garage_beheerder"), ["Communicatie"]);
  assert.deepEqual(current("#garage/historiek", "alleen_lezen"), ["Jaarplanning"]);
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
  for (const view of allGarageViews) {
    const route = routeOf(garageHref(view), "hoofdbeheerder");
    assert.equal(route.section, "garage");
    assert.equal(route.view, view);
  }
  const detail = routeOf("#garage/deelnemers/12", "garage_beheerder");
  assert.equal(detail.view, "deelnemers");
  assert.equal(detail.id, 12);
  assert.equal(routeOf("#garage/inschrijvingen?status=te_controleren", "hoofdbeheerder").query.get("status"), "te_controleren");
  assert.equal(routeOf("#garage/communicatie", "hoofdbeheerder").view, "communicatie");
  assert.equal(routeOf("#garage/onbekend", "hoofdbeheerder").view, "dashboard");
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
  // Hemelrijk mag de communicatie van Garageverkoop (binnen Garageverkoop), niet de algemene testadressen en afmeldlijst;
  // oude links naar #communicatie komen daar uit.
  assert.deepEqual([routeOf("#communicatie", "garage_beheerder").section, routeOf("#communicatie", "garage_beheerder").view], ["garage", "communicatie"]);
  assert.equal(routeOf("#communicatie?evenement=garageverkoop-2027", "garage_beheerder").view, "communicatie");
  assert.equal(routeOf("#communicatie/historiek", "garage_beheerder").view, "verzendhistoriek");
  assert.equal(routeOf("#communicatie/instellingen", "garage_beheerder").view, "communicatie");
  assert.deepEqual([routeOf("#communicatie", "alleen_lezen").section, routeOf("#communicatie", "alleen_lezen").view], ["garage", "dashboard"]);
  for (const view of ["deelnemers", "inschrijvingen", "kaart", "instellingen", "wijken", "straten", "planning", "communicatie", "verzendhistoriek", "mail"]) {
    const route = routeOf(garageHref(view, 5), "alleen_lezen");
    assert.equal(route.view, "dashboard", view);
    assert.equal(route.id, null, view);
  }
  assert.deepEqual(subNavOf(routeOf("#communicatie", "hoofdbeheerder"), "hoofdbeheerder")[0].items.map((i) => i.label), ["Berichten", "Verzendhistoriek", "Testadressen en afmeldingen"]);
});

test("paginatitels", () => {
  assert.equal(routeTitle(routeOf("#dashboard", "hoofdbeheerder")), "Dashboard");
  assert.equal(routeTitle(routeOf("#inschrijvingen", "hoofdbeheerder")), "Inschrijvingen · Sinterklaas");
  assert.equal(routeTitle(routeOf("#garage/kaart", "hoofdbeheerder")), "Deelnemers op kaart · Garageverkoop");
  assert.equal(routeTitle(routeOf("#garage/wijken", "hoofdbeheerder")), "Wijken · Instellingen · Garageverkoop");
  assert.equal(routeTitle(routeOf("#garage/inschrijvingen", "hoofdbeheerder")), "Inschrijvingen · Garageverkoop");
  assert.equal(routeTitle(routeOf("#gebruikers", "hoofdbeheerder")), "Gebruikersbeheer");
  assert.equal(routeTitle(routeOf("#communicatie/historiek", "hoofdbeheerder")), "Verzendhistoriek · Communicatie");
  assert.equal(routeTitle(routeOf("#instellingen/bewaren", "hoofdbeheerder")), "Bewaartermijnen · Instellingen");
  assert.equal(routeTitle(routeOf("#paasfeest", "hoofdbeheerder")), "Paasfeest");
});

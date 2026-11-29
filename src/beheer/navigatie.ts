// De indeling van het beheer: bovenaan de onderdelen van het algemene beheer (Sinterklaasbeheer, Garageverkoop,
// Websitebeheer, Bezoekersstatistieken, Gebruikersbeheer), daaronder de groepen van het gekozen onderdeel. Wat iemand ziet
// hangt van zijn rol af (GET /api/beheer/ik). Dat is alleen het menu: de server controleert elke aanvraag zelf.
// Elk onderdeel heeft een eigen adres (#…), zodat een bestuurslid een link kan doorsturen en de terugknop van de browser
// werkt. Alle oude adressen van Sinterklaasbeheer (#inschrijvingen, #teksten, #statistieken, …) blijven werken.
import type { AdminRole } from "../garage/api.ts";

// Onderdelen van Sinterklaasbeheer (vijf groepen).
export type View =
  | "dashboard"
  | "instellingen"
  | "planning"
  | "inschrijvingen"
  | "kaart"
  | "historiek"
  | "kleurwedstrijd"
  | "galerij"
  | "afbeeldingen"
  | "bedankpagina"
  | "teksten"
  | "gps"
  | "routes"
  | "route-editor"
  | "downloads"
  | "communicatie"
  | "nieuwsbrief"
  | "verzendhistoriek"
  | "privacy"
  | "bewaren"
  | "opslag"
  | "verbinding";

export type NavItem<V extends string = View> = { view: V; label: string; hint: string };
export type NavGroup<V extends string = View> = { title: string; items: NavItem<V>[] };

export const NAV: NavGroup[] = [
  {
    title: "Evenement",
    items: [
      { view: "dashboard", label: "Dashboard", hint: "Wat bezoekers nu zien en wat er vanzelf volgt" },
      { view: "instellingen", label: "Evenementinstellingen", hint: "Afsluiten, heropenen en de gegevens van dit jaar" },
      { view: "planning", label: "Jaarplanning", hint: "Alle jaren, nieuw jaar voorbereiden en publiceren" },
      { view: "inschrijvingen", label: "Inschrijvingen", hint: "Kinderen, adressen, mails en afhalen" },
      { view: "kaart", label: "Kinderen op kaart", hint: "Adressen op de kaart voor de rondrit" },
      { view: "historiek", label: "Evenementhistoriek", hint: "Vorige jaren en het logboek" },
    ],
  },
  {
    title: "Website",
    items: [
      { view: "kleurwedstrijd", label: "Kleurwedstrijd", hint: "De blanco kleurplaat voor de wedstrijd" },
      { view: "galerij", label: "Kleurplatengalerij", hint: "De ingekleurde tekeningen van de kinderen" },
      { view: "afbeeldingen", label: "Websiteafbeeldingen", hint: "Grote afbeeldingen per jaar" },
      { view: "bedankpagina", label: "Bedankpagina", hint: "De pagina buiten het seizoen" },
      { view: "teksten", label: "Sinterklaasteksten", hint: "De teksten van de Sinterklaaswebsite aanpassen" },
    ],
  },
  {
    title: "Route en GPS",
    items: [
      { view: "gps", label: "Live GPS", hint: "De live positie van Sinterklaas" },
      { view: "routes", label: "Gereden routes", hint: "Kaart, afspelen, tijden en sessies" },
      { view: "route-editor", label: "Route-editor", hint: "De route voor volgend jaar" },
      { view: "downloads", label: "Downloads", hint: "PDF, PNG, Excel, KML, GPX, GeoJSON" },
    ],
  },
  {
    title: "Communicatie",
    items: [
      { view: "communicatie", label: "Evenementencommunicatie", hint: "Alle mails aan de deelnemers" },
      { view: "nieuwsbrief", label: "Nieuwsbriefeditor", hint: "Een mail samenstellen en versturen" },
      { view: "verzendhistoriek", label: "Verzendhistoriek", hint: "Wat is verstuurd, mislukt of onzeker" },
    ],
  },
  {
    title: "Instellingen",
    items: [
      { view: "privacy", label: "Privacy", hint: "Privacyverklaring en wat er bewaard wordt" },
      { view: "bewaren", label: "Bewaartermijnen", hint: "Bewaren en wissen per evenement" },
      { view: "opslag", label: "Opslaggebruik", hint: "Hoeveel van de gratis opslag gebruikt is" },
      { view: "verbinding", label: "Technische verbindingsstatus", hint: "Database, opslag en mailscript" },
    ],
  },
];

const ALL = new Set<string>(NAV.flatMap((g) => g.items.map((i) => i.view)));
// Oude adressen van vóór de nieuwe indeling blijven werken.
const LEGACY: Record<string, View> = { sinterklaas: "dashboard", kleurplaat: "kleurwedstrijd" };

export function viewOf(hash: string): View {
  const name = hash.replace(/^#\/?/, "").split("?")[0];
  if (ALL.has(name)) return name as View;
  return LEGACY[name] ?? "dashboard";
}

export const itemOf = (view: View) => NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title }))).find((i) => i.view === view)!;

// ---------- Onderdelen van het algemene beheer ----------

export type Section = "sinterklaas" | "garage" | "website" | "statistieken" | "gebruikers";

const MAIN: AdminRole[] = ["hoofdbeheerder"];
const EVERYONE: AdminRole[] = ["hoofdbeheerder", "garage_beheerder", "alleen_lezen"];
const MANAGERS: AdminRole[] = ["hoofdbeheerder", "garage_beheerder"];

export const SECTIONS: { id: Section; label: string; hint: string; href: string; roles: AdminRole[] }[] = [
  { id: "sinterklaas", label: "Sinterklaasbeheer", hint: "Inschrijvingen, route en website van Sinterklaas", href: "#dashboard", roles: MAIN },
  { id: "garage", label: "Garageverkoop", hint: "Garageverkoop van Oosthoek en Hemelrijk", href: "#garage/dashboard", roles: EVERYONE },
  { id: "website", label: "Websitebeheer", hint: "De algemene teksten van de wijkwebsite", href: "#website", roles: MAIN },
  { id: "statistieken", label: "Bezoekersstatistieken", hint: "Bezoeken per dag en pagina", href: "#statistieken", roles: MAIN },
  { id: "gebruikers", label: "Gebruikersbeheer", hint: "Wie mag het beheer gebruiken", href: "#gebruikers", roles: MAIN },
];

export const sectionsFor = (role: AdminRole) => SECTIONS.filter((s) => s.roles.includes(role));

// ---------- Garageverkoop ----------

export type GarageView =
  | "dashboard"
  | "instellingen"
  | "planning"
  | "wijken"
  | "straten"
  | "inschrijvingen"
  | "deelnemers"
  | "kaart"
  | "verkoopkaart"
  | "flyer"
  | "communicatie"
  | "verzendhistoriek"
  | "historiek";

type GarageItem = NavItem<GarageView> & { roles: AdminRole[] };

export const GARAGE_NAV: { title: string; items: GarageItem[] }[] = [
  {
    title: "Evenement",
    items: [
      { view: "dashboard", label: "Dashboard", hint: "Tellingen en de voortgang van beide wijken", roles: EVERYONE },
      { view: "instellingen", label: "Evenementinstellingen", hint: "Datum, uren, periode, voorwaarden en teksten", roles: MANAGERS },
      { view: "planning", label: "Jaarplanning", hint: "Alle jaren en een nieuw jaar voorbereiden", roles: MANAGERS },
      { view: "historiek", label: "Historiek", hint: "Vorige jaren en het logboek", roles: EVERYONE },
    ],
  },
  {
    title: "Wijken",
    items: [
      { view: "wijken", label: "Deelnemende wijken", hint: "Wijkverenigingen, logo's en kleuren", roles: MANAGERS },
      { view: "straten", label: "Stratenbeheer", hint: "Welke straat bij welke wijk hoort", roles: MANAGERS },
    ],
  },
  {
    title: "Deelnemers",
    items: [
      { view: "inschrijvingen", label: "Inschrijvingen", hint: "Zoeken, controleren, goedkeuren en exporteren", roles: MANAGERS },
      { view: "deelnemers", label: "Deelnemersbeheer", hint: "Alle gegevens van één deelnemer", roles: MANAGERS },
      { view: "kaart", label: "Deelnemers op kaart", hint: "Locaties controleren en verplaatsen", roles: MANAGERS },
    ],
  },
  {
    title: "Publiek",
    items: [
      { view: "verkoopkaart", label: "Publieke verkoopkaart", hint: "De kaart voor bezoekers publiceren", roles: EVERYONE },
      { view: "flyer", label: "Flyer- en kaartgenerator", hint: "Flyer en kaart om af te drukken en te delen", roles: EVERYONE },
    ],
  },
  {
    title: "Communicatie",
    items: [
      { view: "communicatie", label: "Evenementencommunicatie", hint: "Mails aan de deelnemers", roles: MANAGERS },
      { view: "verzendhistoriek", label: "Verzendhistoriek", hint: "Wat is verstuurd, mislukt of onzeker", roles: MANAGERS },
    ],
  },
];

// De groepen en onderdelen die deze rol ziet; lege groepen vallen weg.
export const garageNavFor = (role: AdminRole): NavGroup<GarageView>[] =>
  GARAGE_NAV.map((g) => ({ title: g.title, items: g.items.filter((i) => i.roles.includes(role)).map(({ view, label, hint }) => ({ view, label, hint })) })).filter(
    (g) => g.items.length > 0,
  );

const GARAGE_VIEWS = new Set<string>(GARAGE_NAV.flatMap((g) => g.items.map((i) => i.view)));
export const garageItemOf = (view: GarageView) => GARAGE_NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title }))).find((i) => i.view === view)!;

// Het adres van een Garageverkoop-onderdeel; id = een inschrijving (Deelnemersbeheer), query bv. { status: "te_controleren" }.
export function garageHref(view: GarageView, id?: number | null, query?: Record<string, string>) {
  const search = query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : "";
  return `#garage/${view}${id ? `/${id}` : ""}${search}`;
}

// ---------- Adres → scherm ----------

export type Route =
  | { section: "sinterklaas"; view: View }
  | { section: "garage"; view: GarageView; id: number | null; query: URLSearchParams }
  | { section: "website" | "statistieken" | "gebruikers" };

export const homeFor = (role: AdminRole): Route =>
  role === "hoofdbeheerder"
    ? { section: "sinterklaas", view: "dashboard" }
    : { section: "garage", view: "dashboard", id: null, query: new URLSearchParams() };

function parse(hash: string): Route {
  const [path, search = ""] = hash.replace(/^#\/?/, "").split("?");
  const [first, second, third] = path.split("/");
  if (first === "garage") {
    const view = GARAGE_VIEWS.has(second ?? "") ? (second as GarageView) : "dashboard";
    return { section: "garage", view, id: /^\d{1,9}$/.test(third ?? "") ? Number(third) : null, query: new URLSearchParams(search) };
  }
  if (first === "website") return { section: "website" };
  if (first === "statistieken") return { section: "statistieken" };
  if (first === "gebruikers") return { section: "gebruikers" };
  return { section: "sinterklaas", view: viewOf(hash) };
}

// Mag deze rol dit onderdeel openen? Anders valt het adres terug op het beginscherm van de rol.
export function routeOf(hash: string, role: AdminRole): Route {
  const route = parse(hash);
  if (!sectionsFor(role).some((s) => s.id === route.section)) return homeFor(role);
  if (route.section === "garage" && !garageNavFor(role).some((g) => g.items.some((i) => i.view === route.view))) {
    return { ...route, view: "dashboard", id: null };
  }
  return route;
}

export function routeTitle(route: Route): string {
  switch (route.section) {
    case "sinterklaas":
      return itemOf(route.view).label;
    case "garage":
      return `${garageItemOf(route.view).label} · Garageverkoop`;
    case "website":
      return "Websitebeheer";
    case "statistieken":
      return "Bezoekersstatistieken";
    case "gebruikers":
      return "Gebruikersbeheer";
  }
}

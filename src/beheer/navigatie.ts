// De indeling van het centrale beheer van VZW Wijkvereniging Oosthoek, in drie groepen:
//   Algemeen     Dashboard
//   Evenementen  Sinterklaas, Garageverkoop, Paasfeest, Wijkfeest, Jubilarissen
//   Vereniging   Activiteiten, Communicatie, Websitebeheer, Bezoekersstatistieken, Gebruikersbeheer, Instellingen
// Evenementgebonden onderdelen staan onder hun evenement; algemene onderdelen (één communicatiemodule, één
// gebruikersbeheer, één privacy- en bewaarbeleid) staan één keer onder Vereniging.
// Wat iemand ziet hangt van zijn rol af (GET /api/beheer/ik). Dat is alleen het menu: de server controleert elke aanvraag zelf.
// Elk onderdeel heeft een eigen adres (#…), zodat een bestuurslid een link kan doorsturen en de terugknop van de browser
// werkt. De oude adressen (#inschrijvingen, #teksten, #verzendhistoriek, #privacy, …) blijven werken.
import type { AdminRole } from "../garage/api.ts";

const MAIN: AdminRole[] = ["hoofdbeheerder"];
const EVERYONE: AdminRole[] = ["hoofdbeheerder", "garage_beheerder", "alleen_lezen"];
const MANAGERS: AdminRole[] = ["hoofdbeheerder", "garage_beheerder"];

export type NavItem<V extends string = string> = { view: V; label: string; hint: string };
export type NavGroup<V extends string = string> = { title: string; items: NavItem<V>[] };

// ---------- Evenementen ----------

// Eén lijst voor menu, dashboard en evenementpagina's. "voorbereiding" = de plaats in het beheer staat klaar, maar er is
// nog geen editie, datum of deelnamevoorwaarde ingesteld (die beslist het bestuur; niets ingevuld).
export type EventKey = "sinterklaas" | "garage" | "paasfeest" | "wijkfeest" | "jubilarissen";
export type PlannedEvent = "paasfeest" | "wijkfeest" | "jubilarissen";
export type EventDef = { key: EventKey; label: string; hint: string; href: string; state: "actief" | "voorbereiding"; roles: AdminRole[] };

export const EVENTS: EventDef[] = [
  { key: "sinterklaas", label: "Sinterklaas", hint: "Inschrijvingen, rondrit, GPS en de Sinterklaaswebsite", href: "#sinterklaas", state: "actief", roles: MAIN },
  { key: "garage", label: "Garageverkoop", hint: "Garageverkoop van Oosthoek en Hemelrijk", href: "#garage/dashboard", state: "actief", roles: EVERYONE },
  { key: "paasfeest", label: "Paasfeest", hint: "In voorbereiding", href: "#paasfeest", state: "voorbereiding", roles: MAIN },
  { key: "wijkfeest", label: "Wijkfeest", hint: "In voorbereiding", href: "#wijkfeest", state: "voorbereiding", roles: MAIN },
  { key: "jubilarissen", label: "Jubilarissen", hint: "In voorbereiding", href: "#jubilarissen", state: "voorbereiding", roles: MAIN },
];
const PLANNED = new Set<string>(["paasfeest", "wijkfeest", "jubilarissen"]);
export const eventOf = (key: EventKey) => EVENTS.find((e) => e.key === key)!;

// ---------- Sinterklaas ----------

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
  | "downloads";

export const NAV: NavGroup<View>[] = [
  {
    title: "Evenement",
    items: [
      { view: "dashboard", label: "Overzicht", hint: "Wat bezoekers nu zien en wat er vanzelf volgt" },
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
];

const SINT_VIEWS = new Set<string>(NAV.flatMap((g) => g.items.map((i) => i.view)));
export const itemOf = (view: View) => NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title }))).find((i) => i.view === view)!;
export const sinterklaasHref = (view: View) => (view === "dashboard" ? "#sinterklaas" : `#sinterklaas/${view}`);

// ---------- Garageverkoop ----------

export type GarageView =
  | "dashboard"
  | "inschrijvingen"
  | "deelnemers"
  | "kaart"
  | "communicatie"
  | "verzendhistoriek"
  | "mail"
  | "verkoopkaart"
  | "flyer"
  | "planning"
  | "historiek"
  | "instellingen"
  | "wijken"
  | "straten";

// hidden: een scherm met een eigen adres maar zonder tabblad (de deelnemersfiche opent in de lijst, zoals bij Sinterklaas).
type GarageTab = { view: GarageView; label: string; roles: AdminRole[]; hidden?: true };
type GarageSection = { label: string; hint: string; tabs: GarageTab[] };

// Garageverkoop in zes vaste onderdelen (opdracht 05-12-2026 "praktische afwerking" §2), in deze volgorde. Een onderdeel
// met meer dan één scherm toont die als tabbladen bovenaan de pagina (garageTabsFor); het menu toont alleen de zes
// onderdelen. Een rol ziet een onderdeel als ze minstens één van zijn schermen mag; het menu wijst dan naar het eerste dat
// ze mag. Elk scherm staat op één plaats: de publieke kaart is een voorvertoning naast de interne kaart, de jaren en de
// historiek staan bij Instellingen. Communicatie staat hier voor wie alleen de garageverkoop beheert (Hemelrijk); de
// hoofdbeheerder vindt dezelfde mails ook in Vereniging › Communicatie, naast die van de andere evenementen.
export const GARAGE_NAV: GarageSection[] = [
  { label: "Overzicht", hint: "Inschrijvingen per wijk, datum, status en wat aandacht vraagt", tabs: [{ view: "dashboard", label: "Overzicht", roles: EVERYONE }] },
  {
    label: "Inschrijvingen",
    hint: "Zoeken, filteren, toevoegen, aanpassen en exporteren",
    tabs: [
      { view: "inschrijvingen", label: "Inschrijvingen", roles: MANAGERS },
      { view: "deelnemers", label: "Deelnemersfiche", roles: MANAGERS, hidden: true },
    ],
  },
  {
    label: "Kaart",
    hint: "De verkooplocaties van beide wijken en de voorvertoning van de publieke kaart",
    tabs: [
      { view: "kaart", label: "Interne kaart", roles: MANAGERS },
      { view: "verkoopkaart", label: "Publieke kaart (voorvertoning)", roles: EVERYONE },
    ],
  },
  {
    label: "Communicatie",
    hint: "Bevestigingen, praktische info, herinneringen en de Gmail van je wijk",
    tabs: [
      { view: "communicatie", label: "Berichten", roles: MANAGERS },
      { view: "verzendhistoriek", label: "Verzendhistoriek", roles: MANAGERS },
      { view: "mail", label: "Gmail-verbinding", roles: MANAGERS },
    ],
  },
  { label: "Flyer en QR-code", hint: "Inschrijvings- en bezoekersflyer met hun QR-codes", tabs: [{ view: "flyer", label: "Flyer en QR-code", roles: EVERYONE }] },
  {
    label: "Instellingen",
    hint: "Datum, inschrijven, voorwaarden, publicatie, wijken, straten en jaren",
    tabs: [
      { view: "instellingen", label: "Evenement", roles: MANAGERS },
      { view: "wijken", label: "Wijken", roles: MANAGERS },
      { view: "straten", label: "Straten", roles: MANAGERS },
      { view: "planning", label: "Jaarplanning", roles: MANAGERS },
      { view: "historiek", label: "Historiek", roles: EVERYONE },
    ],
  },
];

const sectionOfView = (view: GarageView) => GARAGE_NAV.find((s) => s.tabs.some((t) => t.view === view))!;
const tabsFor = (section: GarageSection, role: AdminRole) => section.tabs.filter((t) => t.roles.includes(role));

// Het menu van Garageverkoop voor deze rol: de onderdelen waarvan ze minstens één scherm mag, elk met het eerste daarvan.
export const garageNavFor = (role: AdminRole): NavGroup<GarageView>[] => [
  {
    title: "Garageverkoop",
    items: GARAGE_NAV.flatMap((s) => {
      const first = tabsFor(s, role)[0];
      return first ? [{ view: first.view, label: s.label, hint: s.hint }] : [];
    }),
  },
];

// De tabbladen bovenaan een onderdeel (alleen als er meer dan één is voor deze rol).
export function garageTabsFor(view: GarageView, role: AdminRole) {
  const tabs = tabsFor(sectionOfView(view), role).filter((t) => !t.hidden);
  return tabs.length > 1 ? tabs.map((t) => ({ view: t.view, label: t.label, href: garageHref(t.view), current: t.view === view })) : [];
}

const GARAGE_VIEWS = new Set<string>(GARAGE_NAV.flatMap((s) => s.tabs.map((t) => t.view)));
const garageAllowed = (view: GarageView, role: AdminRole) => sectionOfView(view).tabs.some((t) => t.view === view && t.roles.includes(role));
export function garageItemOf(view: GarageView) {
  const section = sectionOfView(view);
  const tab = section.tabs.find((t) => t.view === view)!;
  return { label: section.tabs.length > 1 && tab.label !== section.label ? `${tab.label} · ${section.label}` : section.label, section: section.label };
}

// Het adres van een Garageverkoop-onderdeel; id = een inschrijving (Deelnemersbeheer), query bv. { status: "te_controleren" }.
export function garageHref(view: GarageView, id?: number | null, query?: Record<string, string>) {
  const search = query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : "";
  return `#garage/${view}${id ? `/${id}` : ""}${search}`;
}

// ---------- Vereniging ----------

// Communicatie: één module voor alle evenementen. Het evenement (de context: wie de ontvangers zijn) kies je bovenaan of
// komt mee in het adres: #communicatie?evenement=garageverkoop-2027.
export type CommView = "berichten" | "historiek" | "instellingen";
export const COMM_NAV: NavGroup<CommView>[] = [
  {
    title: "Communicatie",
    items: [
      { view: "berichten", label: "Berichten", hint: "Mails en nieuwsbrieven opstellen, testen en versturen" },
      { view: "historiek", label: "Verzendhistoriek", hint: "Wat is verstuurd, mislukt of onzeker" },
      { view: "instellingen", label: "Testadressen en afmeldingen", hint: "Testadressen en de afmeldlijst" },
    ],
  },
];
const COMM_MAIN_ONLY = new Set<CommView>(["instellingen"]);
export const commHref = (view: CommView = "berichten", eventId?: string | null) =>
  `#communicatie${view === "berichten" ? "" : `/${view}`}${eventId ? `?${new URLSearchParams({ evenement: eventId })}` : ""}`;

export type SettingsView = "privacy" | "bewaren" | "systeem";
export const SETTINGS_NAV: NavGroup<SettingsView>[] = [
  {
    title: "Instellingen",
    items: [
      { view: "privacy", label: "Privacy", hint: "Privacyverklaring en wat er bewaard wordt" },
      { view: "bewaren", label: "Bewaartermijnen", hint: "Bewaren en wissen per evenement" },
      { view: "systeem", label: "Opslag en verbindingen", hint: "Gratis opslag, database en mailscript" },
    ],
  },
];
export const settingsHref = (view: SettingsView) => (view === "privacy" ? "#instellingen" : `#instellingen/${view}`);

// ---------- Het menu ----------

export type Section =
  | "overzicht"
  | "sinterklaas"
  | "garage"
  | PlannedEvent
  | "activiteiten"
  | "communicatie"
  | "website"
  | "statistieken"
  | "gebruikers"
  | "instellingen";

export type MenuItem = { id: Section; label: string; hint: string; href: string; roles: AdminRole[] };
export type MenuGroup = { title: string; items: MenuItem[] };

export const MENU: MenuGroup[] = [
  { title: "Algemeen", items: [{ id: "overzicht", label: "Dashboard", hint: "Alle evenementen, meldingen en planning", href: "#dashboard", roles: MAIN }] },
  { title: "Evenementen", items: EVENTS.map((e) => ({ id: e.key, label: e.label, hint: e.hint, href: e.href, roles: e.roles })) },
  {
    title: "Vereniging",
    items: [
      { id: "activiteiten", label: "Activiteiten", hint: "Vaste activiteiten zoals Breien & Spellen", href: "#activiteiten", roles: MAIN },
      { id: "communicatie", label: "Communicatie", hint: "Eén module voor alle mails en nieuwsbrieven", href: "#communicatie", roles: MAIN },
      { id: "website", label: "Websitebeheer", hint: "De algemene teksten van de wijkwebsite", href: "#website", roles: MAIN },
      { id: "statistieken", label: "Bezoekersstatistieken", hint: "Bezoeken per dag en pagina", href: "#statistieken", roles: MAIN },
      { id: "gebruikers", label: "Gebruikersbeheer", hint: "Accounts en toegang per evenement", href: "#gebruikers", roles: MAIN },
      { id: "instellingen", label: "Instellingen", hint: "Privacy, bewaartermijnen, opslag en verbindingen", href: "#instellingen", roles: MAIN },
    ],
  },
];

// De groepen en onderdelen die deze rol ziet. Een partnerwijk (Hemelrijk) hoort niet bij "Vereniging": haar onderdelen
// buiten de evenementen heten gewoon "Algemeen".
export function menuFor(role: AdminRole): MenuGroup[] {
  const groups = MENU.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) })).filter((g) => g.items.length > 0);
  if (role === "hoofdbeheerder") return groups;
  return groups.map((g) => (g.title === "Vereniging" ? { ...g, title: "Algemeen" } : g));
}
export const sectionsFor = (role: AdminRole) => menuFor(role).flatMap((g) => g.items);

// De onderdelen binnen een gekozen menu-item (evenement, Communicatie, Instellingen), met hun adres.
export type SubNav = { title: string; items: { href: string; label: string; current: boolean }[] }[];
export function subNavOf(route: Route, role: AdminRole): SubNav {
  switch (route.section) {
    case "sinterklaas":
      return NAV.map((g) => ({ title: g.title, items: g.items.map((i) => ({ href: sinterklaasHref(i.view), label: i.label, current: route.view === i.view })) }));
    case "garage": {
      const open = sectionOfView(route.view).label;
      return garageNavFor(role).map((g) => ({ title: g.title, items: g.items.map((i) => ({ href: garageHref(i.view), label: i.label, current: i.label === open })) }));
    }
    case "communicatie":
      return COMM_NAV.map((g) => ({
        title: g.title,
        items: g.items
          .filter((i) => role === "hoofdbeheerder" || !COMM_MAIN_ONLY.has(i.view))
          .map((i) => ({ href: commHref(i.view, route.eventId), label: i.label, current: route.view === i.view })),
      }));
    case "instellingen":
      return SETTINGS_NAV.map((g) => ({ title: g.title, items: g.items.map((i) => ({ href: settingsHref(i.view), label: i.label, current: route.view === i.view })) }));
    default:
      return [];
  }
}

// ---------- Adres → scherm ----------

export type Route =
  | { section: "overzicht" }
  | { section: "sinterklaas"; view: View }
  | { section: "garage"; view: GarageView; id: number | null; query: URLSearchParams }
  | { section: PlannedEvent }
  | { section: "communicatie"; view: CommView; eventId: string | null }
  | { section: "instellingen"; view: SettingsView }
  | { section: "activiteiten" | "website" | "statistieken" | "gebruikers" };

export const homeFor = (role: AdminRole): Route =>
  role === "hoofdbeheerder" ? { section: "overzicht" } : { section: "garage", view: "dashboard", id: null, query: new URLSearchParams() };

// Oude adressen van vóór de centrale indeling.
const LEGACY_SINT: Record<string, View> = { kleurplaat: "kleurwedstrijd" };
const LEGACY_COMM: Record<string, CommView> = { nieuwsbrief: "berichten", verzendhistoriek: "historiek" };
const LEGACY_SETTINGS: Record<string, SettingsView> = { privacy: "privacy", bewaren: "bewaren", opslag: "systeem", verbinding: "systeem" };

function parse(hash: string): Route | null {
  const [path, search = ""] = hash.replace(/^#\/?/, "").split("?");
  const query = new URLSearchParams(search);
  const [first = "", second, third] = path.split("/");
  if (first === "" || first === "dashboard") return { section: "overzicht" };
  if (first === "garage") {
    const view = GARAGE_VIEWS.has(second ?? "") ? (second as GarageView) : "dashboard";
    return { section: "garage", view, id: /^\d{1,9}$/.test(third ?? "") ? Number(third) : null, query };
  }
  if (first === "sinterklaas") return { section: "sinterklaas", view: SINT_VIEWS.has(second ?? "") ? (second as View) : "dashboard" };
  if (PLANNED.has(first)) return { section: first as PlannedEvent };
  if (first === "communicatie" || first in LEGACY_COMM) {
    const view: CommView = first === "communicatie" ? (["historiek", "instellingen"].includes(second ?? "") ? (second as CommView) : "berichten") : LEGACY_COMM[first];
    return { section: "communicatie", view, eventId: query.get("evenement") };
  }
  if (first === "instellingen") return { section: "instellingen", view: second === "bewaren" || second === "systeem" ? second : "privacy" };
  if (first in LEGACY_SETTINGS) return { section: "instellingen", view: LEGACY_SETTINGS[first] };
  if (first === "activiteiten" || first === "website" || first === "statistieken" || first === "gebruikers") return { section: first };
  // De oude korte adressen van Sinterklaasbeheer (#inschrijvingen, #teksten, #gps, …).
  if (first in LEGACY_SINT) return { section: "sinterklaas", view: LEGACY_SINT[first] };
  if (SINT_VIEWS.has(first) && first !== "dashboard" && first !== "instellingen") return { section: "sinterklaas", view: first as View };
  return null;
}

// Mag deze rol dit onderdeel openen? Anders valt het adres terug op het beginscherm van de rol.
export function routeOf(hash: string, role: AdminRole): Route {
  let route = parse(hash) ?? homeFor(role);
  // Wie alleen de garageverkoop beheert, vindt de mails onder Garageverkoop › Communicatie (één plaats, geen dubbel menu);
  // oude links naar #communicatie gaan daarheen.
  if (route.section === "communicatie" && role !== "hoofdbeheerder") {
    route = { section: "garage", view: route.view === "historiek" ? "verzendhistoriek" : "communicatie", id: null, query: new URLSearchParams() };
  }
  if (!sectionsFor(role).some((s) => s.id === route.section)) return homeFor(role);
  if (route.section === "garage" && !garageAllowed(route.view, role)) return { ...route, view: "dashboard", id: null };
  return route;
}

const sectionLabel = (id: Section) => MENU.flatMap((g) => g.items).find((i) => i.id === id)!.label;

export function routeTitle(route: Route): string {
  switch (route.section) {
    case "sinterklaas":
      return `${itemOf(route.view).label} · Sinterklaas`;
    case "garage":
      return `${garageItemOf(route.view).label} · Garageverkoop`;
    case "communicatie":
      return route.view === "berichten" ? "Communicatie" : `${COMM_NAV[0].items.find((i) => i.view === route.view)!.label} · Communicatie`;
    case "instellingen":
      return `${SETTINGS_NAV[0].items.find((i) => i.view === route.view)!.label} · Instellingen`;
    default:
      return sectionLabel(route.section);
  }
}

// De indeling van Sinterklaasbeheer: vijf groepen met hun onderdelen. Elk onderdeel heeft een eigen adres (#…), zodat
// een bestuurslid een link kan doorsturen en de terugknop van de browser werkt.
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
  | "statistieken"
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

export type NavItem = { view: View; label: string; hint: string };
export type NavGroup = { title: string; items: NavItem[] };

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
      { view: "teksten", label: "Teksten van de website", hint: "Alle teksten aanpassen" },
      { view: "statistieken", label: "Bezoekersstatistieken", hint: "Bezoeken per dag en pagina" },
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

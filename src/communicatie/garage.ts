// Evenementencommunicatie voor de Garageverkoop: sjablonen, standaardteksten en ontvangersfilter. Gedeeld door de
// server (server/communicatie.ts) en het beheer (src/beheer/garage/GarageCommunicatie.tsx). Zonder DOM en alleen met
// imports zonder neveneffecten, zodat Node-tests, Workers en de browser dit bestand rechtstreeks gebruiken.
//
// Een Garageverkoopmail is een gewone evenementmail (comm_newsletters) met een rij in comm_garage (migratie 0021):
// welk sjabloon, welke wijk (of gezamenlijk), welke statussen, of één deelnemer. Er is geen tweede mailsysteem.
import type { GarageStatus } from "../garage/api.ts";
import { WEBSITE_URL, rich, type Kind, type NewsletterContent, type NewsletterImage, type Rich } from "./inhoud.ts";

export const GARAGE_TEMPLATES = [
  "inschrijvingsbevestiging",
  "deelnamebevestiging",
  "praktisch",
  "herinnering",
  "wijziging",
  "annulering",
  "bedankmail",
] as const;
export type GarageTemplate = (typeof GARAGE_TEMPLATES)[number];

export const GARAGE_TEMPLATE_LABELS: Record<GarageTemplate, string> = {
  inschrijvingsbevestiging: "Inschrijvingsbevestiging",
  deelnamebevestiging: "Deelnamebevestiging",
  praktisch: "Praktische informatie",
  herinnering: "Herinnering",
  wijziging: "Wijzigingsbericht",
  annulering: "Annuleringsbericht",
  bedankmail: "Bedankmail",
};

// comm_newsletters.kind kent alleen de vijf soorten van migratie 0017; het echte sjabloon staat in comm_garage.
export const GARAGE_TEMPLATE_KIND: Record<GarageTemplate, Kind> = {
  inschrijvingsbevestiging: "inschrijvingsbevestiging",
  deelnamebevestiging: "mededeling",
  praktisch: "mededeling",
  herinnering: "herinnering",
  wijziging: "wijziging",
  annulering: "wijziging",
  bedankmail: "bedankmail",
};

export const GARAGE_EVENT_KEY = "garageverkoop";
export const isGarageEvent = (id: unknown): id is string => typeof id === "string" && /^garageverkoop-\d{4}$/.test(id);

export const GARAGE_RECIPIENT_STATUSES: GarageStatus[] = ["nieuw", "te_controleren", "goedgekeurd", "bevestigd", "geannuleerd"];
export const GARAGE_STATUS_LABELS: Record<GarageStatus, string> = {
  nieuw: "Nieuw",
  te_controleren: "Te controleren",
  goedgekeurd: "Goedgekeurd",
  bevestigd: "Bevestigd",
  geannuleerd: "Geannuleerd",
};

// Standaardontvangers: alle inschrijvingen behalve geannuleerde; één deelnemer: altijd, ook als hij geannuleerd is
// (bv. om op een annulering te antwoorden).
export function defaultStatuses(single: boolean): GarageStatus[] {
  return single ? [...GARAGE_RECIPIENT_STATUSES] : GARAGE_RECIPIENT_STATUSES.filter((s) => s !== "geannuleerd");
}

// Alleen gekende statussen, ontdubbeld, in vaste volgorde; minstens één. null = ongeldig.
export function cleanStatuses(value: unknown): GarageStatus[] | null {
  if (!Array.isArray(value) || !value.length || value.length > GARAGE_RECIPIENT_STATUSES.length) return null;
  if (!value.every((v) => typeof v === "string" && (GARAGE_RECIPIENT_STATUSES as string[]).includes(v))) return null;
  return GARAGE_RECIPIENT_STATUSES.filter((s) => value.includes(s));
}

export const isGarageTemplate = (value: unknown): value is GarageTemplate =>
  typeof value === "string" && (GARAGE_TEMPLATES as readonly string[]).includes(value);

// Transactionele berichten over de eigen inschrijving: die gaan ook naar wie zich afmeldde voor de nieuwsbrieven
// (comm_unsubscribes). De bedankmail is een gewone, optionele nieuwsbrief en volgt de afmeldlijst wel.
export const GARAGE_TRANSACTIONAL: readonly GarageTemplate[] = ["inschrijvingsbevestiging", "deelnamebevestiging", "praktisch", "herinnering", "wijziging", "annulering"];
export const isTransactional = (template: GarageTemplate) => GARAGE_TRANSACTIONAL.includes(template);

// Wat het evenement zelf weet (garage_events). Ontbreekt de datum, dan staat er "Datum volgt": nooit iets verzonnen.
// confirmed = de datum is bevestigd (garage_events.date_confirmed, migratie 0025); zolang niet: "volgt nog".
export type GarageEventInfo = { title: string; year: number; date: string | null; startTime: string | null; endTime: string | null; confirmed?: boolean };

// ---------- Persoonlijke velden ----------
//
// In elke tekst van een Garageverkoopmail mag {veld} staan; de server vult het per ontvanger in bij het versturen
// (server/communicatie.ts), het beheer toont fictieve voorbeeldwaarden in de voorvertoning. Alle waarden gaan daarna
// door de gewone opmaak (escapeHtml): een naam of adres kan dus nooit HTML worden.
export const PERSONAL_FIELDS = ["voornaam", "familienaam", "inschrijvingsnummer", "verkoopadres", "wijk", "status", "locatienummer", "datum", "uren"] as const;
export type PersonalField = (typeof PERSONAL_FIELDS)[number];
export type PersonalValues = Record<PersonalField, string>;
export const PERSONAL_FIELD_LABELS: Record<PersonalField, string> = {
  voornaam: "voornaam van de deelnemer",
  familienaam: "familienaam",
  inschrijvingsnummer: "inschrijvingsnummer",
  verkoopadres: "verkoopadres",
  wijk: "toegewezen wijk",
  status: "huidige status van de inschrijving",
  locatienummer: "verkooplocatienummer",
  datum: "datum (alleen als ze bevestigd is)",
  uren: "uren (alleen als de datum bevestigd is)",
};
// Velden die per inschrijving verschillen: bevat een mail er een, dan krijgt elke inschrijving een eigen bericht (anders
// één bericht per adres en wijk, zodat niemand onnodig dubbele mails krijgt).
const REGISTRATION_FIELDS: PersonalField[] = ["inschrijvingsnummer", "verkoopadres", "status", "locatienummer"];

// Huidige status in mensentaal; "ontvangen" is nooit "goedgekeurd".
export const GARAGE_STATUS_MAIL: Record<GarageStatus, string> = {
  nieuw: "ontvangen, nog niet goedgekeurd",
  te_controleren: "ontvangen, wordt nog nagekeken",
  goedgekeurd: "goedgekeurd",
  bevestigd: "bevestigd",
  geannuleerd: "geannuleerd",
};

const FIELD = /\{(voornaam|familienaam|inschrijvingsnummer|verkoopadres|wijk|status|locatienummer|datum|uren)\}/g;

function textsOf(content: NewsletterContent): string[] {
  const texts = (r: Rich) => r.map((x) => x.text);
  return [
    content.subject,
    content.preheader,
    content.title,
    content.subtitle,
    content.greeting,
    ...content.blocks.flatMap(texts),
    content.outlook.title,
    ...content.outlook.blocks.flatMap(texts),
    ...content.closing.flatMap(texts),
    ...content.images.flatMap((i) => [i.caption, i.alt]),
  ];
}

export const hasPersonalFields = (content: NewsletterContent) => textsOf(content).some((t) => new RegExp(FIELD.source).test(t));
export const perRegistration = (content: NewsletterContent) =>
  textsOf(content).some((t) => REGISTRATION_FIELDS.some((f) => t.includes(`{${f}}`)));

// Vult de velden in. Enkel de gekende {velden}; al de rest blijft zoals het is.
export function personalize(content: NewsletterContent, values: PersonalValues): NewsletterContent {
  const fill = (text: string) => text.replace(FIELD, (_, f: PersonalField) => values[f]);
  const fillRuns = (r: Rich): Rich => r.map((x) => ({ ...x, text: fill(x.text) }));
  return {
    ...content,
    subject: fill(content.subject),
    preheader: fill(content.preheader),
    title: fill(content.title),
    subtitle: fill(content.subtitle),
    greeting: fill(content.greeting),
    blocks: content.blocks.map(fillRuns),
    outlook: { title: fill(content.outlook.title), blocks: content.outlook.blocks.map(fillRuns) },
    closing: content.closing.map(fillRuns),
    images: content.images.map((i) => ({ ...i, caption: fill(i.caption), alt: fill(i.alt) })),
  };
}

// Datum en uren zoals ze in de mail komen: alleen als de datum bevestigd is (garage_events.date_confirmed = 1).
export function eventValues(info: GarageEventInfo): Pick<PersonalValues, "datum" | "uren"> {
  const date = info.confirmed ? formatEventDate(info.date) : null;
  if (!date) return { datum: "volgt nog", uren: "volgen nog" };
  const uren = info.startTime && info.endTime ? `van ${info.startTime} tot ${info.endTime}` : info.startTime ? `vanaf ${info.startTime}` : "volgen nog";
  return { datum: date, uren };
}

export type RegistrationInfo = {
  firstName: string;
  lastName: string;
  reference: string;
  saleAddress: string;
  associationName: string | null;
  status: GarageStatus;
  locationLabel: string | null;
};

// Waarden voor één ontvanger. Zonder inschrijving (bv. een testmail of een bericht van vóór deze velden): neutraal.
export function garageValues(info: GarageEventInfo, registration: RegistrationInfo | null): PersonalValues {
  const when = eventValues(info);
  if (!registration)
    return { voornaam: "deelnemer", familienaam: "", inschrijvingsnummer: "", verkoopadres: "", wijk: "", status: "", locatienummer: "", ...when };
  return {
    voornaam: registration.firstName.trim() || "deelnemer",
    familienaam: registration.lastName.trim(),
    inschrijvingsnummer: registration.reference,
    verkoopadres: registration.saleAddress,
    wijk: registration.associationName ?? "nog niet gekend",
    status: GARAGE_STATUS_MAIL[registration.status] ?? registration.status,
    locatienummer: registration.locationLabel ?? "volgt na goedkeuring",
    ...when,
  };
}

// Fictieve voorbeeldwaarden voor de voorvertoning en de testmail (nooit gegevens van een echte deelnemer).
export function sampleValues(info: GarageEventInfo, wijk: { name: string; prefix: string } | null): PersonalValues {
  return garageValues(info, {
    firstName: "Sam",
    lastName: "Voorbeeld",
    reference: `GV${String(info.year % 100).padStart(2, "0")}-0001`,
    saleAddress: "Voorbeeldstraat 1, 2340 Beerse",
    associationName: wijk?.name ?? "Voorbeeldwijk",
    status: "nieuw",
    locationLabel: `${wijk?.prefix ?? "X"}-001`,
  });
}

// Link naar de garageverkoop op de website (knop in de mail).
export const GARAGE_WEBSITE_URL = `${WEBSITE_URL}#/garageverkoop`;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// "2027-05-02" → "zondag 2 mei 2027" (de kalenderdag zelf, onafhankelijk van de tijdzone).
export function formatEventDate(date: string | null): string | null {
  const m = DATE.exec(date ?? "");
  if (!m) return null;
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  if (Number.isNaN(day.getTime()) || day.getUTCDate() !== Number(m[3])) return null;
  return new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(day);
}

// Eén regel met datum en uren zoals ze in het evenement staan, of "Datum volgt".
export function dateLine(info: GarageEventInfo): string {
  const date = formatEventDate(info.date);
  if (!date) return "**Datum:** datum volgt.";
  const hours =
    info.startTime && info.endTime ? `, van ${info.startTime} tot ${info.endTime}` : info.startTime ? `, vanaf ${info.startTime}` : "";
  return `**Datum:** ${date}${hours}.`;
}

// Standaardtekst per sjabloon: kort, met de persoonlijke velden, zonder verzonnen datum, prijs, plaats of voorwaarden.
// Datum en uren zijn velden: ze worden pas bij het versturen ingevuld, en alleen als de datum bevestigd is. Het bestuur
// vult de praktische afspraken zelf aan. Contact en handtekening van de juiste wijk komen onderaan uit de mailverbinding.
export function garageDefaultContent(template: GarageTemplate, info: GarageEventInfo): NewsletterContent {
  const t = info.title;
  const when = rich("**Datum:** {datum}\n**Uren:** {uren}");
  const base = {
    greeting: "Beste {voornaam},",
    images: [] as NewsletterImage[],
    buttons: { facebook: false, website: true },
    closing: [rich("Met vriendelijke groeten,"), rich(`De organisatie van ${t}`)],
    outlook: { title: "", blocks: [] },
  };
  const question = rich("Heb je een vraag of klopt er iets niet? Antwoord gewoon op deze mail.");
  switch (template) {
    case "inschrijvingsbevestiging":
      return {
        ...base,
        subject: `We ontvingen je inschrijving voor ${t} ({inschrijvingsnummer})`,
        preheader: "Je inschrijving is goed aangekomen. Dit is nog geen goedkeuring.",
        title: "We ontvingen je inschrijving",
        subtitle: t,
        blocks: [
          rich(`Bedankt om in te schrijven voor **${t}**. Dit hebben we ontvangen:`),
          rich("**Inschrijvingsnummer:** {inschrijvingsnummer}\n**Naam:** {voornaam} {familienaam}\n**Verkoopadres:** {verkoopadres}\n**Wijk:** {wijk}\n**Status:** {status}"),
          when,
          rich("**Let op:** dit is een ontvangstbevestiging, nog geen goedkeuring. Je krijgt een nieuwe mail zodra je deelname bevestigd is."),
          rich("Meer praktische informatie volgt later."),
          question,
        ],
      };
    case "deelnamebevestiging":
      return {
        ...base,
        subject: `Je deelname aan ${t} is bevestigd`,
        preheader: "Je deelname is definitief bevestigd. Je verkooplocatie: {locatienummer}.",
        title: "Je deelname is bevestigd",
        subtitle: t,
        blocks: [
          rich(`Goed nieuws: je deelname aan **${t}** is definitief bevestigd.`),
          rich("**Verkooplocatie:** {locatienummer}\n**Verkoopadres:** {verkoopadres}\n**Inschrijvingsnummer:** {inschrijvingsnummer}"),
          when,
          rich("Koos je ervoor om op de kaart te staan? Dan vinden bezoekers je met dit locatienummer op de kaart en de flyer, zodra die gepubliceerd zijn."),
          rich("**Praktische afspraken:** schrijf hier de afspraken van je wijk."),
          question,
        ],
      };
    case "praktisch":
      return {
        ...base,
        subject: `Praktische informatie over ${t}`,
        preheader: `Praktische informatie over ${t}.`,
        title: "Praktische informatie",
        subtitle: t,
        blocks: [when, rich("Schrijf hier de praktische informatie."), question],
      };
    case "herinnering":
      return {
        ...base,
        subject: `Herinnering: ${t}`,
        preheader: `Een korte herinnering aan ${t}.`,
        title: "Tot binnenkort!",
        subtitle: t,
        blocks: [rich(`Graag herinneren we je aan **${t}**.`), when, rich("**Je verkoopadres:** {verkoopadres}"), question],
      };
    case "wijziging":
      return {
        ...base,
        subject: `Belangrijke wijziging: ${t}`,
        preheader: `Er is een wijziging voor ${t}.`,
        title: "Belangrijke wijziging",
        subtitle: t,
        blocks: [rich("Schrijf hier wat er verandert en wat je als deelnemer moet doen."), when, question],
      };
    case "annulering":
      return {
        ...base,
        subject: `Annulering: ${t}`,
        preheader: `Belangrijk bericht over ${t}.`,
        title: "Annulering",
        subtitle: t,
        blocks: [rich("Schrijf hier wat er geannuleerd wordt en wat dat voor je betekent."), question],
      };
    case "bedankmail":
      return {
        ...base,
        subject: `Bedankt voor je deelname aan ${t}!`,
        preheader: `Bedankt om mee te doen aan ${t}.`,
        title: "Bedankt!",
        subtitle: t,
        blocks: [rich(`Bedankt om mee te doen aan **${t}**.`), rich("Schrijf hier een persoonlijk woordje.")],
      };
  }
}

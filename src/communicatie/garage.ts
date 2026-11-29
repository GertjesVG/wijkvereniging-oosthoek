// Evenementencommunicatie voor de Garageverkoop: sjablonen, standaardteksten en ontvangersfilter. Gedeeld door de
// server (server/communicatie.ts) en het beheer (src/beheer/garage/GarageCommunicatie.tsx). Zonder DOM en alleen met
// imports zonder neveneffecten, zodat Node-tests, Workers en de browser dit bestand rechtstreeks gebruiken.
//
// Een Garageverkoopmail is een gewone evenementmail (comm_newsletters) met een rij in comm_garage (migratie 0021):
// welk sjabloon, welke wijk (of gezamenlijk), welke statussen, of één deelnemer. Er is geen tweede mailsysteem.
import type { GarageStatus } from "../garage/api.ts";
import { rich, type Kind, type NewsletterContent, type NewsletterImage } from "./inhoud.ts";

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

// Wat het evenement zelf weet (garage_events). Ontbreekt de datum, dan staat er "Datum volgt": nooit iets verzonnen.
export type GarageEventInfo = { title: string; year: number; date: string | null; startTime: string | null; endTime: string | null };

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

// Standaardtekst per sjabloon: neutraal, zonder verzonnen datum, prijs, plaats of voorwaarden. Het bestuur vult aan.
export function garageDefaultContent(template: GarageTemplate, info: GarageEventInfo): NewsletterContent {
  const t = info.title;
  const when = rich(dateLine(info));
  const base = {
    greeting: "Beste deelnemer,",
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
        subject: `Je inschrijving voor ${t} is ontvangen`,
        preheader: `We hebben je inschrijving voor ${t} goed ontvangen.`,
        title: "Bedankt voor je inschrijving!",
        subtitle: `We hebben je inschrijving voor ${t} goed ontvangen.`,
        blocks: [rich("We bekijken je inschrijving en laten je weten wanneer je deelname bevestigd is."), when, question],
      };
    case "deelnamebevestiging":
      return {
        ...base,
        subject: `Je deelname aan ${t} is bevestigd`,
        preheader: `Je deelname aan ${t} is bevestigd.`,
        title: "Je deelname is bevestigd",
        subtitle: t,
        blocks: [rich(`Goed nieuws: je deelname aan **${t}** is bevestigd.`), when, rich("Meer praktische informatie volgt."), question],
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
        subtitle: `Een korte herinnering aan ${t}.`,
        blocks: [rich(`Graag herinneren we je aan **${t}**.`), when, question],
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

// Garageverkoop: vaste standaardteksten (opdracht Gert 05-12-2026, 20261205-garageverkoop-inhoud). Zuiver bestand zonder
// imports: het formulier, het beheer, de flyer, de server en de mail gebruiken dezelfde tekst.

// Standaard deelnamereglement. Een CONCEPT: het bestuur past het aan in Beheer › Garageverkoop › Instellingen › Evenement
// (garage_events.conditions_text); wat daar bewaard is, geldt. Eerst de wettelijke verplichtingen, dan de afspraken die de
// organisatie zelf toevoegt. Bronnen (nagekeken 05-12-2026): KB 24-09-2006 ambulante activiteiten, art. 6 (eigen goederen,
// niet gekocht of gemaakt om te verkopen, occasioneel) en art. 5 (geen wapens of geneesmiddelen); politieverordening Beerse
// 27-08-2026 (geen inname van het openbaar domein zonder vergunning, geluid, netheid). De specifieke voorwaarden van een
// gemeentelijke toelating komen erbij zodra die er is.
export const DEFAULT_CONDITIONS = `Deelnamevoorwaarden garageverkoop

Wettelijke verplichtingen
1. Je verkoopt uitsluitend eigen tweedehands spullen als particulier.
2. Goederen die speciaal aangekocht of gemaakt zijn om te verkopen, zijn niet toegelaten.
3. Hou voetpaden, fietspaden en de openbare weg vrij: zonder vergunning van de gemeente mag je die niet innemen.
4. Verkoop geen illegale, gevaarlijke of gestolen goederen, geen wapens en geen geneesmiddelen.
5. Respecteer alle toepasselijke wettelijke en gemeentelijke voorschriften, zoals die over geluid en netheid.

Afspraken van de organisatie
6. Je verkoopt vanuit je eigen garage, oprit, voortuin of een toegelaten privéverkooplocatie.
7. Ook vuurwerk, voeding en alcohol zijn niet toegelaten.
8. Hou doorgangen voor hulpdiensten vrij.
9. Respecteer de afgesproken verkoopuren, je buren, bezoekers en de aanwijzingen van de organisatie en hulpdiensten.
10. Hou toezicht op je spullen en laat je verkoopplaats netjes achter.`;

// Korte versie voor de flyer ("Regels in het kort"), als in Instellingen geen eigen info voor verkopers staat.
export const FLYER_RULES = [
  "Je verkoopt alleen eigen tweedehands spullen, als particulier.",
  "Geen goederen die aangekocht of gemaakt zijn om te verkopen.",
  "Verkoop op je eigen terrein: garage, oprit of voortuin.",
  "Hou voetpad, fietspad en doorgang vrij.",
  "Door in te schrijven aanvaard je de deelnamevoorwaarden.",
];

// Belangrijke telefoonnummers (opdracht Gert 05-12-2026 en 07-12-2026). Op de flyer en in de bevestigingsmail. 014 61 10 03 =
// politiekantoor Beerse volgens beerse.be/politie (05-12-2026). 0800 25 101 (Politie Regio Turnhout, algemene informatie):
// door Gert officieel gecontroleerd en bevestigd op 07-12-2026.
export const GARAGE_PHONES: { label: string; number: string }[] = [
  { label: "Politie Regio Turnhout, algemene informatie", number: "0800 25 101" },
  { label: "Politiekantoor Beerse", number: "014 61 10 03" },
  { label: "Dringende politiehulp", number: "101" },
  { label: "Ambulance en brandweer", number: "112" },
];

// Deelt een voorwaardentekst op voor de weergave: blokken gescheiden door een lege regel; in een blok van meer regels is een
// eerste regel zonder nummer de kop ("Wettelijke verplichtingen"), de rest zijn de regels zelf. Vrije tekst blijft gewoon tekst.
export type ConditionsBlock = { heading: string | null; lines: string[] };
export function conditionsBlocks(text: string): ConditionsBlock[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length)
    .map((lines) =>
      lines.length > 1 && !/^\d+[.)]\s/.test(lines[0]) ? { heading: lines[0], lines: lines.slice(1) } : { heading: null, lines },
    );
}

// De e-mailadressen van de deelnemende wijken, alleen die die ingevuld zijn (bv. "Wijk Hemelrijk" pas als er een adres is).
export const contactLines = (associations: { name: string; email: string | null | undefined }[]) =>
  associations.filter((a) => a.email && a.email.trim()).map((a) => ({ name: a.name, email: a.email!.trim() }));

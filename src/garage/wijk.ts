// Garageverkoop: bij welke wijk hoort een adres? Eén bron voor server, beheer en website. Bewust zonder imports, zodat
// Node-tests en de browser dit rechtstreeks kunnen gebruiken. De regels zelf staan in de database (association_streets,
// migratie 0020: de 51 regels uit WIJKINDELING-OOSTHOEK-HEMELRIJK.md, later aan te vullen in het beheer).
//
// Een regel = straat + pariteit (alle/even/oneven) + optioneel bereik van huisnummers. Een bereik is inclusief: "10 tot 48"
// telt 10 en 48 mee. Zo leest de gemeentelijke lijst het ook: bv. Steenovensstraat 2-44 even is Krommenhof en 46-68 even
// Oosthoek, en Antwerpseweg 78 staat in geen enkele wijk (gat tussen 2-76 Hemelrijk en 80-86 Westhoek).
//
// Precies één passende regel ⇒ die wijk (zeker). Geen of meer dan één ⇒ null = "Te controleren": de beheerder kiest.
// Een wijk die voor het evenement niet meedoet, telt niet mee.

export type Parity = "alle" | "even" | "oneven";

export type StreetRule = {
  id?: number;
  associationId: string;
  street: string;
  parity: Parity;
  // null = geen ondergrens of bovengrens (een volledige straat heeft beide null).
  from: number | null;
  to: number | null;
};

export type Assignment = {
  // null = niet zeker: "Te controleren".
  associationId: string | null;
  // De officiële schrijfwijze als de straat in de lijst staat ("dr paul janssenstraat" → "Dr. Paul Janssenstraat").
  street: string | null;
  // Aantal passende regels (0, 1 of meer).
  matches: number;
  // Waarom niet zeker; null als het zeker is.
  reason: string | null;
};

// Kleine letters, zonder accenten, leestekens en spaties: "Sint Lambertusstraat" = "Sint-Lambertusstraat",
// "Dr Paul Janssenstraat" = "Dr. Paul Janssenstraat". Zelfde regel als normalize() in server/basis.ts, zonder spaties.
export function streetKey(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

// De officiële schrijfwijze van een straat uit een lijst (bv. de straatnamen van Beerse), of null als ze er niet in staat:
// "Dr Paul Janssenstraat" → "Dr. Paul Janssenstraat". Zelfde normalisatie als streetKey().
export function officialStreet(list: readonly string[], input: string): string | null {
  const key = streetKey(input);
  return key ? (list.find((name) => streetKey(name) === key) ?? null) : null;
}

// Het huisnummer als getal: de cijfers vooraan, zoals parseHouseNumber() in server/locaties.ts ("12A" → 12,
// "12 bus 3" → 12, "007" → 7). null = geen huisnummer.
export function houseNumberValue(raw: string) {
  const digits = /^\s*(\d+)/.exec(raw ?? "")?.[1];
  if (!digits) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

export function ruleMatches(rule: StreetRule, key: string, n: number | null) {
  if (streetKey(rule.street) !== key) return false;
  const full = rule.parity === "alle" && rule.from === null && rule.to === null;
  if (full) return true;
  if (n === null) return false;
  if (rule.parity === "even" && n % 2 !== 0) return false;
  if (rule.parity === "oneven" && n % 2 !== 1) return false;
  if (rule.from !== null && n < rule.from) return false;
  if (rule.to !== null && n > rule.to) return false;
  return true;
}

// activeAssociations: de wijken die voor het evenement meedoen; undefined = alle wijken van de regels.
export function assignAssociation(
  rules: StreetRule[],
  street: string,
  houseNumber: string,
  activeAssociations?: string[],
): Assignment {
  const key = streetKey(street);
  const usable = activeAssociations ? rules.filter((r) => activeAssociations.includes(r.associationId)) : rules;
  const known = usable.find((r) => streetKey(r.street) === key);
  if (!key || !known)
    return { associationId: null, street: null, matches: 0, reason: "Deze straat staat niet in de stratenlijst van de deelnemende wijken." };
  const n = houseNumberValue(houseNumber);
  const hits = usable.filter((r) => ruleMatches(r, key, n));
  if (hits.length === 1) return { associationId: hits[0].associationId, street: hits[0].street, matches: 1, reason: null };
  if (hits.length === 0)
    return {
      associationId: null,
      street: known.street,
      matches: 0,
      reason:
        n === null
          ? `Geen huisnummer: ${known.street} hoort maar voor een deel bij een deelnemende wijk.`
          : `Huisnummer ${n} van ${known.street} valt buiten de deelnemende wijken volgens de stratenlijst.`,
    };
  return {
    associationId: null,
    street: known.street,
    matches: hits.length,
    reason: `Meer dan één regel van de stratenlijst past op ${known.street} ${n ?? ""}`.trim() + ": kies de wijk.",
  };
}

// ---------- Kaartvak per wijk ----------

// Zuid, west, noord, oost (WGS84). Gemeten 05-12-2026 bij de geolocatiedienst van Digitaal Vlaanderen: de straatvakken van
// alle hele straten en de adrespunten aan de uiteinden van de straatdelen uit de wijkindeling (migratie 0020). Alleen om de
// kaart bij het openen beide wijken (of de gekozen wijk) te laten tonen; bij welke wijk een adres hoort, beslist
// assignAssociation(). Een nieuwe wijk zonder vak: de kaart toont dan de andere wijken en de locaties zelf.
export const WIJK_BOUNDS: Record<string, readonly [number, number, number, number]> = {
  oosthoek: [51.31869, 4.86034, 51.33837, 4.8914],
  hemelrijk: [51.30606, 4.8227, 51.31495, 4.85575],
};

// Het vak rond de gevraagde wijken ([[zuid, west], [noord, oost]]); zonder bekende wijk: beide wijken.
export function wijkenBounds(ids: readonly string[] = []): [[number, number], [number, number]] {
  const known = ids.map((id) => WIJK_BOUNDS[id]).filter(Boolean);
  const list = known.length ? known : Object.values(WIJK_BOUNDS);
  return [
    [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1]))],
    [Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))],
  ];
}

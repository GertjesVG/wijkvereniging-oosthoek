// Verzendverbinding per wijk (migratie 0024, server/mailverbinding.ts): de toestand in mensentaal. Zonder imports en
// zonder DOM, zodat server, beheer en Node-tests dit bestand rechtstreeks gebruiken.

export type ConnectionState = "verbonden" | "niet_verbonden" | "tijdelijk";

export const CONNECTION_LABELS: Record<ConnectionState, string> = {
  verbonden: "Verbonden",
  niet_verbonden: "Niet verbonden",
  tijdelijk: "Tijdelijk niet beschikbaar",
};

// Het script komt elke 5 minuten langs; drie rondes gemist = niet meer "verbonden".
export const CONTACT_WINDOW_MS = 15 * 60_000;

// Niet verbonden: geen sleutel, of het script meldde zich nooit. Tijdelijk niet beschikbaar: het meldde zich vroeger wel,
// maar niet meer in het laatste kwartier, of de laatste terugmelding was een fout. Anders: verbonden.
export function connectionState(
  c: { keySet: boolean; lastContactAt: string | null; lastError: string | null },
  now = Date.now(),
): ConnectionState {
  if (!c.keySet || !c.lastContactAt) return "niet_verbonden";
  const last = Date.parse(c.lastContactAt);
  if (Number.isNaN(last) || now - last > CONTACT_WINDOW_MS || c.lastError) return "tijdelijk";
  return "verbonden";
}

// Korte naam van een wijk voor in zinnen: "Wijkvereniging Oosthoek" → "Oosthoek", "Wijk Hemelrijk" → "Hemelrijk".
export const shortName = (name: string) => name.replace(/^(vzw\s+)?(wijkvereniging|wijk)\s+/i, "").trim() || name;

// Waarom een bericht van deze wijk (nog) niet vertrekt; null = het kan vertrekken.
export function waitingText(name: string, c: { state: ConnectionState; sending: boolean } | null) {
  if (!c) return `Wacht op verbinding ${shortName(name)}`;
  if (!c.sending) return `Wacht: verzending ${shortName(name)} staat op pauze`;
  if (c.state !== "verbonden") return `Wacht op verbinding ${shortName(name)}`;
  return null;
}

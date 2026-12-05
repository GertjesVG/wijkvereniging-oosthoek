// Beheer → Garageverkoop → Flyer- en kaartgenerator. B2 laadt dit onderdeel lazy in het beheer:
//   const FlyerGenerator = lazy(() => import("../garage/flyer/FlyerGenerator"));  <FlyerGenerator eventId="garageverkoop-2027" />
// De gegevens komen uitsluitend uit GET /api/beheer/garage/evenementen/<jaar>/publieke-dataset: dezelfde locaties en velden
// als de openbare kaart, voor iedereen die dit jaar mag zien (ook alleen_lezen). Zo kan er nooit een naam, e-mailadres of
// telefoonnummer van een deelnemer op een flyer of kaart komen. Daarnaast alleen het algemene contactadres van elke wijk
// (GET /api/beheer/garage/wijken), voor de inschrijvingsflyer.
import { useCallback, useEffect, useState } from "react";
import FlyerStudio from "./FlyerStudio";
import { cleanLocations, type PublicDataset } from "./gegevens";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; dataset: PublicDataset };

async function load(eventId: string): Promise<PublicDataset> {
  const year = /^garageverkoop-(\d{4})$/.exec(eventId)?.[1];
  if (!year) throw new Error("Onbekend evenement.");
  const response = await fetch(`/api/beheer/garage/evenementen/${year}/publieke-dataset`, {
    credentials: "same-origin",
    headers: { Accept: "application/json", "Cache-Control": "no-cache" },
  });
  if (response.status === 401) throw new Error("Je bent afgemeld. Meld je opnieuw aan.");
  if (response.status === 403) throw new Error("Je hebt geen toegang tot dit jaar.");
  if (!response.ok) throw new Error(response.status === 404 ? "Dit Garageverkoopjaar bestaat niet." : "De gegevens konden niet geladen worden.");
  const data = (await response.json()) as PublicDataset;
  const emails = await associationEmails();
  // Nogmaals alleen de toegelaten velden, ook als de server er ooit meer zou meesturen.
  return {
    ...data,
    event: { ...data.event, associations: data.event.associations.map((a) => ({ ...a, email: emails.get(a.id) ?? null })) },
    locations: cleanLocations(data.locations),
  };
}

// Het algemene contactadres van elke wijk (Wijken › contact-e-mail), voor het vak "Vragen?" op de inschrijvingsflyer. Geen
// persoonsgegevens van deelnemers. Lukt het niet, dan staat er op de flyer alleen wat in Instellingen › contact staat.
async function associationEmails(): Promise<Map<string, string>> {
  try {
    const response = await fetch("/api/beheer/garage/wijken", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!response.ok) return new Map();
    const list = (await response.json()) as unknown;
    if (!Array.isArray(list)) return new Map();
    const out = new Map<string, string>();
    for (const item of list as { id?: unknown; contactEmail?: unknown }[])
      if (typeof item?.id === "string" && typeof item.contactEmail === "string" && item.contactEmail.trim()) out.set(item.id, item.contactEmail.trim());
    return out;
  } catch {
    return new Map();
  }
}

export default function FlyerGenerator({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setState({ kind: "loading" });
    load(eventId)
      .then((dataset) => current && setState({ kind: "ok", dataset }))
      .catch((error: unknown) => current && setState({ kind: "error", message: error instanceof Error ? error.message : "De gegevens konden niet geladen worden." }));
    return () => {
      current = false;
    };
  }, [eventId, round]);
  const refresh = useCallback(() => setRound((n) => n + 1), []);

  if (state.kind === "loading") return <p className="flyer-loading">De gegevens worden geladen…</p>;
  if (state.kind === "error")
    return (
      <p className="flyer-note flyer-note-error" role="alert">
        {state.message}
      </p>
    );
  return (
    <section className="flyer-generator" aria-labelledby="flyer-title">
      <h2 id="flyer-title">Flyer- en kaartgenerator {state.dataset.event.year}</h2>
      <p className="flyer-lead">
        De flyer en de kaarten gebruiken uitsluitend de openbare gegevens: dezelfde adressen en nummers als de openbare verkoopkaart. Namen, e-mailadressen en
        telefoonnummers van deelnemers komen er nooit op; de inschrijvingsflyer toont alleen het algemene e-mailadres van elke wijk.
      </p>
      <FlyerStudio dataset={state.dataset} mode="beheer" onRefresh={refresh} />
    </section>
  );
}

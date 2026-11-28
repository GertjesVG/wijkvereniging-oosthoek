// De beheerbare teksten op de website (lijst en oorspronkelijke teksten: src/content/teksten.ts).
// De pagina toont meteen de oorspronkelijke tekst en haalt op de achtergrond één keer /api/teksten op. Geen antwoord,
// een fout of een lege lijst: dan blijft alles zoals het was. Teksten worden als gewone tekst getoond, nooit als HTML.
// Teksten van het getoonde evenementjaar (Sinterklaasbeheer, via GET /api/evenement) gaan voor op de algemene; de
// plaatshouders {jaar}, {volgend jaar} en {datum} vullen zich met dat jaar in (src/evenement/fase.ts).
import { Fragment, useSyncExternalStore } from "react";
import { textOverrides, texts, type TextKey } from "./content/teksten";
import { fillEventText } from "./evenement/fase";
import { useEventInfo } from "./evenement/useFase";

let current: Partial<Record<TextKey, string>> = {};
let started = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const snapshot = () => current;

// Eén keer per bezoek, bij het starten van de website (main.tsx).
export function loadTexts() {
  if (started) return;
  started = true;
  fetch("/api/teksten", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: unknown) => {
      const found = textOverrides(body);
      if (Object.keys(found).length === 0) return;
      current = found;
      listeners.forEach((listener) => listener());
    })
    .catch(() => {});
}

// t("sleutel") = de jaartekst, anders de aangepaste tekst, anders (alleen als de pagina er een meegeeft, bv. uit een
// gepubliceerd routeplan) die vervangtekst, anders de oorspronkelijke. Een tekst die de beheerder aanpaste, gaat altijd voor.
export function useTexts(derived?: Record<string, string>) {
  const overrides = useSyncExternalStore(subscribe, snapshot, snapshot);
  const info = useEventInfo();
  const yearTexts = textOverrides({ teksten: info.texts });
  return (key: TextKey) => fillEventText(yearTexts[key] ?? overrides[key] ?? derived?.[key] ?? texts[key].text, info.year, info.date);
}

// Een tekst met "lines": elke nieuwe regel wordt een <br />, zoals in de oorspronkelijke opmaak van titels.
export function Lines({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {part}
        </Fragment>
      ))}
    </>
  );
}

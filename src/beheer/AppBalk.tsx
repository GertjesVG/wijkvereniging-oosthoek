// Schermdelen van de geïnstalleerde app "Wijkbeheer": de knop "App installeren" en de meldingen onderaan (nieuwe versie,
// geen internetverbinding). De toestand komt uit app.ts.
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { CircleCheck, Download, RefreshCw, Share, WifiOff, X } from "lucide-react";
import { appState, applyUpdate, installApp, subscribeApp, type InstallWay } from "./app";

const useApp = () => useSyncExternalStore(subscribeApp, appState);

const isAndroid = () => /Android/.test(navigator.userAgent);

// De weg via de browser zelf, in drie korte stappen. Voor iPhone/iPad, en voor elke browser die geen eigen
// installatievenster aanbiedt (Firefox, Safari op de computer, of Chrome nadat het venster eerder is weggeklikt).
const STEPS: Record<Exclude<InstallWay, "knop" | null>, { steps: ReactNode[]; after: string }> = {
  ios: {
    steps: [
      <>
        Tik op de deelknop <Share size={16} aria-label="vierkant met een pijl omhoog" /> van je browser.
      </>,
      <>
        Kies <strong>Zet op beginscherm</strong>.
      </>,
      <>
        Tik op <strong>Voeg toe</strong>.
      </>,
    ],
    after: "Daarna staat Wijkbeheer als app op je beginscherm.",
  },
  android: {
    steps: [
      <>
        Tik op het menu van je browser: de <strong>drie puntjes</strong> of <strong>drie streepjes</strong>, bovenaan of onderaan.
      </>,
      <>
        Kies <strong>App installeren</strong> of <strong>Toevoegen aan startscherm</strong>.
      </>,
      <>
        Tik op <strong>Installeren</strong> of <strong>Toevoegen</strong>.
      </>,
    ],
    after: "Zie je die keuze niet? Open het beheer dan in Chrome.",
  },
  computer: {
    steps: [
      <>
        Klik op het menu van je browser: de <strong>drie puntjes</strong> of <strong>drie streepjes</strong> rechtsboven.
      </>,
      <>
        Kies <strong>App installeren</strong> (in Chrome onder “Casten, opslaan en delen”, in Edge onder “Apps”).
      </>,
      <>
        Klik op <strong>Installeren</strong>.
      </>,
    ],
    after: "Zie je die keuze niet? Open het beheer dan in Chrome of Edge.",
  },
};

// Na het installeren, of als de app al op het toestel staat maar het beheer in de gewone browser open is: zeggen waar
// de app te vinden is. Op Android komt een nieuwe app vaak alleen in de lijst met alle apps, niet op het startscherm.
function Installed() {
  return (
    <div className="app-install-done" role="status">
      <CircleCheck size={20} aria-hidden="true" />
      <div>
        <strong>Wijkbeheer staat op dit toestel</strong>
        {isAndroid() ? (
          <ol>
            <li>Veeg op je startscherm omhoog: je ziet al je apps.</li>
            <li>
              Zoek <strong>Wijkbeheer</strong> en tik erop om de app te openen.
            </li>
            <li>
              Op het startscherm zetten? Hou het icoon ingedrukt en kies <strong>Toevoegen aan Start</strong>.
            </li>
          </ol>
        ) : (
          <p>
            Je vindt de app in het startmenu of op het bureaublad, onder de naam <strong>Wijkbeheer</strong>.
          </p>
        )}
      </div>
    </div>
  );
}

// Altijd zichtbaar zolang het beheer niet als app geopend is. Kan de browser zelf installeren, dan doet één tik dat;
// anders toont de knop drie korte stappen voor dit toestel.
export function InstallButton({ variant }: { variant: "login" | "menu" }) {
  const { install, installed } = useApp();
  const [help, setHelp] = useState(false);
  if (installed)
    return (
      <div className={`app-install app-install-${variant}`}>
        <Installed />
      </div>
    );
  if (!install) return null;
  const guide = install === "knop" ? null : STEPS[install];
  return (
    <div className={`app-install app-install-${variant}`}>
      <button type="button" className="btn app-install-btn" aria-expanded={guide ? help : undefined} onClick={() => (guide ? setHelp((open) => !open) : void installApp())}>
        <Download size={18} aria-hidden="true" />
        <span>App installeren</span>
      </button>
      {variant === "login" && !help && <p className="muted small app-install-hint">Zet Wijkbeheer als app op je toestel.</p>}
      {guide && help && (
        <div className="app-install-help" role="group" aria-label="Zo installeer je de app">
          <button type="button" className="app-install-close" onClick={() => setHelp(false)} aria-label="Uitleg sluiten">
            <X size={18} aria-hidden="true" />
          </button>
          <ol>
            {guide.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          <p className="small">{guide.after}</p>
        </div>
      )}
    </div>
  );
}

// Onderaan elk scherm, ook het aanmeldscherm. Er wordt nooit vanzelf herladen: wie iets aan het invullen is, bewaart
// eerst en drukt dan zelf op "Bijwerken".
export function AppNotices() {
  const { update, offline } = useApp();
  if (!update && !offline) return null;
  return (
    <div className="app-notices">
      {offline && (
        <p className="app-notice app-notice-offline" role="alert">
          <WifiOff size={18} aria-hidden="true" />
          <span>Geen internetverbinding. Controleer je verbinding en probeer opnieuw.</span>
        </p>
      )}
      {update && !offline && (
        <p className="app-notice app-notice-update" role="status">
          <span>
            <strong>Nieuwe versie beschikbaar</strong>
            <small>Bewaar eerst wat je aan het invullen bent.</small>
          </span>
          <button type="button" className="btn btn-small" onClick={applyUpdate}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Bijwerken</span>
          </button>
        </p>
      )}
    </div>
  );
}

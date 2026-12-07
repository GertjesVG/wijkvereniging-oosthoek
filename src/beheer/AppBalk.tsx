// Schermdelen van de geïnstalleerde app "Wijkbeheer": de knop "App installeren" en de meldingen bovenaan (nieuwe versie,
// geen internetverbinding). De toestand komt uit app.ts.
import { useState, useSyncExternalStore } from "react";
import { Download, RefreshCw, Share, WifiOff, X } from "lucide-react";
import { appState, applyUpdate, installApp, subscribeApp } from "./app";

const useApp = () => useSyncExternalStore(subscribeApp, appState);

// Alleen zichtbaar als installeren kan en de app nog niet geïnstalleerd is. Op iPhone en iPad opent de knop drie stappen.
export function InstallButton({ variant }: { variant: "login" | "menu" }) {
  const { install } = useApp();
  const [help, setHelp] = useState(false);
  if (!install) return null;
  return (
    <div className={`app-install app-install-${variant}`}>
      <button type="button" className="btn app-install-btn" aria-expanded={install === "ios" ? help : undefined} onClick={() => (install === "ios" ? setHelp((open) => !open) : void installApp())}>
        <Download size={18} aria-hidden="true" />
        <span>App installeren</span>
      </button>
      {variant === "login" && !help && <p className="muted small app-install-hint">Zet Wijkbeheer als app op je toestel.</p>}
      {install === "ios" && help && (
        <div className="app-install-help" role="group" aria-label="Zo installeer je de app">
          <button type="button" className="app-install-close" onClick={() => setHelp(false)} aria-label="Uitleg sluiten">
            <X size={18} aria-hidden="true" />
          </button>
          <ol>
            <li>
              Tik op de deelknop <Share size={16} aria-label="vierkant met een pijl omhoog" /> van je browser.
            </li>
            <li>
              Kies <strong>Zet op beginscherm</strong>.
            </li>
            <li>
              Tik op <strong>Voeg toe</strong>.
            </li>
          </ol>
          <p className="small">Daarna staat Wijkbeheer als app op je beginscherm.</p>
        </div>
      )}
    </div>
  );
}

// Bovenaan elk scherm, ook het aanmeldscherm. Er wordt nooit vanzelf herladen: wie iets aan het invullen is, bewaart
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

// Wijkbeheer als geïnstalleerde app (opdracht Gert 07-12-2026; bestanden: beheer-pwa.mjs). Dit bestand houdt drie dingen
// bij voor het scherm: kan de app geïnstalleerd worden, is er een nieuwe versie gepubliceerd, en is er internet.
// Niets hiervan raakt aan aanmelden, rechten of gegevens: dat blijft volledig bij de server.

export type InstallWay =
  // De browser kan zelf installeren (Chrome, Edge, Samsung Internet): één tik op de knop.
  | "knop"
  // iPhone en iPad: installeren gaat via de deelknop van de browser; de knop toont drie korte stappen.
  | "ios"
  // Al geïnstalleerd, of een browser die niet kan installeren: geen knop.
  | null;

export type AppState = { install: InstallWay; update: boolean; offline: boolean };

// Het uitgestelde installatievenster van de browser (niet-standaard gebeurtenis "beforeinstallprompt").
type InstallPrompt = Event & { prompt: () => Promise<unknown>; userChoice?: Promise<{ outcome: "accepted" | "dismissed" }> };

// Zuivere beslissing (getest in tests/app.test.mjs): welke installatieweg hoort bij deze browser?
export function installWay(input: { standalone: boolean; prompt: boolean; userAgent: string; platform: string; touchPoints: number }): InstallWay {
  if (input.standalone) return null;
  if (input.prompt) return "knop";
  // iPad meldt zich sinds iPadOS 13 als "MacIntel" met een aanraakscherm.
  const ios = /iPad|iPhone|iPod/.test(input.userAgent) || (input.platform === "MacIntel" && input.touchPoints > 1);
  return ios ? "ios" : null;
}

// Is er een andere versie gepubliceerd dan de versie die nu open staat? Zonder gekende versie (ontwikkeling): nooit.
export const isNewer = (loaded: string | null, published: unknown) =>
  Boolean(loaded) && typeof published === "string" && published.length > 0 && published !== loaded;

const CHECK_EVERY_MS = 15 * 60 * 1000;

let prompt: InstallPrompt | null = null;
let installed = false;
let update = false;
let state: AppState = { install: null, update: false, offline: false };
const listeners = new Set<() => void>();

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function refresh() {
  const next: AppState = {
    install: installed
      ? null
      : installWay({
          standalone: isStandalone(),
          prompt: prompt !== null,
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          touchPoints: navigator.maxTouchPoints,
        }),
    update,
    offline: !navigator.onLine,
  };
  if (next.install === state.install && next.update === state.update && next.offline === state.offline) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export const appState = () => state;
export function subscribeApp(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// De knop "App installeren" bij een browser die zelf kan installeren.
export async function installApp() {
  const current = prompt;
  if (!current) return;
  // De browser staat één keer vragen toe; daarna stuurt hij zelf een nieuw venster als installeren nog kan.
  prompt = null;
  try {
    await current.prompt();
    if ((await current.userChoice)?.outcome === "accepted") installed = true;
  } catch {
    // Geweigerd of al getoond: de knop verdwijnt gewoon.
  }
  refresh();
}

// "Bijwerken": de pagina opnieuw laden haalt de nieuwste versie op (het beheer wordt nooit uit een cache geladen).
export function applyUpdate() {
  window.location.reload();
}

const loadedVersion = () => {
  const value = document.querySelector('meta[name="wijkbeheer-versie"]')?.getAttribute("content") ?? "";
  return value && !value.startsWith("__") ? value : null;
};

async function checkVersion() {
  const loaded = loadedVersion();
  if (!loaded || update || !navigator.onLine) return;
  try {
    const response = await fetch("versie.json", { cache: "no-store", credentials: "omit" });
    if (!response.ok) return;
    const data = (await response.json()) as { versie?: unknown };
    if (isNewer(loaded, data.versie)) {
      update = true;
      refresh();
    }
  } catch {
    // Geen verbinding: bij de volgende controle opnieuw.
  }
}

// Eén keer starten, vóór het scherm getekend wordt (main.tsx), zodat het installatievenster van de browser niet gemist wordt.
export function startApp() {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Geen eigen balkje van de browser: de knop "App installeren" doet dit.
    event.preventDefault();
    prompt = event as InstallPrompt;
    refresh();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    prompt = null;
    refresh();
  });
  window.addEventListener("online", () => {
    refresh();
    void checkVersion();
  });
  window.addEventListener("offline", refresh);
  window.matchMedia("(display-mode: standalone)").addEventListener("change", refresh);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkVersion();
  });
  window.setInterval(() => void checkVersion(), CHECK_EVERY_MS);
  refresh();
  // De serviceworker alleen in de gepubliceerde build (in ontwikkeling bestaat sw.js niet). Hij bewaart alleen de pagina
  // "geen internetverbinding".
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => undefined);
    });
  }
}

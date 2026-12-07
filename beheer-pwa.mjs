// Wijkbeheer als installeerbare app (PWA), opdracht Gert 07-12-2026. Eén plaats voor alles wat de browser daarvoor nodig
// heeft; vite.config.ts (mode beheer) schrijft het bij elke build naar _site/beheer/:
//   manifest.webmanifest  naam, iconen, startadres en bereik (/beheer/)
//   sw.js                 de serviceworker: bewaart ALLEEN de pagina "geen internetverbinding"
//   offline.html          die pagina
//   versie.json           de versie van deze build; het beheer vergelijkt ze met zijn eigen versie
// Bewust zo eenvoudig mogelijk: het beheer zelf komt altijd vers van de server (Cache-Control: no-store op /beheer/*), dus
// een gepubliceerde versie is er meteen, zonder oude bestanden naast nieuwe. Er wordt geen enkel API-antwoord, geen lijst,
// geen kaart en geen mail bewaard; aanmelden, rechten en uitloggen lopen ongewijzigd via de server.
import { createHash } from "node:crypto";

export const APP_NAME = "Wijkbeheer";
export const APP_SCOPE = "/beheer/";
export const THEME_COLOR = "#24583d";
export const BACKGROUND_COLOR = "#f4f6f2";
export const OFFLINE_MESSAGE = "Geen internetverbinding. Controleer je verbinding en probeer opnieuw.";
// Staat in beheer/index.html; de build zet er de echte versie in. In ontwikkeling blijft dit staan: dan geen versiecontrole.
export const VERSION_PLACEHOLDER = "__WIJKBEHEER_VERSIE__";

// Iconen: het volledige officiële logo op wit (public/assets, online onder /sinterklaas/assets/). "maskable" heeft extra
// rand, zodat Android het rond of afgerond mag uitsnijden zonder iets van het logo te verliezen.
const ICONS = "/sinterklaas/assets/";
const SITE = "https://wijkvereniging-oosthoek.pages.dev";
export const manifest = () => ({
  id: APP_SCOPE,
  name: APP_NAME,
  short_name: APP_NAME,
  description: "Beheeromgeving van VZW Wijkvereniging Oosthoek",
  lang: "nl-BE",
  dir: "ltr",
  start_url: APP_SCOPE,
  scope: APP_SCOPE,
  display: "standalone",
  orientation: "any",
  theme_color: THEME_COLOR,
  background_color: BACKGROUND_COLOR,
  // Zo kan de browser het beheer laten weten dat de app al op het toestel staat (navigator.getInstalledRelatedApps).
  related_applications: [{ platform: "webapp", url: `${SITE}${APP_SCOPE}manifest.webmanifest` }],
  icons: [
    { src: `${ICONS}oosthoek-icoon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
    { src: `${ICONS}oosthoek-icoon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
    { src: `${ICONS}oosthoek-icoon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});

// De serviceworker. Hij grijpt alleen in bij het openen van een pagina (navigatie): lukt dat niet omdat er geen verbinding
// is, dan toont hij de bewaarde pagina "geen internetverbinding". Al de rest (bestanden, /api/…) gaat ongemoeid naar de
// server en wordt nooit bewaard. Bij een nieuwe versie ruimt hij de bewaarde pagina van de vorige versie op.
export const serviceWorker = (version) => `// Wijkbeheer - serviceworker (gemaakt door beheer-pwa.mjs). Bewaart alleen offline.html; nooit gegevens of API-antwoorden.
const CACHE = "wijkbeheer-${version}";
const OFFLINE = "offline.html";
// Cloudflare Pages stuurt offline.html door naar het adres zonder .html. Een doorgestuurd antwoord mag de browser niet als
// pagina tonen; daarom wordt de inhoud als een nieuw, gewoon antwoord bewaard.
self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch(new Request(OFFLINE, { cache: "reload" }))
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error("offline.html niet gevonden"))))
      .then((html) => caches.open(CACHE).then((cache) => cache.put(OFFLINE, new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }))))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("wijkbeheer-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() =>
      caches
        .open(CACHE)
        .then((cache) => cache.match(OFFLINE))
        .then((page) => page || Response.error()),
    ),
  );
});
`;

export const offlinePage = () => `<!doctype html>
<html lang="nl-BE">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="theme-color" content="${THEME_COLOR}" />
    <title>Geen internetverbinding · ${APP_NAME}</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; box-sizing: border-box; background: ${BACKGROUND_COLOR}; color: #1c2f27; font-family: system-ui, sans-serif; }
      main { width: min(380px, 100%); background: #fff; border: 1px solid #dfe5da; border-radius: 14px; padding: 28px 24px; text-align: center; }
      p.kop { margin: 0 0 6px; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.08em; color: ${THEME_COLOR}; }
      h1 { margin: 0 0 12px; font-size: 1.5rem; }
      p { margin: 0 0 20px; line-height: 1.5; }
      button { min-height: 48px; width: 100%; border: 1px solid #153d2c; border-radius: 8px; background: ${THEME_COLOR}; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    </style>
  </head>
  <body>
    <main>
      <p class="kop">VZW WIJKVERENIGING OOSTHOEK</p>
      <h1>${APP_NAME}</h1>
      <p>${OFFLINE_MESSAGE}</p>
      <button type="button" onclick="location.reload()">Opnieuw proberen</button>
    </main>
    <script>
      addEventListener("online", () => location.reload());
    </script>
  </body>
</html>
`;

// Zelfde bestanden = zelfde versie: de bestandsnamen van de build bevatten al een vingerafdruk van hun inhoud.
export const versionOf = (fileNames) => createHash("sha256").update([...fileNames].sort().join("\n")).digest("hex").slice(0, 12);

// Vite-plugin voor de beheerbuild: schrijft de vier bestanden en zet de versie in index.html.
export function beheerPwa() {
  return {
    name: "wijkbeheer-pwa",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const version = versionOf(Object.keys(bundle).filter((name) => name !== "index.html"));
      const page = bundle["index.html"];
      if (!page || page.type !== "asset" || !String(page.source).includes(VERSION_PLACEHOLDER))
        throw new Error(`beheer/index.html mist ${VERSION_PLACEHOLDER}: de app kan dan geen nieuwe versie herkennen.`);
      page.source = String(page.source).replaceAll(VERSION_PLACEHOLDER, version);
      const emit = (fileName, source) => this.emitFile({ type: "asset", fileName, source });
      emit("manifest.webmanifest", `${JSON.stringify(manifest(), null, 2)}\n`);
      emit("sw.js", serviceWorker(version));
      emit("offline.html", offlinePage());
      emit("versie.json", `${JSON.stringify({ versie: version })}\n`);
    },
  };
}

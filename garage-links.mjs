// Permanente links van de garageverkoop: /garageverkoop/inschrijven (de link die Hemelrijk en de website verspreiden) en
// /garageverkoop/qr (de QR-code op flyers en affiches). Beide gaan altijd naar de inschrijfpagina van het ACTUELE jaar:
// de pagina zelf vraagt aan de server welk jaar gepland is (GET /api/garageverkoop), dus er staat geen jaartal in de link en
// ze werken ook in de toekomst. De herkomst gaat mee in de #-route (?bron=link of ?bron=qr) en komt in de inschrijving.
// Bewust een gewoon bestandje per link (geen serverregel): dat werkt overal, ook in `wrangler pages dev`, en is te testen.
// cloudflare-pages.mjs schrijft ze naar _site/.
export const GARAGE_LINKS = [
  { path: "garageverkoop/inschrijven", target: "/#/garageverkoop/inschrijven?bron=link" },
  { path: "garageverkoop/qr", target: "/#/garageverkoop/inschrijven?bron=qr" },
];

export function linkPage(target) {
  return (
    '<!doctype html><html lang="nl-BE"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex">' +
    `<meta http-equiv="refresh" content="0; url=${target}">` +
    "<title>Naar de inschrijving voor de garageverkoop</title>" +
    `<script>location.replace(${JSON.stringify(target)})</script></head>` +
    `<body><p>Je wordt doorgestuurd naar de inschrijving voor de garageverkoop. <a href="${target}">Gebeurt dat niet vanzelf? Klik dan hier.</a></p></body></html>\n`
  );
}

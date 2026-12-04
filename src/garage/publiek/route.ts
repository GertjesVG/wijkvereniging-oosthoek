// Routebeschrijving naar een verkooplocatie: een gewone link naar een externe kaartdienst. Er gaat pas iets naar die dienst
// als de bezoeker de link opent (zelfde dienst en vorm als de route naar het wijkhuis in src/content/wijk.ts).
import type { PublicMapLocation } from "../api.ts";
import { addressText } from "../flyer/gegevens.ts";

export const routeUrl = (l: PublicMapLocation) =>
  `https://www.google.com/maps/dir/?api=1&destination=${
    l.lat !== null && l.lon !== null ? `${l.lat}%2C${l.lon}` : encodeURIComponent(`${addressText(l)}, 2340 Beerse`)
  }`;

// Zoeken op straat: kleine letters, zonder accenten en leestekens ("Sint-Lambertusstraat" = "sint lambertusstraat").
export const searchKey = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

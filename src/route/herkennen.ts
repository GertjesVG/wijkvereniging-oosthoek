// Straatnamen herkennen langs een routeplan, zonder externe dienst: de bekende straten (src/content/route-kaart.json, uit
// OpenStreetMap) worden vergeleken met de lijnen van het plan. Een straat is "zeker" herkend als de route minstens 60 % van
// haar lengte volgt, "onzeker" bij 30-60 %; daaronder wordt ze niet voorgesteld. Straten die niet in de bekende lijst
// staan (een nieuwe wijk, een andere gemeente) worden nooit geraden: die typt de beheerder zelf in de editor.
// Wisbare TypeScript, geen DOM; getest in tests/route.test.mjs.
import { localProjection, type LatLon, type Street } from "./analyse.ts";
import { denseRoute, routeProfile } from "./tijden.ts";

export const RECOGNITION = { sampleMeters: 10, nearMeters: 20, sure: 0.6, unsure: 0.3 };

export type Recognised = {
  name: string;
  status: "zeker" | "onzeker";
  coverage: number; // deel van de straat dat de route volgt (0..1)
  along: number; // afstand langs de route (m) waar de route de straat voor het eerst raakt
  label: LatLon;
};

// Steekproef om de 10 m langs een straat.
function samples(lines: [number, number][][]) {
  const out: [number, number][] = [];
  for (const l of lines)
    for (let i = 1; i < l.length; i++) {
      const len = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
      const n = Math.max(1, Math.round(len / RECOGNITION.sampleMeters));
      for (let k = 0; k < n; k++) out.push([l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * k) / n, l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * k) / n]);
    }
  return out;
}

export function recognizeStreets(lines: LatLon[][], known: Street[]): Recognised[] {
  const profile = routeProfile(lines);
  if (!profile.pts.length || !known.length) return [];
  // De route in stappen van hooguit 10 m (de lijn van een plan kan lange rechte stukken hebben).
  const { out: dense, proj } = denseRoute(profile, RECOGNITION.sampleMeters);
  const found: Recognised[] = [];
  for (const street of known) {
    const own = samples(street.lijnen.map((l) => l.map(([lat, lon]) => proj.to(lat, lon))));
    if (!own.length) continue;
    let covered = 0;
    let first = Infinity;
    for (const s of own) {
      let best = Infinity;
      let bestAlong = 0;
      for (const d of dense) {
        const dist = Math.hypot(d.xy[0] - s[0], d.xy[1] - s[1]);
        if (dist < best) {
          best = dist;
          bestAlong = d.along;
        }
      }
      if (best <= RECOGNITION.nearMeters) {
        covered++;
        first = Math.min(first, bestAlong);
      }
    }
    const coverage = covered / own.length;
    if (coverage < RECOGNITION.unsure) continue;
    found.push({
      name: street.naam,
      status: coverage >= RECOGNITION.sure ? "zeker" : "onzeker",
      coverage,
      along: first,
      label: street.label ?? ([...street.lijnen[0][Math.floor(street.lijnen[0].length / 2)]] as LatLon),
    });
  }
  return found.sort((a, b) => a.along - b.along);
}

// Past een plan aan op wat herkend is: ontbrekende bekende straten komen erbij (onzekere gemarkeerd); een bekende straat die
// de route niet (genoeg) volgt, wordt als onzeker gemarkeerd, nooit verwijderd; een naam die niet in de bekende lijst staat
// (door de beheerder getypt) blijft ongemoeid en wordt alleen gemeld; niets wordt stil hernoemd.
export function applyRecognition<T extends { name: string; skip: boolean; time: string | null; label: LatLon | null; uncertain?: boolean; note?: string }>(
  streets: T[],
  found: Recognised[],
  knownNames: string[],
): { streets: T[]; added: string[]; flagged: string[]; unknown: string[] } {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = new Map(found.map((f) => [norm(f.name), f]));
  const known = new Set(knownNames.map(norm));
  const added: string[] = [];
  const flagged: string[] = [];
  const unknown: string[] = [];
  const next = streets.map((s) => {
    if (!known.has(norm(s.name))) {
      unknown.push(s.name);
      return s;
    }
    const hit = byName.get(norm(s.name));
    if (hit?.status === "zeker") {
      if (!s.uncertain) return s;
      const { uncertain: _u, ...rest } = s;
      return rest as T;
    }
    if (s.skip) return s;
    flagged.push(s.name);
    return { ...s, uncertain: true };
  });
  const have = new Set(streets.map((s) => norm(s.name)));
  for (const f of found) {
    if (have.has(norm(f.name))) continue;
    added.push(f.name);
    next.push({ name: f.name, skip: false, time: null, label: f.label, ...(f.status === "onzeker" ? { uncertain: true } : {}) } as unknown as T);
  }
  return { streets: next, added, flagged, unknown };
}

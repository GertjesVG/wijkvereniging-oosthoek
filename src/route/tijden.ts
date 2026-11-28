// Indicatieve aankomsttijden voor een routeplan (editor): vertrektijd + afstand langs de route / gemiddelde snelheid +
// oponthoud (pauzes, ontmoetingsplaatsen en een vast oponthoud per straat). Alles is een schatting: de beheerder kan elke
// tijd daarna met de hand verbeteren, en de berekening overschrijft alleen als hij dat vraagt. Wisbare TypeScript, geen DOM.
import { distanceLL, localProjection, type LatLon, type Street } from "./analyse.ts";
import type { PlanEstimate, RoutePlan } from "./plan.ts";

export const DEFAULT_ESTIMATE: PlanEstimate = { kmh: 5, dwellMinutes: 0, roundMinutes: 5 };

export type Located = { along: number; off: number };

// De rijweg als één doorlopende lijn: losse stukken worden voor de afstand rechtstreeks verbonden (de huifkar moet er
// ook van het ene naar het andere stuk). jumps = aantal zulke sprongen.
export function routeProfile(lines: LatLon[][]) {
  const pts: LatLon[] = [];
  const cum: number[] = [];
  let total = 0;
  let jumps = 0;
  for (const line of lines)
    line.forEach((p, i) => {
      if (pts.length) {
        const d = distanceLL(pts[pts.length - 1], p);
        total += d;
        if (i === 0) jumps++;
      }
      pts.push(p);
      cum.push(total);
    });
  return { pts, cum, total, jumps };
}

// Alle plaatsen langs de route waar een punt hooguit `slack` meter verder ligt dan zijn dichtstbijzijnde plaats: een straat
// die de route twee keer passeert heeft er twee. along = afstand sinds het vertrek (m), off = afstand tot de route (m).
export function locateAll(profile: ReturnType<typeof routeProfile>, point: LatLon, slack = 12): Located[] {
  const { pts, cum } = profile;
  if (!pts.length) return [];
  const proj = localProjection(point[0], point[1]);
  const xy = pts.map((p) => proj.to(p[0], p[1]));
  const hits: Located[] = [];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = xy[i - 1];
    const [bx, by] = xy[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx + -ay * dy) / len2));
    hits.push({ along: cum[i - 1] + (cum[i] - cum[i - 1]) * f, off: Math.hypot(ax + f * dx, ay + f * dy) });
  }
  if (!hits.length) return [{ along: 0, off: Math.hypot(xy[0][0], xy[0][1]) }];
  const best = Math.min(...hits.map((h) => h.off));
  // Naburige stukken van dezelfde passage geven bijna dezelfde afstand: één plaats per passage (>= 30 m verder).
  const near = hits.filter((h) => h.off <= best + slack).sort((a, b) => a.along - b.along);
  const out: Located[] = [];
  for (const h of near) {
    const last = out[out.length - 1];
    if (last && h.along - last.along < 30) {
      if (h.off < last.off) out[out.length - 1] = h;
    } else out.push(h);
  }
  return out;
}

// De route in stappen van hooguit `step` meter (vlakke meters rond het eerste punt), elk met zijn afstand sinds het vertrek.
export function denseRoute(profile: ReturnType<typeof routeProfile>, step = 10) {
  const out: { xy: [number, number]; along: number }[] = [];
  if (!profile.pts.length) return { out, proj: localProjection(0, 0) };
  const proj = localProjection(profile.pts[0][0], profile.pts[0][1]);
  profile.pts.forEach((p, i) => {
    const here = proj.to(p[0], p[1]);
    if (i === 0) return void out.push({ xy: here, along: 0 });
    const from = out[out.length - 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(here[0] - from.xy[0], here[1] - from.xy[1]) / step));
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      out.push({ xy: [from.xy[0] + (here[0] - from.xy[0]) * f, from.xy[1] + (here[1] - from.xy[1]) * f], along: profile.cum[i - 1] + (profile.cum[i] - profile.cum[i - 1]) * f });
    }
  });
  return { out, proj };
}

// Waar de route een bekende straat (met haar hele ligging) raakt: één plaats per passage (aankomst = eerste raakpunt, op
// hooguit `near` meter van de straat). Zo telt het begin van de straat, niet één willekeurig punt ervan.
export function locateStreet(profile: ReturnType<typeof routeProfile>, street: Street, near = 20): Located[] {
  const { out, proj } = denseRoute(profile);
  if (!out.length) return [];
  const segs: [[number, number], [number, number]][] = [];
  for (const l of street.lijnen) for (let i = 1; i < l.length; i++) segs.push([proj.to(l[i - 1][0], l[i - 1][1]), proj.to(l[i][0], l[i][1])]);
  const dist = (p: [number, number]) => {
    let best = Infinity;
    for (const [a, b] of segs) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
      best = Math.min(best, Math.hypot(p[0] - (a[0] + f * dx), p[1] - (a[1] + f * dy)));
    }
    return best;
  };
  const passes: Located[] = [];
  let lastAlong = -Infinity;
  let current: Located | null = null;
  for (const d of out) {
    const off = dist(d.xy);
    if (off > near) continue;
    if (!current || d.along - lastAlong > 100) {
      if (current) passes.push(current);
      current = { along: d.along, off };
    } else current.off = Math.min(current.off, off);
    lastAlong = d.along;
  }
  if (current) passes.push(current);
  return passes;
}

export const toMinutes = (time: string | null) => {
  const m = time ? /^(\d{2}):(\d{2})$/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const fromMinutes = (minutes: number) => {
  const t = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

export type EstimateResult = { plan: RoutePlan; warnings: string[]; lengthM: number; endTime: string | null; changed: number };

type Item = { kind: "street" | "place"; index: number; along: number; off: number; stop: number };

// Berekent de tijden van de niet-overgeslagen straten en van de plaatsen. overwrite = ook al ingevulde tijden vervangen.
// known = de bekende straten met hun ligging (route-kaart.json): zo wordt een straat op haar hele ligging gezocht, niet op één punt.
export function estimateTimes(plan: RoutePlan, options: PlanEstimate & { overwrite: boolean; known?: Street[] }): EstimateResult {
  const warnings: string[] = [];
  const next: RoutePlan = JSON.parse(JSON.stringify(plan));
  const profile = routeProfile(plan.lines);
  const startMin = toMinutes(plan.start?.time ?? null);
  if (startMin === null) return { plan: next, warnings: ["Geef eerst een vertrektijd op (onder \"Vertrek\")."], lengthM: profile.total, endTime: null, changed: 0 };
  if (!profile.pts.length) return { plan: next, warnings: ["Er is nog geen route om langs te rekenen."], lengthM: 0, endTime: null, changed: 0 };
  if (profile.jumps) warnings.push(`De route bestaat uit ${profile.jumps + 1} losse stukken; de afstand ertussen is in een rechte lijn meegeteld.`);

  const items: Item[] = [];
  // Straten in de volgorde van de lijst op de route plaatsen. Een straat kan de route meer dan eens raken: kies per straat
  // de passage zodat de afstanden niet teruglopen en de totale afwijking klein blijft (kleinste-kosten-pad, met een
  // vaste straf voor een straat die nergens past; die krijgt dan geen tijd).
  const UNPLACED = 150;
  const todo = next.streets.map((street, index) => ({ street, index })).filter((x) => !x.street.skip);
  type State = { cost: number; along: number; pick: Located | null; back: number };
  const layers: State[][] = [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = new Map((options.known ?? []).map((k) => [norm(k.naam), k]));
  const options_: Located[][] = todo.map(({ street }) => {
    const known = byName.get(norm(street.name));
    const passes = known ? locateStreet(profile, known) : [];
    if (passes.length) return passes;
    return street.label ? locateAll(profile, street.label, 35) : [];
  });
  todo.forEach(({ street }, i) => {
    if (!street.label && !byName.has(norm(street.name))) warnings.push(`${street.name}: nog geen plaats op de kaart (nummer plaatsen); tijd niet berekend.`);
    const before = i === 0 ? [{ cost: 0, along: 0, pick: null, back: -1 } as State] : layers[i - 1];
    const states: State[] = [];
    const candidates: (Located | null)[] = [...options_[i], null];
    for (const c of candidates) {
      let best: State | null = null;
      before.forEach((prevState, back) => {
        if (c && c.along < prevState.along - 1) return;
        const cost = prevState.cost + (c ? c.off : UNPLACED);
        if (!best || cost < best.cost) best = { cost, along: c ? Math.max(c.along, prevState.along) : prevState.along, pick: c, back };
      });
      if (best) states.push(best);
    }
    layers.push(states);
  });
  const chosen: (Located | null)[] = new Array(todo.length).fill(null);
  let at = layers.length ? layers[layers.length - 1].reduce((bi, s, i, all) => (s.cost < all[bi].cost ? i : bi), 0) : -1;
  for (let i = layers.length - 1; i >= 0; i--) {
    chosen[i] = layers[i][at].pick;
    at = layers[i][at].back;
  }
  todo.forEach(({ street, index }, i) => {
    const pick = chosen[i];
    if (!pick) {
      if (street.label) warnings.push(`${street.name}: past niet langs de route in de volgorde van de lijst (te ver van de route of de volgorde klopt niet); tijd niet berekend.`);
      return;
    }
    if (pick.off > 40) warnings.push(`${street.name}: het nummer ligt ${Math.round(pick.off)} m naast de route.`);
    items.push({ kind: "street", index, along: pick.along, off: pick.off, stop: options.dwellMinutes });
  });
  next.places.forEach((place, index) => {
    const hit = locateAll(profile, [place.lat, place.lon]).sort((a, b) => a.off - b.off)[0];
    if (hit.off > 60) warnings.push(`${place.name || (place.kind === "pauze" ? "Pauze" : "Ontmoetingsplaats")}: ${Math.round(hit.off)} m van de route; tijd is bij benadering.`);
    items.push({ kind: "place", index, along: hit.along, off: hit.off, stop: place.minutes ?? 0 });
  });
  // Op afstand ordenen; bij gelijke afstand eerst de straat (de straat is al bereikt vóór de pauze erna).
  items.sort((a, b) => a.along - b.along || (a.kind === "street" ? -1 : 1) - (b.kind === "street" ? -1 : 1));

  const metersPerMinute = (options.kmh * 1000) / 60;
  let stopped = 0;
  let changed = 0;
  const set = (current: string | null, value: string) => {
    if (current !== null && !options.overwrite) return current;
    if (current !== value) changed++;
    return value;
  };
  const roundTo = (minutes: number) => fromMinutes(Math.round(minutes / options.roundMinutes) * options.roundMinutes);
  let endMin = startMin;
  for (const item of items) {
    const at = startMin + item.along / metersPerMinute + stopped;
    const text = roundTo(at);
    if (item.kind === "street") next.streets[item.index].time = set(next.streets[item.index].time, text);
    else next.places[item.index].time = set(next.places[item.index].time, text);
    stopped += item.stop;
    endMin = Math.max(endMin, at + item.stop);
  }
  endMin = Math.max(endMin, startMin + profile.total / metersPerMinute + stopped);
  next.estimate = { kmh: options.kmh, dwellMinutes: options.dwellMinutes, roundMinutes: options.roundMinutes };
  return { plan: next, warnings, lengthM: profile.total, endTime: roundTo(endMin), changed };
}

// Gereden routes: rekenwerk op de oorspronkelijke GPS-metingen (gps_track), gedeeld door het beheer en de Node-tests.
// Alleen wisbare TypeScript en geen browser- of serverfuncties: de tests draaien dit bestand rechtstreeks.
//
// Uitgangspunten (opdracht Gert 28-11-2026, B):
// - De oorspronkelijke metingen blijven onaangeroerd; alles hier is een berekende weergave ernaast.
// - Gemeten = rechtstreeks een meting of een geregistreerde handeling (tijdstip van een punt, nauwkeurigheid volgens de
//   telefoon, pauze/hervat in het logboek). Afgeleid = berekend met een drempel (afstand, stilstand, aankomsttijden …).
// - Ontbrekende metingen (pauze, onderbreking) worden nooit met een lijn overbrugd: een route bestaat uit losse stukken.

export type LatLon = [number, number];

export type TrackPoint = {
  t: number; // tijdstip van de meting (ms sinds 1970, klok van de telefoon)
  lat: number;
  lon: number;
  acc: number | null; // nauwkeurigheid in meter volgens de telefoon
  speed: number | null; // snelheid in km/u volgens de telefoon (OwnTracks "vel")
  course: number | null;
  alt: number | null;
  session: string; // sessie = start van de live GPS (session_since)
  segment: string; // segment = start of hervatten (segment_since)
};

export type LogEntry = { session: string; kind: string; at: string; until: string | null };

// Drempels. Een huifkar met paarden rijdt stapvoets (gemeten mediaan 4 km/u, maximum 18 km/u volgens de telefoon).
export const LIMITS = {
  testMaxMs: 2 * 60_000, // een sessie korter dan 2 minuten …
  testMinPoints: 10, // … of met minder dan 10 punten is een testsessie
  gapMs: 2 * 60_000, // langer dan 2 minuten geen meting binnen een segment = onderbreking
  maxAccuracy: 50, // ruimere foutmarge = onvoldoende nauwkeurig
  maxKmh: 25, // sneller dan dit tussen twee metingen = GPS-sprong
  jumpMinMeters: 30, // … maar alleen bij een verplaatsing van meer dan 30 m
  dupMeters: 0.5, // dichter bij het vorige punt = dubbel punt
  stopRadius: 20, // binnen 20 m …
  stopMinMs: 60_000, // … minstens 1 minuut = stilstand
  redundantMeters: 1.5, // ligt een punt minder dan 1,5 m naast de lijn tussen zijn buren, dan voegt het niets toe
  streetMeters: 15, // een meting hoort bij een straat als ze er hooguit 15 m naast ligt
  streetMinMs: 20_000, // betrouwbaar in een straat: minstens 20 s …
  streetMinMeters: 60, // … en minstens 60 m (of de helft van een kortere straat) van de straat gevolgd
};

// ---------- Meetkunde ----------

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const distanceLL = (a: LatLon, b: LatLon) => distance({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });

// Rijrichting in graden (0 = noord, 90 = oost).
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// Vlakke projectie in meter rond een vast punt: ruim nauwkeurig genoeg op de schaal van een wijk.
export function localProjection(lat0: number, lon0: number) {
  const kx = Math.cos(rad(lat0)) * 111_320;
  const ky = 110_540;
  return {
    to: (lat: number, lon: number): [number, number] => [(lon - lon0) * kx, (lat - lat0) * ky],
    from: (x: number, y: number): LatLon => [lat0 + y / ky, lon0 + x / kx],
  };
}

// Afstand van punt p tot het lijnstuk a-b (alles in meter, vlak) en de plaats op het lijnstuk (0..1).
function segmentDistance(p: [number, number], a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return { d: Math.hypot(p[0] - (a[0] + f * dx), p[1] - (a[1] + f * dy)), f };
}

export const lineLength = (line: LatLon[]) => line.reduce((sum, p, i) => (i ? sum + distanceLL(line[i - 1], p) : 0), 0);

// Douglas-Peucker in meter: houdt elk punt dat meer dan `tolerance` van de vereenvoudigde lijn afwijkt (bochten,
// pleinrondjes en echte afwijkingen blijven dus staan).
export function simplify<T>(points: T[], tolerance: number, pos: (p: T) => LatLon): T[] {
  if (points.length <= 2) return points.slice();
  const [lat0, lon0] = pos(points[0]);
  const proj = localProjection(lat0, lon0);
  const xy = points.map((p) => proj.to(...pos(p)));
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let worst = -1;
    let worstD = tolerance;
    for (let i = from + 1; i < to; i++) {
      const { d } = segmentDistance(xy[i], xy[from], xy[to]);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// ---------- Sessies en stukken ----------

// Handmatige indeling van een opgenomen sessie door de beheerder. Alleen "rondrit" telt mee in kaart en statistieken;
// "test" (proefrit) en "uitgesloten" (bv. foute opname) niet. De oorspronkelijke metingen blijven in alle gevallen bewaard.
export type SessionKind = "rondrit" | "test" | "uitgesloten";
export const SESSION_KINDS: SessionKind[] = ["rondrit", "test", "uitgesloten"];
export const SESSION_KIND_LABELS: Record<SessionKind, string> = {
  rondrit: "Werkelijke rondrit",
  test: "Testsessie",
  uitgesloten: "Uitgesloten van statistieken",
};
export const isSessionKind = (value: unknown): value is SessionKind => typeof value === "string" && (SESSION_KINDS as string[]).includes(value);

export type SessionInfo = {
  id: string;
  start: number;
  end: number;
  points: number;
  segments: number;
  autoTest: boolean; // volgens de regel (korter dan 2 minuten of minder dan 10 punten)
  suggested: SessionKind; // de voorgestelde standaard: de regel hierboven
  kind: SessionKind | null; // keuze van de beheerder; null = nog niet ingedeeld (dan geldt de voorgestelde standaard)
  effective: SessionKind; // wat telt: de keuze van de beheerder, anders de voorgestelde standaard
  test: boolean; // true = telt niet mee in kaart en statistieken (testsessie of uitgesloten)
};

export function isAutoTest(points: number, durationMs: number) {
  return durationMs < LIMITS.testMaxMs || points < LIMITS.testMinPoints;
}

export function sessionsOf(points: TrackPoint[], overrides: Record<string, SessionKind> = {}): SessionInfo[] {
  const map = new Map<string, TrackPoint[]>();
  for (const p of points) {
    const list = map.get(p.session);
    if (list) list.push(p);
    else map.set(p.session, [p]);
  }
  return [...map.entries()]
    .map(([id, list]) => {
      const start = Math.min(...list.map((p) => p.t));
      const end = Math.max(...list.map((p) => p.t));
      const autoTest = isAutoTest(list.length, end - start);
      const suggested: SessionKind = autoTest ? "test" : "rondrit";
      const kind = Object.hasOwn(overrides, id) && isSessionKind(overrides[id]) ? overrides[id] : null;
      const effective = kind ?? suggested;
      return {
        id,
        start,
        end,
        points: list.length,
        segments: new Set(list.map((p) => p.segment)).size,
        autoTest,
        suggested,
        kind,
        effective,
        test: effective !== "rondrit",
      };
    })
    .sort((a, b) => a.start - b.start);
}

// Een stuk = opeenvolgende metingen van één segment zonder onderbreking van meer dan 2 minuten. Tussen twee stukken
// wordt nooit een lijn getekend.
export function piecesOf(points: TrackPoint[]): TrackPoint[][] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const pieces: TrackPoint[][] = [];
  let current: TrackPoint[] = [];
  for (const p of sorted) {
    const last = current[current.length - 1];
    if (last && (last.session !== p.session || last.segment !== p.segment || p.t - last.t > LIMITS.gapMs)) {
      pieces.push(current);
      current = [];
    }
    current.push(p);
  }
  if (current.length) pieces.push(current);
  return pieces;
}

// ---------- Opschonen ----------

export type RemoveReason = "onnauwkeurig" | "sprong" | "dubbel" | "stilstand" | "overbodig";
export const REMOVE_LABELS: Record<RemoveReason, string> = {
  onnauwkeurig: "Onvoldoende nauwkeurig (foutmarge groter dan 50 m)",
  sprong: "Onrealistische GPS-sprong",
  dubbel: "Dubbel punt",
  stilstand: "GPS-ruis tijdens stilstand",
  overbodig: "Overbodig punt (ligt op de lijn tussen zijn buren)",
};

const kmh = (a: TrackPoint, b: TrackPoint) => {
  const dt = Math.max(1, Math.abs(b.t - a.t)) / 1000;
  return (distance(a, b) / dt) * 3.6;
};
const isJump = (a: TrackPoint, b: TrackPoint) => distance(a, b) > LIMITS.jumpMinMeters && kmh(a, b) > LIMITS.maxKmh;

// Echte meetfouten weg: onvoldoende nauwkeurig en GPS-sprongen. Een reeks van minstens 3 "sprongen" die onderling wel
// kloppen, is een echte verplaatsing (dan was het vorige punt fout) en blijft staan.
function validPiece(piece: TrackPoint[], removed: Map<TrackPoint, RemoveReason>) {
  const out: TrackPoint[] = [];
  let pending: TrackPoint[] = [];
  for (const p of piece) {
    if (p.acc !== null && p.acc > LIMITS.maxAccuracy) {
      removed.set(p, "onnauwkeurig");
      continue;
    }
    const last = out[out.length - 1];
    if (!last || !isJump(last, p)) {
      for (const q of pending) removed.set(q, "sprong");
      pending = [];
      out.push(p);
      continue;
    }
    pending.push(p);
    if (pending.length >= 3 && pending.every((q, i) => i === 0 || !isJump(pending[i - 1], q))) {
      out.push(...pending);
      pending = [];
    }
  }
  for (const q of pending) removed.set(q, "sprong");
  return out;
}

export type Stop = { start: number; end: number; lat: number; lon: number; points: number };

// Stilstand: alle metingen blijven minstens 1 minuut binnen 20 m van de eerste (afgeleid).
function stopsInPiece(piece: TrackPoint[]) {
  const ranges: [number, number][] = [];
  let i = 0;
  while (i < piece.length) {
    let j = i + 1;
    while (j < piece.length && distance(piece[i], piece[j]) <= LIMITS.stopRadius) j++;
    if (piece[j - 1].t - piece[i].t >= LIMITS.stopMinMs) {
      ranges.push([i, j - 1]);
      i = j;
    } else i++;
  }
  return ranges;
}

// Het punt dat het dichtst bij het midden van de stilstand ligt (een echte meting, geen berekende plaats).
function medoid(points: TrackPoint[]) {
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lon = points.reduce((s, p) => s + p.lon, 0) / points.length;
  let best = points[0];
  for (const p of points) if (distance(p, { lat, lon }) < distance(best, { lat, lon })) best = p;
  return { best, lat, lon };
}

export type CleanPiece = {
  valid: TrackPoint[]; // na het weglaten van meetfouten (basis voor tijden en snelheden)
  line: TrackPoint[]; // opgeschoonde lijn (voor kaart, afstand en exports)
  stops: Stop[];
};
export type Cleaned = { pieces: CleanPiece[]; removed: Map<TrackPoint, RemoveReason>; counts: Record<RemoveReason, number> };

export function clean(points: TrackPoint[]): Cleaned {
  const removed = new Map<TrackPoint, RemoveReason>();
  const pieces: CleanPiece[] = [];
  for (const raw of piecesOf(points)) {
    const valid = validPiece(raw, removed);
    if (!valid.length) continue;
    const ranges = stopsInPiece(valid);
    const stops: Stop[] = [];
    // Stilstand vervangen door één meting in het midden; dubbele punten weg.
    const line: TrackPoint[] = [];
    let r = 0;
    for (let i = 0; i < valid.length; i++) {
      const range = ranges[r];
      if (range && i === range[0]) {
        const group = valid.slice(range[0], range[1] + 1);
        const { best, lat, lon } = medoid(group);
        stops.push({ start: group[0].t, end: group[group.length - 1].t, lat, lon, points: group.length });
        for (const q of group) if (q !== best) removed.set(q, "stilstand");
        line.push(best);
        i = range[1];
        r++;
        continue;
      }
      const p = valid[i];
      const last = line[line.length - 1];
      if (last && (p.t === last.t || distance(last, p) < LIMITS.dupMeters)) {
        removed.set(p, "dubbel");
        continue;
      }
      line.push(p);
    }
    const kept = simplify(line, LIMITS.redundantMeters, (p) => [p.lat, p.lon]);
    const keptSet = new Set(kept);
    for (const p of line) if (!keptSet.has(p)) removed.set(p, "overbodig");
    pieces.push({ valid, line: kept, stops });
  }
  const counts: Record<RemoveReason, number> = { onnauwkeurig: 0, sprong: 0, dubbel: 0, stilstand: 0, overbodig: 0 };
  for (const reason of removed.values()) counts[reason]++;
  return { pieces, removed, counts };
}

// ---------- Pauzes, stilstand en onderbrekingen ----------

export type Pause = {
  kind: "middagpauze" | "stilstand" | "onderbreking" | "tussen-sessies";
  start: number;
  end: number;
  lat: number | null;
  lon: number | null;
  measured: boolean; // true = uit het logboek (pauzeknop), false = afgeleid uit de metingen
  note: string;
};

// Pauzeknop in het beheer (gps_track_log): gemeten. Zonder hervatten loopt de pauze tot de stop.
export function logPauses(log: LogEntry[], sessions: Set<string>) {
  const pauses: { start: number; end: number }[] = [];
  const bySession = new Map<string, LogEntry[]>();
  for (const e of log) if (sessions.has(e.session)) bySession.set(e.session, [...(bySession.get(e.session) ?? []), e]);
  for (const entries of bySession.values()) {
    entries.sort((a, b) => a.at.localeCompare(b.at));
    let open: number | null = null;
    for (const e of entries) {
      const at = Date.parse(e.at);
      if (e.kind === "pause" && open === null) open = at;
      else if ((e.kind === "resume" || e.kind === "stop" || e.kind === "autostop") && open !== null) {
        pauses.push({ start: open, end: at });
        open = null;
      }
    }
  }
  return pauses.sort((a, b) => a.start - b.start);
}

const nearestBefore = (points: TrackPoint[], t: number) => {
  let best: TrackPoint | null = null;
  for (const p of points) if (p.t <= t && (!best || p.t > best.t)) best = p;
  return best;
};

// ---------- Statistieken ----------

export type RouteStats = {
  start: number | null;
  end: number | null;
  durationMs: number;
  movingMs: number;
  stoppedMs: number;
  pauseMs: number;
  gapMs: number;
  distanceM: number;
  avgKmh: number | null;
  points: number;
  validPoints: number;
  segments: number;
  pieces: number;
  accuracy: { median: number | null; p90: number | null; worst: number | null; over: number; unknown: number };
  interruptions: number;
  pauses: Pause[];
  timed: boolean;
};

const quantile = (sorted: number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);

export type Analysis = {
  sessions: SessionInfo[];
  included: TrackPoint[]; // punten van de werkelijke rondrit (zonder testsessies en uitgesloten sessies)
  cleaned: Cleaned;
  stats: RouteStats;
};

export function analyse(points: TrackPoint[], log: LogEntry[] = [], overrides: Record<string, SessionKind> = {}): Analysis {
  const sessions = sessionsOf(points, overrides);
  const counted = new Set(sessions.filter((s) => !s.test).map((s) => s.id));
  const included = points.filter((p) => counted.has(p.session)).sort((a, b) => a.t - b.t);
  const cleaned = clean(included);
  const timed = included.every((p) => Number.isFinite(p.t));
  const start = included.length ? included[0].t : null;
  const end = included.length ? included[included.length - 1].t : null;

  let movingMs = 0;
  let stoppedMs = 0;
  let distanceM = 0;
  const pauses: Pause[] = [];
  for (const piece of cleaned.pieces) {
    distanceM += piece.line.reduce((sum, p, i) => (i ? sum + distance(piece.line[i - 1], p) : 0), 0);
    const pieceMs = piece.valid[piece.valid.length - 1].t - piece.valid[0].t;
    const stopMs = piece.stops.reduce((s, st) => s + (st.end - st.start), 0);
    stoppedMs += stopMs;
    movingMs += pieceMs - stopMs;
    for (const st of piece.stops)
      pauses.push({ kind: "stilstand", start: st.start, end: st.end, lat: st.lat, lon: st.lon, measured: false, note: `${st.points} metingen binnen ${LIMITS.stopRadius} m` });
  }

  // Middagpauze (pauzeknop) en onderbrekingen tussen de stukken.
  const logged = logPauses(log, counted);
  let pauseMs = 0;
  for (const p of logged) {
    const at = nearestBefore(included, p.start);
    pauseMs += p.end - p.start;
    pauses.push({ kind: "middagpauze", start: p.start, end: p.end, lat: at?.lat ?? null, lon: at?.lon ?? null, measured: true, note: "Pauzeknop in het beheer (logboek)" });
  }
  let gapMs = 0;
  let interruptions = 0;
  const raw = piecesOf(included);
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1][raw[i - 1].length - 1];
    const b = raw[i][0];
    // Valt het gat samen met een pauze uit het logboek, dan is het geen onderbreking.
    const inPause = logged.some((p) => p.start <= b.t && p.end >= a.t);
    if (inPause) continue;
    const between = distance(a, b);
    if (a.session !== b.session) {
      pauses.push({ kind: "tussen-sessies", start: a.t, end: b.t, lat: a.lat, lon: a.lon, measured: true, note: "Live GPS gestopt en later opnieuw gestart" });
      continue;
    }
    interruptions++;
    gapMs += b.t - a.t;
    pauses.push({
      kind: "onderbreking",
      start: a.t,
      end: b.t,
      lat: a.lat,
      lon: a.lon,
      measured: false,
      note:
        between < 50
          ? `Geen metingen; positie ervoor en erna ${Math.round(between)} m uit elkaar (vermoedelijk stilstand)`
          : `Geen metingen; ${Math.round(between)} m verder weer opgepikt (traject niet getekend)`,
    });
  }
  pauses.sort((a, b) => a.start - b.start);

  const accs = included.map((p) => p.acc).filter((a): a is number => a !== null).sort((a, b) => a - b);
  const validPoints = cleaned.pieces.reduce((s, p) => s + p.valid.length, 0);
  return {
    sessions,
    included,
    cleaned,
    stats: {
      start,
      end,
      durationMs: start !== null && end !== null ? end - start : 0,
      movingMs,
      stoppedMs,
      pauseMs,
      gapMs,
      distanceM,
      avgKmh: movingMs > 0 ? distanceM / 1000 / (movingMs / 3_600_000) : null,
      points: included.length,
      validPoints,
      segments: new Set(included.map((p) => `${p.session}|${p.segment}`)).size,
      pieces: cleaned.pieces.length,
      accuracy: {
        median: quantile(accs, 0.5),
        p90: quantile(accs, 0.9),
        worst: accs.length ? accs[accs.length - 1] : null,
        over: accs.filter((a) => a > LIMITS.maxAccuracy).length,
        unknown: included.length - accs.length,
      },
      interruptions,
      pauses,
      timed,
    },
  };
}

// Snelheid bij een punt: gemeten (telefoon) of afgeleid uit de buren.
export function speedAt(points: TrackPoint[], index: number): { kmh: number | null; measured: boolean } {
  const p = points[index];
  if (p.speed !== null) return { kmh: p.speed, measured: true };
  const a = points[index - 1];
  const b = points[index + 1];
  const pair = a && a.session === p.session && p.t - a.t <= LIMITS.gapMs ? [a, p] : b && b.t - p.t <= LIMITS.gapMs ? [p, b] : null;
  return pair ? { kmh: kmh(pair[0], pair[1]), measured: false } : { kmh: null, measured: false };
}

// ---------- Straten en aankomsttijden ----------

export type Street = { naam: string; lijnen: LatLon[][]; label?: LatLon };
export type StreetVisit = {
  index: number; // plaats in de geplande volgorde (0 = straat 1)
  naam: string;
  status: "gereden" | "deels" | "kort" | "niet";
  arrival: number | null; // alleen als betrouwbaar afgeleid
  leave: number | null;
  inStreetMs: number;
  coverage: number; // deel van de straat (0..1) waar metingen langs kwamen
  points: number;
};
export const VISIT_LABELS: Record<StreetVisit["status"], string> = {
  gereden: "Gereden",
  deels: "Deels gereden",
  kort: "Alleen kort geraakt (onbetrouwbaar)",
  niet: "Geen metingen",
};

// Koppelt elke meting aan de dichtstbijzijnde straat (hooguit 15 m ernaast). Een bezoek is betrouwbaar als de huifkar
// minstens 20 s in de straat bleef en minstens 60 m (of de helft van een kortere straat) ervan volgde; alleen dan
// staat er een aankomsttijd, anders "onbekend".
export function streetVisits(pieces: TrackPoint[][], streets: Street[]): StreetVisit[] {
  const all = pieces.flat();
  if (!all.length || !streets.length) return streets.map((s, index) => ({ index, naam: s.naam, status: "niet", arrival: null, leave: null, inStreetMs: 0, coverage: 0, points: 0 }));
  const proj = localProjection(all[0].lat, all[0].lon);
  const geo = streets.map((s) => {
    const lines = s.lijnen.map((l) => l.map(([lat, lon]) => proj.to(lat, lon)));
    // Steekproef om de 10 m langs de straat, om te meten hoeveel van de straat gevolgd werd.
    const samples: [number, number][] = [];
    for (const l of lines)
      for (let i = 1; i < l.length; i++) {
        const len = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
        const n = Math.max(1, Math.round(len / 10));
        for (let k = 0; k < n; k++) samples.push([l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * k) / n, l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * k) / n]);
      }
    const length = lines.reduce((sum, l) => sum + l.reduce((s2, p, i) => (i ? s2 + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0), 0);
    return { lines, samples, length };
  });
  const nearest = (xy: [number, number]) => {
    let best = -1;
    let bestD = LIMITS.streetMeters;
    geo.forEach((g, si) => {
      for (const l of g.lines)
        for (let i = 1; i < l.length; i++) {
          const { d } = segmentDistance(xy, l[i - 1], l[i]);
          if (d <= bestD) {
            bestD = d;
            best = si;
          }
        }
    });
    return best;
  };
  type Run = { street: number; points: TrackPoint[]; xy: [number, number][] };
  const runs: Run[] = [];
  for (const piece of pieces) {
    let run: Run | null = null;
    for (const p of piece) {
      const xy = proj.to(p.lat, p.lon);
      const s = nearest(xy);
      if (run && run.street === s) {
        run.points.push(p);
        run.xy.push(xy);
        continue;
      }
      if (run && run.street >= 0) runs.push(run);
      run = { street: s, points: [p], xy: [xy] };
    }
    if (run && run.street >= 0) runs.push(run);
  }
  // Twee bezoeken aan dezelfde straat met minder dan 30 s ertussen tellen als één (bv. een meting even op het kruispunt).
  const merged: Run[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.street === r.street && r.points[0].t - last.points[last.points.length - 1].t < 30_000) {
      last.points.push(...r.points);
      last.xy.push(...r.xy);
    } else merged.push({ ...r, points: [...r.points], xy: [...r.xy] });
  }
  const covered = (g: (typeof geo)[number], xy: [number, number][]) => {
    let n = 0;
    for (const s of g.samples) if (xy.some((q) => Math.hypot(q[0] - s[0], q[1] - s[1]) <= 20)) n++;
    return n;
  };
  return streets.map((s, index) => {
    const g = geo[index];
    const mine = merged.filter((r) => r.street === index);
    const reliable = mine.filter((r) => {
      const ms = r.points[r.points.length - 1].t - r.points[0].t;
      const meters = covered(g, r.xy) * 10;
      return ms >= LIMITS.streetMinMs && meters >= Math.min(LIMITS.streetMinMeters, g.length / 2);
    });
    const coverage = g.samples.length ? covered(g, mine.flatMap((r) => r.xy)) / g.samples.length : 0;
    const points = mine.reduce((n, r) => n + r.points.length, 0);
    const status: StreetVisit["status"] = reliable.length ? (coverage >= 0.5 ? "gereden" : "deels") : points ? "kort" : "niet";
    return {
      index,
      naam: s.naam,
      status,
      arrival: reliable.length ? reliable[0].points[0].t : null,
      leave: reliable.length ? reliable[reliable.length - 1].points[reliable[reliable.length - 1].points.length - 1].t : null,
      inStreetMs: reliable.reduce((ms, r) => ms + (r.points[r.points.length - 1].t - r.points[0].t), 0),
      coverage,
      points,
    };
  });
}

// ---------- Opmaak ----------

const timeFmt = new Intl.DateTimeFormat("nl-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" });
const timeSecFmt = new Intl.DateTimeFormat("nl-BE", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Brussels" });
const dateFmt = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Brussels" });

export const clock = (ms: number | null) => (ms === null ? "onbekend" : timeFmt.format(new Date(ms)));
export const clockSec = (ms: number | null) => (ms === null ? "onbekend" : timeSecFmt.format(new Date(ms)));
export const day = (ms: number | null) => (ms === null ? "onbekend" : dateFmt.format(new Date(ms)));

export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} u ${String(minutes % 60).padStart(2, "0")} min`;
}

export const km = (meters: number) => `${(meters / 1000).toLocaleString("nl-BE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;

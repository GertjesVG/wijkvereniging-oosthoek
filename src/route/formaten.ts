// Routebestanden schrijven (GPX, KML, GeoJSON) en lezen (import in het beheer). Gedeeld door het beheer (downloads),
// de server (import, server/routes.ts) en de Node-tests: alleen wisbare TypeScript, geen DOM (de server heeft er geen).
// Lezen gebeurt met eenvoudige, begrensde patronen: alleen coördinaten, tijden en hoogtes worden overgenomen.

export type FilePoint = { lat: number; lon: number; t: number | null; ele: number | null };
export type FileSegment = FilePoint[];
export type RouteFormat = "gpx" | "kml" | "geojson";
export type ParsedRoute = { format: RouteFormat; name: string | null; segments: FileSegment[]; points: number; timed: boolean };

export const MAX_IMPORT_POINTS = 30_000;
export const MAX_IMPORT_BYTES = 5_000_000;

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const iso = (t: number) => new Date(t).toISOString();

// Eén spoor (sessie) met losse segmenten: tussen segmenten nooit een lijn.
export type ExportTrack = { name: string; segments: FileSegment[] };

export function toGpx(tracks: ExportTrack[], title: string) {
  const pt = (p: FilePoint) =>
    `<trkpt lat="${p.lat}" lon="${p.lon}">${p.ele !== null ? `<ele>${p.ele}</ele>` : ""}${p.t !== null ? `<time>${iso(p.t)}</time>` : ""}</trkpt>`;
  const body = tracks
    .map((t) => `<trk><name>${xml(t.name)}</name>${t.segments.map((s) => `<trkseg>${s.map(pt).join("")}</trkseg>`).join("")}</trk>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="wijkvereniging-oosthoek" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xml(title)}</name></metadata>\n${body}\n</gpx>\n`;
}

export function toGeoJson(tracks: ExportTrack[], title: string) {
  const features = tracks.flatMap((t) =>
    t.segments.map((s) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: s.map((p) => (p.ele !== null ? [p.lon, p.lat, p.ele] : [p.lon, p.lat])) },
      properties: { name: t.name, times: s.map((p) => (p.t !== null ? iso(p.t) : null)) },
    })),
  );
  return JSON.stringify({ type: "FeatureCollection", name: title, features });
}

export type KmlPlace = { name: string; lat: number; lon: number; description: string; style: "start" | "einde" | "pauze" | "stilstand" };

// KML voor Google Earth: de gereden route in groen (per stuk, nooit over een pauze), de geplande straten in rood,
// vertrek, einde en pauzes als plaatsen, en een tijdspoor (gx:Track) zodat Google Earth de rit kan afspelen.
export function toKml(opts: {
  title: string;
  description: string;
  tracks: ExportTrack[];
  planned: { name: string; lines: [number, number][][] }[];
  places: KmlPlace[];
}) {
  const coords = (s: { lat: number; lon: number }[]) => s.map((p) => `${p.lon},${p.lat}`).join(" ");
  const style = (id: string, color: string, width: number) =>
    `<Style id="${id}"><LineStyle><color>${color}</color><width>${width}</width></LineStyle></Style>`;
  const icon = (id: string, color: string, href: string) =>
    `<Style id="${id}"><IconStyle><color>${color}</color><scale>1.1</scale><Icon><href>${href}</href></Icon></IconStyle></Style>`;
  const pin = "http://maps.google.com/mapfiles/kml/paddle/wht-blank.png";
  const driven = opts.tracks
    .flatMap((t) =>
      t.segments.map(
        (s, i) =>
          `<Placemark><name>${xml(`${t.name} – stuk ${i + 1}`)}</name><styleUrl>#gereden</styleUrl><LineString><tessellate>1</tessellate><coordinates>${coords(s)}</coordinates></LineString></Placemark>`,
      ),
    )
    .join("\n");
  const timed = opts.tracks
    .flatMap((t) =>
      t.segments
        .filter((s) => s.length > 1 && s.every((p) => p.t !== null))
        .map(
          (s, i) =>
            `<Placemark><name>${xml(`${t.name} – tijdspoor ${i + 1}`)}</name><styleUrl>#tijdspoor</styleUrl><gx:Track>${s.map((p) => `<when>${iso(p.t!)}</when>`).join("")}${s
              .map((p) => `<gx:coord>${p.lon} ${p.lat}${p.ele !== null ? ` ${p.ele}` : ""}</gx:coord>`)
              .join("")}</gx:Track></Placemark>`,
        ),
    )
    .join("\n");
  const planned = opts.planned
    .map(
      (p) =>
        `<Placemark><name>${xml(p.name)}</name><styleUrl>#gepland</styleUrl><MultiGeometry>${p.lines
          .map((l) => `<LineString><tessellate>1</tessellate><coordinates>${l.map(([lat, lon]) => `${lon},${lat}`).join(" ")}</coordinates></LineString>`)
          .join("")}</MultiGeometry></Placemark>`,
    )
    .join("\n");
  const places = opts.places
    .map(
      (p) =>
        `<Placemark><name>${xml(p.name)}</name><description>${xml(p.description)}</description><styleUrl>#${p.style}</styleUrl><Point><coordinates>${p.lon},${p.lat}</coordinates></Point></Placemark>`,
    )
    .join("\n");
  // KML-kleuren zijn aabbggrr.
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
<name>${xml(opts.title)}</name>
<description>${xml(opts.description)}</description>
${style("gereden", "ff3b8a1f", 5)}${style("gepland", "c02b00a8", 4)}${style("tijdspoor", "803b8a1f", 2)}
${icon("start", "ff3b8a1f", pin)}${icon("einde", "ff3d290c", pin)}${icon("pauze", "ff00a5ff", pin)}${icon("stilstand", "ff41a3dc", pin)}
<Folder><name>Werkelijk gereden route</name>
${driven}
</Folder>
<Folder><name>Geplande route</name><visibility>1</visibility>
${planned}
</Folder>
<Folder><name>Vertrek, einde en pauzes</name>
${places}
</Folder>
<Folder><name>Tijdspoor (afspelen in Google Earth)</name><visibility>0</visibility>
${timed}
</Folder>
</Document>
</kml>
`;
}

// ---------- Lezen ----------

const num = (s: string | undefined) => (s === undefined || s.trim() === "" ? NaN : Number(s));
const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1];
const inner = (block: string, name: string) => new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(block)?.[1];
const timeOf = (s: string | undefined) => {
  if (!s) return null;
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? t : null;
};
const validPoint = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

function parseGpx(text: string): FileSegment[] {
  const segments: FileSegment[] = [];
  const read = (block: string, tag: string) => {
    const pts: FilePoint[] = [];
    for (const m of block.matchAll(new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, "g"))) {
      const lat = num(attr(m[1], "lat"));
      const lon = num(attr(m[1], "lon"));
      if (!validPoint(lat, lon)) continue;
      const ele = num(m[2] ? inner(m[2], "ele") : undefined);
      pts.push({ lat, lon, t: m[2] ? timeOf(inner(m[2], "time")) : null, ele: Number.isFinite(ele) ? ele : null });
    }
    return pts;
  };
  for (const m of text.matchAll(/<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/g)) segments.push(read(m[1], "trkpt"));
  for (const m of text.matchAll(/<rte\b[^>]*>([\s\S]*?)<\/rte>/g)) segments.push(read(m[1], "rtept"));
  return segments;
}

function parseKml(text: string): FileSegment[] {
  const segments: FileSegment[] = [];
  // Een tijdspoor heeft tijden: dat gaat voor (een eigen export bevat zowel lijnen als tijdspoor, en ook geplande straten).
  for (const m of text.matchAll(/<gx:Track\b[^>]*>([\s\S]*?)<\/gx:Track>/g)) {
    const whens = [...m[1].matchAll(/<when>([^<]*)<\/when>/g)].map((w) => timeOf(w[1]));
    const coords = [...m[1].matchAll(/<gx:coord>([^<]*)<\/gx:coord>/g)].map((c) => c[1].trim().split(/\s+/).map(Number));
    const pts: FilePoint[] = [];
    coords.forEach(([lon, lat, ele], i) => {
      if (validPoint(lat, lon)) pts.push({ lat, lon, t: whens[i] ?? null, ele: Number.isFinite(ele) ? ele : null });
    });
    segments.push(pts);
  }
  if (segments.length) return segments;
  for (const m of text.matchAll(/<LineString\b[^>]*>([\s\S]*?)<\/LineString>/g)) {
    const raw = inner(m[1], "coordinates") ?? "";
    const pts: FilePoint[] = [];
    for (const tuple of raw.trim().split(/\s+/)) {
      const [lon, lat, ele] = tuple.split(",").map(Number);
      if (validPoint(lat, lon)) pts.push({ lat, lon, t: null, ele: Number.isFinite(ele) ? ele : null });
    }
    segments.push(pts);
  }
  return segments;
}

function parseGeoJson(value: unknown): FileSegment[] {
  const segments: FileSegment[] = [];
  const line = (coords: unknown, times: unknown) => {
    if (!Array.isArray(coords)) return;
    const list = Array.isArray(times) ? times : [];
    const pts: FilePoint[] = [];
    coords.forEach((c, i) => {
      if (!Array.isArray(c)) return;
      const [lon, lat, ele] = c.map(Number);
      if (validPoint(lat, lon)) pts.push({ lat, lon, t: typeof list[i] === "string" ? timeOf(list[i]) : null, ele: Number.isFinite(ele) ? ele : null });
    });
    segments.push(pts);
  };
  const feature = (f: Record<string, unknown>) => {
    const g = f.geometry as Record<string, unknown> | null;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const cp = (props.coordinateProperties ?? {}) as Record<string, unknown>;
    const times = props.times ?? props.coordTimes ?? cp.times;
    if (!g) return;
    if (g.type === "LineString") line(g.coordinates, times);
    else if (g.type === "MultiLineString" && Array.isArray(g.coordinates))
      g.coordinates.forEach((c, i) => line(c, Array.isArray(times) ? times[i] : undefined));
  };
  const root = value as Record<string, unknown>;
  if (root?.type === "FeatureCollection" && Array.isArray(root.features)) root.features.forEach((f) => f && feature(f as Record<string, unknown>));
  else if (root?.type === "Feature") feature(root);
  else if (root?.type === "LineString" || root?.type === "MultiLineString") feature({ geometry: root });
  return segments;
}

export function detectFormat(text: string, fileName = ""): RouteFormat | null {
  const ext = /\.(gpx|kml|geojson|json)$/i.exec(fileName)?.[1]?.toLowerCase();
  const head = text.slice(0, 2000);
  if (ext === "gpx" || /<gpx\b/.test(head)) return "gpx";
  if (ext === "kml" || /<kml\b/.test(head)) return "kml";
  if (ext === "geojson" || ext === "json" || /^\s*[{[]/.test(head)) return "geojson";
  return null;
}

// Leest een GPX-, KML- of GeoJSON-bestand. Geeft een foutmelding (tekst) als het bestand onbruikbaar is.
export function parseRouteFile(text: string, fileName = ""): ParsedRoute | string {
  if (text.length > MAX_IMPORT_BYTES) return "Het bestand is te groot (hooguit 5 MB).";
  const format = detectFormat(text, fileName);
  if (!format) return "Onbekend bestandstype: kies een GPX-, KML- of GeoJSON-bestand.";
  let segments: FileSegment[];
  let name: string | null = null;
  if (format === "geojson") {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return "Het GeoJSON-bestand is geen geldige JSON.";
    }
    segments = parseGeoJson(value);
    const n = (value as Record<string, unknown>)?.name;
    if (typeof n === "string") name = n;
  } else {
    segments = format === "gpx" ? parseGpx(text) : parseKml(text);
    const n = inner(text.replace(/<(trk|Placemark|Folder)\b[\s\S]*$/, ""), "name");
    if (n) name = decode(n);
  }
  segments = segments.filter((s) => s.length > 0);
  const points = segments.reduce((n, s) => n + s.length, 0);
  if (!points) return "Geen route gevonden in het bestand (geen lijn met coördinaten).";
  if (points > MAX_IMPORT_POINTS) return `Te veel punten (${points}); hooguit ${MAX_IMPORT_POINTS}.`;
  // Binnen een segment op tijd sorteren als alle punten een tijd hebben.
  const timed = segments.every((s) => s.every((p) => p.t !== null));
  if (timed) for (const s of segments) s.sort((a, b) => a.t! - b.t!);
  return { format, name: name ? name.slice(0, 120) : null, segments, points, timed };
}

// Vingerafdruk van de inhoud, onafhankelijk van opmaak en bestandstype: coördinaten op 5 decimalen (± 1 m) en tijden op
// de seconde, in tijdsvolgorde. Zo herkent het beheer ook een opnieuw geëxporteerde en weer geïmporteerde route.
export function fingerprintText(points: { lat: number; lon: number; t: number | null }[]) {
  const rows = points.map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.t === null ? "" : Math.floor(p.t / 1000)}`);
  if (points.every((p) => p.t !== null)) rows.sort();
  return rows.join(";");
}

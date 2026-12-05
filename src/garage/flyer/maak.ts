// Flyer- en kaartgenerator Garageverkoop (ontwerp §8, opdracht §11), in de browser, zoals de routedownloads. Eén kern voor het
// beheer (FlyerGenerator.tsx) en de wijkwebsite (publieke kaartpagina).
//
// - Gegevens: uitsluitend de openbare dataset (gegevens.ts: dezelfde locaties als de openbare kaart). Nooit namen, e-mail
//   of telefoon: die komen hier niet binnen.
// - Eén tekenroutine per pagina (Surface), twee uitvoeren: PDF (src/route/pdf.ts, vector) en canvas (voorvertoning en PNG).
//   Zo ziet de voorvertoning er exact uit als de download.
// - Kaarten: OpenStreetMap-tegels op een canvas (de tegels laden pas als de gebruiker een flyer maakt), met zichtbare
//   bronvermelding. Lukken de tegels niet, dan blijft de flyer bruikbaar (nummers, lijst, QR) op een neutrale achtergrond.
// - Het deel zonder browser (model, indeling van de lijst, kaartuitsnede) is zuivere code en wordt in Node getest.
//
// Bewust niet hergebruikt uit src/beheer/routes/tekenen.ts en exporten.ts: die trekken Leaflet en de routebestanden (route-kaart.json)
// mee in de publieke website. De pdf-schrijver (src/route/pdf.ts) en de QR (src/qr.ts) zijn wel dezelfde.
import { PdfDocument, fit, textWidth, wrap, type PdfImage, type PdfPage, type Rgb } from "../../route/pdf.ts";
import { qrDrawing, qrSvg } from "../../qr.ts";
import type { PublicMapLocation } from "../api.ts";
import { FLYER_RULES, GARAGE_PHONES, contactLines } from "../teksten.ts";
import {
  DRAFT_TEXT,
  MAP_ATTRIBUTION,
  MAP_URL,
  REGISTRATION_QR_URL,
  REGISTRATION_URL,
  WEBSITE_URL,
  addressText,
  associationColors,
  dateLong,
  datasetVersion,
  fileBase,
  groupLocations,
  hoursText,
  periodText,
  type FlyerEvent,
  type LocationGroup,
} from "./gegevens.ts";

// ---------- Tekenvlak ----------

export type Bitmap = HTMLCanvasElement | HTMLImageElement;
export type TextOpts = { bold?: boolean; color?: Rgb; align?: "left" | "center" | "right" };
export type ShapeOpts = { fill?: Rgb; stroke?: Rgb; lineWidth?: number };
// Alles in punten (1/72 inch) vanaf linksboven, zoals PdfPage.
export interface Surface {
  text(x: number, top: number, size: number, text: string, opts?: TextOpts): void;
  rect(x: number, top: number, w: number, h: number, opts: ShapeOpts): void;
  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, lineWidth?: number, dash?: number[]): void;
  circle(cx: number, cy: number, r: number, fill: Rgb, stroke?: Rgb): void;
  image(img: Bitmap, x: number, top: number, w: number, h: number): void;
  // Afgeronde rechthoek (inschrijvingsflyer).
  roundRect(x: number, top: number, w: number, h: number, radius: number, opts: ShapeOpts): void;
  // Foto die het vak vult (bijgesneden, verhouding behouden) met afgeronde hoeken.
  photo(img: Bitmap, x: number, top: number, w: number, h: number, radius: number): void;
}

const bitmapSize = (img: Bitmap) => ({
  w: "naturalWidth" in img ? img.naturalWidth : img.width,
  h: "naturalHeight" in img ? img.naturalHeight : img.height,
});

// Bijsnijden zonder vervorming (cover): de afbeelding vult het vak, gecentreerd; wat uitsteekt valt weg.
export function coverBox(bw: number, bh: number, box: { x: number; top: number; w: number; h: number }) {
  const r = Math.max(box.w / bw, box.h / bh);
  const w = bw * r;
  const h = bh * r;
  return { x: box.x + (box.w - w) / 2, top: box.top + (box.h - h) / 2, w, h };
}

export const hexRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const css = (c: Rgb) => `rgb(${c[0]},${c[1]},${c[2]})`;
const NAVY: Rgb = [12, 41, 61];
const GREEN: Rgb = [36, 88, 61];
const YELLOW: Rgb = [245, 206, 55];
const MUTED: Rgb = [82, 97, 106];
const LINE: Rgb = [217, 223, 212];
const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [179, 38, 30];
const PINK: Rgb = [248, 214, 211];

// ---------- Model (zuiver) ----------

export type FlyerInput = { event: FlyerEvent; locations: PublicMapLocation[]; now?: Date };

export type ModelGroup = LocationGroup & { color: string; located: PublicMapLocation[] };

export type FlyerModel = {
  year: number;
  title: string;
  dateLine: string;
  hoursLine: string | null;
  count: number;
  groups: ModelGroup[];
  // Locaties zonder plaats op de kaart: ze staan wel in de lijst.
  unmapped: number;
  version: string;
  generated: string;
  practical: string[];
  contact: string | null;
  sponsors: string | null;
  qrUrl: string;
  // Ontwerp: de datum is niet bevestigd of het jaar is niet gepland. Elke pagina krijgt dan een rode ontwerpvermelding en er is
  // geen drukklare download (zie downloadAllowed).
  draft: boolean;
  // Voor de inschrijvingsflyer: periode als tekst (null = nog niet ingesteld), inschrijven voorbij, prijs en info voor verkopers.
  periodLine: string | null;
  registrationEnded: boolean;
  priceText: string | null;
  sellerInfo: string[];
  // Inschrijvingsflyer: de deelnemende wijken in het kort met de gemeente ("Oosthoek & Hemelrijk – Beerse"), de algemene
  // contactadressen van de wijken (alleen ingevulde; komen alleen in het beheer mee) en of er al een datum is.
  subtitle: string;
  contacts: { name: string; email: string }[];
  dateKnown: boolean;
};

// "Wijkvereniging Oosthoek" → "Oosthoek", "Wijk Hemelrijk" → "Hemelrijk"; een naam zonder zo'n voorvoegsel blijft volledig.
export const shortName = (name: string) => name.replace(/^\s*(vzw\s+)?(wijkvereniging|wijkcomit[eé]|wijk)\s+/i, "").trim() || name.trim();
// "A", "A & B", "A, B & C".
export const joinNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`);
// Alle wijken liggen in Beerse: de adrescontrole aanvaardt alleen postcode 2340 Beerse (server/locaties.ts).
const PLACE = "Beerse";

const paragraphs = (value: string | undefined) =>
  (value ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);

export function buildModel(input: FlyerInput): FlyerModel {
  const { event } = input;
  const locations = input.locations;
  const colors = associationColors(event.associations, locations);
  const groups = groupLocations(event.associations, locations).map((g) => ({
    ...g,
    color: colors.get(g.association.name)!,
    located: g.locations.filter((l) => l.lat !== null && l.lon !== null),
  }));
  const practical = paragraphs(event.texts.praktisch);
  return {
    year: event.year,
    title: event.title,
    dateLine: dateLong(event.eventDate),
    hoursLine: hoursText(event.startTime, event.endTime),
    count: locations.length,
    groups,
    unmapped: groups.reduce((n, g) => n + g.locations.length - g.located.length, 0),
    version: datasetVersion(locations),
    generated: new Intl.DateTimeFormat("nl-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" }).format(input.now ?? new Date()),
    practical: practical.length ? practical : paragraphs(event.texts.bezoekersinfo),
    contact: paragraphs(event.texts.contact).join(" ") || null,
    sponsors: paragraphs(event.texts.sponsors).join(" · ") || null,
    qrUrl: MAP_URL,
    draft: input.event.draft === true,
    periodLine: periodText(event.period),
    registrationEnded: event.registrationEnded === true,
    priceText: event.priceText,
    sellerInfo: paragraphs(event.texts.verkopersinfo),
    subtitle: event.associations.length ? `${joinNames(event.associations.map((a) => shortName(a.name)))} – ${PLACE}` : PLACE,
    contacts: contactLines(event.associations.map((a) => ({ name: shortName(a.name), email: a.email }))),
    dateKnown: dateLong(event.eventDate) !== "Datum volgt",
  };
}

// Een drukklare flyer bestaat pas met een bevestigde datum in een gepland jaar. Een ontwerp mag je alleen bekijken.
export const downloadAllowed = (model: Pick<FlyerModel, "draft">) => !model.draft;

// ---------- Indeling (zuiver) ----------

export type Box = { x: number; y: number; w: number; h: number };
export type PageSize = { width: number; height: number };
// Staand: A4 = 595 × 842 pt, A3 = 842 × 1191 pt.
export const SIZES: Record<"A4" | "A3", PageSize> = { A4: { width: 595, height: 842 }, A3: { width: 842, height: 1191 } };

export type FrontLayout = { margin: number; header: Box; overview: Box | null; details: Box[]; bottom: Box; footer: Box };

// Voorkant: kop, kaarten (één grote kaart; bij meer wijken een overzichtskaart met per wijk een detailkaart) en onderaan
// QR, legende en praktische informatie. `maps` = aantal wijken met locaties op de kaart.
export function frontLayout(maps: number, size: PageSize): FrontLayout {
  const k = size.width / 595;
  const m = 28 * k;
  const header = { x: 0, y: 0, w: size.width, h: 92 * k };
  const footer = { x: m, y: size.height - 30 * k, w: size.width - 2 * m, h: 30 * k };
  const bottom = { x: m, y: footer.y - 176 * k, w: size.width - 2 * m, h: 168 * k };
  const top = header.h + 12 * k;
  const area = { x: m, y: top, w: size.width - 2 * m, h: bottom.y - 8 * k - top };
  if (maps <= 1) return { margin: m, header, overview: null, details: [area], bottom, footer };
  const overviewH = Math.round(area.h * 0.3);
  const gap = 10 * k;
  const rest = { x: area.x, y: area.y + overviewH + gap, w: area.w, h: area.h - overviewH - gap };
  const cols = maps <= 3 ? maps : Math.ceil(maps / 2);
  const rows = Math.ceil(maps / cols);
  const w = (rest.w - gap * (cols - 1)) / cols;
  const h = (rest.h - gap * (rows - 1)) / rows;
  const details = Array.from({ length: maps }, (_, i) => ({ x: rest.x + (i % cols) * (w + gap), y: rest.y + Math.floor(i / cols) * (h + gap), w, h }));
  return { margin: m, header, overview: { x: area.x, y: area.y, w: area.w, h: overviewH }, details, bottom, footer };
}

export type ListItem = { kind: "head"; group: ModelGroup; more: boolean } | { kind: "row"; group: ModelGroup; location: PublicMapLocation };
export type ListPage = { columns: ListItem[][] };

export const LIST_TOP = 66;
// De adressenlijst in kolommen over één of meer pagina's. Elke locatie komt precies één keer voor, in de vaste volgorde.
export function layoutList(model: FlyerModel, size: PageSize): { pages: ListPage[]; columns: number; row: number; head: number } {
  const k = size.width / 595;
  const columns = size.width > 700 ? 3 : 2;
  const row = 12.4 * k;
  const head = 24 * k;
  const room = size.height - (LIST_TOP + 14) * k - 40 * k;
  const pages: ListPage[] = [{ columns: [[]] }];
  let used = 0;
  const page = () => pages[pages.length - 1];
  const column = () => page().columns[page().columns.length - 1];
  const advance = () => {
    used = 0;
    if (page().columns.length < columns) page().columns.push([]);
    else pages.push({ columns: [[]] });
  };
  for (const group of model.groups) {
    if (!group.locations.length) continue;
    // Een kop komt nooit alleen onderaan een kolom: minstens twee rijen erbij.
    if (used + head + row * 2 > room && used > 0) advance();
    let more = false;
    column().push({ kind: "head", group, more });
    used += head;
    for (const location of group.locations) {
      if (used + row > room) {
        advance();
        more = true;
        column().push({ kind: "head", group, more });
        used += head;
      }
      column().push({ kind: "row", group, location });
      used += row;
    }
  }
  return { pages, columns, row, head };
}

// ---------- Kaartuitsnede (zuiver) ----------

// Web-Mercator, genormaliseerd (0..1).
export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const METERS_EQUATOR = 40_075_016.7;

export type Viewport = { left: number; top: number; scale: number; width: number; height: number };

// Uitsnede die alle punten bevat, met rand, in een vak van width × height pixels. `scale` = pixels per genormaliseerde
// eenheid. Een kleine verzameling (of één punt) krijgt minstens ± 300 m, zodat de straat er nog bij te zien is.
export function viewportFor(points: { lat: number; lon: number }[], width: number, height: number, pad: number): Viewport {
  const xs = points.map((p) => mercX(p.lon));
  const ys = points.map((p) => mercY(p.lat));
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const minSpan = 300 / (METERS_EQUATOR * Math.cos((lat * Math.PI) / 180));
  const spanX = Math.max(Math.max(...xs) - Math.min(...xs), minSpan);
  const spanY = Math.max(Math.max(...ys) - Math.min(...ys), minSpan);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  return { left: cx - width / 2 / scale, top: cy - height / 2 / scale, scale, width, height };
}

export const MAX_TILES = 36;
// Tegelzoom: zo scherp als de uitsnede vraagt (1 tegelpixel per beeldpixel), maar niet meer dan MAX_TILES tegels per kaart.
export function tileZoom(view: Viewport, maxTiles = MAX_TILES) {
  let z = Math.min(18, Math.max(1, Math.ceil(Math.log2(view.scale / 256))));
  const count = (zoom: number) => {
    const n = 2 ** zoom;
    const x = Math.floor((view.left + view.width / view.scale) * n) - Math.floor(view.left * n) + 1;
    const y = Math.floor((view.top + view.height / view.scale) * n) - Math.floor(view.top * n) + 1;
    return x * y;
  };
  while (z > 8 && count(z) > maxTiles) z--;
  return z;
}

// ---------- Tegels en afbeeldingen (browser) ----------

export function loadImage(src: string, cors = false): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) {
      img.crossOrigin = "anonymous";
      // OpenStreetMap vraagt een Referer met alleen het adres van de website, nooit een pad.
      img.referrerPolicy = "strict-origin-when-cross-origin";
    }
    const timer = setTimeout(() => resolve(null), 20_000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

const tileCache = new Map<string, Promise<HTMLImageElement | null>>();
const tile = (z: number, x: number, y: number) => {
  const key = `${z}/${x}/${y}`;
  let hit = tileCache.get(key);
  if (!hit) {
    hit = loadImage(`https://tile.openstreetmap.org/${key}.png`, true);
    tileCache.set(key, hit);
  }
  return hit;
};

// Hoogstens `limit` tegels tegelijk (de gebruiksregels van OpenStreetMap vragen om zuinigheid).
async function inBatches<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const canvasOf = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });

// ---------- Kaarten tekenen (browser) ----------

export type MapOptions = {
  widthPt: number;
  heightPt: number;
  pxPerPt: number;
  // Grootte van markeringen en tekst t.o.v. A4.
  k: number;
  tiles: boolean;
  mode: "overzicht" | "detail";
  caption?: string;
  captionColor?: string;
  // Overzicht: omlijn elke wijk.
  groups?: { name: string; color: string; points: PublicMapLocation[] }[];
  colorOf: (l: PublicMapLocation) => string;
};

export type MapResult = { canvas: HTMLCanvasElement; failed: number; total: number };

const FONT = "Helvetica, Arial, sans-serif";

export async function renderMap(points: PublicMapLocation[], o: MapOptions): Promise<MapResult> {
  const u = o.pxPerPt;
  const W = o.widthPt * u;
  const H = o.heightPt * u;
  const canvas = canvasOf(W, H);
  const ctx = canvas.getContext("2d")!;
  const placed = points.filter((p): p is PublicMapLocation & { lat: number; lon: number } => p.lat !== null && p.lon !== null);
  ctx.fillStyle = "#e9e6dc";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!placed.length) return { canvas, failed: 0, total: 0 };
  const view = viewportFor(placed, canvas.width, canvas.height, (o.mode === "detail" ? 30 : 22) * o.k * u);
  const px = (p: { lat: number; lon: number }): [number, number] => [(mercX(p.lon) - view.left) * view.scale, (mercY(p.lat) - view.top) * view.scale];

  let failed = 0;
  let total = 0;
  if (o.tiles) {
    const z = tileZoom(view);
    const n = 2 ** z;
    const x0 = Math.floor(view.left * n);
    const x1 = Math.floor((view.left + view.width / view.scale) * n);
    const y0 = Math.max(0, Math.floor(view.top * n));
    const y1 = Math.min(n - 1, Math.floor((view.top + view.height / view.scale) * n));
    const wanted: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) wanted.push([x, y]);
    total = wanted.length;
    const images = await inBatches(wanted, 6, ([x, y]) => tile(z, ((x % n) + n) % n, y));
    const size = view.scale / n;
    wanted.forEach(([x, y], i) => {
      const img = images[i];
      if (!img) {
        failed++;
        return;
      }
      ctx.drawImage(img, Math.round((x / n - view.left) * view.scale), Math.round((y / n - view.top) * view.scale), Math.ceil(size) + 1, Math.ceil(size) + 1);
    });
  }

  const k = o.k;
  if (o.mode === "overzicht") {
    for (const g of o.groups ?? []) {
      const pts = g.points.filter((p) => p.lat !== null && p.lon !== null).map((p) => px({ lat: p.lat!, lon: p.lon! }));
      if (!pts.length) continue;
      const pad = 9 * k * u;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const left = Math.min(...xs) - pad;
      const top = Math.min(...ys) - pad;
      const w = Math.max(...xs) - Math.min(...xs) + 2 * pad;
      const h = Math.max(...ys) - Math.min(...ys) + 2 * pad;
      ctx.save();
      ctx.setLineDash([6 * k * u, 4 * k * u]);
      ctx.lineWidth = 1.6 * k * u;
      ctx.strokeStyle = g.color;
      ctx.fillStyle = `${g.color}22`;
      ctx.fillRect(left, top, w, h);
      ctx.strokeRect(left, top, w, h);
      ctx.restore();
      ctx.font = `700 ${9 * k * u}px ${FONT}`;
      ctx.textBaseline = "alphabetic";
      const label = g.name;
      const tw = ctx.measureText(label).width;
      const lx = Math.min(Math.max(left, 4 * u), canvas.width - tw - 12 * k * u);
      const ly = top > 16 * k * u ? top - 5 * k * u : top + h + 12 * k * u;
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.fillRect(lx - 3 * k * u, ly - 10 * k * u, tw + 6 * k * u, 13 * k * u);
      ctx.fillStyle = g.color;
      ctx.fillText(label, lx, ly);
    }
    for (const p of placed) {
      const [x, y] = px(p);
      ctx.beginPath();
      ctx.arc(x, y, 2.7 * k * u, 0, Math.PI * 2);
      ctx.fillStyle = o.colorOf(p);
      ctx.fill();
      ctx.lineWidth = 0.9 * k * u;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  } else {
    // Genummerde markeringen; overlappende worden verschoven, met een streepje naar de echte plaats.
    const fontSize = 7.4 * k * u;
    const h = 11 * k * u;
    ctx.font = `700 ${fontSize}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const spots = placed.map((p) => ({ p, at: px(p), w: ctx.measureText(p.label).width + 8 * k * u }));
    spots.sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]);
    const taken: { x: number; y: number; w: number; h: number }[] = [];
    const offsets = [[0, 0], [0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1], [0, -2], [0, 2], [2, 0], [-2, 0], [1, -2], [-1, -2], [1, 2], [-1, 2]];
    const drawn = spots.map((s) => {
      let at = s.at;
      for (const [ox, oy] of offsets) {
        const cx = s.at[0] + ox * s.w * 0.95;
        const cy = s.at[1] + oy * h * 1.08;
        if (!taken.some((t) => Math.abs(t.x - cx) < (t.w + s.w) / 2 && Math.abs(t.y - cy) < h)) {
          at = [cx, cy];
          break;
        }
      }
      taken.push({ x: at[0], y: at[1], w: s.w, h });
      return { ...s, pos: at };
    });
    for (const s of drawn)
      if (s.pos !== s.at) {
        ctx.beginPath();
        ctx.moveTo(...s.at);
        ctx.lineTo(...s.pos);
        ctx.lineWidth = 1.1 * k * u;
        ctx.strokeStyle = "#0c293d";
        ctx.stroke();
      }
    for (const s of drawn) {
      ctx.beginPath();
      ctx.arc(s.at[0], s.at[1], 2.2 * k * u, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 1.2 * k * u;
      ctx.strokeStyle = "#0c293d";
      ctx.stroke();
    }
    for (const s of drawn) {
      ctx.beginPath();
      ctx.roundRect(s.pos[0] - s.w / 2, s.pos[1] - h / 2, s.w, h, h / 2.6);
      ctx.fillStyle = o.colorOf(s.p);
      ctx.fill();
      ctx.lineWidth = 1.1 * k * u;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillText(s.p.label, s.pos[0], s.pos[1] + 0.4 * u);
    }
  }

  // Titel, noordpijl, schaal en bronvermelding.
  ctx.textBaseline = "alphabetic";
  if (o.caption) {
    ctx.font = `700 ${9.5 * k * u}px ${FONT}`;
    ctx.textAlign = "left";
    const tw = ctx.measureText(o.caption).width;
    ctx.fillStyle = o.captionColor ?? "#24583d";
    ctx.fillRect(0, 0, tw + 18 * k * u, 17 * k * u);
    ctx.fillStyle = "#fff";
    ctx.fillText(o.caption, 8 * k * u, 12 * k * u);
  }
  ctx.save();
  ctx.translate(canvas.width - 16 * k * u, (o.caption ? 30 : 20) * k * u);
  ctx.beginPath();
  ctx.moveTo(0, -10 * k * u);
  ctx.lineTo(5 * k * u, 6 * k * u);
  ctx.lineTo(0, 2.5 * k * u);
  ctx.lineTo(-5 * k * u, 6 * k * u);
  ctx.closePath();
  ctx.fillStyle = "#0c293d";
  ctx.fill();
  ctx.font = `700 ${7 * k * u}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("N", 0, 15 * k * u);
  ctx.restore();
  const lat = placed.reduce((s, p) => s + p.lat, 0) / placed.length;
  const metersPerPx = (METERS_EQUATOR * Math.cos((lat * Math.PI) / 180)) / view.scale;
  const target = metersPerPx * 70 * k * u;
  const nice = [25, 50, 100, 200, 250, 500, 1000, 2000].reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best));
  const bar = nice / metersPerPx;
  const bx = 8 * k * u;
  const by = canvas.height - 12 * k * u;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(bx - 4 * k * u, by - 14 * k * u, bar + 8 * k * u, 22 * k * u);
  ctx.fillStyle = "#0c293d";
  ctx.fillRect(bx, by, bar, 2.4 * k * u);
  ctx.font = `600 ${6.5 * k * u}px ${FONT}`;
  ctx.textAlign = "left";
  ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, bx, by - 3 * k * u);
  const credit = "© OpenStreetMap-bijdragers";
  ctx.font = `500 ${6.3 * k * u}px ${FONT}`;
  const cw = ctx.measureText(credit).width;
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.fillRect(canvas.width - cw - 8 * k * u, canvas.height - 12 * k * u, cw + 8 * k * u, 12 * k * u);
  ctx.fillStyle = "#0c293d";
  ctx.textAlign = "right";
  ctx.fillText(credit, canvas.width - 4 * k * u, canvas.height - 4 * k * u);
  return { canvas, failed, total };
}

// ---------- Pagina's tekenen ----------

export type Logo = { name: string; color: string; bitmap: Bitmap | null };
export type Assets = { logos: Logo[]; overview: Bitmap | null; details: (Bitmap | null)[] };
export type Page = { id: string; label: string; width: number; height: number; draw: (s: Surface) => void };

function drawQr(s: Surface, x: number, y: number, size: number, url: string) {
  const q = qrDrawing(url);
  const cell = size / q.size;
  s.rect(x, y, size, size, { fill: WHITE });
  for (const m of q.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) s.rect(x + Number(m[1]) * cell, y + Number(m[2]) * cell, cell * 1.04, cell * 1.04, { fill: NAVY });
}

// Tekst in een vak: breekt af, kort de laatste regel in; geeft de onderkant terug.
function paragraph(s: Surface, x: number, top: number, width: number, size: number, text: string, lineHeight: number, maxLines: number, opts: TextOpts = {}) {
  const lines = wrap(text, size, width, opts.bold);
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines) shown[maxLines - 1] = fit(`${shown[maxLines - 1]} …`, size, width, opts.bold);
  shown.forEach((line, i) => s.text(x, top + i * lineHeight, size, line, opts));
  return top + shown.length * lineHeight;
}

// Contain: het logo past in het vak met behoud van de verhouding.
function logoBox(s: Surface, logo: Logo, x: number, y: number, w: number, h: number, k: number) {
  s.rect(x, y, w, h, { fill: WHITE });
  if (logo.bitmap) {
    const bw = "naturalWidth" in logo.bitmap ? logo.bitmap.naturalWidth : logo.bitmap.width;
    const bh = "naturalHeight" in logo.bitmap ? logo.bitmap.naturalHeight : logo.bitmap.height;
    const r = Math.min((w - 8 * k) / bw, (h - 8 * k) / bh);
    s.image(logo.bitmap, x + (w - bw * r) / 2, y + (h - bh * r) / 2, bw * r, bh * r);
  } else {
    const color = hexRgb(logo.color);
    const lines = wrap(logo.name, 9.5 * k, w - 10 * k, true).slice(0, 3);
    const total = lines.length * 11 * k;
    lines.forEach((line, i) => s.text(x + w / 2, y + (h - total) / 2 + 9 * k + i * 11 * k, 9.5 * k, line, { bold: true, color, align: "center" }));
  }
}

// Ontwerpmerk, in twee lagen: een groot lichtrood "ONTWERP" op de witte achtergrond (vóór de inhoud, zodat niets verdwijnt) en
// een rode balk met de vermelding bovenaan en onderaan (na de inhoud). Geen draaiing of doorzichtigheid: dat kennen PDF en canvas
// hier niet. Niets doen als de flyer bevestigd is.
function draftBackground(s: Surface, model: FlyerModel, size: PageSize) {
  if (!model.draft) return;
  const k = size.width / 595;
  s.text(size.width / 2, size.height / 2 + 34 * k, 104 * k, "ONTWERP", { bold: true, color: PINK, align: "center" });
}
function draftBands(s: Surface, model: FlyerModel, size: PageSize) {
  if (!model.draft) return;
  const k = size.width / 595;
  const h = 15 * k;
  for (const top of [0, size.height - 46 * k]) {
    s.rect(0, top, size.width, h, { fill: RED });
    s.text(size.width / 2, top + 10.6 * k, 8.6 * k, `${DRAFT_TEXT} · niet drukken of verspreiden`, { bold: true, color: WHITE, align: "center" });
  }
}

function footer(s: Surface, model: FlyerModel, size: PageSize, n: number, total: number) {
  draftBands(s, model, size);
  const k = size.width / 595;
  const m = 28 * k;
  const y = size.height - 30 * k;
  s.line(m, y, size.width - m, y, LINE, 0.8);
  const text = `${model.draft ? "ONTWERP · " : ""}Gemaakt ${model.generated} · versie ${model.version} · ${MAP_ATTRIBUTION}`;
  s.text(m, y + 14 * k, 6.8 * k, fit(text, 6.8 * k, size.width - 2 * m - 70 * k), { color: MUTED });
  s.text(size.width - m, y + 14 * k, 6.8 * k, `Pagina ${n} van ${total}`, { color: MUTED, align: "right" });
}

function slimHeader(s: Surface, model: FlyerModel, size: PageSize, subtitle: string) {
  const k = size.width / 595;
  s.rect(0, 0, size.width, 52 * k, { fill: GREEN });
  s.rect(0, 52 * k, size.width, 3 * k, { fill: YELLOW });
  s.text(28 * k, 26 * k, 16 * k, fit(model.title, 16 * k, size.width - 56 * k, true), { bold: true, color: WHITE });
  s.text(28 * k, 43 * k, 9.5 * k, fit(subtitle, 9.5 * k, size.width - 56 * k), { color: WHITE });
}

export function drawFront(s: Surface, model: FlyerModel, assets: Assets, size: PageSize, pageNo: number, pageTotal: number) {
  const k = size.width / 595;
  const maps = model.groups.filter((g) => g.located.length).length;
  const L = frontLayout(maps, size);
  const m = L.margin;
  s.rect(0, 0, size.width, size.height, { fill: WHITE });
  draftBackground(s, model, size);
  // Kop: logo's, titel, datum en uren, aantal locaties.
  s.rect(0, 0, size.width, L.header.h, { fill: GREEN });
  s.rect(0, L.header.h, size.width, 4 * k, { fill: YELLOW });
  let x = m;
  for (const logo of assets.logos) {
    const w = logo.bitmap ? 70 * k : 84 * k;
    logoBox(s, logo, x, 12 * k, w, 68 * k, k);
    x += w + 8 * k;
  }
  x += 6 * k;
  const right = size.width - m - 96 * k;
  const titleLines = wrap(model.title, 23 * k, right - x, true).slice(0, 2);
  titleLines.forEach((line, i) => s.text(x, 36 * k + i * 25 * k, 23 * k, line, { bold: true, color: WHITE }));
  // Datum en uren op één regel; past dat niet (twee logo's), dan elk op een eigen regel: nooit een afgekapte eindtijd.
  const parts = [model.dateLine, model.hoursLine].filter(Boolean) as string[];
  const sub = parts.join(" · ");
  const subLines = titleLines.length === 1 && parts.length === 2 && fit(sub, 12 * k, right - x, true) !== sub ? parts : [sub];
  subLines.forEach((line, i) =>
    s.text(x, 36 * k + titleLines.length * 25 * k + 4 * k + i * 15 * k, 12 * k, fit(line, 12 * k, right - x, true), { bold: true, color: YELLOW }),
  );
  s.text(size.width - m, 44 * k, 34 * k, String(model.count), { bold: true, color: YELLOW, align: "right" });
  s.text(size.width - m, 60 * k, 9.5 * k, model.count === 1 ? "verkooplocatie" : "verkooplocaties", { color: WHITE, align: "right" });

  // Kaarten.
  const withMap = model.groups.filter((g) => g.located.length);
  if (!withMap.length) {
    const area = L.details[0];
    s.rect(area.x, area.y, area.w, area.h, { fill: [241, 238, 228], stroke: LINE });
    s.text(area.x + area.w / 2, area.y + area.h / 2, 11 * k, "De kaart volgt zodra de adressen een plaats hebben.", { color: MUTED, align: "center" });
  } else {
    if (L.overview && assets.overview) s.image(assets.overview, L.overview.x, L.overview.y, L.overview.w, L.overview.h);
    withMap.forEach((_, i) => {
      const box = L.details[i];
      const bitmap = assets.details[i];
      if (bitmap) s.image(bitmap, box.x, box.y, box.w, box.h);
      s.rect(box.x, box.y, box.w, box.h, { stroke: LINE, lineWidth: 0.8 });
    });
    if (L.overview) s.rect(L.overview.x, L.overview.y, L.overview.w, L.overview.h, { stroke: LINE, lineWidth: 0.8 });
  }

  // Onderaan: QR, legende, praktisch.
  const b = L.bottom;
  const qr = 104 * k;
  drawQr(s, b.x, b.y + 4 * k, qr, model.qrUrl);
  s.text(b.x + qr / 2, b.y + qr + 17 * k, 7.6 * k, "Scan: de actuele kaart", { bold: true, align: "center", color: NAVY });
  // Het webadres volledig, zodat het over te typen is: past het niet op één regel, dan de site en het pad op twee regels.
  const shown = model.qrUrl.replace(/^https?:\/\//, "");
  const cut = shown.indexOf("/");
  const urlLines = fit(shown, 6.2 * k, qr + 20 * k) !== shown && cut > 0 ? [shown.slice(0, cut), shown.slice(cut)] : [shown];
  urlLines.forEach((line, i) => s.text(b.x + qr / 2, b.y + qr + 27 * k + i * 8 * k, 6.2 * k, fit(line, 6.2 * k, qr + 20 * k), { align: "center", color: MUTED }));
  const cx = b.x + qr + 18 * k;
  const cw = 150 * k;
  s.text(cx, b.y + 12 * k, 8 * k, "LEGENDE", { bold: true, color: GREEN });
  let ly = b.y + 27 * k;
  for (const g of model.groups) {
    s.circle(cx + 5 * k, ly - 3 * k, 5 * k, hexRgb(g.color), WHITE);
    s.text(cx + 15 * k, ly, 8.4 * k, fit(`${g.association.name} (${g.locations.length})`, 8.4 * k, cw - 15 * k), { bold: true });
    ly += 14 * k;
  }
  ly += 2 * k;
  ly = paragraph(s, cx, ly, cw, 7.4 * k, "Het nummer bij elk adres staat op de kaart en in de adressenlijst.", 9.4 * k, 3, { color: MUTED });
  if (model.unmapped)
    paragraph(s, cx, ly + 2 * k, cw, 7 * k, `${model.unmapped} adres${model.unmapped === 1 ? "" : "sen"} staat alleen in de lijst.`, 9 * k, 2, { color: MUTED });
  const px = cx + cw + 16 * k;
  const pw = b.x + b.w - px;
  s.text(px, b.y + 12 * k, 8 * k, "PRAKTISCH", { bold: true, color: GREEN });
  let py = b.y + 27 * k;
  const practical = model.practical.length ? model.practical : ["Alle adressen en de actuele kaart vind je op de website."];
  for (const text of practical) {
    py = paragraph(s, px, py, pw, 7.8 * k, text, 10 * k, Math.max(1, Math.floor((b.y + b.h - 34 * k - py) / (10 * k))));
    py += 4 * k;
    if (py > b.y + b.h - 34 * k) break;
  }
  if (model.contact && py < b.y + b.h - 24 * k) paragraph(s, px, py, pw, 7.2 * k, model.contact, 9.2 * k, 2, { color: MUTED });
  if (model.sponsors) {
    s.line(b.x, b.y + b.h - 22 * k, b.x + b.w, b.y + b.h - 22 * k, LINE, 0.6);
    paragraph(s, b.x, b.y + b.h - 11 * k, b.w, 7.2 * k, `Met de steun van: ${model.sponsors}`, 9 * k, 1, { color: NAVY });
  }
  footer(s, model, size, pageNo, pageTotal);
}

export function drawList(s: Surface, model: FlyerModel, size: PageSize, list: ListPage, layout: ReturnType<typeof layoutList>, pageNo: number, pageTotal: number, first: boolean) {
  const k = size.width / 595;
  const m = 28 * k;
  s.rect(0, 0, size.width, size.height, { fill: WHITE });
  draftBackground(s, model, size);
  slimHeader(s, model, size, `Adressenlijst · ${[model.dateLine, model.hoursLine].filter(Boolean).join(" · ")}`);
  const gap = 18 * k;
  const colW = (size.width - 2 * m - gap * (layout.columns - 1)) / layout.columns;
  list.columns.forEach((items, c) => {
    const x = m + c * (colW + gap);
    let y = (LIST_TOP + 14) * k;
    for (const item of items) {
      if (item.kind === "head") {
        const color = hexRgb(item.group.color);
        s.rect(x, y - 11 * k, colW, 17 * k, { fill: color });
        const text = `${item.group.association.name} · ${item.group.locations.length} ${item.group.locations.length === 1 ? "locatie" : "locaties"}${item.more ? " (vervolg)" : ""}`;
        s.text(x + 6 * k, y + 1 * k, 9 * k, fit(text, 9 * k, colW - 12 * k, true), { bold: true, color: WHITE });
        y += layout.head;
      } else {
        const l = item.location;
        s.text(x + 2 * k, y, 8.2 * k, l.label, { bold: true, color: hexRgb(item.group.color) });
        const labelW = 36 * k;
        const catW = l.categories.length ? colW * 0.34 : 0;
        s.text(x + labelW, y, 8.2 * k, fit(addressText(l), 8.2 * k, colW - labelW - catW - 4 * k));
        if (l.categories.length) s.text(x + colW, y, 6.2 * k, fit(l.categories.join(", "), 6.2 * k, catW), { color: MUTED, align: "right" });
        s.line(x, y + 3.6 * k, x + colW, y + 3.6 * k, LINE, 0.4);
        y += layout.row;
      }
    }
  });
  if (first && model.unmapped) s.text(m, size.height - 38 * k, 7 * k, `${model.unmapped} adres${model.unmapped === 1 ? "" : "sen"} heeft nog geen plaats op de kaart.`, { color: MUTED });
  footer(s, model, size, pageNo, pageTotal);
}

export function drawDetail(s: Surface, model: FlyerModel, group: ModelGroup, bitmap: Bitmap | null, size: PageSize, pageNo: number, pageTotal: number) {
  const k = size.width / 595;
  const m = 28 * k;
  s.rect(0, 0, size.width, size.height, { fill: WHITE });
  draftBackground(s, model, size);
  slimHeader(s, model, size, `Detailkaart ${group.association.name} · ${group.locations.length} ${group.locations.length === 1 ? "locatie" : "locaties"}`);
  const y = 68 * k;
  const h = size.height - y - 42 * k;
  if (bitmap) s.image(bitmap, m, y, size.width - 2 * m, h);
  s.rect(m, y, size.width - 2 * m, h, { stroke: LINE, lineWidth: 0.8 });
  footer(s, model, size, pageNo, pageTotal);
}

// ---------- Samenstellen ----------

// ---------- Inschrijvingsflyer (besluit Gert 05-12-2026; ontwerp naar het flyervoorbeeld van Gert van 05-12-2026) ----------
// Tweede soort flyer uit dezelfde generator, voor wie wil verkopen, in twee vormen: A4/A3 om te drukken en een staande
// afbeelding voor sociale media (1080 × 1350 pixels, 4:5). Inhoud, allemaal uit de instellingen: de logo's van de wijken even
// groot, titel en wijken, datum en uren (voorlopig zolang het een ontwerp is), de sfeerfoto, een grote QR-code rechtstreeks naar
// het inschrijfformulier (de permanente link REGISTRATION_QR_URL, een echte code uit src/qr.ts), de regels in het kort, wat er
// na de inschrijving gebeurt en de contactgegevens. Geen kaart en geen adressen. Van het voorbeeldbeeld zijn alleen de opbouw en
// de sfeer overgenomen, nooit de QR-code of de logo's. De bezoekersflyer (drawFront) verwijst alleen naar de kaart.

const BLUE: Rgb = [27, 94, 160];
const GOLD: Rgb = [214, 160, 18];
const tint = (c: Rgb, t: number): Rgb => c.map((v) => Math.round(v + (255 - v) * t)) as Rgb;
const PALE_GREEN = tint(GREEN, 0.9);
const PALE_BLUE = tint(BLUE, 0.9);
const PALE_YELLOW: Rgb = [254, 245, 207];

export const INVITATION = "Doe mee aan onze gezellige garageverkoop en schrijf je eenvoudig online in.";
export const AFTER_REGISTRATION = "Je krijgt een bevestigingsmail met de praktische info en de regels.";
export const FOOTER_TEXT = "Meer info en inschrijven via de website van Wijkvereniging Oosthoek.";
// Sociale media: staand 4:5, getekend op 540 × 675 punten en bewaard op 2 pixels per punt (1080 × 1350).
export const SOCIAL: PageSize = { width: 540, height: 675 };
export const SOCIAL_PX_PER_PT = 2;
// De sfeerfoto (public/assets, online onder /sinterklaas/ zoals het logo).
const PHOTO = "/sinterklaas/assets/oosthoek-garageverkoop.webp";
const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

// Grootste lettergrootte tussen min en max waarbij de tekst in `width` past.
function fitSize(text: string, max: number, min: number, width: number, bold = false) {
  const w = textWidth(text, 1, bold);
  return Math.max(min, Math.min(max, w > 0 ? width / w : max));
}

// Afbreken over hooguit `max` regels die ongeveer even lang zijn (geen los woord op de laatste regel).
export function balancedWrap(text: string, size: number, width: number, bold = false, max = 2) {
  const lines = wrap(text, size, width, bold);
  if (lines.length < 2 || lines.length > max) return lines.slice(0, max);
  let w = textWidth(text, size, bold) / lines.length;
  while (w < width && wrap(text, size, w, bold).length > lines.length) w += 2;
  return wrap(text, size, Math.min(w, width), bold);
}

// Korte lijntjes als zonnestralen rond (cx, cy), tussen straal r1 en r2, onder de gegeven hoeken (graden, 0 = rechts, 90 = onder).
function rays(s: Surface, cx: number, cy: number, r1: number, r2: number, degrees: number[], color: Rgb, width: number) {
  for (const d of degrees) {
    const a = (d * Math.PI) / 180;
    s.line(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, cx + Math.cos(a) * r2, cy + Math.sin(a) * r2, color, width);
  }
}

// Speelse bogen in de hoeken: grote cirkels grotendeels buiten de pagina, een gekleurde telkens deels weer bedekt door een witte
// (een sikkel). Eerst getekend; de inhoud komt erbovenop.
function cornerArcs(s: Surface, W: number, k: number) {
  const w = W / k;
  const disc = (cx: number, cy: number, r: number, color: Rgb) => s.circle(cx * k, cy * k, r * k, color);
  // Linksboven: een gele sikkel rond een groene hoek.
  disc(-30, -30, 150, YELLOW);
  disc(-130, -130, 275, WHITE);
  disc(-22, -22, 92, GREEN);
  // Rechtsboven: een blauwe sikkel met een gele binnenin.
  disc(w + 30, -30, 150, BLUE);
  disc(w + 130, -130, 275, WHITE);
  disc(w + 24, -24, 96, YELLOW);
  disc(w + 95, -95, 190, WHITE);
}

// Blauwe voetband met een golvende bovenrand en een gele sikkel erboven, de verwijzing naar de website en huisjes.
function footerBand(s: Surface, W: number, H: number, k: number, band: number, size: number, generated: string | null) {
  const w = W / k;
  const h = H / k;
  const disc = (cx: number, cy: number, r: number, color: Rgb) => s.circle(cx * k, cy * k, r * k, color);
  disc(w * 0.62, h + 1150, 1150 + band + 28, YELLOW);
  disc(w * 0.3, h + 1200, 1200 + band + 16, BLUE);
  s.rect(0, H - band * k, W, band * k, { fill: BLUE });
  // Huisjes (lijntekening) rechts.
  const hx = W - 112 * k;
  const ground = H - band * k + 40 * k;
  const house = (x: number, bw: number, bh: number) => {
    s.rect(x, ground - bh, bw, bh, { stroke: WHITE, lineWidth: 1.3 * k });
    s.line(x - 3 * k, ground - bh, x + bw / 2, ground - bh - bw * 0.48, WHITE, 1.3 * k);
    s.line(x + bw / 2, ground - bh - bw * 0.48, x + bw + 3 * k, ground - bh, WHITE, 1.3 * k);
    s.rect(x + bw * 0.38, ground - bh * 0.55, bw * 0.24, bh * 0.55, { stroke: WHITE, lineWidth: 1.1 * k });
  };
  house(hx + 14 * k, 26 * k, 17 * k);
  house(hx + 50 * k, 32 * k, 21 * k);
  s.line(hx, ground, hx + 96 * k, ground, WHITE, 1.3 * k);
  for (const tx of [hx + 4 * k, hx + 91 * k]) {
    s.line(tx, ground, tx, ground - 9 * k, WHITE, 1.3 * k);
    s.circle(tx, ground - 13 * k, 5 * k, WHITE);
  }
  // Tekst links; past hij niet op één regel, dan over twee.
  const textW = W - 150 * k;
  const lines = balancedWrap(FOOTER_TEXT, size * k, textW, true);
  const lh = size * 1.22 * k;
  const urlSize = size * 0.8 * k;
  const first = H - band * k + (band * k - (lines.length * lh + urlSize * 1.3)) / 2 + size * 0.86 * k - 3 * k;
  lines.forEach((line, i) => s.text(24 * k, first + i * lh, size * k, fit(line, size * k, textW, true), { bold: true, color: WHITE }));
  s.text(24 * k, first + (lines.length - 1) * lh + urlSize * 1.45, urlSize, shortUrl(WEBSITE_URL), { bold: true, color: YELLOW });
  if (generated) s.text(W - 10 * k, H - 4 * k, 5.4 * k, `Inschrijvingsflyer · gemaakt ${generated}`, { color: tint(BLUE, 0.55), align: "right" });
}

// Logo van een wijk in een vak (contain, verhouding behouden); zonder logo de naam in de wijkkleur, mooi gezet in een vak
// van dezelfde grootte. Zo staan de wijken altijd gelijkwaardig.
function logoTile(s: Surface, logo: Logo, x: number, y: number, w: number, h: number, k: number) {
  if (logo.bitmap) {
    const { w: bw, h: bh } = bitmapSize(logo.bitmap);
    const r = Math.min(w / bw, h / bh);
    s.image(logo.bitmap, x + (w - bw * r) / 2, y + (h - bh * r) / 2, bw * r, bh * r);
    return;
  }
  // Het naamvak is ongeveer zo breed als hoog (zoals een logo), gecentreerd in het vak.
  const color = hexRgb(logo.color);
  const bw = Math.min(w, h * 1.15);
  x += (w - bw) / 2;
  w = bw;
  s.roundRect(x, y, w, h, 16 * k, { fill: tint(color, 0.9), stroke: color, lineWidth: 1.4 * k });
  const short = shortName(logo.name);
  const prefix = logo.name.trim().slice(0, Math.max(0, logo.name.trim().length - short.length)).trim().toUpperCase();
  const words = short.toUpperCase();
  const widest = words.split(/\s+/).reduce((a, b) => (textWidth(b, 1, true) > textWidth(a, 1, true) ? b : a), "");
  const big = fitSize(widest, 22 * k, 9 * k, w - 16 * k, true);
  const lines = wrap(words, big, w - 16 * k, true).slice(0, 3);
  const small = 9.5 * k;
  const blockH = (prefix ? small * 1.5 : 0) + lines.length * big * 1.08;
  let ty = y + (h - blockH) / 2;
  if (prefix) {
    s.text(x + w / 2, ty + small, small, fit(prefix, small, w - 16 * k, true), { bold: true, color, align: "center" });
    ty += small * 1.5;
  }
  lines.forEach((line, i) => s.text(x + w / 2, ty + big * 0.86 + i * big * 1.08, big, line, { bold: true, color, align: "center" }));
}

// Bovenaan de logo's naast elkaar, even groot; bij twee wijken "In samenwerking met" tussen twee dunne lijnen.
function logoRow(s: Surface, logos: Logo[], cx: number, top: number, boxW: number, boxH: number, middle: number, size: number, k: number) {
  const n = logos.length;
  if (!n) return;
  const gap = n === 2 ? middle : 24 * k;
  let x = cx - (n * boxW + (n - 1) * gap) / 2;
  logos.forEach((logo, i) => {
    logoTile(s, logo, x, top, boxW, boxH, k);
    if (i < n - 1) {
      const mx = x + boxW + gap / 2;
      const cy = top + boxH / 2;
      if (n === 2) {
        for (const lx of [mx - gap / 2 + 6 * k, mx + gap / 2 - 6 * k]) s.line(lx, cy - boxH * 0.34, lx, cy + boxH * 0.34, GREEN, 0.9 * k);
        s.text(mx, cy - 1 * k, size, "In samenwerking", { bold: true, color: NAVY, align: "center" });
        s.text(mx, cy + size * 1.25, size, "met", { bold: true, color: NAVY, align: "center" });
        rays(s, mx, cy + size * 0.3, size * 2.1, size * 2.8, [-125, -90, -55], GOLD, 1.5 * k);
        rays(s, mx, cy + size * 0.3, size * 2.2, size * 2.9, [55, 90, 125], GOLD, 1.5 * k);
      } else s.line(mx, top + 12 * k, mx, top + boxH - 12 * k, LINE, 1 * k);
    }
    x += boxW + gap;
  });
}

// Titelband (wit op blauw, afgerond) met daaronder de gele band met de wijken.
function titleBlock(s: Surface, model: FlyerModel, cx: number, top: number, w: number, h: number, titleMax: number, subMax: number, k: number) {
  const x = cx - w / 2;
  rays(s, x + 8 * k, top + h / 2, h * 0.62, h * 0.9, [150, 180, 210], YELLOW, 2.2 * k);
  rays(s, x + w - 8 * k, top + h / 2, h * 0.62, h * 0.9, [-30, 0, 30], YELLOW, 2.2 * k);
  s.roundRect(x, top, w, h, h / 2, { fill: BLUE });
  const title = model.title.toUpperCase();
  const ts = fitSize(title, titleMax, titleMax * 0.5, w - h * 1.1, true);
  s.text(cx, top + h / 2 + ts * 0.36, ts, fit(title, ts, w - h, true), { bold: true, color: WHITE, align: "center" });
  const ss = fitSize(model.subtitle, subMax, subMax * 0.6, w - h * 1.6, true);
  const sw = Math.min(w - h, textWidth(model.subtitle, ss, true) + ss * 2.6);
  const sh = ss * 1.6;
  const sy = top + h - 3 * k;
  s.roundRect(cx - sw / 2, sy, sw, sh, sh / 2, { fill: YELLOW });
  s.text(cx, sy + sh / 2 + ss * 0.36, ss, fit(model.subtitle, ss, sw - ss, true), { bold: true, color: NAVY, align: "center" });
  return sy + sh;
}

// De uitnodigende zin op twee ongeveer even lange regels, met een groen streepje eronder; geeft de onderkant terug.
function invitation(s: Surface, cx: number, baseline: number, width: number, size: number, k: number) {
  const lines = balancedWrap(INVITATION, size, Math.min(width, textWidth(INVITATION, size, true) * 0.6), true);
  const lh = size * 1.22;
  lines.forEach((line, i) => s.text(cx, baseline + i * lh, size, line, { bold: true, color: NAVY, align: "center" }));
  const under = baseline + (lines.length - 1) * lh + size * 0.5;
  s.line(cx - 34 * k, under, cx + 34 * k, under, GREEN, 2.4 * k);
  return under;
}

// De sfeerfoto met afgeronde hoeken (bijgesneden tot het vak); bij een ontwerp een rode stempel erop.
function photoBlock(s: Surface, model: FlyerModel, photo: Bitmap | null, x: number, y: number, w: number, h: number, k: number) {
  const r = 14 * k;
  if (photo) s.photo(photo, x, y, w, h, r);
  else {
    s.roundRect(x, y, w, h, r, { fill: PALE_GREEN });
    const size = fitSize(model.title, 22 * k, 10 * k, w - 30 * k, true);
    s.text(x + w / 2, y + h / 2 + size * 0.36, size, fit(model.title, size, w - 20 * k, true), { bold: true, color: GREEN, align: "center" });
  }
  if (model.draft) {
    const size = 11 * k;
    const sw = textWidth("ONTWERP", size, true) + 18 * k;
    s.roundRect(x + 10 * k, y + 10 * k, sw, 21 * k, 10.5 * k, { fill: RED });
    s.text(x + 10 * k + sw / 2, y + 10 * k + 14.6 * k, size, "ONTWERP", { bold: true, color: WHITE, align: "center" });
  }
}

function calendarIcon(s: Surface, x: number, y: number, size: number, k: number) {
  const u = size / 26;
  s.roundRect(x, y + 3 * u, 26 * u, 23 * u, 4 * u, { fill: WHITE, stroke: NAVY, lineWidth: 1.6 * k });
  s.roundRect(x, y + 3 * u, 26 * u, 8 * u, 4 * u, { fill: NAVY });
  s.rect(x, y + 7 * u, 26 * u, 4 * u, { fill: NAVY });
  for (const rx of [x + 7.5 * u, x + 18.5 * u]) s.line(rx, y, rx, y + 7 * u, NAVY, 2.2 * u);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 3; col++) s.rect(x + (5 + col * 6) * u, y + (14 + row * 5.5) * u, 3.6 * u, 3.4 * u, { fill: NAVY });
}

// Geel datumvak met kalendertje: "Voorlopige datum: …" en "De datum kan nog aangepast worden." zolang het een ontwerp is,
// anders gewoon de datum; de uren alleen als ze ingesteld zijn (niets verzonnen).
function dateBox(s: Surface, model: FlyerModel, x: number, y: number, w: number, h: number, sizes: { date: number; hours: number; note: number }, k: number) {
  s.roundRect(x, y, w, h, 12 * k, { fill: PALE_YELLOW, stroke: YELLOW, lineWidth: 1.4 * k });
  const icon = Math.min(30 * k, h * 0.42);
  calendarIcon(s, x + 14 * k, y + (h - icon) / 2, icon, k);
  const tx = x + 14 * k + icon + 12 * k;
  const tw = x + w - 10 * k - tx;
  const day = model.dateKnown ? model.dateLine : "Datum volgt";
  const head = model.dateKnown && model.draft ? `Voorlopige datum: ${day}` : day.charAt(0).toUpperCase() + day.slice(1);
  const lines: { text: string; size: number; bold: boolean; color: Rgb }[] = [];
  const ds = fitSize(head, sizes.date, sizes.date * 0.7, tw, true);
  lines.push({ text: fit(head, ds, tw, true), size: ds, bold: true, color: NAVY });
  if (model.hoursLine) lines.push({ text: fit(model.hoursLine, sizes.hours, tw, true), size: sizes.hours, bold: true, color: BLUE });
  if (model.dateKnown && model.draft) lines.push({ text: fit("De datum kan nog aangepast worden.", sizes.note, tw), size: sizes.note, bold: false, color: MUTED });
  const gap = 5 * k;
  const total = lines.reduce((sum, l) => sum + l.size, 0) + gap * (lines.length - 1);
  let ty = y + (h - total) / 2;
  for (const l of lines) {
    ty += l.size;
    s.text(tx, ty - l.size * 0.14, l.size, l.text, { bold: l.bold, color: l.color });
    ty += gap;
  }
}

// Groen omrand vak "Schrijf je in" met de grote QR-code naar het formulier en de korte link; geeft de onderkant terug.
function qrBox(s: Surface, x: number, y: number, w: number, qr: number, sizes: { head: number; scan: number; link: number }, k: number) {
  const r = 12 * k;
  const hh = sizes.head * 2;
  const link = shortUrl(REGISTRATION_URL);
  const cut = link.indexOf("/");
  const linkLines = fit(link, sizes.link, w - 14 * k, true) !== link && cut > 0 ? [link.slice(0, cut), link.slice(cut)] : [link];
  const qrTop = y + hh + 2 * k;
  const scanTop = qrTop + qr + sizes.scan * 0.6;
  const linkTop = scanTop + sizes.scan * 1.25 * 2 + sizes.link * 0.5;
  const bottom = linkTop + sizes.link * 1.25 * linkLines.length + 6 * k;
  s.roundRect(x, y, w, bottom - y, r, { fill: WHITE });
  s.roundRect(x, y, w, hh, r, { fill: GREEN });
  s.rect(x, y + hh - r, w, r, { fill: GREEN });
  s.roundRect(x, y, w, bottom - y, r, { stroke: GREEN, lineWidth: 2 * k });
  s.text(x + w / 2, y + hh / 2 + sizes.head * 0.36, sizes.head, "Schrijf je in", { bold: true, color: WHITE, align: "center" });
  const half = textWidth("Schrijf je in", sizes.head, true) / 2;
  rays(s, x + w / 2 - half - 2 * k, y + hh / 2, 5 * k, 12 * k, [150, 180, 210], YELLOW, 1.8 * k);
  rays(s, x + w / 2 + half + 2 * k, y + hh / 2, 5 * k, 12 * k, [-30, 0, 30], YELLOW, 1.8 * k);
  drawQr(s, x + (w - qr) / 2, qrTop, qr, REGISTRATION_QR_URL);
  ["Scan deze QR-code", "om je in te schrijven."].forEach((line, i) =>
    s.text(x + w / 2, scanTop + sizes.scan + i * sizes.scan * 1.25, sizes.scan, line, { bold: true, color: NAVY, align: "center" }),
  );
  linkLines.forEach((line, i) =>
    s.text(x + w / 2, linkTop + sizes.link + i * sizes.link * 1.25, sizes.link, fit(line, sizes.link, w - 10 * k, true), { bold: true, color: BLUE, align: "center" }),
  );
  return bottom;
}

type Icon = "check" | "mail" | "question";
function headerIcon(s: Surface, icon: Icon, cx: number, cy: number, color: Rgb, k: number) {
  s.circle(cx, cy, 9 * k, WHITE);
  if (icon === "check") {
    s.line(cx - 4.4 * k, cy + 0.2 * k, cx - 1.2 * k, cy + 3.6 * k, color, 2 * k);
    s.line(cx - 1.2 * k, cy + 3.6 * k, cx + 4.6 * k, cy - 3.8 * k, color, 2 * k);
  } else if (icon === "mail") {
    s.rect(cx - 5.4 * k, cy - 3.8 * k, 10.8 * k, 7.6 * k, { stroke: color, lineWidth: 1.2 * k });
    s.line(cx - 5.4 * k, cy - 3.8 * k, cx, cy + 0.8 * k, color, 1.2 * k);
    s.line(cx, cy + 0.8 * k, cx + 5.4 * k, cy - 3.8 * k, color, 1.2 * k);
  } else s.text(cx, cy + 4.2 * k, 12 * k, "?", { bold: true, color, align: "center" });
}

// Vak met gekleurde kop (icoon en titel) en lichte inhoud; geeft de bovenkant van de inhoud terug.
function infoBox(s: Surface, x: number, y: number, w: number, h: number, color: Rgb, pale: Rgb, title: string, icon: Icon, titleColor: Rgb, k: number) {
  const r = 10 * k;
  const hh = 26 * k;
  s.roundRect(x, y, w, h, r, { fill: pale });
  s.roundRect(x, y, w, hh, r, { fill: color });
  s.rect(x, y + hh - r, w, r, { fill: color });
  s.roundRect(x, y, w, h, r, { stroke: color, lineWidth: 1.2 * k });
  headerIcon(s, icon, x + 18 * k, y + hh / 2, titleColor === WHITE ? color : NAVY, k);
  s.text(x + 34 * k, y + hh / 2 + 4.5 * k, 12.5 * k, fit(title, 12.5 * k, w - 44 * k, true), { bold: true, color: titleColor });
  return y + hh;
}

// Opsomming met bolletjes; kort de laatste regel in als het vak vol is. Geeft de basislijn na de laatste regel terug.
function bullets(s: Surface, items: string[], x: number, first: number, width: number, bottom: number, size: number, lh: number, dot: Rgb, k: number) {
  let y = first;
  const indent = 12 * k;
  for (const item of items) {
    const room = Math.floor((bottom - y) / lh) + 1;
    if (room < 1) break;
    const lines = wrap(item, size, width - indent);
    const shown = lines.slice(0, room);
    if (lines.length > room) shown[room - 1] = fit(`${shown[room - 1]} …`, size, width - indent);
    s.circle(x + 3.2 * k, y - size * 0.32, 2.6 * k, dot);
    shown.forEach((line, i) => s.text(x + indent, y + i * lh, size, line, { color: NAVY }));
    y += shown.length * lh + 3.6 * k;
    if (lines.length > room) break;
  }
  return y;
}

// Grootste lettergrootte (tussen min en max) waarbij alle punten tussen top en bottom passen (eerste basislijn = top + grootte).
function bulletSize(items: string[], width: number, top: number, bottom: number, max: number, min: number, k: number) {
  for (let size = max; size > min; size -= 0.2 * k) {
    const lines = items.reduce((n, item) => n + wrap(item, size, width - 12 * k).length, 0);
    if (top + size + (lines - 1) * size * 1.26 + (items.length - 1) * 3.6 * k <= bottom) return size;
  }
  return min;
}

// "Label: waarde" met een vet label; past het niet, dan iets kleiner en desnoods ingekort.
function labelLine(s: Surface, x: number, y: number, width: number, size: number, label: string, value: string) {
  const total = textWidth(`${label} `, 1, true) + textWidth(value, 1);
  const sz = total * size > width ? Math.max(size * 0.82, width / total) : size;
  s.text(x, y, sz, fit(label, sz, width, true), { bold: true, color: NAVY });
  const lw = textWidth(`${label} `, sz, true);
  if (lw < width) s.text(x + lw, y, sz, fit(value, sz, width - lw), { color: NAVY });
}

// Rode ontwerpbanden bovenaan en onderaan (vermelding + "niet drukken of verspreiden"), na de inhoud getekend.
function draftStrips(s: Surface, model: FlyerModel, W: number, H: number, h: number, size: number) {
  if (!model.draft) return;
  for (const top of [0, H - h]) {
    s.rect(0, top, W, h, { fill: RED });
    s.text(W / 2, top + h / 2 + size * 0.36, size, fit(`${DRAFT_TEXT} · niet drukken of verspreiden`, size, W - 20, true), { bold: true, color: WHITE, align: "center" });
  }
}

// A4 (en A3, alles schaalt mee): de opbouw van het flyervoorbeeld.
export function drawRegistration(s: Surface, model: FlyerModel, logos: Logo[], size: PageSize, photo: Bitmap | null = null) {
  const k = size.width / 595;
  const W = size.width;
  const H = size.height;
  const m = 22 * k;
  s.rect(0, 0, W, H, { fill: WHITE });
  cornerArcs(s, W, k);
  footerBand(s, W, H, k, 60, 12.5, model.generated);
  logoRow(s, logos, W / 2, 25 * k, 132 * k, 98 * k, 120 * k, 10.5 * k, k);
  titleBlock(s, model, W / 2, 133 * k, 480 * k, 46 * k, 31 * k, 17 * k, k);
  const under = invitation(s, W / 2, 225 * k, 470 * k, 15.5 * k, k);
  // De inschrijvingsperiode (of dat ze nog volgt).
  const period = model.periodLine ? `Inschrijven kan ${model.periodLine}.` : "De inschrijvingsperiode wordt nog bekendgemaakt.";
  s.text(W / 2, under + 15.5 * k, 9.5 * k, fit(period, 9.5 * k, W - 2 * m), { color: MUTED, align: "center" });

  // Midden: links de foto met het datumvak, rechts het vak met de QR-code (± 69 mm, de code zelf ± 55 mm).
  const top = under + 26 * k;
  const qrW = 212 * k;
  const qrX = W - m - qrW;
  const colW = qrX - 12 * k - m;
  const bottom = qrBox(s, qrX, top, qrW, 196 * k, { head: 17 * k, scan: 10.5 * k, link: 8.5 * k }, k);
  const dateH = 80 * k;
  photoBlock(s, model, photo, m, top, colW, bottom - top - dateH - 10 * k, k);
  dateBox(s, model, m, bottom - dateH, colW, dateH, { date: 13.5 * k, hours: 11 * k, note: 9 * k }, k);

  // Onderaan: regels (links), na je inschrijving en vragen (rechts).
  const boxTop = bottom + 12 * k;
  const boxBottom = H - 92 * k;
  const leftW = 276 * k;
  const rx = m + leftW + 12 * k;
  const rw = W - m - rx;
  const rulesBody = infoBox(s, m, boxTop, leftW, boxBottom - boxTop, GREEN, PALE_GREEN, "Regels in het kort", "check", WHITE, k);
  const rules = [...(model.sellerInfo.length ? model.sellerInfo : FLYER_RULES), ...(model.priceText ? [`Deelname: ${model.priceText}.`] : [])];
  const rulesTop = rulesBody + 9 * k;
  const rs = bulletSize(rules, leftW - 24 * k, rulesTop, boxBottom - 11 * k, 10.4 * k, 7.6 * k, k);
  bullets(s, rules, m + 12 * k, rulesTop + rs, leftW - 24 * k, boxBottom - 11 * k, rs, rs * 1.26, GREEN, k);

  const afterH = 60 * k;
  const afterBody = infoBox(s, rx, boxTop, rw, afterH, BLUE, PALE_BLUE, "Na je inschrijving", "mail", WHITE, k);
  balancedWrap(AFTER_REGISTRATION, 9.6 * k, rw - 24 * k).forEach((line, i) => s.text(rx + 12 * k, afterBody + 15.5 * k + i * 12.2 * k, 9.6 * k, line, { color: NAVY }));

  const qTop = boxTop + afterH + 8 * k;
  const qBody = infoBox(s, rx, qTop, rw, boxBottom - qTop, YELLOW, PALE_YELLOW, "Vragen?", "question", NAVY, k);
  questions(s, model, rx + 12 * k, qBody + 8 * k, rw - 24 * k, boxBottom - 10 * k, 10 * k, k);

  draftStrips(s, model, W, H, 16 * k, 8.6 * k);
}

// Contact: de e-mailadressen van de wijken (alleen ingevulde; anders de contacttekst uit Instellingen) en de vaste
// telefoonnummers. Met minder plaats wordt de tekst kleiner en staan de regels dichter op elkaar.
function questions(s: Surface, model: FlyerModel, x: number, top: number, width: number, bottom: number, max: number, k: number) {
  const pairs = [...model.contacts.map((c) => ({ label: `${c.name}:`, value: c.email })), ...GARAGE_PHONES.map((p) => ({ label: `${p.label}:`, value: p.number }))];
  const noteOf = (size: number) => (!model.contacts.length && model.contact ? wrap(model.contact, size, width - 12 * k).slice(0, 2) : []);
  let sz = max;
  while (sz > 7 * k && top + sz + (pairs.length + noteOf(sz).length - 1) * sz * 1.45 > bottom) sz -= 0.2 * k;
  const note = noteOf(sz);
  const lh = sz * 1.45;
  let y = top + sz;
  note.forEach((line, i) => {
    if (i === 0) s.circle(x + 3.2 * k, y - sz * 0.32, 2.6 * k, GOLD);
    s.text(x + 12 * k, y, sz, line, { color: NAVY });
    y += lh;
  });
  for (const p of pairs) {
    s.circle(x + 3.2 * k, y - sz * 0.32, 2.6 * k, GOLD);
    labelLine(s, x + 12 * k, y, width - 12 * k, sz, p.label, p.value);
    y += lh;
  }
}

// Sociale media (staand 4:5): dezelfde stijl, ingekort tot logo's, titel, datum, foto, QR-code en link.
export function drawRegistrationSocial(s: Surface, model: FlyerModel, logos: Logo[], size: PageSize = SOCIAL, photo: Bitmap | null = null) {
  const k = size.width / 540;
  const W = size.width;
  const H = size.height;
  const m = 20 * k;
  s.rect(0, 0, W, H, { fill: WHITE });
  cornerArcs(s, W, k);
  footerBand(s, W, H, k, 72, 12.5, null);
  logoRow(s, logos, W / 2, 24 * k, 118 * k, 88 * k, 110 * k, 10 * k, k);
  titleBlock(s, model, W / 2, 122 * k, 450 * k, 42 * k, 28 * k, 15.5 * k, k);
  const under = invitation(s, W / 2, 208 * k, 470 * k, 14 * k, k);
  const top = under + 14 * k;
  const qrW = 200 * k;
  const qrX = W - m - qrW;
  const colW = qrX - 12 * k - m;
  const bottom = qrBox(s, qrX, top, qrW, 180 * k, { head: 16 * k, scan: 10 * k, link: 8.2 * k }, k);
  const dateH = 74 * k;
  photoBlock(s, model, photo, m, top, colW, bottom - top - dateH - 10 * k, k);
  dateBox(s, model, m, bottom - dateH, colW, dateH, { date: 13 * k, hours: 10.5 * k, note: 8.6 * k }, k);
  // Na je inschrijving, op één regel.
  const sy = bottom + 12 * k;
  const sh = 32 * k;
  s.roundRect(m, sy, W - 2 * m, sh, 10 * k, { fill: PALE_BLUE, stroke: BLUE, lineWidth: 1.1 * k });
  s.circle(m + 18 * k, sy + sh / 2, 10 * k, BLUE);
  s.rect(m + 12.6 * k, sy + sh / 2 - 3.8 * k, 10.8 * k, 7.6 * k, { stroke: WHITE, lineWidth: 1.2 * k });
  s.line(m + 12.6 * k, sy + sh / 2 - 3.8 * k, m + 18 * k, sy + sh / 2 + 0.8 * k, WHITE, 1.2 * k);
  s.line(m + 18 * k, sy + sh / 2 + 0.8 * k, m + 23.4 * k, sy + sh / 2 - 3.8 * k, WHITE, 1.2 * k);
  labelLine(s, m + 36 * k, sy + sh / 2 + 3.6 * k, W - 2 * m - 46 * k, 10 * k, "Na je inschrijving:", AFTER_REGISTRATION.charAt(0).toLowerCase() + AFTER_REGISTRATION.slice(1));
  draftStrips(s, model, W, H, 14 * k, 8 * k);
}

export type RegistrationDownload = "inschrijving-a4" | "inschrijving-a3" | "inschrijving-png" | "inschrijving-social";

// Een inschrijvingsflyer heeft geen zin meer als het inschrijven voorbij is. Een ontwerp alleen als A4-ontwerp-pdf en als
// ontwerpbeeld voor sociale media (beide met de rode ontwerpvermelding), om voor te leggen; A3 en de drukklare PNG pas na
// bevestiging van de datum.
export const allowedRegistrationDownloads = (model: Pick<FlyerModel, "draft" | "registrationEnded">): RegistrationDownload[] =>
  model.registrationEnded ? [] : model.draft ? ["inschrijving-a4", "inschrijving-social"] : ["inschrijving-a4", "inschrijving-a3", "inschrijving-png", "inschrijving-social"];

// `page` = de flyer op papier (A4 of A3), `social` = de afbeelding voor sociale media.
export type RegistrationComposition = { model: FlyerModel; page: Page; social: Page };

export async function composeRegistration(input: FlyerInput, size: "A4" | "A3" = "A4"): Promise<RegistrationComposition> {
  const model = buildModel(input);
  const [logos, photo] = await Promise.all([logosOf(model), loadImage(PHOTO)]);
  const s = SIZES[size];
  return {
    model,
    page: { id: "inschrijving", label: "Inschrijvingsflyer", width: s.width, height: s.height, draw: (surface) => drawRegistration(surface, model, logos, s, photo) },
    social: { id: "inschrijving-social", label: "Sociale media", width: SOCIAL.width, height: SOCIAL.height, draw: (surface) => drawRegistrationSocial(surface, model, logos, SOCIAL, photo) },
  };
}

export type Composition = {
  model: FlyerModel;
  size: PageSize;
  pxPerPt: number;
  front: Page;
  lists: Page[];
  // Een detailpagina per wijk met locaties op de kaart.
  details: Page[];
  // Losse detailkaarten (de kaartafbeelding zelf), per wijk.
  detailMaps: { name: string; canvas: HTMLCanvasElement }[];
  warnings: string[];
};

export type ComposeOptions = { size: "A4" | "A3"; pxPerPt: number; tiles: boolean };

// De logo's van de wijken (hoogstens 3): een ingesteld logo, anders het Oosthoek-logo voor Oosthoek, anders de naam.
const OOSTHOEK_LOGO = "/sinterklaas/assets/oosthoek-logo-2026.webp";
async function logosOf(model: FlyerModel): Promise<Logo[]> {
  const groups = model.groups.slice(0, 3);
  const images = await Promise.all(
    groups.map((g) => {
      const src = g.association.logo ?? (g.association.id === "oosthoek" ? OOSTHOEK_LOGO : null);
      return src ? loadImage(src) : Promise.resolve(null);
    }),
  );
  return groups.map((g, i) => ({ name: g.association.name, color: g.color, bitmap: images[i] }));
}

export async function compose(input: FlyerInput, options: ComposeOptions): Promise<Composition> {
  const model = buildModel(input);
  const size = SIZES[options.size];
  const k = size.width / 595;
  const withMap = model.groups.filter((g) => g.located.length);
  const L = frontLayout(withMap.length, size);
  const colors = associationColors(input.event.associations, input.locations);
  const colorOf = (l: PublicMapLocation) => colors.get(l.association) ?? "#24583d";
  const common = { pxPerPt: options.pxPerPt, k, tiles: options.tiles, colorOf };
  const [logos, overview, details, fullDetails] = await Promise.all([
    logosOf(model),
    L.overview && withMap.length > 1
      ? renderMap(withMap.flatMap((g) => g.located), {
          ...common,
          widthPt: L.overview.w,
          heightPt: L.overview.h,
          mode: "overzicht",
          groups: withMap.map((g) => ({ name: g.association.name, color: g.color, points: g.located })),
        })
      : Promise.resolve(null),
    Promise.all(
      withMap.map((g, i) =>
        renderMap(g.located, { ...common, widthPt: L.details[i].w, heightPt: L.details[i].h, mode: "detail", caption: `${g.association.name} · ${g.locations.length} ${g.locations.length === 1 ? "locatie" : "locaties"}`, captionColor: g.color }),
      ),
    ),
    // De grote detailkaarten (eigen pagina en losse download).
    Promise.all(
      withMap.map((g) =>
        renderMap(g.located, { ...common, widthPt: size.width - 56 * k, heightPt: size.height - 110 * k, mode: "detail", caption: `${g.association.name} · ${g.locations.length} ${g.locations.length === 1 ? "locatie" : "locaties"}`, captionColor: g.color }),
      ),
    ),
  ]);
  const failed = [overview, ...details, ...fullDetails].reduce((n, r) => n + (r?.failed ?? 0), 0);
  const warnings: string[] = [];
  if (options.tiles && failed) warnings.push("De kaartachtergrond van OpenStreetMap kon niet volledig geladen worden (internet of tijdelijke storing). De nummers en de lijst kloppen wel; probeer later opnieuw voor een flyer met straten.");
  if (model.unmapped) warnings.push(`${model.unmapped} verkooplocatie${model.unmapped === 1 ? " heeft" : "s hebben"} nog geen plaats op de kaart en staan alleen in de lijst.`);

  const assets: Assets = {
    logos,
    overview: overview?.canvas ?? null,
    details: details.map((d) => d.canvas),
  };
  const list = layoutList(model, size);
  const total = 1 + list.pages.length + withMap.length;
  const front: Page = { id: "voorkant", label: "Voorkant (kaart)", width: size.width, height: size.height, draw: (s) => drawFront(s, model, assets, size, 1, total) };
  const lists = list.pages.map((p, i): Page => ({
    id: `lijst-${i + 1}`,
    label: list.pages.length > 1 ? `Adressenlijst ${i + 1}` : "Achterkant (adressenlijst)",
    width: size.width,
    height: size.height,
    draw: (s) => drawList(s, model, size, p, list, 2 + i, total, i === 0),
  }));
  const detailPages = withMap.map((g, i): Page => ({
    id: `detail-${g.association.id}`,
    label: `Detailkaart ${g.association.name}`,
    width: size.width,
    height: size.height,
    draw: (s) => drawDetail(s, model, g, fullDetails[i].canvas, size, 2 + list.pages.length + i, total),
  }));
  return { model, size, pxPerPt: options.pxPerPt, front, lists, details: detailPages, detailMaps: withMap.map((g, i) => ({ name: g.association.name, canvas: fullDetails[i].canvas })), warnings };
}

// ---------- Uitvoer: canvas ---------

export class CanvasSurface implements Surface {
  private ctx: CanvasRenderingContext2D;
  private k: number;
  constructor(ctx: CanvasRenderingContext2D, pxPerPt: number) {
    this.ctx = ctx;
    this.k = pxPerPt;
  }
  text(x: number, top: number, size: number, text: string, opts: TextOpts = {}) {
    const { ctx, k } = this;
    ctx.font = `${opts.bold ? 700 : 400} ${size * k}px ${FONT}`;
    ctx.fillStyle = css(opts.color ?? NAVY);
    ctx.textAlign = opts.align ?? "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, x * k, top * k);
  }
  rect(x: number, top: number, w: number, h: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }) {
    const { ctx, k } = this;
    if (opts.fill) {
      ctx.fillStyle = css(opts.fill);
      ctx.fillRect(x * k, top * k, w * k, h * k);
    }
    if (opts.stroke) {
      ctx.strokeStyle = css(opts.stroke);
      ctx.lineWidth = (opts.lineWidth ?? 1) * k;
      ctx.strokeRect(x * k, top * k, w * k, h * k);
    }
  }
  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, lineWidth = 1, dash: number[] = []) {
    const { ctx, k } = this;
    ctx.save();
    ctx.setLineDash(dash.map((d) => d * k));
    ctx.strokeStyle = css(stroke);
    ctx.lineWidth = lineWidth * k;
    ctx.beginPath();
    ctx.moveTo(x1 * k, y1 * k);
    ctx.lineTo(x2 * k, y2 * k);
    ctx.stroke();
    ctx.restore();
  }
  circle(cx: number, cy: number, r: number, fill: Rgb, stroke?: Rgb) {
    const { ctx, k } = this;
    ctx.beginPath();
    ctx.arc(cx * k, cy * k, r * k, 0, Math.PI * 2);
    ctx.fillStyle = css(fill);
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = css(stroke);
      ctx.lineWidth = k;
      ctx.stroke();
    }
  }
  image(img: Bitmap, x: number, top: number, w: number, h: number) {
    this.ctx.drawImage(img, x * this.k, top * this.k, w * this.k, h * this.k);
  }
  roundRect(x: number, top: number, w: number, h: number, radius: number, opts: ShapeOpts) {
    const { ctx, k } = this;
    ctx.beginPath();
    ctx.roundRect(x * k, top * k, w * k, h * k, Math.max(0, Math.min(radius, w / 2, h / 2)) * k);
    if (opts.fill) {
      ctx.fillStyle = css(opts.fill);
      ctx.fill();
    }
    if (opts.stroke) {
      ctx.strokeStyle = css(opts.stroke);
      ctx.lineWidth = (opts.lineWidth ?? 1) * k;
      ctx.stroke();
    }
  }
  photo(img: Bitmap, x: number, top: number, w: number, h: number, radius: number) {
    const { ctx, k } = this;
    const { w: bw, h: bh } = bitmapSize(img);
    const c = coverBox(bw, bh, { x, top, w, h });
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x * k, top * k, w * k, h * k, Math.max(0, Math.min(radius, w / 2, h / 2)) * k);
    ctx.clip();
    ctx.drawImage(img, c.x * k, c.top * k, c.w * k, c.h * k);
    ctx.restore();
  }
}

export function renderPage(page: Page, pxPerPt: number): HTMLCanvasElement {
  const canvas = canvasOf(page.width * pxPerPt, page.height * pxPerPt);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  page.draw(new CanvasSurface(ctx, pxPerPt));
  return canvas;
}

// ---------- Uitvoer: PDF ----------

const jpegOf = (source: Bitmap, quality = 0.9) => {
  const w = "naturalWidth" in source ? source.naturalWidth : source.width;
  const h = "naturalHeight" in source ? source.naturalHeight : source.height;
  const c = canvasOf(w, h);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0);
  const b64 = c.toDataURL("image/jpeg", quality).split(",")[1];
  return { bytes: Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), width: c.width, height: c.height };
};

class PdfSurface implements Surface {
  private page: PdfPage;
  private doc: PdfDocument;
  private images: Map<Bitmap, PdfImage>;
  constructor(page: PdfPage, doc: PdfDocument, images: Map<Bitmap, PdfImage>) {
    this.page = page;
    this.doc = doc;
    this.images = images;
  }
  text(x: number, top: number, size: number, text: string, opts: TextOpts = {}) {
    this.page.text(x, top, size, text, { ...opts, color: opts.color ?? NAVY });
  }
  rect(x: number, top: number, w: number, h: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }) {
    this.page.rect(x, top, w, h, opts);
  }
  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, lineWidth = 1, dash: number[] = []) {
    this.page.line(x1, y1, x2, y2, stroke, lineWidth, dash);
  }
  circle(cx: number, cy: number, r: number, fill: Rgb, stroke?: Rgb) {
    this.page.circle(cx, cy, r, fill, stroke);
  }
  private pdfImageOf(img: Bitmap) {
    let pdfImage = this.images.get(img);
    if (!pdfImage) {
      const jpeg = jpegOf(img);
      pdfImage = this.doc.addImage(jpeg.bytes, jpeg.width, jpeg.height);
      this.images.set(img, pdfImage);
    }
    return pdfImage;
  }
  image(img: Bitmap, x: number, top: number, w: number, h: number) {
    this.page.image(this.pdfImageOf(img), x, top, w, h);
  }
  roundRect(x: number, top: number, w: number, h: number, radius: number, opts: ShapeOpts) {
    this.page.roundRect(x, top, w, h, radius, opts);
  }
  photo(img: Bitmap, x: number, top: number, w: number, h: number, radius: number) {
    const { w: bw, h: bh } = bitmapSize(img);
    const c = coverBox(bw, bh, { x, top, w, h });
    this.page.imageClipped(this.pdfImageOf(img), c.x, c.top, c.w, c.h, { x, top, w, h, radius });
  }
}

export type PdfKind = "flyer" | "dubbel" | "lijst";

// flyer = voorkant, adressenlijst en een detailpagina per wijk; dubbel = alleen voor- en achterkant (kaart voor, lijst
// achter); lijst = alleen de adressenlijst.
export function buildPdf(comp: Composition, kind: PdfKind): Uint8Array<ArrayBuffer> {
  const pages = kind === "flyer" ? [comp.front, ...comp.lists, ...comp.details] : kind === "dubbel" ? [comp.front, ...comp.lists] : comp.lists;
  const doc = new PdfDocument(`${comp.model.title} – ${kind === "lijst" ? "adressenlijst" : "flyer"}`);
  const images = new Map<Bitmap, PdfImage>();
  for (const page of pages) page.draw(new PdfSurface(doc.addPage({ width: page.width, height: page.height }), doc, images));
  return doc.build();
}

// Inschrijvingsflyer als PDF (één pagina).
export function registrationPdf(comp: RegistrationComposition): Uint8Array<ArrayBuffer> {
  const doc = new PdfDocument(`${comp.model.title} – inschrijvingsflyer`);
  comp.page.draw(new PdfSurface(doc.addPage({ width: comp.page.width, height: comp.page.height }), doc, new Map()));
  return doc.build();
}

// ---------- Downloaden ----------

export function save(data: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));

export type Download = "pdf-a4" | "pdf-a3" | "pdf-dubbel" | "png" | "lijst" | "detail";

// Welke downloads mag een ontwerp (datum niet bevestigd of jaar niet gepland) hebben? Alleen één A4-ontwerp-pdf met de
// rode ontwerpvermelding op elke pagina, om te bekijken of voor te leggen; geen drukklare bestanden.
export const allowedDownloads = (model: Pick<FlyerModel, "draft">): Download[] =>
  downloadAllowed(model) ? ["pdf-a4", "pdf-a3", "pdf-dubbel", "png", "lijst", "detail"] : ["pdf-a4"];

// Maakt het gevraagde bestand en bewaart het. Voor PNG en detailkaarten een hoge resolutie (300 dpi op A4).
export async function download(input: FlyerInput, kind: Download, tiles: boolean): Promise<string[]> {
  const base = fileBase(input.event.year);
  const draft = input.event.draft === true;
  if (!allowedDownloads({ draft }).includes(kind)) throw new Error("Een ontwerp kan alleen als ontwerp-pdf (A4) gedownload worden: de datum is nog niet bevestigd.");
  if (kind === "pdf-a4" || kind === "pdf-a3" || kind === "pdf-dubbel" || kind === "lijst") {
    const size = kind === "pdf-a3" ? "A3" : "A4";
    const comp = await compose(input, { size, pxPerPt: 3, tiles });
    const pdf = buildPdf(comp, kind === "pdf-dubbel" ? "dubbel" : kind === "lijst" ? "lijst" : "flyer");
    const name = kind === "lijst" ? "adressenlijst" : kind === "pdf-dubbel" ? "dubbelzijdig-a4" : size.toLowerCase();
    save(pdf, "application/pdf", `${base}${draft ? "-ONTWERP" : ""}-${name}.pdf`);
    return comp.warnings;
  }
  const comp = await compose(input, { size: "A4", pxPerPt: 300 / 72, tiles });
  if (kind === "png") {
    const blob = await toBlob(renderPage(comp.front, 300 / 72));
    if (blob) save(blob, "image/png", `${base}-flyer.png`);
  } else {
    // Zonder wijk met verkooplocaties op de kaart is er geen detailkaart: dat zeggen, in plaats van niets te doen.
    if (comp.detailMaps.length === 0)
      return [...comp.warnings, "Er is nog geen wijk met verkooplocaties op de kaart, dus ook nog geen detailkaart om te downloaden."];
    for (const map of comp.detailMaps) {
      const blob = await toBlob(map.canvas);
      if (blob) save(blob, "image/png", `${base}-detailkaart-${map.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`);
    }
  }
  return comp.warnings;
}

export async function downloadRegistrationFlyer(input: FlyerInput, kind: RegistrationDownload): Promise<void> {
  const model = buildModel(input);
  if (!allowedRegistrationDownloads(model).includes(kind))
    throw new Error(
      model.registrationEnded
        ? "Het inschrijven is voorbij: een inschrijvingsflyer heeft geen zin meer."
        : "Een ontwerp kan alleen als ontwerp-pdf (A4) of als ontwerpbeeld voor sociale media.",
    );
  const base = `${fileBase(input.event.year)}-inschrijven${model.draft ? "-ONTWERP" : ""}`;
  if (kind === "inschrijving-social") {
    const comp = await composeRegistration(input, "A4");
    const blob = await toBlob(renderPage(comp.social, SOCIAL_PX_PER_PT));
    if (blob) save(blob, "image/png", `${base}-sociale-media.png`);
    return;
  }
  if (kind === "inschrijving-png") {
    const comp = await composeRegistration(input, "A4");
    const blob = await toBlob(renderPage(comp.page, 300 / 72));
    if (blob) save(blob, "image/png", `${base}.png`);
    return;
  }
  const size = kind === "inschrijving-a3" ? "A3" : "A4";
  save(registrationPdf(await composeRegistration(input, size)), "application/pdf", `${base}-${size.toLowerCase()}.pdf`);
}

// ---------- Afdrukbare QR-code voor inschrijven ----------

// De QR-code naar de permanente inschrijflink (REGISTRATION_QR_URL), als SVG (vector, voor drukwerk) en PNG (voor mail of
// kantoorsoftware). Zuiver deel: de SVG-tekst; de PNG wordt in de browser getekend.
export function registrationQrSvg(): string {
  return qrSvg(qrDrawing(REGISTRATION_QR_URL));
}

async function registrationQrPng(px = 1200): Promise<Blob | null> {
  const q = qrDrawing(REGISTRATION_QR_URL);
  const canvas = canvasOf(px, px);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const cell = px / q.size;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = css(NAVY);
  // Hele pixels per module: scherpe randen zonder dubbele naden.
  for (const m of q.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const x0 = Math.round(Number(m[1]) * cell);
    const y0 = Math.round(Number(m[2]) * cell);
    ctx.fillRect(x0, y0, Math.round((Number(m[1]) + 1) * cell) - x0, Math.round((Number(m[2]) + 1) * cell) - y0);
  }
  return toBlob(canvas);
}

export async function downloadRegistrationQr(kind: "png" | "svg") {
  if (kind === "svg") return save(registrationQrSvg(), "image/svg+xml", "garageverkoop-inschrijven-qr.svg");
  const blob = await registrationQrPng();
  if (!blob) throw new Error("De QR-code kon niet getekend worden.");
  save(blob, "image/png", "garageverkoop-inschrijven-qr.png");
}

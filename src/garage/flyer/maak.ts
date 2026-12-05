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
import { PdfDocument, fit, wrap, type PdfImage, type PdfPage, type Rgb } from "../../route/pdf.ts";
import { qrDrawing, qrSvg } from "../../qr.ts";
import type { PublicMapLocation } from "../api.ts";
import {
  DRAFT_TEXT,
  MAP_ATTRIBUTION,
  MAP_URL,
  REGISTRATION_QR_URL,
  REGISTRATION_URL,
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
// Alles in punten (1/72 inch) vanaf linksboven, zoals PdfPage.
export interface Surface {
  text(x: number, top: number, size: number, text: string, opts?: TextOpts): void;
  rect(x: number, top: number, w: number, h: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }): void;
  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, lineWidth?: number, dash?: number[]): void;
  circle(cx: number, cy: number, r: number, fill: Rgb, stroke?: Rgb): void;
  image(img: Bitmap, x: number, top: number, w: number, h: number): void;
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
};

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

// ---------- Inschrijvingsflyer (besluit Gert 05-12-2026) ----------
// Tweede soort flyer uit dezelfde generator, voor wie wil verkopen: QR-code rechtstreeks naar het inschrijfformulier (de
// permanente link REGISTRATION_QR_URL), datum en uren zodra bevestigd, de logo's van de wijken, de inschrijvingsperiode en
// praktische informatie. Geen kaart en geen adressen. De bezoekersflyer (drawFront) verwijst alleen naar de kaart.

const LIGHT_YELLOW: Rgb = [253, 243, 200];

export const REGISTRATION_STEPS = [
  `Scan de QR-code of surf naar ${REGISTRATION_URL.replace(/^https?:\/\//, "")}.`,
  "Vul je naam, je e-mailadres en het adres waar je verkoopt in. Je wijk wordt automatisch bepaald.",
  "Je ziet meteen een bevestiging op het scherm. Daarna keurt je wijkvereniging je deelname goed.",
];

export function drawRegistration(s: Surface, model: FlyerModel, logos: Logo[], size: PageSize) {
  const k = size.width / 595;
  const W = size.width;
  const m = 40 * k;
  s.rect(0, 0, W, size.height, { fill: WHITE });
  draftBackground(s, model, size);
  // Kop: logo's van de wijken en de titel.
  const headH = 166 * k;
  s.rect(0, 0, W, headH, { fill: GREEN });
  s.rect(0, headH, W, 5 * k, { fill: YELLOW });
  const lw = 96 * k;
  const lh = 70 * k;
  const gap = 14 * k;
  let lx = (W - (logos.length * lw + Math.max(0, logos.length - 1) * gap)) / 2;
  for (const logo of logos) {
    logoBox(s, logo, lx, 22 * k, lw, lh, k);
    lx += lw + gap;
  }
  const titleLines = wrap(model.title, 24 * k, W - 2 * m, true).slice(0, 2);
  titleLines.forEach((line, i) => s.text(W / 2, (titleLines.length > 1 ? 122 : 132) * k + i * 26 * k, 24 * k, line, { bold: true, color: WHITE, align: "center" }));

  let y = headH + 40 * k;
  s.text(W / 2, y, 22 * k, "Schrijf je in als verkoper", { bold: true, color: GREEN, align: "center" });
  y += 28 * k;
  const when = [model.dateLine, model.hoursLine].filter(Boolean).join(" · ");
  s.text(W / 2, y, 14 * k, fit(when, 14 * k, W - 2 * m, true), { bold: true, color: NAVY, align: "center" });
  // Inschrijvingsperiode.
  y += 18 * k;
  const boxH = 50 * k;
  s.rect(m, y, W - 2 * m, boxH, { fill: LIGHT_YELLOW });
  s.text(W / 2, y + 15 * k, 8 * k, "INSCHRIJVEN", { bold: true, color: GREEN, align: "center" });
  const period = model.periodLine ? `Inschrijven kan ${model.periodLine}.` : "De inschrijvingsperiode wordt nog bekendgemaakt.";
  wrap(period, 10.5 * k, W - 2 * m - 20 * k, true)
    .slice(0, 2)
    .forEach((line, i) => s.text(W / 2, y + 30 * k + i * 13 * k, 10.5 * k, line, { bold: true, color: NAVY, align: "center" }));
  // QR-code naar het formulier.
  y += boxH + 16 * k;
  const qr = 196 * k;
  drawQr(s, (W - qr) / 2, y, qr, REGISTRATION_QR_URL);
  y += qr + 20 * k;
  s.text(W / 2, y, 13 * k, "Scan de code en schrijf je in", { bold: true, color: NAVY, align: "center" });
  y += 15 * k;
  s.text(W / 2, y, 9 * k, REGISTRATION_URL.replace(/^https?:\/\//, ""), { color: MUTED, align: "center" });
  // Zo werkt het.
  y += 30 * k;
  const bottom = size.height - 52 * k;
  s.text(m, y, 8.5 * k, "ZO WERKT HET", { bold: true, color: GREEN });
  y += 15 * k;
  REGISTRATION_STEPS.forEach((step, i) => {
    s.text(m, y, 9.5 * k, `${i + 1}.`, { bold: true, color: GREEN });
    y = paragraph(s, m + 16 * k, y, W - 2 * m - 16 * k, 9.5 * k, step, 12.5 * k, 2) + 3 * k;
  });
  // Praktisch: info voor verkopers (anders de praktische info), prijs en contact.
  const info = [...(model.sellerInfo.length ? model.sellerInfo : model.practical), ...(model.priceText ? [`Deelname: ${model.priceText}`] : [])];
  if (info.length && y < bottom - 30 * k) {
    y += 12 * k;
    s.text(m, y, 8.5 * k, "PRAKTISCH", { bold: true, color: GREEN });
    y += 15 * k;
    for (const text of info) {
      if (y > bottom - 14 * k) break;
      y = paragraph(s, m, y, W - 2 * m, 9 * k, text, 11.5 * k, Math.max(1, Math.floor((bottom - y) / (11.5 * k)))) + 4 * k;
    }
  }
  if (model.contact && y < bottom - 4 * k) paragraph(s, m, y + 2 * k, W - 2 * m, 8 * k, model.contact, 10 * k, 2, { color: MUTED });
  // Voettekst zonder kaartvermelding of versie van de adressen (er staan geen adressen op).
  draftBands(s, model, size);
  const fy = size.height - 30 * k;
  s.line(28 * k, fy, W - 28 * k, fy, LINE, 0.8);
  s.text(28 * k, fy + 14 * k, 6.8 * k, `${model.draft ? "ONTWERP · " : ""}Inschrijvingsflyer · gemaakt ${model.generated}`, { color: MUTED });
}

export type RegistrationDownload = "inschrijving-a4" | "inschrijving-a3" | "inschrijving-png";

// Een inschrijvingsflyer heeft geen zin meer als het inschrijven voorbij is; een ontwerp alleen als A4-ontwerp-pdf.
export const allowedRegistrationDownloads = (model: Pick<FlyerModel, "draft" | "registrationEnded">): RegistrationDownload[] =>
  model.registrationEnded ? [] : model.draft ? ["inschrijving-a4"] : ["inschrijving-a4", "inschrijving-a3", "inschrijving-png"];

export type RegistrationComposition = { model: FlyerModel; page: Page };

export async function composeRegistration(input: FlyerInput, size: "A4" | "A3" = "A4"): Promise<RegistrationComposition> {
  const model = buildModel(input);
  const logos = await logosOf(model);
  const s = SIZES[size];
  return { model, page: { id: "inschrijving", label: "Inschrijvingsflyer", width: s.width, height: s.height, draw: (surface) => drawRegistration(surface, model, logos, s) } };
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
  image(img: Bitmap, x: number, top: number, w: number, h: number) {
    let pdfImage = this.images.get(img);
    if (!pdfImage) {
      const jpeg = jpegOf(img);
      pdfImage = this.doc.addImage(jpeg.bytes, jpeg.width, jpeg.height);
      this.images.set(img, pdfImage);
    }
    this.page.image(pdfImage, x, top, w, h);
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
function registrationPdf(comp: RegistrationComposition): Uint8Array<ArrayBuffer> {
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
    throw new Error(model.registrationEnded ? "Het inschrijven is voorbij: een inschrijvingsflyer heeft geen zin meer." : "Een ontwerp kan alleen als ontwerp-pdf (A4).");
  const base = `${fileBase(input.event.year)}-inschrijven${model.draft ? "-ONTWERP" : ""}`;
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

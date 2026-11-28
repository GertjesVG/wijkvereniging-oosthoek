// Downloads van Beheer → Gereden routes, gemaakt in de browser uit de geladen metingen (niets extra op de server):
// GPX/GeoJSON (origineel of opgeschoond), KML, Excel, PNG, PDF en een zelfstandige HTML-kaart.
import { xlsx, type Sheet } from "../../../server/xlsx.ts";
import {
  clock,
  clockSec,
  day,
  distance,
  duration,
  LIMITS,
  piecesOf,
  REMOVE_LABELS,
  SESSION_KIND_LABELS,
  VISIT_LABELS,
  type Analysis,
  type StreetVisit,
  type TrackPoint,
} from "../../route/analyse";
import { toGeoJson, toGpx, toKml, type ExportTrack, type KmlPlace } from "../../route/formaten";
import { statRows } from "../../route/overzicht";
import { fit, PAGE, PdfDocument, wrap, type PdfPage, type Rgb } from "../../route/pdf";
import { departure, links, streets } from "../../gps/routeLagen";
import { ATTRIBUTION, COLORS, drawLegend, drawMap, legendItems, loadImage, LOGO_URL, type MapDrawing } from "./tekenen";

export type Report = {
  year: number;
  title: string; // "Sinterklaas in Oosthoek 2026"
  source: string; // "Opname GPS-telefoon" of de naam van een import
  points: TrackPoint[]; // alle metingen, ook van testsessies
  analysis: Analysis;
  visits: StreetVisit[];
};

const fileBase = (r: Report) => `sinterklaas-${r.year}-gereden-route`;
const pauseLabels = { middagpauze: "Middagpauze", stilstand: "Stilstand", onderbreking: "GPS-onderbreking", "tussen-sessies": "Tussen twee sessies" };

export function save(data: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const toFile = (p: TrackPoint) => ({ lat: p.lat, lon: p.lon, t: p.t, ele: p.alt });

function tracks(r: Report, cleaned: boolean): ExportTrack[] {
  if (cleaned) return [{ name: `${r.title} – opgeschoond`, segments: r.analysis.cleaned.pieces.map((p) => p.line.map(toFile)) }];
  // Origineel: per sessie (ook testsessies, met die vermelding), per segment, zoals opgenomen.
  return r.analysis.sessions.map((s) => {
    const mine = r.points.filter((p) => p.session === s.id).sort((a, b) => a.t - b.t);
    const segs = new Map<string, TrackPoint[]>();
    for (const p of mine) segs.set(p.segment, [...(segs.get(p.segment) ?? []), p]);
    return { name: `Sessie ${clock(s.start)}${s.effective === "rondrit" ? "" : ` (${SESSION_KIND_LABELS[s.effective].toLowerCase()})`}`, segments: [...segs.values()].map((seg) => seg.map(toFile)) };
  });
}

export function downloadGpx(r: Report, cleaned: boolean) {
  save(toGpx(tracks(r, cleaned), r.title), "application/gpx+xml", `${fileBase(r)}${cleaned ? "-opgeschoond" : ""}.gpx`);
}
export function downloadGeoJson(r: Report, cleaned: boolean) {
  save(toGeoJson(tracks(r, cleaned), r.title), "application/geo+json", `${fileBase(r)}${cleaned ? "-opgeschoond" : ""}.geojson`);
}

export function downloadKml(r: Report) {
  const s = r.analysis.stats;
  const places: KmlPlace[] = [];
  const first = r.analysis.included[0];
  const last = r.analysis.included[r.analysis.included.length - 1];
  if (first) places.push({ name: "Start", lat: first.lat, lon: first.lon, description: `Vertrek ${clock(first.t)}`, style: "start" });
  if (last) places.push({ name: "Einde", lat: last.lat, lon: last.lon, description: `Einde ${clock(last.t)}`, style: "einde" });
  for (const p of s.pauses)
    if (p.lat !== null && p.lon !== null && p.kind !== "stilstand")
      places.push({ name: pauseLabels[p.kind], lat: p.lat, lon: p.lon, description: `${clock(p.start)} – ${clock(p.end)} (${duration(p.end - p.start)}). ${p.note}`, style: "pauze" });
  for (const p of s.pauses)
    if (p.kind === "stilstand" && p.lat !== null && p.lon !== null && p.end - p.start >= 3 * 60_000)
      places.push({ name: `Stilstand ${duration(p.end - p.start)}`, lat: p.lat, lon: p.lon, description: `${clock(p.start)} – ${clock(p.end)} (afgeleid)`, style: "stilstand" });
  const kml = toKml({
    title: `${r.title} – werkelijk gereden route`,
    description: `${day(s.start)}. Afstand ${(s.distanceM / 1000).toFixed(2)} km (afgeleid), ${clock(s.start)} – ${clock(s.end)}. Bron: ${r.source}.`,
    tracks: [{ name: "Gereden route (opgeschoond)", segments: r.analysis.cleaned.pieces.map((p) => p.line.map(toFile)) }],
    planned: [
      ...streets.map((st, i) => ({ name: `${i + 1}. ${st.naam}`, lines: st.lijnen })),
      ...links.map((l) => ({ name: `Verbinding na ${l.na}`, lines: l.lijnen })),
      { name: `Aanloop vanaf ${departure.naam}`, lines: departure.lijnen },
    ],
    places,
  });
  save(kml, "application/vnd.google-earth.kml+xml", `${fileBase(r)}.kml`);
}

// ---------- Excel ----------

const minutes = (ms: number) => Math.round(ms / 6000) / 10;

export function excelSheets(r: Report): Sheet[] {
  const a = r.analysis;
  const s = a.stats;
  const removed = a.cleaned.removed;
  const kindOf = new Map(a.sessions.map((x) => [x.id, x]));
  const ordered = [...r.visits].filter((v) => v.arrival !== null).sort((x, y) => x.arrival! - y.arrival!);
  const segments = [...new Set(r.points.map((p) => `${p.session}|${p.segment}`))].map((key) => {
    const pts = r.points.filter((p) => `${p.session}|${p.segment}` === key).sort((x, y) => x.t - y.t);
    const lengthM = piecesOf(pts).reduce((m, piece) => m + piece.reduce((d, p, i) => (i ? d + distance(piece[i - 1], p) : 0), 0), 0);
    return { pts, lengthM };
  });
  return [
    {
      name: "Samenvatting",
      header: ["Onderdeel", "Waarde", "Soort", "Toelichting"],
      rows: [
        ["Evenement", r.title, "", ""],
        ["Datum", day(s.start), "gemeten", ""],
        ["Bron", r.source, "", ""],
        ...statRows(a).map((row) => [row.label, row.value, row.kind, row.note]),
        ["Afstand (km, getal)", Math.round(s.distanceM) / 1000, "afgeleid", ""],
        ["Opgeschoond: weggelaten punten", a.cleaned.removed.size, "afgeleid", Object.entries(a.cleaned.counts).map(([k, n]) => `${k}: ${n}`).join(", ")],
        ["Sessies niet meegeteld (testsessie of uitgesloten)", a.sessions.filter((x) => x.test).length, "", "Alleen sessies die de beheerder als werkelijke rondrit aanduidde (of de voorgestelde standaard: minstens 2 minuten en 10 punten) tellen mee."],
      ],
    },
    {
      name: "Gereden straten",
      header: ["Nr. gepland", "Straat", "Status", "Aankomst", "Laatst in straat", "Tijd in straat (min)", "Gevolgd deel van de straat (%)", "Metingen"],
      rows: r.visits.map((v) => [
        v.index + 1,
        v.naam,
        VISIT_LABELS[v.status],
        v.arrival === null ? "onbekend" : clock(v.arrival),
        v.leave === null ? "onbekend" : clock(v.leave),
        v.arrival === null ? null : minutes(v.inStreetMs),
        Math.round(v.coverage * 100),
        v.points,
      ]),
    },
    {
      name: "Aankomsttijden",
      header: ["Volgorde gereden", "Aankomst (afgeleid)", "Straat", "Nr. gepland"],
      rows: [
        ...ordered.map((v, i) => [i + 1, clock(v.arrival), v.naam, v.index + 1]),
        ...r.visits.filter((v) => v.arrival === null).map((v) => ["", "onbekend", v.naam, v.index + 1]),
      ],
    },
    {
      name: "Pauzes en stilstanden",
      header: ["Soort", "Begin", "Einde", "Duur (min)", "Gemeten of afgeleid", "Breedtegraad", "Lengtegraad", "Toelichting"],
      rows: s.pauses.map((p) => [pauseLabels[p.kind], clockSec(p.start), clockSec(p.end), minutes(p.end - p.start), p.measured ? "gemeten" : "afgeleid", p.lat, p.lon, p.note]),
    },
    {
      name: "Routesegmenten",
      header: ["Sessie (start)", "Segment (start)", "Eerste meting", "Laatste meting", "Duur (min)", "Punten", "Afstand origineel (km)", "Indeling"],
      rows: segments.map(({ pts, lengthM }) => [
        clockSec(Date.parse(pts[0].session)),
        clockSec(Date.parse(pts[0].segment)),
        clockSec(pts[0].t),
        clockSec(pts[pts.length - 1].t),
        minutes(pts[pts.length - 1].t - pts[0].t),
        pts.length,
        Math.round(lengthM) / 1000,
        SESSION_KIND_LABELS[kindOf.get(pts[0].session)!.effective],
      ]),
    },
    {
      name: "Oorspronkelijke GPS-metingen",
      header: ["Tijdstip (UTC)", "Tijd (Belgische tijd)", "Breedtegraad", "Lengtegraad", "Nauwkeurigheid (m)", "Snelheid (km/u)", "Richting (°)", "Hoogte (m)", "Sessie", "Segment", "Indeling sessie", "Opgeschoonde weergave"],
      rows: [...r.points]
        .sort((x, y) => x.t - y.t)
        .map((p) => [
          new Date(p.t).toISOString(),
          clockSec(p.t),
          p.lat,
          p.lon,
          p.acc,
          p.speed,
          p.course,
          p.alt,
          p.session,
          p.segment,
          SESSION_KIND_LABELS[kindOf.get(p.session)!.effective],
          kindOf.get(p.session)!.test ? "niet meegeteld" : removed.has(p) ? `weggelaten: ${REMOVE_LABELS[removed.get(p)!]}` : "behouden",
        ]),
    },
  ];
}

export function downloadExcel(r: Report) {
  save(xlsx(excelSheets(r)), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${fileBase(r)}.xlsx`);
}

// ---------- Afbeelding ----------

export const drawingOf = (r: Report, showPlanned = true): MapDrawing => {
  const inc = r.analysis.included;
  return {
    driven: r.analysis.cleaned.pieces.map((p) => p.line.map((q) => [q.lat, q.lon] as [number, number])),
    showPlanned,
    pauses: r.analysis.stats.pauses,
    start: inc.length ? [inc[0].lat, inc[0].lon] : null,
    end: inc.length ? [inc[inc.length - 1].lat, inc[inc.length - 1].lon] : null,
    visits: r.visits,
  };
};

async function fontsReady() {
  try {
    await document.fonts.ready;
  } catch {
    // Zonder webfont valt het canvas terug op Arial.
  }
}

// PNG van 3000 × 2100 px: kop met logo, titel en kerncijfers; de kaart met legende, schaal en bron.
export async function renderPng(r: Report, showPlanned: boolean) {
  await fontsReady();
  const u = 2.5;
  const W = 3000;
  const H = 2100;
  const head = 230;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = COLORS.planned;
  ctx.fillRect(0, 0, W, head);
  const logo = await loadImage(LOGO_URL);
  let tx = 60;
  if (logo) {
    const h = head - 50;
    const w = (logo.width / logo.height) * h;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(40, 25, w + 20, h, 14);
    ctx.fill();
    ctx.drawImage(logo, 50, 25, w, h);
    tx = 90 + w;
  }
  const s = r.analysis.stats;
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `700 ${30 * u}px "Cormorant Garamond", Georgia, serif`;
  ctx.fillText(`${r.title} – werkelijk gereden route`, tx, 100);
  ctx.font = `500 ${13 * u}px "DM Sans", Arial, sans-serif`;
  ctx.fillText(`${day(s.start)} · VZW Wijkvereniging Oosthoek`, tx, 150);
  ctx.font = `700 ${13 * u}px "DM Sans", Arial, sans-serif`;
  ctx.fillText(
    `${(s.distanceM / 1000).toLocaleString("nl-BE", { maximumFractionDigits: 2 })} km · ${clock(s.start)} – ${clock(s.end)} · ${duration(s.durationMs)}${s.pauseMs ? ` · middagpauze ${duration(s.pauseMs)}` : ""}`,
    tx,
    200,
  );
  const d = drawingOf(r, showPlanned);
  drawMap(ctx, { x: 0, y: head, w: W, h: H - head - 60 }, d, u);
  drawLegend(ctx, 40, head + 40, legendItems(d), u);
  ctx.fillStyle = "#f4efe5";
  ctx.fillRect(0, H - 60, W, 60);
  ctx.fillStyle = COLORS.navy;
  ctx.font = `500 ${11 * u}px "DM Sans", Arial, sans-serif`;
  ctx.fillText(`${ATTRIBUTION} · afstand en stilstand afgeleid, tijden gemeten`, 40, H - 22);
  return canvas;
}

export async function downloadPng(r: Report, showPlanned: boolean) {
  const canvas = await renderPng(r, showPlanned);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob) save(blob, "image/png", `${fileBase(r)}.png`);
}

// ---------- PDF ----------

const RED: Rgb = [168, 0, 43];
const NAVY: Rgb = [12, 41, 61];
const MUTED: Rgb = [82, 97, 106];
const LINE: Rgb = [228, 216, 195];

const jpegOf = (canvas: HTMLCanvasElement, quality = 0.9) => {
  const b64 = canvas.toDataURL("image/jpeg", quality).split(",")[1];
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

export async function buildPdf(r: Report, size: "A4" | "A3", showPlanned = true) {
  await fontsReady();
  const s = r.analysis.stats;
  const page = PAGE[size];
  const k = page.width / PAGE.A4.width; // schaal t.o.v. A4
  const doc = new PdfDocument(`${r.title} – werkelijk gereden route`);
  const margin = 28 * k;
  const headH = 58 * k;
  // Kaart: 3 px per punt (± 215 dpi) voor een scherpe afdruk.
  const mapW = page.width * 0.66 - margin;
  const mapH = page.height - headH - margin * 2 - 18 * k;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(mapW * 3), height: Math.round(mapH * 3) });
  const ctx = canvas.getContext("2d")!;
  const d = drawingOf(r, showPlanned);
  drawMap(ctx, { x: 0, y: 0, w: canvas.width, h: canvas.height }, d, canvas.width / 1100);
  const mapImg = doc.addImage(jpegOf(canvas), canvas.width, canvas.height);
  let logoImg: ReturnType<typeof doc.addImage> | null = null;
  const logo = await loadImage(LOGO_URL);
  if (logo) {
    const c = Object.assign(document.createElement("canvas"), { width: logo.width, height: logo.height });
    const lc = c.getContext("2d")!;
    lc.fillStyle = "#fff";
    lc.fillRect(0, 0, c.width, c.height);
    lc.drawImage(logo, 0, 0);
    logoImg = doc.addImage(jpegOf(c, 0.92), c.width, c.height);
  }
  const header = (p: PdfPage, subtitle: string) => {
    p.rect(0, 0, p.width, headH, { fill: RED });
    let x = margin;
    if (logoImg) {
      const h = headH - 12 * k;
      const w = (logoImg.width / logoImg.height) * h;
      p.rect(x - 3 * k, 6 * k, w + 6 * k, h, { fill: [255, 255, 255] });
      p.image(logoImg, x, 6 * k, w, h);
      x += w + 16 * k;
    }
    p.text(x, 26 * k, 17 * k, `${r.title} – werkelijk gereden route`, { bold: true, color: [255, 255, 255] });
    p.text(x, 45 * k, 9.5 * k, subtitle, { color: [255, 255, 255] });
    p.text(p.width - margin, 45 * k, 8 * k, "VZW Wijkvereniging Oosthoek", { color: [255, 255, 255], align: "right" });
  };
  const footer = (p: PdfPage, n: number, total: number) => {
    p.line(margin, p.height - 22 * k, p.width - margin, p.height - 22 * k, LINE, 0.8);
    p.text(margin, p.height - 11 * k, 7 * k, fit(`${ATTRIBUTION}. Gemaakt ${new Date().toLocaleString("nl-BE", { timeZone: "Europe/Brussels" })}.`, 7 * k, p.width - 120 * k), { color: MUTED });
    p.text(p.width - margin, p.height - 11 * k, 7 * k, `Pagina ${n} van ${total}`, { color: MUTED, align: "right" });
  };

  // Pagina 1: kaart, legende en kerncijfers.
  const p1 = doc.addPage(page);
  header(p1, `${day(s.start)} · bron: ${r.source}`);
  const top = headH + margin;
  p1.image(mapImg, margin, top, mapW, mapH);
  p1.rect(margin, top, mapW, mapH, { stroke: LINE, lineWidth: 0.8 });
  const cx = margin + mapW + 18 * k;
  const cw = page.width - cx - margin;
  let y = top + 4 * k;
  const heading = (p: PdfPage, x: number, text: string) => {
    p.text(x, y + 9 * k, 8 * k, text.toUpperCase(), { bold: true, color: RED });
    y += 17 * k;
  };
  heading(p1, cx, "Legende");
  for (const item of legendItems(d)) {
    const c = item.color.match(/\w\w/g)!.map((h) => parseInt(h, 16)) as Rgb;
    if (item.kind === "line") p1.line(cx, y - 3 * k, cx + 20 * k, y - 3 * k, c, 3.2 * k);
    else if (item.kind === "dash") p1.line(cx, y - 3 * k, cx + 20 * k, y - 3 * k, c, 1.5 * k, [1.5 * k, 3 * k]);
    else p1.circle(cx + 10 * k, y - 3 * k, item.kind === "badge" ? 5 * k : 3.5 * k, item.kind === "ring" ? [255, 255, 255] : c, item.kind === "ring" ? c : [255, 255, 255]);
    p1.text(cx + 28 * k, y, 7.5 * k, fit(item.label, 7.5 * k, cw - 28 * k));
    y += 12.5 * k;
  }
  y += 8 * k;
  heading(p1, cx, "Kerncijfers");
  for (const row of statRows(r.analysis)) {
    p1.text(cx, y, 7.5 * k, fit(row.label, 7.5 * k, cw * 0.48), { color: MUTED });
    p1.text(cx + cw * 0.5, y, 7.5 * k, fit(row.value, 7.5 * k, cw * 0.38), { bold: true });
    p1.text(cx + cw, y, 6 * k, row.kind, { color: row.kind === "gemeten" ? [31, 107, 58] : [122, 82, 0], align: "right" });
    y += 12 * k;
  }
  y += 6 * k;
  for (const line of wrap("Gemeten = rechtstreeks uit de GPS-metingen of het logboek. Afgeleid = berekend met vaste drempels; zie de toelichting in het Excel-bestand.", 6.5 * k, cw)) {
    p1.text(cx, y, 6.5 * k, line, { color: MUTED });
    y += 9 * k;
  }

  // Pagina 2: straten met aankomsttijden en de pauzes.
  const p2 = doc.addPage(page);
  header(p2, "Gereden straten, aankomsttijden en pauzes");
  const colW = (page.width - margin * 3) / 2;
  const row = 13 * k;
  let x0 = margin;
  y = headH + margin;
  heading(p2, x0, "Straten in geplande volgorde – aankomst (afgeleid uit de metingen)");
  const tableHead = (x: number) => {
    p2.rect(x, y - 9 * k, colW, row, { fill: [251, 246, 234] });
    p2.text(x + 4 * k, y, 7 * k, "Nr.", { bold: true });
    p2.text(x + 24 * k, y, 7 * k, "Straat", { bold: true });
    p2.text(x + colW * 0.55, y, 7 * k, "Aankomst", { bold: true });
    p2.text(x + colW * 0.7, y, 7 * k, "Status", { bold: true });
    y += row;
  };
  tableHead(x0);
  const bottom = page.height - 34 * k;
  const startY = y;
  for (const v of r.visits) {
    if (y > bottom) {
      x0 += colW + margin;
      y = startY - row;
      tableHead(x0);
    }
    p2.text(x0 + 4 * k, y, 7.5 * k, String(v.index + 1));
    p2.text(x0 + 24 * k, y, 7.5 * k, fit(v.naam, 7.5 * k, colW * 0.55 - 26 * k));
    p2.text(x0 + colW * 0.55, y, 7.5 * k, v.arrival === null ? "onbekend" : clock(v.arrival), { bold: v.arrival !== null });
    p2.text(x0 + colW * 0.7, y, 7 * k, fit(VISIT_LABELS[v.status], 7 * k, colW * 0.3), { color: MUTED });
    p2.line(x0, y + 3.5 * k, x0 + colW, y + 3.5 * k, LINE, 0.4);
    y += row;
  }
  // Pauzes in de rechterkolom (onder de straten als die al in twee kolommen staan).
  const px0 = x0 === margin ? margin * 2 + colW : x0;
  y = x0 === margin ? headH + margin : y + 10 * k;
  heading(p2, px0, "Pauzes, stilstand van 3 min of meer en onderbrekingen");
  const pauses = s.pauses.filter((p) => p.kind !== "stilstand" || p.end - p.start >= 3 * 60_000);
  if (!pauses.length) {
    p2.text(px0, y, 7.5 * k, "Geen pauzes of onderbrekingen.", { color: MUTED });
    y += row;
  }
  for (const p of pauses) {
    if (y > bottom) break;
    p2.text(px0, y, 7.5 * k, `${clock(p.start)} – ${clock(p.end)}`, { bold: true });
    p2.text(px0 + 70 * k, y, 7.5 * k, fit(`${pauseLabels[p.kind]} · ${duration(p.end - p.start)} · ${p.measured ? "gemeten" : "afgeleid"}`, 7.5 * k, colW - 70 * k));
    y += row;
  }
  y += 10 * k;
  if (y < bottom - 40 * k) {
    heading(p2, px0, "Werkwijze");
    for (const text of [
      `Aankomsttijd = eerste meting binnen ${LIMITS.streetMeters} m van de straat, alleen als de huifkar er minstens ${LIMITS.streetMinMs / 1000} s bleef en ${LIMITS.streetMinMeters} m van de straat volgde; anders "onbekend".`,
      "De oorspronkelijke GPS-metingen blijven onveranderd bewaard; de kaart toont de opgeschoonde weergave. Ontbrekende metingen worden nooit met een lijn verbonden.",
    ])
      for (const line of wrap(text, 7 * k, colW)) {
        if (y > bottom) break;
        p2.text(px0, y, 7 * k, line, { color: MUTED });
        y += 10 * k;
      }
  }
  footer(p1, 1, 2);
  footer(p2, 2, 2);
  return doc.build();
}

export async function downloadPdf(r: Report, size: "A4" | "A3", showPlanned: boolean) {
  save(await buildPdf(r, size, showPlanned), "application/pdf", `${fileBase(r)}-${size}.pdf`);
}

// ---------- Interactieve HTML ----------

// Leaflet 1.9.4 van unpkg, met de SRI-vingerafdrukken van de officiële bestanden (gelijk aan node_modules/leaflet).
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
const LEAFLET_JS_SRI = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_CSS_SRI = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function buildHtml(r: Report) {
  const s = r.analysis.stats;
  const data = {
    driven: r.analysis.cleaned.pieces.map((p) => p.line.map((q) => [q.lat, q.lon, q.t])),
    planned: streets.map((st, i) => ({ n: i + 1, naam: st.naam, lijnen: st.lijnen, label: st.label })),
    links: [...links.flatMap((l) => l.lijnen), ...departure.lijnen],
    pauses: s.pauses
      .filter((p) => p.lat !== null && (p.kind !== "stilstand" || p.end - p.start >= 3 * 60_000))
      .map((p) => ({ kind: pauseLabels[p.kind], lat: p.lat, lon: p.lon, text: `${clock(p.start)} – ${clock(p.end)} (${duration(p.end - p.start)}, ${p.measured ? "gemeten" : "afgeleid"})` })),
  };
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const rows = statRows(r.analysis)
    .map((row) => `<tr><th>${esc(row.label)}</th><td>${esc(row.value)}</td><td class="k">${row.kind}</td></tr>`)
    .join("");
  const visits = r.visits
    .map((v) => `<tr><td>${v.index + 1}</td><td>${esc(v.naam)}</td><td>${v.arrival === null ? "onbekend" : clock(v.arrival)}</td><td class="k">${esc(VISIT_LABELS[v.status])}</td></tr>`)
    .join("");
  const title = `${r.title} – werkelijk gereden route`;
  return `<!doctype html>
<html lang="nl-BE">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${LEAFLET_CSS}" integrity="${LEAFLET_CSS_SRI}" crossorigin="">
<style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#0c293d;background:#fffaf1}
header{background:#a8002b;color:#fff;padding:14px 18px}h1{margin:0;font:700 1.5rem Georgia,serif}header p{margin:4px 0 0}
.note{margin:12px 18px;padding:10px 12px;background:#fff0d6;border:1px solid #e4d8c3;border-radius:8px}
#kaart{height:70vh;min-height:360px;margin:0 18px;border:1px solid #e4d8c3;border-radius:10px}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px;padding:18px}
table{border-collapse:collapse;width:100%;background:#fff}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #e4d8c3}
.k{color:#52616a;font-size:.85em}h2{font:700 1.2rem Georgia,serif;margin:0 0 8px}
.nr{display:grid;place-items:center;width:22px;height:22px;border:2px solid #a8002b;border-radius:50%;background:#fff;color:#a8002b;font:700 11px system-ui}
.mk{display:grid;place-items:center;width:24px;height:24px;border:2px solid #fff;border-radius:50%;color:#fff;font:700 12px system-ui;box-shadow:0 1px 4px #0006}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin:8px 18px 0;font-size:.9em}.legend i{display:inline-block;width:26px;height:5px;border-radius:3px;vertical-align:middle;margin-right:6px}
</style>
</head>
<body>
<header><h1>${esc(title)}</h1><p>${esc(day(s.start))} · VZW Wijkvereniging Oosthoek · bron: ${esc(r.source)}</p></header>
<p class="note"><strong>Internet nodig voor de kaart.</strong> De route zelf zit in dit bestand; de kaartachtergrond (OpenStreetMap) en het kaartprogramma (Leaflet) worden bij het openen van het internet geladen. Er staan geen sleutels of wachtwoorden in dit bestand.</p>
<div class="legend"><span><i style="background:#1f8a3b"></i>Werkelijk gereden route</span><span><i style="background:#a8002b"></i>Geplande route</span><span>S = start · E = einde · P = middagpauze</span></div>
<div id="kaart" role="region" aria-label="Kaart met de gereden route"></div>
<div class="cols">
<section><h2>Kerncijfers</h2><table>${rows}</table></section>
<section><h2>Straten en aankomsttijden</h2><table><tr><th>Nr.</th><th>Straat</th><th>Aankomst</th><th>Status</th></tr>${visits}</table></section>
</div>
<script type="application/json" id="gegevens">${json}</script>
<script src="${LEAFLET_JS}" integrity="${LEAFLET_JS_SRI}" crossorigin=""></script>
<script>
(function(){
  if(!window.L){document.getElementById("kaart").textContent="De kaart kon niet laden (geen internet?). De cijfers hieronder blijven bruikbaar.";return;}
  var d=JSON.parse(document.getElementById("gegevens").textContent);
  var map=L.map("kaart");
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bijdragers'}).addTo(map);
  var gepland=L.layerGroup().addTo(map), gereden=L.layerGroup().addTo(map), extra=L.layerGroup().addTo(map);
  d.links.forEach(function(l){L.polyline(l,{color:"#0c293d",weight:3,opacity:.7,dashArray:"2 8"}).addTo(gepland);});
  d.planned.forEach(function(s){s.lijnen.forEach(function(l){L.polyline(l,{color:"#a8002b",weight:5,opacity:.85}).bindTooltip(s.n+". "+s.naam,{sticky:true}).addTo(gepland);});
    L.marker(s.label,{icon:L.divIcon({className:"",html:'<span class="nr">'+s.n+'</span>',iconSize:[22,22],iconAnchor:[11,11]}),title:s.n+". "+s.naam}).addTo(gepland);});
  var all=[];
  d.driven.forEach(function(p){var ll=p.map(function(q){return [q[0],q[1]];});all=all.concat(ll);
    L.polyline(ll,{color:"#0f5323",weight:8,opacity:.9}).addTo(gereden);L.polyline(ll,{color:"#1f8a3b",weight:5}).addTo(gereden);});
  function mk(at,txt,bg,title){return L.marker(at,{icon:L.divIcon({className:"",html:'<span class="mk" style="background:'+bg+'">'+txt+'</span>',iconSize:[24,24],iconAnchor:[12,12]}),title:title,zIndexOffset:1000});}
  if(all.length){mk(all[0],"S","#1f8a3b","Start").addTo(extra);mk(all[all.length-1],"E","#0c293d","Einde").addTo(extra);}
  d.pauses.forEach(function(p){mk([p.lat,p.lon],p.kind==="Middagpauze"?"P":"•",p.kind==="Middagpauze"?"#e07b00":"#6b7780",p.kind).bindPopup(p.kind+": "+p.text).addTo(extra);});
  L.control.layers(null,{"Geplande route (rood)":gepland,"Gereden route (groen)":gereden,"Start, einde en pauzes":extra}).addTo(map);
  map.fitBounds(all.length?L.latLngBounds(all):gepland.getLayers()[0].getBounds(),{padding:[20,20]});
})();
</script>
</body>
</html>
`;
}

export function downloadHtml(r: Report) {
  save(buildHtml(r), "text/html", `${fileBase(r)}-interactief.html`);
}

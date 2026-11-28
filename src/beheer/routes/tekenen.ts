// Routekaart als afbeelding (PNG-download en de kaart in de PDF), zelf getekend op een canvas uit de eigen gegevens:
// de straatligging van de geplande rondrit (route-kaart.json, © OpenStreetMap-bijdragers) en de gemeten route. Geen
// kaarttegels: zo is de afbeelding scherp op elke grootte en vraagt ze niets aan een tegelserver.
import { bearing, distance, distanceLL, type LatLon, type Pause, type StreetVisit } from "../../route/analyse";
import { departure, links, streets } from "../../gps/routeLagen";

export const COLORS = {
  driven: "#1f8a3b",
  drivenDark: "#0f5323",
  planned: "#a8002b",
  navy: "#0c293d",
  gold: "#dca341",
  pause: "#e07b00",
  stop: "#c99a2e",
  gap: "#6b7780",
  background: "#f6f1e6",
};

export type MapDrawing = {
  driven: LatLon[][]; // gemeten route (stukken, nooit verbonden)
  showPlanned: boolean;
  pauses: Pause[];
  start: LatLon | null;
  end: LatLon | null;
  visits: StreetVisit[] | null;
};

// Web-Mercator, genormaliseerd (0..1).
const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

// Tekent de kaart in het gegeven vak van een canvas (alles in pixels; `u` = schaal voor lijndiktes en tekst).
export function drawMap(ctx: CanvasRenderingContext2D, box: { x: number; y: number; w: number; h: number }, d: MapDrawing, u: number) {
  const all: LatLon[] = [...d.driven.flat()];
  if (d.showPlanned || !all.length) all.push(...streets.flatMap((s) => s.lijnen.flat()), ...departure.lijnen.flat(), departure.punt);
  const xs = all.map(([, lon]) => mx(lon));
  const ys = all.map(([lat]) => my(lat));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 40 * u;
  const scale = Math.min((box.w - 2 * pad) / Math.max(1e-9, maxX - minX), (box.h - 2 * pad) / Math.max(1e-9, maxY - minY));
  const ox = box.x + (box.w - (maxX - minX) * scale) / 2;
  const oy = box.y + (box.h - (maxY - minY) * scale) / 2;
  const px = ([lat, lon]: LatLon): [number, number] => [ox + (mx(lon) - minX) * scale, oy + (my(lat) - minY) * scale];

  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const stroke = (line: LatLon[], color: string, width: number, dash: number[] = []) => {
    if (line.length < 2) return;
    ctx.beginPath();
    line.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  if (d.showPlanned) {
    for (const l of [...links.flatMap((k) => k.lijnen), ...departure.lijnen]) stroke(l, COLORS.navy, 2.5 * u, [2 * u, 7 * u]);
    for (const s of streets) for (const l of s.lijnen) stroke(l, "#fff", 10 * u);
    for (const s of streets) for (const l of s.lijnen) stroke(l, COLORS.planned, 5 * u);
  }
  for (const l of d.driven) stroke(l, "#fff", 9 * u);
  for (const l of d.driven) stroke(l, COLORS.drivenDark, 7 * u);
  for (const l of d.driven) stroke(l, COLORS.driven, 4.5 * u);

  // Rijrichting: een pijl om de 140 px langs de gemeten route.
  for (const l of d.driven) {
    let since = 70 * u;
    for (let i = 1; i < l.length; i++) {
      const a = px(l[i - 1]);
      const b = px(l[i]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      since += len;
      if (since < 140 * u || len < 1) continue;
      since = 0;
      const angle = (bearing({ lat: l[i - 1][0], lon: l[i - 1][1] }, { lat: l[i][0], lon: l[i][1] }) * Math.PI) / 180;
      const [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, -7 * u);
      ctx.lineTo(5.5 * u, 5 * u);
      ctx.lineTo(0, 2.5 * u);
      ctx.lineTo(-5.5 * u, 5 * u);
      ctx.closePath();
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = COLORS.drivenDark;
      ctx.lineWidth = 1.5 * u;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  const dot = (p: LatLon, r: number, fill: string, line = "#fff", label = "", font = 11) => {
    const [x, y] = px(p);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2 * u;
    ctx.strokeStyle = line;
    ctx.stroke();
    if (label) {
      ctx.fillStyle = line === "#fff" ? "#fff" : fill;
      ctx.font = `700 ${font * u}px "DM Sans", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, y + 0.5 * u);
    }
  };
  const halo = (text: string, x: number, y: number, size: number, color: string, weight = 600) => {
    ctx.font = `${weight} ${size * u}px "DM Sans", Arial, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 4 * u;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };

  for (const p of d.pauses) {
    if (p.lat === null || p.lon === null) continue;
    if (p.kind === "middagpauze") dot([p.lat, p.lon], 11 * u, COLORS.pause, "#fff", "P", 12);
    else if (p.kind === "stilstand" && p.end - p.start >= 3 * 60_000) dot([p.lat, p.lon], 5 * u, COLORS.stop);
    else if (p.kind === "onderbreking") dot([p.lat, p.lon], 6 * u, "#fff", COLORS.gap);
  }

  // Straatnummers en -namen van de geplande volgorde.
  if (d.showPlanned)
    streets.forEach((s, i) => {
      const [x, y] = px(s.label);
      halo(s.naam, x + 13 * u, y, 11, COLORS.navy);
      dot(s.label, 10 * u, "#fff", COLORS.planned, String(i + 1), 10);
    });
  if (d.showPlanned) {
    const [x, y] = px(departure.punt);
    halo("Vertrek (gepland)", x + 10 * u, y + 16 * u, 10, COLORS.navy, 700);
    dot(departure.punt, 6 * u, COLORS.navy);
  }
  // Start en einde op dezelfde plaats (rondrit): één stip, anders zou de "E" de "S" verbergen.
  const together = d.start && d.end && distanceLL(d.start, d.end) < 40;
  if (together && d.start) {
    dot(d.start, 14 * u, COLORS.navy, "#fff", "S·E", 10);
    const [x, y] = px(d.start);
    halo("Start en einde", x + 17 * u, y - 14 * u, 12, COLORS.navy, 700);
  } else if (d.start) {
    dot(d.start, 13 * u, COLORS.driven, "#fff", "S", 13);
    const [x, y] = px(d.start);
    halo("Start", x + 16 * u, y - 14 * u, 12, COLORS.drivenDark, 700);
  }
  if (d.end && !together) {
    dot(d.end, 13 * u, COLORS.navy, "#fff", "E", 13);
    const [x, y] = px(d.end);
    halo("Einde", x + 16 * u, y + 14 * u, 12, COLORS.navy, 700);
  }

  // Noordpijl en schaal.
  ctx.save();
  ctx.translate(box.x + box.w - 34 * u, box.y + 40 * u);
  ctx.beginPath();
  ctx.moveTo(0, -18 * u);
  ctx.lineTo(9 * u, 10 * u);
  ctx.lineTo(0, 4 * u);
  ctx.lineTo(-9 * u, 10 * u);
  ctx.closePath();
  ctx.fillStyle = COLORS.navy;
  ctx.fill();
  ctx.font = `700 ${12 * u}px "DM Sans", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("N", 0, 26 * u);
  ctx.restore();
  const midLat = (all.reduce((s, p) => s + p[0], 0) / all.length) || 51;
  const metersPerPx = distance({ lat: midLat, lon: 0 }, { lat: midLat, lon: 1 }) / (scale / 360);
  const target = metersPerPx * 160 * u;
  const nice = [25, 50, 100, 200, 250, 500, 1000, 2000].reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best));
  const barPx = nice / metersPerPx;
  const bx = box.x + box.w - barPx - 24 * u;
  const by = box.y + box.h - 30 * u;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(bx - 8 * u, by - 20 * u, barPx + 16 * u, 30 * u);
  ctx.fillStyle = COLORS.navy;
  ctx.fillRect(bx, by, barPx, 4 * u);
  ctx.fillRect(bx, by - 5 * u, 2 * u, 9 * u);
  ctx.fillRect(bx + barPx - 2 * u, by - 5 * u, 2 * u, 9 * u);
  ctx.font = `600 ${11 * u}px "DM Sans", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, bx + barPx / 2, by - 7 * u);
  ctx.restore();
}

export type LegendItem = { label: string; kind: "line" | "dash" | "dot" | "ring" | "badge"; color: string; text?: string };

export const legendItems = (d: MapDrawing): LegendItem[] => [
  { label: "Werkelijk gereden route (gemeten)", kind: "line", color: COLORS.driven },
  ...(d.showPlanned
    ? [
        { label: "Geplande route met straatnummer", kind: "line", color: COLORS.planned } as LegendItem,
        { label: "Verbinding / aanloop (gepland)", kind: "dash", color: COLORS.navy } as LegendItem,
      ]
    : []),
  { label: "Start (S) en einde (E), gemeten", kind: "badge", color: COLORS.driven, text: "S" },
  { label: "Middagpauze (pauzeknop)", kind: "badge", color: COLORS.pause, text: "P" },
  { label: "Stilstand van 3 min of meer (afgeleid)", kind: "dot", color: COLORS.stop },
  { label: "GPS-onderbreking (geen lijn getekend)", kind: "ring", color: COLORS.gap },
];

export function drawLegend(ctx: CanvasRenderingContext2D, x: number, y: number, items: LegendItem[], u: number, title = "Legende") {
  const row = 22 * u;
  const width = 300 * u;
  const height = 34 * u + items.length * row;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.94)";
  ctx.strokeStyle = "#e4d8c3";
  ctx.lineWidth = 1.5 * u;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 8 * u);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.navy;
  ctx.font = `700 ${12 * u}px "DM Sans", Arial, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(title, x + 12 * u, y + 17 * u);
  items.forEach((it, i) => {
    const cy = y + 34 * u + i * row + row / 2 - 4 * u;
    const sx = x + 14 * u;
    ctx.lineCap = "round";
    if (it.kind === "line" || it.kind === "dash") {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = (it.kind === "line" ? 5 : 2.5) * u;
      ctx.setLineDash(it.kind === "dash" ? [2 * u, 6 * u] : []);
      ctx.beginPath();
      ctx.moveTo(sx, cy);
      ctx.lineTo(sx + 30 * u, cy);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.beginPath();
      ctx.arc(sx + 15 * u, cy, (it.kind === "badge" ? 9 : 6) * u, 0, Math.PI * 2);
      ctx.fillStyle = it.kind === "ring" ? "#fff" : it.color;
      ctx.fill();
      ctx.strokeStyle = it.kind === "ring" ? it.color : "#fff";
      ctx.lineWidth = 2 * u;
      ctx.stroke();
      if (it.text) {
        ctx.fillStyle = "#fff";
        ctx.font = `700 ${10 * u}px "DM Sans", Arial, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(it.text, sx + 15 * u, cy + 0.5 * u);
        ctx.textAlign = "left";
      }
    }
    ctx.fillStyle = COLORS.navy;
    ctx.font = `500 ${11.5 * u}px "DM Sans", Arial, sans-serif`;
    ctx.fillText(it.label, sx + 42 * u, cy);
  });
  ctx.restore();
  return height;
}

export const ATTRIBUTION = "Straatligging © OpenStreetMap-bijdragers (ODbL) · GPS-metingen Wijkvereniging Oosthoek";

export async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// Logo van de vereniging (zelfde bestand als op de website); ontbreekt het, dan gewoon zonder logo.
export const LOGO_URL = "/sinterklaas/assets/oosthoek-logo-2026.webp";

// Beheer → Gereden routes: interactieve kaart met de werkelijk gereden route (groen), de geplande route (rood), klikbare
// meetpunten, rijrichting, pauzes en onderbrekingen, en het afspelen van de rit met een tijdlijn.
// Losse stukken (pauze, onderbreking, nieuwe sessie) worden nooit met een lijn verbonden.
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Maximize2, Minimize2, Pause as PauseIcon, Play, RotateCcw } from "lucide-react";
import {
  bearing,
  clockSec,
  day,
  distance,
  duration,
  piecesOf,
  REMOVE_LABELS,
  speedAt,
  type Analysis,
  type StreetVisit,
  type TrackPoint,
} from "../../route/analyse";
import { statRows } from "../../route/overzicht";
import { addRoute, routeBounds, streets } from "../../gps/routeLagen";
import { osmTiles } from "../kaart";
import { COLORS } from "./tekenen";

export type ImportLayer = { id: number; name: string; segments: [number, number][][] };
export const SPEEDS = [1, 5, 10, 25, 50, 100];

// Luchtfoto's van Digitaal Vlaanderen (WMTS, kosteloos, zonder sleutel; Modellicentie Gratis Hergebruik).
const AERIAL =
  "https://geo.api.vlaanderen.be/OMWRGBMRVL/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=omwrgbmrvl&STYLE=&FORMAT=image/png&TILEMATRIXSET=GoogleMapsVL&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";
const AERIAL_ATTRIBUTION =
  'Luchtfoto © <a href="https://www.vlaanderen.be/digitaal-vlaanderen">Digitaal Vlaanderen</a> (Modellicentie Gratis Hergebruik)';

type LayerKey = "gereden" | "gepland" | "punten" | "pijlen" | "pauzes" | "namen" | "test" | "imports";
const LAYER_LABELS: Record<LayerKey, string> = {
  gereden: "Gereden route (groen)",
  gepland: "Geplande route (rood)",
  punten: "Meetpunten (klikbaar)",
  pijlen: "Rijrichting",
  pauzes: "Pauzes en onderbrekingen",
  namen: "Straatnamen",
  test: "Niet meegeteld (test/uitgesloten)",
  imports: "Geïmporteerde routes",
};

const latLngOf = (p: TrackPoint): [number, number] => [p.lat, p.lon];

// Huifkar (eigen tekening): huif, bak en twee wielen.
const WAGON = `<svg viewBox="0 0 40 32" width="40" height="32" aria-hidden="true"><path d="M7 17V9c0-4 6-7 13-7s13 3 13 7v8z" fill="#fffaf1" stroke="#0c293d" stroke-width="2"/><path d="M13 4v13M20 2v15M27 4v13" stroke="#dca341" stroke-width="1.6"/><rect x="4" y="16" width="32" height="7" rx="2" fill="#a8002b" stroke="#0c293d" stroke-width="2"/><circle cx="11" cy="26" r="4.5" fill="#fff" stroke="#0c293d" stroke-width="2.2"/><circle cx="29" cy="26" r="4.5" fill="#fff" stroke="#0c293d" stroke-width="2.2"/></svg>`;
const wagonIcon = (idle: boolean) =>
  L.divIcon({ className: `route-wagon${idle ? " is-idle" : ""}`, html: WAGON, iconSize: [40, 32], iconAnchor: [20, 28] });

const arrowIcon = (deg: number) =>
  L.divIcon({
    className: "route-arrow",
    html: `<svg viewBox="0 0 16 16" width="16" height="16" style="transform:rotate(${deg.toFixed(0)}deg)"><path d="M8 1l6 13-6-3.5L2 14z" fill="#fff" stroke="${COLORS.drivenDark}" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
const badge = (text: string, kind: string) =>
  L.divIcon({ className: `route-badge is-${kind}`, html: `<span>${text}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });

function popup(rows: [string, string][], title: string) {
  const root = document.createElement("div");
  root.className = "route-popup";
  const h = document.createElement("strong");
  h.textContent = title;
  root.append(h);
  const dl = document.createElement("dl");
  for (const [k, v] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  }
  root.append(dl);
  return root;
}

type Position = { at: [number, number]; state: "rijdt" | "stilstand" | "pauze" | "onderbreking" | "voor" | "na"; label: string };

// Waar was de huifkar op tijdstip t (afgespeeld op de opgeschoonde lijn)? Buiten een stuk: de laatst gemeten plaats.
function positionAt(lines: TrackPoint[][], analysis: Analysis, t: number): Position | null {
  if (!lines.length) return null;
  const first = lines[0][0];
  const lastLine = lines[lines.length - 1];
  const last = lastLine[lastLine.length - 1];
  if (t <= first.t) return { at: latLngOf(first), state: "voor", label: "Nog niet vertrokken" };
  if (t >= last.t) return { at: latLngOf(last), state: "na", label: "Aangekomen (einde van de opname)" };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const a = line[0];
    const b = line[line.length - 1];
    if (t < a.t) {
      const prev = lines[i - 1];
      const at = latLngOf(prev[prev.length - 1]);
      const pause = analysis.stats.pauses.find((p) => p.kind !== "stilstand" && p.start <= t && p.end >= t);
      if (pause?.kind === "middagpauze") return { at, state: "pauze", label: "Middagpauze (GPS gepauzeerd)" };
      if (pause?.kind === "tussen-sessies") return { at, state: "pauze", label: "Live GPS gestopt (tussen twee sessies)" };
      return { at, state: "onderbreking", label: "GPS-onderbreking: geen metingen" };
    }
    if (t <= b.t) {
      let lo = 0;
      let hi = line.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (line[mid].t <= t) lo = mid;
        else hi = mid;
      }
      const p = line[lo];
      const q = line[hi];
      const f = q.t === p.t ? 0 : (t - p.t) / (q.t - p.t);
      const at: [number, number] = [p.lat + (q.lat - p.lat) * f, p.lon + (q.lon - p.lon) * f];
      const stop = analysis.cleaned.pieces[i]?.stops.find((s) => s.start <= t && s.end >= t);
      return stop ? { at, state: "stilstand", label: `Stilstand (${duration(stop.end - stop.start)})` } : { at, state: "rijdt", label: "Rijdt" };
    }
  }
  return { at: latLngOf(last), state: "na", label: "Aangekomen" };
}

// Afgelegd traject tot tijdstip t.
function travelled(lines: TrackPoint[][], t: number): [number, number][][] {
  const out: [number, number][][] = [];
  for (const line of lines) {
    if (line[0].t > t) break;
    if (line[line.length - 1].t <= t) {
      out.push(line.map(latLngOf));
      continue;
    }
    const part: [number, number][] = [];
    for (let i = 0; i < line.length; i++) {
      if (line[i].t <= t) part.push(latLngOf(line[i]));
      else {
        const p = line[i - 1];
        const q = line[i];
        const f = (t - p.t) / (q.t - p.t);
        part.push([p.lat + (q.lat - p.lat) * f, p.lon + (q.lon - p.lon) * f]);
        break;
      }
    }
    out.push(part);
  }
  return out;
}

export default function RouteViewer({
  points,
  analysis,
  visits,
  imports,
  seek,
}: {
  points: TrackPoint[];
  analysis: Analysis;
  visits: StreetVisit[];
  imports: ImportLayer[];
  seek: { t: number; n: number } | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const groups = useRef<Partial<Record<LayerKey, L.Layer>>>({});
  const play = useRef<{ marker: L.Marker; done: L.Polyline } | null>(null);
  const [show, setShow] = useState<Record<LayerKey, boolean>>({
    gereden: true,
    gepland: true,
    punten: true,
    pijlen: true,
    pauzes: true,
    namen: false,
    test: false,
    imports: true,
  });
  const [view, setView] = useState<"opgeschoond" | "origineel">("opgeschoond");
  const [full, setFull] = useState(false);
  const [time, setTime] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(25);
  const timeRef = useRef<number | null>(null);
  timeRef.current = time;

  const lines = useMemo(() => analysis.cleaned.pieces.map((p) => p.line).filter((l) => l.length > 0), [analysis]);
  const start = analysis.stats.start;
  const end = analysis.stats.end;
  const testPoints = useMemo(() => {
    const tests = new Set(analysis.sessions.filter((s) => s.test).map((s) => s.id));
    return points.filter((p) => tests.has(p.session));
  }, [points, analysis]);

  // Kaart één keer opbouwen: stratenkaart of luchtfoto, schaal, geplande route.
  useEffect(() => {
    const created = L.map(box.current!, { zoomSnap: 0.5, scrollWheelZoom: true, preferCanvas: false });
    const streetsLayer = osmTiles().addTo(created);
    const aerial = L.tileLayer(AERIAL, { maxZoom: 19, maxNativeZoom: 19, attribution: AERIAL_ATTRIBUTION });
    L.control.layers({ Stratenkaart: streetsLayer, "Luchtfoto (Vlaanderen)": aerial }, undefined, { position: "topright" }).addTo(created);
    L.control.scale({ imperial: false }).addTo(created);
    // Meetpunten in een eigen laag boven de lijnen, zodat ze altijd zichtbaar en klikbaar zijn.
    created.createPane("route-punten").style.zIndex = "450";
    groups.current.gepland = addRoute(created).layer;
    created.fitBounds(routeBounds, { padding: [20, 20] });
    map.current = created;
    return () => {
      created.remove();
      map.current = null;
      groups.current = {};
      play.current = null;
    };
  }, []);

  // Lagen met de metingen: opnieuw bij een ander jaar, andere sessiekeuze of andere weergave.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const key of ["gereden", "punten", "pijlen", "pauzes", "namen", "test"] as LayerKey[]) {
      groups.current[key]?.remove();
      delete groups.current[key];
    }
    const renderer = L.canvas({ padding: 0.3, pane: "route-punten" });
    const shown = view === "opgeschoond" ? lines : piecesOf(analysis.included);

    const driven = L.layerGroup();
    for (const l of shown) {
      const ll = l.map(latLngOf);
      L.polyline(ll, { color: "#fff", weight: 10, opacity: 0.85, interactive: false, className: "route-driven" }).addTo(driven);
      L.polyline(ll, { color: COLORS.drivenDark, weight: 7, opacity: 0.9, interactive: false, className: "route-driven" }).addTo(driven);
      L.polyline(ll, { color: COLORS.driven, weight: 4.5, opacity: 1, interactive: false, className: "route-driven" }).addTo(driven);
    }
    const inc = analysis.included;
    if (inc.length) {
      L.marker(latLngOf(inc[0]), { icon: badge("S", "start"), title: `Start ${clockSec(inc[0].t)}`, zIndexOffset: 900 })
        .bindPopup(popup([["Tijd", clockSec(inc[0].t)], ["Datum", day(inc[0].t)], ["Soort", "gemeten (tijdstip van de eerste meting)"]], "Start van de rondrit (eerste meting)"))
        .addTo(driven);
      const last = inc[inc.length - 1];
      L.marker(latLngOf(last), { icon: badge("E", "einde"), title: `Einde ${clockSec(last.t)}`, zIndexOffset: 900 })
        .bindPopup(popup([["Tijd", clockSec(last.t)], ["Datum", day(last.t)], ["Soort", "gemeten (tijdstip van de laatste meting)"]], "Einde van de rondrit (laatste meting)"))
        .addTo(driven);
    }
    groups.current.gereden = driven;

    // Rijrichting: een pijl om de 150 m.
    const arrows = L.layerGroup();
    for (const l of shown) {
      let since = 75;
      for (let i = 1; i < l.length; i++) {
        since += distance(l[i - 1], l[i]);
        if (since < 150) continue;
        since = 0;
        const mid: [number, number] = [(l[i - 1].lat + l[i].lat) / 2, (l[i - 1].lon + l[i].lon) / 2];
        L.marker(mid, { icon: arrowIcon(bearing(l[i - 1], l[i])), interactive: false, keyboard: false }).addTo(arrows);
      }
    }
    groups.current.pijlen = arrows;

    // Meetpunten: alle punten van de rondrit, klikbaar. In de opgeschoonde weergave grijs als ze weggelaten zijn.
    const dots = L.layerGroup();
    const removed = analysis.cleaned.removed;
    inc.forEach((p, i) => {
      const reason = removed.get(p);
      const faded = view === "opgeschoond" && reason;
      L.circleMarker(latLngOf(p), {
        renderer,
        radius: faded ? 2.5 : 3.2,
        weight: 1,
        color: faded ? "#8a949b" : COLORS.navy,
        fillColor: faded ? "#c9cfd3" : "#fff",
        fillOpacity: 1,
      })
        .on("click", (e) => {
          const s = speedAt(inc, i);
          L.popup()
            .setLatLng(e.latlng)
            .setContent(
              popup(
                [
                  ["Datum", day(p.t)],
                  ["Tijd", clockSec(p.t)],
                  ["Snelheid", s.kmh === null ? "onbekend" : `${s.kmh.toFixed(1)} km/u (${s.measured ? "gemeten" : "afgeleid"})`],
                  ["Nauwkeurigheid", p.acc === null ? "onbekend" : `± ${p.acc} m`],
                  ["Hoogte", p.alt === null ? "onbekend" : `${p.alt} m`],
                  ["Coördinaten", `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`],
                  ["Opgeschoond", reason ? `weggelaten: ${REMOVE_LABELS[reason]}` : "behouden"],
                ],
                `GPS-meting ${i + 1} van ${inc.length}`,
              ),
            )
            .openOn(m);
        })
        .addTo(dots);
    });
    groups.current.punten = dots;

    const pauses = L.layerGroup();
    for (const p of analysis.stats.pauses) {
      if (p.lat === null || p.lon === null) continue;
      const rows: [string, string][] = [
        ["Van", clockSec(p.start)],
        ["Tot", clockSec(p.end)],
        ["Duur", duration(p.end - p.start)],
        ["Soort", p.measured ? "gemeten" : "afgeleid"],
        ["Toelichting", p.note],
      ];
      const title = { middagpauze: "Middagpauze", stilstand: "Stilstand", onderbreking: "GPS-onderbreking", "tussen-sessies": "Live GPS gestopt" }[p.kind];
      const marker =
        p.kind === "middagpauze"
          ? L.marker([p.lat, p.lon], { icon: badge("P", "pauze"), title, zIndexOffset: 800 })
          : p.kind === "stilstand"
            ? L.circleMarker([p.lat, p.lon], { renderer, radius: p.end - p.start >= 180_000 ? 7 : 5, color: "#fff", weight: 2, fillColor: COLORS.stop, fillOpacity: 1 })
            : L.marker([p.lat, p.lon], { icon: badge("!", "onderbreking"), title, zIndexOffset: 800 });
      marker.bindPopup(popup(rows, title)).addTo(pauses);
    }
    groups.current.pauzes = pauses;

    const names = L.layerGroup();
    streets.forEach((s, i) =>
      L.tooltip({ permanent: true, direction: "right", offset: [12, 0], className: "route-name" })
        .setLatLng(s.label)
        .setContent(`${i + 1}. ${s.naam.replace(/[<>&]/g, "")}`)
        .addTo(names),
    );
    groups.current.namen = names;

    const test = L.layerGroup();
    for (const l of piecesOf(testPoints)) {
      L.polyline(l.map(latLngOf), { color: "#6b7780", weight: 3, dashArray: "4 6", interactive: false }).addTo(test);
      for (const p of l)
        L.circleMarker(latLngOf(p), { renderer, radius: 4, color: "#6b7780", fillColor: "#fff", fillOpacity: 1, weight: 1.5 })
          .bindPopup(popup([["Tijd", clockSec(p.t)], ["Nauwkeurigheid", p.acc === null ? "onbekend" : `± ${p.acc} m`]], "Meting van een sessie die niet meetelt (testsessie of uitgesloten)"))
          .addTo(test);
    }
    groups.current.test = test;

    const fit = shown.flat();
    if (fit.length) m.fitBounds(L.latLngBounds(fit.map(latLngOf)), { padding: [24, 24] });
  }, [analysis, lines, view, testPoints]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    groups.current.imports?.remove();
    const layer = L.layerGroup();
    for (const imp of imports)
      for (const seg of imp.segments)
        L.polyline(seg, { color: "#2a6fdb", weight: 4, opacity: 0.85 }).bindTooltip(`Import: ${imp.name.replace(/[<>&]/g, "")}`, { sticky: true }).addTo(layer);
    groups.current.imports = layer;
  }, [imports]);

  // Lagen tonen of verbergen (ook na het opnieuw opbouwen hierboven).
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    (Object.keys(LAYER_LABELS) as LayerKey[]).forEach((key) => {
      const layer = groups.current[key];
      if (!layer) return;
      if (show[key] && !m.hasLayer(layer)) layer.addTo(m);
      if (!show[key] && m.hasLayer(layer)) layer.remove();
    });
  });

  // Afspelen: de huifkar en het afgelegde traject.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (time === null || !lines.length) {
      play.current?.marker.remove();
      play.current?.done.remove();
      play.current = null;
      box.current?.classList.remove("is-playing");
      return;
    }
    const pos = positionAt(lines, analysis, time);
    if (!pos) return;
    if (!play.current)
      play.current = {
        done: L.polyline([], { color: COLORS.driven, weight: 7, opacity: 1, interactive: false }).addTo(m),
        marker: L.marker(pos.at, { icon: wagonIcon(pos.state !== "rijdt"), zIndexOffset: 2000, keyboard: false, interactive: false }).addTo(m),
      };
    box.current?.classList.add("is-playing");
    play.current.done.setLatLngs(travelled(lines, time));
    play.current.marker.setLatLng(pos.at).setIcon(wagonIcon(pos.state !== "rijdt"));
    if (playing && !m.getBounds().pad(-0.2).contains(pos.at)) m.panTo(pos.at, { animate: false });
  }, [time, lines, analysis, playing]);

  useEffect(() => {
    if (!playing || start === null || end === null) return;
    let frame = 0;
    let last = performance.now();
    let shown = last;
    let current = timeRef.current ?? start;
    if (current >= end) current = start;
    const tick = (now: number) => {
      current = Math.min(end, current + (now - last) * speed);
      last = now;
      if (now - shown > 80 || current >= end) {
        shown = now;
        setTime(current);
      }
      if (current >= end) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, start, end]);

  // Sprong vanuit de tabel met aankomsttijden.
  useEffect(() => {
    if (!seek) return;
    setPlaying(false);
    setTime(seek.t);
    const pos = positionAt(lines, analysis, seek.t);
    if (pos) map.current?.setView(pos.at, Math.max(map.current.getZoom(), 17));
    wrap.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [seek]);

  // Volledig scherm: de browserfunctie als die er is, anders een vaste laag over het hele scherm (bv. iPhone).
  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement && full) setFull(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [full]);
  useEffect(() => {
    const t = setTimeout(() => map.current?.invalidateSize(), 150);
    document.body.classList.toggle("route-fullscreen-open", full);
    return () => clearTimeout(t);
  }, [full]);
  const toggleFull = () => {
    if (full) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      setFull(false);
    } else {
      setFull(true);
      void wrap.current?.requestFullscreen?.().catch(() => undefined);
    }
  };

  const pos = time !== null ? positionAt(lines, analysis, time) : null;
  const reached = time !== null ? [...visits].filter((v) => v.arrival !== null && v.arrival <= time).sort((a, b) => b.arrival! - a.arrival!)[0] : undefined;
  const summary = useMemo(() => statRows(analysis).filter((r) => ["afstand", "vertrek", "einde", "verplaatsing", "middagpauze"].includes(r.key)), [analysis]);
  const canPlay = start !== null && end !== null && end > start && analysis.stats.timed;

  return (
    <div ref={wrap} className={`route-viewer${full ? " is-full" : ""}`}>
      <div className="route-toolbar">
        <fieldset className="route-toggles">
          <legend className="sr-only">Lagen</legend>
          {(Object.keys(LAYER_LABELS) as LayerKey[])
            .filter((k) => (k === "test" ? testPoints.length > 0 : k === "imports" ? imports.length > 0 : true))
            .map((key) => (
              <label key={key} className={`route-chip is-${key}`}>
                <input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} />
                {LAYER_LABELS[key]}
              </label>
            ))}
        </fieldset>
        <div className="route-view-pick" role="radiogroup" aria-label="Weergave van de gereden route">
          {(["opgeschoond", "origineel"] as const).map((v) => (
            <button key={v} type="button" className="btn btn-small btn-quiet" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === "opgeschoond" ? "Opgeschoond" : "Origineel"}
            </button>
          ))}
          <button type="button" className="btn btn-small btn-quiet" onClick={toggleFull}>
            {full ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            {full ? "Sluit volledig scherm" : "Volledig scherm"}
          </button>
        </div>
      </div>
      <div ref={box} className="route-map" role="region" aria-label="Kaart met de werkelijk gereden route" />
      <ul className="route-summary" aria-label="Kerncijfers van de rondrit">
        {summary.map((r) => (
          <li key={r.key} title={r.note}>
            <span>{r.label}</span> <strong>{r.value}</strong> <span className={`route-kind is-${r.kind}`}>{r.kind}</span>
          </li>
        ))}
        <li className="muted small">Gemeten = rechtstreeks uit de GPS-punten of het logboek; afgeleid = berekend met regels (afstand, stilstand, opschonen).</li>
      </ul>
      {canPlay && (
        <div className="route-player">
          <div className="route-player-buttons">
            <button
              type="button"
              className="btn btn-small btn-primary"
              onClick={() => {
                if (time === null || time >= end!) setTime(start);
                setPlaying(!playing);
              }}
            >
              {playing ? <PauseIcon size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
              {playing ? "Pauzeren" : "Afspelen"}
            </button>
            <button
              type="button"
              className="btn btn-small btn-quiet"
              disabled={time === null}
              onClick={() => {
                setPlaying(false);
                setTime(null);
              }}
            >
              <RotateCcw size={15} aria-hidden="true" /> Hele route
            </button>
            <div className="route-speeds" role="group" aria-label="Afspeelsnelheid">
              {SPEEDS.map((s) => (
                <button key={s} type="button" className="btn btn-small btn-quiet" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                  {s}×
                </button>
              ))}
            </div>
          </div>
          <input
            type="range"
            className="route-timeline"
            min={start!}
            max={end!}
            step={1000}
            value={time ?? start!}
            aria-label="Tijdlijn van de rondrit"
            aria-valuetext={clockSec(time ?? start)}
            onChange={(e) => {
              setTime(Number(e.target.value));
            }}
          />
          <p className="route-now" aria-live="off">
            <strong>{time === null ? "Hele route" : clockSec(time)}</strong>
            {pos && <span className={`route-state is-${pos.state}`}>{pos.label}</span>}
            {reached && (
              <span className="muted">
                Laatst bereikte straat: {reached.index + 1}. {reached.naam} ({clockSec(reached.arrival)})
              </span>
            )}
            {time === null && <span className="muted">{day(start)} · druk op Afspelen of versleep de tijdlijn</span>}
          </p>
        </div>
      )}
    </div>
  );
}

// Routeconcept voor een evenementjaar bewerken: punten verslepen, toevoegen en verwijderen, uitstulpingen wegknippen,
// straten overslaan, toevoegen en herschikken, ontmoetings- en pauzeplaatsen, verwachte tijden. Bewaren als concept;
// publiceren pas na bevestiging (dan gebruikt de publieke routekaart van dat jaar dit plan).
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Save, Scissors, Trash2, Undo2, Upload } from "lucide-react";
import type { AdminPlan, PlanPlace, RoutePlan } from "../../route/plan";
import { addRoute, numberIcon, RED } from "../../gps/routeLagen";
import { osmTiles } from "../kaart";
import { describeError } from "../client";
import { ErrorNote, formatDateTime } from "../ui";
import { routesApi } from "./api";
import { COLORS } from "./tekenen";

type Mode = "kiezen" | "toevoegen" | "knippen" | "ontmoeting" | "pauze" | "label";
const MODE_HINTS: Record<Mode, string> = {
  kiezen: "Versleep een punt om het te verplaatsen; klik een punt aan om het te kiezen.",
  toevoegen: "Klik op of vlak naast de lijn om er een punt in te voegen; elders komt het punt achteraan het gekozen lijnstuk.",
  knippen: "Klik het eerste en daarna het laatste punt van de uitstulping: alles daartussen verdwijnt.",
  ontmoeting: "Klik op de kaart waar de kinderen kunnen samenkomen.",
  pauze: "Klik op de kaart waar de stoet pauzeert.",
  label: "Klik op de kaart waar het nummer van de gekozen straat moet staan.",
};

const vertexIcon = (selected: boolean) =>
  L.divIcon({ className: `plan-vertex${selected ? " is-selected" : ""}`, html: "<span></span>", iconSize: [14, 14], iconAnchor: [7, 7] });

const clonePlan = (p: RoutePlan): RoutePlan => JSON.parse(JSON.stringify(p));

export function PlanEditor({
  year,
  initial,
  reference,
  onSaved,
}: {
  year: number;
  initial: AdminPlan;
  reference: [number, number][][]; // gereden route ter vergelijking (groen)
  onSaved: (plan: AdminPlan) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const refLayer = useRef<L.LayerGroup | null>(null);
  const plannedLayer = useRef<L.LayerGroup | null>(null);
  const [saved, setSaved] = useState(initial);
  const [plan, setPlan] = useState<RoutePlan>(() => clonePlan(initial.plan));
  const [history, setHistory] = useState<RoutePlan[]>([]);
  const [mode, setMode] = useState<Mode>("kiezen");
  const [selected, setSelected] = useState<{ line: number; index: number } | null>(null);
  const [cutFrom, setCutFrom] = useState<{ line: number; index: number } | null>(null);
  const [street, setStreet] = useState<number | null>(null);
  const [newStreet, setNewStreet] = useState("");
  const [showRef, setShowRef] = useState(true);
  const [showPlanned, setShowPlanned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const changed = JSON.stringify(plan) !== JSON.stringify(saved.plan);
  const publishedDiffers = saved.published !== null && JSON.stringify(saved.published) !== JSON.stringify(saved.plan);

  // Elke wijziging via change(): zo kan ze ongedaan gemaakt worden.
  const change = (fn: (draft: RoutePlan) => void) => {
    setHistory((h) => [...h.slice(-49), plan]);
    const next = clonePlan(plan);
    fn(next);
    setPlan(next);
  };
  const stateRef = useRef({ plan, mode, selected, cutFrom, street, change });
  stateRef.current = { plan, mode, selected, cutFrom, street, change };

  useEffect(() => {
    const created = L.map(box.current!, { zoomSnap: 0.5, doubleClickZoom: false });
    osmTiles().addTo(created);
    L.control.scale({ imperial: false }).addTo(created);
    layer.current = L.layerGroup().addTo(created);
    refLayer.current = L.layerGroup().addTo(created);
    plannedLayer.current = addRoute(created).layer;
    plannedLayer.current.remove();
    const all = stateRef.current.plan.lines.flat();
    if (all.length) created.fitBounds(L.latLngBounds(all), { padding: [20, 20] });
    else created.setView([51.33, 4.87], 15);
    // Klik op de kaart: volgens de gekozen werkwijze.
    created.on("click", (e: L.LeafletMouseEvent) => {
      const s = stateRef.current;
      const at: [number, number] = [Math.round(e.latlng.lat * 1e6) / 1e6, Math.round(e.latlng.lng * 1e6) / 1e6];
      if (s.mode === "ontmoeting" || s.mode === "pauze") {
        const kind = s.mode;
        s.change((d) => d.places.push({ kind, name: kind === "pauze" ? "Pauze" : "Ontmoetingsplaats", lat: at[0], lon: at[1], time: null }));
        setMode("kiezen");
        return;
      }
      if (s.mode === "label" && s.street !== null) {
        const index = s.street;
        s.change((d) => {
          d.streets[index].label = at;
        });
        setMode("kiezen");
        return;
      }
      if (s.mode !== "toevoegen") return;
      // Invoegen in het dichtstbijzijnde lijnstuk (binnen 25 px), anders achteraan het gekozen lijnstuk.
      const p = created.latLngToLayerPoint(e.latlng);
      let best: { line: number; index: number; d: number } | null = null;
      s.plan.lines.forEach((line, li) => {
        for (let i = 1; i < line.length; i++) {
          const a = created.latLngToLayerPoint(line[i - 1]);
          const b = created.latLngToLayerPoint(line[i]);
          const d = L.LineUtil.pointToSegmentDistance(p, a, b);
          if (d < 25 && (!best || d < best.d)) best = { line: li, index: i, d };
        }
      });
      const hit = best as { line: number; index: number; d: number } | null;
      if (hit) {
        s.change((d) => d.lines[hit.line].splice(hit.index, 0, at));
        setSelected({ line: hit.line, index: hit.index });
      } else {
        const li = s.selected?.line ?? s.plan.lines.length - 1;
        if (li < 0) {
          s.change((d) => d.lines.push([at]));
          setSelected({ line: 0, index: 0 });
        } else {
          s.change((d) => d.lines[li].push(at));
          setSelected({ line: li, index: s.plan.lines[li].length });
        }
      }
    });
    map.current = created;
    return () => {
      created.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !refLayer.current) return;
    refLayer.current.clearLayers();
    if (showRef)
      for (const l of reference) L.polyline(l, { color: COLORS.driven, weight: 4, opacity: 0.55, interactive: false }).addTo(refLayer.current);
    if (plannedLayer.current) {
      if (showPlanned && !m.hasLayer(plannedLayer.current)) plannedLayer.current.addTo(m);
      if (!showPlanned && m.hasLayer(plannedLayer.current)) plannedLayer.current.remove();
    }
  }, [reference, showRef, showPlanned]);

  // Het plan tekenen (bij elke wijziging opnieuw; een paar honderd punten is geen probleem).
  useEffect(() => {
    const group = layer.current;
    const m = map.current;
    if (!group || !m) return;
    group.clearLayers();
    plan.lines.forEach((line, li) => {
      L.polyline(line, { color: "#fff", weight: 8, opacity: 0.9, interactive: false }).addTo(group);
      L.polyline(line, { color: RED, weight: 4, opacity: 0.95, interactive: false }).addTo(group);
      line.forEach((pt, i) => {
        const isSel = selected?.line === li && selected.index === i;
        const isCut = cutFrom?.line === li && cutFrom.index === i;
        L.marker(pt, { icon: vertexIcon(isSel || isCut), draggable: true, keyboard: false, title: `Punt ${i + 1} van lijnstuk ${li + 1}` })
          .on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            const s = stateRef.current;
            if (s.mode === "knippen") {
              if (!s.cutFrom || s.cutFrom.line !== li) {
                setCutFrom({ line: li, index: i });
                return;
              }
              const [a, b] = [Math.min(s.cutFrom.index, i), Math.max(s.cutFrom.index, i)];
              if (b - a > 1) s.change((d) => d.lines[li].splice(a + 1, b - a - 1));
              setCutFrom(null);
              setSelected({ line: li, index: a });
              setMode("kiezen");
              return;
            }
            setSelected({ line: li, index: i });
          })
          .on("dragend", (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            stateRef.current.change((d) => {
              d.lines[li][i] = [Math.round(ll.lat * 1e6) / 1e6, Math.round(ll.lng * 1e6) / 1e6];
            });
            setSelected({ line: li, index: i });
          })
          .addTo(group);
      });
    });
    let n = 0;
    plan.streets.forEach((s, i) => {
      if (s.skip || !s.label) return;
      n++;
      L.marker(s.label, { icon: numberIcon(n, i === street), keyboard: false, title: `${n}. ${s.name}`, zIndexOffset: 400 })
        .on("click", () => setStreet(i))
        .addTo(group);
    });
    plan.places.forEach((p, i) =>
      L.marker([p.lat, p.lon], {
        icon: L.divIcon({ className: `plan-place is-${p.kind}`, html: `<span>${p.kind === "pauze" ? "P" : "K"}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
        draggable: true,
        title: p.name,
        zIndexOffset: 600,
      })
        .on("dragend", (e) => {
          const ll = (e.target as L.Marker).getLatLng();
          stateRef.current.change((d) => {
            d.places[i].lat = Math.round(ll.lat * 1e6) / 1e6;
            d.places[i].lon = Math.round(ll.lng * 1e6) / 1e6;
          });
        })
        .addTo(group),
    );
    if (plan.start)
      L.marker([plan.start.lat, plan.start.lon], {
        icon: L.divIcon({ className: "route-start", html: "<span>Vertrek</span>", iconSize: [58, 22], iconAnchor: [29, 11] }),
        draggable: true,
        zIndexOffset: 700,
      })
        .on("dragend", (e) => {
          const ll = (e.target as L.Marker).getLatLng();
          stateRef.current.change((d) => {
            d.start = { ...d.start!, lat: Math.round(ll.lat * 1e6) / 1e6, lon: Math.round(ll.lng * 1e6) / 1e6 };
          });
        })
        .addTo(group);
  }, [plan, selected, cutFrom, street]);

  useEffect(() => {
    box.current?.classList.toggle("is-placing", mode !== "kiezen");
  }, [mode]);

  const removeSelected = () => {
    if (!selected) return;
    change((d) => {
      d.lines[selected.line].splice(selected.index, 1);
      d.lines = d.lines.filter((l) => l.length > 0);
    });
    setSelected(null);
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setPlan(prev);
    setHistory(history.slice(0, -1));
    setSelected(null);
  };
  const run = async (fn: () => Promise<AdminPlan>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      setSaved(result);
      setPlan(clonePlan(result.plan));
      setHistory([]);
      onSaved(result);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };
  const moveStreet = (i: number, dir: -1 | 1) =>
    change((d) => {
      const [s] = d.streets.splice(i, 1);
      d.streets.splice(i + dir, 0, s);
    });
  const setPlace = (i: number, patch: Partial<PlanPlace>) => change((d) => Object.assign(d.places[i], patch));
  const vertices = plan.lines.reduce((n, l) => n + l.length, 0);
  let streetNr = 0;

  return (
    <div className="plan-editor">
      <div className="plan-status">
        <span className={`badge badge-${saved.published ? "ok" : "muted"}`}>
          {saved.published ? `Gepubliceerd op ${formatDateTime(saved.publishedAt)}` : "Concept: niet zichtbaar voor bezoekers"}
        </span>
        {publishedDiffers && <span className="badge badge-warn">Het concept verschilt van de gepubliceerde versie</span>}
        {changed && <span className="badge badge-warn">Niet-bewaarde wijzigingen</span>}
        <span className="muted small">
          Laatst bewaard {formatDateTime(saved.updatedAt)} · {plan.lines.length} lijnstuk{plan.lines.length === 1 ? "" : "ken"} · {vertices} routepunten
        </span>
      </div>
      {plan.source && <p className="muted small">Bron: {plan.source}</p>}

      <div className="plan-tools" role="toolbar" aria-label="Route bewerken">
        {(
          [
            ["kiezen", "Kiezen en verslepen"],
            ["toevoegen", "Punt toevoegen"],
            ["knippen", "Uitstulping weg"],
            ["ontmoeting", "Ontmoetingsplaats"],
            ["pauze", "Pauzeplaats"],
          ] as [Mode, string][]
        ).map(([m, label]) => (
          <button key={m} type="button" className="btn btn-small btn-quiet" aria-pressed={mode === m} onClick={() => { setMode(m); setCutFrom(null); }}>
            {m === "knippen" ? <Scissors size={14} aria-hidden="true" /> : m === "toevoegen" ? <Plus size={14} aria-hidden="true" /> : null}
            {label}
          </button>
        ))}
        <button type="button" className="btn btn-small btn-quiet" disabled={!selected} onClick={removeSelected}>
          <Trash2 size={14} aria-hidden="true" /> Gekozen punt weg
        </button>
        <button type="button" className="btn btn-small btn-quiet" disabled={!history.length} onClick={undo}>
          <Undo2 size={14} aria-hidden="true" /> Ongedaan maken
        </button>
        <label className="check">
          <input type="checkbox" checked={showRef} onChange={(e) => setShowRef(e.target.checked)} />
          Gereden route tonen
        </label>
        <label className="check">
          <input type="checkbox" checked={showPlanned} onChange={(e) => setShowPlanned(e.target.checked)} />
          Oorspronkelijke geplande route tonen
        </label>
      </div>
      <p className="muted small plan-hint">
        {MODE_HINTS[mode]}
        {mode === "knippen" && cutFrom && " Eerste punt gekozen; klik nu het laatste."}
        {mode === "label" && street !== null && ` (${plan.streets[street]?.name})`}
      </p>

      <div className="plan-layout">
        <div ref={box} className="plan-map" role="region" aria-label={`Routeconcept ${year} bewerken`} />
        <div className="plan-side">
          <h4>Straten in volgorde</h4>
          <ol className="plan-streets">
            {plan.streets.map((s, i) => {
              if (!s.skip) streetNr++;
              return (
                <li key={`${s.name}-${i}`} className={`${s.skip ? "is-skipped" : ""}${street === i ? " is-active" : ""}`}>
                  <span className="plan-nr">{s.skip ? "–" : streetNr}</span>
                  <button type="button" className="plan-name" onClick={() => setStreet(i)} title="Kies deze straat">
                    {s.name}
                  </button>
                  <input
                    type="time"
                    aria-label={`Verwachte aankomst ${s.name}`}
                    value={s.time ?? ""}
                    onChange={(e) => change((d) => { d.streets[i].time = e.target.value || null; })}
                  />
                  <span className="plan-street-actions">
                    <button type="button" className="icon-btn" aria-label={`${s.name} hoger`} disabled={i === 0} onClick={() => moveStreet(i, -1)}>
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-btn" aria-label={`${s.name} lager`} disabled={i === plan.streets.length - 1} onClick={() => moveStreet(i, 1)}>
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={s.skip ? `${s.name} opnemen` : `${s.name} overslaan`}
                      title={s.skip ? "Opnemen in de route" : "Overslaan"}
                      onClick={() => change((d) => { d.streets[i].skip = !d.streets[i].skip; })}
                    >
                      {s.skip ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Plaats van ${s.name} op de kaart aanduiden`}
                      title="Nummer op de kaart plaatsen"
                      onClick={() => { setStreet(i); setMode("label"); }}
                    >
                      <Plus size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${s.name} verwijderen`}
                      onClick={() => { change((d) => { d.streets.splice(i, 1); }); setStreet(null); }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ol>
          <form
            className="plan-add"
            onSubmit={(e) => {
              e.preventDefault();
              const name = newStreet.trim();
              if (!name) return;
              change((d) => { d.streets.push({ name, skip: false, time: null, label: null }); });
              setNewStreet("");
              setStreet(plan.streets.length);
              setMode("label");
            }}
          >
            <input type="text" value={newStreet} placeholder="Nieuwe straat" aria-label="Naam van een nieuwe straat" onChange={(e) => setNewStreet(e.target.value)} />
            <button type="submit" className="btn btn-small btn-quiet" disabled={!newStreet.trim()}>
              <Plus size={14} aria-hidden="true" /> Toevoegen
            </button>
          </form>

          <h4>Vertrek</h4>
          {plan.start ? (
            <div className="plan-place-row">
              <input type="text" value={plan.start.name} aria-label="Vertrekplaats" onChange={(e) => change((d) => { d.start!.name = e.target.value; })} />
              <input type="time" value={plan.start.time ?? ""} aria-label="Vertrektijd" onChange={(e) => change((d) => { d.start!.time = e.target.value || null; })} />
            </div>
          ) : (
            <p className="muted small">Geen vertrekpunt.</p>
          )}

          <h4>Ontmoetings- en pauzeplaatsen</h4>
          {!plan.places.length && <p className="muted small">Nog geen plaatsen. Kies hierboven "Ontmoetingsplaats" of "Pauzeplaats".</p>}
          {plan.places.map((p, i) => (
            <div className="plan-place-row" key={i}>
              <span className={`plan-place-badge is-${p.kind}`} aria-hidden="true">{p.kind === "pauze" ? "P" : "K"}</span>
              <input type="text" value={p.name} aria-label="Naam van de plaats" onChange={(e) => setPlace(i, { name: e.target.value })} />
              <input type="time" value={p.time ?? ""} aria-label="Tijd" onChange={(e) => setPlace(i, { time: e.target.value || null })} />
              <button type="button" className="icon-btn" aria-label="Plaats verwijderen" onClick={() => change((d) => { d.places.splice(i, 1); })}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          <label className="field">
            <span>Notitie</span>
            <textarea rows={2} value={plan.note} onChange={(e) => change((d) => { d.note = e.target.value; })} />
          </label>
        </div>
      </div>

      <div className="plan-actions">
        <button type="button" className="btn btn-primary" disabled={busy || !changed} onClick={() => void run(() => routesApi.savePlan(year, plan, saved.version))}>
          <Save size={15} aria-hidden="true" /> Bewaar concept
        </button>
        {changed && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => { setPlan(clonePlan(saved.plan)); setHistory([]); }}>
            Wijzigingen verwerpen
          </button>
        )}
        {!confirm ? (
          <button type="button" className="btn btn-quiet" disabled={busy || changed || (saved.published !== null && !publishedDiffers)} onClick={() => setConfirm(true)}>
            <Upload size={15} aria-hidden="true" /> {saved.published ? "Wijzigingen publiceren…" : "Publiceren…"}
          </button>
        ) : (
          <div className="confirm-box" role="alertdialog" aria-label="Routeplan publiceren">
            <p>
              Dit routeplan publiceren als routekaart van {year}? Bezoekers zien dan op de routepagina van {year} deze route in plaats van
              de vaste kaart. De gereden GPS-route zelf blijft privé.
            </p>
            <div className="confirm-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setConfirm(false); void run(() => routesApi.publishPlan(year, saved.version)); }}>
                Ja, publiceren
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setConfirm(false)}>
                Annuleren
              </button>
            </div>
          </div>
        )}
        {saved.published && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run(() => routesApi.unpublishPlan(year))}>
            Publicatie intrekken
          </button>
        )}
        {changed && <span className="muted small">Bewaar eerst; publiceren kan alleen een bewaard concept.</span>}
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

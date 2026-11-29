// Beheer → Gereden routes (#routes): de werkelijk gereden route per evenementjaar bekijken, analyseren, afspelen,
// downloaden, importeren en als basis voor het volgende jaar gebruiken. Alleen voor aangemelde beheerders; de
// oorspronkelijke GPS-metingen worden nergens gewijzigd (server/routes.ts leest ze alleen).
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Download, FileDown, FileUp, Route as RouteIcon } from "lucide-react";
import { analyse, clockSec, duration, LIMITS, REMOVE_LABELS, SESSION_KIND_LABELS, SESSION_KINDS, streetVisits, VISIT_LABELS, type SessionKind, type TrackPoint } from "../../route/analyse";
import type { RouteYearData, RouteYearSummary } from "../../route/api";
import type { AdminPlan } from "../../route/plan";
import { planFromTrack } from "../../route/plan-maken";
import { statRows } from "../../route/overzicht";
import { departure, streets } from "../../gps/routeLagen";
import { describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { routesApi } from "./api";
import { downloadExcel, downloadGeoJson, downloadGpx, downloadHtml, downloadKml, downloadPdf, downloadPng, type Report } from "./exporten";
import type { ImportLayer } from "./RouteViewer";
import "./routes.css";

const RouteViewer = lazy(() => import("./RouteViewer"));
const PlanEditor = lazy(() => import("./PlanEditor").then((m) => ({ default: m.PlanEditor })));

const pauseLabels = { middagpauze: "Middagpauze", stilstand: "Stilstand", onderbreking: "GPS-onderbreking", "tussen-sessies": "Live GPS gestopt" };

function toPoints(data: RouteYearData): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const s of data.sessions)
    for (const seg of s.segments)
      for (const [t, lat, lon, acc, speed, course, alt] of seg.points)
        out.push({ t, lat, lon, acc, speed, course, alt, session: s.since, segment: seg.since });
  return out;
}

// section: welk onderdeel van Sinterklaasbeheer › Route en GPS. De andere onderdelen blijven verborgen.
export type RoutesSection = "routes" | "editor" | "downloads";
const SECTION_OF: Record<string, RoutesSection> = {
  "route-map-title": "routes",
  "route-streets-title": "routes",
  "route-pauses-title": "routes",
  "route-sessions-title": "routes",
  "route-import-title": "routes",
  "route-downloads-title": "downloads",
  "route-plan-title": "editor",
};

export default function RoutesPanel({ section = "routes" }: { section?: RoutesSection }) {
  const hide = (id: keyof typeof SECTION_OF) => SECTION_OF[id] !== section;
  const [years, setYears] = useState<RouteYearSummary[] | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<RouteYearData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imports, setImports] = useState<ImportLayer[]>([]);
  const [seek, setSeek] = useState<{ t: number; n: number } | null>(null);
  const [cleanedExport, setCleanedExport] = useState(false);
  const [showPlannedExport, setShowPlannedExport] = useState(true);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [planReset, setPlanReset] = useState(0);
  const action = useAction();
  const exporting = useAction();

  useEffect(() => {
    routesApi
      .years()
      .then((list) => {
        setYears(list);
        setYear((list.find((y) => y.points > 0) ?? list[0])?.year ?? null);
      })
      .catch((e) => setLoadError(describeError(e)));
  }, []);

  const load = useCallback(async (y: number) => {
    try {
      setData(await routesApi.year(y));
      setLoadError(null);
    } catch (e) {
      setLoadError(describeError(e));
    }
  }, []);
  useEffect(() => {
    setData(null);
    setImports([]);
    if (year !== null) void load(year);
  }, [year, load]);

  // Geïmporteerde routes ophalen om ze op de kaart te tonen (blauw).
  useEffect(() => {
    if (!data?.imports.length) return setImports([]);
    let stop = false;
    Promise.all(data.imports.map((i) => routesApi.importData(i.id)))
      .then((list) => {
        if (!stop) setImports(list.map((i) => ({ id: i.id, name: i.name, segments: i.data.map((s) => s.map(([lat, lon]) => [lat, lon] as [number, number])) })));
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [data?.imports]);

  // Alleen opnieuw rekenen als de metingen, het logboek of de sessiekeuze veranderen (niet na het bewaren van een plan).
  const sessions = data?.sessions;
  const log = data?.log;
  const flags = data?.flags;
  const points = useMemo(() => (sessions ? toPoints({ sessions } as RouteYearData) : []), [sessions]);
  const analysis = useMemo(() => analyse(points, log ?? [], flags ?? {}), [points, log, flags]);
  const visits = useMemo(() => streetVisits(analysis.cleaned.pieces.map((p) => p.valid), streets), [analysis]);
  const report: Report | null = data && year !== null ? { year, title: `Sinterklaas in Oosthoek ${year}`, source: "Opname GPS-telefoon (live GPS)", points, analysis, visits } : null;
  const rows = useMemo(() => statRows(analysis), [analysis]);
  // Beginwaarden voor de indicatieve tijden van een volgend jaar: wat de gereden route zelf haalde.
  const planDefaults = useMemo(() => {
    const s = analysis.stats;
    const driven = visits.filter((v) => v.arrival !== null).length;
    if (!s.avgKmh || !driven) return undefined;
    return { kmh: Math.round(s.avgKmh * 10) / 10, dwellMinutes: Math.round((s.stoppedMs / 60_000 / driven) * 2) / 2 };
  }, [analysis, visits]);
  const reference = useMemo(() => analysis.cleaned.pieces.map((p) => p.line.map((q) => [q.lat, q.lon] as [number, number])), [analysis]);

  const setKind = async (session: string, kind: SessionKind | null) => {
    if (year === null) return;
    const updated = await action.run(() => routesApi.setKind(year, session, kind));
    if (updated) setData(updated);
  };

  const importFile = async (file: File) => {
    if (year === null) return;
    if (file.size > 5_000_000) return action.setError("Het bestand is te groot (hooguit 5 MB).");
    const content = await file.text();
    const updated = await action.run(() => routesApi.importFile(year, file.name, content));
    if (updated) setData(updated);
  };

  const createPlan = async (replace: boolean) => {
    if (year === null || !data) return;
    const plan = planFromTrack(analysis, visits, year, streets, departure);
    const created = await action.run(() => routesApi.createPlan(year + 1, plan, replace));
    if (created) {
      setConfirmReplace(false);
      setPlanReset((n) => n + 1);
      setData({ ...data, nextPlan: created });
    } else setConfirmReplace(false);
  };

  const exportWith = (fn: (r: Report) => unknown) => () => {
    if (report) void exporting.run(async () => fn(report));
  };

  if (!years)
    return (
      <section className="panel">
        <h2>Gereden routes</h2>
        {loadError ? <ErrorNote>{loadError}</ErrorNote> : <p className="muted">Laden…</p>}
      </section>
    );

  const tests = analysis.sessions.filter((s) => s.test);
  const s = analysis.stats;
  const plans: { year: number; plan: AdminPlan }[] = [];
  if (data?.plan) plans.push({ year: data.year, plan: data.plan });
  if (data?.nextPlan) plans.push({ year: data.year + 1, plan: data.nextPlan });

  return (
    <>
      <section className="panel routes-head" aria-labelledby="routes-title">
        <div className="panel-top">
          <div>
            <h2 id="routes-title">{section === "editor" ? "Route-editor" : section === "downloads" ? "Routes downloaden" : "Gereden routes"}</h2>
            <p className="muted small">
              De werkelijk gereden route per evenementjaar, alleen zichtbaar voor beheerders. De oorspronkelijke GPS-metingen blijven
              altijd onveranderd bewaard; opschonen, testsessies en plannen zijn aparte, berekende weergaven.
            </p>
          </div>
          <label className="field route-year">
            <span>Evenementjaar</span>
            <select value={year ?? ""} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year} · {y.points ? `${y.points.toLocaleString("nl-BE")} punten` : "geen opname"}
                  {y.imports ? ` · ${y.imports} import${y.imports === 1 ? "" : "s"}` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        {loadError && <ErrorNote>{loadError}</ErrorNote>}
        {!data && !loadError && <p className="muted">Gegevens laden…</p>}
        {data && !points.length && (
          <p className="note">Voor {data.year} is er (nog) geen opgenomen GPS-route. Geïmporteerde routes en het routeconcept staan hieronder.</p>
        )}
        {data && points.length > 0 && (
          <>
            {tests.length > 0 && (
              <p className="note">
                <strong>{tests.length === 1 ? "1 sessie" : `${tests.length} sessies`} niet meegeteld</strong> (
                {tests.map((t) => `${SESSION_KIND_LABELS[t.effective].toLowerCase()} ${clockSec(t.start)}, ${t.points} punten, ${duration(t.end - t.start) === "0 min" ? `${Math.round((t.end - t.start) / 1000)} s` : duration(t.end - t.start)}`).join("; ")}). Aanpassen kan
                onder "Sessies".
              </p>
            )}
            <dl className="stats route-stats">
              {rows.map((row) => (
                <div className="stat" key={row.key} title={row.note}>
                  <dt>
                    {row.label} <span className={`route-kind is-${row.kind}`}>{row.kind}</span>
                  </dt>
                  <dd>{row.value}</dd>
                  <small>{row.note}</small>
                </div>
              ))}
            </dl>
          </>
        )}
      </section>

      {data && (
        <section className="panel" aria-labelledby="route-map-title" hidden={hide("route-map-title")}>
          <h2 id="route-map-title">Kaart en afspelen</h2>
          <Suspense fallback={<p className="muted">Kaart laden…</p>}>
            <RouteViewer key={data.year} points={points} analysis={analysis} visits={visits} imports={imports} seek={seek} />
          </Suspense>
          <div className="route-legend-line">
            <span><i className="lg-driven" />Werkelijk gereden route</span>
            <span><i className="lg-planned" />Geplande route</span>
            <span><b className="lg-badge is-start">S</b>Start · <b className="lg-badge is-einde">E</b>Einde</span>
            <span><b className="lg-badge is-pauze">P</b>Middagpauze</span>
            <span><i className="lg-stop" />Stilstand</span>
            <span><b className="lg-badge is-onderbreking">!</b>GPS-onderbreking (geen lijn)</span>
            {imports.length > 0 && <span><i className="lg-import" />Geïmporteerde route</span>}
          </div>
        </section>
      )}

      {data && points.length > 0 && (
        <div className="route-columns">
          <section className="panel" aria-labelledby="route-streets-title" hidden={hide("route-streets-title")}>
            <h2 id="route-streets-title">Aankomsttijden per straat</h2>
            <p className="muted small">
              Afgeleid: eerste meting binnen {LIMITS.streetMeters} m van de straat, als de huifkar er minstens {LIMITS.streetMinMs / 1000} s
              bleef en {LIMITS.streetMinMeters} m van de straat volgde. Anders "onbekend". Klik een tijd om de rit daar af te spelen.
            </p>
            <div className="table-wrap">
              <table className="history route-table">
                <thead>
                  <tr>
                    <th>Nr.</th>
                    <th>Straat</th>
                    <th>Aankomst</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visits.map((v) => (
                    <tr key={v.index}>
                      <td>{v.index + 1}</td>
                      <td>{v.naam}</td>
                      <td>
                        {v.arrival === null ? (
                          <span className="muted">onbekend</span>
                        ) : (
                          <button type="button" className="link-btn" onClick={() => setSeek({ t: v.arrival!, n: Date.now() })}>
                            {clockSec(v.arrival).slice(0, 5)}
                          </button>
                        )}
                      </td>
                      <td className="muted small">{VISIT_LABELS[v.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel" aria-labelledby="route-pauses-title" hidden={hide("route-pauses-title")}>
            <h2 id="route-pauses-title">Pauzes, stilstand en onderbrekingen</h2>
            <div className="table-wrap">
              <table className="history route-table">
                <thead>
                  <tr>
                    <th>Van – tot</th>
                    <th>Soort</th>
                    <th>Duur</th>
                  </tr>
                </thead>
                <tbody>
                  {s.pauses.map((p, i) => (
                    <tr key={i}>
                      <td>
                        <button type="button" className="link-btn" onClick={() => setSeek({ t: p.start, n: Date.now() })}>
                          {clockSec(p.start).slice(0, 5)} – {clockSec(p.end).slice(0, 5)}
                        </button>
                      </td>
                      <td>
                        {pauseLabels[p.kind]} <span className={`route-kind is-${p.measured ? "gemeten" : "afgeleid"}`}>{p.measured ? "gemeten" : "afgeleid"}</span>
                      </td>
                      <td>{duration(p.end - p.start)}</td>
                    </tr>
                  ))}
                  {!s.pauses.length && (
                    <tr>
                      <td colSpan={3} className="muted">Geen pauzes of stilstand gevonden.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <h4 className="route-subhead">Opgeschoonde weergave</h4>
            <p className="muted small">
              {analysis.cleaned.removed.size.toLocaleString("nl-BE")} van {s.points.toLocaleString("nl-BE")} punten niet getekend:{" "}
              {Object.entries(analysis.cleaned.counts)
                .filter(([, n]) => n > 0)
                .map(([k, n]) => `${n} × ${REMOVE_LABELS[k as keyof typeof REMOVE_LABELS].toLowerCase()}`)
                .join("; ") || "geen"}
              . Bochten, kruispunten en pleinrondjes blijven; gaten worden nooit gedicht. Het origineel blijft beschikbaar (knop
              "Origineel" op de kaart).
            </p>
          </section>
        </div>
      )}

      {data && analysis.sessions.length > 0 && (
        <section className="panel" aria-labelledby="route-sessions-title" hidden={hide("route-sessions-title")}>
          <h2 id="route-sessions-title">Sessies</h2>
          <p className="muted small">
            Deel elke sessie zelf in: <em>{SESSION_KIND_LABELS.rondrit}</em>, <em>{SESSION_KIND_LABELS.test}</em> of{" "}
            <em>{SESSION_KIND_LABELS.uitgesloten}</em>. Alleen een werkelijke rondrit telt mee in de kaart en de statistieken. Zolang u niets
            koos, geldt een voorgestelde standaard: een sessie korter dan {LIMITS.testMaxMs / 60_000} minuten of met minder dan{" "}
            {LIMITS.testMinPoints} punten is een testsessie. De metingen zelf blijven altijd bewaard.
          </p>
          <div className="table-wrap">
            <table className="history route-table">
              <thead>
                <tr>
                  <th>Gestart</th>
                  <th>Metingen</th>
                  <th>Duur</th>
                  <th>Segmenten</th>
                  <th>Indeling</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {analysis.sessions.map((x) => (
                  <tr key={x.id}>
                    <td>{formatDateTime(x.id)}</td>
                    <td>{x.points.toLocaleString("nl-BE")}</td>
                    <td>{x.end - x.start < 60_000 ? `${Math.round((x.end - x.start) / 1000)} s` : duration(x.end - x.start)}</td>
                    <td>{x.segments}</td>
                    <td>
                      <span className={`badge badge-${x.test ? "muted" : "ok"}`}>{SESSION_KIND_LABELS[x.effective]}</span>{" "}
                      <span className="muted small">{x.kind === null ? "(voorgestelde standaard)" : "(door beheerder)"}</span>
                    </td>
                    <td className="route-session-actions">
                      <select
                        value={x.kind ?? ""}
                        disabled={action.busy}
                        aria-label={`Indeling van de sessie van ${clockSec(x.start)}`}
                        onChange={(e) => void setKind(x.id, e.target.value ? (e.target.value as SessionKind) : null)}
                      >
                        <option value="">Voorgesteld: {SESSION_KIND_LABELS[x.suggested]}</option>
                        {SESSION_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {SESSION_KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      {x.kind === null && (
                        <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void setKind(x.id, x.suggested)}>
                          Voorstel bevestigen
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && points.length > 0 && report && (
        <section className="panel" aria-labelledby="route-downloads-title" hidden={hide("route-downloads-title")}>
          <h2 id="route-downloads-title">Downloads</h2>
          <p className="muted small">
            Gemaakt in uw browser uit de bewaarde metingen van {data.year}. Alleen werkelijke rondritten tellen mee in kaart en cijfers; de
            oorspronkelijke metingen (ook van testsessies en uitgesloten sessies) staan volledig in Excel, GPX en GeoJSON.
          </p>
          <div className="route-downloads">
            <div>
              <h4>Voor de vergadering</h4>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith((r) => downloadPdf(r, "A4", showPlannedExport))}>
                <FileDown size={15} aria-hidden="true" /> PDF A4
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith((r) => downloadPdf(r, "A3", showPlannedExport))}>
                <FileDown size={15} aria-hidden="true" /> PDF A3
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith((r) => downloadPng(r, showPlannedExport))}>
                <FileDown size={15} aria-hidden="true" /> PNG (afbeelding)
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith(downloadExcel)}>
                <FileDown size={15} aria-hidden="true" /> Excel
              </button>
              <label className="check">
                <input type="checkbox" checked={showPlannedExport} onChange={(e) => setShowPlannedExport(e.target.checked)} />
                Geplande route mee afdrukken (PDF/PNG)
              </label>
            </div>
            <div>
              <h4>Kaartprogramma's</h4>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith(downloadKml)}>
                <Download size={15} aria-hidden="true" /> KML (Google Earth)
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith(downloadHtml)}>
                <Download size={15} aria-hidden="true" /> Interactieve HTML-kaart
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith((r) => downloadGpx(r, cleanedExport))}>
                <Download size={15} aria-hidden="true" /> GPX
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={exporting.busy} onClick={exportWith((r) => downloadGeoJson(r, cleanedExport))}>
                <Download size={15} aria-hidden="true" /> GeoJSON
              </button>
              <label className="check">
                <input type="checkbox" checked={cleanedExport} onChange={(e) => setCleanedExport(e.target.checked)} />
                GPX/GeoJSON opgeschoond (anders origineel)
              </label>
            </div>
          </div>
          <ErrorNote>{exporting.error}</ErrorNote>
        </section>
      )}

      {data && (
        <section className="panel" aria-labelledby="route-import-title" hidden={hide("route-import-title")}>
          <h2 id="route-import-title">Route importeren</h2>
          <p className="muted small">
            GPX, KML of GeoJSON (hooguit 5 MB), gekoppeld aan {data.year}. Een import overschrijft niets: hij komt als aparte, blauwe
            route op de kaart. Hetzelfde traject twee keer importeren (of de eigen opname opnieuw) wordt geweigerd.
          </p>
          <label className="btn btn-small btn-quiet route-file">
            <FileUp size={15} aria-hidden="true" /> Bestand kiezen…
            <input
              type="file"
              accept=".gpx,.kml,.geojson,.json,application/gpx+xml,application/vnd.google-earth.kml+xml,application/geo+json"
              disabled={action.busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importFile(file);
              }}
            />
          </label>
          {data.imports.length > 0 && (
            <ul className="route-imports">
              {data.imports.map((i) => (
                <li key={i.id}>
                  <strong>{i.name}</strong> · {i.format.toUpperCase()} · {i.points.toLocaleString("nl-BE")} punten · {i.segments} stuk
                  {i.segments === 1 ? "" : "ken"} · {i.timed ? "met tijden" : "zonder tijden"} · geïmporteerd {formatDateTime(i.importedAt)}
                </li>
              ))}
            </ul>
          )}
          <ErrorNote>{action.error}</ErrorNote>
        </section>
      )}

      {data && (
        <section className="panel" aria-labelledby="route-plan-title" hidden={hide("route-plan-title")}>
          <div className="panel-top">
            <div>
              <h2 id="route-plan-title">Route voor volgend jaar</h2>
              <p className="muted small">
                Een afzonderlijk routeconcept: de gereden route opgeschoond en vereenvoudigd, met de straten in gereden volgorde en de
                gemeten tijden als eerste schatting. Bezoekers zien het pas na "Publiceren".
              </p>
            </div>
            {points.length > 0 &&
              (!confirmReplace ? (
                <button
                  type="button"
                  className="btn btn-primary route-wrap-btn"
                  disabled={action.busy}
                  onClick={() => (data.nextPlan ? setConfirmReplace(true) : void createPlan(false))}
                >
                  <RouteIcon size={15} aria-hidden="true" /> Gebruik gereden route als basis voor {data.year + 1}
                </button>
              ) : (
                <div className="confirm-box" role="alertdialog" aria-label="Concept vervangen">
                  <p>
                    Er bestaat al een routeconcept voor {data.year + 1}. Het concept vervangen door de gereden route van {data.year}?
                    {data.nextPlan?.published ? " De gepubliceerde versie blijft staan tot u opnieuw publiceert." : ""}
                  </p>
                  <div className="confirm-actions">
                    <button type="button" className="btn btn-danger" disabled={action.busy} onClick={() => void createPlan(true)}>
                      Ja, concept vervangen
                    </button>
                    <button type="button" className="btn btn-quiet" onClick={() => setConfirmReplace(false)}>
                      Annuleren
                    </button>
                  </div>
                </div>
              ))}
          </div>
          {!plans.length && <p className="muted">Nog geen routeconcept voor {data.year + 1}.</p>}
          {plans.map(({ year: y, plan }) => (
            <div key={`${y}-${planReset}`} className="plan-block">
              <h3 className="plan-title">Routeconcept {y}</h3>
              <Suspense fallback={<p className="muted">Editor laden…</p>}>
                <PlanEditor
                  year={y}
                  initial={plan}
                  reference={reference}
                  defaults={planDefaults}
                  onSaved={(saved) => setData((d) => (d ? (y === d.year ? { ...d, plan: saved } : { ...d, nextPlan: saved }) : d))}
                />
              </Suspense>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

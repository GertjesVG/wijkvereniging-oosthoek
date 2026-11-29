// #/garageverkoop/kaart: de openbare verkoopkaart (ook het QR-doel van de flyer). Alleen de openbare gegevens: nummer, straat,
// huisnummer, wijk en categorieën. De kaarttegels van OpenStreetMap laden pas na een klik (zie src/wijk/Privacy.tsx).
import { lazy, Suspense, useMemo, useState } from "react";
import { Download, MapPin, Navigation, Printer, Search } from "lucide-react";
import { privacyHref } from "../../content/wijk";
import type { PublicGarage, PublicMapLocation } from "../api";
import { addressText, associationColors, dateLong, datasetFromPublic, groupLocations, hoursText, orderLocations } from "../flyer/gegevens";
import { usePublicMap } from "./api";
import { BackLink } from "./gedeeld";
import { routeUrl, searchKey } from "./route";

// Leaflet en de kaarttegels laden pas na de klik op "Toon de kaart".
const LeafletKaart = lazy(() => import("./LeafletKaart"));

export function KaartBlok({
  locations,
  colors,
  selected,
  onSelect,
  shown,
  onShow,
}: {
  locations: PublicMapLocation[];
  colors: Map<string, string>;
  selected: string | null;
  onSelect: (label: string | null) => void;
  shown: boolean;
  onShow: () => void;
}) {
  if (!shown)
    return (
      <div className="gv-map-start">
        <p>
          De kaart komt van OpenStreetMap en laadt pas na je klik. OpenStreetMap ontvangt dan technische gegevens zoals je IP-adres. Meer lees je in onze{" "}
          <a href={privacyHref("website")}>privacyverklaring</a>. De lijst hieronder werkt zonder kaart.
        </p>
        <button type="button" className="btn outline" onClick={onShow}>
          Toon de kaart <MapPin size={17} aria-hidden="true" />
        </button>
      </div>
    );
  return (
    <Suspense fallback={<p className="gv-loading">De kaart wordt geladen…</p>}>
      <LeafletKaart locations={locations} colors={colors} selected={selected} onSelect={onSelect} label="Kaart met de verkooplocaties van de garageverkoop" />
    </Suspense>
  );
}

function Legend({ groups, colors }: { groups: ReturnType<typeof groupLocations>; colors: Map<string, string> }) {
  return (
    <ul className="gv-legend" aria-label="Legende: kleur per wijk">
      {groups.map((g) => (
        <li key={g.association.id}>
          <span className="gv-dot" style={{ background: colors.get(g.association.name) }} aria-hidden="true" />
          {g.association.name} <small>({g.locations.length})</small>
        </li>
      ))}
    </ul>
  );
}

// Alleen bij het afdrukken zichtbaar: de volledige lijst per wijk, zonder zoekfilter.
function PrintList({ garage, groups }: { garage: PublicGarage; groups: ReturnType<typeof groupLocations> }) {
  return (
    <div className="gv-print-only">
      <h1>{garage.title}: adressenlijst</h1>
      <p>{[dateLong(garage.eventDate), hoursText(garage.startTime, garage.endTime)].filter(Boolean).join(" · ")}</p>
      {groups
        .filter((g) => g.locations.length)
        .map((g) => (
          <section key={g.association.id}>
            <h2>
              {g.association.name} ({g.locations.length})
            </h2>
            <ul>
              {g.locations.map((l) => (
                <li key={l.label}>
                  <strong>{l.label}</strong> {addressText(l)}
                  {l.categories.length > 0 && <span> · {l.categories.join(", ")}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      <p className="gv-print-credit">Kaart en nummers: wijkvereniging-oosthoek.pages.dev/#/garageverkoop/kaart · © OpenStreetMap-bijdragers</p>
    </div>
  );
}

export default function KaartPagina({ garage }: { garage: PublicGarage }) {
  const result = usePublicMap(garage.year, garage.mapPublic);
  const [wijk, setWijk] = useState<string>("alle");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const locations = useMemo(() => (result?.state === "ok" ? orderLocations(garage.associations, result.locations) : []), [result, garage.associations]);
  const colors = useMemo(() => associationColors(garage.associations, locations), [garage.associations, locations]);
  const groups = useMemo(() => groupLocations(garage.associations, locations), [garage.associations, locations]);
  const needle = searchKey(query);
  const visible = locations.filter((l) => (wijk === "alle" || l.association === wijk) && (!needle || searchKey(`${l.street} ${l.label}`).includes(needle)));
  const filtered = visible.length !== locations.length;

  async function get(kind: "detail" | "lijst") {
    const dataset = datasetFromPublic(garage, locations);
    if (!dataset) return;
    setBusy(kind);
    setProblem(null);
    try {
      const { download } = await import("../flyer/maak");
      const warnings = await download({ event: dataset.event, locations: dataset.locations }, kind, kind === "detail");
      if (warnings.length) setProblem(warnings[0]);
    } catch {
      setProblem("Het bestand kon niet gemaakt worden. Probeer het opnieuw.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="section activity gv-page gv-noprint-wrap">
      <div className="wrap">
        <div className="gv-noprint">
          <BackLink />
          <p className="eyebrow">Garageverkoop · {garage.associations.map((a) => a.name).join(" en ")}</p>
          <h1 className="gv-h1">Verkooplocaties</h1>
          <p className="lead">
            {[dateLong(garage.eventDate), hoursText(garage.startTime, garage.endTime)].filter(Boolean).join(" · ")}
            {result?.state === "ok" && ` · ${locations.length} ${locations.length === 1 ? "locatie" : "locaties"}`}
          </p>
        </div>

        {!result && garage.mapPublic && <p className="gv-loading">De kaart wordt geladen…</p>}
        {(!garage.mapPublic || result?.state === "none") && (
          <p className="gv-banner gv-noprint" role="status">
            De kaart van de garageverkoop is nog niet gepubliceerd. Kom later terug: zodra de verkooplocaties vastliggen, staan ze hier.
          </p>
        )}
        {result?.state === "error" && (
          <p className="gv-banner gv-noprint" role="alert">
            De kaart kon niet geladen worden. Probeer het later opnieuw.
          </p>
        )}

        {result?.state === "ok" && (
          <>
            <div className="gv-tools gv-noprint">
              <label className="gv-search">
                <span className="visually-hidden">Zoek op straat</span>
                <Search size={18} aria-hidden="true" />
                <input type="search" value={query} placeholder="Zoek op straat" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
              </label>
              <div className="gv-filters" role="group" aria-label="Filter per wijk">
                <button type="button" aria-pressed={wijk === "alle"} onClick={() => setWijk("alle")}>
                  Alle wijken
                </button>
                {groups.map((g) => (
                  <button type="button" aria-pressed={wijk === g.association.name} key={g.association.id} onClick={() => setWijk(g.association.name)}>
                    <span className="gv-dot" style={{ background: colors.get(g.association.name) }} aria-hidden="true" />
                    {g.association.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="gv-noprint">
              <Legend groups={groups} colors={colors} />
              <KaartBlok locations={visible} colors={colors} selected={selected} onSelect={setSelected} shown={shown} onShow={() => setShown(true)} />
            </div>

            <section className="gv-list gv-noprint" aria-labelledby="gv-list-title">
              <h2 id="gv-list-title">Alle verkooplocaties</h2>
              <p className="gv-count" role="status">
                {filtered ? `${visible.length} van ${locations.length} locaties` : `${locations.length} ${locations.length === 1 ? "locatie" : "locaties"}`}
              </p>
              {visible.length === 0 ? (
                <p className="gv-text">Geen verkooplocaties gevonden{query ? ` voor "${query}"` : ""}.</p>
              ) : (
                <ul>
                  {visible.map((l) => (
                    <li key={l.label} className={selected === l.label ? "is-selected" : undefined}>
                      <span className="gv-label" style={{ background: colors.get(l.association) }}>
                        {l.label}
                      </span>
                      <span className="gv-address">
                        <strong>{addressText(l)}</strong>
                        <small>
                          {l.association}
                          {l.categories.length > 0 && ` · ${l.categories.join(", ")}`}
                        </small>
                      </span>
                      <span className="gv-item-actions">
                        {shown && l.lat !== null && (
                          <button type="button" className="gv-link" onClick={() => setSelected(l.label)}>
                            <MapPin size={15} aria-hidden="true" /> Op de kaart
                          </button>
                        )}
                        <a className="gv-link" href={routeUrl(l)} target="_blank" rel="noopener noreferrer">
                          <Navigation size={15} aria-hidden="true" /> Route
                          <span className="visually-hidden"> naar {addressText(l)} (opent in een nieuw venster)</span>
                        </a>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="gv-downloads gv-noprint">
              <h2>Meenemen</h2>
              <div className="activity-actions">
                <button type="button" className="btn outline" disabled={busy !== null} onClick={() => window.print()}>
                  Adressenlijst afdrukken <Printer size={17} aria-hidden="true" />
                </button>
                <button type="button" className="btn outline" disabled={busy !== null} aria-busy={busy === "lijst"} onClick={() => get("lijst")}>
                  Adressenlijst (PDF) <Download size={17} aria-hidden="true" />
                </button>
                <button type="button" className="btn outline" disabled={busy !== null} aria-busy={busy === "detail"} onClick={() => get("detail")}>
                  Kaart downloaden (PNG) <Download size={17} aria-hidden="true" />
                </button>
                {garage.flyerPublished && (
                  <a className="btn outline" href="#/garageverkoop?flyer">
                    Flyer downloaden
                  </a>
                )}
              </div>
              <p className="gv-small">
                De kaartafbeelding haalt de kaart van OpenStreetMap pas op als je klikt. Wil je je adres van de kaart laten halen?{" "}
                <a href="#/garageverkoop/intrekken">Trek je publicatie in</a>.
              </p>
              {problem && (
                <p className="gv-banner" role="status">
                  {problem}
                </p>
              )}
            </div>
            <PrintList garage={garage} groups={groups} />
          </>
        )}
      </div>
    </article>
  );
}

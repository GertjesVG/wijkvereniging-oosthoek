// Garageverkoop › Deelnemers op kaart (opdracht §9): de verkooplocaties per wijk, genummerd en gekleurd. Een marker slepen
// is een handmatige correctie. Namen en contactgegevens in de ballon verschijnen alleen voor wie ze mag zien: de server
// levert ze alleen voor de eigen wijken (of alle wijken met het extra recht). Locaties van andere wijken zijn de openbare.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "../kaart.css";
import { LocateFixed, Maximize2, Minimize2, RefreshCw, Search } from "lucide-react";
import type { GarageLocation, GarageRegistration, PublicMapLocation } from "../../garage/api";
import { garage } from "../../garage/client";
import { routeBounds } from "../../gps/routeLagen";
import { describeError } from "../client";
import { osmTiles } from "../kaart";
import { garageHref } from "../navigatie";
import { ErrorNote } from "../ui";
import { PanelHead, canEditAssociation, fold, seesPersonal, type GarageContext } from "./ui";

// Eén punt op de kaart: een volle locatie van een eigen wijk, of een openbare van een andere wijk.
type Item = {
  key: string;
  label: string;
  street: string;
  number: string;
  box: string | null;
  associationId: string | null;
  associationName: string;
  color: string | null;
  lat: number | null;
  lon: number | null;
  location: GarageLocation | null;
  participants: GarageRegistration[];
};

const HEX = /^#[0-9a-f]{6}$/i;
const addressText = (i: Pick<Item, "street" | "number" | "box">) => `${i.street} ${i.number}${i.box ? ` bus ${i.box}` : ""}`;
const onMap = (i: Item) => i.lat !== null && i.lon !== null;
const GEO_LABELS = { gevonden: "Locatie gevonden", handmatig: "Handmatig aangeduid", niet_gevonden: "Niet gevonden" } as const;

function markerIcon(item: Item, selected: boolean) {
  const el = document.createElement("span");
  el.className = `gv-marker${selected ? " is-selected" : ""}${item.location ? "" : " is-other"}`;
  el.textContent = item.label;
  if (item.color && HEX.test(item.color)) el.style.background = item.color;
  return L.divIcon({ className: "gv-marker-wrap", html: el, iconSize: [54, 26], iconAnchor: [27, 13], popupAnchor: [0, -14] });
}

function popupOf(item: Item, editable: boolean, again: (item: Item) => void) {
  const root = document.createElement("div");
  root.className = "kid-popup";
  const add = (tag: string, text: string, className?: string) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    root.append(el);
    return el;
  };
  add("p", `Nr. ${item.label}`, "kid-popup-nr");
  add("strong", addressText(item));
  add("p", item.associationName, "kid-popup-muted");
  if (item.location) {
    add("p", `${item.location.approved} goedgekeurde ${item.location.approved === 1 ? "inschrijving" : "inschrijvingen"} · ${item.location.public ? "openbaar op de kaart" : "nog niet openbaar"}`, "kid-popup-count");
    if (item.location.geoStatus) add("p", `${GEO_LABELS[item.location.geoStatus]}${item.location.geoDetail ? ` – ${item.location.geoDetail}` : ""}`, "kid-popup-status");
  } else add("p", "Openbare locatie van een andere wijk.", "kid-popup-muted");
  if (item.participants.length) {
    const list = document.createElement("ul");
    for (const r of item.participants) {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = garageHref("deelnemers", r.id);
      link.textContent = `${r.firstName} ${r.lastName}`;
      li.append(link, ` · ${r.email}${r.phone ? ` · ${r.phone}` : ""}`);
      list.append(li);
    }
    root.append(list);
  }
  if (editable && item.location) {
    add("p", "Sleep de marker om de locatie te corrigeren.", "kid-popup-muted");
    const actions = document.createElement("div");
    actions.className = "kid-popup-actions";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-small btn-quiet";
    button.textContent = item.location.geoStatus === "handmatig" ? "Automatisch opnieuw opzoeken" : "Opnieuw opzoeken";
    button.addEventListener("click", () => again(item));
    actions.append(button);
    root.append(actions);
  }
  return root;
}

export default function GarageKaart({ ctx }: { ctx: GarageContext }) {
  const { me, event, associations } = ctx;
  const year = event!.year;
  const personal = seesPersonal(me);
  const [data, setData] = useState<{ locations: GarageLocation[]; others: PublicMapLocation[] } | null>(null);
  const [regs, setRegs] = useState<GarageRegistration[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [wijk, setWijk] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [placing, setPlacing] = useState<Item | null>(null);
  const [full, setFull] = useState(false);

  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const alive = useRef(true);
  const run = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [fresh, registrations] = await Promise.all([garage.map(year), personal ? garage.registrations(year) : Promise.resolve([])]);
      if (!alive.current) return null;
      setData(fresh);
      setRegs(registrations);
      return fresh;
    } catch (e) {
      if (alive.current) setError(describeError(e));
      return null;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [year, personal]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      run.current++;
    };
  }, [load]);

  // De kaart: één keer opgebouwd, met dezelfde OpenStreetMap-tegels en bronvermelding als de andere kaarten.
  useEffect(() => {
    if (!box.current) return;
    const created = L.map(box.current, { zoomSnap: 0.5, scrollWheelZoom: true });
    osmTiles().addTo(created);
    layer.current = L.layerGroup().addTo(created);
    created.fitBounds(routeBounds, { padding: [18, 18] });
    map.current = created;
    return () => {
      created.remove();
      map.current = layer.current = null;
      markers.current.clear();
    };
  }, []);

  const items = useMemo<Item[]>(() => {
    if (!data) return [];
    const byLocation = new Map<number, GarageRegistration[]>();
    for (const r of regs) if (r.location && r.status !== "geannuleerd") byLocation.set(r.location.id, [...(byLocation.get(r.location.id) ?? []), r]);
    const own: Item[] = data.locations.map((l) => ({
      key: `l${l.id}`,
      label: l.label,
      street: l.street,
      number: l.houseNumber,
      box: l.box,
      associationId: l.associationId,
      associationName: associations.find((a) => a.id === l.associationId)?.name ?? l.associationId,
      color: associations.find((a) => a.id === l.associationId)?.color ?? null,
      lat: l.lat,
      lon: l.lon,
      location: l,
      participants: byLocation.get(l.id) ?? [],
    }));
    const other: Item[] = data.others.map((o) => ({
      key: `o${o.label}`,
      label: o.label,
      street: o.street,
      number: o.number,
      box: o.box,
      associationId: associations.find((a) => a.name === o.association)?.id ?? null,
      associationName: o.association,
      color: o.color,
      lat: o.lat,
      lon: o.lon,
      location: null,
      participants: [],
    }));
    return [...own, ...other];
  }, [data, regs, associations]);

  const visible = useMemo(() => {
    const q = fold(query.trim());
    return items.filter((i) => {
      if (wijk && i.associationId !== wijk) return false;
      if (!q) return true;
      const names = i.participants.map((r) => `${r.firstName} ${r.lastName}`).join(" ");
      return fold(`${i.label} ${addressText(i)} ${names}`).includes(q);
    });
  }, [items, query, wijk]);

  const fit = useCallback((list: Item[]) => {
    const points = list.filter(onMap).map((i) => L.latLng(i.lat!, i.lon!));
    map.current?.fitBounds(points.length ? L.latLngBounds(points) : routeBounds, { padding: [40, 40], maxZoom: 17 });
  }, []);

  const again = useCallback(
    async (item: Item) => {
      if (!item.location) return;
      map.current?.closePopup();
      setError(null);
      try {
        if (item.location.geoStatus === "handmatig") await garage.resetPosition(item.location.id);
        await garage.geocode(year, [item.location.id]);
        await load();
      } catch (e) {
        setError(describeError(e));
      }
    },
    [year, load],
  );

  const editableOf = useCallback((i: Item) => i.location !== null && canEditAssociation(me, i.associationId), [me]);

  // Markers opnieuw tekenen bij andere gegevens of filters.
  useEffect(() => {
    const group = layer.current;
    if (!group) return;
    group.clearLayers();
    markers.current.clear();
    for (const item of visible) {
      if (!onMap(item)) continue;
      const editable = editableOf(item);
      const marker = L.marker([item.lat!, item.lon!], {
        icon: markerIcon(item, false),
        title: `Nr. ${item.label} · ${addressText(item)}`,
        alt: `Nr. ${item.label}, ${addressText(item)}`,
        draggable: editable,
        riseOnHover: true,
      })
        .bindPopup(() => popupOf(item, editable, (i) => void again(i)), { maxWidth: 320 })
        .on("click", () => setSelected(item.key))
        .addTo(group);
      if (editable && item.location) {
        const locationId = item.location.id;
        marker.on("dragend", async () => {
          const at = marker.getLatLng();
          setError(null);
          try {
            await garage.setPosition(locationId, at.lat, at.lng);
          } catch (e) {
            setError(describeError(e));
          }
          await load();
        });
      }
      markers.current.set(item.key, marker);
    }
  }, [visible, editableOf, again, load]);

  useEffect(() => {
    for (const item of visible) {
      const marker = markers.current.get(item.key);
      if (!marker) continue;
      marker.setIcon(markerIcon(item, item.key === selected));
      marker.setZIndexOffset(item.key === selected ? 1000 : 0);
    }
  }, [selected, visible]);

  // Automatisch inzoomen op de getoonde locaties: bij de eerste lading en als zoekterm of wijk verandert.
  const loaded = data !== null;
  useEffect(() => {
    if (loaded) fit(visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, query, wijk]);

  // Een locatie zonder positie met de hand aanduiden: de volgende klik op de kaart.
  useEffect(() => {
    const m = map.current;
    if (!m || !placing?.location) return;
    const container = m.getContainer();
    container.classList.add("is-placing");
    const locationId = placing.location.id;
    const click = async (e: L.LeafletMouseEvent) => {
      setPlacing(null);
      try {
        await garage.setPosition(locationId, e.latlng.lat, e.latlng.lng);
        await load();
      } catch (err) {
        setError(describeError(err));
      }
    };
    m.once("click", click);
    return () => {
      m.off("click", click);
      container.classList.remove("is-placing");
    };
  }, [placing, load]);

  // Volledig scherm: de kaartruimte vult het venster (ook op een iPhone, die de Fullscreen API niet kent). Escape sluit.
  useEffect(() => {
    map.current?.invalidateSize();
    if (!full) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [full]);

  // Alle nog niet opgezochte adressen van de eigen wijken opzoeken, in kleine porties.
  const todo = items.filter((i) => i.location && i.location.geoStatus === null && editableOf(i)).length;
  async function lookupAll() {
    const mine = ++run.current;
    setError(null);
    try {
      for (let round = 0; round < 60; round++) {
        const result = await garage.geocode(year);
        if (mine !== run.current || !alive.current) return;
        const fresh = await load();
        const left = fresh?.locations.filter((l) => l.geoStatus === null).length ?? 0;
        setProgress(left ? `Adressen opzoeken bij Digitaal Vlaanderen… nog ${left}` : null);
        if (!result.remaining || !left) break;
        if (result.failed && !result.checked) throw new Error("De geolocatiedienst gaf geen antwoord.");
      }
    } catch (e) {
      if (mine === run.current && alive.current) setError(describeError(e));
    } finally {
      if (mine === run.current && alive.current) setProgress(null);
    }
  }

  function choose(item: Item) {
    setSelected(item.key);
    const marker = markers.current.get(item.key);
    if (marker && map.current) {
      map.current.setView(marker.getLatLng(), Math.max(map.current.getZoom(), 17));
      marker.openPopup();
      box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  // Aantallen per wijk en per straat, van wat nu getoond wordt.
  const perWijk = useMemo(() => {
    const rows = new Map<string, { name: string; locations: number; participants: number }>();
    for (const i of visible) {
      const row = rows.get(i.associationName) ?? { name: i.associationName, locations: 0, participants: 0 };
      row.locations++;
      row.participants += i.location?.approved ?? 0;
      rows.set(i.associationName, row);
    }
    return [...rows.values()];
  }, [visible]);
  const perStraat = useMemo(() => {
    const rows = new Map<string, { street: string; locations: number; participants: number }>();
    for (const i of visible) {
      const row = rows.get(i.street) ?? { street: i.street, locations: 0, participants: 0 };
      row.locations++;
      row.participants += i.location?.approved ?? 0;
      rows.set(i.street, row);
    }
    return [...rows.values()].sort((a, b) => a.street.localeCompare(b.street, "nl"));
  }, [visible]);

  const withoutPosition = visible.filter((i) => !onMap(i));
  const legend = associations.filter((a) => a.color && HEX.test(a.color));

  return (
    <section className="panel map-panel" aria-labelledby="gk-title">
      <PanelHead id="gk-title" title="Deelnemers op kaart" hint="Eén marker per verkooplocatie, met het deelnemersnummer. Locaties: Adressenregister via de geolocatiedienst van Digitaal Vlaanderen.">
        <button type="button" className="btn btn-small btn-quiet" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          Vernieuwen
        </button>
      </PanelHead>
      <ErrorNote>{error}</ErrorNote>
      {!data && !error && <p className="muted">Locaties laden…</p>}
      {progress && <p className="note" role="status">{progress}</p>}
      {!personal && data && <p className="note">Je ziet alleen de openbare locaties, zonder gegevens van deelnemers.</p>}

      <div className="filters map-filters">
        <label className="field search">
          <span>Zoeken op {personal ? "naam, adres of nummer" : "adres of nummer"}</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="bv. O-012 of Hemelrijkstraat" autoComplete="off" />
        </label>
        <label className="field">
          <span>Wijk</span>
          <select value={wijk} onChange={(e) => setWijk(e.target.value)}>
            <option value="">Alle wijken</option>
            {associations.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {todo > 0 && (
          <button type="button" className="btn btn-small" onClick={() => void lookupAll()} disabled={!!progress}>
            <Search size={15} aria-hidden="true" />
            Adressen opzoeken ({todo})
          </button>
        )}
      </div>

      {placing && (
        <p className="note map-placing" role="status">
          Klik op de kaart op de juiste plaats voor nr. {placing.label}, {addressText(placing)}.{" "}
          <button type="button" className="btn btn-small btn-quiet" onClick={() => setPlacing(null)}>
            Annuleren
          </button>
        </p>
      )}

      <div className="map-layout gv-map-layout">
        <div className={`map-box gv-map-box ${full ? "is-full" : ""}`}>
          <div ref={box} className="kid-map" role="region" aria-label="Kaart met de verkooplocaties" />
          <div className="map-actions">
            <button type="button" className="map-chip" onClick={() => fit(visible)}>
              <LocateFixed size={15} aria-hidden="true" />
              Alles tonen
            </button>
            <button type="button" className="map-chip" onClick={() => setFull((v) => !v)} aria-pressed={full}>
              {full ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
              {full ? "Sluiten" : "Volledig scherm"}
            </button>
          </div>
          <div className="map-legend">
            {legend.map((a) => (
              <span key={a.id}>
                <i className="gv-legend-dot" style={{ background: a.color! }} aria-hidden="true" />
                {a.name}
              </span>
            ))}
            <span>Gedimde markers: openbare locaties van een andere wijk</span>
          </div>
        </div>

        <div className="map-list">
          <p className="muted small" aria-live="polite">
            {visible.length === items.length ? `${items.length} ${items.length === 1 ? "locatie" : "locaties"}` : `${visible.length} van ${items.length} locaties`}
          </p>
          {items.length === 0 && data ? (
            <p className="empty">Nog geen goedgekeurde verkooplocaties.</p>
          ) : (
            <ol className="address-list">
              {visible.map((i) => (
                <li key={i.key} className={i.key === selected ? "is-selected" : undefined}>
                  <button type="button" className="address-item" onClick={() => choose(i)} aria-pressed={i.key === selected}>
                    <span className="address-nr gv-nr" style={i.color && HEX.test(i.color) ? { background: i.color } : undefined}>
                      {i.label}
                    </span>
                    <span className="address-main">
                      <strong>{addressText(i)}</strong>
                      <small>
                        {i.associationName}
                        {i.participants.length > 0 && ` · ${i.participants.map((r) => `${r.firstName} ${r.lastName}`).join(", ")}`}
                      </small>
                    </span>
                    {!onMap(i) && <span className="badge badge-warn">Geen positie</span>}
                  </button>
                  {i.key === selected && !onMap(i) && editableOf(i) && (
                    <div className="address-detail">
                      {i.location?.geoDetail && <p className="muted small">{i.location.geoDetail}</p>}
                      <div className="actions">
                        <button type="button" className="btn btn-small" onClick={() => setPlacing(i)}>
                          <LocateFixed size={15} aria-hidden="true" />
                          Aanduiden op de kaart
                        </button>
                        <button type="button" className="btn btn-small btn-quiet" onClick={() => void again(i)}>
                          Opnieuw opzoeken
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {withoutPosition.length > 0 && <p className="muted small">{withoutPosition.length} zonder positie op de kaart.</p>}
        </div>
      </div>

      {data && visible.length > 0 && (
        <div className="gv-counts">
          <div>
            <h3>Per wijk</h3>
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Wijk</th>
                  <th scope="col">Locaties</th>
                  <th scope="col">Goedgekeurde inschrijvingen</th>
                </tr>
              </thead>
              <tbody>
                {perWijk.map((r) => (
                  <tr key={r.name}>
                    <th scope="row">{r.name}</th>
                    <td>{r.locations}</td>
                    <td>{personal || r.participants ? r.participants : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>Per straat ({perStraat.length})</summary>
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Straat</th>
                  <th scope="col">Locaties</th>
                  <th scope="col">Goedgekeurde inschrijvingen</th>
                </tr>
              </thead>
              <tbody>
                {perStraat.map((r) => (
                  <tr key={r.street}>
                    <th scope="row">{r.street}</th>
                    <td>{r.locations}</td>
                    <td>{r.participants || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      )}
    </section>
  );
}

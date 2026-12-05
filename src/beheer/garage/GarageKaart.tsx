// Garageverkoop › Kaart › Interne kaart: de verkooplocaties per wijk, genummerd en gekleurd; bij het openen staan beide
// wijken (of de gekozen wijk) in beeld, ook zonder inschrijvingen. Een marker slepen is een handmatige correctie. Namen en
// contactgegevens in de ballon verschijnen alleen voor wie ze mag zien: de server levert ze alleen voor de eigen wijken (of
// alle wijken met het extra recht). Van een andere wijk alleen de gedeelde locaties (zelfde regels als de openbare kaart,
// ook al vóór die online staat), zonder namen.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "../kaart.css";
import { LocateFixed, Maximize2, Minimize2, RefreshCw, Search } from "lucide-react";
import type { GarageLocation, GarageRegistration, GarageStatus, PublicMapLocation } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { wijkenBounds } from "../../garage/wijk";
import { describeError } from "../client";
import { osmTiles } from "../kaart";
import { garageHref } from "../navigatie";
import { ErrorNote } from "../ui";
import { PanelHead, STATUS_LABELS, canEditAssociation, fold, geoState, isMainRole, seesPersonal, type GarageContext } from "./ui";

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
  // Wat er te koop is (voorvertoning van de publieke kaart).
  categories: string[];
  // Een inschrijving zonder locatie (nog niet goedgekeurd): staat zodra er een betrouwbare positie is op de interne kaart,
  // nooit automatisch op de openbare.
  registration: GarageRegistration | null;
};

const HEX = /^#[0-9a-f]{6}$/i;
const addressText = (i: Pick<Item, "street" | "number" | "box">) => `${i.street} ${i.number}${i.box ? ` bus ${i.box}` : ""}`;
const onMap = (i: Item) => i.lat !== null && i.lon !== null;
const GEO_LABELS = { gevonden: "Locatie gevonden", handmatig: "Handmatig aangeduid", niet_gevonden: "Niet gevonden" } as const;

function markerIcon(item: Item, selected: boolean, preview = false) {
  const el = document.createElement("span");
  const toCheck = item.registration?.status === "te_controleren";
  el.className = `gv-marker${selected ? " is-selected" : ""}${item.location || item.registration || preview ? "" : " is-other"}${item.registration ? " is-registration" : ""}${toCheck ? " is-check" : ""}`;
  el.textContent = item.label;
  if (item.color && HEX.test(item.color)) el.style.background = item.color;
  return L.divIcon({ className: "gv-marker-wrap", html: el, iconSize: [item.registration ? 62 : 54, 26], iconAnchor: [item.registration ? 31 : 27, 13], popupAnchor: [0, -14] });
}

// Eén deelnemer in de ballon: naam vet (bij meerdere een link naar de fiche), status, bellen en mailen met één tik,
// wat er verkocht wordt en het woonadres als dat niet het verkoopadres is.
function personOf(r: GarageRegistration, link: boolean) {
  const el = document.createElement("div");
  el.className = "gv-popup-person";
  const name = document.createElement("strong");
  name.textContent = `${r.firstName} ${r.lastName}`;
  if (link) {
    const a = document.createElement("a");
    a.href = garageHref("deelnemers", r.id);
    a.append(name);
    el.append(a);
  } else el.append(name);
  const line = (text: string, className = "kid-popup-muted") => {
    const p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    el.append(p);
    return p;
  };
  line(`${STATUS_LABELS[r.status]} · ${r.publish && !r.publicationWithdrawnAt ? "mag op de openbare kaart" : "niet publiek"}`);
  const contact = line("", "gv-popup-contact");
  if (r.phone) {
    const tel = document.createElement("a");
    tel.href = `tel:${r.phone.replace(/[^\d+]/g, "")}`;
    tel.textContent = r.phone;
    contact.append(tel);
  }
  if (r.email) {
    const mail = document.createElement("a");
    mail.href = `mailto:${r.email}`;
    mail.textContent = r.email;
    contact.append(mail);
  }
  if (!contact.childElementCount) contact.remove();
  if (r.categories.length) line(`Verkoopt: ${r.categories.join(", ")}`);
  if (r.sale) line(`Woont: ${addressText({ street: r.street, number: r.houseNumber, box: r.box })}`);
  return el;
}

function popupOf(item: Item, editable: boolean, again: (item: Item) => void, preview: boolean) {
  const root = document.createElement("div");
  root.className = "kid-popup";
  const add = (tag: string, text: string, className?: string) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    root.append(el);
    return el;
  };
  add("p", item.registration ? `Inschrijving ${item.registration.reference}` : `Nr. ${item.label}`, "kid-popup-nr");
  add("strong", addressText(item));
  add("p", item.associationName, "kid-popup-muted");
  if (item.registration) {
    const r = item.registration;
    add("p", "Nog niet goedgekeurd: nog geen deelnemersnummer.", "kid-popup-count");
    root.append(personOf(r, false));
    if (r.geo.status === "niet_gevonden" && r.geo.detail) add("p", r.geo.detail, "kid-popup-status is-niet_gevonden");
  } else if (item.location) {
    add("p", `${item.location.approved} goedgekeurde ${item.location.approved === 1 ? "inschrijving" : "inschrijvingen"} · ${item.location.public ? "openbaar op de kaart" : "nog niet openbaar"}`, "kid-popup-count");
    const geo = item.location.geoStatus;
    if (geo === "handmatig") add("p", GEO_LABELS.handmatig, "kid-popup-status");
    if (geo === "niet_gevonden") add("p", `${GEO_LABELS.niet_gevonden}${item.location.geoDetail ? ` – ${item.location.geoDetail}` : ""}`, "kid-popup-status is-niet_gevonden");
  } else if (preview) {
    if (item.categories.length) add("p", `Te koop: ${item.categories.join(", ")}`, "kid-popup-count");
  } else add("p", "Gedeelde verkooplocatie van een andere wijk (zonder namen).", "kid-popup-muted");
  for (const r of item.participants) root.append(personOf(r, item.participants.length > 1));
  const ficheId = item.registration?.id ?? (item.participants.length === 1 ? item.participants[0].id : null);
  const actions = document.createElement("div");
  actions.className = "kid-popup-actions";
  if (ficheId !== null) {
    const fiche = document.createElement("a");
    fiche.className = "btn btn-small";
    fiche.href = garageHref("deelnemers", ficheId);
    fiche.textContent = "Fiche openen";
    actions.append(fiche);
  }
  const handmatig = item.registration ? item.registration.geo.status === "handmatig" : item.location?.geoStatus === "handmatig";
  if (editable && (item.location || item.registration)) {
    add("p", "Sleep de marker om de positie te corrigeren.", "kid-popup-muted");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-small btn-quiet";
    button.textContent = handmatig ? "Automatisch opnieuw opzoeken" : "Opnieuw opzoeken";
    button.addEventListener("click", () => again(item));
    actions.append(button);
  }
  if (actions.childElementCount) root.append(actions);
  return root;
}

// preview = de voorvertoning van de publieke kaart: dezelfde kaart, met alleen wat bezoekers zouden zien (nummer, adres, wijk,
// wat er te koop is), ook vóór de publicatie; geen namen, geen bewerken.
export default function GarageKaart({ ctx, preview = false }: { ctx: GarageContext; preview?: boolean }) {
  const { me, event, associations, colorOf } = ctx;
  const year = event!.year;
  const personal = !preview && seesPersonal(me);
  // De wijken die dit jaar meedoen. De hoofdbeheerder kiest de wijk bovenaan (Beide wijken / Oosthoek / Hemelrijk);
  // een wijkbeheerder kiest hier zelf welke wijk hij op de gezamenlijke kaart wil zien.
  const taking = associations.filter((a) => event!.associations.some((x) => x.id === a.id && x.active));
  const scopeBar = isMainRole(me) && taking.length > 1;
  const [data, setData] = useState<{ locations: GarageLocation[]; others: PublicMapLocation[] } | null>(null);
  const [regs, setRegs] = useState<GarageRegistration[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [ownWijk, setWijk] = useState("");
  const wijk = scopeBar ? ctx.scope : ownWijk;
  const [status, setStatus] = useState<GarageStatus | "">("");
  const [publicFilter, setPublicFilter] = useState("");
  const [noPosition, setNoPosition] = useState(false);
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
      const [fresh, registrations] = await Promise.all([
        preview ? garage.publicMap(year).then((d) => ({ locations: [] as GarageLocation[], others: d.locations })) : garage.map(year),
        personal ? garage.registrations(year) : Promise.resolve([]),
      ]);
      if (!alive.current) return null;
      setData(fresh);
      setRegs(registrations);
      return { fresh, registrations };
    } catch (e) {
      if (alive.current) setError(describeError(e));
      return null;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [year, personal, preview]);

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
    created.fitBounds(wijkenBounds(), { padding: [18, 18] });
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
      color: colorOf(l.associationId),
      lat: l.lat,
      lon: l.lon,
      location: l,
      participants: byLocation.get(l.id) ?? [],
      categories: [],
      registration: null,
    }));
    const other: Item[] = data.others.map((o) => {
      const id = associations.find((a) => a.name === o.association)?.id ?? null;
      return {
        key: `o${o.label}`,
        label: o.label,
        street: o.street,
        number: o.number,
        box: o.box,
        associationId: id,
        associationName: o.association,
        color: id ? colorOf(id) : o.color,
        lat: o.lat,
        lon: o.lon,
        location: null,
        participants: [],
        categories: o.categories,
        registration: null,
      };
    });
    // Inschrijvingen zonder verkooplocatie (nieuw, te controleren, nog niet goedgekeurd): met een betrouwbare positie op de kaart,
    // zonder in de lijst "zonder positie".
    const pending: Item[] = regs
      .filter((r) => r.location === null && r.status !== "geannuleerd")
      .map((r) => {
        const sale = r.sale ?? { street: r.street, houseNumber: r.houseNumber, box: r.box };
        const reliable = geoState(r).reliable;
        const assoc = associations.find((a) => a.id === r.associationId);
        return {
          key: `r${r.id}`,
          label: `#${r.reference.replace(/^.*-/, "")}`,
          street: sale.street,
          number: sale.houseNumber,
          box: sale.box,
          associationId: r.associationId,
          associationName: assoc?.name ?? "Wijk nog te kiezen",
          color: colorOf(r.associationId),
          lat: reliable ? r.geo.lat : null,
          lon: reliable ? r.geo.lon : null,
          location: null,
          participants: [],
          categories: r.categories,
          registration: r,
        };
      });
    return [...own, ...pending, ...other];
  }, [data, regs, associations, colorOf]);

  const visible = useMemo(() => {
    const q = fold(query.trim());
    return items.filter((i) => {
      if (wijk && i.associationId !== wijk) return false;
      if (status) {
        const statuses = i.registration ? [i.registration.status] : i.participants.map((r) => r.status);
        if (!statuses.includes(status)) return false;
      }
      if (publicFilter) {
        const isPublic = i.registration ? i.registration.publish && !i.registration.publicationWithdrawnAt : (i.location?.public ?? true);
        if ((publicFilter === "publiek") !== isPublic) return false;
      }
      if (noPosition && onMap(i)) return false;
      if (!q) return true;
      const names = i.participants.map((r) => `${r.firstName} ${r.lastName}`).join(" ");
      const own = i.registration ? `${i.registration.reference} ${i.registration.firstName} ${i.registration.lastName}` : "";
      return fold(`${i.label} ${addressText(i)} ${names} ${own}`).includes(q);
    });
  }, [items, query, wijk, status, publicFilter, noPosition]);

  // Zonder zoekterm: de gekozen wijk (of beide wijken) volledig in beeld, plus wat erbuiten ligt. Met een zoekterm: de treffers.
  const fit = useCallback(
    (list: Item[], searching = false) => {
      const points = list.filter(onMap).map((i) => L.latLng(i.lat!, i.lon!));
      const area = L.latLngBounds(wijkenBounds(wijk ? [wijk] : taking.map((a) => a.id)));
      const bounds = searching && points.length ? L.latLngBounds(points) : points.reduce((b, p) => b.extend(p), area);
      map.current?.fitBounds(bounds, { padding: [30, 30], maxZoom: 17 });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wijk, taking.map((a) => a.id).join()],
  );

  const again = useCallback(
    async (item: Item) => {
      if (!item.location && !item.registration) return;
      map.current?.closePopup();
      setError(null);
      try {
        if (item.registration) {
          if (item.registration.geo.status === "handmatig") await garage.resetRegistrationPosition(item.registration.id);
          await garage.geocode(year, [], [item.registration.id]);
        } else if (item.location) {
          if (item.location.geoStatus === "handmatig") await garage.resetPosition(item.location.id);
          await garage.geocode(year, [item.location.id]);
        }
        await load();
      } catch (e) {
        setError(describeError(e));
      }
    },
    [year, load],
  );

  const editableOf = useCallback(
    (i: Item) => !preview && (i.location !== null || i.registration !== null) && (i.associationId === null ? isMainRole(me) : canEditAssociation(me, i.associationId)),
    [me, preview],
  );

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
        icon: markerIcon(item, false, preview),
        title: `Nr. ${item.label} · ${addressText(item)}`,
        alt: `Nr. ${item.label}, ${addressText(item)}`,
        draggable: editable,
        riseOnHover: true,
      })
        // Ruimte bovenaan voor de knoppen "Alles tonen" en "Volledig scherm", zodat de ballon er niet onder schuift.
        .bindPopup(() => popupOf(item, editable, (i) => void again(i), preview), { maxWidth: 320, autoPanPaddingTopLeft: L.point(12, 60), autoPanPaddingBottomRight: L.point(12, 40) })
        .on("click", () => setSelected(item.key))
        .addTo(group);
      if (editable && (item.location || item.registration)) {
        const locationId = item.location?.id ?? null;
        const registrationId = item.registration?.id ?? null;
        marker.on("dragend", async () => {
          const at = marker.getLatLng();
          setError(null);
          try {
            if (registrationId !== null) await garage.setRegistrationPosition(registrationId, at.lat, at.lng);
            else if (locationId !== null) await garage.setPosition(locationId, at.lat, at.lng);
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
      marker.setIcon(markerIcon(item, item.key === selected, preview));
      marker.setZIndexOffset(item.key === selected ? 1000 : 0);
    }
  }, [selected, visible]);

  // Automatisch inzoomen op de getoonde locaties: bij de eerste lading en als zoekterm of wijk verandert.
  const loaded = data !== null;
  useEffect(() => {
    if (loaded) fit(visible, query.trim() !== "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, query, wijk]);

  // Een locatie zonder positie met de hand aanduiden: de volgende klik op de kaart.
  useEffect(() => {
    const m = map.current;
    if (!m || !(placing?.location || placing?.registration)) return;
    const container = m.getContainer();
    container.classList.add("is-placing");
    const locationId = placing.location?.id ?? null;
    const registrationId = placing.registration?.id ?? null;
    const click = async (e: L.LeafletMouseEvent) => {
      setPlacing(null);
      try {
        if (registrationId !== null) await garage.setRegistrationPosition(registrationId, e.latlng.lat, e.latlng.lng);
        else if (locationId !== null) await garage.setPosition(locationId, e.latlng.lat, e.latlng.lng);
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
  const todo = items.filter((i) => editableOf(i) && (i.location ? i.location.geoStatus === null : i.registration !== null && i.registration.geo.status === null)).length;
  async function lookupAll() {
    const mine = ++run.current;
    setError(null);
    try {
      for (let round = 0; round < 60; round++) {
        const result = await garage.geocode(year);
        if (mine !== run.current || !alive.current) return;
        const fresh = await load();
        const left =
          (fresh?.fresh.locations.filter((l) => l.geoStatus === null).length ?? 0) +
          (fresh?.registrations.filter((r) => r.location === null && r.status !== "geannuleerd" && r.geo.status === null).length ?? 0);
        setProgress(left ? `Adressen opzoeken… nog ${left}` : null);
        if (!result.remaining || !left) break;
        if (result.failed && !result.checked) throw new Error("Het opzoeken van de adressen lukte nu niet. Probeer het later opnieuw.");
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
      // Zonder animatie: anders verschuift de kaart nog na het openen en valt de ballon deels buiten beeld.
      map.current.setView(marker.getLatLng(), Math.max(map.current.getZoom(), 17), { animate: false });
      marker.openPopup();
      box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  // Aantallen per wijk en per straat, van wat nu getoond wordt.
  const perWijk = useMemo(() => {
    // own = een wijk waarvan je de inschrijvingen ziet; van een gedeelde wijk ken je alleen de locaties (aantal: "–").
    const rows = new Map<string, { name: string; locations: number; participants: number; own: boolean }>();
    for (const i of visible) {
      const row = rows.get(i.associationName) ?? { name: i.associationName, locations: 0, participants: 0, own: false };
      row.locations++;
      row.participants += i.location?.approved ?? 0;
      row.own ||= i.location !== null || i.registration !== null;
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
  const legend = taking.length ? taking : associations;

  return (
    <section className="panel map-panel" aria-labelledby="gk-title">
      <PanelHead
        id="gk-title"
        title={preview ? "Publieke kaart: voorvertoning" : "Interne kaart"}
        hint={
          preview
            ? "Zo zien bezoekers de kaart zodra ze gepubliceerd is: alleen nummer, adres, wijk en wat er te koop is, nooit namen. Alleen goedgekeurde deelnemers die toestemming gaven, staan erop."
            : `Alleen voor het bestuur. Eén marker per verkooplocatie, met het nummer in de kleur van de wijk; klik op een marker voor de gegevens.${
                isMainRole(me) ? "" : " Van de andere wijk zie je de goedgekeurde locaties die op de kaart mogen, zonder namen."
              }`
        }
      >
        <button type="button" className="btn btn-small btn-quiet" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          Vernieuwen
        </button>
      </PanelHead>
      <ErrorNote>{error}</ErrorNote>
      {!data && !error && <p className="muted">Locaties laden…</p>}
      {progress && <p className="note" role="status">{progress}</p>}
      {!preview && !personal && data && <p className="note">Je ziet alleen de openbare locaties, zonder gegevens van deelnemers.</p>}

      <div className="filters map-filters">
        <label className="field search">
          <span>Zoeken op {personal ? "naam, adres of nummer" : "adres of nummer"}</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="bv. O-012 of Hemelrijkstraat" autoComplete="off" />
        </label>
        {!scopeBar && (
          <label className="field">
            <span>Wijk</span>
            <select value={wijk} onChange={(e) => setWijk(e.target.value)}>
              <option value="">Alle wijken</option>
              {legend.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {personal && (
          <label className="field">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as GarageStatus | "")}>
              <option value="">Alle</option>
              {GARAGE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
        )}
        {!preview && (
        <label className="field">
          <span>Publicatie</span>
          <select value={publicFilter} onChange={(e) => setPublicFilter(e.target.value)}>
            <option value="">Alle</option>
            <option value="publiek">Publiek</option>
            <option value="niet">Niet publiek</option>
          </select>
        </label>
        )}
        {!preview && (
        <label className="check">
          <input type="checkbox" checked={noPosition} onChange={(e) => setNoPosition(e.target.checked)} />
          <span>Alleen zonder betrouwbare positie</span>
        </label>
        )}
        {todo > 0 && (
          <button type="button" className="btn btn-small" onClick={() => void lookupAll()} disabled={!!progress}>
            <Search size={15} aria-hidden="true" />
            Adressen opzoeken ({todo})
          </button>
        )}
      </div>

      {placing && (
        <p className="note map-placing" role="status">
          Klik op de kaart op de juiste plaats voor {placing.registration ? `inschrijving ${placing.registration.reference}` : `nr. ${placing.label}`}, {addressText(placing)}.{" "}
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
                <i className="gv-legend-dot" style={{ background: colorOf(a.id) }} aria-hidden="true" />
                {a.name}
              </span>
            ))}
            {!preview && (
              <>
                <span>
                  <i className="gv-legend-dot is-check" aria-hidden="true" />
                  Oranje rand: te controleren
                </span>
                <span>
                  <i className="gv-legend-dot is-registration" aria-hidden="true" />
                  Stippellijn: inschrijving zonder verkooplocatie (nog niet goedgekeurd)
                </span>
                {!isMainRole(me) && <span>Gedimde markers: locaties van de andere wijk</span>}
              </>
            )}
          </div>
        </div>

        <div className="map-list">
          <p className="muted small" aria-live="polite">
            {visible.length === items.length ? `${items.length} ${items.length === 1 ? "locatie" : "locaties"}` : `${visible.length} van ${items.length} locaties`}
          </p>
          {items.length === 0 && data ? (
            <p className="empty">
              {preview
                ? "Nog geen locaties voor de publieke kaart: die komen er zodra deelnemers goedgekeurd zijn."
                : "Nog geen inschrijvingen. Nieuwe deelnemers verschijnen hier vanzelf zodra hun adres gevonden is."}
            </p>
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
                        {i.registration && ` · ${i.registration.reference} · ${STATUS_LABELS[i.registration.status]}${personal ? ` · ${i.registration.firstName} ${i.registration.lastName}` : ""}`}
                        {i.participants.length > 0 && ` · ${i.participants.map((r) => `${r.firstName} ${r.lastName}`).join(", ")}`}
                      </small>
                    </span>
                    {!onMap(i) && <span className="badge badge-warn">Geen betrouwbare positie</span>}
                  </button>
                  {i.key === selected && !onMap(i) && editableOf(i) && (
                    <div className="address-detail">
                      {(i.location?.geoDetail ?? i.registration?.geo.detail) && <p className="muted small">{i.location?.geoDetail ?? i.registration?.geo.detail}</p>}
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
          {!preview && withoutPosition.length > 0 && <p className="muted small">{withoutPosition.length} zonder betrouwbare positie: zie het overzicht onder de kaart.</p>}
        </div>
      </div>

      {!preview && withoutPosition.length > 0 && (
        <section className="gv-nopos" aria-labelledby="gk-nopos">
          <h3 id="gk-nopos">Zonder betrouwbare positie ({withoutPosition.length})</h3>
          <p className="muted small">
            Het adres is nog niet opgezocht, werd niet gevonden of de dienst gaf geen betrouwbare plaats. Zoek opnieuw op of duid de plaats zelf aan op de kaart;
            zonder positie komt een verkooplocatie niet op de kaart.
          </p>
          <ul className="gv-rows">
            {withoutPosition.map((i) => {
              const geoText = i.registration ? geoState(i.registration).text : i.location?.geoStatus ? (GEO_LABELS[i.location.geoStatus] ?? "") : "Nog niet opgezocht";
              const ficheId = i.registration?.id ?? (i.participants.length === 1 ? i.participants[0].id : null);
              return (
                <li key={i.key} className="gv-row">
                  <div className="gv-row-main">
                    <div className="gv-row-head">
                      <strong>{addressText(i)}</strong>
                      <span className="muted small">{i.registration ? i.registration.reference : `Nr. ${i.label}`}</span>
                      {i.registration && <span className="badge badge-muted">{STATUS_LABELS[i.registration.status]}</span>}
                    </div>
                    <span className="gv-row-sub muted small">
                      {i.associationName} · {geoText}
                    </span>
                  </div>
                  <div className="actions gv-row-actions">
                    {editableOf(i) && (
                      <>
                        <button type="button" className="btn btn-small" onClick={() => setPlacing(i)}>
                          <LocateFixed size={15} aria-hidden="true" />
                          Aanduiden op de kaart
                        </button>
                        <button type="button" className="btn btn-small btn-quiet" onClick={() => void again(i)}>
                          Opnieuw opzoeken
                        </button>
                      </>
                    )}
                    {ficheId !== null && (
                      <a className="btn btn-small btn-quiet" href={garageHref("deelnemers", ficheId)}>
                        Fiche openen
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!preview && data && visible.length > 0 && (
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
                    <td>{r.own ? r.participants : "–"}</td>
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

// Garageverkoop-beheer (#garage/<onderdeel>): kiest het jaar bovenaan en toont het gekozen onderdeel. Wat een rol mag zien
// beperkt het menu (src/beheer/navigatie.ts); de server beslist bij elke aanvraag zelf.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { shortName } from "../../communicatie/verbinding";
import type { AdminMe, Association, GarageEvent } from "../../garage/api";
import { garage } from "../../garage/client";
import { associationColors } from "../../garage/flyer/gegevens";
import { describeError } from "../client";
import { garageTabsFor, type GarageView } from "../navigatie";
import { ErrorNote } from "../ui";
import { GarageDashboard } from "./GarageDashboard";
import { GarageHistoriek } from "./GarageHistoriek";
import { GarageInschrijvingen } from "./GarageInschrijvingen";
import { GarageInstellingen } from "./GarageInstellingen";
import { GarageJaarplanning, GeenJaar } from "./GarageJaarplanning";
import { AutoBevestiging, GarageMailverbindingen } from "./GarageMailverbindingen";
import { GarageStraten } from "./GarageStraten";
import { GarageVerkoopkaart } from "./GarageVerkoopkaart";
import { GarageWijken } from "./GarageWijken";
import { EVENT_STATUS_LABELS, NO_WIJK_COLOR, WijkDot, eventDateText, isMainRole, type GarageContext } from "./ui";

// Leaflet, de flyer en de mailmodule pas laden als ze geopend worden. Communicatie gebruikt dezelfde module als
// Vereniging › Communicatie (met dit jaar als context); de deelnemersfiche toont de berichten van één deelnemer.
const GarageKaart = lazy(() => import("./GarageKaart"));
const GarageCommunicatie = lazy(() => import("./GarageCommunicatie"));
const FlyerGenerator = lazy(() => import("../../garage/flyer/FlyerGenerator"));

const lazyView = (node: ReactNode) => <Suspense fallback={<p className="muted">Laden…</p>}>{node}</Suspense>;

// Het laatst gekozen jaar en de gekozen wijk blijven gekozen als je naar een ander onderdeel gaat en terugkomt.
let lastYear: number | null = null;
let lastScope = "";

export default function GarageApp({ me, view, id, query }: { me: AdminMe; view: GarageView; id: number | null; query: URLSearchParams }) {
  const [events, setEvents] = useState<GarageEvent[] | null>(null);
  const [associations, setAssociations] = useState<Association[]>([]);
  const [year, setYear] = useState<number | null>(lastYear);
  const [scope, setScope] = useState(isMainRole(me) ? lastScope : "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    lastScope = scope;
  }, [scope]);
  const colors = useMemo(() => associationColors(associations), [associations]);
  const colorOf = useCallback(
    (id: string | null) => (id === null ? NO_WIJK_COLOR : (colors.get(associations.find((a) => a.id === id)?.name ?? "") ?? NO_WIJK_COLOR)),
    [colors, associations],
  );

  const reloadEvents = useCallback(async () => {
    try {
      const list = await garage.events();
      setEvents(list);
      setError(null);
    } catch (e) {
      setError(describeError(e));
      setEvents((current) => current ?? []);
    }
  }, []);
  const reloadAssociations = useCallback(async () => {
    try {
      setAssociations(await garage.associations());
    } catch (e) {
      setError(describeError(e));
    }
  }, []);
  useEffect(() => {
    void reloadEvents();
    void reloadAssociations();
  }, [reloadEvents, reloadAssociations]);

  // Het gekozen jaar bestaat (nog) niet of er is er nog geen gekozen: het nieuwste.
  const event = events?.find((e) => e.year === year) ?? events?.[0] ?? null;
  useEffect(() => {
    lastYear = event?.year ?? null;
  }, [event?.year]);

  const onEvent = useCallback(
    (updated: GarageEvent) => setEvents((list) => (list ? list.map((e) => (e.id === updated.id ? updated : e)) : list)),
    [],
  );

  if (events === null) return <p className="muted">Garageverkoop laden…</p>;

  const main = isMainRole(me);
  // De wijken die dit jaar meedoen (zonder jaar: alle actieve wijken).
  const taking = associations.filter((a) => (event ? event.associations.some((x) => x.id === a.id && x.active) : a.active));
  const ctx: GarageContext = { me, event, events, associations, scope, colorOf, selectYear: setYear, onEvent, reloadAssociations, reloadEvents };
  // Onderdelen die zonder jaar niets te tonen hebben: daar staat dan meteen het formulier om het jaar aan te maken.
  const needsYear: GarageView[] = ["dashboard", "instellingen", "inschrijvingen", "deelnemers", "kaart", "communicatie", "verzendhistoriek", "verkoopkaart", "flyer"];
  const body = !event && needsYear.includes(view) ? <GeenJaar ctx={ctx} /> : screen(view, ctx, id, query);
  // De schermen van het gekozen onderdeel (bv. Instellingen: Evenement, Wijken, Straten) als tabbladen.
  const tabs = garageTabsFor(view, me.role);
  // De wijkkeuze geldt voor het overzicht, de inschrijvingen en de kaart.
  const scoped: GarageView[] = ["dashboard", "inschrijvingen", "deelnemers", "kaart"];
  const own = me.associationId ? associations.find((a) => a.id === me.associationId) : undefined;

  return (
    <div className="garage">
      <div className="garage-bar">
        <p className="garage-event">
          {event ? (
            <>
              <strong>{event.title}</strong>
              <span>{eventDateText(event)}</span>
              {!event.dateConfirmed && event.eventDate && <span className="badge badge-warn">Datum voorlopig</span>}
            </>
          ) : (
            <strong>Nog geen garageverkoopjaar</strong>
          )}
        </p>
        <div className="garage-pick">
          {event && main && taking.length > 1 && scoped.includes(view) && (
            <div className="stats-period garage-scope" role="group" aria-label="Welke wijk tonen">
              <button type="button" className="btn btn-small" aria-pressed={scope === ""} onClick={() => setScope("")}>
                Beide wijken
              </button>
              {taking.map((a) => (
                <button key={a.id} type="button" className="btn btn-small" aria-pressed={scope === a.id} onClick={() => setScope(a.id)}>
                  <WijkDot color={colorOf(a.id)} />
                  {shortName(a.name)}
                </button>
              ))}
            </div>
          )}
          {!main && own && (
            <span className="garage-own">
              <WijkDot color={colorOf(own.id)} />
              {own.name}
            </span>
          )}
          {events.length > 1 && (
            <label className="field garage-year">
              <span className="sr-only">Jaar</span>
              <select value={event?.year ?? ""} onChange={(e) => setYear(Number(e.target.value))}>
                {events.map((e) => (
                  <option key={e.id} value={e.year}>
                    {e.year} · {EVENT_STATUS_LABELS[e.status]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>
      {tabs.length > 0 && (
        <nav className="garage-tabs" aria-label="Schermen van dit onderdeel">
          {tabs.map((t) => (
            <a key={t.view} href={t.href} aria-current={t.current ? "page" : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
      )}
      <ErrorNote>{error}</ErrorNote>
      {body}
    </div>
  );
}

function screen(view: GarageView, ctx: GarageContext, id: number | null, query: URLSearchParams) {
  const { event } = ctx;
  switch (view) {
    case "dashboard":
      return <GarageDashboard ctx={ctx} />;
    case "instellingen":
      return <GarageInstellingen ctx={ctx} />;
    case "planning":
      return <GarageJaarplanning ctx={ctx} />;
    case "wijken":
      return <GarageWijken ctx={ctx} />;
    case "straten":
      return <GarageStraten ctx={ctx} />;
    case "mail":
      return <GarageMailverbindingen ctx={ctx} />;
    case "communicatie":
      return (
        event && (
          <>
            <AutoBevestiging ctx={ctx} />
            {lazyView(<GarageCommunicatie key={`${event.id}-${view}`} eventId={event.id} mode="overzicht" />)}
          </>
        )
      );
    case "verzendhistoriek":
      return event && lazyView(<GarageCommunicatie key={`${event.id}-${view}`} eventId={event.id} mode="historiek" />);
    case "inschrijvingen":
      return <GarageInschrijvingen ctx={ctx} initialStatus={query.get("status")} />;
    case "deelnemers":
      return <GarageInschrijvingen ctx={ctx} initialStatus={null} openId={id} />;
    case "kaart":
      return lazyView(<GarageKaart key={event?.id} ctx={ctx} />);
    case "verkoopkaart":
      return <GarageVerkoopkaart ctx={ctx} />;
    case "flyer":
      return event && lazyView(<FlyerGenerator eventId={event.id} />);
    case "historiek":
      return <GarageHistoriek ctx={ctx} />;
  }
}

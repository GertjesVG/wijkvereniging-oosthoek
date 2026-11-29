// Garageverkoop › Dashboard (ontwerp §15): tellingen voor beide wijken zonder namen of adressen van deelnemers.
import { Mail, RefreshCw } from "lucide-react";
import type { GarageEvent, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { commHref, garageHref } from "../navigatie";
import { ErrorNote, formatDateTime } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, REGISTRATION_STATE_LABELS, STATUS_LABELS, eventDateText, useLoad, type GarageContext } from "./ui";

// Wat er hierna van vanzelf of door een beheerder moet gebeuren, uit de instellingen van het jaar.
function nextAction(event: GarageEvent, now = new Date().toISOString()): string {
  const steps: { at: string; text: string }[] = [];
  if (event.status === "gepland") {
    if (event.period) {
      steps.push({ at: event.period.opensAt, text: "Inschrijven opent" }, { at: event.period.closesAt, text: "Inschrijven sluit" });
    }
    if (event.mapPublishAt && !event.mapPublishedAt) steps.push({ at: event.mapPublishAt, text: "De verkoopkaart wordt openbaar" });
  }
  if (event.eventDate) steps.push({ at: `${event.eventDate}T${event.startTime ?? "00:00"}`, text: "De Garageverkoop zelf" });
  const next = steps.filter((s) => s.at > now).sort((a, b) => a.at.localeCompare(b.at))[0];
  if (next) return `${next.text}: ${formatDateTime(next.at)}`;
  if (event.status === "concept") return "Nog niets gepland: zet het jaar op Gepland bij Evenementinstellingen.";
  return "Geen geplande actie meer.";
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function GarageDashboard({ ctx }: { ctx: GarageContext }) {
  const { me, event } = ctx;
  const year = event!.year;
  const dash = useLoad(() => garage.dashboard(year), [year]);
  // Straten tellen uit de kaartgegevens (volle locaties van de eigen wijken, van de rest alleen wat openbaar is).
  const map = useLoad(() => garage.map(year), [year]);
  // Het logboek kent geen persoonsgegevens; alleen lezen krijgt het niet.
  const canLog = me.role !== "alleen_lezen";
  const log = useLoad(() => (canLog ? garage.log() : Promise.resolve([])), [canLog]);

  const d = dash.data;
  const totals = (d?.associations ?? []).reduce(
    (t, a) => {
      for (const s of GARAGE_STATUSES) t.status[s] += a.byStatus[s];
      t.locations += a.locations;
      t.publicLocations += a.publicLocations;
      t.withoutPosition += a.withoutPosition;
      return t;
    },
    { status: Object.fromEntries(GARAGE_STATUSES.map((s) => [s, 0])) as Record<GarageStatus, number>, locations: 0, publicLocations: 0, withoutPosition: 0 },
  );
  const registered = (a: { byStatus: Record<GarageStatus, number> }) => GARAGE_STATUSES.filter((s) => s !== "geannuleerd").reduce((n, s) => n + a.byStatus[s], 0);
  const toCheck = (d?.unassigned ?? 0) + totals.status.te_controleren;
  const streets = map.data ? new Set([...map.data.locations.map((l) => l.street), ...map.data.others.map((l) => l.street)].map((s) => s.toLowerCase())).size : null;
  const recent = (log.data ?? []).filter((l) => l.eventId === event!.id).slice(0, 8);

  return (
    <>
      <section className="panel" aria-labelledby="gd-title">
        <PanelHead id="gd-title" title="Overzicht" hint="Tellingen voor beide wijken. Zonder namen, e-mailadressen of adressen van deelnemers.">
          {me.role !== "alleen_lezen" && (
            <a className="btn btn-small" href={commHref("berichten", event!.id)}>
              <Mail size={15} aria-hidden="true" />
              Mail aan de deelnemers
            </a>
          )}
          <button type="button" className="btn btn-small btn-quiet" onClick={() => { void dash.reload(); void map.reload(); void log.reload(); }} disabled={dash.loading}>
            <RefreshCw size={15} aria-hidden="true" />
            Vernieuwen
          </button>
        </PanelHead>
        <ErrorNote>{dash.error}</ErrorNote>
        {!d && !dash.error && <p className="muted">Cijfers laden…</p>}
        {d && (
          <>
            <dl className="stats">
              <Stat label="Inschrijvingen" value={d.total - totals.status.geannuleerd} hint={totals.status.geannuleerd ? `en ${totals.status.geannuleerd} geannuleerd` : "zonder geannuleerde"} />
              <Stat label="Bevestigde verkooplocaties" value={totals.locations} hint={`${totals.publicLocations} openbaar op de kaart`} />
              {d.associations.map((a) => (
                <Stat key={a.id} label={`Deelnemers ${a.name}`} value={registered(a)} hint={a.active ? undefined : "doet dit jaar niet mee"} />
              ))}
              <Stat label="Deelnemende straten" value={streets ?? "–"} hint={map.error ? "kaartgegevens niet beschikbaar" : "met een verkooplocatie"} />
              <Stat label="Nog te controleren adressen" value={toCheck} hint={d.unassigned ? `${d.unassigned} zonder vaste wijk` : "wijk of adres onzeker"} />
            </dl>
            {toCheck > 0 && me.role !== "alleen_lezen" && (
              <p className="note">
                {toCheck} {toCheck === 1 ? "inschrijving moet" : "inschrijvingen moeten"} nagekeken worden.{" "}
                <a href={garageHref("inschrijvingen", null, { status: "te_controleren" })}>Naar de te controleren inschrijvingen</a>
              </p>
            )}
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="gd-status">
        <h2 id="gd-status">Status van dit jaar</h2>
        <dl className="gv-facts">
          <div>
            <dt>Evenement</dt>
            <dd>
              <span className={`badge badge-${event!.status === "gepland" ? "ok" : event!.status === "concept" ? "warn" : "muted"}`}>{EVENT_STATUS_LABELS[event!.status]}</span>{" "}
              {eventDateText(event!)}
            </dd>
          </div>
          <div>
            <dt>Inschrijven</dt>
            <dd>
              <span className={`badge badge-${event!.registration === "open" ? "ok" : event!.registration === "upcoming" ? "warn" : "muted"}`}>
                {REGISTRATION_STATE_LABELS[event!.registration]}
              </span>
            </dd>
          </div>
          <div>
            <dt>Verkoopkaart</dt>
            <dd>
              <span className={`badge badge-${event!.mapPublic ? "ok" : "muted"}`}>{event!.mapPublic ? "Openbaar" : "Niet openbaar"}</span>
              {!event!.mapPublic && event!.mapPublishAt && <small className="muted"> gepland: {formatDateTime(event!.mapPublishAt)}</small>}
            </dd>
          </div>
          <div>
            <dt>Flyer</dt>
            <dd>
              <span className={`badge badge-${event!.flyerPublishedAt ? "ok" : "muted"}`}>{event!.flyerPublishedAt ? "Gepubliceerd" : "Niet gepubliceerd"}</span>
            </dd>
          </div>
          <div>
            <dt>Volgende geplande actie</dt>
            <dd>{nextAction(event!)}</dd>
          </div>
        </dl>
      </section>

      {d && (
        <section className="panel" aria-labelledby="gd-wijken">
          <h2 id="gd-wijken">Inschrijvingsstatus per wijk</h2>
          <div className="table-wrap">
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Wijk</th>
                  {GARAGE_STATUSES.map((s) => (
                    <th scope="col" key={s}>
                      {STATUS_LABELS[s]}
                    </th>
                  ))}
                  <th scope="col">Locaties</th>
                  <th scope="col">Openbaar</th>
                  <th scope="col">Zonder positie</th>
                  <th scope="col">Niet publiek</th>
                  <th scope="col">Ingetrokken</th>
                </tr>
              </thead>
              <tbody>
                {d.associations.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">{a.name}</th>
                    {GARAGE_STATUSES.map((s) => (
                      <td key={s}>{a.byStatus[s]}</td>
                    ))}
                    <td>{a.locations}</td>
                    <td>{a.publicLocations}</td>
                    <td>{a.withoutPosition}</td>
                    <td>{a.notPublic}</td>
                    <td>{a.withdrawn}</td>
                  </tr>
                ))}
                {d.unassigned > 0 && (
                  <tr>
                    <th scope="row">Wijk nog te kiezen</th>
                    <td colSpan={GARAGE_STATUSES.length + 5}>{d.unassigned}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canLog && (
        <section className="panel" aria-labelledby="gd-recent">
          <h2 id="gd-recent">Recente wijzigingen</h2>
          <p className="muted small">Wie wat deed, zonder gegevens van deelnemers. Alleen binnen je toegekende rechten.</p>
          <ErrorNote>{log.error}</ErrorNote>
          {log.data && recent.length === 0 && <p className="empty">Nog geen wijzigingen voor dit jaar.</p>}
          {recent.length > 0 && (
            <ul className="gv-log">
              {recent.map((l) => (
                <li key={l.id}>
                  <span className="muted small">{formatDateTime(l.at)}</span> <strong>{l.action}</strong>
                  <span className="muted small"> · {l.userName ?? "bezoeker of verenigingswachtwoord"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

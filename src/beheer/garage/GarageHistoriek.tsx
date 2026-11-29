// Garageverkoop › Historiek (opdracht §17): vorige jaren in cijfers en het logboek, zonder persoonsgegevens.
import { useState } from "react";
import type { GarageDashboard } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { ErrorNote, formatDateTime } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, eventDateText, useLoad, type GarageContext } from "./ui";

const sum = (d: GarageDashboard | null | undefined, pick: (a: GarageDashboard["associations"][number]) => number) =>
  d ? d.associations.reduce((n, a) => n + pick(a), 0) : null;

export function GarageHistoriek({ ctx }: { ctx: GarageContext }) {
  const { me, events, associations } = ctx;
  // Cijfers per jaar: één aanvraag per jaar (er zijn er maar een handvol); een jaar dat mislukt blijft leeg.
  const years = events.map((e) => e.year).join(",");
  const stats = useLoad(async () => {
    const out: Record<number, GarageDashboard | null> = {};
    await Promise.all(
      events.map(async (e) => {
        out[e.year] = await garage.dashboard(e.year).catch(() => null);
      }),
    );
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [years]);
  const canLog = me.role !== "alleen_lezen";
  const log = useLoad(() => (canLog ? garage.log() : Promise.resolve([])), [canLog]);
  const [eventFilter, setEventFilter] = useState("");
  const shown = (log.data ?? []).filter((l) => !eventFilter || l.eventId === eventFilter);

  return (
    <>
      <section className="panel" aria-labelledby="gh-title">
        <PanelHead id="gh-title" title="Vorige jaren" hint="Cijfers zonder naam, e-mailadres of adres." />
        {events.length === 0 ? (
          <p className="empty">Nog geen Garageverkoopjaren.</p>
        ) : (
          <div className="table-wrap">
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Jaar</th>
                  <th scope="col">Datum</th>
                  <th scope="col">Status</th>
                  <th scope="col">Inschrijvingen</th>
                  <th scope="col">Goedgekeurd of bevestigd</th>
                  <th scope="col">Geannuleerd</th>
                  <th scope="col">Verkooplocaties</th>
                  {associations.map((a) => (
                    <th scope="col" key={a.id}>
                      {a.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {events.map((e) => {
                  const d = stats.data?.[e.year];
                  const approved = (a: GarageDashboard["associations"][number]) => a.byStatus.goedgekeurd + a.byStatus.bevestigd;
                  return (
                    <tr key={e.id}>
                      <th scope="row">{e.year}</th>
                      <td>{eventDateText(e)}</td>
                      <td>{EVENT_STATUS_LABELS[e.status]}</td>
                      <td>{d ? d.total - (sum(d, (a) => a.byStatus.geannuleerd) ?? 0) : "–"}</td>
                      <td>{sum(d, approved) ?? "–"}</td>
                      <td>{sum(d, (a) => a.byStatus.geannuleerd) ?? "–"}</td>
                      <td>{sum(d, (a) => a.locations) ?? "–"}</td>
                      {associations.map((a) => {
                        const row = d?.associations.find((x) => x.id === a.id);
                        return <td key={a.id}>{row ? GARAGE_STATUSES.filter((s) => s !== "geannuleerd").reduce((n, s) => n + row.byStatus[s], 0) : "–"}</td>;
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ErrorNote>{stats.error}</ErrorNote>
      </section>

      {canLog && (
        <section className="panel" aria-labelledby="gh-log">
          <PanelHead id="gh-log" title="Logboek" hint="Wie wat deed en wanneer. Zonder namen of gegevens van deelnemers; de laatste 500 gebeurtenissen binnen je rechten." />
          <label className="field gv-short">
            <span>Jaar</span>
            <select value={eventFilter} onChange={(e) => setEventFilter(e.target.value)}>
              <option value="">Alle</option>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.year}
                </option>
              ))}
            </select>
          </label>
          <ErrorNote>{log.error}</ErrorNote>
          {log.data && shown.length === 0 && <p className="empty">Geen gebeurtenissen.</p>}
          {shown.length > 0 && (
            <ul className="gv-log">
              {shown.slice(0, 200).map((l) => (
                <li key={l.id}>
                  <span className="muted small">{formatDateTime(l.at)}</span> <strong>{l.action}</strong>
                  {l.target && <span className="muted small"> · {l.target}</span>}
                  <span className="muted small"> · {l.userName ?? "verenigingswachtwoord of bezoeker"}</span>
                </li>
              ))}
            </ul>
          )}
          {shown.length > 200 && <p className="muted small">De eerste 200 van {shown.length} getoond.</p>}
        </section>
      )}
    </>
  );
}

// Garageverkoop › Jaarplanning (ontwerp §3, §17): alle jaren en een nieuw jaar voorbereiden. Een nieuw jaar neemt de
// instellingen, teksten, voorwaarden en wijken van het vorige jaar over, nooit deelnemers, locaties of datums.
import { useState, type FormEvent } from "react";
import { garage } from "../../garage/client";
import { EraseConfirm } from "./GarageDeelnemer";
import { ErrorNote, useAction } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, REGISTRATION_STATE_LABELS, eventDateText, isMainRole, readOnlyNote, type GarageContext } from "./ui";

export function GarageJaarplanning({ ctx }: { ctx: GarageContext }) {
  const { me, events, event, associations, selectYear, reloadEvents } = ctx;
  const main = isMainRole(me);
  const next = (events[0]?.year ?? new Date().getFullYear()) + 1;
  const [year, setYear] = useState(String(next));
  const create = useAction();
  const yearNumber = Number(year);
  const exists = events.some((e) => e.year === yearNumber);
  const valid = Number.isInteger(yearNumber) && yearNumber >= 2020 && yearNumber <= 2100 && !exists;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!valid) return;
    const created = await create.run(() => garage.createYear(yearNumber));
    if (created) {
      await reloadEvents();
      selectYear(created.year);
      setYear(String(created.year + 1));
      window.location.hash = "#garage/instellingen";
    }
  }

  const nameOf = (id: string) => associations.find((a) => a.id === id)?.name ?? id;

  return (
    <>
      <section className="panel" aria-labelledby="gj-title">
        <PanelHead id="gj-title" title="Jaarplanning" hint="Elk jaar staat apart: eigen inschrijvingen, locaties, nummers en communicatie." />
        {events.length === 0 ? (
          <p className="empty">Nog geen Garageverkoopjaar.</p>
        ) : (
          <div className="table-wrap">
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Jaar</th>
                  <th scope="col">Titel</th>
                  <th scope="col">Datum</th>
                  <th scope="col">Status</th>
                  <th scope="col">Inschrijven</th>
                  <th scope="col">Kaart</th>
                  <th scope="col">Wijken</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <th scope="row">{e.year}</th>
                    <td>{e.title}</td>
                    <td>
                      {eventDateText(e)}
                      {e.eventDate && <span className={`badge badge-${e.dateConfirmed ? "ok" : "warn"} gv-date-badge`}>{e.dateConfirmed ? "bevestigd" : "voorlopig"}</span>}
                    </td>
                    <td>
                      <span className={`badge badge-${e.status === "gepland" ? "ok" : e.status === "concept" ? "warn" : "muted"}`}>{EVENT_STATUS_LABELS[e.status]}</span>
                    </td>
                    <td>{REGISTRATION_STATE_LABELS[e.registration]}</td>
                    <td>{e.mapPublic ? "openbaar" : "niet openbaar"}</td>
                    <td>{e.associations.filter((a) => a.active).map((a) => nameOf(a.id)).join(", ") || "–"}</td>
                    <td>
                      {event?.id === e.id ? (
                        <span className="muted small">gekozen</span>
                      ) : (
                        <button type="button" className="btn btn-small btn-quiet" onClick={() => selectYear(e.year)}>
                          Kiezen
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {main && event?.status === "afgesloten" && (
        <section className="panel" aria-labelledby="gj-erase">
          <h2 id="gj-erase">Persoonsgegevens van {event.year}</h2>
          <p className="muted small">
            Voorstel bewaartermijn (nog niet goedgekeurd door beide besturen): 31 december van het jaar van de garageverkoop. Er wordt niets automatisch gewist.
          </p>
          <EraseConfirm
            label="Persoonsgegevens van dit jaar wissen"
            text={`Naam, e-mail, telefoon, adressen en opmerkingen van alle inschrijvingen van ${event.year} verdwijnen, ook uit de mailhistoriek. De nummers en de tellingen blijven.`}
            erase={async () => {
              const r = await garage.eraseYear(event.year);
              return `Gewist: ${r.registrations} inschrijvingen, ${r.mails} mailregels, ${r.exclusions} uitsluitingen en ${r.locations} locaties.`;
            }}
          />
        </section>
      )}

      <form className="panel gv-form" onSubmit={submit} aria-labelledby="gj-new">
        <h2 id="gj-new">Nieuw jaar voorbereiden</h2>
        <p className="muted small">
          Het nieuwe jaar start als Concept. Het neemt de uren, teksten, voorwaarden, nummering en deelnemende wijken over van{" "}
          {events.length ? `het jaar ervoor` : "de actieve wijken"}. Datum, inschrijvingsperiode en publicatie vul je zelf in; de datum blijft voorlopig tot de hoofdbeheerder ze bevestigt (pas dan kan het jaar op Gepland en wordt de flyer drukklaar). Inschrijvingen en
          locaties worden nooit overgenomen: deelnemers schrijven zich elk jaar opnieuw in.
        </p>
        {!main && <p className="note">{readOnlyNote}</p>}
        <div className="gv-inline">
          <label className="field gv-short">
            <span>Jaar</span>
            <input type="number" inputMode="numeric" min={2020} max={2100} value={year} onChange={(e) => setYear(e.target.value)} disabled={!main || create.busy} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={!main || !valid || create.busy}>
            {create.busy ? "Bezig…" : `Garageverkoop ${yearNumber || ""} aanmaken`}
          </button>
        </div>
        {exists && <p className="note">Garageverkoop {yearNumber} bestaat al.</p>}
        <ErrorNote>{create.error}</ErrorNote>
      </form>
    </>
  );
}

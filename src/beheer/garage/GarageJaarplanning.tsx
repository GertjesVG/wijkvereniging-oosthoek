// Garageverkoop › Jaarplanning (ontwerp §3, §17): alle jaren en een nieuw jaar voorbereiden. Een nieuw jaar neemt de
// instellingen, teksten, voorwaarden en wijken van het vorige jaar over, nooit deelnemers, locaties of datums.
import { useState, type FormEvent } from "react";
import { garage } from "../../garage/client";
import { EraseConfirm } from "./GarageDeelnemer";
import { ErrorNote, useAction } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, REGISTRATION_STATE_LABELS, eventDateText, isMainRole, readOnlyNote, type GarageContext } from "./ui";

// Een nieuw jaar in één stap: jaar + voorlopige datum. Het jaar start als Concept (niet openbaar), met beide actieve wijken,
// inschrijven dicht (nog geen periode) en automatische mails uit. Alle schermen werken meteen; de datum bevestigen en het jaar
// openbaar maken blijven aparte stappen bij Instellingen.
export function NieuwJaar({ ctx, intro }: { ctx: GarageContext; intro?: boolean }) {
  const { me, events, selectYear, reloadEvents } = ctx;
  const main = isMainRole(me);
  const next = Math.max((events[0]?.year ?? 0) + 1, new Date().getFullYear() + 1);
  const [year, setYear] = useState(String(next));
  const [date, setDate] = useState("");
  const create = useAction();
  const yearNumber = Number(year);
  const exists = events.some((e) => e.year === yearNumber);
  const validYear = Number.isInteger(yearNumber) && yearNumber >= 2020 && yearNumber <= 2100 && !exists;
  const dateOk = !date || date.startsWith(`${yearNumber}-`);
  const valid = validYear && dateOk;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!valid) return;
    const created = await create.run(() => garage.createYear(yearNumber, date || null));
    if (created) {
      selectYear(created.year);
      await reloadEvents();
      setYear(String(created.year + 1));
      setDate("");
      window.location.hash = "#garage/dashboard";
    }
  }

  return (
    <form className="panel gv-form" onSubmit={submit} aria-labelledby="gj-new">
      <h2 id="gj-new">{intro ? "Start met de Garageverkoop" : "Nieuw jaar voorbereiden"}</h2>
      {intro && <p>Er is nog geen garageverkoopjaar. Maak het hier aan; daarna zijn alle onderdelen (inschrijvingen, kaart, communicatie, flyer en instellingen) meteen bruikbaar.</p>}
      <p className="muted small">
        Het jaar start als <strong>Concept</strong>: bezoekers zien nog niets, inschrijven is dicht en er vertrekken geen automatische mails.{" "}
        {events.length ? "Uren, teksten, voorwaarden, nummering en deelnemende wijken komen van het jaar ervoor." : "Beide wijken doen mee."} Deelnemers en locaties
        worden nooit overgenomen. De datum blijft voorlopig tot je ze bevestigt bij Instellingen; je kan ze daar altijd aanpassen.
      </p>
      {!main && <p className="note">{readOnlyNote}</p>}
      <div className="gv-inline">
        <label className="field gv-short">
          <span>Jaar</span>
          <input type="number" inputMode="numeric" min={2020} max={2100} value={year} onChange={(e) => setYear(e.target.value)} disabled={!main || create.busy} />
        </label>
        <label className="field">
          <span>Voorlopige datum (mag leeg)</span>
          <input type="date" value={date} min={`${yearNumber}-01-01`} max={`${yearNumber}-12-31`} onChange={(e) => setDate(e.target.value)} disabled={!main || create.busy} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!main || !valid || create.busy}>
          {create.busy ? "Bezig…" : `Garageverkoop ${yearNumber || ""} aanmaken`}
        </button>
      </div>
      {exists && <p className="note">Garageverkoop {yearNumber} bestaat al.</p>}
      {!dateOk && <p className="note">De datum moet in {yearNumber} liggen.</p>}
      <ErrorNote>{create.error}</ErrorNote>
    </form>
  );
}

// Voor de schermen die een jaar nodig hebben zolang er nog geen bestaat: meteen het formulier (hoofdbeheerder) of een uitleg.
export function GeenJaar({ ctx }: { ctx: GarageContext }) {
  if (isMainRole(ctx.me)) return <NieuwJaar ctx={ctx} intro />;
  return (
    <section className="panel">
      <p className="empty">Er is nog geen garageverkoopjaar. De hoofdbeheerder van Oosthoek maakt het aan; daarna zie je hier alles.</p>
    </section>
  );
}

export function GarageJaarplanning({ ctx }: { ctx: GarageContext }) {
  const { me, events, event, associations, selectYear } = ctx;
  const main = isMainRole(me);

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

      <NieuwJaar ctx={ctx} />
    </>
  );
}

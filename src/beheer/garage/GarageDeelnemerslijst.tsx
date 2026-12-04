// Garageverkoop › interne deelnemerslijst (opdracht §16): per wijk of gezamenlijk, als afdrukbare pagina. De server beslist
// wie welke wijk krijgt (dezelfde rechten als de Excel-export); dit scherm toont alleen wat hij teruggeeft. Elke lijst
// staat in het logboek. De lijst bevat namen, e-mail en telefoon: alleen voor bevoegde organisatoren, nooit publiek delen.
import { Printer, X } from "lucide-react";
import { useState } from "react";
import type { Association, GarageParticipantList } from "../../garage/api";
import { garage } from "../../garage/client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { STATUS_LABELS } from "./ui";

export function GarageDeelnemerslijst({ year, wijken, onClose }: { year: number; wijken: Association[]; onClose: () => void }) {
  const [wijk, setWijk] = useState("");
  const [list, setList] = useState<GarageParticipantList | null>(null);
  const action = useAction();

  async function load() {
    const result = await action.run(() => garage.participantList(year, wijk || undefined));
    if (result) setList(result);
  }

  const scopeName = wijk ? (wijken.find((a) => a.id === wijk)?.name ?? wijk) : "alle wijken die je mag zien";

  return (
    <section className="gv-card gv-listcard" aria-label="Deelnemerslijst">
      <div className="gv-no-print">
        <h3>Deelnemerslijst (intern)</h3>
        <p className="muted small">
          Met namen, e-mail en telefoon: alleen voor bevoegde organisatoren, nooit publiek delen of ophangen. Je krijgt enkel de wijken waarvoor je de
          persoonsgegevens mag exporteren; geannuleerde inschrijvingen staan er niet in. Elke lijst staat in het logboek.
        </p>
        <div className="gv-inline">
          {wijken.length > 1 && (
            <label className="field">
              <span>Wijk</span>
              <select
                value={wijk}
                onChange={(e) => {
                  setWijk(e.target.value);
                  setList(null);
                }}
              >
                <option value="">Gezamenlijk (alle wijken die ik mag zien)</option>
                {wijken.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="btn btn-small btn-primary" disabled={action.busy} onClick={() => void load()}>
            {action.busy ? "Lijst maken…" : list ? "Lijst vernieuwen" : "Lijst maken"}
          </button>
          {list && (
            <button type="button" className="btn btn-small" onClick={() => window.print()}>
              <Printer size={15} aria-hidden="true" />
              Afdrukken of bewaren als PDF
            </button>
          )}
          <button type="button" className="btn btn-small btn-quiet" onClick={onClose}>
            <X size={15} aria-hidden="true" />
            Sluiten
          </button>
        </div>
        <ErrorNote>{action.error}</ErrorNote>
      </div>

      {list && (
        <article className="gv-print" aria-label={`Deelnemerslijst ${scopeName}`}>
          <header>
            <h2>
              {list.title}: deelnemerslijst{wijk ? ` ${scopeName}` : " (gezamenlijk)"}
            </h2>
            {list.draft && <p className="gv-draft-mark">ONTWERP – gegevens nog niet bevestigd</p>}
            <p className="small">
              Gemaakt op {formatDateTime(list.generatedAt)} · versie {list.version} · {list.rows.length} {list.rows.length === 1 ? "deelnemer" : "deelnemers"}
            </p>
            <p className="small gv-confidential">Intern gebruik: bevat persoonsgegevens, niet publiek delen.</p>
          </header>
          {list.rows.length === 0 ? (
            <p className="empty">Geen deelnemers in deze lijst.</p>
          ) : (
            <table className="gv-table gv-print-table">
              <thead>
                <tr>
                  <th scope="col">Nr.</th>
                  <th scope="col">Naam</th>
                  <th scope="col">Verkoopadres</th>
                  <th scope="col">Wijk</th>
                  <th scope="col">Status</th>
                  <th scope="col">E-mail</th>
                  <th scope="col">Telefoon</th>
                  <th scope="col">Op kaart</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.reference}>
                    <td>
                      {r.locationLabel ?? "–"}
                      <span className="muted small gv-ref"> {r.reference}</span>
                    </td>
                    <td>{r.name}</td>
                    <td>{r.saleAddress}</td>
                    <td>{r.association}</td>
                    <td>{STATUS_LABELS[r.status]}</td>
                    <td>{r.email}</td>
                    <td>{r.phone ?? "–"}</td>
                    <td>{r.publish ? "ja" : "nee"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>
      )}
    </section>
  );
}

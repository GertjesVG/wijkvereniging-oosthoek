import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Trash2 } from "lucide-react";
import { api, describeError, type AdminRetention, type AdminRetentionEvent } from "./client";
import { ErrorNote, formatDateTime, useAction } from "./ui";

// "Bewaren en wissen" (server/bewaren.ts, wisstappen in server/wissen.ts): per evenementjaar de bewaartermijn van de
// persoonsgegevens, wat er nu nog staat, automatisch wissen (alleen met akkoord van het bestuur) en het logboek.
// Wat geen persoonsgegevens zijn (routes, routeplannen, aantallen, foto's) blijft altijd bewaard.

const dayText = (day: string) =>
  new Intl.DateTimeFormat("nl-BE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

const KIND: Record<string, string> = {
  "gewist-handmatig": "Persoonsgegevens gewist met de knop",
  "gewist-automatisch": "Persoonsgegevens automatisch gewist",
  instelling: "Bewaarinstelling gewijzigd",
  "galerij-scans": "Oorspronkelijke kleurplaatscans uit de online opslag gehaald",
};

function describeLog(entry: NonNullable<AdminRetention["log"]>[number], labels: Record<string, string>) {
  const detail = entry.detail ?? {};
  if (entry.kind === "instelling")
    return `wisdatum ${typeof detail.deleteBy === "string" ? dayText(detail.deleteBy) : "?"}, automatisch wissen ${detail.autoErase ? "aan (akkoord bestuur)" : "uit"}`;
  if (entry.kind === "galerij-scans") return `${typeof detail.scans === "number" ? detail.scans : "?"} scans; de openbare versies blijven`;
  const parts = Object.entries(labels)
    .filter(([key]) => typeof detail[key] === "number")
    .map(([key, label]) => `${detail[key]} × ${label.toLowerCase()}`);
  return parts.join(", ") || "geen aantallen bekend";
}

function EventRetention({ event, labels, settings, reload }: { event: AdminRetentionEvent; labels: Record<string, string>; settings: boolean; reload: () => void }) {
  const save = useAction();
  const erase = useAction();
  const [deleteBy, setDeleteBy] = useState(event.deleteBy);
  const [auto, setAuto] = useState(event.autoErase);
  const [approved, setApproved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const editable = settings && !event.fixed && !event.personalDataErased;
  const changed = deleteBy !== event.deleteBy || auto !== event.autoErase;
  const rows = event.counts ? Object.entries(labels) : [];
  const total = event.counts ? Object.values(event.counts).reduce((a, b) => a + b, 0) : 0;

  const doSave = async () => {
    const done = await save.run(() => api.saveRetention(event.id, { deleteBy, autoErase: auto, ...(auto ? { approved } : {}) }));
    if (done) {
      setApproved(false);
      reload();
    }
  };
  const doErase = async () => {
    const done = await erase.run(() => api.erase(event.id));
    if (done) {
      setConfirming(false);
      setTyped("");
      reload();
    }
  };

  return (
    <article className="retention-event" aria-label={event.title}>
      <h3>
        {event.title}{" "}
        <span className="muted small">
          {event.fixed ? "(vaste wisregel, goedgekeurd door het bestuur)" : "(instelbaar)"}
        </span>
      </h3>
      {event.personalDataErased ? (
        <p className="note">Persoonsgegevens gewist{event.erasedAt ? ` op ${formatDateTime(event.erasedAt)}` : ""}. Aantallen en leeftijden blijven voor de historiek.</p>
      ) : (
        <>
          <p>
            Wisdatum <strong>{dayText(event.deleteBy)}</strong>
            {event.deleteByPassed ? " (bereikt)" : ""}. Automatisch wissen: <strong>{event.autoErase ? "aan" : "uit"}</strong>
            {!event.autoErase && " (je wist dan zelf met de knop hieronder)"}.
          </p>
          <table className="retention-counts" aria-label={`Wat er nog staat bij ${event.title}`}>
            <caption className="muted small">Persoonsgegevens die er nu nog staan</caption>
            <tbody>
              {rows.map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{event.counts?.[key] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {editable && (
        <form
          className="retention-form"
          onSubmit={(e) => {
            e.preventDefault();
            void doSave();
          }}
        >
          <label className="field">
            <span>Wisdatum (voorstel: {dayText(event.proposedDeleteBy)})</span>
            <input type="date" value={deleteBy} onChange={(e) => setDeleteBy(e.target.value)} required />
          </label>
          <label className="field-check">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span>Automatisch wissen op de wisdatum</span>
          </label>
          {auto && !event.autoErase && (
            <label className="field-check">
              <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
              <span>Het bestuur gaf hier uitdrukkelijk akkoord voor</span>
            </label>
          )}
          <div className="actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={save.busy || !changed || (auto && !event.autoErase && !approved)}>
              Bewaarinstelling opslaan
            </button>
          </div>
          <ErrorNote>{save.error}</ErrorNote>
        </form>
      )}
      {!settings && !event.fixed && <p className="note">De bewaartermijn per jaar vraagt eerst de databasemigratie 0018.</p>}

      {!event.personalDataErased &&
        (confirming ? (
          <form
            className="erase-confirm"
            onSubmit={(e) => {
              e.preventDefault();
              void doErase();
            }}
          >
            <p>
              <strong>Let op: dit kan niet ongedaan gemaakt worden.</strong> Je wist nu {total} gegevens van {event.title}:{" "}
              {rows.map(([key, label]) => `${event.counts?.[key] ?? 0} × ${label.toLowerCase()}`).join(", ")}. Aantallen en leeftijden,
              routes en foto's blijven. Mails in Gmail, gedownloade Excel-bestanden en afdrukken wist dit niet.
            </p>
            <label className="field">
              <span>Typ WISSEN om te bevestigen</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={erase.busy} />
            </label>
            <div className="actions">
              <button type="submit" className="btn btn-danger btn-small" disabled={erase.busy || typed !== "WISSEN"}>
                Definitief wissen
              </button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => { setConfirming(false); setTyped(""); }}>
                Annuleren
              </button>
            </div>
          </form>
        ) : (
          <div className="actions">
            <button type="button" className="btn btn-small btn-danger" disabled={event.status !== "closed"} onClick={() => setConfirming(true)}>
              <Trash2 size={14} aria-hidden="true" /> Persoonsgegevens nu wissen
            </button>
            {event.status !== "closed" && <span className="muted small">Zet de inschrijving eerst op dicht (tabblad Inschrijvingen).</span>}
          </div>
        ))}
      <ErrorNote>{erase.error}</ErrorNote>
    </article>
  );
}

export function BewarenPanel() {
  const [data, setData] = useState<AdminRetention | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api.retention());
      setError(null);
    } catch (e) {
      setError(describeError(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="panel" aria-labelledby="bewaar-title">
      <h2 id="bewaar-title">
        <ShieldCheck size={18} aria-hidden="true" /> Bewaren en wissen
      </h2>
      <div className="sint-retention">
        <div>
          <h3>Blijvende evenementhistoriek (geen persoonsgegevens)</h3>
          <p className="muted small">Blijft per jaar bewaard; een nieuw jaar, een afsluiting, een publicatie of het wissen wist dit niet.</p>
          <ul>
            <li>Evenementjaren met datums, vertrek en planning</li>
            <li>Teksten per jaar en de bedankpagina</li>
            <li>Werkelijk gereden GPS-routes en gepubliceerde routeplannen (per jaar, zonder namen)</li>
            <li>Anonieme statistieken: aantallen en leeftijden van de ingeschreven kinderen</li>
            <li>Kleurplatengalerij: gepubliceerde kleurplaten zonder persoonsgegevens</li>
          </ul>
        </div>
        <div>
          <h3>Persoonsgegevens met bewaartermijn</h3>
          <p className="muted small">
            Namen, e-mailadressen, adressen en hun kaartlocaties, plus de verzendregistraties van de bevestigingsmails. Je ziet eerst wat er staat,
            en bevestigt met WISSEN. Elke wissing komt met aantallen in het logboek.
          </p>
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {!data && !error && <p className="muted">Laden…</p>}
      {data?.events.map((event) => (
        <EventRetention key={event.id} event={event} labels={data.labels} settings={data.settings} reload={() => void load()} />
      ))}
      {data?.log && (
        <div className="retention-log">
          <h3>Logboek van wissingen en instellingen</h3>
          {data.log.length === 0 ? (
            <p className="muted small">Nog niets gewist en geen instellingen gewijzigd.</p>
          ) : (
            <ul className="sint-log">
              {data.log.map((entry) => (
                <li key={entry.id}>
                  <span className="muted">{formatDateTime(entry.at)}</span> {data.events.find((e) => e.id === entry.eventId)?.title ?? entry.eventId}:{" "}
                  {KIND[entry.kind] ?? entry.kind} ({describeLog(entry, data.labels)})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

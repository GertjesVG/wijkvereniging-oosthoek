// Garageverkoop › Stratenbeheer (ontwerp §2): welke straat (en welke huisnummers) bij welke wijk hoort. De startgegevens komen
// uit de gemeentelijke wijkindeling; elke wijziging in het beheer staat met naam en datum bij de regel.
import { useState, type FormEvent } from "react";
import { Pencil, Trash2 } from "lucide-react";
import type { AdminStreetRule, AssociationTest } from "../../garage/api";
import { garage, type StreetInput } from "../../garage/client";
import type { Parity } from "../../garage/wijk";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { PanelHead, associationName, canEditAssociation, fold, useLoad, type GarageContext } from "./ui";

const PARITY_LABELS: Record<Parity, string> = { alle: "alle nummers", even: "even nummers", oneven: "oneven nummers" };
const SOURCE_LABELS = { "gemeente-beerse-2017": "Gemeente Beerse (2017)", beheer: "Beheer" } as const;

type Draft = { associationId: string; street: string; postcode: string; parity: Parity; from: string; to: string; note: string };
const empty = (associationId: string): Draft => ({ associationId, street: "", postcode: "2340", parity: "alle", from: "", to: "", note: "" });
const draftOf = (r: AdminStreetRule): Draft => ({
  associationId: r.associationId,
  street: r.street,
  postcode: r.postcode,
  parity: r.parity,
  from: r.from === null ? "" : String(r.from),
  to: r.to === null ? "" : String(r.to),
  note: r.note ?? "",
});

const rangeText = (r: AdminStreetRule) => {
  const parity = r.parity === "alle" ? "" : r.parity === "even" ? "even " : "oneven ";
  if (r.from === null && r.to === null) return r.parity === "alle" ? "hele straat" : `${parity}nummers`;
  if (r.from !== null && r.to !== null) return `${parity}nr. ${r.from} tot ${r.to}`;
  return r.from !== null ? `${parity}nr. ${r.from} en hoger` : `${parity}nr. tot en met ${r.to}`;
};

function TestBox({ year, names }: { year: number | null; names: (id: string) => string }) {
  const [street, setStreet] = useState("");
  const [number, setNumber] = useState("");
  const [result, setResult] = useState<AssociationTest | null>(null);
  const action = useAction();
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setResult(null);
    const found = await action.run(() => garage.testStreet(street.trim(), number.trim(), year));
    if (found) setResult(found);
  }
  return (
    <form className="gv-test" onSubmit={submit}>
      <h3>Welke wijk is dit adres?</h3>
      <div className="gv-inline">
        <label className="field">
          <span>Straat</span>
          <input value={street} onChange={(e) => setStreet(e.target.value)} required />
        </label>
        <label className="field gv-short">
          <span>Huisnummer</span>
          <input value={number} onChange={(e) => setNumber(e.target.value)} required />
        </label>
        <button type="submit" className="btn btn-small" disabled={action.busy}>
          Testen
        </button>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
      {result && (
        <p className={`note ${result.associationId ? "gv-note-ok" : ""}`} role="status">
          {result.associationId ? (
            <>
              Dit adres hoort bij <strong>{names(result.associationId)}</strong>
              {result.street ? ` (${result.street})` : ""}.
            </>
          ) : (
            <>
              <strong>Te controleren.</strong> {result.reason ?? "Dit adres past bij geen enkele of bij meer dan één regel."}
            </>
          )}
        </p>
      )}
      <p className="muted small">{year ? `Rekent met de wijken die in ${year} meedoen.` : "Rekent met alle wijken."}</p>
    </form>
  );
}

export function GarageStraten({ ctx }: { ctx: GarageContext }) {
  const { me, associations, event } = ctx;
  const rules = useLoad(() => garage.streets(), []);
  const [wijk, setWijk] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id: number | null; draft: Draft } | null>(null);
  const action = useAction();

  const editable = associations.filter((a) => canEditAssociation(me, a.id));
  const q = fold(query.trim());
  const shown = (rules.data ?? []).filter((r) => (!wijk || r.associationId === wijk) && (!q || fold(`${r.street} ${r.note ?? ""}`).includes(q)));

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!editing) return;
    const d = editing.draft;
    const toNumber = (v: string) => (v.trim() === "" ? null : Number(v));
    const input: StreetInput = {
      associationId: d.associationId,
      street: d.street.trim(),
      postcode: d.postcode.trim(),
      parity: d.parity,
      from: toNumber(d.from),
      to: toNumber(d.to),
      note: d.note.trim() === "" ? null : d.note.trim(),
    };
    const saved = await action.run(() => garage.saveStreet(editing.id, input));
    if (saved) {
      setEditing(null);
      await rules.reload();
    }
  }

  async function remove(r: AdminStreetRule) {
    if (!window.confirm(`Regel "${r.street}, ${rangeText(r)}" verwijderen?`)) return;
    if ((await action.run(() => garage.deleteStreet(r.id))) !== undefined) await rules.reload();
  }

  const patch = (changes: Partial<Draft>) => setEditing((e) => (e ? { ...e, draft: { ...e.draft, ...changes } } : e));

  return (
    <>
      <section className="panel" aria-labelledby="gs-title">
        <PanelHead
          id="gs-title"
          title="Stratenbeheer"
          hint="Een adres hoort bij een wijk als precies één regel past. Past er geen of meer dan één, dan staat de inschrijving op Te controleren."
        >
          {editable.length > 0 && !editing && (
            <button type="button" className="btn btn-small" onClick={() => setEditing({ id: null, draft: empty(wijk && editable.some((a) => a.id === wijk) ? wijk : editable[0].id) })}>
              Regel toevoegen
            </button>
          )}
        </PanelHead>

        {editing && (
          <form className="gv-card gv-form" onSubmit={submit}>
            <h3>{editing.id ? "Regel wijzigen" : "Nieuwe regel"}</h3>
            <div className="gv-grid">
              <label className="field">
                <span>Wijk</span>
                <select value={editing.draft.associationId} onChange={(e) => patch({ associationId: e.target.value })}>
                  {editable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Straat</span>
                <input value={editing.draft.street} onChange={(e) => patch({ street: e.target.value })} required />
              </label>
              <label className="field gv-short">
                <span>Postcode</span>
                <input value={editing.draft.postcode} onChange={(e) => patch({ postcode: e.target.value })} inputMode="numeric" pattern="\d{4}" required />
              </label>
              <label className="field">
                <span>Nummers</span>
                <select value={editing.draft.parity} onChange={(e) => patch({ parity: e.target.value as Parity })}>
                  <option value="alle">Alle nummers</option>
                  <option value="even">Alleen even nummers</option>
                  <option value="oneven">Alleen oneven nummers</option>
                </select>
              </label>
              <label className="field gv-short">
                <span>Vanaf nummer</span>
                <input type="number" min={0} inputMode="numeric" value={editing.draft.from} onChange={(e) => patch({ from: e.target.value })} />
              </label>
              <label className="field gv-short">
                <span>Tot en met nummer</span>
                <input type="number" min={0} inputMode="numeric" value={editing.draft.to} onChange={(e) => patch({ to: e.target.value })} />
              </label>
              <label className="field gv-wide">
                <span>Opmerking</span>
                <input value={editing.draft.note} onChange={(e) => patch({ note: e.target.value })} />
              </label>
            </div>
            <p className="muted small">Leeg laten van vanaf en tot = de hele straat. Een gewijzigde of nieuwe regel krijgt als bron "Beheer".</p>
            <div className="gv-save">
              <button type="submit" className="btn btn-primary btn-small" disabled={action.busy}>
                Opslaan
              </button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setEditing(null)}>
                Annuleren
              </button>
            </div>
          </form>
        )}
        <ErrorNote>{action.error}</ErrorNote>

        <div className="filters">
          <label className="field search">
            <span>Zoeken</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Straat of opmerking" autoComplete="off" />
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
        </div>
        <ErrorNote>{rules.error}</ErrorNote>
        {!rules.data && !rules.error && <p className="muted">Regels laden…</p>}
        {rules.data && (
          <>
            <p className="muted small" aria-live="polite">
              {shown.length === rules.data.length ? `${shown.length} regels` : `${shown.length} van ${rules.data.length} regels`}
            </p>
            <ul className="gv-rows">
              {shown.map((r) => (
                <li key={r.id} className="gv-row">
                  <div className="gv-row-main">
                    <strong>{r.street}</strong> <span className="muted">{r.postcode}</span>
                    <span className="gv-row-sub">
                      {associationName(associations, r.associationId)} · {rangeText(r)}
                      {r.note ? ` · ${r.note}` : ""}
                    </span>
                    <span className="gv-row-sub muted small">
                      Bron: {SOURCE_LABELS[r.source]}
                      {r.source === "beheer" && ` · ${r.updatedBy ?? "onbekend"}, ${formatDateTime(r.updatedAt)}`}
                    </span>
                  </div>
                  {canEditAssociation(me, r.associationId) && (
                    <div className="actions">
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => setEditing({ id: r.id, draft: draftOf(r) })} aria-label={`${r.street} wijzigen`}>
                        <Pencil size={15} aria-hidden="true" />
                        Wijzigen
                      </button>
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => void remove(r)} disabled={action.busy} aria-label={`${r.street} verwijderen`}>
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="panel">
        <TestBox year={event?.year ?? null} names={(id) => associationName(associations, id)} />
      </section>
    </>
  );
}

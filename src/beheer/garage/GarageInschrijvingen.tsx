// Garageverkoop › Inschrijvingen (ontwerp §4, opdracht §8): lijst met zoeken, sorteren en filters, handmatig toevoegen, status
// wijzigen, annuleren, publicatie intrekken en de administratieve Excel-export. De server levert alleen de inschrijvingen
// waarvan de gebruiker de persoonsgegevens mag zien; dit scherm gebruikt dezelfde grenzen alleen voor wat het toont.
import { useMemo, useState, type FormEvent } from "react";
import { Download, Plus, RefreshCw } from "lucide-react";
import type { GarageRegistration, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { downloadGarageExport, garage, type RegistrationInput } from "../../garage/client";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { GarageDeelnemerslijst } from "./GarageDeelnemerslijst";
import { MailBadge, PanelHead, STATUS_LABELS, StatusBadge, associationName, fold, geoState, isMainRole, sourceText, useLoad, type GarageContext } from "./ui";

export const addressOf = (street: string, houseNumber: string, box: string | null) => `${street} ${houseNumber}${box ? ` bus ${box}` : ""}`;
export const saleAddress = (r: GarageRegistration) => (r.sale ? addressOf(r.sale.street, r.sale.houseNumber, r.sale.box) : addressOf(r.street, r.houseNumber, r.box));

type Sort = "nieuwste" | "oudste" | "naam" | "straat" | "wijk" | "status" | "nummer" | "kaart";
const SORTS: [Sort, string][] = [
  ["nieuwste", "Nieuwste eerst"],
  ["oudste", "Oudste eerst"],
  ["naam", "Naam"],
  ["straat", "Straat"],
  ["wijk", "Wijk"],
  ["status", "Status"],
  ["nummer", "Deelnemersnummer"],
  ["kaart", "Kaartstatus"],
];

const collator = new Intl.Collator("nl", { numeric: true, sensitivity: "base" });

function publication(r: GarageRegistration) {
  if (r.status === "geannuleerd") return { text: "–", tone: "muted" };
  if (r.publicationWithdrawnAt) return { text: "Ingetrokken", tone: "bad" };
  if (!r.publish) return { text: "Niet publiek", tone: "muted" };
  if (!r.addressNoticeAck) return { text: "Adresmelding ontbreekt", tone: "warn" };
  return { text: "Mag op de kaart", tone: "ok" };
}

type AddDraft = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street: string;
  houseNumber: string;
  box: string;
  otherSale: boolean;
  saleStreet: string;
  saleNumber: string;
  saleBox: string;
  categories: string;
  associationId: string;
  internalNote: string;
  addressNoticeAck: boolean;
  publish: boolean;
};
const emptyAdd: AddDraft = {
  firstName: "", lastName: "", email: "", phone: "", street: "", houseNumber: "", box: "", otherSale: false, saleStreet: "", saleNumber: "", saleBox: "",
  categories: "", associationId: "", internalNote: "", addressNoticeAck: false, publish: true,
};

function AddForm({ ctx, onAdded, onClose }: { ctx: GarageContext; onAdded: (r: GarageRegistration) => void; onClose: () => void }) {
  const { me, event, associations } = ctx;
  const [d, setD] = useState<AddDraft>(emptyAdd);
  const action = useAction();
  const set = <K extends keyof AddDraft>(key: K, value: AddDraft[K]) => setD((x) => ({ ...x, [key]: value }));
  const active = associations.filter((a) => event!.associations.find((e) => e.id === a.id)?.active);
  const choices = isMainRole(me) ? active : active.filter((a) => a.id === me.associationId);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const orNull = (v: string) => (v.trim() === "" ? null : v.trim());
    const input: RegistrationInput = {
      firstName: d.firstName.trim(),
      lastName: d.lastName.trim(),
      email: d.email.trim(),
      phone: orNull(d.phone),
      street: d.street.trim(),
      houseNumber: d.houseNumber.trim(),
      box: orNull(d.box),
      sale: d.otherSale ? { street: d.saleStreet.trim(), houseNumber: d.saleNumber.trim(), box: orNull(d.saleBox) } : null,
      categories: d.categories.split(",").map((c) => c.trim()).filter(Boolean),
      publish: d.publish,
      associationId: d.associationId || null,
      internalNote: orNull(d.internalNote),
      addressNoticeAck: d.addressNoticeAck,
    };
    const added = await action.run(() => garage.addRegistration(event!.year, input));
    if (added) {
      setD(emptyAdd);
      onAdded(added);
    }
  }

  return (
    <form className="gv-card gv-form" onSubmit={submit} aria-label="Inschrijving handmatig toevoegen">
      <h3>Inschrijving handmatig toevoegen</h3>
      <p className="muted small">Voor iemand die zich niet zelf via de website inschreef. Je bevestigt hiermee dat de deelnemer de voorwaarden kent.</p>
      <div className="gv-grid">
        <label className="field">
          <span>Voornaam</span>
          <input value={d.firstName} onChange={(e) => set("firstName", e.target.value)} required />
        </label>
        <label className="field">
          <span>Familienaam</span>
          <input value={d.lastName} onChange={(e) => set("lastName", e.target.value)} required />
        </label>
        <label className="field">
          <span>E-mailadres</span>
          <input type="email" value={d.email} onChange={(e) => set("email", e.target.value)} required />
        </label>
        <label className="field">
          <span>Telefoon (optioneel)</span>
          <input value={d.phone} onChange={(e) => set("phone", e.target.value)} />
        </label>
        <label className="field">
          <span>Straat</span>
          <input value={d.street} onChange={(e) => set("street", e.target.value)} required />
        </label>
        <label className="field gv-short">
          <span>Huisnummer</span>
          <input value={d.houseNumber} onChange={(e) => set("houseNumber", e.target.value)} required />
        </label>
        <label className="field gv-short">
          <span>Bus</span>
          <input value={d.box} onChange={(e) => set("box", e.target.value)} />
        </label>
        <label className="field">
          <span>Wijk</span>
          <select value={d.associationId} onChange={(e) => set("associationId", e.target.value)}>
            {isMainRole(me) && <option value="">Automatisch uit straat en huisnummer</option>}
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={d.otherSale} onChange={(e) => set("otherSale", e.target.checked)} />
        <span>De verkoop is op een ander adres</span>
      </label>
      {d.otherSale && (
        <div className="gv-grid">
          <label className="field">
            <span>Verkoopadres: straat</span>
            <input value={d.saleStreet} onChange={(e) => set("saleStreet", e.target.value)} required />
          </label>
          <label className="field gv-short">
            <span>Nummer</span>
            <input value={d.saleNumber} onChange={(e) => set("saleNumber", e.target.value)} required />
          </label>
          <label className="field gv-short">
            <span>Bus</span>
            <input value={d.saleBox} onChange={(e) => set("saleBox", e.target.value)} />
          </label>
        </div>
      )}
      <label className="field">
        <span>Verkoopcategorieën (optioneel, gescheiden door komma's)</span>
        <input value={d.categories} onChange={(e) => set("categories", e.target.value)} placeholder="bv. speelgoed, boeken" />
      </label>
      <label className="field">
        <span>Interne opmerking (nooit publiek)</span>
        <textarea rows={2} value={d.internalNote} onChange={(e) => set("internalNote", e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={d.publish} onChange={(e) => set("publish", e.target.checked)} />
        <span>Mag op de openbare kaart en flyer</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={d.addressNoticeAck} disabled={!event!.addressNotice} onChange={(e) => set("addressNoticeAck", e.target.checked)} />
        <span>De deelnemer aanvaardde de melding over publieke adrespublicatie{!event!.addressNotice && " (er is nog geen melding ingesteld)"}</span>
      </label>
      <div className="gv-save">
        <button type="submit" className="btn btn-primary btn-small" disabled={action.busy}>
          {action.busy ? "Bezig…" : "Inschrijving toevoegen"}
        </button>
        <button type="button" className="btn btn-small btn-quiet" onClick={onClose}>
          Sluiten
        </button>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
    </form>
  );
}

export function GarageInschrijvingen({ ctx, initialStatus }: { ctx: GarageContext; initialStatus: string | null }) {
  const { me, event, associations } = ctx;
  const year = event!.year;
  const list = useLoad(() => garage.registrations(year), [year]);
  const [query, setQuery] = useState("");
  const [wijk, setWijk] = useState("");
  const [street, setStreet] = useState("");
  const [status, setStatus] = useState<GarageStatus | "">(GARAGE_STATUSES.includes(initialStatus as GarageStatus) ? (initialStatus as GarageStatus) : "");
  const [visibility, setVisibility] = useState("");
  const [kaart, setKaart] = useState("");
  const [listing, setListing] = useState(false);
  const [sort, setSort] = useState<Sort>("nieuwste");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();
  const download = useAction();

  const items = list.data ?? [];
  const streets = useMemo(() => [...new Set(items.map((r) => (r.sale ? r.sale.street : r.street)))].sort(collator.compare), [items]);
  const toCheck = items.filter((r) => r.status === "te_controleren").length;

  const shown = useMemo(() => {
    const q = fold(query.trim());
    const wijkOf = (r: GarageRegistration) => associationName(associations, r.associationId);
    const filtered = items.filter((r) => {
      if (wijk && (wijk === "geen" ? r.associationId !== null : r.associationId !== wijk)) return false;
      if (street && (r.sale ? r.sale.street : r.street) !== street) return false;
      if (status && r.status !== status) return false;
      if (visibility === "publiek" && publication(r).tone !== "ok") return false;
      if (visibility === "niet" && r.publish) return false;
      if (visibility === "ingetrokken" && !r.publicationWithdrawnAt) return false;
      if (kaart === "zonder" && (geoState(r).reliable || r.status === "geannuleerd")) return false;
      if (kaart === "niet_gevonden" && r.geo.status !== "niet_gevonden") return false;
      if (kaart === "met" && !geoState(r).reliable) return false;
      if (kaart === "dubbel" && r.duplicates.length === 0) return false;
      if (!q) return true;
      return fold([r.reference, r.firstName, r.lastName, r.email, r.phone ?? "", addressOf(r.street, r.houseNumber, r.box), saleAddress(r), r.location?.label ?? ""].join("\n")).includes(q);
    });
    const by: Record<Sort, (a: GarageRegistration, b: GarageRegistration) => number> = {
      nieuwste: (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
      oudste: (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id,
      naam: (a, b) => collator.compare(`${a.lastName} ${a.firstName}`, `${b.lastName} ${b.firstName}`),
      straat: (a, b) => collator.compare(saleAddress(a), saleAddress(b)),
      wijk: (a, b) => collator.compare(wijkOf(a), wijkOf(b)) || collator.compare(saleAddress(a), saleAddress(b)),
      status: (a, b) => GARAGE_STATUSES.indexOf(a.status) - GARAGE_STATUSES.indexOf(b.status),
      nummer: (a, b) => collator.compare(a.location?.label ?? "~", b.location?.label ?? "~"),
      kaart: (a, b) => Number(geoState(a).reliable) - Number(geoState(b).reliable) || collator.compare(saleAddress(a), saleAddress(b)),
    };
    return [...filtered].sort(by[sort]);
  }, [items, associations, query, wijk, street, status, visibility, kaart, sort]);

  const replace = (updated: GarageRegistration) => list.setData((all) => (all ? all.map((r) => (r.id === updated.id ? updated : r)) : all));

  async function change(r: GarageRegistration, work: () => Promise<GarageRegistration>) {
    setNotice(null);
    const updated = await action.run(work);
    if (updated) replace(updated);
  }

  // Wijken waarvan de gebruiker de persoonsgegevens mag exporteren.
  // Lezen van de andere wijk geeft op zichzelf geen export (server: exportScope in src/garage/regels.ts).
  const exportable = associations.filter(
    (a) => isMainRole(me) || a.id === me.associationId || (me.rights.alle_wijken_lezen === true && me.rights.alle_wijken_exporteren === true),
  );
  const mayExport = me.role !== "alleen_lezen" && exportable.length > 0;
  const [exportWijk, setExportWijk] = useState("");

  const filtersActive = query || wijk || street || status || visibility || kaart;

  return (
    <section className="panel" aria-labelledby="gv-regs">
      <PanelHead id="gv-regs" title={`Inschrijvingen ${year}`} hint="Alleen wat jouw rol mag zien. Namen en adressen horen enkel in dit beheer thuis.">
        <div className="actions">
          <button type="button" className="btn btn-small btn-quiet" onClick={() => void list.reload()} disabled={list.loading}>
            <RefreshCw size={15} aria-hidden="true" />
            Vernieuwen
          </button>
          <button type="button" className="btn btn-small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
            <Plus size={15} aria-hidden="true" />
            Handmatig toevoegen
          </button>
        </div>
      </PanelHead>

      {adding && (
        <AddForm
          ctx={ctx}
          onClose={() => setAdding(false)}
          onAdded={(r) => {
            setNotice(`${r.reference} is toegevoegd${r.status === "te_controleren" ? " en staat op Te controleren: kies eerst de wijk." : "."}`);
            setAdding(false);
            void list.reload();
          }}
        />
      )}
      {notice && <p className="note gv-note-ok" role="status">{notice}</p>}

      {toCheck > 0 && (
        <p className="note gv-check">
          <strong>{toCheck} te controleren.</strong> De wijk of het adres staat niet vast; een beheerder moet de wijk kiezen voordat de inschrijving goedgekeurd kan worden.{" "}
          {status !== "te_controleren" && (
            <button type="button" className="linkish" onClick={() => setStatus("te_controleren")}>
              Alleen die tonen
            </button>
          )}
        </p>
      )}

      <div className="filters">
        <label className="field search">
          <span>Zoeken</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nummer, naam, e-mail, adres" autoComplete="off" />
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
            <option value="geen">Wijk nog te kiezen</option>
          </select>
        </label>
        <label className="field">
          <span>Straat</span>
          <select value={street} onChange={(e) => setStreet(e.target.value)}>
            <option value="">Alle straten</option>
            {streets.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as GarageStatus | "")}>
            <option value="">Alle</option>
            {GARAGE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Publicatie</span>
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            <option value="">Alle</option>
            <option value="publiek">Mag op de kaart</option>
            <option value="niet">Niet publiek</option>
            <option value="ingetrokken">Ingetrokken</option>
          </select>
        </label>
        <label className="field">
          <span>Kaartstatus</span>
          <select value={kaart} onChange={(e) => setKaart(e.target.value)}>
            <option value="">Alle</option>
            <option value="met">Betrouwbare positie</option>
            <option value="zonder">Zonder betrouwbare positie</option>
            <option value="niet_gevonden">Adres niet gevonden</option>
            <option value="dubbel">Zelfde verkoopadres als een andere inschrijving</option>
          </select>
        </label>
        <label className="field">
          <span>Sorteren op</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {filtersActive && (
          <button
            type="button"
            className="btn btn-small btn-quiet"
            onClick={() => {
              setQuery("");
              setWijk("");
              setStreet("");
              setStatus("");
              setVisibility("");
              setKaart("");
            }}
          >
            Filters wissen
          </button>
        )}
      </div>

      <ErrorNote>{list.error ?? action.error}</ErrorNote>
      {list.loading && !list.data && <p className="muted">Inschrijvingen laden…</p>}
      {list.data && (
        <>
          <p className="muted small" aria-live="polite">
            {shown.length === items.length ? `${items.length} ${items.length === 1 ? "inschrijving" : "inschrijvingen"}` : `${shown.length} van ${items.length} inschrijvingen`}
          </p>
          {shown.length === 0 ? (
            <p className="empty">{items.length === 0 ? "Nog geen inschrijvingen." : "Geen inschrijvingen gevonden met deze filters."}</p>
          ) : (
            <div className="table-wrap">
              <table className="gv-table gv-regs">
                <thead>
                  <tr>
                    <th scope="col">Nummer</th>
                    <th scope="col">Naam</th>
                    <th scope="col">Adres</th>
                    <th scope="col">Verkoopadres</th>
                    <th scope="col">Wijk</th>
                    <th scope="col">Ingeschreven</th>
                    <th scope="col">Status</th>
                    <th scope="col">Publicatie</th>
                    <th scope="col">Bevestigingsmail</th>
                    <th scope="col">Op de kaart</th>
                    <th scope="col">Acties</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const pub = publication(r);
                    const geo = geoState(r);
                    const canApprove = (r.status === "nieuw" || r.status === "te_controleren") && r.associationId !== null;
                    return (
                      <tr key={r.id} className={r.status === "te_controleren" ? "is-check" : undefined}>
                        <th scope="row">
                          <a href={garageHref("deelnemers", r.id)}>{r.reference}</a>
                          {r.location && <span className="badge badge-ok gv-nr">Nr. {r.location.label}</span>}
                        </th>
                        <td>
                          <strong>
                            {r.firstName} {r.lastName}
                          </strong>
                          <span className="gv-cell-sub muted small">{sourceText(r)}</span>
                        </td>
                        <td>{addressOf(r.street, r.houseNumber, r.box)}</td>
                        <td>
                          {r.sale ? saleAddress(r) : <span className="muted">zelfde adres</span>}
                          {r.duplicates.length > 0 && (
                            <span className="gv-cell-sub gv-warn small" role="note">
                              Zelfde verkoopadres als {r.duplicates.join(", ")}
                            </span>
                          )}
                        </td>
                        <td>
                          {associationName(associations, r.associationId)}
                          {r.status === "te_controleren" && (
                            <span className="gv-cell-sub gv-warn small">Te controleren{r.associationReason ? `: ${r.associationReason}` : ""}</span>
                          )}
                        </td>
                        <td className="gv-nowrap">{formatDateTime(r.createdAt)}</td>
                        <td>
                          <StatusBadge status={r.status} />
                        </td>
                        <td>
                          <span className={`badge badge-${pub.tone}`}>{pub.text}</span>
                        </td>
                        <td>
                          <MailBadge mail={r.mail} />
                        </td>
                        <td>
                          <span className={`badge badge-${geo.tone}`} title={r.geo.detail ?? undefined}>
                            {geo.text}
                          </span>
                        </td>
                        <td>
                          <div className="actions gv-row-actions">
                            {canApprove && (
                              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void change(r, () => garage.saveRegistration(r.id, { status: "goedgekeurd" }))}>
                                Goedkeuren
                              </button>
                            )}
                            <label className="gv-inline-select">
                              <span className="sr-only">Status van {r.reference}</span>
                              <select
                                value={r.status}
                                disabled={action.busy}
                                onChange={(e) => void change(r, () => garage.saveRegistration(r.id, { status: e.target.value as GarageStatus }))}
                              >
                                {GARAGE_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {r.status !== "geannuleerd" && (
                              <button
                                type="button"
                                className="btn btn-small btn-quiet"
                                disabled={action.busy}
                                onClick={() => window.confirm(`Inschrijving ${r.reference} annuleren?`) && void change(r, () => garage.cancelRegistration(r.id))}
                              >
                                Annuleren
                              </button>
                            )}
                            {r.publish && !r.publicationWithdrawnAt && r.status !== "geannuleerd" && (
                              <button
                                type="button"
                                className="btn btn-small btn-quiet"
                                disabled={action.busy}
                                onClick={() =>
                                  window.confirm("De locatie verdwijnt van de openbare kaart (binnen een minuut) en uit nieuwe flyers. Reeds gedrukte flyers kunnen niet terug. Doorgaan?") &&
                                  void change(r, () => garage.withdrawRegistration(r.id))
                                }
                              >
                                Publicatie intrekken
                              </button>
                            )}
                            <a className="btn btn-small btn-quiet" href={garageHref("deelnemers", r.id)}>
                              Fiche
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {mayExport && (
        <div className="gv-export">
          <h3>Excel-export (administratief)</h3>
          <p className="muted small">Met namen, e-mail en telefoon: alleen voor bevoegde organisatoren, nooit publiek delen. Elke export staat in het logboek.</p>
          <div className="gv-inline">
            {exportable.length > 1 && (
              <label className="field">
                <span>Wijk</span>
                <select value={exportWijk} onChange={(e) => setExportWijk(e.target.value)}>
                  <option value="">Alle wijken die ik mag zien</option>
                  {exportable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="btn btn-small" disabled={download.busy} onClick={() => void download.run(() => downloadGarageExport(year, exportWijk || undefined))}>
              <Download size={15} aria-hidden="true" />
              {download.busy ? "Export maken…" : "Excel-export (.xlsx)"}
            </button>
          </div>
          <ErrorNote>{download.error}</ErrorNote>
          <button type="button" className="btn btn-small" aria-expanded={listing} onClick={() => setListing((v) => !v)}>
            Deelnemerslijst (afdrukbaar)
          </button>
        </div>
      )}
      {mayExport && listing && <GarageDeelnemerslijst year={year} wijken={exportable} onClose={() => setListing(false)} />}
    </section>
  );
}

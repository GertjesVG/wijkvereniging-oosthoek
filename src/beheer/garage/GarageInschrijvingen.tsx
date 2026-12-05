// Garageverkoop › Inschrijvingen (ontwerp §4, opdracht §8): lijst met zoeken, sorteren en filters, handmatig toevoegen, status
// wijzigen, annuleren, publicatie intrekken en de administratieve Excel-export. De server levert alleen de inschrijvingen
// waarvan de gebruiker de persoonsgegevens mag zien; dit scherm gebruikt dezelfde grenzen alleen voor wat het toont.
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ChevronDown, Copy, Download, MapPin, Plus, Printer, RefreshCw } from "lucide-react";
import { shortName } from "../../communicatie/verbinding";
import type { GarageRegistration, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { downloadGarageExport, garage, type RegistrationInput } from "../../garage/client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { Deelnemerfiche } from "./GarageDeelnemer";
import { GarageDeelnemerslijst } from "./GarageDeelnemerslijst";
import { MailBadge, PanelHead, STATUS_LABELS, StatusBadge, WijkDot, associationName, fold, geoState, isMainRole, sourceText, useLoad, type GarageContext } from "./ui";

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

type MapFilter = "" | "publiek" | "niet" | "ingetrokken" | "zonder" | "niet_gevonden";

export function GarageInschrijvingen({ ctx, initialStatus, openId = null }: { ctx: GarageContext; initialStatus: string | null; openId?: number | null }) {
  const { me, event, associations, scope, colorOf } = ctx;
  const year = event!.year;
  const main = isMainRole(me);
  const list = useLoad(() => garage.registrations(year), [year]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<GarageStatus | "">(GARAGE_STATUSES.includes(initialStatus as GarageStatus) ? (initialStatus as GarageStatus) : "");
  const [kaart, setKaart] = useState<MapFilter>("");
  const [dubbel, setDubbel] = useState(false);
  const [sort, setSort] = useState<Sort>("nieuwste");
  const [expanded, setExpanded] = useState<number | null>(openId);
  const [adding, setAdding] = useState(false);
  const [listing, setListing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const download = useAction();

  // Vanaf de kaart of een melding: die ene deelnemer opengeklapt en in beeld.
  useEffect(() => {
    if (openId === null) return;
    setExpanded(openId);
    if (list.data) document.getElementById(`gv-reg-${openId}`)?.scrollIntoView({ block: "start" });
  }, [openId, list.data]);

  // Met een gekozen wijk (hoofdbeheerder) alleen die wijk; de opengevraagde deelnemer blijft altijd zichtbaar.
  const items = useMemo(() => (list.data ?? []).filter((r) => !scope || r.associationId === scope || r.id === openId), [list.data, scope, openId]);
  const count = (pick: (r: GarageRegistration) => boolean) => items.filter(pick).length;
  const live = (r: GarageRegistration) => r.status !== "geannuleerd";

  const shown = useMemo(() => {
    const q = fold(query.trim());
    const wijkOf = (r: GarageRegistration) => associationName(associations, r.associationId);
    const filtered = items.filter((r) => {
      if (status && r.status !== status) return false;
      if (dubbel && r.duplicates.length === 0) return false;
      if (kaart === "publiek" && publication(r).tone !== "ok") return false;
      if (kaart === "niet" && (r.publish || r.status === "geannuleerd")) return false;
      if (kaart === "ingetrokken" && !r.publicationWithdrawnAt) return false;
      if (kaart === "zonder" && (geoState(r).reliable || r.status === "geannuleerd")) return false;
      if (kaart === "niet_gevonden" && r.geo.status !== "niet_gevonden") return false;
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
  }, [items, associations, query, status, dubbel, kaart, sort]);

  const replace = (updated: GarageRegistration) => list.setData((all) => (all ? all.map((r) => (r.id === updated.id ? updated : r)) : all));

  // Wijken waarvan de gebruiker de persoonsgegevens mag exporteren; lezen van de andere wijk geeft op zichzelf geen export
  // (server: exportScope in src/garage/regels.ts). Met een gekozen wijk alleen die.
  const exportable = associations.filter(
    (a) => (main || a.id === me.associationId || (me.rights.alle_wijken_lezen === true && me.rights.alle_wijken_exporteren === true)) && (!scope || a.id === scope),
  );
  const mayExport = me.role !== "alleen_lezen" && exportable.length > 0;
  const exportWijk = scope && exportable.some((a) => a.id === scope) ? scope : undefined;

  const filtersActive = query || status || kaart || dubbel;
  const several = !scope && associations.length > 1;

  return (
    <section className="panel" aria-labelledby="gv-regs">
      <PanelHead id="gv-regs" title={`Inschrijvingen ${year}`} hint={main ? undefined : "De deelnemers van je eigen wijk. Namen en adressen horen enkel in dit beheer thuis."}>
        <div className="actions">
          <button type="button" className="btn btn-small btn-quiet" onClick={() => void list.reload()} disabled={list.loading}>
            <RefreshCw size={15} aria-hidden="true" />
            Vernieuwen
          </button>
          {mayExport && (
            <button type="button" className="btn btn-small" disabled={download.busy} onClick={() => void download.run(() => downloadGarageExport(year, exportWijk))}>
              <Download size={15} aria-hidden="true" />
              {download.busy ? "Export maken…" : "Excel-export (.xlsx)"}
            </button>
          )}
          {mayExport && (
            <button type="button" className="btn btn-small" aria-expanded={listing} onClick={() => setListing((v) => !v)}>
              <Printer size={15} aria-hidden="true" />
              Deelnemerslijst
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
            <Plus size={15} aria-hidden="true" />
            Handmatig toevoegen
          </button>
        </div>
      </PanelHead>
      <ErrorNote>{download.error}</ErrorNote>

      {list.data && (
        <dl className="stats">
          <div className="stat">
            <dt>Ingeschreven</dt>
            <dd>{count(live)}</dd>
            <small>{several ? associations.map((a) => `${shortName(a.name)} ${items.filter((r) => live(r) && r.associationId === a.id).length}`).join(" · ") : "zonder geannuleerde"}</small>
          </div>
          <div className="stat">
            <dt>Nieuw</dt>
            <dd>{count((r) => r.status === "nieuw")}</dd>
            <small>wachten op goedkeuring</small>
          </div>
          <div className="stat">
            <dt>Te controleren</dt>
            <dd>{count((r) => r.status === "te_controleren")}</dd>
            <small>adres of wijk onzeker</small>
          </div>
          <div className="stat">
            <dt>Goedgekeurd</dt>
            <dd>{count((r) => r.status === "goedgekeurd" || r.status === "bevestigd")}</dd>
            <small>met een vast nummer</small>
          </div>
          <div className="stat">
            <dt>Op de kaart</dt>
            <dd>{count((r) => live(r) && geoState(r).reliable)}</dd>
            <small>{count((r) => live(r) && !geoState(r).reliable)} nog zonder plaats</small>
          </div>
          <div className="stat">
            <dt>Geannuleerd</dt>
            <dd>{count((r) => r.status === "geannuleerd")}</dd>
          </div>
        </dl>
      )}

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
      {mayExport && listing && <GarageDeelnemerslijst year={year} wijken={exportable} onClose={() => setListing(false)} />}

      <div className="filters">
        <label className="field search">
          <span>Zoeken</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nummer, naam, e-mail of straat" autoComplete="off" />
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
          <span>Kaart</span>
          <select value={kaart} onChange={(e) => setKaart(e.target.value as MapFilter)}>
            <option value="">Alle</option>
            <option value="publiek">Mag op de openbare kaart</option>
            <option value="niet">Niet publiek</option>
            <option value="ingetrokken">Publicatie ingetrokken</option>
            <option value="zonder">Nog zonder plaats op de kaart</option>
            <option value="niet_gevonden">Adres niet gevonden</option>
          </select>
        </label>
        <label className="field">
          <span>Sorteren</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {SORTS.filter(([value]) => value !== "wijk" || several).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="check filter-check">
          <input type="checkbox" checked={dubbel} onChange={(e) => setDubbel(e.target.checked)} />
          <span>Zelfde verkoopadres</span>
        </label>
        {filtersActive && (
          <button
            type="button"
            className="btn btn-small btn-quiet"
            onClick={() => {
              setQuery("");
              setStatus("");
              setKaart("");
              setDubbel(false);
            }}
          >
            Filters wissen
          </button>
        )}
      </div>

      <ErrorNote>{list.error}</ErrorNote>
      {list.loading && !list.data && <p className="muted">Inschrijvingen laden…</p>}
      {list.data && (
        <>
          <p className="muted small" aria-live="polite">
            {shown.length === items.length ? `${items.length} ${items.length === 1 ? "inschrijving" : "inschrijvingen"}` : `${shown.length} van ${items.length} inschrijvingen`}
          </p>
          {shown.length === 0 ? (
            <p className="empty">{items.length === 0 ? "Nog geen inschrijvingen." : "Geen inschrijvingen gevonden met deze filters."}</p>
          ) : (
            <ul className="registrations gv-reglist">
              {shown.map((r) => {
                const pub = publication(r);
                const geo = geoState(r);
                const open = expanded === r.id;
                const color = colorOf(r.associationId);
                return (
                  <li key={r.id} id={`gv-reg-${r.id}`} className={`registration${r.status === "geannuleerd" ? " is-cancelled" : ""}${r.status === "te_controleren" ? " is-check" : ""}`}>
                    <button type="button" className="registration-head" aria-expanded={open} aria-controls={`gv-reg-body-${r.id}`} onClick={() => setExpanded(open ? null : r.id)}>
                      <span className="reg-ref">
                        {r.reference}
                        {r.location && (
                          <span className="gv-nr-chip" style={{ background: color }}>
                            {r.location.label}
                          </span>
                        )}
                      </span>
                      <span className="reg-main">
                        <strong>
                          {r.firstName} {r.lastName}
                        </strong>
                        <span className="muted gv-reg-sub">
                          <WijkDot color={color} />
                          {saleAddress(r)} · {r.associationId ? shortName(associationName(associations, r.associationId)) : "wijk nog te kiezen"}
                        </span>
                      </span>
                      <span className="reg-meta">
                        <span className="muted">
                          {formatDateTime(r.createdAt)} · {sourceText(r)}
                        </span>
                        <span className="badges">
                          <StatusBadge status={r.status} />
                          {r.status !== "geannuleerd" && pub.tone !== "ok" && <span className={`badge badge-${pub.tone}`}>{pub.text}</span>}
                          {r.status !== "geannuleerd" && !geo.reliable && (
                            <span className={`badge badge-${geo.tone === "bad" ? "bad" : "warn"}`}>
                              <MapPin size={12} aria-hidden="true" /> {geo.text === "Niet gevonden" ? "Adres niet gevonden" : "Nog niet op de kaart"}
                            </span>
                          )}
                          {r.duplicates.length > 0 && (
                            <span className="badge badge-warn">
                              <Copy size={12} aria-hidden="true" /> Zelfde verkoopadres
                            </span>
                          )}
                          {r.mail && r.mail.state !== "geen" && <MailBadge mail={r.mail} />}
                        </span>
                      </span>
                      <ChevronDown className="chevron" size={18} aria-hidden="true" />
                    </button>
                    {open && (
                      <div id={`gv-reg-body-${r.id}`}>
                        <Deelnemerfiche ctx={ctx} id={r.id} onChange={replace} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// Garageverkoop › Inschrijvingen: de fiche van één deelnemer (opdracht §8), uitgeklapt in de lijst zoals bij Sinterklaas: status
// en goedkeuren, gegevens wijzigen, plaats op de kaart, persoonsgegevens wissen en de mails aan deze deelnemer.
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Check, MapPin, Trash2 } from "lucide-react";
import type { GarageRegistration, GarageStatus } from "../../garage/api";
import { ERASE_CONFIRM, GARAGE_STATUSES } from "../../garage/regels";
import { garage, type RegistrationPatch } from "../../garage/client";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { MailBadge, STATUS_LABELS, StatusBadge, canEditAssociation, geoState, isMainRole, sourceText, useLoad, type GarageContext } from "./ui";

const GarageCommunicatie = lazy(() => import("./GarageCommunicatie"));

type Draft = {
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
  status: GarageStatus;
  publish: boolean;
  internalNote: string;
};

const draftOf = (r: GarageRegistration): Draft => ({
  firstName: r.firstName,
  lastName: r.lastName,
  email: r.email,
  phone: r.phone ?? "",
  street: r.street,
  houseNumber: r.houseNumber,
  box: r.box ?? "",
  otherSale: r.sale !== null,
  saleStreet: r.sale?.street ?? "",
  saleNumber: r.sale?.houseNumber ?? "",
  saleBox: r.sale?.box ?? "",
  categories: r.categories.join(", "),
  associationId: r.associationId ?? "",
  status: r.status,
  publish: r.publish,
  internalNote: r.internalNote ?? "",
});

function patchOf(before: Draft, after: Draft): RegistrationPatch {
  const patch: RegistrationPatch = {};
  const orNull = (v: string) => (v.trim() === "" ? null : v.trim());
  for (const key of ["firstName", "lastName", "email", "street", "houseNumber"] as const) if (after[key] !== before[key]) patch[key] = after[key].trim();
  if (after.phone !== before.phone) patch.phone = orNull(after.phone);
  if (after.box !== before.box) patch.box = orNull(after.box);
  if (after.otherSale !== before.otherSale || after.saleStreet !== before.saleStreet || after.saleNumber !== before.saleNumber || after.saleBox !== before.saleBox)
    patch.sale = after.otherSale ? { street: after.saleStreet.trim(), houseNumber: after.saleNumber.trim(), box: orNull(after.saleBox) } : null;
  if (after.categories !== before.categories) patch.categories = after.categories.split(",").map((c) => c.trim()).filter(Boolean);
  if (after.associationId !== before.associationId) patch.associationId = after.associationId || null;
  if (after.status !== before.status) patch.status = after.status;
  if (after.publish !== before.publish) patch.publish = after.publish;
  if (after.internalNote !== before.internalNote) patch.internalNote = orNull(after.internalNote);
  return patch;
}

// Persoonsgegevens wissen met bevestiging: de gebruiker typt WISSEN (zoals bij "Bewaren en wissen"). Ook gebruikt door Jaarplanning.
// erase doet het wissen en geeft de melding terug die daarna getoond wordt.
export function EraseConfirm({ label, text, erase }: { label: string; text: ReactNode; erase: () => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (typed !== ERASE_CONFIRM) return;
    const message = await action.run(erase);
    if (message !== undefined) {
      setDone(message);
      setOpen(false);
      setTyped("");
    }
  }
  return (
    <>
      {open ? (
        <form className="erase-confirm" onSubmit={(e) => void submit(e)}>
          <p>
            <strong>Let op: dit kan niet ongedaan gemaakt worden.</strong> {text}
          </p>
          <label className="field">
            <span>Typ {ERASE_CONFIRM} om te bevestigen</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={action.busy} />
          </label>
          <div className="actions">
            <button type="submit" className="btn btn-danger btn-small" disabled={action.busy || typed !== ERASE_CONFIRM}>
              Definitief wissen
            </button>
            <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => { setOpen(false); setTyped(""); }}>
              Annuleren
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-small btn-danger" onClick={() => setOpen(true)}>
            <Trash2 size={14} aria-hidden="true" /> {label}
          </button>
        </div>
      )}
      {done && <p className="note" role="status">{done}</p>}
      <ErrorNote>{action.error}</ErrorNote>
    </>
  );
}

// Plaats van het verkoopadres op de interne kaart: in gewone woorden, opnieuw opzoeken of de handmatige plaats wissen. Een
// verkeerde plaats verbeter je op "Deelnemers op kaart" door de marker te verslepen.
function PositionPart({ ctx, reg, onChange }: { ctx: GarageContext; reg: GarageRegistration; onChange: (r: GarageRegistration) => void }) {
  const { me, event } = ctx;
  const geo = geoState(reg);
  const action = useAction();
  const mayEdit = reg.status !== "geannuleerd" && (reg.associationId === null ? isMainRole(me) : canEditAssociation(me, reg.associationId));
  // Eerst de wijziging, daarna de inschrijving opnieuw laden (de server berekent de kaartstatus).
  const act = async (work: () => Promise<unknown>) => {
    const updated = await action.run(async () => {
      await work();
      return garage.registration(reg.id);
    });
    if (updated) onChange(updated);
  };
  return (
    <section aria-labelledby={`gdn-pos-${reg.id}`}>
      <h4 id={`gdn-pos-${reg.id}`}>Plaats op de kaart</h4>
      <p>
        <span className={`badge badge-${geo.tone}`}>{geo.text}</span>{" "}
        {reg.geo.status === "niet_gevonden" && reg.geo.detail && <span className="muted small">{reg.geo.detail}</span>}
      </p>
      <p className="muted small">
        {geo.reliable ? "Het verkoopadres staat op de interne kaart." : "Zonder plaats staat het verkoopadres niet op de kaart."} De openbare kaart toont alleen goedgekeurde
        adressen met toestemming.
      </p>
      {mayEdit && (
        <div className="actions">
          <a className="btn btn-small" href={garageHref("kaart")}>
            <MapPin size={15} aria-hidden="true" />
            {geo.reliable ? "Bekijken of verbeteren op de kaart" : "Aanduiden op de kaart"}
          </a>
          <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void act(() => garage.geocode(event!.year, [], [reg.id]))}>
            Adres opnieuw opzoeken
          </button>
          {reg.geo.status === "handmatig" && (
            <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void act(() => garage.resetRegistrationPosition(reg.id))}>
              Handmatige plaats wissen
            </button>
          )}
        </div>
      )}
      <ErrorNote>{action.error}</ErrorNote>
    </section>
  );
}

// De fiche van één deelnemer, uitgeklapt in de lijst van Inschrijvingen (zoals een inschrijving bij Sinterklaas): status en
// goedkeuren, gegevens wijzigen, plaats op de kaart, wissen (hoofdbeheerder) en de mails aan deze deelnemer.
export function Deelnemerfiche({ ctx, id, onChange }: { ctx: GarageContext; id: number; onChange: (r: GarageRegistration) => void }) {
  const { me, events, associations } = ctx;
  const load = useLoad(() => garage.registration(id), [id]);
  const reg = load.data;
  const saved = useMemo(() => (reg ? draftOf(reg) : null), [reg]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();

  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  if (load.error) return <div className="details"><ErrorNote>{load.error}</ErrorNote></div>;
  if (!reg || !draft || !saved) return <p className="muted details">Deelnemer laden…</p>;

  const event = events.find((e) => e.id === reg.eventId);
  const patch = patchOf(saved, draft);
  const changed = Object.keys(patch).length > 0;
  const choices = associations.filter((a) => event?.associations.find((x) => x.id === a.id)?.active || a.id === reg.associationId);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const show = (r: GarageRegistration) => {
    load.setData(r);
    onChange(r);
  };

  async function save(work: () => Promise<GarageRegistration>, message: string) {
    setDone(null);
    const updated = await action.run(work);
    if (updated) {
      show(updated);
      setDone(message);
    }
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (changed) void save(() => garage.saveRegistration(reg.id, patch), "Opgeslagen.");
  };

  const withdrawn = reg.publicationWithdrawnAt;
  const canApprove = (reg.status === "nieuw" || reg.status === "te_controleren") && reg.associationId !== null && canEditAssociation(me, reg.associationId);
  return (
    <div className="details gv-details">
      <section aria-labelledby={`gdn-st-${reg.id}`}>
        <h4 id={`gdn-st-${reg.id}`}>Status en publicatie</h4>
        {reg.erasedAt && (
          <p className="note gv-check" role="status">
            <strong>Gegevens gewist op {formatDateTime(reg.erasedAt)}.</strong> Naam, e-mail, telefoon, adressen en opmerkingen zijn weg, ook uit de mailhistoriek. Het nummer en de tellingen blijven.
          </p>
        )}
        {reg.status === "te_controleren" && (
          <p className="note gv-check">
            <strong>Te controleren.</strong> {reg.associationReason ?? "De wijk staat niet vast."} {isMainRole(me) ? "Kies de wijk bij Gegevens en keur daarna goed." : "De hoofdbeheerder kiest de wijk."}
          </p>
        )}
        {reg.duplicates.length > 0 && (
          <p className="note gv-check" role="status">
            <strong>Zelfde verkoopadres</strong> als <strong>{reg.duplicates.join(", ")}</strong>. Mogelijk dubbel of buren die samen verkopen: kijk het na; er wordt niets automatisch verwijderd.
          </p>
        )}
        <dl className="gv-facts">
          <div>
            <dt>Status</dt>
            <dd>
              <StatusBadge status={reg.status} />
            </dd>
          </div>
          <div>
            <dt>Deelnemersnummer</dt>
            <dd>{reg.location ? reg.location.label : "Komt bij de goedkeuring"}</dd>
          </div>
          <div>
            <dt>Openbare kaart en flyer</dt>
            <dd>
              {withdrawn ? (
                <span className="badge badge-bad">Ingetrokken op {formatDateTime(withdrawn)}</span>
              ) : reg.publish ? (
                <span className="badge badge-ok">Mag erop</span>
              ) : (
                <span className="badge badge-muted">Niet publiek</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Bevestigingsmail</dt>
            <dd>
              <MailBadge mail={reg.mail} />
            </dd>
          </div>
          <div>
            <dt>Ingeschreven</dt>
            <dd>
              {formatDateTime(reg.createdAt)} · {sourceText(reg)}
            </dd>
          </div>
          <div>
            <dt>Voorwaarden en privacy</dt>
            <dd>
              {reg.conditionsAck ? "Voorwaarden aanvaard" : "Voorwaarden niet bevestigd"}
              {reg.privacyAckAt ? " · privacyverklaring gelezen" : ""}
              {!reg.addressNoticeAck && (
                <>
                  {" · adresmelding niet bevestigd "}
                  {event?.addressNotice && (
                    <button type="button" className="linkish" disabled={action.busy} onClick={() => void save(() => garage.saveRegistration(reg.id, { addressNoticeAck: true }), "Adresmelding geregistreerd.")}>
                      als aanvaard registreren
                    </button>
                  )}
                </>
              )}
            </dd>
          </div>
          {reg.participantNote && (
            <div className="gv-wide">
              <dt>Opmerking van de deelnemer</dt>
              <dd>{reg.participantNote}</dd>
            </div>
          )}
        </dl>
        {!reg.erasedAt && (
          <div className="actions gv-fiche-actions">
            {canApprove && (
              <button type="button" className="btn btn-primary btn-small" disabled={action.busy} onClick={() => void save(() => garage.saveRegistration(reg.id, { status: "goedgekeurd" }), "Goedgekeurd.")}>
                <Check size={15} aria-hidden="true" />
                Goedkeuren
              </button>
            )}
            {reg.publish && !withdrawn && reg.status !== "geannuleerd" && (
              <button
                type="button"
                className="btn btn-small btn-quiet"
                disabled={action.busy}
                onClick={() =>
                  window.confirm("Het adres verdwijnt van de openbare kaart (binnen een minuut) en uit nieuwe flyers. Reeds gedrukte flyers kunnen niet terug. Doorgaan?") &&
                  void save(() => garage.withdrawRegistration(reg.id), "Publicatie ingetrokken.")
                }
              >
                Publicatie intrekken
              </button>
            )}
            {reg.status !== "geannuleerd" && (
              <button
                type="button"
                className="btn btn-small btn-quiet"
                disabled={action.busy}
                onClick={() => window.confirm(`Inschrijving ${reg.reference} annuleren?`) && void save(() => garage.cancelRegistration(reg.id), "Geannuleerd.")}
              >
                Inschrijving annuleren
              </button>
            )}
            {done && !changed && <span className="muted small" role="status">{done}</span>}
          </div>
        )}
      </section>

      {!reg.erasedAt && (
        <form className="gv-form" onSubmit={submit} aria-labelledby={`gdn-edit-${reg.id}`}>
          <h4 id={`gdn-edit-${reg.id}`}>Gegevens</h4>
          <div className="grid-form">
            <label className="field">
              <span>Voornaam</span>
              <input value={draft.firstName} onChange={(e) => set("firstName", e.target.value)} required />
            </label>
            <label className="field">
              <span>Familienaam</span>
              <input value={draft.lastName} onChange={(e) => set("lastName", e.target.value)} required />
            </label>
            <label className="field">
              <span>E-mailadres</span>
              <input type="email" value={draft.email} onChange={(e) => set("email", e.target.value)} required />
            </label>
            <label className="field">
              <span>Telefoon</span>
              <input value={draft.phone} onChange={(e) => set("phone", e.target.value)} />
            </label>
            <label className="field">
              <span>Straat</span>
              <input value={draft.street} onChange={(e) => set("street", e.target.value)} required />
            </label>
            <div className="gv-numbers">
              <label className="field">
                <span>Huisnummer</span>
                <input value={draft.houseNumber} onChange={(e) => set("houseNumber", e.target.value)} required />
              </label>
              <label className="field">
                <span>Bus</span>
                <input value={draft.box} onChange={(e) => set("box", e.target.value)} />
              </label>
            </div>
            <label className="check wide">
              <input type="checkbox" checked={draft.otherSale} onChange={(e) => set("otherSale", e.target.checked)} />
              <span>De verkoop is op een ander adres</span>
            </label>
            {draft.otherSale && (
              <>
                <label className="field">
                  <span>Verkoopadres: straat</span>
                  <input value={draft.saleStreet} onChange={(e) => set("saleStreet", e.target.value)} required />
                </label>
                <div className="gv-numbers">
                  <label className="field">
                    <span>Nummer</span>
                    <input value={draft.saleNumber} onChange={(e) => set("saleNumber", e.target.value)} required />
                  </label>
                  <label className="field">
                    <span>Bus</span>
                    <input value={draft.saleBox} onChange={(e) => set("saleBox", e.target.value)} />
                  </label>
                </div>
              </>
            )}
            <label className="field">
              <span>Wijk</span>
              <select value={draft.associationId} onChange={(e) => set("associationId", e.target.value)} disabled={!isMainRole(me)}>
                <option value="">Nog te kiezen</option>
                {choices.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Status</span>
              <select value={draft.status} onChange={(e) => set("status", e.target.value as GarageStatus)}>
                {GARAGE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field wide">
              <span>Wat wordt er verkocht (gescheiden door komma's)</span>
              <input value={draft.categories} onChange={(e) => set("categories", e.target.value)} />
            </label>
            <label className="check wide">
              <input type="checkbox" checked={draft.publish} onChange={(e) => set("publish", e.target.checked)} />
              <span>Mag op de openbare kaart en flyer{withdrawn ? " (zet je dit weer aan, dan vervalt de intrekking)" : ""}</span>
            </label>
            <label className="field wide">
              <span>Interne opmerking (nooit publiek)</span>
              <textarea rows={2} value={draft.internalNote} onChange={(e) => set("internalNote", e.target.value)} />
            </label>
            <div className="actions wide">
              <button type="submit" className="btn btn-primary btn-small" disabled={action.busy || !changed}>
                {action.busy ? "Bezig…" : "Wijzigingen opslaan"}
              </button>
              {changed && (
                <button type="button" className="btn btn-small btn-quiet" onClick={() => setDraft(saved)} disabled={action.busy}>
                  Ongedaan maken
                </button>
              )}
            </div>
          </div>
          <ErrorNote>{action.error}</ErrorNote>
        </form>
      )}

      {!reg.erasedAt && <PositionPart ctx={ctx} reg={reg} onChange={show} />}

      <section className="gv-full" aria-labelledby={`gdn-comm-${reg.id}`}>
        <h4 id={`gdn-comm-${reg.id}`}>Mails aan deze deelnemer</h4>
        <Suspense fallback={<p className="muted">Laden…</p>}>
          <GarageCommunicatie eventId={reg.eventId} mode="deelnemer" registrationId={reg.id} />
        </Suspense>
      </section>

      {isMainRole(me) && !reg.erasedAt && (
        <section className="gv-full" aria-labelledby={`gdn-erase-${reg.id}`}>
          <h4 id={`gdn-erase-${reg.id}`}>Persoonsgegevens wissen</h4>
          <p className="muted small">Voor een verzoek van de deelnemer (AVG). Dit kan in elke fase van het jaar.</p>
          <EraseConfirm
            label="Persoonsgegevens wissen"
            text="Naam, e-mail, telefoon, adressen en opmerkingen verdwijnen ook uit de mailhistoriek. Het nummer en de tellingen blijven."
            erase={async () => {
              await garage.eraseRegistration(reg.id);
              show(await garage.registration(reg.id));
              return "Persoonsgegevens gewist.";
            }}
          />
        </section>
      )}
    </div>
  );
}

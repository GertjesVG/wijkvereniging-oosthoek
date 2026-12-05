// Garageverkoop › Deelnemersbeheer (opdracht §8): alle gegevens van één deelnemer, wijzigen, en de communicatiehistoriek.
// Zonder gekozen deelnemer: zoeken in de inschrijvingen van het gekozen jaar.
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import type { GarageRegistration, GarageStatus } from "../../garage/api";
import { ERASE_CONFIRM, GARAGE_STATUSES } from "../../garage/regels";
import { garage, type RegistrationPatch } from "../../garage/client";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { addressOf } from "./GarageInschrijvingen";
import { GEO_LABELS, MailBadge, STATUS_LABELS, StatusBadge, associationName, canEditAssociation, fold, geoState, isMainRole, sourceText, useLoad, type GarageContext } from "./ui";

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

function Picker({ ctx }: { ctx: GarageContext }) {
  const { event, associations } = ctx;
  const year = event!.year;
  const list = useLoad(() => garage.registrations(year), [year]);
  const [query, setQuery] = useState("");
  const q = fold(query.trim());
  const found = useMemo(
    () =>
      (list.data ?? [])
        .filter((r) => !q || fold(`${r.reference} ${r.firstName} ${r.lastName} ${r.email} ${addressOf(r.street, r.houseNumber, r.box)} ${r.location?.label ?? ""}`).includes(q))
        .slice(0, 30),
    [list.data, q],
  );
  return (
    <section className="panel" aria-labelledby="gdn-pick">
      <h2 id="gdn-pick">Deelnemersbeheer</h2>
      <p className="muted small">Kies een deelnemer om alle gegevens te zien en te wijzigen. Zoek op naam, e-mail, adres, inschrijvings- of deelnemersnummer.</p>
      <label className="field search">
        <span>Zoeken</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" autoFocus />
      </label>
      <ErrorNote>{list.error}</ErrorNote>
      {!list.data && !list.error && <p className="muted">Laden…</p>}
      {list.data && found.length === 0 && <p className="empty">Geen deelnemers gevonden.</p>}
      <ul className="gv-rows">
        {found.map((r) => (
          <li key={r.id} className="gv-row">
            <div className="gv-row-main">
              <div className="gv-row-head">
                <strong>
                  {r.firstName} {r.lastName}
                </strong>
                <span className="muted small">{r.reference}</span>
                <StatusBadge status={r.status} />
              </div>
              <span className="gv-row-sub">
                {addressOf(r.street, r.houseNumber, r.box)} · {associationName(associations, r.associationId)}
                {r.location ? ` · nr. ${r.location.label}` : ""}
              </span>
            </div>
            <a className="btn btn-small" href={garageHref("deelnemers", r.id)}>
              Openen
            </a>
          </li>
        ))}
      </ul>
      {list.data && list.data.length > found.length && !q && <p className="muted small">De eerste {found.length} van {list.data.length}; zoek om er een te vinden.</p>}
    </section>
  );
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

// Positie van het verkoopadres: zien, opnieuw opzoeken of met de hand aanduiden (zelfde rechten als de locatie).
function PositionPanel({ ctx, reg, onChange }: { ctx: GarageContext; reg: GarageRegistration; onChange: (r: GarageRegistration) => void }) {
  const { me, event } = ctx;
  const geo = geoState(reg);
  const [lat, setLat] = useState(reg.geo.lat !== null ? String(reg.geo.lat) : "");
  const [lon, setLon] = useState(reg.geo.lon !== null ? String(reg.geo.lon) : "");
  const action = useAction();
  const mayEdit = reg.status !== "geannuleerd" && (reg.associationId === null ? isMainRole(me) : canEditAssociation(me, reg.associationId));
  const latNumber = Number(lat.replace(",", "."));
  const lonNumber = Number(lon.replace(",", "."));
  const valid = lat.trim() !== "" && lon.trim() !== "" && Number.isFinite(latNumber) && Number.isFinite(lonNumber) && Math.abs(latNumber) <= 90 && Math.abs(lonNumber) <= 180;
  const refresh = async () => {
    const updated = await action.run(() => garage.registration(reg.id));
    if (updated) onChange(updated);
  };
  // Eerst de wijziging, daarna de inschrijving opnieuw laden (de server berekent de kaartstatus).
  const act = async (work: () => Promise<unknown>) => {
    const ok = await action.run(async () => {
      await work();
      return true;
    });
    if (ok) await refresh();
  };
  return (
    <section className="panel" aria-labelledby="gdn-pos">
      <h2 id="gdn-pos">Positie op de kaart</h2>
      <p className="muted small">
        Positie van het verkoopadres. Ze staat alleen op de interne kaart; de openbare kaart toont enkel goedgekeurde locaties met publicatietoestemming.
      </p>
      <p>
        <span className={`badge badge-${geo.tone}`}>{geo.text}</span>{" "}
        {reg.geo.status && <span className="muted small">{GEO_LABELS[reg.geo.status]}</span>}
        {reg.geo.detail && <span className="muted small"> · {reg.geo.detail}</span>}
      </p>
      {reg.geo.lat !== null && reg.geo.lon !== null && (
        <p className="small">
          {reg.geo.lat.toFixed(6)}, {reg.geo.lon.toFixed(6)} ·{" "}
          <a href={`https://www.openstreetmap.org/?mlat=${reg.geo.lat}&mlon=${reg.geo.lon}#map=18/${reg.geo.lat}/${reg.geo.lon}`} target="_blank" rel="noreferrer">
            Bekijken op OpenStreetMap
          </a>
        </p>
      )}
      {mayEdit && (
        <div className="gv-inline">
          <label className="field gv-short">
            <span>Breedtegraad</span>
            <input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="51.3" />
          </label>
          <label className="field gv-short">
            <span>Lengtegraad</span>
            <input inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="4.8" />
          </label>
          <button
            type="button"
            className="btn btn-small"
            disabled={action.busy || !valid}
            onClick={() => void act(() => garage.setRegistrationPosition(reg.id, latNumber, lonNumber))}
          >
            Positie opslaan
          </button>
          <button
            type="button"
            className="btn btn-small btn-quiet"
            disabled={action.busy}
            onClick={() => void act(() => garage.geocode(event!.year, [], [reg.id]))}
          >
            Opnieuw opzoeken
          </button>
          {reg.geo.status && (
            <button
              type="button"
              className="btn btn-small btn-quiet"
              disabled={action.busy}
              onClick={() =>
                void act(async () => {
                  await garage.resetRegistrationPosition(reg.id);
                  setLat("");
                  setLon("");
                })
              }
            >
              Positie wissen
            </button>
          )}
        </div>
      )}
      {mayEdit && <p className="muted small">Je kunt de plaats ook op de interne kaart aanduiden (Kaart, lijst "Zonder betrouwbare positie").</p>}
      <ErrorNote>{action.error}</ErrorNote>
    </section>
  );
}

function Detail({ ctx, id }: { ctx: GarageContext; id: number }) {
  const { me, events, associations } = ctx;
  const load = useLoad(() => garage.registration(id), [id]);
  const reg = load.data;
  const saved = useMemo(() => (reg ? draftOf(reg) : null), [reg]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();

  useEffect(() => {
    setDraft(saved);
    setDone(null);
  }, [saved]);

  if (load.error) return <section className="panel"><ErrorNote>{load.error}</ErrorNote><a href={garageHref("deelnemers")}>Andere deelnemer kiezen</a></section>;
  if (!reg || !draft || !saved) return <p className="muted">Deelnemer laden…</p>;

  const event = events.find((e) => e.id === reg.eventId);
  const patch = patchOf(saved, draft);
  const changed = Object.keys(patch).length > 0;
  const choices = associations.filter((a) => event?.associations.find((x) => x.id === a.id)?.active || a.id === reg.associationId);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  async function save(work: () => Promise<GarageRegistration>, message: string) {
    setDone(null);
    const updated = await action.run(work);
    if (updated) {
      load.setData(updated);
      setDone(message);
    }
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (changed) void save(() => garage.saveRegistration(reg.id, patch), "Opgeslagen.");
  };

  const withdrawn = reg.publicationWithdrawnAt;
  return (
    <>
      <section className="panel" aria-labelledby="gdn-title">
        <div className="panel-top">
          <div>
            <h2 id="gdn-title">
              {reg.firstName} {reg.lastName}
            </h2>
            <p className="muted small">
              {reg.reference} · {event?.title ?? reg.eventId}
            </p>
          </div>
          <a className="btn btn-small btn-quiet" href={garageHref("deelnemers")}>
            Andere deelnemer kiezen
          </a>
        </div>
        <dl className="gv-facts">
          <div>
            <dt>Inschrijvingsstatus</dt>
            <dd>
              <StatusBadge status={reg.status} />
            </dd>
          </div>
          <div>
            <dt>Deelnemersnummer</dt>
            <dd>{reg.location ? reg.location.label : "Nog geen (komt bij de eerste goedkeuring)"}</dd>
          </div>
          <div>
            <dt>Ingeschreven op</dt>
            <dd>
              {formatDateTime(reg.createdAt)} · {sourceText(reg)}
            </dd>
          </div>
          <div>
            <dt>Bevestigingsmail</dt>
            <dd>
              <MailBadge mail={reg.mail} />
            </dd>
          </div>
          <div>
            <dt>Kaartstatus</dt>
            <dd>
              <span className={`badge badge-${geoState(reg).tone}`}>{geoState(reg).text}</span>
              {reg.location ? ` · locatie ${reg.location.label}` : ""}
            </dd>
          </div>
          <div>
            <dt>Publicatie</dt>
            <dd>
              {withdrawn ? (
                <span className="badge badge-bad">Ingetrokken op {formatDateTime(withdrawn)}</span>
              ) : reg.publish ? (
                <span className="badge badge-ok">Mag op de kaart en flyer</span>
              ) : (
                <span className="badge badge-muted">Niet publiek</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Deelnamevoorwaarden</dt>
            <dd>{reg.conditionsAck ? `Bevestigd (versie ${reg.conditionsAck.version}) op ${formatDateTime(reg.conditionsAck.at)}` : "Niet bevestigd"}</dd>
          </div>
          <div>
            <dt>Privacyverklaring</dt>
            <dd>{reg.privacyAckAt ? `Gelezen (aangevinkt) op ${formatDateTime(reg.privacyAckAt)}` : "Niet geregistreerd (bv. handmatig toegevoegd)"}</dd>
          </div>
          <div>
            <dt>Adrespublicatie</dt>
            <dd>
              {reg.addressNoticeAck ? (
                `Bevestigd (versie ${reg.addressNoticeAck.version}) op ${formatDateTime(reg.addressNoticeAck.at)}`
              ) : (
                <>
                  Niet bevestigd{" "}
                  {event?.addressNotice && (
                    <button type="button" className="linkish" disabled={action.busy} onClick={() => void save(() => garage.saveRegistration(reg.id, { addressNoticeAck: true }), "Adresmelding geregistreerd.")}>
                      Nu als aanvaard registreren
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
        {reg.erasedAt && (
          <p className="note gv-check" role="status">
            <strong>Gegevens gewist op {formatDateTime(reg.erasedAt)}.</strong> Naam, e-mail, telefoon, adressen en opmerkingen zijn weg, ook uit de mailhistoriek. Het nummer en de tellingen blijven.
          </p>
        )}
        {reg.duplicates.length > 0 && (
          <p className="note gv-check" role="status">
            <strong>Zelfde verkoopadres</strong> als{" "}
            <strong>{reg.duplicates.join(", ")}</strong>. Mogelijk een dubbele inschrijving: controleer en annuleer er zelf een als het zo is; er wordt niets automatisch verwijderd.
          </p>
        )}
        {reg.status === "te_controleren" && (
          <p className="note gv-check">
            <strong>Te controleren.</strong> {reg.associationReason ?? "De wijk staat niet vast."} Kies hieronder de wijk en keur daarna goed.
          </p>
        )}
      </section>

      {!reg.erasedAt && (
      <form className="panel gv-form" onSubmit={submit} aria-labelledby="gdn-edit">
        <h2 id="gdn-edit">Gegevens</h2>
        <div className="gv-grid">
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
          <label className="field gv-short">
            <span>Huisnummer</span>
            <input value={draft.houseNumber} onChange={(e) => set("houseNumber", e.target.value)} required />
          </label>
          <label className="field gv-short">
            <span>Bus</span>
            <input value={draft.box} onChange={(e) => set("box", e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.otherSale} onChange={(e) => set("otherSale", e.target.checked)} />
          <span>De verkoop is op een ander adres</span>
        </label>
        {draft.otherSale && (
          <div className="gv-grid">
            <label className="field">
              <span>Verkoopadres: straat</span>
              <input value={draft.saleStreet} onChange={(e) => set("saleStreet", e.target.value)} required />
            </label>
            <label className="field gv-short">
              <span>Nummer</span>
              <input value={draft.saleNumber} onChange={(e) => set("saleNumber", e.target.value)} required />
            </label>
            <label className="field gv-short">
              <span>Bus</span>
              <input value={draft.saleBox} onChange={(e) => set("saleBox", e.target.value)} />
            </label>
          </div>
        )}
        <div className="gv-grid">
          <label className="field">
            <span>Wijkvereniging</span>
            <select value={draft.associationId} onChange={(e) => set("associationId", e.target.value)}>
              <option value="">Nog te kiezen</option>
              {choices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Inschrijvingsstatus</span>
            <select value={draft.status} onChange={(e) => set("status", e.target.value as GarageStatus)}>
              {GARAGE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field gv-wide">
            <span>Verkoopcategorieën (gescheiden door komma's)</span>
            <input value={draft.categories} onChange={(e) => set("categories", e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.publish} onChange={(e) => set("publish", e.target.checked)} />
          <span>Mag op de openbare kaart en flyer{withdrawn ? " (zet je dit weer aan, dan vervalt de intrekking)" : ""}</span>
        </label>
        <label className="field">
          <span>Interne opmerking (nooit publiek)</span>
          <textarea rows={3} value={draft.internalNote} onChange={(e) => set("internalNote", e.target.value)} />
        </label>
        <div className="gv-save">
          <button type="submit" className="btn btn-primary" disabled={action.busy || !changed}>
            {action.busy ? "Bezig…" : "Opslaan"}
          </button>
          {changed && (
            <button type="button" className="btn btn-quiet" onClick={() => setDraft(saved)} disabled={action.busy}>
              Wijzigingen ongedaan maken
            </button>
          )}
          {reg.status !== "geannuleerd" && (
            <button
              type="button"
              className="btn btn-quiet"
              disabled={action.busy}
              onClick={() => window.confirm(`Inschrijving ${reg.reference} annuleren?`) && void save(() => garage.cancelRegistration(reg.id), "Geannuleerd.")}
            >
              Inschrijving annuleren
            </button>
          )}
          {reg.publish && !withdrawn && reg.status !== "geannuleerd" && (
            <button
              type="button"
              className="btn btn-quiet"
              disabled={action.busy}
              onClick={() =>
                window.confirm("De locatie verdwijnt van de openbare kaart (binnen een minuut) en uit nieuwe flyers. Reeds gedrukte flyers kunnen niet terug. Doorgaan?") &&
                void save(() => garage.withdrawRegistration(reg.id), "Publicatie ingetrokken.")
              }
            >
              Publicatie intrekken
            </button>
          )}
          {done && !changed && <span className="muted small" role="status">{done}</span>}
        </div>
        <ErrorNote>{action.error}</ErrorNote>
      </form>

      )}

      {!reg.erasedAt && <PositionPanel ctx={ctx} reg={reg} onChange={(r) => load.setData(r)} />}

      {isMainRole(me) && !reg.erasedAt && (
        <section className="panel" aria-labelledby="gdn-erase">
          <h2 id="gdn-erase">Persoonsgegevens wissen</h2>
          <p className="muted small">Voor een verzoek van de deelnemer (AVG). Dit kan in elke fase van het jaar.</p>
          <EraseConfirm
            label="Persoonsgegevens wissen"
            text="Naam, e-mail, telefoon, adressen en opmerkingen verdwijnen ook uit de mailhistoriek. Het nummer en de tellingen blijven."
            erase={async () => {
              await garage.eraseRegistration(reg.id);
              load.setData(await garage.registration(reg.id));
              return "Persoonsgegevens gewist.";
            }}
          />
        </section>
      )}

      <section className="panel" aria-labelledby="gdn-comm">
        <h2 id="gdn-comm">Communicatiehistoriek</h2>
        <Suspense fallback={<p className="muted">Laden…</p>}>
          <GarageCommunicatie eventId={reg.eventId} mode="deelnemer" registrationId={reg.id} />
        </Suspense>
      </section>
    </>
  );
}

export function GarageDeelnemer({ ctx, id }: { ctx: GarageContext; id: number | null }) {
  return id ? <Detail ctx={ctx} id={id} /> : <Picker ctx={ctx} />;
}

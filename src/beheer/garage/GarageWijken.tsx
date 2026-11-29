// Garageverkoop › Deelnemende wijken (ontwerp §2, opdracht §6): wijkverenigingen met naam, officiële naam, KBO, kleur,
// contact en logo, en per jaar aan of uit. Alleen een hoofdbeheerder maakt of wijzigt wijken; een garagebeheerder mag het
// logo van de eigen wijk vervangen.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Upload } from "lucide-react";
import type { Association } from "../../garage/api";
import { garage, type AssociationInput } from "../../garage/client";
import { ErrorNote, useAction } from "../ui";
import { PanelHead, canEditAssociation, isMainRole, readOnlyNote, type GarageContext } from "./ui";

type Draft = {
  id: string;
  name: string;
  legalName: string;
  enterpriseNumber: string;
  prefix: string;
  color: string;
  contactEmail: string;
  contactPhone: string;
  website: string;
  address: string;
  active: boolean;
  sort: string;
};

const emptyDraft: Draft = { id: "", name: "", legalName: "", enterpriseNumber: "", prefix: "", color: "#24583d", contactEmail: "", contactPhone: "", website: "", address: "", active: true, sort: "0" };

const draftOf = (a: Association): Draft => ({
  id: a.id,
  name: a.name,
  legalName: a.legalName ?? "",
  enterpriseNumber: a.enterpriseNumber ?? "",
  prefix: a.prefix,
  color: a.color ?? "#24583d",
  contactEmail: a.contactEmail ?? "",
  contactPhone: a.contactPhone ?? "",
  website: a.website ?? "",
  address: a.address ?? "",
  active: a.active,
  sort: String(a.sort),
});

const orNull = (v: string) => (v.trim() === "" ? null : v.trim());

function inputOf(d: Draft, creating: boolean): AssociationInput {
  return {
    ...(creating ? { id: d.id.trim() } : {}),
    name: d.name.trim(),
    legalName: orNull(d.legalName),
    enterpriseNumber: orNull(d.enterpriseNumber),
    prefix: d.prefix.trim(),
    color: d.color,
    contactEmail: orNull(d.contactEmail),
    contactPhone: orNull(d.contactPhone),
    website: orNull(d.website),
    address: orNull(d.address),
    active: d.active,
    sort: Number(d.sort) || 0,
  };
}

function Logo({ association }: { association: Association }) {
  return association.logo ? (
    <img className="gv-logo" src={association.logo} alt={`Logo van ${association.name}`} />
  ) : (
    <span className="gv-logo gv-logo-empty">Nog geen logo</span>
  );
}

function AssociationCard({ association, ctx, onSaved }: { association: Association | null; ctx: GarageContext; onSaved: () => void }) {
  const { me } = ctx;
  const creating = association === null;
  const main = isMainRole(me);
  const mayLogo = !creating && canEditAssociation(me, association.id);
  const [draft, setDraft] = useState<Draft>(association ? draftOf(association) : emptyDraft);
  const save = useAction();
  const logo = useAction();
  const fileInput = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (association) setDraft(draftOf(association));
  }, [association]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setDone(null);
    const saved = await save.run(() => garage.saveAssociation(association?.id ?? null, inputOf(draft, creating)));
    if (saved) {
      if (creating) setDraft(emptyDraft);
      setDone(creating ? "Wijk toegevoegd." : "Opgeslagen.");
      onSaved();
    }
  }

  async function upload(file: File | undefined) {
    if (!file || !association) return;
    setDone(null);
    if (await logo.run(() => garage.uploadLogo(association.id, file))) {
      setDone("Logo opgeladen.");
      onSaved();
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <form className="gv-assoc" onSubmit={submit}>
      <fieldset disabled={!main || save.busy}>
        <div className="gv-grid">
          {creating && (
            <label className="field">
              <span>Korte naam (blijft)</span>
              <input value={draft.id} onChange={(e) => set("id", e.target.value)} placeholder="bv. wijk-noord" required pattern="[a-z][a-z0-9\-]{1,30}" />
              <small className="muted">Kleine letters, cijfers en -. Verandert later niet meer.</small>
            </label>
          )}
          <label className="field">
            <span>Naam</span>
            <input value={draft.name} onChange={(e) => set("name", e.target.value)} required />
          </label>
          <label className="field">
            <span>Officiële naam</span>
            <input value={draft.legalName} onChange={(e) => set("legalName", e.target.value)} />
          </label>
          <label className="field">
            <span>KBO-nummer</span>
            <input value={draft.enterpriseNumber} onChange={(e) => set("enterpriseNumber", e.target.value)} />
          </label>
          <label className="field">
            <span>Letter(s) voor de nummers</span>
            <input value={draft.prefix} onChange={(e) => set("prefix", e.target.value.toUpperCase())} maxLength={3} required pattern="[A-Z]{1,3}" />
            <small className="muted">O geeft O-001. Bestaande nummers veranderen niet.</small>
          </label>
          <label className="field gv-color">
            <span>Kleur op kaart en flyer</span>
            <span className="gv-color-row">
              <input type="color" value={draft.color} onChange={(e) => set("color", e.target.value)} aria-label="Kleur kiezen" />
              <input type="text" value={draft.color} onChange={(e) => set("color", e.target.value)} pattern="#[0-9a-fA-F]{6}" aria-label="Kleurcode" />
            </span>
          </label>
          <label className="field">
            <span>Contact: e-mail</span>
            <input type="email" value={draft.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} />
          </label>
          <label className="field">
            <span>Contact: telefoon</span>
            <input value={draft.contactPhone} onChange={(e) => set("contactPhone", e.target.value)} />
          </label>
          <label className="field">
            <span>Website</span>
            <input value={draft.website} onChange={(e) => set("website", e.target.value)} placeholder="https://…" />
          </label>
          <label className="field gv-wide">
            <span>Adres (wijklokaal)</span>
            <input value={draft.address} onChange={(e) => set("address", e.target.value)} />
          </label>
          <label className="field gv-short">
            <span>Volgorde</span>
            <input type="number" inputMode="numeric" value={draft.sort} onChange={(e) => set("sort", e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set("active", e.target.checked)} />
            <span>Wijkvereniging actief</span>
          </label>
        </div>
      </fieldset>
      {main && (
        <div className="gv-save">
          <button type="submit" className="btn btn-primary btn-small" disabled={save.busy}>
            {creating ? "Wijk toevoegen" : "Opslaan"}
          </button>
        </div>
      )}
      {!creating && (
        <div className="gv-logo-row">
          <Logo association={association} />
          {mayLogo && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void upload(e.target.files?.[0])}
              />
              <button type="button" className="btn btn-small" onClick={() => fileInput.current?.click()} disabled={logo.busy}>
                <Upload size={15} aria-hidden="true" />
                {logo.busy ? "Opladen…" : association.logo ? "Logo vervangen" : "Logo opladen"}
              </button>
              <span className="muted small">PNG, JPEG of WebP, hoogstens 1 MB. Een logo dat er niet is, wordt niet verzonnen.</span>
            </>
          )}
        </div>
      )}
      <ErrorNote>{save.error ?? logo.error}</ErrorNote>
      {done && <p className="muted small" role="status">{done}</p>}
    </form>
  );
}

export function GarageWijken({ ctx }: { ctx: GarageContext }) {
  const { me, event, associations, reloadAssociations, onEvent } = ctx;
  const main = isMainRole(me);
  const [adding, setAdding] = useState(false);
  const toggle = useAction();

  const active = (id: string) => event?.associations.find((a) => a.id === id)?.active ?? false;
  async function setActive(id: string, on: boolean) {
    if (!event) return;
    const updated = await toggle.run(() => garage.saveEvent(event.year, { associations: { [id]: on } }));
    if (updated) onEvent(updated);
  }

  return (
    <>
      <section className="panel" aria-labelledby="gw-title">
        <PanelHead
          id="gw-title"
          title="Deelnemende wijken"
          hint="De wijkverenigingen die aan een Garageverkoop kunnen meedoen. Dezelfde gegevens kunnen later bij andere gezamenlijke evenementen dienen."
        >
          {main && (
            <button type="button" className="btn btn-small" onClick={() => setAdding((v) => !v)}>
              <Plus size={15} aria-hidden="true" />
              Wijkvereniging toevoegen
            </button>
          )}
        </PanelHead>
        {!main && <p className="note">{readOnlyNote} Een garagebeheerder kan wel het logo van de eigen wijk vervangen.</p>}
        {adding && (
          <div className="gv-card">
            <h3>Nieuwe wijkvereniging</h3>
            <AssociationCard
              association={null}
              ctx={ctx}
              onSaved={() => {
                setAdding(false);
                void reloadAssociations();
              }}
            />
          </div>
        )}
      </section>

      {event && (
        <section className="panel" aria-labelledby="gw-year">
          <h2 id="gw-year">Deelname in {event.year}</h2>
          <p className="muted small">Een wijk die niet meedoet, komt dit jaar niet in de wijkkeuze, op de kaart of op de flyer. De Sinterklaasroute verandert hierdoor niet.</p>
          <ul className="gv-toggles">
            {associations.map((a) => (
              <li key={a.id}>
                <label className="check">
                  <input type="checkbox" checked={active(a.id)} disabled={!main || toggle.busy || !a.active} onChange={(e) => void setActive(a.id, e.target.checked)} />
                  <span>
                    {a.name}
                    {!a.active && <small> (wijkvereniging niet actief)</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <ErrorNote>{toggle.error}</ErrorNote>
        </section>
      )}

      {associations.map((a) => (
        <section className="panel" key={a.id} aria-label={a.name}>
          <h2>{a.name}</h2>
          <p className="muted small">
            Letter {a.prefix}
            {a.legalName ? ` · ${a.legalName}` : ""}
          </p>
          <AssociationCard association={a} ctx={ctx} onSaved={() => void reloadAssociations()} />
        </section>
      ))}
    </>
  );
}

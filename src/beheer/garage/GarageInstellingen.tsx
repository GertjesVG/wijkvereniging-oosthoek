// Garageverkoop › Evenementinstellingen (ontwerp §3): alle velden van één jaar. Alleen een hoofdbeheerder wijzigt; de
// anderen zien de instellingen. Er wordt niets verzonnen: een leeg veld blijft leeg ("Datum volgt" op de website).
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { GarageEvent, GarageEventStatus } from "../../garage/api";
import { garage, type EventPatch } from "../../garage/client";
import { fromBrusselsInput, toBrusselsInput } from "../../inschrijving/periode";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, isMainRole, readOnlyNote, type GarageContext } from "./ui";

const TEXT_FIELDS = [
  ["bezoekersinfo", "Info voor bezoekers"],
  ["verkopersinfo", "Info voor verkopers"],
  ["praktisch", "Praktische info"],
  ["contact", "Contact"],
  ["sponsors", "Sponsors"],
] as const;

type Draft = {
  title: string;
  eventDate: string;
  dateConfirmed: boolean;
  startTime: string;
  endTime: string;
  opensAt: string;
  closesAt: string;
  mapPublishAt: string;
  flyerPublishAt: string;
  status: GarageEventStatus;
  autoOpen: boolean;
  autoClose: boolean;
  confirmMail: boolean;
  priceText: string;
  conditionsText: string;
  conditionsVersion: string;
  addressNoticeText: string;
  addressNoticeVersion: string;
  texts: Record<string, string>;
  pattern: string;
  digits: string;
};

const draftOf = (e: GarageEvent): Draft => ({
  title: e.title,
  eventDate: e.eventDate ?? "",
  dateConfirmed: e.dateConfirmed,
  startTime: e.startTime ?? "",
  endTime: e.endTime ?? "",
  opensAt: e.period ? toBrusselsInput(e.period.opensAt) : "",
  closesAt: e.period ? toBrusselsInput(e.period.closesAt) : "",
  mapPublishAt: e.mapPublishAt ? toBrusselsInput(e.mapPublishAt) : "",
  flyerPublishAt: e.flyerPublishAt ? toBrusselsInput(e.flyerPublishAt) : "",
  status: e.status,
  autoOpen: e.autoOpen,
  autoClose: e.autoClose,
  confirmMail: e.confirmMail,
  priceText: e.priceText ?? "",
  conditionsText: e.conditions?.text ?? "",
  conditionsVersion: e.conditions?.version ?? "",
  addressNoticeText: e.addressNotice?.text ?? "",
  addressNoticeVersion: e.addressNotice?.version ?? "",
  texts: Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, e.texts[key] ?? ""])),
  pattern: e.numbering.pattern,
  digits: String(e.numbering.digits),
});

// Alleen wat gewijzigd is gaat naar de server. Een gewijzigde voorwaardentekst krijgt daar zelf een nieuwe versie.
function patchOf(before: Draft, after: Draft): { patch: EventPatch; problem: string | null } {
  const patch: EventPatch = {};
  const orNull = (v: string) => (v.trim() === "" ? null : v);
  if (after.title !== before.title) patch.title = after.title;
  if (after.eventDate !== before.eventDate) patch.eventDate = orNull(after.eventDate);
  if (after.startTime !== before.startTime) patch.startTime = orNull(after.startTime);
  if (after.endTime !== before.endTime) patch.endTime = orNull(after.endTime);
  if (after.opensAt !== before.opensAt || after.closesAt !== before.closesAt) {
    if (!after.opensAt && !after.closesAt) patch.period = null;
    else if (after.opensAt && after.closesAt && after.opensAt < after.closesAt) patch.period = { opensAt: after.opensAt, closesAt: after.closesAt };
    else return { patch, problem: "Vul beide momenten van de inschrijvingsperiode in; het einde moet na het begin liggen." };
  }
  if (after.mapPublishAt !== before.mapPublishAt) patch.mapPublishAt = orNull(after.mapPublishAt);
  if (after.flyerPublishAt !== before.flyerPublishAt) patch.flyerPublishAt = orNull(after.flyerPublishAt);
  if (after.dateConfirmed !== before.dateConfirmed) patch.dateConfirmed = after.dateConfirmed;
  if (after.status !== before.status) patch.status = after.status;
  if (after.autoOpen !== before.autoOpen) patch.autoOpen = after.autoOpen;
  if (after.autoClose !== before.autoClose) patch.autoClose = after.autoClose;
  if (after.confirmMail !== before.confirmMail) patch.confirmMail = after.confirmMail;
  if (after.priceText !== before.priceText) patch.priceText = orNull(after.priceText);
  if (after.conditionsText !== before.conditionsText) patch.conditionsText = orNull(after.conditionsText);
  if (after.conditionsVersion !== before.conditionsVersion && after.conditionsVersion.trim()) patch.conditionsVersion = after.conditionsVersion.trim();
  if (after.addressNoticeText !== before.addressNoticeText) patch.addressNoticeText = orNull(after.addressNoticeText);
  if (after.addressNoticeVersion !== before.addressNoticeVersion && after.addressNoticeVersion.trim()) patch.addressNoticeVersion = after.addressNoticeVersion.trim();
  const texts: Record<string, string | null> = {};
  for (const [key] of TEXT_FIELDS) if (after.texts[key] !== before.texts[key]) texts[key] = orNull(after.texts[key]);
  if (Object.keys(texts).length) patch.texts = texts;
  if (after.pattern !== before.pattern || after.digits !== before.digits) {
    const digits = Number(after.digits);
    if (!after.pattern.includes("{nr}") || !Number.isInteger(digits) || digits < 1 || digits > 6)
      return { patch, problem: "Het nummerpatroon moet {nr} bevatten (en meestal {prefix}); 1 tot 6 cijfers." };
    patch.numbering = { pattern: after.pattern, digits };
  }
  return { patch, problem: null };
}

export function GarageInstellingen({ ctx }: { ctx: GarageContext }) {
  const { me, event, onEvent } = ctx;
  const e = event!;
  const editable = isMainRole(me);
  const saved = useMemo(() => draftOf(e), [e]);
  const [draft, setDraft] = useState(saved);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();

  useEffect(() => {
    setDraft(saved);
    setProblem(null);
  }, [saved]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const { patch, problem: invalid } = patchOf(saved, draft);
  const changed = Object.keys(patch).length > 0 || invalid !== null;
  const noteChanged = draft.conditionsText !== saved.conditionsText;
  const addressChanged = draft.addressNoticeText !== saved.addressNoticeText;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setDone(null);
    if (invalid) return setProblem(invalid);
    setProblem(null);
    if (!Object.keys(patch).length) return;
    const updated = await action.run(() => garage.saveEvent(e.year, patch));
    if (updated) {
      onEvent(updated);
      setDone("Opgeslagen.");
    }
  }

  const preview = (value: string) => (value ? fromBrusselsInput(value) : null);

  return (
    <form className="panel gv-form" onSubmit={submit} aria-labelledby="gi-title">
      <PanelHead id="gi-title" title={`Evenementinstellingen ${e.year}`} hint="Wat hier staat, toont de wijkwebsite zodra het jaar op Gepland staat." />
      {!editable && <p className="note">{readOnlyNote} Je kunt de instellingen wel bekijken.</p>}
      <fieldset disabled={!editable || action.busy}>
        <div className="gv-grid">
          <label className="field gv-wide">
            <span>Titel</span>
            <input value={draft.title} onChange={(ev) => set("title", ev.target.value)} required />
          </label>
          <label className="field">
            <span>Status</span>
            <select value={draft.status} onChange={(ev) => set("status", ev.target.value as GarageEventStatus)}>
              {(Object.keys(EVENT_STATUS_LABELS) as GarageEventStatus[]).map((s) => (
                <option key={s} value={s}>
                  {EVENT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <small className="muted">Concept en Afgesloten zijn niet openbaar. Gepland toont het evenement op de website.</small>
          </label>
          <label className="field">
            <span>Datum</span>
            <input
              type="date"
              value={draft.eventDate}
              onChange={(ev) => setDraft((d) => ({ ...d, eventDate: ev.target.value, dateConfirmed: ev.target.value === saved.eventDate ? saved.dateConfirmed : false }))}
            />
            <small className="muted">Leeg = "Datum volgt" op de website.</small>
          </label>
          <div className="field gv-wide gv-confirm">
            <label className="check">
              <input
                type="checkbox"
                checked={draft.dateConfirmed}
                disabled={!draft.eventDate}
                onChange={(ev) => set("dateConfirmed", ev.target.checked)}
              />
              <span>De datum is bevestigd</span>
            </label>
            <small className="muted">
              {draft.dateConfirmed
                ? "Bevestigd: het jaar kan op Gepland (openbaar) en de flyer mag drukklaar gedownload worden."
                : "Voorlopige datum: het jaar kan niet op Gepland en de flyer blijft een ontwerp met het watermerk \"ONTWERP – gegevens nog niet bevestigd\". Een gewijzigde datum vraagt opnieuw bevestiging."}
            </small>
          </div>
          <label className="field">
            <span>Beginuur</span>
            <input type="time" value={draft.startTime} onChange={(ev) => set("startTime", ev.target.value)} />
          </label>
          <label className="field">
            <span>Einduur</span>
            <input type="time" value={draft.endTime} onChange={(ev) => set("endTime", ev.target.value)} />
          </label>
        </div>

        <h3>Inschrijvingsperiode en kaart</h3>
        <div className="gv-grid">
          <label className="field">
            <span>Inschrijven vanaf</span>
            <input type="datetime-local" value={draft.opensAt} onChange={(ev) => set("opensAt", ev.target.value)} />
          </label>
          <label className="field">
            <span>Inschrijven tot</span>
            <input type="datetime-local" value={draft.closesAt} onChange={(ev) => set("closesAt", ev.target.value)} />
          </label>
          <label className="field">
            <span>Publicatiedatum van de kaart</span>
            <input type="datetime-local" value={draft.mapPublishAt} onChange={(ev) => set("mapPublishAt", ev.target.value)} />
            <small className="muted">Vanaf dit moment is de verkoopkaart openbaar, als het jaar Gepland is. Leeg = alleen met de hand publiceren.</small>
          </label>
          <label className="field">
            <span>Publicatiemoment van de flyer</span>
            <input type="datetime-local" value={draft.flyerPublishAt} onChange={(ev) => set("flyerPublishAt", ev.target.value)} />
            <small className="muted">
              Vanaf dit moment mag de flyer openbaar gedownload worden, maar alleen met een bevestigde datum en een gepland jaar. Leeg = alleen met de hand publiceren.
            </small>
          </label>
          <div className="gv-checks">
            <label className="check">
              <input type="checkbox" checked={draft.autoOpen} onChange={(ev) => set("autoOpen", ev.target.checked)} />
              <span>Inschrijven vanzelf openen</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={draft.autoClose} onChange={(ev) => set("autoClose", ev.target.checked)} />
              <span>Inschrijven vanzelf sluiten</span>
            </label>
          </div>
        </div>
        <p className="muted small">
          Belgische tijd. "Vanaf" telt mee, "tot" niet. Inschrijven kan pas zodra datum, periode en voorwaarden zijn ingevuld en het jaar Gepland is.
          {preview(draft.opensAt) && preview(draft.closesAt) && ` Nu ingevuld: ${formatDateTime(preview(draft.opensAt))} tot ${formatDateTime(preview(draft.closesAt))}.`}
        </p>

        <h3>Contact per wijk</h3>
        <ul className="gv-contacts">
          {ctx.associations.map((a) => (
            <li key={a.id}>
              <strong>{a.name}</strong>: {[a.contactEmail, a.contactPhone].filter(Boolean).join(" · ") || "geen contactgegevens"}
            </li>
          ))}
        </ul>
        <p className="muted small">Dit staat op de flyer en de wijkwebsite. Wijzigen kan bij Wijken.</p>

        <h3>Deelnameprijs</h3>
        <label className="field">
          <span>Prijs (vrije tekst, optioneel)</span>
          <input value={draft.priceText} onChange={(ev) => set("priceText", ev.target.value)} placeholder="Leeg = geen prijs vermeld" />
          <small className="muted">Er is geen betaalsysteem: dit is alleen een tekst op de website.</small>
        </label>

        <h3>Deelnamevoorwaarden</h3>
        <label className="field">
          <span>Tekst</span>
          <textarea rows={6} value={draft.conditionsText} onChange={(ev) => set("conditionsText", ev.target.value)} />
        </label>
        <label className="field gv-short">
          <span>Versie van de voorwaarden</span>
          <input value={draft.conditionsVersion} onChange={(ev) => set("conditionsVersion", ev.target.value)} placeholder="wordt automatisch ingevuld" />
          <small className="muted">
            {noteChanged ? "De tekst is gewijzigd: er komt een nieuwe versie (het opslagmoment), tenzij je er zelf een invult. " : ""}
            Deelnemers bevestigen een versie; publiceer geen gewijzigde voorwaarden zonder goedkeuring van beide besturen.
          </small>
        </label>

        <h3>Melding over publieke adrespublicatie</h3>
        <label className="field">
          <span>Tekst</span>
          <textarea rows={5} value={draft.addressNoticeText} onChange={(ev) => set("addressNoticeText", ev.target.value)} />
        </label>
        <label className="field gv-short">
          <span>Versie van de adresmelding</span>
          <input value={draft.addressNoticeVersion} onChange={(ev) => set("addressNoticeVersion", ev.target.value)} placeholder="wordt automatisch ingevuld" />
          {addressChanged && <small className="muted">De tekst is gewijzigd: er komt een nieuwe versie, tenzij je er zelf een invult.</small>}
        </label>

        <h3>Teksten van de evenementpagina</h3>
        {TEXT_FIELDS.map(([key, label]) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <textarea rows={4} value={draft.texts[key]} onChange={(ev) => set("texts", { ...draft.texts, [key]: ev.target.value })} />
          </label>
        ))}

        <h3>Nummering van de verkooplocaties</h3>
        <div className="gv-grid">
          <label className="field">
            <span>Patroon</span>
            <input value={draft.pattern} onChange={(ev) => set("pattern", ev.target.value)} />
            <small className="muted">{"{prefix}"} = de letter van de wijk, {"{nr}"} = het volgnummer. Bijvoorbeeld {"{prefix}-{nr}"} geeft O-001.</small>
          </label>
          <label className="field">
            <span>Aantal cijfers</span>
            <input type="number" min={1} max={6} inputMode="numeric" value={draft.digits} onChange={(ev) => set("digits", ev.target.value)} />
            <small className="muted">Zodra er nummers uitgegeven zijn, kan de nummering niet meer wijzigen.</small>
          </label>
        </div>

        <h3>Bevestigingsmail</h3>
        <div className="gv-mail">
          <label className="check">
            <input type="checkbox" checked={draft.confirmMail} disabled={!editable} onChange={(ev) => set("confirmMail", ev.target.checked)} />
            <span>Bevestigingsmail naar de deelnemer na inschrijving</span>
          </label>
          <p className="note">
            Staat standaard uit. Zet dit pas aan na toestemming van Gert: daarna krijgt elke nieuwe inschrijving een echte
            bevestigingsmail (wie eerder inschreef, krijgt er achteraf geen).
          </p>
        </div>
      </fieldset>

      {editable && (
        <div className="gv-save">
          <button type="submit" className="btn btn-primary" disabled={action.busy || !changed}>
            {action.busy ? "Bezig…" : "Instellingen opslaan"}
          </button>
          {changed && (
            <button type="button" className="btn btn-quiet" onClick={() => setDraft(saved)} disabled={action.busy}>
              Wijzigingen ongedaan maken
            </button>
          )}
          {done && !changed && <span className="muted small" role="status">{done}</span>}
        </div>
      )}
      <ErrorNote>{problem ?? action.error}</ErrorNote>
    </form>
  );
}

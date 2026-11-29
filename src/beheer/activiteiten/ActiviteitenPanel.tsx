import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarX2, Download, ExternalLink, ImageUp, RotateCcw, Save, Undo2 } from "lucide-react";
import {
  addDays,
  BREIEN_DEFAULTS,
  BREIEN_ID,
  dayText,
  hoursText,
  occurrences,
  TEXT_LIMITS,
  WEEKDAY_NAMES,
  type ActivitySettings,
  type AdminActivity,
  type Occurrence,
} from "../../activiteiten/regels";
import { todayInBrussels } from "../../content/wijk";
import { prepareImage } from "../media/beeld";
import { jsonRequest, uploadTo } from "../media/mediaClient";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import "./activiteiten.css";

// Vereniging › Activiteiten: de vaste activiteit Breien & Spellen (server/activiteiten.ts). Teksten, dagen en uren,
// afzonderlijke namiddagen annuleren of verplaatsen, eigen beelden en een flyer. Feestdagen worden alleen gesignaleerd:
// de leden beslissen samen of de activiteit doorgaat, hier wordt niets vanzelf geannuleerd.

const BASE = "/api/beheer/activiteiten";
const PAGE = "/#/breien-en-spellen";
const request = <T,>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => jsonRequest<T>(BASE, method, `/${BREIEN_ID}${path}`, body);

type TextKey = keyof typeof TEXT_LIMITS;
const FIELDS: { key: TextKey; label: string; long?: boolean }[] = [
  { key: "name", label: "Naam (menu en tegel)" },
  { key: "title", label: "Titel op de pagina" },
  { key: "teaser", label: "Korte tekst op de tegel van de hoofdpagina", long: true },
  { key: "intro", label: "Inleiding", long: true },
  { key: "text", label: "Tekst", long: true },
  { key: "whenNote", label: "Extra zin bij Wanneer? (mag leeg)", long: true },
  { key: "holidayNote", label: "Zin over feestdagen", long: true },
  { key: "location", label: "Waar?" },
  { key: "closing", label: "Slotzin", long: true },
  { key: "welcome", label: "Welkomstzin (vet)" },
  { key: "email", label: "E-mailadres voor meer informatie" },
];

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel act-panel">
      <h2>{title}</h2>
      {hint && <p className="muted small">{hint}</p>}
      {children}
    </section>
  );
}

// ---------- Teksten, dagen, uren en flyer tonen ----------

function SettingsForm({ data, onSaved }: { data: AdminActivity; onSaved: (d: AdminActivity) => void }) {
  const [form, setForm] = useState<ActivitySettings>(data.settings);
  const save = useAction();
  const [saved, setSaved] = useState(false);
  useEffect(() => setForm(data.settings), [data.settings]);
  const changed = JSON.stringify(form) !== JSON.stringify(data.settings);
  const set = <K extends keyof ActivitySettings>(key: K, value: ActivitySettings[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const toggleDay = (day: number) => set("weekdays", form.weekdays.includes(day) ? form.weekdays.filter((d) => d !== day) : [...form.weekdays, day].sort());

  async function submit() {
    const fresh = await save.run(() => request<AdminActivity>("PUT", "", { settings: form }));
    if (fresh) {
      onSaved(fresh);
      setSaved(true);
    }
  }

  return (
    <>
      <Section title="Dagen en uren" hint="Op deze dagen staat de activiteit elke week op de website. Eén namiddag annuleren of verplaatsen doe je hieronder bij De komende namiddagen.">
        <fieldset className="act-days">
          <legend className="act-hidden">Dagen</legend>
          {WEEKDAY_NAMES.map((name, i) => (
            <label className="check" key={name}>
              <input type="checkbox" checked={form.weekdays.includes(i + 1)} onChange={() => toggleDay(i + 1)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        <div className="act-row">
          <label className="field">
            <span>Van</span>
            <input type="time" value={form.start} onChange={(e) => set("start", e.target.value)} />
          </label>
          <label className="field">
            <span>Tot</span>
            <input type="time" value={form.end} onChange={(e) => set("end", e.target.value)} />
          </label>
        </div>
      </Section>
      <Section title="Teksten" hint="Gewone tekst; een nieuwe regel in Tekst of Slotzin wordt een nieuwe regel op de website.">
        <div className="act-fields">
          {FIELDS.map((f) => (
            <label className={`field${f.long ? " act-wide" : ""}`} key={f.key}>
              <span>
                {f.label} <small className="muted">({form[f.key].length}/{TEXT_LIMITS[f.key]})</small>
              </span>
              {f.long ? (
                <textarea rows={f.key === "text" || f.key === "closing" ? 3 : 2} maxLength={TEXT_LIMITS[f.key]} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
              ) : (
                <input type={f.key === "email" ? "email" : "text"} maxLength={TEXT_LIMITS[f.key]} value={form[f.key]} onChange={(e) => set(f.key, e.target.value)} />
              )}
            </label>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={form.showFlyer} onChange={(e) => set("showFlyer", e.target.checked)} />
          <span>De knop "Flyer downloaden" tonen (alleen als er een flyer is opgeladen)</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={form.showSchedule} onChange={(e) => set("showSchedule", e.target.checked)} />
          <span>Het overzicht "De komende namiddagen" met de afzonderlijke datums op de website tonen</span>
        </label>
      </Section>
      <div className="panel act-savebar">
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!changed || save.busy} onClick={submit}>
            <Save size={16} aria-hidden="true" />
            {save.busy ? "Opslaan…" : "Wijzigingen opslaan"}
          </button>
          <button type="button" className="btn" disabled={save.busy || !changed} onClick={() => setForm(data.settings)}>
            <Undo2 size={16} aria-hidden="true" />
            Niet opslaan
          </button>
          <button type="button" className="btn btn-quiet" disabled={save.busy} onClick={() => setForm({ ...BREIEN_DEFAULTS })}>
            <RotateCcw size={16} aria-hidden="true" />
            Oorspronkelijke teksten en uren invullen
          </button>
          {saved && !changed && (
            <span className="badge badge-ok" role="status">
              Opgeslagen: staat meteen op de website
            </span>
          )}
          {changed && <span className="badge badge-warn">Nog niet opgeslagen</span>}
        </div>
        <ErrorNote>{save.error}</ErrorNote>
      </div>
    </>
  );
}

// ---------- Afzonderlijke namiddagen ----------

function occurrenceState(o: Occurrence) {
  if (o.status === "geannuleerd") return <span className="badge badge-bad">Geannuleerd</span>;
  if (o.status === "verplaatst-weg") return <span className="badge badge-warn">Verplaatst naar {dayText(o.movedTo!, false)}</span>;
  if (o.status === "verplaatst") return <span className="badge badge-warn">Verplaatst van {dayText(o.movedFrom!, false)}</span>;
  return <span className="badge badge-ok">Gaat door</span>;
}

function OccurrenceRow({ o, settings, onChange }: { o: Occurrence; settings: ActivitySettings; onChange: (d: AdminActivity) => void }) {
  const [moving, setMoving] = useState(false);
  const [newDate, setNewDate] = useState(o.key);
  const [start, setStart] = useState(settings.start);
  const [end, setEnd] = useState(settings.end);
  const [note, setNote] = useState(o.note);
  const action = useAction();
  const exception = o.status !== "gaat-door";
  const run = (fn: () => Promise<AdminActivity>) =>
    action.run(fn).then((d) => {
      if (d) {
        onChange(d);
        setMoving(false);
      }
    });
  const cancel = () => run(() => request<AdminActivity>("POST", "/uitzonderingen", { date: o.key, kind: "geannuleerd", note: note.trim() }));
  const move = () => run(() => request<AdminActivity>("POST", "/uitzonderingen", { date: o.key, kind: "verplaatst", newDate, newStart: start, newEnd: end, note: note.trim() }));
  const restore = () => run(() => request<AdminActivity>("DELETE", `/uitzonderingen/${o.key}`));

  return (
    <li className={`act-occ${o.status === "geannuleerd" || o.status === "verplaatst-weg" ? " is-off" : ""}`}>
      <div className="act-occ-main">
        <strong>{dayText(o.date)}</strong>
        <span className="muted small">{hoursText(o.start, o.end)}</span>
        {occurrenceState(o)}
        {o.holiday && <span className="badge badge-brand">Feestdag: {o.holiday} — in overleg met de leden</span>}
        {o.note && <span className="small">Opmerking: {o.note}</span>}
      </div>
      {/* De verplaatste namiddag zelf beheer je via haar gewone dag. */}
      {o.status !== "verplaatst" && (
        <div className="actions">
          {exception ? (
            <button type="button" className="btn btn-small" disabled={action.busy} onClick={restore}>
              <Undo2 size={15} aria-hidden="true" />
              Gaat toch gewoon door
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={cancel}>
                <CalendarX2 size={15} aria-hidden="true" />
                Annuleren
              </button>
              <button type="button" className="btn btn-small" aria-expanded={moving} disabled={action.busy} onClick={() => setMoving(!moving)}>
                Verplaatsen
              </button>
            </>
          )}
        </div>
      )}
      {!exception && (
        <label className="field act-note">
          <span>Opmerking op de website (optioneel, bv. "Kerstvakantie")</span>
          <input type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {moving && (
        <div className="act-move">
          <label className="field">
            <span>Nieuwe dag</span>
            <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Van</span>
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="field">
            <span>Tot</span>
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary btn-small" disabled={action.busy || !newDate} onClick={move}>
            Verplaatsing opslaan
          </button>
        </div>
      )}
      <ErrorNote>{action.error}</ErrorNote>
    </li>
  );
}

function Occurrences({ data, onChange }: { data: AdminActivity; onChange: (d: AdminActivity) => void }) {
  const today = todayInBrussels();
  const [weeks, setWeeks] = useState(8);
  const list = useMemo(() => occurrences(data.settings, data.exceptions, today, addDays(today, weeks * 7)), [data, today, weeks]);
  return (
    <Section
      title="De komende namiddagen"
      hint="Feestdagen staan erbij als signaal; de activiteit gaat dan niet vanzelf niet door. Annuleer of verplaats een namiddag pas als de leden dat samen beslisten."
    >
      {list.length ? (
        <ul className="act-occs">
          {list.map((o) => (
            <OccurrenceRow key={`${o.key}-${o.status}`} o={o} settings={data.settings} onChange={onChange} />
          ))}
        </ul>
      ) : (
        <p className="empty">Geen namiddagen in deze periode.</p>
      )}
      <div className="actions">
        <button type="button" className="btn btn-small" onClick={() => setWeeks(weeks + 8)}>
          Toon 8 weken meer
        </button>
      </div>
    </Section>
  );
}

// ---------- Beelden en flyer ----------

function FileSlot({
  slot,
  title,
  current,
  fallback,
  accept,
  onChange,
}: {
  slot: "pagina" | "tegel" | "flyer";
  title: string;
  current: { url: string; name?: string } | null;
  fallback: string | null;
  accept: string;
  onChange: (d: AdminActivity) => void;
}) {
  const action = useAction();
  const [progress, setProgress] = useState<number | null>(null);
  const flyer = slot === "flyer";

  async function pick(file: File) {
    const fresh = await action.run(async () => {
      if (flyer) return uploadTo<AdminActivity>(BASE, `/${BREIEN_ID}/bestand/flyer?naam=${encodeURIComponent(file.name)}`, file, setProgress);
      const image = await prepareImage(file, 3 / 2);
      return uploadTo<AdminActivity>(BASE, `/${BREIEN_ID}/bestand/${slot}?breedte=${image.width}&hoogte=${image.height}`, image.blob, setProgress);
    });
    setProgress(null);
    if (fresh) onChange(fresh);
  }
  const remove = async () => {
    const fresh = await action.run(() => request<AdminActivity>("DELETE", `/bestand/${slot}`));
    if (fresh) onChange(fresh);
  };

  const shown = current?.url ?? fallback;
  return (
    <div className="act-file">
      <h3>{title}</h3>
      {flyer ? (
        current ? (
          <p>
            <a className="btn btn-small" href={current.url} target="_blank" rel="noopener">
              <Download size={15} aria-hidden="true" />
              {current.name ?? "Flyer"}
            </a>
          </p>
        ) : (
          <p className="muted small">Nog geen flyer opgeladen: de website toont dan geen downloadknop.</p>
        )
      ) : (
        shown && <img src={shown} alt="" width="360" height="240" />
      )}
      {!flyer && <p className="muted small">{current ? "Eigen beeld" : "Vast beeld van de website"}</p>}
      <div className="actions">
        <label className="btn btn-small">
          <ImageUp size={15} aria-hidden="true" />
          {progress !== null ? `Opladen… ${Math.round(progress * 100)} %` : flyer ? (current ? "Andere flyer opladen" : "Flyer opladen (pdf, jpg, png)") : "Ander beeld opladen"}
          <input
            type="file"
            accept={accept}
            className="act-hidden"
            disabled={action.busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void pick(file);
            }}
          />
        </label>
        {current && (
          <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={remove}>
            {flyer ? "Flyer verwijderen" : "Vast beeld terugzetten"}
          </button>
        )}
      </div>
      <ErrorNote>{action.error}</ErrorNote>
    </div>
  );
}

// ---------- Het scherm ----------

export default function ActiviteitenPanel() {
  const [data, setData] = useState<AdminActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    request<AdminActivity>("GET", "")
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Laden mislukt."));
  }, []);
  useEffect(load, [load]);

  if (!data)
    return (
      <section className="panel">
        <h2>Activiteiten</h2>
        {error ? <ErrorNote>{error}</ErrorNote> : <p className="muted">Laden…</p>}
      </section>
    );
  return (
    <>
      <section className="panel act-head">
        <div className="panel-top">
          <div>
            <p className="eyebrow">VASTE ACTIVITEIT</p>
            <h2>{data.settings.name}</h2>
            <p className="muted small">
              Geen inschrijvingen of betalingen: de pagina informeert alleen. {data.updatedAt ? `Laatst aangepast ${formatDateTime(data.updatedAt)}.` : "Nog niets aangepast: de website toont de oorspronkelijke teksten."}
            </p>
          </div>
          <a className="btn" href={PAGE} target="_blank" rel="noopener">
            <ExternalLink size={16} aria-hidden="true" />
            Bekijk de pagina
          </a>
        </div>
      </section>
      <SettingsForm data={data} onSaved={setData} />
      <Occurrences data={data} onChange={setData} />
      <Section title="Beelden en flyer" hint="Een beeld wordt bijgesneden tot de verhouding 3:2, zoals de andere tegels van de website.">
        <div className="act-files">
          <FileSlot slot="pagina" title="Beeld op de pagina" current={data.images.page} fallback="/sinterklaas/assets/oosthoek-breien-768.webp" accept="image/jpeg,image/png,image/webp" onChange={setData} />
          <FileSlot slot="tegel" title="Beeld op de tegel" current={data.images.tile} fallback="/sinterklaas/assets/tegel-breien-768.webp" accept="image/jpeg,image/png,image/webp" onChange={setData} />
          <FileSlot slot="flyer" title="Flyer (optioneel)" current={data.flyer} fallback={null} accept="application/pdf,image/jpeg,image/png" onChange={setData} />
        </div>
      </Section>
    </>
  );
}

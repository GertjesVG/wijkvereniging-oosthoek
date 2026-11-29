// Beheer › Kleurplaat en afbeeldingen (server/media.ts): de kleurplaat per evenementjaar met historiek, en de afbeeldingen
// van de Sinterklaaswebsite en de bedankpagina per jaar. Nieuwe uploads zijn nooit meteen publiek.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Eye, EyeOff, Trash2, Upload } from "lucide-react";
import type { AdminColouring, AdminImage, AdminMedia, ImageSlot } from "../../media/regels";
import { AdminError, describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { prepareImage, type Encoded } from "./beeld";
import { isA4, prepareColouring, type PreparedColouring } from "./kleurplaat";
import { media } from "./mediaClient";
import "./media.css";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("nl-BE", { maximumFractionDigits: 1 })} MB`;

export function ConfirmButton({
  label,
  question,
  confirmLabel,
  icon,
  tone = "primary",
  disabled,
  onConfirm,
}: {
  label: string;
  question: string;
  confirmLabel: string;
  icon?: ReactNode;
  tone?: "primary" | "danger" | "quiet";
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className={`btn btn-${tone}`} disabled={disabled} onClick={() => setOpen(true)}>
        {icon}
        {label}
      </button>
    );
  return (
    <div className="media-confirm" role="group">
      <p>{question}</p>
      <div className="actions">
        <button
          type="button"
          className={`btn btn-${tone === "quiet" ? "primary" : tone}`}
          disabled={disabled}
          onClick={() => {
            setOpen(false);
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
          Annuleren
        </button>
      </div>
    </div>
  );
}

// ---------- Kleurplaat ----------

function ColouringItem({ item, onChange, onDeleted }: { item: AdminColouring; onChange: (c: AdminColouring) => void; onDeleted: () => void }) {
  const [text, setText] = useState(item.text ?? "");
  const [startsOn, setStartsOn] = useState(item.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(item.endsOn ?? "");
  const action = useAction();
  const dirty = text !== (item.text ?? "") || startsOn !== (item.startsOn ?? "") || endsOn !== (item.endsOn ?? "");
  const patch = async (p: Parameters<typeof media.patchColouring>[1]) => {
    const fresh = await action.run(() => media.patchColouring(item.id, p));
    if (fresh) onChange(fresh);
  };
  return (
    <li className={`media-colouring${item.published ? " is-published" : ""}`}>
      <img src={item.preview.src} alt="Voorvertoning van de kleurplaat" width={item.preview.width} height={item.preview.height} loading="lazy" />
      <div className="media-colouring-body">
        <p>
          <span className={`badge badge-${item.published ? "ok" : "muted"}`}>{item.published ? "Gepubliceerd" : "Verborgen"}</span>{" "}
          <strong>{item.originalName ?? "Kleurplaat"}</strong>
          <span className="muted small">
            {" "}
            · {item.originalType === "application/pdf" ? "pdf" : item.originalType.replace("image/", "").toUpperCase()} · {mb(item.originalSize)} · geüpload{" "}
            {formatDateTime(item.createdAt)}
          </span>
        </p>
        <p className="actions">
          <a className="btn btn-small btn-quiet" href={item.original} download>
            Origineel
          </a>
          <a className="btn btn-small btn-quiet" href={item.a4} download>
            A4-pdf
          </a>
        </p>
        <label className="field">
          <span>Wedstrijdtekst (leeg = de tekst van de website)</span>
          <textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="media-dates">
          <label className="field">
            <span>Begindatum</span>
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </label>
          <label className="field">
            <span>Einddatum</span>
            <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
        </div>
        <ErrorNote>{action.error}</ErrorNote>
        <div className="actions">
          <button type="button" className="btn btn-small" disabled={!dirty || action.busy} onClick={() => void patch({ text: text || null, startsOn: startsOn || null, endsOn: endsOn || null })}>
            Opslaan
          </button>
          {item.published ? (
            <button type="button" className="btn btn-small btn-danger" disabled={action.busy} onClick={() => void patch({ published: false })}>
              <EyeOff size={14} aria-hidden="true" />
              Verbergen (vaste kleurplaat)
            </button>
          ) : (
            <>
              <ConfirmButton
                label="Publiceren"
                question={`Deze kleurplaat publiceren voor ${item.year}? De homepage, de kleurwedstrijdpagina en de downloadknoppen gebruiken ze dan meteen; een andere gepubliceerde kleurplaat van ${item.year} wordt verborgen en blijft in de historiek.`}
                confirmLabel="Ja, publiceren"
                icon={<Eye size={14} aria-hidden="true" />}
                disabled={action.busy}
                onConfirm={() => void patch({ published: true })}
              />
              <ConfirmButton
                label="Verwijderen"
                question="Deze kleurplaat definitief verwijderen?"
                confirmLabel="Ja, verwijderen"
                icon={<Trash2 size={14} aria-hidden="true" />}
                tone="danger"
                disabled={action.busy}
                onConfirm={() => void action.run(() => media.deleteColouring(item.id)).then((done) => done && onDeleted())}
              />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function ColouringSection({ year, items, onReload }: { year: number; items: AdminColouring[]; onReload: () => void }) {
  const [prepared, setPrepared] = useState<{ data: PreparedColouring; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [local, setLocal] = useState(items);
  const action = useAction();
  useEffect(() => setLocal(items), [items]);
  useEffect(() => () => {
    if (prepared) URL.revokeObjectURL(prepared.url);
  }, [prepared]);
  const mine = local.filter((c) => c.year === year);
  const others = local.filter((c) => c.year !== year);

  const choose = async (file: File) => {
    setPrepared(null);
    const data = await action.run(() => prepareColouring(file));
    if (data) setPrepared({ data, url: URL.createObjectURL(data.preview.blob) });
  };
  const send = async () => {
    if (!prepared) return;
    setProgress(0);
    const created = await action.run(() => media.uploadColouring(year, prepared.data, setProgress));
    setProgress(null);
    if (created) {
      setPrepared(null);
      setLocal((list) => [created, ...list]);
      onReload();
    }
  };
  const replace = (c: AdminColouring) =>
    setLocal((list) => list.map((x) => (x.id === c.id ? c : c.published && x.year === c.year ? { ...x, published: false } : x)));

  return (
    <section className="panel media-section" aria-labelledby="colouring-title">
      <div className="panel-top">
        <div>
          <h2 id="colouring-title">Kleurplaat {year}</h2>
          <p className="muted">
            Zonder gepubliceerde kleurplaat gebruikt de website de vaste kleurplaat. Het origineel blijft ongewijzigd bewaard
            voor de afdrukkwaliteit.
          </p>
        </div>
      </div>
      <div className="media-upload-row">
        <label className="btn">
          <Upload size={15} aria-hidden="true" />
          Nieuwe kleurplaat kiezen (pdf, PNG of JPEG)
          <input
            type="file"
            hidden
            accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void choose(file);
              e.target.value = "";
            }}
          />
        </label>
        {action.busy && progress === null && <span className="muted small">Voorvertoning maken…</span>}
      </div>
      {prepared && (
        <div className="media-prepared">
          <img src={prepared.url} alt="Voorvertoning van de nieuwe kleurplaat" width={prepared.data.preview.width} height={prepared.data.preview.height} />
          <div>
            <p>
              <strong>{prepared.data.original.name}</strong> · {mb(prepared.data.original.size)}
              {prepared.data.pages > 1 && ` · ${prepared.data.pages} pagina's (de voorvertoning toont pagina 1)`}
            </p>
            {prepared.data.sizeMm && !isA4(prepared.data.sizeMm) && (
              <p className="note note-warn" role="status">
                Let op: deze pdf is {prepared.data.sizeMm.w} × {prepared.data.sizeMm.h} mm, geen A4 (210 × 297 mm). Bezoekers
                downloaden de pdf zoals hij is; bij het afdrukken op A4 kan hij verkleind of afgesneden worden.
              </p>
            )}
            <p className="muted small">
              {prepared.data.a4 ? "Er wordt ook een A4-pdf gemaakt om te downloaden." : "De pdf zelf is de downloadbare A4-versie."} Na het
              uploaden staat de kleurplaat op verborgen tot u ze publiceert.
            </p>
            {progress !== null && <progress max={1} value={progress} />}
            <div className="actions">
              <button type="button" className="btn btn-primary" disabled={action.busy} onClick={() => void send()}>
                <Upload size={15} aria-hidden="true" />
                Uploaden voor {year}
              </button>
              <button type="button" className="btn btn-quiet" disabled={action.busy} onClick={() => setPrepared(null)}>
                Annuleren
              </button>
            </div>
          </div>
        </div>
      )}
      <ErrorNote>{action.error}</ErrorNote>
      {mine.length ? (
        <ul className="media-colourings">
          {mine.map((c) => (
            <ColouringItem key={c.id} item={c} onChange={replace} onDeleted={() => setLocal((list) => list.filter((x) => x.id !== c.id))} />
          ))}
        </ul>
      ) : (
        <p className="empty">Nog geen kleurplaat voor {year}: de website gebruikt de vaste kleurplaat.</p>
      )}
      {others.length > 0 && (
        <details className="media-history">
          <summary>Historiek van andere jaren ({others.length})</summary>
          <ul className="media-colourings">
            {others.map((c) => (
              <ColouringItem key={c.id} item={c} onChange={replace} onDeleted={() => setLocal((list) => list.filter((x) => x.id !== c.id))} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

// ---------- Afbeeldingen per jaar ----------

const SLOTS: { slot: ImageSlot; title: string; ratio: number; ratioText: string; where: string }[] = [
  { slot: "hero", title: "Afbeelding Sinterklaaswebsite", ratio: 1817 / 866, ratioText: "2,1 : 1", where: "bovenaan de homepage" },
  { slot: "bedankt", title: "Afbeelding bedankpagina", ratio: 3 / 2, ratioText: "3 : 2", where: "bovenaan de bedankpagina" },
];

function ImageSlotCard({ year, slot, current, onChange }: { year: number; slot: (typeof SLOTS)[number]; current: AdminImage | null; onChange: () => void }) {
  const [prepared, setPrepared] = useState<{ image: Encoded; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const action = useAction();
  useEffect(() => () => {
    if (prepared) URL.revokeObjectURL(prepared.url);
  }, [prepared]);
  const choose = async (file: File) => {
    const image = await action.run(() => prepareImage(file, slot.ratio));
    if (image) setPrepared({ image, url: URL.createObjectURL(image.blob) });
  };
  const save = async () => {
    if (!prepared) return;
    setProgress(0);
    const done = await action.run(() => media.uploadImage(year, slot.slot, prepared.image, setProgress));
    setProgress(null);
    if (done) {
      setPrepared(null);
      onChange();
    }
  };
  const shown = prepared ? { src: prepared.url, width: prepared.image.width, height: prepared.image.height } : current;
  return (
    <div className="media-slot">
      <h3>{slot.title}</h3>
      <p className="muted small">
        Getoond {slot.where} van {year}. Wordt in het midden bijgesneden tot {slot.ratioText}.
      </p>
      {shown ? (
        <img src={shown.src} alt={`${slot.title} ${year}`} width={shown.width} height={shown.height} />
      ) : (
        <p className="media-slot-default">Vaste afbeelding van de website</p>
      )}
      {progress !== null && <progress max={1} value={progress} />}
      <ErrorNote>{action.error}</ErrorNote>
      <div className="actions">
        {prepared ? (
          <>
            <button type="button" className="btn btn-primary btn-small" disabled={action.busy} onClick={() => void save()}>
              Opslaan en gebruiken
            </button>
            <button type="button" className="btn btn-quiet btn-small" disabled={action.busy} onClick={() => setPrepared(null)}>
              Annuleren
            </button>
          </>
        ) : (
          <>
            <label className="btn btn-small">
              <Upload size={14} aria-hidden="true" />
              {current ? "Vervangen" : "Eigen afbeelding kiezen"}
              <input
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void choose(file);
                  e.target.value = "";
                }}
              />
            </label>
            {current && (
              <ConfirmButton
                label="Terug naar de vaste afbeelding"
                question="De eigen afbeelding verwijderen en weer de vaste afbeelding van de website tonen?"
                confirmLabel="Ja, terugzetten"
                tone="quiet"
                disabled={action.busy}
                onConfirm={() => void action.run(() => media.deleteImage(year, slot.slot)).then((done) => done && onChange())}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Het scherm ----------

// section: welk onderdeel van Sinterklaasbeheer › Website (kleurwedstrijd, websiteafbeeldingen of alleen het beeld van
// de bedankpagina).
export type MediaSection = "kleurplaat" | "beelden" | "bedankt";
const sectionTitle: Record<MediaSection, string> = {
  kleurplaat: "Kleurwedstrijd",
  beelden: "Websiteafbeeldingen",
  bedankt: "Afbeelding van de bedankpagina",
};
const sectionLead: Record<MediaSection, string> = {
  kleurplaat: "De blanco kleurplaat voor de wedstrijd, per evenementjaar. Oude jaren blijven bewaard.",
  beelden: "De afbeeldingen van de Sinterklaaswebsite en de bedankpagina, per evenementjaar.",
  bedankt: "De grote afbeelding bovenaan de bedankpagina, per evenementjaar.",
};

export default function MediaPanel({ section = "kleurplaat" }: { section?: MediaSection }) {
  const [overview, setOverview] = useState<AdminMedia | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const fresh = await media.overview();
      setOverview(fresh);
      setError(null);
      setYear((y) => y ?? fresh.activeYear ?? fresh.years[0] ?? new Date().getFullYear());
    } catch (e) {
      setError({ status: e instanceof AdminError ? e.status : 0, message: describeError(e) });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error)
    return (
      <section className="panel media-section">
        <h2>{sectionTitle[section]}</h2>
        {error.status === 503 ? (
          <p className="note note-warn" role="status">
            <strong>{error.message.split(".")[0]}.</strong> {error.message.split(".").slice(1).join(".").trim()}
          </p>
        ) : (
          <ErrorNote>{error.message}</ErrorNote>
        )}
      </section>
    );
  if (!overview || year === null) return <p className="muted">Laden…</p>;
  const years = [...new Set([year, ...overview.years])].sort((a, b) => b - a);
  const imageOf = (slot: ImageSlot) => overview.images.find((i) => i.year === year && i.slot === slot) ?? null;
  return (
    <>
      <section className="panel media-section">
        <div className="panel-top">
          <div>
            <h2>{sectionTitle[section]}</h2>
            <p className="muted">{sectionLead[section]}</p>
          </div>
          <label className="field media-year">
            <span>Evenementjaar</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>
      {section === "kleurplaat" && <ColouringSection year={year} items={overview.colourings} onReload={load} />}
      {section !== "kleurplaat" && (
      <section className="panel media-section" aria-labelledby="images-title">
        <h2 id="images-title">Afbeeldingen {year}</h2>
        <div className="media-slots">
          {SLOTS.filter((slot) => section === "beelden" || slot.slot === "bedankt").map((slot) => (
            <ImageSlotCard key={`${year}-${slot.slot}`} year={year} slot={slot} current={imageOf(slot.slot)} onChange={load} />
          ))}
        </div>
      </section>
      )}
    </>
  );
}

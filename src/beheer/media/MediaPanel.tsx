// Beheer › Foto's en kleurplaat (server/media.ts): fotoalbum per evenementjaar, kleurplaat per jaar met historiek, en
// de afbeeldingen van de Sinterklaaswebsite en de bedankpagina per jaar. Nieuwe foto's zijn nooit meteen publiek.
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, ImagePlus, Star, Trash2, Upload, X } from "lucide-react";
import type { AdminAlbum, AdminColouring, AdminImage, AdminMedia, AdminPhoto, ImageSlot } from "../../fotos/regels";
import { AdminError, describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { photoForm, prepareImage, preparePhoto, type Encoded } from "./beeld";
import { colouringForm, prepareColouring, type PreparedColouring } from "./kleurplaat";
import { media } from "./mediaClient";
import "./media.css";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("nl-BE", { maximumFractionDigits: 1 })} MB`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function ConfirmButton({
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

// ---------- Fotoalbum ----------

type QueueItem = { key: number; name: string; status: "wacht" | "verwerken" | "uploaden" | "klaar" | "dubbel" | "fout"; progress: number; message?: string };
const queueLabels: Record<QueueItem["status"], string> = {
  wacht: "Wacht",
  verwerken: "Verkleinen…",
  uploaden: "Uploaden",
  klaar: "Klaar (nog niet publiek)",
  dubbel: "Al in het album, overgeslagen",
  fout: "Mislukt",
};

function PhotoAlbum({ year, onChanged }: { year: number; onChanged: () => void }) {
  const [album, setAlbum] = useState<AdminAlbum | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<AdminPhoto | null>(null);
  const action = useAction();
  const running = useRef(false);
  const pendingFiles = useRef<{ key: number; file: File }[]>([]);
  const nextKey = useRef(1);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const fresh = await action.run(() => media.album(year));
    if (fresh) setAlbum(fresh);
  }, [action.run, year]);
  useEffect(() => {
    setAlbum(null);
    setSelected(new Set());
    void load();
  }, [load]);

  const update = (key: number, patch: Partial<QueueItem>) => setQueue((q) => q.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  // Eén foto tegelijk: verkleinen in de browser, dan uploaden. Zo blijft het geheugen beperkt, ook bij 100 foto's.
  const work = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    let added = false;
    while (pendingFiles.current.length) {
      const { key, file } = pendingFiles.current.shift()!;
      try {
        update(key, { status: "verwerken" });
        const prepared = await preparePhoto(file);
        update(key, { status: "uploaden", progress: 0 });
        const photo = await media.uploadPhoto(year, photoForm(prepared), (progress) => update(key, { progress }));
        setAlbum((a) => (a && a.year === year ? { ...a, photos: [...a.photos, photo] } : a));
        update(key, { status: "klaar", progress: 1 });
        added = true;
      } catch (e) {
        if (e instanceof AdminError && e.code === "DUBBEL") update(key, { status: "dubbel" });
        else update(key, { status: "fout", message: describeError(e) });
      }
    }
    running.current = false;
    if (added) onChanged();
  }, [year, onChanged]);

  const addFiles = (files: FileList | File[]) => {
    const list = [...files].filter((f) => f.size > 0);
    if (!list.length) return;
    const items = list.map((file) => ({ key: nextKey.current++, file }));
    pendingFiles.current.push(...items);
    setQueue((q) => [...q.filter((i) => i.status !== "klaar" && i.status !== "dubbel"), ...items.map(({ key, file }) => ({ key, name: file.name, status: "wacht" as const, progress: 0 }))]);
    void work();
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };

  const photos = album?.photos ?? [];
  const visible = photos.filter((p) => p.published).length;
  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const patchAlbum = async (patch: Parameters<typeof media.patchAlbum>[1]) => {
    const fresh = await action.run(() => media.patchAlbum(year, patch));
    if (fresh) {
      setAlbum(fresh);
      onChanged();
    }
  };
  const patchPhoto = async (id: number, patch: Parameters<typeof media.patchPhoto>[1]) => {
    const fresh = await action.run(() => media.patchPhoto(id, patch));
    if (fresh) {
      setAlbum((a) => (a ? { ...a, photos: a.photos.map((p) => (p.id === id ? fresh : p)) } : a));
      onChanged();
    }
  };
  const bulk = async (what: "publiceren" | "verbergen" | "verwijderen") => {
    const ids = [...selected];
    for (let i = 0; i < ids.length; i += 90) {
      const done = await action.run(() => media.bulk(ids.slice(i, i + 90), what));
      if (!done) break;
    }
    setSelected(new Set());
    await load();
    onChanged();
  };
  const move = (index: number, step: number) => {
    const order = photos.map((p) => p.id);
    const target = index + step;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    setAlbum((a) => (a ? { ...a, photos: order.map((id) => a.photos.find((p) => p.id === id)!) } : a));
    void patchAlbum({ order });
  };

  const busyQueue = queue.some((i) => i.status === "wacht" || i.status === "verwerken" || i.status === "uploaden");
  const doneCount = queue.filter((i) => i.status === "klaar" || i.status === "dubbel" || i.status === "fout").length;

  return (
    <section className="panel media-section" aria-labelledby="album-title">
      <div className="panel-top">
        <div>
          <h2 id="album-title">Fotoalbum {year}</h2>
          <p className="muted">
            {album ? `${plural(photos.length, "foto", "foto's")} · ${visible} gepubliceerd` : "Laden…"}{" "}
            {album && (
              <span className={`badge badge-${album.published ? "ok" : "muted"}`}>{album.published ? "Album gepubliceerd" : "Album verborgen"}</span>
            )}
          </p>
        </div>
        {album &&
          (album.published ? (
            <button type="button" className="btn btn-danger" disabled={action.busy} onClick={() => void patchAlbum({ published: false })}>
              <EyeOff size={15} aria-hidden="true" />
              Album onmiddellijk offline halen
            </button>
          ) : (
            <ConfirmButton
              label="Album publiceren"
              question={`Het album van ${year} publiceren? Bezoekers zien dan alle foto's van dit album die op "Publiek" staan (nu ${visible}). Publiceer alleen foto's waarvoor de vereniging toestemming of een andere geldige grond heeft.`}
              confirmLabel="Ja, album publiceren"
              icon={<Eye size={15} aria-hidden="true" />}
              disabled={action.busy}
              onConfirm={() => void patchAlbum({ published: true })}
            />
          ))}
      </div>
      <p className="note">
        Een foto is pas zichtbaar voor bezoekers als <strong>de foto én het album</strong> gepubliceerd zijn. Nieuwe uploads
        staan altijd eerst op verborgen. Foto's worden in uw browser verkleind (lange zijde 2560 px) en zonder locatie- of
        andere EXIF-gegevens opgeslagen.
      </p>

      <div
        className={`media-drop${dragging ? " is-dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <ImagePlus size={30} aria-hidden="true" />
        <p>
          <strong>Sleep foto's hierheen</strong> of{" "}
          <button type="button" className="link-button" onClick={() => input.current?.click()}>
            kies bestanden
          </button>
          <br />
          <span className="muted small">JPEG, PNG, WebP of HEIC · meerdere tegelijk</span>
        </p>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {queue.length > 0 && (
        <div className="media-queue" aria-live="polite">
          <p className="small">
            <strong>
              {busyQueue ? "Bezig met uploaden" : "Upload klaar"}: {doneCount} van {queue.length}
            </strong>
            {!busyQueue && (
              <button type="button" className="link-button" onClick={() => setQueue([])}>
                lijst wissen
              </button>
            )}
          </p>
          <progress max={queue.length} value={doneCount} />
          <ul>
            {queue.map((item) => (
              <li key={item.key} className={`is-${item.status}`}>
                <span className="media-queue-name">{item.name}</span>
                <span>
                  {queueLabels[item.status]}
                  {item.status === "uploaden" && ` ${Math.round(item.progress * 100)} %`}
                  {item.message && ` · ${item.message}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ErrorNote>{action.error}</ErrorNote>

      {photos.length > 0 && (
        <div className="media-bulk">
          <label className="check">
            <input
              type="checkbox"
              checked={selected.size === photos.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(photos.map((p) => p.id)) : new Set())}
            />
            <span>Alles selecteren</span>
          </label>
          {selected.size > 0 && (
            <>
              <span className="muted small">{plural(selected.size, "foto", "foto's")} gekozen</span>
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void bulk("publiceren")}>
                <Eye size={14} aria-hidden="true" />
                Publiek maken
              </button>
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void bulk("verbergen")}>
                <EyeOff size={14} aria-hidden="true" />
                Verbergen
              </button>
              <ConfirmButton
                label="Verwijderen"
                question={`${plural(selected.size, "foto", "foto's")} definitief verwijderen? Dit kan niet ongedaan gemaakt worden.`}
                confirmLabel="Ja, definitief verwijderen"
                icon={<Trash2 size={14} aria-hidden="true" />}
                tone="danger"
                disabled={action.busy}
                onConfirm={() => void bulk("verwijderen")}
              />
            </>
          )}
        </div>
      )}

      {album && !photos.length && !queue.length && <p className="empty">Nog geen foto's in dit album.</p>}
      <ul className="media-grid">
        {photos.map((photo, index) => (
          <li key={photo.id} className={`media-card${photo.published ? "" : " is-hidden"}${selected.has(photo.id) ? " is-selected" : ""}`}>
            <button type="button" className="media-thumb" onClick={() => setPreview(photo)} aria-label={`Foto ${index + 1} vergroot bekijken`}>
              <img src={photo.thumb} alt={photo.caption ?? ""} width={photo.thumbWidth} height={photo.thumbHeight} loading="lazy" />
            </button>
            <div className="media-card-top">
              <label className="check">
                <input type="checkbox" checked={selected.has(photo.id)} onChange={() => toggle(photo.id)} />
                <span className="sr-only">Selecteer foto {index + 1}</span>
              </label>
              <span className={`badge badge-${photo.published ? "ok" : "muted"}`}>{photo.published ? "Publiek" : "Verborgen"}</span>
              {album?.coverId === photo.id && <span className="badge badge-warn">Omslag</span>}
            </div>
            <CaptionField photo={photo} disabled={action.busy} onSave={(caption) => void patchPhoto(photo.id, { caption })} />
            <div className="media-card-actions">
              <button type="button" className="btn btn-small btn-quiet" title="Naar voren" aria-label="Naar voren" disabled={index === 0 || action.busy} onClick={() => move(index, -1)}>
                <ArrowLeft size={14} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-small btn-quiet" title="Naar achteren" aria-label="Naar achteren" disabled={index === photos.length - 1 || action.busy} onClick={() => move(index, 1)}>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-small btn-quiet" title="Omslagfoto" aria-label="Omslagfoto maken" aria-pressed={album?.coverId === photo.id} disabled={action.busy} onClick={() => void patchAlbum({ coverId: album?.coverId === photo.id ? null : photo.id })}>
                <Star size={14} aria-hidden="true" fill={album?.coverId === photo.id ? "currentColor" : "none"} />
              </button>
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void patchPhoto(photo.id, { published: !photo.published })}>
                {photo.published ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                {photo.published ? "Verbergen" : "Publiek"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {preview && <PhotoPreview photo={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}

function CaptionField({ photo, disabled, onSave }: { photo: AdminPhoto; disabled: boolean; onSave: (caption: string | null) => void }) {
  const [value, setValue] = useState(photo.caption ?? "");
  useEffect(() => setValue(photo.caption ?? ""), [photo.caption]);
  const save = () => {
    if (value.trim() !== (photo.caption ?? "")) onSave(value.trim() || null);
  };
  return (
    <input
      type="text"
      className="media-caption"
      value={value}
      maxLength={300}
      placeholder="Onderschrift (optioneel)"
      aria-label="Onderschrift"
      disabled={disabled}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

function PhotoPreview({ photo, onClose }: { photo: AdminPhoto; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="media-preview" role="dialog" aria-modal="true" aria-label="Voorvertoning" onClick={onClose}>
      <button ref={close} type="button" className="btn btn-small" onClick={onClose}>
        <X size={15} aria-hidden="true" />
        Sluiten
      </button>
      <img src={photo.src} alt={photo.caption ?? ""} width={photo.width} height={photo.height} onClick={(e) => e.stopPropagation()} />
      <p>
        {photo.originalName ?? "Foto"} · {photo.width} × {photo.height} px · {mb(photo.size)} · {photo.published ? "publiek" : "verborgen"}
      </p>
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
    const created = await action.run(() => media.uploadColouring(colouringForm(year, prepared.data), setProgress));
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
    const form = new FormData();
    form.append("bestand", prepared.image.blob, prepared.image.blob.type === "image/webp" ? "beeld.webp" : "beeld.jpg");
    form.append("breedte", String(prepared.image.width));
    form.append("hoogte", String(prepared.image.height));
    setProgress(0);
    const done = await action.run(() => media.uploadImage(year, slot.slot, form, setProgress));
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

export default function MediaPanel() {
  const [overview, setOverview] = useState<AdminMedia | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [fresh, count] = await Promise.all([media.overview(), media.count().catch(() => null)]);
      setOverview(fresh);
      setError(null);
      setYear((y) => y ?? count?.year ?? fresh.years[0] ?? new Date().getFullYear());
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
        <h2>Foto's en kleurplaat</h2>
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
            <h2>Foto's en kleurplaat</h2>
            <p className="muted">Fotoalbum, kleurplaat en afbeeldingen per evenementjaar. Oude jaren blijven bewaard.</p>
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
      <PhotoAlbum key={`album-${year}`} year={year} onChanged={load} />
      <ColouringSection year={year} items={overview.colourings} onReload={load} />
      <section className="panel media-section" aria-labelledby="images-title">
        <h2 id="images-title">Afbeeldingen {year}</h2>
        <div className="media-slots">
          {SLOTS.map((slot) => (
            <ImageSlotCard key={`${year}-${slot.slot}`} year={year} slot={slot} current={imageOf(slot.slot)} onChange={load} />
          ))}
        </div>
      </section>
    </>
  );
}

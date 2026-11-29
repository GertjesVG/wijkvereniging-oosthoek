// Beheer › Website › Kleurplatengalerij: de ingekleurde tekeningen van de kinderen inscannen, opladen, bewerken
// (draaien, bijsnijden, rechtzetten, persoonsgegevens afdekken) en publiceren. Nieuw = niet openbaar. De
// oorspronkelijke scan blijft ongewijzigd en is alleen hier in het beheer te zien (server/galerij.ts).
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, Download, Eye, EyeOff, ImagePlus, PenLine, Trash2, Upload } from "lucide-react";
import { NO_EDITS, duplicateKey, type AdminArtwork, type AdminGallery, type Edits } from "../../galerij/regels";
import { zip } from "../../../server/xlsx.ts";
import { describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { ConfirmButton } from "../media/MediaPanel";
import { candidatesOf, drawEdited, openDrawing, renderVersions, type Candidate, type Drawing } from "./bewerken";
import { Editor } from "./Editor";
import { fetchSource, galerij } from "./api";
import "../media/media.css";
import "./galerij-beheer.css";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("nl-BE", { maximumFractionDigits: 1 })} MB`;

type Queued = Candidate & { key: string; preview: string | null; duplicate: boolean; chosen: boolean; error: string | null };

// Kleine voorvertoning van een kandidaat (eerste keer: de pagina of afbeelding openen).
async function previewOf(c: Candidate) {
  const drawing = await openDrawing(c.file, c.page);
  try {
    const canvas = drawEdited(drawing, NO_EDITS, 260);
    const url = canvas.toDataURL("image/jpeg", 0.8);
    canvas.width = canvas.height = 0;
    return url;
  } finally {
    drawing.close();
  }
}

function Uploader({ year, existing, onFile, onDone }: { year: number; existing: Set<string>; onFile: (hash: string, file: File) => void; onDone: () => void }) {
  const [queue, setQueue] = useState<Queued[]>([]);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = reading || progress !== null;

  async function add(files: File[]) {
    setReading(true);
    setErrors([]);
    const found: Queued[] = [];
    const problems: string[] = [];
    for (const file of files) {
      try {
        for (const c of await candidatesOf(file)) {
          const key = duplicateKey(c.hash, c.page);
          const twice = existing.has(key) || queue.some((q) => q.key === key) || found.some((q) => q.key === key);
          found.push({ ...c, key, preview: null, duplicate: twice, chosen: !twice, error: null });
        }
      } catch (e) {
        problems.push(describeError(e));
      }
    }
    setQueue((q) => [...q, ...found]);
    setErrors(problems);
    setReading(false);
    // Voorvertoningen één voor één, zodat de browser niet vastloopt bij een dikke pdf.
    for (const item of found) {
      try {
        const url = await previewOf(item);
        setQueue((q) => q.map((x) => (x === item || x.key === item.key ? { ...x, preview: url } : x)));
      } catch (e) {
        setQueue((q) => q.map((x) => (x.key === item.key ? { ...x, error: describeError(e), chosen: false } : x)));
      }
    }
  }

  async function importChosen() {
    const chosen = queue.filter((q) => q.chosen && !q.error);
    const uploaded = new Set<string>();
    const failed: string[] = [];
    for (const [i, item] of chosen.entries()) {
      setProgress(`Kleurplaat ${i + 1} van ${chosen.length} wordt opgeladen…`);
      try {
        if (!uploaded.has(item.hash)) {
          await galerij.uploadSource(year, item.hash, item.file);
          uploaded.add(item.hash);
          onFile(item.hash, item.file);
        }
        const drawing = await openDrawing(item.file, item.page);
        try {
          const rendered = await renderVersions(drawing, NO_EDITS);
          await galerij.create(year, { hash: item.hash, page: item.page, name: item.file.name, edits: NO_EDITS, rendered, anyway: item.duplicate });
        } finally {
          drawing.close();
        }
        setQueue((q) => q.filter((x) => x.key !== item.key));
      } catch (e) {
        failed.push(`${item.label}: ${describeError(e)}`);
      }
    }
    setProgress(null);
    setErrors(failed);
    onDone();
  }

  const choose = (key: string, chosen: boolean) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, chosen } : x)));
  const count = queue.filter((q) => q.chosen && !q.error).length;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!busy) void add([...e.dataTransfer.files]);
  };

  return (
    <section className="panel" aria-labelledby="gal-upload-title">
      <h2 id="gal-upload-title">Kleurplaten opladen</h2>
      <p className="muted small">
        Scan elke kleurplaat (liefst 300 dpi) en kies de bestanden: JPG, JPEG, PNG, WebP of een gescande pdf. Meerdere bestanden tegelijk
        mag; van een pdf wordt elke pagina een aparte kleurplaat. Nieuwe kleurplaten zijn nooit meteen openbaar.
      </p>
      <div
        className={`gal-drop ${over ? "is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <ImagePlus size={28} aria-hidden="true" />
        <p>Sleep de scans hierheen, of</p>
        <button type="button" className="btn btn-primary" onClick={() => input.current?.click()} disabled={busy}>
          <Upload size={15} aria-hidden="true" /> Kies scans
        </button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length) void add(files);
          }}
        />
      </div>
      {reading && <p className="muted" role="status">Bestanden lezen…</p>}
      {errors.map((m, i) => (
        <ErrorNote key={i}>{m}</ErrorNote>
      ))}
      {queue.length > 0 && (
        <>
          <ul className="gal-queue" aria-label="Klaar om op te laden">
            {queue.map((q) => (
              <li key={q.key} className={q.duplicate ? "is-duplicate" : undefined}>
                <label>
                  <input type="checkbox" checked={q.chosen} disabled={busy || Boolean(q.error)} onChange={(e) => choose(q.key, e.target.checked)} />
                  <span className="gal-queue-thumb">{q.preview ? <img src={q.preview} alt="" /> : <span className="muted small">…</span>}</span>
                  <span className="gal-queue-label">
                    {q.label}
                    {q.duplicate && <span className="badge badge-warn">Al opgeladen: niet aangevinkt</span>}
                    {q.error && <span className="badge badge-bad">{q.error}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="gal-row">
            <button type="button" className="btn btn-primary" onClick={() => void importChosen()} disabled={busy || count === 0}>
              <Upload size={15} aria-hidden="true" /> {count === 1 ? "1 kleurplaat opladen" : `${count} kleurplaten opladen`}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setQueue([])} disabled={busy}>
              Lijst leegmaken
            </button>
          </div>
        </>
      )}
      {progress && (
        <p className="note" role="status">
          {progress}
        </p>
      )}
    </section>
  );
}

function Card({
  item,
  index,
  total,
  selected,
  busy,
  onSelect,
  onMove,
  onEdit,
  onPublish,
  onDelete,
  dragHandlers,
}: {
  item: AdminArtwork;
  index: number;
  total: number;
  selected: boolean;
  busy: boolean;
  onSelect: (on: boolean) => void;
  onMove: (to: number) => void;
  onEdit: () => void;
  onPublish: (on: boolean) => void;
  onDelete: () => void;
  dragHandlers: Record<string, unknown>;
}) {
  const masks = item.edits.masks.length;
  return (
    <li className={`gal-card ${item.published ? "is-public" : ""}`} {...dragHandlers}>
      <label className="gal-card-select">
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Kleurplaat ${index + 1} selecteren`} />
        <span className="gal-card-number">{index + 1}</span>
      </label>
      <img src={item.thumb} alt={`Kleurplaat ${index + 1}`} width={item.thumbWidth} height={item.thumbHeight} loading="lazy" decoding="async" />
      <div className="gal-card-info">
        <span className={`badge badge-${item.published ? "ok" : "muted"}`}>{item.published ? "Openbaar" : "Niet openbaar"}</span>
        {masks > 0 && <span className="badge">{masks === 1 ? "1 afdekking" : `${masks} afdekkingen`}</span>}
        <span className="muted small" title={item.sourceName ?? undefined}>
          {item.sourceName ?? "scan"}
          {item.sourcePage ? ` · p. ${item.sourcePage}` : ""}
        </span>
      </div>
      <div className="gal-card-actions">
        <button type="button" className="btn btn-small" onClick={onEdit} disabled={busy || !item.source} title={item.source ? undefined : "De scan is gearchiveerd"}>
          <PenLine size={14} aria-hidden="true" /> Bewerken
        </button>
        <button type="button" className="btn btn-small btn-quiet" onClick={() => onPublish(!item.published)} disabled={busy}>
          {item.published ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
          {item.published ? "Offline halen" : "Openbaar maken"}
        </button>
        <span className="gal-move">
          <button type="button" className="btn btn-small btn-quiet" onClick={() => onMove(index - 1)} disabled={busy || index === 0} aria-label="Eén plaats naar voren">
            <ArrowUp size={14} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-small btn-quiet" onClick={() => onMove(index + 1)} disabled={busy || index === total - 1} aria-label="Eén plaats naar achteren">
            <ArrowDown size={14} aria-hidden="true" />
          </button>
        </span>
        <ConfirmButton
          label="Verwijderen"
          question="Deze kleurplaat definitief verwijderen, ook van de website? De oorspronkelijke scan gaat mee weg als geen andere kleurplaat ze gebruikt."
          confirmLabel="Ja, verwijderen"
          icon={<Trash2 size={14} aria-hidden="true" />}
          tone="quiet"
          disabled={busy}
          onConfirm={onDelete}
        />
      </div>
    </li>
  );
}

export default function GaleriePanel() {
  const [data, setData] = useState<AdminGallery | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<{ item: AdminArtwork; drawing: Drawing } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [archiveText, setArchiveText] = useState("");
  const action = useAction();
  // Scans die in deze sessie zijn gekozen: bewerken zonder ze opnieuw te downloaden.
  const local = useRef(new Map<string, File>());

  const load = useCallback(async (y: number | null) => {
    try {
      const fresh = await galerij.overview(y);
      setData(fresh);
      setYear(fresh.year);
      setSelected((s) => new Set([...s].filter((id) => fresh.items.some((i) => i.id === id))));
      setLoadError(null);
    } catch (e) {
      setLoadError(describeError(e));
    }
  }, []);
  useEffect(() => void load(null), [load]);

  if (!data || year === null)
    return (
      <section className="panel">
        <h2>Kleurplatengalerij</h2>
        {loadError ? <ErrorNote>{loadError}</ErrorNote> : <p className="muted">Laden…</p>}
      </section>
    );

  const items = data.items;
  const visible = items.filter((i) => i.published).length;
  const existing = new Set(items.map((i) => duplicateKey(i.sourceHash, i.sourcePage)));
  const sources = new Map(items.filter((i) => i.source).map((i) => [i.sourceHash, i]));
  const sourceBytes = [...sources.values()].reduce((sum, i) => sum + i.sourceSize, 0);
  const busy = action.busy || editing !== null;
  const ids = [...selected];

  const run = async (work: () => Promise<unknown>) => {
    await action.run(work);
    await load(year);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const order = items.map((i) => i.id);
    const [id] = order.splice(from, 1);
    order.splice(to, 0, id);
    setData({ ...data, items: order.map((oid) => items.find((i) => i.id === oid)!) });
    void run(() => galerij.reorder(year, order));
  };
  const edit = async (item: AdminArtwork) => {
    const drawing = await action.run(async () => {
      const blob = local.current.get(item.sourceHash) ?? (await fetchSource(item));
      return openDrawing(blob, item.sourcePage);
    });
    if (drawing) setEditing({ item, drawing });
  };
  const save = async (edits: Edits) => {
    if (!editing) return;
    const done = await action.run(async () => {
      const rendered = await renderVersions(editing.drawing, edits);
      return galerij.replace(editing.item, edits, rendered);
    });
    if (done) {
      editing.drawing.close();
      setEditing(null);
      await load(year);
    }
  };
  const downloadSources = async () => {
    await action.run(async () => {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (const [i, item] of [...sources.values()].entries()) {
        const blob = await fetchSource(item);
        const ext = item.sourceType === "application/pdf" ? "pdf" : item.sourceType.split("/")[1].replace("jpeg", "jpg");
        const base = (item.sourceName ?? `scan-${i + 1}`).replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 80);
        entries.push({ name: `${String(i + 1).padStart(3, "0")}-${base}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const url = URL.createObjectURL(new Blob([zip(entries)], { type: "application/zip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Oosthoek-kleurplaten-${year}-oorspronkelijke-scans.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
  };

  return (
    <>
      <section className="panel" aria-labelledby="gal-title">
        <div className="panel-top">
          <div>
            <h2 id="gal-title">Kleurplatengalerij {year}</h2>
            <p className="muted small">
              De ingekleurde tekeningen van de kinderen, op de publieke pagina "Onze kleine kunstenaars!". Geen rangschikking of beoordeling:
              bezoekers zien ze in de volgorde hieronder.
            </p>
          </div>
          <label className="field">
            <span>Evenementjaar</span>
            <select value={year} onChange={(e) => void load(Number(e.target.value))} disabled={busy}>
              {data.years.map((y) => (
                <option key={y} value={y}>
                  {y}
                  {y === data.activeYear ? " (actief)" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <dl className="sint-status">
          <div>
            <dt>Kleurplaten</dt>
            <dd>{items.length}</dd>
          </div>
          <div>
            <dt>Openbaar</dt>
            <dd>{visible}</dd>
          </div>
          <div>
            <dt>Niet openbaar</dt>
            <dd>{items.length - visible}</dd>
          </div>
          <div>
            <dt>Evenementjaar {year}</dt>
            <dd>{data.yearPublished ? "gepubliceerd" : "concept: galerij nog niet zichtbaar"}</dd>
          </div>
        </dl>
        <p className="sint-links">
          <a href={`/sinterklaas/?voorvertoning=bedankt#/kleurplaten`} target="_blank" rel="noopener">
            <Eye size={15} aria-hidden="true" /> Publieke galerij bekijken
          </a>
        </p>
        <ErrorNote>{action.error}</ErrorNote>
        {loadError && <ErrorNote>Verversen mislukt: {loadError}</ErrorNote>}
      </section>

      <Uploader
        year={year}
        existing={existing}
        onFile={(hash, file) => local.current.set(hash, file)}
        onDone={() => void load(year)}
      />

      <section className="panel" aria-labelledby="gal-list-title">
        <div className="panel-top">
          <h2 id="gal-list-title">Kleurplaten {year}</h2>
          {items.length > 0 && (
            <div className="gal-row">
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setSelected(ids.length === items.length ? new Set() : new Set(items.map((i) => i.id)))}>
                {ids.length === items.length ? "Niets selecteren" : "Alles selecteren"}
              </button>
              <button type="button" className="btn btn-small" disabled={busy || !ids.length} onClick={() => void run(() => galerij.publishMany(ids, true))}>
                <Eye size={14} aria-hidden="true" /> Selectie openbaar maken ({ids.length})
              </button>
              <button type="button" className="btn btn-small btn-quiet" disabled={busy || !ids.length} onClick={() => void run(() => galerij.publishMany(ids, false))}>
                <EyeOff size={14} aria-hidden="true" /> Selectie offline halen
              </button>
            </div>
          )}
        </div>
        {items.length === 0 ? (
          <p className="empty">Nog geen kleurplaten voor {year}. Laad ze hierboven op.</p>
        ) : (
          <>
            <p className="muted small">Volgorde aanpassen: sleep een kaart naar een andere plaats, of gebruik de pijltjes.</p>
            <ul className="gal-grid">
              {items.map((item, index) => (
                <Card
                  key={item.id}
                  item={item}
                  index={index}
                  total={items.length}
                  selected={selected.has(item.id)}
                  busy={busy}
                  onSelect={(on) => setSelected((s) => {
                    const next = new Set(s);
                    if (on) next.add(item.id);
                    else next.delete(item.id);
                    return next;
                  })}
                  onMove={(to) => move(index, to)}
                  onEdit={() => void edit(item)}
                  onPublish={(on) => void run(() => galerij.setPublished(item.id, on))}
                  onDelete={() => void run(() => galerij.remove(item.id))}
                  dragHandlers={{
                    draggable: !busy,
                    onDragStart: () => setDragFrom(index),
                    onDragOver: (e: DragEvent) => e.preventDefault(),
                    onDrop: (e: DragEvent) => {
                      e.preventDefault();
                      if (dragFrom !== null) move(dragFrom, index);
                      setDragFrom(null);
                    },
                  }}
                />
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="gal-sources-title">
        <h2 id="gal-sources-title">Oorspronkelijke scans {year}</h2>
        <p className="muted small">
          Ongewijzigd bewaard, alleen hier in het beheer te zien en nooit openbaar: ze kunnen een naam of andere gegevens tonen. Nu online:{" "}
          {sources.size} {sources.size === 1 ? "scan" : "scans"} ({mb(sourceBytes)}).
        </p>
        <div className="gal-row">
          <button type="button" className="btn" disabled={busy || sources.size === 0} onClick={() => void downloadSources()}>
            <Download size={15} aria-hidden="true" /> Alle scans downloaden (zip)
          </button>
        </div>
        {sources.size > 0 && (
          <div className="gal-archive">
            <p className="small">
              <strong>Opslag vrijmaken na archivering.</strong> Heb je de zip veilig bewaard (bijvoorbeeld in de map van de vereniging)? Dan kun je de
              oorspronkelijke scans van {year} uit de online opslag halen. De openbare kleurplaten blijven staan; bewerken kan daarna niet meer.
              Typ <strong>ARCHIVEREN</strong> om te bevestigen.
            </p>
            <div className="gal-row">
              <input value={archiveText} onChange={(e) => setArchiveText(e.target.value)} aria-label="Typ ARCHIVEREN" disabled={busy} />
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy || archiveText !== "ARCHIVEREN"}
                onClick={() => void run(async () => {
                  await galerij.archiveSources(year);
                  setArchiveText("");
                })}
              >
                Scans uit de online opslag halen
              </button>
            </div>
          </div>
        )}
        {items.some((i) => !i.source) && <p className="muted small">Van een deel van de kleurplaten is de scan al gearchiveerd.</p>}
        {items.length > 0 && <p className="muted small">Laatst opgeladen: {formatDateTime(items.reduce((a, b) => (a.createdAt > b.createdAt ? a : b)).createdAt)}</p>}
      </section>

      {editing && (
        <Editor
          drawing={editing.drawing}
          initial={editing.item.edits}
          title={`${editing.item.sourceName ?? "scan"}${editing.item.sourcePage ? ` · pagina ${editing.item.sourcePage}` : ""}`}
          busy={action.busy}
          onSave={(edits) => void save(edits)}
          onClose={() => {
            editing.drawing.close();
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

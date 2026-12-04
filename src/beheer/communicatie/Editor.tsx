// Eén evenementmail bewerken: velden links, live voorvertoning rechts (desktop of smartphone). Concepten worden
// automatisch opgeslagen (na een korte pauze in het typen); de server weigert een oudere versie (409), zodat twee
// bestuursleden elkaars werk niet ongemerkt overschrijven. Goedkeuren, testen en versturen: Verzending.tsx.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Eye, ImagePlus, Monitor, Plus, RotateCcw, Save, Smartphone, Trash2, X } from "lucide-react";
import type { CommImage, NewsletterDetail } from "../../communicatie/api";
import {
  KIND_LABELS,
  MAIL_IMAGE_SIDE,
  SIZE_LIMIT,
  SIZE_TARGET,
  STATUS_LABELS,
  type NewsletterContent,
  type Rich,
} from "../../communicatie/inhoud";
import { PERSONAL_FIELDS, PERSONAL_FIELD_LABELS, personalize } from "../../communicatie/garage";
import { shortName } from "../../communicatie/verbinding";
import { LOGO, messageBytes, renderNewsletter } from "../../communicatie/opmaak";
import { AdminError, describeError } from "../client";
import { decode, encode, ImageError, sha256 } from "../media/beeld";
import { ErrorNote, formatDateTime } from "../ui";
import { useComm } from "./api";
import { RichField } from "./RichField";
import { ConfirmButton, SendPanel } from "./Verzending";

const SAVE_DELAY_MS = 1200;
const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export const statusTone: Record<NewsletterDetail["status"], string> = {
  concept: "muted",
  goedgekeurd: "ok",
  gepland: "warn",
  bezig: "warn",
  verzonden: "ok",
  geannuleerd: "bad",
};

export const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(2).replace(".", ",")} MB`;

// E-mailversie van een foto in de browser: lange zijde ~1200 px, JPEG ~0,85. Opnieuw coderen via een canvas laat de
// EXIF-gegevens (GPS, toestel, tijdstip) weg; de verhouding blijft. Het origineel gaat ongewijzigd mee.
async function prepareMailImage(file: File) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name))
    throw new ImageError("Gebruik een foto in JPG, PNG of WebP.");
  if (file.size > 15 * 1024 * 1024) throw new ImageError("Deze foto is te groot (hoogstens 15 MB).");
  const source = await decode(file);
  try {
    const mail = await encode(source, MAIL_IMAGE_SIDE, { type: "image/jpeg", quality: 0.85 });
    return { mail, hash: await sha256(file) };
  } finally {
    source.close();
  }
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

function BlockList({
  label,
  blocks,
  onChange,
  disabled,
  addLabel,
}: {
  label: string;
  blocks: Rich[];
  onChange: (blocks: Rich[]) => void;
  disabled: boolean;
  addLabel: string;
}) {
  const move = (i: number, d: number) => {
    const next = [...blocks];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="blocks">
      {blocks.map((block, i) => (
        <div className="block" key={i}>
          <RichField label={`${label} ${i + 1}`} value={block} disabled={disabled} onChange={(v) => onChange(blocks.map((b, j) => (j === i ? v : b)))} />
          <div className="block-tools">
            <button type="button" className="tool" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={`${label} ${i + 1} naar boven`} title="Naar boven">
              <ArrowUp size={16} aria-hidden="true" />
            </button>
            <button type="button" className="tool" disabled={disabled || i === blocks.length - 1} onClick={() => move(i, 1)} aria-label={`${label} ${i + 1} naar beneden`} title="Naar beneden">
              <ArrowDown size={16} aria-hidden="true" />
            </button>
            <button type="button" className="tool" disabled={disabled} onClick={() => onChange(blocks.filter((_, j) => j !== i))} aria-label={`${label} ${i + 1} verwijderen`} title="Verwijderen">
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-small" disabled={disabled} onClick={() => onChange([...blocks, []])}>
        <Plus size={15} aria-hidden="true" />
        {addLabel}
      </button>
    </div>
  );
}

export function Preview({ html, width }: { html: string; width: "desktop" | "smartphone" }) {
  return (
    <div className={`preview-frame preview-${width}`}>
      {/* Zonder scripts; allow-same-origin zodat de afbeeldingen met de beheersessie laden. */}
      <iframe title="Voorvertoning van de mail" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={html} />
    </div>
  );
}

export function NewsletterEditor({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  // Sinterklaas- of Garageverkoopingang (CommContext); zonder provider de Sinterklaasingang.
  const comm = useComm();
  const [detail, setDetail] = useState<NewsletterDetail | null>(null);
  const [content, setContent] = useState<NewsletterContent | null>(null);
  const [images, setImages] = useState<Record<number, CommImage>>({});
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"opgeslagen" | "wijzigingen" | "opslaan" | "conflict" | "fout">("opgeslagen");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [width, setWidth] = useState<"desktop" | "smartphone">("desktop");
  const [bigPreview, setBigPreview] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [library, setLibrary] = useState<CommImage[] | null>(null);
  // Garageverkoop: als welke afzenderwijk de voorvertoning toont (een gezamenlijke mail heeft er een per wijk).
  const [senderIndex, setSenderIndex] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<number | null>(null);
  const version = useRef(0);
  const latest = useRef<NewsletterContent | null>(null);
  const dirty = useRef(false);
  const saving = useRef<Promise<boolean> | null>(null);

  const apply = useCallback((d: NewsletterDetail, withContent: boolean) => {
    version.current = d.version;
    setDetail(d);
    setImages((old) => ({ ...old, ...d.images }));
    if (withContent) {
      latest.current = d.content;
      dirty.current = false;
      setContent(d.content);
      setSaveState("opgeslagen");
    }
  }, []);

  const load = useCallback(async () => {
    try {
      apply(await comm.get(id), true);
      setError(null);
    } catch (e) {
      setError(describeError(e));
    }
  }, [apply, id]);
  useEffect(() => void load(), [load]);

  // Bewaart de laatste inhoud; true = alles opgeslagen. Eén opslag tegelijk; wie wacht, slaat daarna de nieuwste op.
  const save = useCallback(async (): Promise<boolean> => {
    if (saving.current) await saving.current;
    if (!dirty.current || !latest.current) return true;
    const sent = latest.current;
    setSaveState("opslaan");
    const run = (async () => {
      try {
        const d = await comm.save(id, version.current, sent);
        apply(d, false);
        if (latest.current === sent) {
          dirty.current = false;
          setSaveState("opgeslagen");
          setSavedAt(new Date().toISOString());
        }
        onChanged();
        return latest.current === sent;
      } catch (e) {
        if (e instanceof AdminError && e.status === 409 && /intussen/.test(e.message)) setSaveState("conflict");
        else {
          setSaveState("fout");
          setError(describeError(e));
        }
        return false;
      }
    })();
    saving.current = run;
    const ok = await run;
    saving.current = null;
    return ok;
  }, [apply, id, onChanged]);

  useEffect(() => {
    if (saveState !== "wijzigingen") return;
    const timer = setTimeout(() => void save(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [content, saveState, save]);

  const update = (patch: Partial<NewsletterContent>) => {
    if (!latest.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    dirty.current = true;
    setContent(next);
    if (saveState !== "conflict") setSaveState("wijzigingen");
  };

  // Garageverkoop: opmaak van de afzenderwijk (naam, logo, contact, handtekening) en fictieve voorbeeldwaarden voor de
  // persoonlijke velden; bij het versturen vult de server de echte waarden per ontvanger in.
  const sender = detail?.mail ? (detail.mail.senders[senderIndex] ?? detail.mail.senders[0] ?? null) : null;
  const preview = useMemo(() => {
    if (!content || !detail) return null;
    return renderNewsletter(sender ? personalize(content, sender.values) : content, {
      mode: "voorbeeld",
      eventLabel: detail.eventTitle,
      images: Object.fromEntries(Object.values(images).map((i) => [i.id, { width: i.width, height: i.height, type: i.type, bytes: i.bytes }])),
      imageUrl: (imageId) => images[imageId]?.src ?? "",
      ...(sender && detail.mail
        ? { brand: sender.brand, logoUrl: sender.logoUrl ?? undefined, website: detail.mail.website, transactional: detail.mail.transactional }
        : {}),
    });
  }, [content, detail, images, sender]);

  if (error && !detail)
    return (
      <section className="panel">
        <ErrorNote>{error}</ErrorNote>
        <button type="button" className="btn btn-small" onClick={onClose}>
          Terug naar de lijst
        </button>
      </section>
    );
  if (!detail || !content || !preview) return <p className="muted">Mail laden…</p>;

  const locked = detail.status === "bezig" || detail.status === "verzonden";
  const disabled = locked || saveState === "conflict";
  // Zelfde schatting als de server bij het goedkeuren (logo + e-mailversies van de foto's + HTML en tekst).
  const logoBytes = sender ? (sender.brand.logo?.bytes ?? 0) : LOGO.bytes;
  const size = messageBytes(preview, [logoBytes, ...content.images.map((i) => images[i.id]?.bytes ?? 0)]);

  async function addFiles(list: FileList | null) {
    const files = [...(list ?? [])];
    const replacing = replaceTarget.current;
    replaceTarget.current = null;
    for (const [n, file] of files.entries()) {
      setUploading(`Foto ${n + 1} van ${files.length} voorbereiden…`);
      try {
        const prepared = await prepareMailImage(file);
        // Eerst bewaren wat er al getypt is, zodat de nieuwe foto aan de laatste versie toegevoegd wordt.
        await save();
        const image = await comm.upload(
          id,
          file,
          prepared.mail.blob,
          { originalBytes: file.size, width: prepared.mail.width, height: prepared.mail.height, hash: prepared.hash, name: file.name.slice(0, 120) },
          (f) => setUploading(`Foto ${n + 1} van ${files.length} opladen… ${Math.round(f * 100)} %`),
        );
        setImages((old) => ({ ...old, [image.id]: image }));
        const current = latest.current!;
        if (replacing !== null && n === 0) {
          update({ images: current.images.map((i) => (i.id === replacing ? { ...i, id: image.id } : i)) });
        } else {
          update({ images: [...current.images, { id: image.id, caption: "", alt: "" }] });
        }
      } catch (e) {
        setError(describeError(e));
      }
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  const setImage = (index: number, patch: Partial<NewsletterContent["images"][number]>) =>
    update({ images: content.images.map((img, i) => (i === index ? { ...img, ...patch } : img)) });
  const moveImage = (i: number, d: number) => {
    const next = [...content.images];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    update({ images: next });
  };

  async function openLibrary() {
    try {
      setLibrary(await comm.images(detail!.eventId));
    } catch (e) {
      setError(describeError(e));
    }
  }

  const saveLabel =
    saveState === "opslaan"
      ? "Opslaan…"
      : saveState === "wijzigingen"
        ? "Niet-opgeslagen wijzigingen"
        : saveState === "conflict"
          ? "Gelijktijdige wijziging"
          : saveState === "fout"
            ? "Opslaan mislukt"
            : savedAt
              ? `Opgeslagen om ${formatDateTime(savedAt).split(" ").pop()}`
              : "Opgeslagen";

  return (
    <div className="comm-editor">
      <section className="panel comm-head">
        <div className="panel-top">
          <div>
            <p className="eyebrow">
              {(detail.garage?.templateLabel ?? KIND_LABELS[detail.kind]).toUpperCase()} · {detail.eventTitle.toUpperCase()}
            </p>
            <h2>{detail.name}</h2>
            <p className="muted small">
              <span className={`badge badge-${statusTone[detail.status]}`}>{STATUS_LABELS[detail.status]}</span> versie {detail.version}
              {detail.approval && (
                <>
                  {" "}
                  · {detail.approvalValid ? "goedgekeurd" : "goedkeuring vervallen"} (versie {detail.approval.version}, {formatDateTime(detail.approval.at)})
                </>
              )}
            </p>
          </div>
          <div className="actions">
            <span className={`save-state save-${saveState}`} role="status">
              {saveLabel}
            </span>
            <button type="button" className="btn btn-small" disabled={disabled || saveState === "opgeslagen"} onClick={() => void save()}>
              <Save size={15} aria-hidden="true" />
              Concept opslaan
            </button>
            <button type="button" className="btn btn-small" onClick={() => setBigPreview(true)}>
              <Eye size={15} aria-hidden="true" />
              Voorbeeld bekijken
            </button>
            <button type="button" className="btn btn-small btn-quiet" onClick={onClose}>
              <X size={15} aria-hidden="true" />
              Sluiten
            </button>
          </div>
        </div>
        {saveState === "conflict" && (
          <p className="note note-error" role="alert">
            Iemand anders heeft deze mail intussen gewijzigd. Je laatste wijziging is niet opgeslagen.{" "}
            <button type="button" className="btn btn-small" onClick={() => void load()}>
              Laatste versie laden
            </button>
          </p>
        )}
        {locked && <p className="note">Deze mail is (of wordt) verstuurd en kan niet meer wijzigen. Maak een kopie om ze opnieuw te gebruiken.</p>}
        <ErrorNote>{error}</ErrorNote>
      </section>

      <div className="comm-grid">
        <div className="comm-fields">
          <section className="panel">
            <h3>Onderwerp en titel</h3>
            {detail.mail && (
              <p className="muted small">
                Persoonlijke velden (overal te gebruiken, ook in het onderwerp):{" "}
                {PERSONAL_FIELDS.map((f, n) => (
                  <span key={f}>
                    {n > 0 && ", "}
                    <code>{`{${f}}`}</code> = {PERSONAL_FIELD_LABELS[f]}
                  </span>
                ))}
                . Datum en uren staan er alleen in als de datum bevestigd is; anders "volgt nog".
              </p>
            )}
            <div className="form-grid">
              <Field label="Onderwerp" hint="Wat de ontvanger in de inbox ziet.">
                <input type="text" value={content.subject} maxLength={150} disabled={disabled} onChange={(e) => update({ subject: e.target.value })} />
              </Field>
              <Field label="Voorvertoningstekst" hint="Korte zin die veel mailprogramma's naast het onderwerp tonen.">
                <input type="text" value={content.preheader} maxLength={200} disabled={disabled} onChange={(e) => update({ preheader: e.target.value })} />
              </Field>
              <Field label="Hoofdtitel">
                <input type="text" value={content.title} maxLength={120} disabled={disabled} onChange={(e) => update({ title: e.target.value })} />
              </Field>
              <Field label="Subtitel">
                <input type="text" value={content.subtitle} maxLength={250} disabled={disabled} onChange={(e) => update({ subtitle: e.target.value })} />
              </Field>
            </div>
          </section>

          <section className="panel">
            <h3>Foto's</h3>
            <p className="muted small">De eerste foto staat groot bovenaan, de andere onder de tekst. Foto's worden nooit openbaar gezet.</p>
            {!detail.storage && <p className="note">De opslag voor afbeeldingen is nog niet ingesteld. Het concept blijft gewoon bewerkbaar.</p>}
            {content.images.length === 0 && (
              <button
                type="button"
                className="photo-empty"
                disabled={disabled || !detail.storage || Boolean(uploading)}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus size={28} aria-hidden="true" />
                <strong>{detail.kind === "bedankmail" ? "Groepsfoto toevoegen" : "Foto toevoegen"}</strong>
                <span className="muted small">JPG, PNG of WebP. Wordt voor de mail verkleind; het origineel blijft bewaard.</span>
              </button>
            )}
            <ul className="photo-list">
              {content.images.map((img, i) => {
                const info = images[img.id];
                return (
                  <li key={`${img.id}-${i}`} className="photo-item">
                    {info ? <img src={info.src} alt="" width={info.width} height={info.height} /> : <div className="photo-missing">Afbeelding ontbreekt</div>}
                    <div className="photo-fields">
                      <Field label="Bijschrift (onder de foto)">
                        <input type="text" value={img.caption} maxLength={200} disabled={disabled} onChange={(e) => setImage(i, { caption: e.target.value })} />
                      </Field>
                      <Field label="Beschrijving voor wie de foto niet ziet" hint="Bv. Groepsfoto van Sinterklaas en de Pieten.">
                        <input type="text" value={img.alt} maxLength={200} disabled={disabled} onChange={(e) => setImage(i, { alt: e.target.value })} />
                      </Field>
                      {info && (
                        <p className="muted small">
                          {info.width} × {info.height} px · {Math.round(info.bytes / 1024)} kB in de mail · origineel {megabytes(info.originalBytes)}
                        </p>
                      )}
                      <div className="actions">
                        <button type="button" className="tool" disabled={disabled || i === 0} onClick={() => moveImage(i, -1)} aria-label="Foto naar boven" title="Naar boven">
                          <ArrowUp size={16} aria-hidden="true" />
                        </button>
                        <button type="button" className="tool" disabled={disabled || i === content.images.length - 1} onClick={() => moveImage(i, 1)} aria-label="Foto naar beneden" title="Naar beneden">
                          <ArrowDown size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={disabled || !detail.storage || Boolean(uploading)}
                          onClick={() => {
                            replaceTarget.current = img.id;
                            fileInput.current?.click();
                          }}
                        >
                          Vervangen
                        </button>
                        <button type="button" className="btn btn-small" disabled={disabled} onClick={() => update({ images: content.images.filter((_, j) => j !== i) })}>
                          <Trash2 size={15} aria-hidden="true" />
                          Uit deze mail halen
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void addFiles(e.target.files)} />
            <div className="actions">
              {content.images.length > 0 && (
                <button type="button" className="btn btn-small" disabled={disabled || !detail.storage || Boolean(uploading)} onClick={() => fileInput.current?.click()}>
                  <ImagePlus size={15} aria-hidden="true" />
                  Foto toevoegen
                </button>
              )}
              <button type="button" className="btn btn-small btn-quiet" disabled={disabled || !detail.storage} onClick={() => void openLibrary()}>
                Eerder opgeladen foto kiezen
              </button>
            </div>
            {uploading && (
              <p className="muted small" role="status">
                {uploading}
              </p>
            )}
            {library && (
              <div className="library">
                <div className="panel-top">
                  <strong>Eerder opgeladen voor dit evenement</strong>
                  <button type="button" className="btn btn-small btn-quiet" onClick={() => setLibrary(null)}>
                    Sluiten
                  </button>
                </div>
                {library.length === 0 && <p className="muted small">Nog geen foto's opgeladen.</p>}
                <ul className="library-list">
                  {library.map((img) => {
                    const used = content.images.some((i) => i.id === img.id);
                    return (
                      <li key={img.id}>
                        <img src={img.src} alt="" width={img.width} height={img.height} loading="lazy" />
                        <span className="small">{img.name ?? `Foto ${img.id}`}</span>
                        <div className="actions">
                          <button
                            type="button"
                            className="btn btn-small"
                            disabled={disabled || used || content.images.length >= 6}
                            onClick={() => {
                              setImages((old) => ({ ...old, [img.id]: img }));
                              update({ images: [...content.images, { id: img.id, caption: "", alt: "" }] });
                            }}
                          >
                            {used ? "Staat in deze mail" : "Toevoegen"}
                          </button>
                          <ConfirmButton
                            label="Verwijderen"
                            question="Foto definitief verwijderen?"
                            yes="Ja, verwijderen"
                            danger
                            disabled={used}
                            onConfirm={async () => {
                              try {
                                await comm.deleteImage(img.id);
                                setLibrary((l) => l?.filter((x) => x.id !== img.id) ?? null);
                              } catch (e) {
                                setError(describeError(e));
                              }
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          <section className="panel">
            <h3>Tekst</h3>
            <Field label="Aanhef">
              <input type="text" value={content.greeting} maxLength={100} disabled={disabled} onChange={(e) => update({ greeting: e.target.value })} />
            </Field>
            <BlockList label="Tekstblok" addLabel="Tekstblok toevoegen" blocks={content.blocks} disabled={disabled} onChange={(blocks) => update({ blocks })} />
          </section>

          <section className="panel">
            <h3>Vooruitblik</h3>
            <p className="muted small">Een kader met een vette kop. Laat leeg om het weg te laten.</p>
            <Field label="Kop van de vooruitblik">
              <input type="text" value={content.outlook.title} maxLength={120} disabled={disabled} onChange={(e) => update({ outlook: { ...content.outlook, title: e.target.value } })} />
            </Field>
            <BlockList
              label="Vooruitblik, alinea"
              addLabel="Alinea toevoegen"
              blocks={content.outlook.blocks}
              disabled={disabled}
              onChange={(blocks) => update({ outlook: { ...content.outlook, blocks } })}
            />
          </section>

          <section className="panel">
            <h3>Knoppen en groet</h3>
            <label className="check">
              <input type="checkbox" checked={content.buttons.facebook} disabled={disabled} onChange={(e) => update({ buttons: { ...content.buttons, facebook: e.target.checked } })} />
              Knop "Volg ons op Facebook"
            </label>
            <label className="check">
              <input type="checkbox" checked={content.buttons.website} disabled={disabled} onChange={(e) => update({ buttons: { ...content.buttons, website: e.target.checked } })} />
              Knop "Bezoek onze website"
            </label>
            <BlockList label="Groet, regel" addLabel="Regel toevoegen" blocks={content.closing} disabled={disabled} onChange={(closing) => update({ closing })} />
            <div className="actions">
              <ConfirmButton
                label="Standaardtemplate herstellen"
                question="Alle tekst en foto's van deze mail vervangen door de standaardtekst?"
                yes="Ja, herstellen"
                danger
                disabled={disabled}
                icon={<RotateCcw size={15} aria-hidden="true" />}
                onConfirm={async () => {
                  if (!(await save())) return;
                  try {
                    apply(await comm.reset(id, version.current), true);
                    onChanged();
                  } catch (e) {
                    setError(describeError(e));
                  }
                }}
              />
            </div>
          </section>
        </div>

        <aside className="comm-preview" aria-label="Voorvertoning">
          <div className="preview-bar">
            <strong>Voorvertoning</strong>
            <div className="segmented" role="group" aria-label="Breedte van de voorvertoning">
              <button type="button" aria-pressed={width === "desktop"} onClick={() => setWidth("desktop")}>
                <Monitor size={15} aria-hidden="true" />
                Computer
              </button>
              <button type="button" aria-pressed={width === "smartphone"} onClick={() => setWidth("smartphone")}>
                <Smartphone size={15} aria-hidden="true" />
                Smartphone
              </button>
            </div>
          </div>
          <p className="muted small">
            Onderwerp: <strong>{content.subject || "(nog geen onderwerp)"}</strong>
            <br />
            Grootte: {megabytes(size)}
            {size > SIZE_LIMIT ? " — te groot om goed te keuren (hoogstens 5 MB)" : size > SIZE_TARGET ? " — groter dan aangeraden (1,5 MB)" : ""}
          </p>
          {detail.mail && detail.mail.senders.length > 1 && (
            <div className="segmented" role="group" aria-label="Voorbeeld als afzender">
              {detail.mail.senders.map((s, n) => (
                <button key={s.associationId ?? "centraal"} type="button" aria-pressed={sender === s} onClick={() => setSenderIndex(n)}>
                  {shortName(s.name)}
                </button>
              ))}
            </div>
          )}
          {sender && (
            <p className="muted small">
              Afzender: <strong>{sender.name}</strong> (eigen e-mailverbinding). Voorbeeld met fictieve gegevens; elke ontvanger krijgt
              zijn eigen gegevens.
            </p>
          )}
          <Preview html={preview.html} width={width} />
        </aside>
      </div>

      <SendPanel detail={detail} dirty={saveState !== "opgeslagen"} flush={save} onDetail={(d) => apply(d, false)} onChanged={onChanged} />

      {bigPreview && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Voorbeeld van de mail">
          <div className="overlay-box">
            <div className="preview-bar">
              <strong>Voorbeeld: {content.subject}</strong>
              <button type="button" className="btn btn-small" onClick={() => setBigPreview(false)}>
                <X size={15} aria-hidden="true" />
                Sluiten
              </button>
            </div>
            <div className="segmented" role="group" aria-label="Breedte van het voorbeeld">
              <button type="button" aria-pressed={width === "desktop"} onClick={() => setWidth("desktop")}>
                Computer
              </button>
              <button type="button" aria-pressed={width === "smartphone"} onClick={() => setWidth("smartphone")}>
                Smartphone
              </button>
            </div>
            <Preview html={preview.html} width={width} />
            <details>
              <summary>Tekstversie (voor mailprogramma's zonder opmaak)</summary>
              <pre className="text-version">{preview.text}</pre>
            </details>
          </div>
        </div>
      )}
    </div>
  );
}

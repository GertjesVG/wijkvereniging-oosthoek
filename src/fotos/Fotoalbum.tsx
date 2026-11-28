// Het publieke fotoalbum per evenementjaar (GET /api/media/fotos?jaar=…, server/media.ts): alleen gepubliceerde foto's
// van gepubliceerde albums. Galerij met miniaturen (lazy loading, beeldverhouding behouden), schermvullende weergave
// met vorige/volgende, pijltjestoetsen en swipen. Zonder foto's: de melding dat de herinneringen eraan komen.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft, Camera, ChevronLeft, ChevronRight, Sparkles, X } from "lucide-react";
import type { TextKey } from "../content/teksten";
import { fillYear } from "../evenement/fase";
import { useTexts } from "../teksten";
import type { PublicAlbum, PublicPhoto } from "./regels";
import "./fotos.css";

type AlbumState = { status: "loading" } | { status: "ready"; album: PublicAlbum };

const validAlbum = (body: unknown): body is PublicAlbum => {
  const b = body as PublicAlbum | null;
  return Boolean(b && Array.isArray(b.years) && Array.isArray(b.photos) && b.photos.every((p) => p.src.startsWith("/api/media/")));
};

async function fetchAlbum(year: number): Promise<PublicAlbum> {
  const empty: PublicAlbum = { years: [], year, cover: null, photos: [] };
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`/api/media/fotos?jaar=${year}`, { headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal });
    const body: unknown = response.ok ? await response.json() : null;
    return validAlbum(body) ? body : empty;
  } catch {
    return empty;
  } finally {
    window.clearTimeout(timer);
  }
}

export function Fotoalbum({ year }: { year: number }) {
  const [chosen, setChosen] = useState(year);
  const [state, setState] = useState<AlbumState>({ status: "loading" });
  const [open, setOpen] = useState<number | null>(null);
  const texts = useTexts();
  const t = (key: TextKey) => fillYear(texts(key), chosen);

  useEffect(() => setChosen(year), [year]);
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    setOpen(null);
    void fetchAlbum(chosen).then((album) => live && setState({ status: "ready", album }));
    return () => {
      live = false;
    };
  }, [chosen]);

  const album = state.status === "ready" ? state.album : null;
  const photos = album?.photos ?? [];
  const years = [...new Set([year, ...(album?.years ?? [])])].sort((a, b) => b - a);

  return (
    <div className="container album">
      <header className="album-heading">
        <p className="eyebrow">
          <Sparkles size={15} aria-hidden="true" />
          {t("sint.fotos.boventitel")}
        </p>
        <h1>{t("sint.fotos.titel")}</h1>
        <p className="page-lead">{t("sint.fotos.intro")}</p>
        {years.length > 1 && (
          <div className="album-years" role="group" aria-label="Kies een evenementjaar">
            {years.map((y) => (
              <button key={y} type="button" className={y === chosen ? "is-active" : undefined} aria-pressed={y === chosen} onClick={() => setChosen(y)}>
                {y}
              </button>
            ))}
          </div>
        )}
      </header>
      {state.status === "loading" ? (
        <div className="album-loading" aria-busy="true" aria-label="Foto's laden" />
      ) : photos.length ? (
        <ul className="album-grid" aria-label={`Foto's van ${chosen}`}>
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <button type="button" className="album-thumb" onClick={() => setOpen(index)} aria-label={`Foto ${index + 1} van ${photos.length} groot bekijken${photo.caption ? `: ${photo.caption}` : ""}`}>
                <img src={photo.thumb} alt={photo.caption ?? ""} width={photo.thumbWidth} height={photo.thumbHeight} loading="lazy" decoding="async" />
              </button>
              {photo.caption && <p className="album-caption">{photo.caption}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <section className="album-empty" aria-live="polite">
          <span className="album-empty-icon" aria-hidden="true">
            <Camera size={34} strokeWidth={1.5} />
          </span>
          <h2>{t("sint.fotos.leeg-titel")}</h2>
          <p>{t("sint.fotos.leeg-tekst")}</p>
        </section>
      )}
      <p className="album-back">
        <a className="button button-outline" href="#/bedankt">
          <ArrowLeft size={18} aria-hidden="true" />
          Terug naar de bedankpagina
        </a>
      </p>
      {open !== null && photos[open] && <Lightbox photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Lightbox({
  photos,
  index,
  onIndex,
  onClose,
}: {
  photos: PublicPhoto[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const photo = photos[index];
  const closeButton = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const go = useCallback((step: number) => onIndex((index + step + photos.length) % photos.length), [index, onIndex, photos.length]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [go, onClose]);
  // De buren alvast laden, zodat vorige/volgende meteen scherp is.
  useEffect(() => {
    for (const step of [1, -1]) {
      const next = photos[(index + step + photos.length) % photos.length];
      if (next) new Image().src = next.src;
    }
  }, [index, photos]);

  const down = (e: ReactPointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY };
  };
  const up = (e: ReactPointerEvent) => {
    const from = start.current;
    start.current = null;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  };

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`Foto ${index + 1} van ${photos.length}`}>
      <div className="lightbox-bar">
        <span className="lightbox-count">
          {index + 1} / {photos.length}
        </span>
        <button ref={closeButton} type="button" className="lightbox-button" onClick={onClose} aria-label="Sluiten">
          <X size={24} aria-hidden="true" />
        </button>
      </div>
      <figure className="lightbox-figure" onPointerDown={down} onPointerUp={up} onPointerCancel={() => (start.current = null)}>
        <img key={photo.id} src={photo.src} alt={photo.caption ?? `Foto ${index + 1}`} width={photo.width} height={photo.height} draggable={false} />
        {photo.caption && <figcaption>{photo.caption}</figcaption>}
      </figure>
      {photos.length > 1 && (
        <>
          <button type="button" className="lightbox-button lightbox-prev" onClick={() => go(-1)} aria-label="Vorige foto">
            <ChevronLeft size={30} aria-hidden="true" />
          </button>
          <button type="button" className="lightbox-button lightbox-next" onClick={() => go(1)} aria-label="Volgende foto">
            <ChevronRight size={30} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}

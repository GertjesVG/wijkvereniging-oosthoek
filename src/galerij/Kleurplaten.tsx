// De publieke kleurplatengalerij "Onze kleine kunstenaars!" (GET /api/galerij?jaar=…, server/galerij.ts): alleen
// openbare kunstwerkjes van gepubliceerde evenementjaren, in de volgorde uit het beheer (geen rangschikking of oordeel).
// Elke tekening in een eigen kader en in haar eigen beeldverhouding: nooit bijgesneden of vervormd. Miniaturen met lazy
// loading; schermvullende weergave met vorige/volgende, pijltjestoetsen en swipen.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Palette, Sparkles, X } from "lucide-react";
import type { TextKey } from "../content/teksten";
import { fillYear } from "../evenement/fase";
import { useTexts } from "../teksten";
import type { PublicArtwork, PublicGallery } from "./regels";
import "./galerij.css";

const validGallery = (body: unknown): body is PublicGallery => {
  const b = body as PublicGallery | null;
  return Boolean(
    b && Array.isArray(b.years) && Array.isArray(b.items) &&
      b.items.every((p) => typeof p.src === "string" && p.src.startsWith("/api/galerij/") && p.thumb.startsWith("/api/galerij/")),
  );
};

export async function fetchGallery(year: number | null): Promise<PublicGallery> {
  const empty: PublicGallery = { years: [], year, count: 0, items: [] };
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`/api/galerij${year ? `?jaar=${year}` : ""}`, { headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal });
    const body: unknown = response.ok ? await response.json() : null;
    return validGallery(body) ? body : empty;
  } catch {
    return empty;
  } finally {
    window.clearTimeout(timer);
  }
}

// Voor de uitnodiging op de bedankpagina: null zolang het antwoord er niet is.
export function useGallery(year: number | null) {
  const [gallery, setGallery] = useState<PublicGallery | null>(null);
  useEffect(() => {
    let live = true;
    setGallery(null);
    void fetchGallery(year).then((g) => live && setGallery(g));
    return () => {
      live = false;
    };
  }, [year]);
  return gallery;
}

export function Kleurplaten({ year }: { year: number }) {
  const [chosen, setChosen] = useState(year);
  const gallery = useGallery(chosen);
  const [open, setOpen] = useState<number | null>(null);
  const texts = useTexts();
  const shown = gallery?.year ?? chosen;
  const t = (key: TextKey) => fillYear(texts(key), shown);

  useEffect(() => setChosen(year), [year]);
  useEffect(() => setOpen(null), [chosen]);

  const items = gallery?.items ?? [];
  const years = gallery?.years ?? [];
  const label = (n: number) => (n === 1 ? "1 kunstwerkje" : `${n.toLocaleString("nl-BE")} kunstwerkjes`);

  return (
    <div className="gallery">
      <header className="gallery-hero">
        <div className="container gallery-hero-inner">
          <p className="eyebrow gallery-eyebrow">
            <Sparkles size={15} aria-hidden="true" />
            KLEURPLATEN {shown}
          </p>
          <h1>{t("sint.galerij.titel")}</h1>
          <p className="gallery-subtitle">{t("sint.galerij.subtitel")}</p>
          <div className="gallery-intro">
            <p>{t("sint.galerij.alinea1")}</p>
            <p>{t("sint.galerij.alinea2")}</p>
            <p>{t("sint.galerij.alinea3")}</p>
            <p className="gallery-cheer">{t("sint.galerij.proficiat")}</p>
            <p>{t("sint.galerij.trots")}</p>
          </div>
          <div className="gallery-meta">
            {gallery && items.length > 0 && (
              <span className="gallery-count" aria-live="polite">
                <Palette size={17} aria-hidden="true" /> {label(gallery.count)}
              </span>
            )}
            {years.length > 1 && (
              <div className="gallery-years" role="group" aria-label="Kies een evenementjaar">
                {years.map((y) => (
                  <button key={y} type="button" className={y === shown ? "is-active" : undefined} aria-pressed={y === shown} onClick={() => setChosen(y)}>
                    {y}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="container">
        {!gallery ? (
          <div className="gallery-loading" aria-busy="true" aria-label="Kunstwerkjes laden" />
        ) : items.length ? (
          <ul className="gallery-grid" aria-label={`Kunstwerkjes van ${shown}`}>
            {items.map((item, index) => (
              <li key={item.id}>
                <button type="button" className="gallery-frame" onClick={() => setOpen(index)} aria-label={`Kunstwerkje ${index + 1} van ${items.length} groot bekijken`}>
                  <span className="gallery-mat">
                    <img src={item.thumb} alt={`Ingekleurde kleurplaat ${index + 1}`} width={item.thumbWidth} height={item.thumbHeight} loading="lazy" decoding="async" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <section className="gallery-empty" aria-live="polite">
            <span className="gallery-empty-icon" aria-hidden="true">
              <Palette size={34} strokeWidth={1.5} />
            </span>
            <h2>{t("sint.galerij.leeg-titel")}</h2>
            <p>{t("sint.galerij.leeg-tekst")}</p>
          </section>
        )}
        <p className="gallery-back">
          <a className="button button-outline" href="#/bedankt">
            <ArrowLeft size={18} aria-hidden="true" />
            Terug naar de bedankpagina
          </a>
        </p>
      </div>
      {open !== null && items[open] && <Lightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Lightbox({ items, index, onIndex, onClose }: { items: PublicArtwork[]; index: number; onIndex: (index: number) => void; onClose: () => void }) {
  const item = items[index];
  const closeButton = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const go = useCallback((step: number) => onIndex((index + step + items.length) % items.length), [index, onIndex, items.length]);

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
      const next = items[(index + step + items.length) % items.length];
      if (next && items.length > 1) new Image().src = next.src;
    }
  }, [index, items]);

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
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`Kunstwerkje ${index + 1} van ${items.length}`}>
      <div className="lightbox-bar">
        <span className="lightbox-count">
          {index + 1} / {items.length}
        </span>
        <button ref={closeButton} type="button" className="lightbox-button" onClick={onClose} aria-label="Sluiten">
          <X size={24} aria-hidden="true" />
        </button>
      </div>
      <figure className="lightbox-figure" onPointerDown={down} onPointerUp={up} onPointerCancel={() => (start.current = null)}>
        <img key={item.id} src={item.src} alt={`Ingekleurde kleurplaat ${index + 1}`} width={item.width} height={item.height} draggable={false} />
      </figure>
      {items.length > 1 && (
        <>
          <button type="button" className="lightbox-button lightbox-prev" onClick={() => go(-1)} aria-label="Vorige kleurplaat">
            <ChevronLeft size={30} aria-hidden="true" />
          </button>
          <button type="button" className="lightbox-button lightbox-next" onClick={() => go(1)} aria-label="Volgende kleurplaat">
            <ChevronRight size={30} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}

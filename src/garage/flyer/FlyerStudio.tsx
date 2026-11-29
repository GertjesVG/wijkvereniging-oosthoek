// Voorvertoning en downloads van de flyer en kaarten Garageverkoop. Gebruikt door de generator in het beheer
// (FlyerGenerator.tsx) en door de wijkwebsite (downloadbare flyer). Alles gebeurt in de browser, uit de openbare dataset.
import { useEffect, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Map as MapIcon, RefreshCw } from "lucide-react";
import { compose, download, renderPage, type Composition, type Download as DownloadKind } from "./maak";
import type { PublicDataset } from "./gegevens";
import "./flyer.css";

const PREVIEW_PX_PER_PT = 1.15;

const BUTTONS: { kind: DownloadKind; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: "pdf-a4", label: "PDF A4", hint: "Voorkant, adressenlijst en detailkaarten", icon: FileText },
  { kind: "pdf-a3", label: "PDF A3", hint: "Hetzelfde op affichegrootte", icon: FileText },
  { kind: "pdf-dubbel", label: "Dubbelzijdige PDF", hint: "Kaart vooraan, adressenlijst achteraan", icon: FileText },
  { kind: "png", label: "PNG hoge resolutie", hint: "De voorkant als afbeelding, ook om te delen", icon: ImageIcon },
  { kind: "lijst", label: "Adressenlijst", hint: "Alleen de lijst met nummers (PDF)", icon: FileText },
  { kind: "detail", label: "Detailkaarten per wijk", hint: "Een PNG per wijk", icon: MapIcon },
];

export default function FlyerStudio({
  dataset,
  mode,
  onRefresh,
}: {
  dataset: PublicDataset;
  mode: "beheer" | "publiek";
  onRefresh?: () => void;
}) {
  // Op de wijkwebsite laadt de kaartachtergrond (OpenStreetMap) pas na een klik; in het beheer meteen.
  const [started, setStarted] = useState(mode === "beheer");
  const [tiles, setTiles] = useState(true);
  const [comp, setComp] = useState<Composition | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<DownloadKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [composing, setComposing] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const input = { event: dataset.event, locations: dataset.locations };

  useEffect(() => {
    if (!started) return;
    let current = true;
    setComposing(true);
    setError(null);
    compose({ event: dataset.event, locations: dataset.locations }, { size: "A4", pxPerPt: PREVIEW_PX_PER_PT, tiles })
      .then((result) => {
        if (!current) return;
        setComp(result);
        setWarnings(result.warnings);
        setPage(0);
      })
      .catch(() => current && setError("De voorvertoning kon niet gemaakt worden. Probeer het opnieuw."))
      .finally(() => current && setComposing(false));
    return () => {
      current = false;
    };
  }, [started, tiles, dataset]);

  const pages = comp ? [comp.front, ...comp.lists, ...comp.details] : [];
  useEffect(() => {
    const box = canvas.current;
    if (!box || !comp) return;
    const target = pages[Math.min(page, pages.length - 1)];
    const drawn = renderPage(target, PREVIEW_PX_PER_PT);
    drawn.setAttribute("role", "img");
    drawn.setAttribute("aria-label", `Voorvertoning: ${target.label}`);
    box.replaceChildren(drawn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comp, page]);

  async function run(kind: DownloadKind) {
    setBusy(kind);
    setError(null);
    try {
      setWarnings(await download(input, kind, tiles));
    } catch {
      setError("Het bestand kon niet gemaakt worden. Probeer het opnieuw.");
    } finally {
      setBusy(null);
    }
  }

  const empty = dataset.locations.length === 0;
  return (
    <div className="flyer-studio">
      {!dataset.published && mode === "beheer" && (
        <p className="flyer-note flyer-note-warn" role="status">
          <strong>Nog niet gepubliceerd.</strong> Dit is wat de openbare kaart zou tonen zodra ze gepubliceerd is. Publiceer de kaart in het beheer vóór je de flyer
          deelt, anders klopt de QR-code nog niet met wat bezoekers zien.
        </p>
      )}
      {empty && (
        <p className="flyer-note" role="status">
          Er zijn nog geen verkooplocaties die op de openbare kaart komen: goedgekeurde of bevestigde inschrijvingen met toestemming om het adres te tonen. De flyer
          heeft dan een lege kaart en lijst.
        </p>
      )}
      <div className="flyer-meta">
        <span>
          <strong>{dataset.locations.length}</strong> {dataset.locations.length === 1 ? "verkooplocatie" : "verkooplocaties"}
        </span>
        <span>
          {dataset.event.associations.length} {dataset.event.associations.length === 1 ? "wijk" : "wijken"}
        </span>
        {mode === "beheer" && onRefresh && (
          <button type="button" className="flyer-btn flyer-btn-quiet" onClick={onRefresh}>
            <RefreshCw size={16} aria-hidden="true" /> Gegevens vernieuwen
          </button>
        )}
      </div>

      {!started ? (
        <div className="flyer-start">
          <p>
            De flyer bevat een kaart van OpenStreetMap. Die laadt pas na je klik en OpenStreetMap ontvangt dan technische gegevens, zoals je IP-adres. Meer lees je in
            onze <a href="#/privacy?website">privacyverklaring</a>. De flyer bevat alleen de openbare adressen, nooit namen, e-mailadressen of telefoonnummers.
          </p>
          <button type="button" className="flyer-btn flyer-btn-primary" onClick={() => setStarted(true)}>
            <MapIcon size={17} aria-hidden="true" /> Flyer en kaart maken
          </button>
        </div>
      ) : (
        <>
          <label className="flyer-check">
            <input type="checkbox" checked={tiles} onChange={(e) => setTiles(e.target.checked)} />
            Kaartachtergrond van OpenStreetMap gebruiken (zonder: alleen nummers en lijst)
          </label>
          {pages.length > 1 && (
            <div className="flyer-tabs" role="tablist" aria-label="Pagina's van de flyer">
              {pages.map((p, i) => (
                <button type="button" role="tab" aria-selected={i === page} className={i === page ? "is-active" : undefined} key={p.id} onClick={() => setPage(i)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
          <div className="flyer-preview" aria-busy={composing}>
            {composing && <p className="flyer-loading">De voorvertoning wordt gemaakt…</p>}
            <div ref={canvas} className={composing ? "flyer-canvas is-busy" : "flyer-canvas"} />
          </div>
          {comp && (
            <p className="flyer-version">
              Gemaakt {comp.model.generated} · versie {comp.model.version} · kaart © OpenStreetMap-bijdragers (ODbL)
            </p>
          )}
          <div className="flyer-downloads">
            <h3>Downloaden</h3>
            <div className="flyer-grid">
              {BUTTONS.map(({ kind, label, hint, icon: Icon }) => (
                <button type="button" className="flyer-btn" key={kind} disabled={busy !== null || composing} aria-busy={busy === kind} onClick={() => run(kind)}>
                  {busy === kind ? <RefreshCw size={17} aria-hidden="true" /> : <Icon size={17} aria-hidden="true" />}
                  <span>
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </span>
                  <Download size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
            <p className="flyer-hint">
              Een afgedrukte, uitgedeelde of gedeelde flyer kan achteraf niet meer ingetrokken worden. Maak ze dus pas als de lijst klopt.
            </p>
          </div>
        </>
      )}
      {warnings.map((w) => (
        <p className="flyer-note flyer-note-warn" role="status" key={w}>
          {w}
        </p>
      ))}
      {error && (
        <p className="flyer-note flyer-note-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

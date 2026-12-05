// Voorvertoning en downloads van de flyer en kaarten Garageverkoop. Gebruikt door de generator in het beheer
// (FlyerGenerator.tsx) en door de wijkwebsite (downloadbare flyer). Alles gebeurt in de browser, uit de openbare dataset.
import { useEffect, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Map as MapIcon, QrCode, RefreshCw } from "lucide-react";
import {
  allowedDownloads,
  allowedRegistrationDownloads,
  compose,
  composeRegistration,
  download,
  downloadRegistrationFlyer,
  downloadRegistrationQr,
  renderPage,
  type Composition,
  type Download as DownloadKind,
  type RegistrationComposition,
  type RegistrationDownload,
} from "./maak";
import { DRAFT_TEXT, REGISTRATION_QR_URL, REGISTRATION_URL, type PublicDataset } from "./gegevens";
import "./flyer.css";

const PREVIEW_PX_PER_PT = 1.15;
const SOCIAL_PREVIEW_PX_PER_PT = 1;

const BUTTONS: { kind: DownloadKind; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: "pdf-a4", label: "PDF A4", hint: "Voorkant, adressenlijst en detailkaarten", icon: FileText },
  { kind: "pdf-a3", label: "PDF A3", hint: "Hetzelfde op affichegrootte", icon: FileText },
  { kind: "pdf-dubbel", label: "Dubbelzijdige PDF", hint: "Kaart vooraan, adressenlijst achteraan", icon: FileText },
  { kind: "png", label: "PNG hoge resolutie", hint: "De voorkant als afbeelding, ook om te delen", icon: ImageIcon },
  { kind: "lijst", label: "Adressenlijst", hint: "Alleen de lijst met nummers (PDF)", icon: FileText },
  { kind: "detail", label: "Detailkaarten per wijk", hint: "Een PNG per wijk", icon: MapIcon },
];

const REGISTRATION_BUTTONS: { kind: RegistrationDownload; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: "inschrijving-a4", label: "PDF A4", hint: "Inschrijvingsflyer om te drukken", icon: FileText },
  { kind: "inschrijving-a3", label: "PDF A3", hint: "Hetzelfde op affichegrootte", icon: FileText },
  { kind: "inschrijving-png", label: "PNG hoge resolutie", hint: "De A4-flyer als afbeelding (mail, WhatsApp)", icon: ImageIcon },
  { kind: "inschrijving-social", label: "Sociale media (PNG)", hint: "1080 × 1350 pixels, staand: Facebook, Instagram", icon: ImageIcon },
];

// Twee soorten flyer uit dezelfde generator (besluit Gert 05-12-2026): de bezoekersflyer (kaart, adressen en nummers; QR
// naar de kaart) en, alleen in het beheer, de inschrijvingsflyer (QR rechtstreeks naar het inschrijfformulier).
type FlyerKind = "bezoekers" | "inschrijving";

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
  const socialCanvas = useRef<HTMLDivElement>(null);
  const input = { event: dataset.event, locations: dataset.locations };
  const [kind, setKind] = useState<FlyerKind>("bezoekers");
  const [reg, setReg] = useState<RegistrationComposition | null>(null);
  const registration = mode === "beheer" && kind === "inschrijving";

  useEffect(() => {
    if (!registration) return;
    let current = true;
    setError(null);
    composeRegistration({ event: dataset.event, locations: [] })
      .then((result) => current && setReg(result))
      .catch(() => current && setError("De voorvertoning kon niet gemaakt worden. Probeer het opnieuw."));
    return () => {
      current = false;
    };
  }, [registration, dataset]);

  useEffect(() => {
    const box = canvas.current;
    const socialBox = socialCanvas.current;
    if (!box || !socialBox || !registration || !reg) return;
    const drawn = renderPage(reg.page, PREVIEW_PX_PER_PT);
    drawn.setAttribute("role", "img");
    drawn.setAttribute("aria-label", "Voorvertoning: inschrijvingsflyer A4");
    box.replaceChildren(drawn);
    const social = renderPage(reg.social, SOCIAL_PREVIEW_PX_PER_PT);
    social.setAttribute("role", "img");
    social.setAttribute("aria-label", "Voorvertoning: beeld voor sociale media");
    socialBox.replaceChildren(social);
  }, [registration, reg]);

  async function runRegistration(which: RegistrationDownload) {
    setError(null);
    try {
      await downloadRegistrationFlyer({ event: dataset.event, locations: [] }, which);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Het bestand kon niet gemaakt worden. Probeer het opnieuw.");
    }
  }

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
    if (!box || !comp || registration) return;
    const target = pages[Math.min(page, pages.length - 1)];
    const drawn = renderPage(target, PREVIEW_PX_PER_PT);
    drawn.setAttribute("role", "img");
    drawn.setAttribute("aria-label", `Voorvertoning: ${target.label}`);
    box.replaceChildren(drawn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comp, page, registration]);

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
  const draft = dataset.event.draft === true;
  const allowed = allowedDownloads({ draft });
  async function qr(kind: "png" | "svg") {
    setError(null);
    try {
      await downloadRegistrationQr(kind);
    } catch {
      setError("De QR-code kon niet gemaakt worden. Probeer het opnieuw.");
    }
  }
  const kindSwitch = mode === "beheer" && (
    <div className="flyer-tabs" role="tablist" aria-label="Soort flyer">
      <button type="button" role="tab" aria-selected={kind === "bezoekers"} className={kind === "bezoekers" ? "is-active" : undefined} onClick={() => setKind("bezoekers")}>
        Bezoekersflyer (kaart en adressen)
      </button>
      <button type="button" role="tab" aria-selected={kind === "inschrijving"} className={kind === "inschrijving" ? "is-active" : undefined} onClick={() => setKind("inschrijving")}>
        Inschrijvingsflyer (QR naar het formulier)
      </button>
    </div>
  );

  if (registration) {
    const allowedReg = allowedRegistrationDownloads({ draft, registrationEnded: dataset.event.registrationEnded === true });
    return (
      <div className="flyer-studio">
        {kindSwitch}
        <p className="flyer-hint">
          Voor wie wil verkopen: de QR-code leidt rechtstreeks naar het inschrijfformulier (<code>{REGISTRATION_QR_URL}</code>). Met de logo's van de wijken, de datum
          en de uren uit de instellingen, de regels in het kort en de contactgegevens van de wijken. Een A4-flyer om te drukken en een beeld voor sociale media. Geen
          kaart en geen adressen.
        </p>
        {dataset.event.registrationEnded === true && (
          <p className="flyer-note flyer-note-warn" role="status">
            <strong>Het inschrijven is voorbij.</strong> Een inschrijvingsflyer heeft geen zin meer; gebruik de bezoekersflyer (die heeft geen inschrijf-QR).
          </p>
        )}
        {draft && dataset.event.registrationEnded !== true && (
          <p className="flyer-note flyer-note-error" role="status">
            <strong>{DRAFT_TEXT}.</strong> Zolang de datum niet bevestigd is, kan je alleen een ontwerp-pdf (A4) en een ontwerpbeeld voor sociale media bewaren, met de rode
            ontwerpvermelding: om voor te leggen, niet om te drukken of te verspreiden.
          </p>
        )}
        <div className="flyer-previews">
          <figure className="flyer-preview" aria-busy={!reg}>
            <figcaption>A4-flyer</figcaption>
            {!reg && <p className="flyer-loading">De voorvertoning wordt gemaakt…</p>}
            <div ref={canvas} className={reg ? "flyer-canvas" : "flyer-canvas is-busy"} />
          </figure>
          <figure className="flyer-preview" aria-busy={!reg}>
            <figcaption>Sociale media (1080 × 1350)</figcaption>
            <div ref={socialCanvas} className={reg ? "flyer-canvas" : "flyer-canvas is-busy"} />
          </figure>
        </div>
        {reg && <p className="flyer-version">Gemaakt {reg.model.generated} · inschrijvingsflyer</p>}
        <div className="flyer-downloads">
          <h3>Downloaden</h3>
          <div className="flyer-grid">
            {REGISTRATION_BUTTONS.map(({ kind: which, label, hint, icon: Icon }) => (
              <button
                type="button"
                className="flyer-btn"
                key={which}
                disabled={!reg || !allowedReg.includes(which)}
                title={allowedReg.includes(which) ? undefined : dataset.event.registrationEnded ? "Het inschrijven is voorbij" : "Pas mogelijk als de datum bevestigd is"}
                onClick={() => void runRegistration(which)}
              >
                <Icon size={17} aria-hidden="true" />
                <span>
                  <strong>{draft && which === "inschrijving-a4" ? "Ontwerp-PDF A4" : draft && which === "inschrijving-social" ? "Ontwerpbeeld sociale media" : label}</strong>
                  <small>{draft && (which === "inschrijving-a4" || which === "inschrijving-social") ? "Met ontwerpvermelding, om voor te leggen" : hint}</small>
                </span>
                <Download size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        {error && (
          <p className="flyer-note flyer-note-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flyer-studio">
      {kindSwitch}
      {draft && (
        <p className="flyer-note flyer-note-error" role="status">
          <strong>{DRAFT_TEXT}.</strong> De datum is nog niet bevestigd of het jaar is nog niet gepland. Je ziet een ontwerp met een rode vermelding op elke pagina;
          drukklare bestanden (A3, dubbelzijdig, PNG, adressenlijst, detailkaarten) kunnen pas na bevestiging van de datum. Een ontwerp-pdf (A4) kan je wel bewaren om voor te leggen.
        </p>
      )}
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
                <button
                  type="button"
                  className="flyer-btn"
                  key={kind}
                  disabled={busy !== null || composing || !allowed.includes(kind)}
                  aria-busy={busy === kind}
                  title={allowed.includes(kind) ? undefined : "Pas mogelijk als de datum bevestigd is"}
                  onClick={() => run(kind)}
                >
                  {busy === kind ? <RefreshCw size={17} aria-hidden="true" /> : <Icon size={17} aria-hidden="true" />}
                  <span>
                    <strong>{draft && kind === "pdf-a4" ? "Ontwerp-PDF A4" : label}</strong>
                    <small>{draft && kind === "pdf-a4" ? "Met ontwerpvermelding, niet drukklaar" : hint}</small>
                  </span>
                  <Download size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
            {mode === "beheer" && (
              <div className="flyer-qr">
                <h3>QR-code voor inschrijven</h3>
                <p className="flyer-hint">
                  Verwijst naar <code>{REGISTRATION_QR_URL}</code>: die link leidt altijd naar de inschrijfpagina van het actuele jaar, ook voor een code die nu al gedrukt wordt.
                  Gebruik de SVG voor drukwerk en de PNG voor mail of een tekstverwerker.
                </p>
                <p className="flyer-hint">
                  Link om te delen (website, mail of Facebook van je wijk): <code>{REGISTRATION_URL}</code>. Ook die blijft altijd geldig.
                </p>
                <div className="flyer-grid">
                  <button type="button" className="flyer-btn" onClick={() => void qr("svg")}>
                    <QrCode size={17} aria-hidden="true" />
                    <span>
                      <strong>QR-code (SVG)</strong>
                      <small>Vector, scherp op elke grootte</small>
                    </span>
                    <Download size={15} aria-hidden="true" />
                  </button>
                  <button type="button" className="flyer-btn" onClick={() => void qr("png")}>
                    <QrCode size={17} aria-hidden="true" />
                    <span>
                      <strong>QR-code (PNG)</strong>
                      <small>1200 × 1200 pixels</small>
                    </span>
                    <Download size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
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

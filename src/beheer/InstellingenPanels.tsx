// Kleine onderdelen van Sinterklaasbeheer: Bedankpagina, Privacy, Opslaggebruik en Technische verbindingsstatus.
import { lazy, Suspense, useEffect, useState } from "react";
import { CheckCircle2, Eye, PenLine, XCircle } from "lucide-react";
import { jsonRequest } from "./media/mediaClient";
import { describeError } from "./client";
import { ErrorNote, formatDateTime } from "./ui";

const MediaPanel = lazy(() => import("./media/MediaPanel"));

type StorageGroup = { key: string; label: string; files: number | null; bytes: number | null };
type StorageAnswer = {
  kv: boolean;
  limit: number;
  total: number;
  groups: StorageGroup[];
  gallery: { year: number; artworks: number; sources: number; sourceBytes: number; publicBytes: number }[];
};
type ConnectionAnswer = {
  database: boolean;
  migrations: { name: string; applied: boolean }[] | null;
  storage: boolean;
  mailScript: { configured: boolean; lastContact: string | null };
  gpsDevice: boolean;
  turnstile: boolean;
};

const status = <T,>(key: string) => jsonRequest<T>("/api/beheer/status", "GET", `/${key}`);
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("nl-BE", { maximumFractionDigits: 1 })} MB`;

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load().then(setData, (e) => setError(describeError(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error };
}

// Schatting voor de galerij als er nog niets is opgeladen: een scan van 300 dpi in JPEG of pdf ±3 MB, de openbare
// versie (2000 px WebP) ±0,4 MB en de miniatuur ±0,04 MB. Met echte uploads rekent het scherm met het gemeten gemiddelde.
const ASSUMED = { source: 3 * 1024 * 1024, public: 0.44 * 1024 * 1024 };
const PER_YEAR = 150;

export function OpslagPanel() {
  const { data, error } = useLoad(() => status<StorageAnswer>("opslag"));
  if (!data)
    return (
      <section className="panel">
        <h2>Opslaggebruik</h2>
        {error ? <ErrorNote>{error}</ErrorNote> : <p className="muted">Laden…</p>}
      </section>
    );
  const share = data.total / data.limit;
  const artworks = data.gallery.reduce((n, g) => n + g.artworks, 0);
  const sources = data.gallery.reduce((n, g) => n + g.sources, 0);
  const avgSource = sources ? data.gallery.reduce((n, g) => n + g.sourceBytes, 0) / sources : ASSUMED.source;
  const avgPublic = artworks ? data.gallery.reduce((n, g) => n + g.publicBytes, 0) / artworks : ASSUMED.public;
  const measured = artworks > 0;
  const others = data.groups.filter((g) => !g.key.startsWith("galerij")).reduce((n, g) => n + (g.bytes ?? 0), 0);
  const projection = [1, 3, 5].map((years) => ({
    years,
    withScans: others + years * PER_YEAR * (avgSource + avgPublic),
    archived: others + years * PER_YEAR * avgPublic + PER_YEAR * avgSource,
  }));
  return (
    <section className="panel" aria-labelledby="opslag-title">
      <h2 id="opslag-title">Opslaggebruik</h2>
      <p className="muted small">
        Kleurplaten, afbeeldingen en scans staan in Cloudflare Workers KV: gratis tot 1 GB. Daarboven lukt een nieuwe upload niet meer (er
        worden geen kosten aangerekend). {data.kv ? "" : "De opslag is nog niet gekoppeld: er staat nog niets online."}
      </p>
      <div className="storage-meter" role="img" aria-label={`${Math.round(share * 100)} procent van 1 GB gebruikt`}>
        <span style={{ width: `${Math.min(100, share * 100)}%` }} className={share > 0.8 ? "is-bad" : share > 0.6 ? "is-warn" : undefined} />
      </div>
      <p>
        <strong>{mb(data.total)}</strong> van 1.024 MB gebruikt ({(share * 100).toLocaleString("nl-BE", { maximumFractionDigits: 1 })} %).
      </p>
      {share > 0.6 && (
        <p className="note note-warn">
          De opslag raakt vol. Download de oorspronkelijke scans van een vorig jaar (Kleurplatengalerij › Alle scans downloaden) en haal ze
          daarna uit de online opslag.
        </p>
      )}
      <div className="table-wrap">
        <table className="history">
          <thead>
            <tr>
              <th>Soort</th>
              <th>Bestanden</th>
              <th>Grootte</th>
            </tr>
          </thead>
          <tbody>
            {data.groups.map((g) => (
              <tr key={g.key}>
                <td>{g.label}</td>
                <td>{g.files ?? "–"}</td>
                <td>{g.bytes === null ? "nog niet ingesteld" : mb(g.bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Verwachting voor de kleurplatengalerij ({PER_YEAR} kleurplaten per jaar)</h3>
      <p className="muted small">
        {measured
          ? `Gemeten gemiddelde: scan ${mb(avgSource)}, openbare versie en miniatuur samen ${mb(avgPublic)}.`
          : `Nog niets opgeladen; schatting: scan ${mb(avgSource)} (300 dpi), openbare versie en miniatuur samen ${mb(avgPublic)}.`}
      </p>
      <div className="table-wrap">
        <table className="history">
          <thead>
            <tr>
              <th>Na</th>
              <th>Alle scans online</th>
              <th>Scans van vorige jaren gearchiveerd</th>
            </tr>
          </thead>
          <tbody>
            {projection.map((p) => (
              <tr key={p.years}>
                <td>{p.years === 1 ? "1 jaar" : `${p.years} jaar`}</td>
                <td className={p.withScans > data.limit ? "bad" : undefined}>
                  {mb(p.withScans)} {p.withScans > data.limit ? "· te veel" : ""}
                </td>
                <td>{mb(p.archived)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className={`check ${ok ? "is-ok" : "is-bad"}`}>
      {ok ? <CheckCircle2 size={17} aria-hidden="true" /> : <XCircle size={17} aria-hidden="true" />}
      <span>
        <strong>{label}</strong>
        {detail && <small className="muted"> · {detail}</small>}
      </span>
    </li>
  );
}

export function VerbindingPanel() {
  const { data, error } = useLoad(() => status<ConnectionAnswer>("verbinding"));
  if (!data)
    return (
      <section className="panel">
        <h2>Technische verbindingsstatus</h2>
        {error ? <ErrorNote>{error}</ErrorNote> : <p className="muted">Laden…</p>}
      </section>
    );
  const contact = data.mailScript.lastContact;
  const recent = contact ? Date.now() - Date.parse(contact) < 20 * 60_000 : false;
  return (
    <section className="panel" aria-labelledby="verbinding-title">
      <h2 id="verbinding-title">Technische verbindingsstatus</h2>
      <p className="muted small">Alleen ja of nee: geheimen en wachtwoorden worden hier nooit getoond.</p>
      <ul className="checks">
        <Check ok={data.database} label="Database" detail={data.database ? "bereikbaar" : "niet bereikbaar"} />
        <Check ok={data.storage} label="Bestandsopslag (Workers KV)" detail={data.storage ? "gekoppeld" : "nog niet aangemaakt of gekoppeld"} />
        <Check
          ok={data.mailScript.configured && recent}
          label="Mailscript (Google Apps Script)"
          detail={
            !data.mailScript.configured
              ? "geheim niet ingesteld"
              : contact
                ? `laatste contact ${formatDateTime(contact)}${recent ? "" : " (langer dan 20 minuten geleden)"}`
                : "nog geen contact met het nieuwe script"
          }
        />
        <Check ok={data.gpsDevice} label="GPS-telefoon" detail={data.gpsDevice ? "ingesteld" : "niet ingesteld"} />
        <Check ok={data.turnstile} label="Beveiliging inschrijfformulier (Turnstile)" detail={data.turnstile ? "ingesteld" : "niet ingesteld"} />
      </ul>
      {data.migrations && (
        <>
          <h3>Database-uitbreidingen</h3>
          <ul className="checks">
            {data.migrations.map((m) => (
              <Check key={m.name} ok={m.applied} label={m.name} detail={m.applied ? "aanwezig" : "nog niet toegepast"} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function PrivacyPanel() {
  return (
    <section className="panel" aria-labelledby="privacy-title">
      <h2 id="privacy-title">Privacy</h2>
      <p>
        De privacyverklaring staat op de wijkwebsite: <a href="/#/privacy" target="_blank" rel="noopener">wijkvereniging-oosthoek.pages.dev/#/privacy</a>.
        Teksten met "VOORSTEL" in de broncode wachten nog op de goedkeuring van het bestuur.
      </p>
      <ul>
        <li>Inschrijvingen (ouder, kinderen, adres, e-mail): alleen in het beheer; wissen volgens Bewaartermijnen.</li>
        <li>Evenementmails: alleen aan ingeschreven ouders, over dat evenement; één mail per e-mailadres; register van verzendingen.</li>
        <li>Kleurplatengalerij: openbaar alleen de nagekeken versie, zonder naam, leeftijd of ander herkenbaar gegeven; de oorspronkelijke scan nooit.</li>
        <li>Nieuwsbriefafbeeldingen: alleen in de mail, niet openbaar op de website.</li>
      </ul>
      <p className="sint-links">
        <a href="#bewaren">Bewaartermijnen en wissen</a>
        <a href="#galerij">Kleurplatengalerij</a>
      </p>
    </section>
  );
}

export function BedankPanel() {
  return (
    <>
      <section className="panel" aria-labelledby="bedank-title">
        <h2 id="bedank-title">Bedankpagina</h2>
        <p className="muted small">
          Buiten het Sinterklaasseizoen zien bezoekers de bedankpagina met twee onderdelen: <strong>Bedankt</strong> en <strong>Kleurplatengalerij</strong>,
          plus de knop Terug naar Oosthoek. De volledige Sinterklaaswebsite opent vanzelf weer op de seizoensopening.
        </p>
        <p className="sint-links">
          <a href="/sinterklaas/?voorvertoning=bedankt#/bedankt" target="_blank" rel="noopener">
            <Eye size={15} aria-hidden="true" /> Voorvertoning bedankpagina
          </a>
          <a href="/sinterklaas/?voorvertoning=bedankt#/kleurplaten" target="_blank" rel="noopener">
            <Eye size={15} aria-hidden="true" /> Voorvertoning kleurplatengalerij
          </a>
          <a href="#teksten">
            <PenLine size={15} aria-hidden="true" /> Teksten en cijfers aanpassen (Teksten van de website › Bedankpagina)
          </a>
        </p>
        <p className="note">
          <strong>Twee verschillende cijfers.</strong> "135+ blije kinderen" op de bedankpagina is het aantal kinderen dat Sinterklaas tijdens de
          stoet bereikte. Dat is iets anders dan het aantal geregistreerde kinderen in de inschrijvingen (2026: 72 kinderen in 41 inschrijvingen).
          De website vervangt het ene nooit vanzelf door het andere.
        </p>
      </section>
      <Suspense fallback={<p className="muted">Laden…</p>}>
        <MediaPanel section="bedankt" />
      </Suspense>
    </>
  );
}

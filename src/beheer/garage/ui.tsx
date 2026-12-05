// Gedeelde stukjes van de Garageverkoop-schermen en het gebruikersbeheer.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { AdminMe, AdminRole, Association, GarageEvent, GarageMailState, GarageRegistration, GarageRegistrationState, GarageStatus } from "../../garage/api";
import { describeError } from "../client";
import { formatDay } from "../ui";

// Eén bron voor beheer en uitnodigingsmail.
export { ROLE_LABELS } from "../../garage/regels";

export const ROLE_HINTS: Record<AdminRole, string> = {
  hoofdbeheerder: "Alle evenementen en alle onderdelen van de vereniging: communicatie, website, statistieken, gebruikers en instellingen.",
  garage_beheerder: "Alleen het evenement Garageverkoop en de mails daarvan; namen, e-mailadressen en telefoonnummers alleen van de eigen wijk.",
  alleen_lezen: "Alleen het overzicht, de publieke kaart en de flyer van Garageverkoop. Geen namen, e-mail of telefoon.",
};

export const STATUS_LABELS: Record<GarageStatus, string> = {
  nieuw: "Nieuw",
  te_controleren: "Te controleren",
  goedgekeurd: "Goedgekeurd",
  bevestigd: "Bevestigd",
  geannuleerd: "Geannuleerd",
};
const STATUS_TONES: Record<GarageStatus, string> = {
  nieuw: "muted",
  te_controleren: "warn",
  goedgekeurd: "ok",
  bevestigd: "ok",
  geannuleerd: "bad",
};
export const StatusBadge = ({ status }: { status: GarageStatus }) => (
  <span className={`badge badge-${STATUS_TONES[status]}`}>{STATUS_LABELS[status]}</span>
);

// Status van de positie van het verkoopadres (kaartstatus). Een locatie met nummer wordt apart getoond.
export const GEO_LABELS = { gevonden: "Gevonden in het adressenregister", niet_gevonden: "Niet gevonden", handmatig: "Handmatig aangeduid" } as const;
export function geoState(r: Pick<GarageRegistration, "geo" | "location">): { text: string; tone: string; reliable: boolean } {
  const status = r.geo.status;
  const hasPosition = r.geo.lat !== null && r.geo.lon !== null;
  if (status === "gevonden" && hasPosition) return { text: "Gevonden", tone: "ok", reliable: true };
  if (status === "handmatig" && hasPosition) return { text: "Handmatig", tone: "ok", reliable: true };
  // Een locatie die haar eigen positie heeft, telt ook als betrouwbaar (de inschrijving volgt de locatie).
  if (hasPosition) return { text: "Positie bekend", tone: "ok", reliable: true };
  if (status === "niet_gevonden") return { text: "Niet gevonden", tone: "bad", reliable: false };
  return { text: "Nog niet gecontroleerd", tone: "muted", reliable: false };
}

export const MAIL_LABELS: Record<GarageMailState, string> = {
  geen: "Geen gepland",
  wachtend: "Wacht op verzending",
  in_verwerking: "Wordt verstuurd",
  aanvaard: "Verzonden",
  mislukt: "Mislukt",
  onzeker: "Verzending onzeker",
  overgeslagen: "Overgeslagen",
};
const MAIL_TONES: Record<GarageMailState, string> = { geen: "muted", wachtend: "warn", in_verwerking: "warn", aanvaard: "ok", mislukt: "bad", onzeker: "warn", overgeslagen: "muted" };
// "—" = onbekend of niet beschikbaar (de server levert null als de mailtabellen er niet zijn of niets gekend is).
export const MailBadge = ({ mail }: { mail: GarageRegistration["mail"] }) =>
  mail ? (
    <span className={`badge badge-${MAIL_TONES[mail.state]}`} title={mail.reason ?? undefined}>
      {MAIL_LABELS[mail.state]}
    </span>
  ) : (
    <span className="muted" title="Onbekend of niet beschikbaar">
      —
    </span>
  );

export const SOURCE_LABELS = { website: "website", qr: "QR-code", handmatig: "handmatig" } as const;
export const sourceText = (r: Pick<GarageRegistration, "source" | "sourceDetail">) =>
  r.source === "website" && r.sourceDetail === "link" ? "garageverkooplink" : SOURCE_LABELS[r.source];

export const EVENT_STATUS_LABELS = { concept: "Concept", gepland: "Gepland", afgesloten: "Afgesloten" } as const;

export const REGISTRATION_STATE_LABELS: Record<GarageRegistrationState, string> = {
  open: "Inschrijven is open",
  upcoming: "Inschrijven opent later",
  closed: "Inschrijven is dicht",
};

// Alleen een hoofdbeheerder wijzigt instellingen, wijken en jaren; de server weigert elke andere aanvraag (403).
export const isMainRole = (me: AdminMe) => me.role === "hoofdbeheerder";
// Namen, e-mail en telefoon zien: hoofdbeheerder, of een garagebeheerder met een wijk. Alleen lezen nooit.
export const seesPersonal = (me: AdminMe) => me.role === "hoofdbeheerder" || (me.role === "garage_beheerder" && me.associationId !== null);
// Wijzigen in een wijk: hoofdbeheerder overal, een garagebeheerder alleen in de eigen wijk.
export const canEditAssociation = (me: AdminMe, associationId: string | null) =>
  me.role === "hoofdbeheerder" || (me.role === "garage_beheerder" && associationId !== null && me.associationId === associationId);

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const associationName = (list: Association[], id: string | null) =>
  id === null ? "Nog te kiezen" : (list.find((a) => a.id === id)?.name ?? id);

export const eventDateText = (event: Pick<GarageEvent, "eventDate" | "startTime" | "endTime">) => {
  if (!event.eventDate) return "Datum volgt";
  const hours = event.startTime && event.endTime ? `, ${event.startTime} tot ${event.endTime}` : event.startTime ? `, vanaf ${event.startTime}` : "";
  return `${formatDay(event.eventDate)}${hours}`;
};

// Alles wat een scherm van de shell nodig heeft.
export type GarageContext = {
  me: AdminMe;
  // Het gekozen Garageverkoopjaar; null als er nog geen jaar bestaat.
  event: GarageEvent | null;
  events: GarageEvent[];
  associations: Association[];
  // De gekozen wijk bovenaan ("" = beide wijken). Alleen de hoofdbeheerder kiest; een wijkbeheerder ziet de gezamenlijke
  // tellingen en kaart, en verder alleen de eigen deelnemers (de server beslist).
  scope: string;
  // Eén kleur per wijk, overal dezelfde (kaart, legende, lijst, flyer); een wijk zonder kleur krijgt een vaste terugvalkleur.
  colorOf: (associationId: string | null) => string;
  selectYear: (year: number) => void;
  // Een scherm meldt een gewijzigd evenement; de shell vervangt het in de lijst.
  onEvent: (event: GarageEvent) => void;
  reloadAssociations: () => Promise<void>;
  reloadEvents: () => Promise<void>;
};

// Haalt gegevens op (opnieuw bij een andere key) en houdt laden en fout bij. Alleen het laatste antwoord telt.
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await load();
      if (mine === latest.current) setData(result);
      return result;
    } catch (e) {
      if (mine === latest.current) setError(describeError(e));
      return null;
    } finally {
      if (mine === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    setData(null);
    void reload();
    return () => {
      latest.current++;
    };
  }, [reload]);
  return { data, setData, error, loading, reload };
}

export function CopyButton({ text, label = "Kopiëren", small = true }: { text: string; label?: string; small?: boolean }) {
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    setFailed(false);
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 2500);
    } catch {
      // Zonder toegang tot het klembord: selecteer de tekst zelf.
      setFailed(true);
    }
  }
  return (
    <>
      <button type="button" className={`btn ${small ? "btn-small" : ""}`} onClick={copy}>
        {done ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
        {done ? "Gekopieerd" : label}
      </button>
      {failed && <span className="muted small">Kopiëren lukte niet; selecteer de tekst en kopieer ze zelf.</span>}
    </>
  );
}

export function PanelHead({ id, title, hint, children }: { id: string; title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="panel-top">
      <div>
        <h2 id={id}>{title}</h2>
        {hint && <p className="muted small">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

// Voor schermen die een Garageverkoopjaar nodig hebben terwijl er nog geen bestaat.
export function NoYear({ main }: { main: boolean }) {
  return (
    <section className="panel">
      <p className="empty">
        Er is nog geen Garageverkoopjaar.{" "}
        {main ? (
          <>
            Maak er een aan bij <a href="#garage/planning">Jaarplanning</a>.
          </>
        ) : (
          "Een hoofdbeheerder maakt het eerste jaar aan."
        )}
      </p>
    </section>
  );
}

export const readOnlyNote = "Alleen een hoofdbeheerder kan dit wijzigen.";

// Kleur voor "wijk nog te kiezen".
export const NO_WIJK_COLOR = "#8a6d1f";

// Een gekleurd bolletje met de wijkkleur, zoals in de legende van de kaart.
export const WijkDot = ({ color }: { color: string }) => <i className="gv-legend-dot" style={{ background: color }} aria-hidden="true" />;

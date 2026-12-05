// #/garageverkoop/inschrijven (ook het QR-doel van de flyer; "?bron=qr" = bron qr, "?bron=link" = de permanente garageverkooplink). Velden en bevestigingen volgen
// opdracht §7 en de server (cleanRegistration in server/garage.ts, GarageRegistrationRequest in src/garage/api.ts).
// De wijk bepaalt de server uit het verkoopadres; bij twijfel kijkt een beheerder het na.
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowRight, Check, ShieldCheck } from "lucide-react";
import { event as org } from "../../content/event";
import { privacyHref } from "../../content/wijk";
import type { GarageRegistrationRequest, GarageRegistrationResponse, GarageSourceDetail, PublicGarage } from "../api";
import { STRATEN_BEERSE } from "../straten-beerse";
import { officialStreet } from "../wijk";
import { sendRegistration, type ApiProblem } from "./api";
import { BackLink, ConditionsText, Paragraphs, registrationLine } from "./gedeeld";
import Turnstile from "./Turnstile";

// Wat een bezoeker vóór de toestemming leest over de openbare kaart en flyer (privacyvoorstel A, nog niet door beide besturen
// goedgekeurd). Wat de beheerders per evenement als "informatie over adrespublicatie" instellen, staat er bovenop.
export const PUBLICATIE_MELDING = [
  "Als je het hieronder toestaat, komen deze gegevens van je verkoopadres op de openbare kaart en de flyer: het nummer van je verkooplocatie, de straat, het huisnummer (met eventueel de bus), de wijk en de categorieën die je kiest. Je naam, e-mailadres en telefoonnummer komen er nooit op.",
  "Ze staan op de website, op de kaart, en op de gedrukte en gedeelde flyer (ook via Facebook of WhatsApp).",
  "Je kan dit altijd intrekken, op de website of per mail. Je adres verdwijnt dan binnen ongeveer een minuut van de kaart en uit elke nieuwe flyer.",
  "Een flyer die al gedrukt, uitgedeeld of gedeeld is, kunnen we niet meer terughalen.",
  "Je kan ook meedoen zonder dat je adres op de kaart komt.",
];

type Values = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street: string;
  houseNumber: string;
  box: string;
  otherAddress: boolean;
  saleStreet: string;
  saleNumber: string;
  saleBox: string;
  categories: string;
  note: string;
  conditions: boolean;
  privacy: boolean;
  publish: boolean;
};

const EMPTY: Values = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  street: "",
  houseNumber: "",
  box: "",
  otherAddress: false,
  saleStreet: "",
  saleNumber: "",
  saleBox: "",
  categories: "",
  note: "",
  conditions: false,
  privacy: false,
  publish: false,
};

// De servermelding hoort bij een veld van het formulier.
const FIELD_OF: Record<string, keyof Values> = {
  firstName: "firstName",
  lastName: "lastName",
  email: "email",
  phone: "phone",
  street: "street",
  houseNumber: "houseNumber",
  box: "box",
  "sale.street": "saleStreet",
  "sale.houseNumber": "saleNumber",
  "sale.box": "saleBox",
  categories: "categories",
  note: "note",
  "confirmations.conditions": "conditions",
  "confirmations.privacy": "privacy",
  "confirmations.addressNotice": "publish",
  publish: "publish",
};

// Straten kies je uit de officiële lijst van Beerse (een zoekveld met suggesties); de server weigert wat er niet in staat.
const STREET_HINT = "Begin te typen en kies je straat uit de lijst van Beerse.";
const STREET_ERROR = "Kies een straat uit de lijst van Beerse.";
function StreetList() {
  return (
    <datalist id="gv-straten">
      {STRATEN_BEERSE.map((name) => (
        <option key={name} value={name} />
      ))}
    </datalist>
  );
}

export const parseCategories = (text: string) =>
  text
    .split(/[,;\n]/)
    .map((c) => c.trim())
    .filter(Boolean);

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className={`gv-field${error ? " has-error" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <small id={`${id}-hint`}>{hint}</small>}
      {error && (
        <small id={`${id}-error`} className="gv-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

function Done({ result, garage }: { result: GarageRegistrationResponse; garage: PublicGarage }) {
  return (
    <div className="gv-done" role="status">
      <p className="gv-done-icon">
        <Check size={26} aria-hidden="true" />
      </p>
      <h2>Bedankt, we hebben je inschrijving ontvangen</h2>
      <p>
        Je inschrijvingsnummer is <strong className="gv-reference">{result.reference}</strong>. Noteer het of maak een schermafdruk: met dit nummer en je e-mailadres kan
        je later je publicatie op de kaart intrekken.
      </p>
      {result.review ? (
        <p>We kijken eerst na bij welke wijk je adres hoort. Daarna beslist een beheerder over je deelname.</p>
      ) : (
        <p>
          Je adres hoort bij {result.association?.name ?? "een deelnemende wijk"}. Een beheerder keurt je inschrijving nog goed; pas daarna krijgt je verkooplocatie een nummer.
        </p>
      )}
      <p className="gv-small">Heb je een vraag? Mail naar {org.organisation.email}.</p>
      <div className="activity-actions">
        <a className="btn" href="#/garageverkoop">
          Terug naar de garageverkoop <ArrowRight size={17} aria-hidden="true" />
        </a>
        <a className="btn outline" href="#/garageverkoop/intrekken">
          Publicatie intrekken
        </a>
      </div>
      <p className="gv-small">{garage.title}</p>
    </div>
  );
}

function Form({ garage, source, sourceDetail }: { garage: PublicGarage; source: "website" | "qr"; sourceDetail?: GarageSourceDetail }) {
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<GarageRegistrationResponse | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [website, setWebsite] = useState("");
  // Eén id per formulier: twee keer verzenden (haperende verbinding) is dezelfde inschrijving.
  const submissionId = useRef(crypto.randomUUID());
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  };
  const conditions = garage.conditions;
  const notice = garage.addressNotice;
  const categories = useMemo(() => parseCategories(values.categories), [values.categories]);

  if (done) return <Done result={done} garage={garage} />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !conditions) return;
    setGeneral(null);
    const next: Record<string, string> = {};
    const need = (key: keyof Values, text: string) => !String(values[key]).trim() && (next[key] = text);
    need("firstName", "Vul je voornaam in.");
    need("lastName", "Vul je familienaam in.");
    need("email", "Vul je e-mailadres in.");
    need("street", "Kies je straat.");
    need("houseNumber", "Vul het huisnummer in.");
    // Met een apart verkoopadres mag het woonadres ook buiten Beerse liggen; de lijst geldt voor het verkoopadres.
    if (values.street.trim() && !values.otherAddress && !officialStreet(STRATEN_BEERSE, values.street)) next.street = STREET_ERROR;
    if (values.otherAddress) {
      need("saleStreet", "Kies de straat van het verkoopadres.");
      need("saleNumber", "Vul het huisnummer van het verkoopadres in.");
      if (values.saleStreet.trim() && !officialStreet(STRATEN_BEERSE, values.saleStreet)) next.saleStreet = STREET_ERROR;
    }
    if (!values.conditions) next.conditions = "Aanvaard de deelnamevoorwaarden om in te schrijven.";
    if (!values.privacy) next.privacy = "Bevestig dat je de privacyverklaring gelezen hebt.";
    if (categories.length > 8) next.categories = "Kies hoogstens 8 categorieën.";
    if (!token) setGeneral("Rond eerst de beveiligingscontrole af.");
    if (Object.values(next).some(Boolean)) {
      setErrors(next);
      document.getElementById(`gv-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    if (!token) return;
    const request: GarageRegistrationRequest = {
      submissionId: submissionId.current,
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email.trim(),
      phone: values.phone.trim() || null,
      street: values.street.trim(),
      houseNumber: values.houseNumber.trim(),
      box: values.box.trim() || null,
      sale: values.otherAddress ? { street: values.saleStreet.trim(), houseNumber: values.saleNumber.trim(), box: values.saleBox.trim() || null } : null,
      categories,
      note: values.note.trim() || null,
      publish: values.publish,
      confirmations: { conditions: values.conditions, addressNotice: values.publish, privacy: values.privacy },
      conditionsVersion: conditions.version,
      addressNoticeVersion: values.publish ? (notice?.version ?? null) : null,
      source,
      ...(sourceDetail ? { sourceDetail } : {}),
      turnstileToken: token,
      website,
    };
    setBusy(true);
    try {
      setDone(await sendRegistration(garage.year!, request));
    } catch (error) {
      const problem = error as ApiProblem;
      const mapped: Record<string, string> = {};
      for (const [key, message] of Object.entries(problem.fields ?? {})) mapped[FIELD_OF[key] ?? "general"] = message;
      setErrors(mapped);
      setGeneral(Object.keys(mapped).length ? "Controleer de gemarkeerde velden." : problem.message);
      setToken(null);
      setResetSignal((n) => n + 1);
      const first = Object.keys(mapped).find((k) => k !== "general");
      if (first) document.getElementById(`gv-${first}`)?.focus();
    } finally {
      setBusy(false);
    }
  }

  const input = (key: keyof Values, props: InputHTMLAttributes<HTMLInputElement> = {}) => ({
    id: `gv-${key}`,
    value: values[key] as string,
    onChange: (e: ChangeEvent<HTMLInputElement>) => set(key, e.target.value as never),
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `gv-${key}-error` : undefined,
    ...props,
  });

  return (
    <form className="gv-form" onSubmit={submit} noValidate>
      <fieldset>
        <legend>Jouw gegevens</legend>
        <div className="gv-row">
          <Field id="gv-firstName" label="Voornaam" error={errors.firstName}>
            <input {...input("firstName", { autoComplete: "given-name", required: true, maxLength: 60 })} />
          </Field>
          <Field id="gv-lastName" label="Familienaam" error={errors.lastName}>
            <input {...input("lastName", { autoComplete: "family-name", required: true, maxLength: 60 })} />
          </Field>
        </div>
        <div className="gv-row">
          <Field id="gv-email" label="E-mailadres" error={errors.email} hint="Voor vragen over je deelname; nooit op de kaart of flyer.">
            <input {...input("email", { type: "email", autoComplete: "email", required: true, maxLength: 120 })} />
          </Field>
          <Field id="gv-phone" label="Telefoonnummer (optioneel)" error={errors.phone} hint="Nooit op de kaart of flyer.">
            <input {...input("phone", { type: "tel", autoComplete: "tel", maxLength: 25 })} />
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend>Je adres</legend>
        <div className="gv-row gv-row-address">
          <Field id="gv-street" label="Straat" error={errors.street} hint={STREET_HINT}>
            <input {...input("street", { autoComplete: "off", list: "gv-straten", required: true, maxLength: 100 })} />
          </Field>
          <Field id="gv-houseNumber" label="Huisnummer" error={errors.houseNumber}>
            <input {...input("houseNumber", { required: true, maxLength: 20, inputMode: "text" })} />
          </Field>
          <Field id="gv-box" label="Bus (optioneel)" error={errors.box}>
            <input {...input("box", { maxLength: 10 })} />
          </Field>
        </div>
        <StreetList />
        <p className="gv-small">We bepalen zelf bij welke wijk het adres van je verkoop hoort. Is dat niet zeker, dan kijkt een beheerder het na.</p>
        <label className="gv-check">
          <input type="checkbox" checked={values.otherAddress} onChange={(e) => set("otherAddress", e.target.checked)} />
          <span>Ik verkoop op een ander adres dan mijn woonadres</span>
        </label>
        {values.otherAddress && (
          <div className="gv-row gv-row-address">
            <Field id="gv-saleStreet" label="Straat van het verkoopadres" error={errors.saleStreet} hint={STREET_HINT}>
              <input {...input("saleStreet", { autoComplete: "off", list: "gv-straten", maxLength: 100 })} />
            </Field>
            <Field id="gv-saleNumber" label="Huisnummer" error={errors.saleNumber}>
              <input {...input("saleNumber", { maxLength: 20 })} />
            </Field>
            <Field id="gv-saleBox" label="Bus (optioneel)" error={errors.saleBox}>
              <input {...input("saleBox", { maxLength: 10 })} />
            </Field>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Wat verkoop je? (optioneel)</legend>
        <Field
          id="gv-categories"
          label="Categorieën, gescheiden door een komma"
          error={errors.categories}
          hint="Bijvoorbeeld: boeken, speelgoed. Als je je adres publiek laat tonen, staan de categorieën ook op de kaart."
        >
          <input {...input("categories", { maxLength: 300, placeholder: "boeken, speelgoed" })} />
        </Field>
        <Field id="gv-note" label="Opmerking voor de organisatie (optioneel)" error={errors.note} hint="Alleen voor de organisatie; nooit op de kaart of flyer.">
          <textarea
            id="gv-note"
            rows={3}
            maxLength={500}
            value={values.note}
            aria-invalid={errors.note ? true : undefined}
            onChange={(e) => set("note", e.target.value)}
          />
        </Field>
      </fieldset>

      <fieldset>
        <legend>Voorwaarden en publicatie</legend>
        {conditions && (
          <div className="gv-conditions" role="region" aria-label="Deelnamevoorwaarden">
            <ConditionsText text={conditions.text} />
          </div>
        )}
        <label className={`gv-check${errors.conditions ? " has-error" : ""}`}>
          <input id="gv-conditions" type="checkbox" checked={values.conditions} aria-invalid={errors.conditions ? true : undefined} onChange={(e) => set("conditions", e.target.checked)} />
          <span>Ik ga akkoord met de deelnamevoorwaarden.</span>
        </label>
        {errors.conditions && (
          <small className="gv-error" role="alert">
            {errors.conditions}
          </small>
        )}
        <label className={`gv-check${errors.privacy ? " has-error" : ""}`}>
          <input id="gv-privacy" type="checkbox" checked={values.privacy} aria-invalid={errors.privacy ? true : undefined} onChange={(e) => set("privacy", e.target.checked)} />
          <span>
            Ik heb de{" "}
            <a href={privacyHref("activiteiten")} target="_blank" rel="noopener noreferrer">
              privacyverklaring<span className="visually-hidden"> (opent in een nieuw venster)</span>
            </a>{" "}
            gelezen.
          </span>
        </label>
        {errors.privacy && (
          <small className="gv-error" role="alert">
            {errors.privacy}
          </small>
        )}

        <div className="gv-publicity" role="group" aria-labelledby="gv-publicity-title">
          <h3 id="gv-publicity-title">Staat je adres op de openbare kaart en de flyer?</h3>
          {notice && <Paragraphs text={notice.text} />}
          <ul>
            {PUBLICATIE_MELDING.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {notice ? (
            <label className={`gv-check${errors.publish ? " has-error" : ""}`}>
              <input id="gv-publish" type="checkbox" checked={values.publish} aria-invalid={errors.publish ? true : undefined} onChange={(e) => set("publish", e.target.checked)} />
              <span>Ik geef toestemming om mijn verkoopadres op de publieke kaart en flyer te vermelden (optioneel).</span>
            </label>
          ) : (
            <p className="gv-small">Publicatie op de kaart is voor deze garageverkoop nog niet beschikbaar. Je kan nu al inschrijven zonder publicatie.</p>
          )}
          {errors.publish && (
            <small className="gv-error" role="alert">
              {errors.publish}
            </small>
          )}
          <p className="gv-small">
            Laat je dit vakje leeg, dan doe je mee zonder dat je adres getoond wordt. Je kan later nog beslissen via{" "}
            <a href="#/garageverkoop/intrekken">intrekken</a>.
          </p>
        </div>
      </fieldset>

      <div className="gv-hidden" aria-hidden="true">
        <label>
          Website (niet invullen)
          <input type="text" name="website" value={website} tabIndex={-1} autoComplete="off" onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      {garage.turnstileSiteKey && (
        <div className="gv-turnstile">
          <Turnstile
            siteKey={garage.turnstileSiteKey}
            resetSignal={resetSignal}
            onToken={setToken}
            onError={(message) => {
              setToken(null);
              setGeneral(message);
            }}
          />
        </div>
      )}
      {general && (
        <p className="gv-banner gv-banner-error" role="alert">
          {general}
        </p>
      )}
      <button type="submit" className="btn" disabled={busy || !conditions} aria-busy={busy}>
        {busy ? "Bezig met verzenden…" : "Inschrijving verzenden"} <ArrowRight size={17} aria-hidden="true" />
      </button>
      <p className="gv-small">
        <ShieldCheck size={15} aria-hidden="true" /> We gebruiken je gegevens alleen voor deze garageverkoop. Meer lees je in de{" "}
        <a href={privacyHref("activiteiten")} target="_blank" rel="noopener noreferrer">
          privacyverklaring<span className="visually-hidden"> (opent in een nieuw venster)</span>
        </a>
        .
      </p>
    </form>
  );
}

export default function Inschrijven({ garage }: { garage: PublicGarage }) {
  // "#/garageverkoop/inschrijven?bron=qr": de QR-code op flyers en affiches.
  // "?bron=link": de permanente garageverkooplink (/garageverkoop/inschrijven); die blijft herkomst "website", met detail "link".
  const query = location.hash.split("?")[1] ?? "";
  const source = /(?:^|[?&])bron=qr(?:&|$)/.test(query) ? "qr" : "website";
  const sourceDetail: GarageSourceDetail | undefined = source === "website" && /(?:^|[?&])bron=link(?:&|$)/.test(query) ? "link" : undefined;
  const open = garage.registration === "open" && garage.year !== null && garage.turnstileSiteKey !== null && garage.conditions !== null;
  return (
    <article className="section activity gv-page">
      <div className="wrap gv-narrow">
        <BackLink />
        <p className="eyebrow">Garageverkoop</p>
        <h1 className="gv-h1">Inschrijven</h1>
        <p className="lead">{garage.year === null ? "Datum volgt" : garage.title}</p>
        {open ? (
          <Form garage={garage} source={source} sourceDetail={sourceDetail} />
        ) : (
          <div className="gv-banner" role="status">
            <p>
              <strong>{registrationLine(garage)}</strong>
            </p>
            <p>Je kan hier inschrijven zodra de inschrijvingen openen. Alles over deze garageverkoop vind je op de hoofdpagina.</p>
          </div>
        )}
      </div>
    </article>
  );
}

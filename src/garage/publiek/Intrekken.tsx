// #/garageverkoop/intrekken: de publicatie van een adres op de kaart en flyer intrekken met het inschrijvingsnummer en
// het e-mailadres. Het antwoord is altijd gelijk (server/garage-publiek.ts), zodat niemand kan raden welke adressen meedoen.
import { useState, type FormEvent } from "react";
import { event as site } from "../../content/event";
import type { PublicGarage } from "../api";
import { sendWithdrawal, type ApiProblem } from "./api";
import { BackLink } from "./gedeeld";

export default function Intrekken({ garage }: { garage: PublicGarage }) {
  const [reference, setReference] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const year = garage.year;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || year === null) return;
    if (!reference.trim() || !email.trim()) {
      setProblem("Vul je inschrijvingsnummer en je e-mailadres in.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      setMessage((await sendWithdrawal(year, { reference: reference.trim(), email: email.trim() })).message);
    } catch (error) {
      setProblem((error as ApiProblem).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="section activity gv-page">
      <div className="wrap gv-narrow">
        <BackLink />
        <p className="eyebrow">Garageverkoop</p>
        <h1 className="gv-h1">Publicatie intrekken</h1>
        <p className="lead">
          Wil je niet meer op de openbare kaart en de flyer staan? Vul je inschrijvingsnummer (bv. GV27-0001) en het e-mailadres van je inschrijving in. Je adres verdwijnt
          dan binnen ongeveer een minuut van de kaart en uit elke nieuwe flyer.
        </p>
        {year === null ? (
          <p className="gv-banner" role="status">
            Er is nu geen lopende garageverkoop. Mail ons gerust: {site.organisation.email}.
          </p>
        ) : message ? (
          <div className="gv-done" role="status">
            <h2>Je aanvraag is verwerkt</h2>
            <p>{message}</p>
            <p className="gv-small">
              Een flyer die al gedrukt, uitgedeeld of gedeeld is, kunnen we niet meer terughalen. Lukt het niet of wil je ook je deelname stopzetten? Mail ons op{" "}
              {site.organisation.email}.
            </p>
          </div>
        ) : (
          <form className="gv-form" onSubmit={submit} noValidate>
            <div className="gv-row">
              <div className="gv-field">
                <label htmlFor="gv-ref">Inschrijvingsnummer</label>
                <input id="gv-ref" value={reference} autoComplete="off" maxLength={20} placeholder="GV27-0001" onChange={(e) => setReference(e.target.value)} />
              </div>
              <div className="gv-field">
                <label htmlFor="gv-mail">E-mailadres van je inschrijving</label>
                <input id="gv-mail" type="email" value={email} autoComplete="email" maxLength={120} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
            {problem && (
              <p className="gv-banner gv-banner-error" role="alert">
                {problem}
              </p>
            )}
            <button type="submit" className="btn" disabled={busy} aria-busy={busy}>
              {busy ? "Bezig…" : "Mijn adres van de kaart halen"}
            </button>
            <p className="gv-small">
              Je nummer kwijt? Mail ons op {site.organisation.email}, dan trekken wij je publicatie in.
            </p>
          </form>
        )}
      </div>
    </article>
  );
}

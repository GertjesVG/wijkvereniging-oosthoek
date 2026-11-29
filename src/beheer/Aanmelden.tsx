// Aanmelden en activeren. Aanmelden kan met e-mailadres en persoonlijk wachtwoord, of (zolang het aan staat) met alleen het
// verenigingswachtwoord. Activeren (#activeren) is bereikbaar zonder aanmelding: de code uit de uitnodiging geeft het
// persoonlijke wachtwoord, één keer.
import { useState, type FormEvent } from "react";
import type { ActivationResult } from "../garage/api";
import { garage } from "../garage/client";
import { CopyButton } from "./garage/ui";
import { ErrorNote, useAction } from "./ui";

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    const ok = await run(async () => {
      await garage.login(email.trim() || null, password);
      return true;
    });
    if (ok) {
      setPassword("");
      onLoggedIn();
    }
  }

  return (
    <main className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <img className="login-logo" src="/sinterklaas/assets/oosthoek-logo-2026.webp" alt="Logo van VZW Wijkvereniging Oosthoek" width="96" height="105" />
        <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
        <h1>Beheeromgeving</h1>
        <label className="field">
          <span>E-mailadres</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} autoFocus />
          <small className="muted">Heb je een persoonlijk account? Vul het in. Met het verenigingswachtwoord laat je dit leeg.</small>
        </label>
        <label className="field">
          <span>Wachtwoord</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} required />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="btn btn-primary" disabled={busy || !password}>
          {busy ? "Bezig…" : "Inloggen"}
        </button>
        <p className="muted small">
          Een uitnodiging gekregen? <a href="#activeren">Activeer je account</a>.
        </p>
      </form>
    </main>
  );
}

// De code uit de link (?code=… voor of na de #) vooraf invullen.
function codeFromLink() {
  const fromSearch = new URLSearchParams(window.location.search).get("code");
  const fromHash = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("code");
  return (fromSearch ?? fromHash ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
}

export function Activeren({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState(codeFromLink);
  const [result, setResult] = useState<ActivationResult | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const activated = await run(() => garage.activate(code));
    if (activated) {
      setResult(activated);
      setCode("");
      // De code hoort niet in de adresbalk of de browsergeschiedenis blijven staan.
      window.history.replaceState(null, "", `${window.location.pathname}#activeren`);
    }
  }

  if (result) {
    return (
      <main className="login-wrap">
        <div className="login-card gv-activated">
          <img className="login-logo" src="/sinterklaas/assets/oosthoek-logo-2026.webp" alt="Logo van VZW Wijkvereniging Oosthoek" width="96" height="105" />
          <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
          <h1>Je account is actief</h1>
          <p>
            Dit is het persoonlijke wachtwoord van <strong>{result.name}</strong>. Je ziet het maar <strong>één keer</strong>.
          </p>
          <label className="field">
            <span>Wachtwoord</span>
            <input className="gv-secret" readOnly value={result.password} onFocus={(e) => e.currentTarget.select()} autoComplete="off" />
          </label>
          <div className="actions">
            <CopyButton text={result.password} label="Wachtwoord kopiëren" small={false} />
          </div>
          <ul className="gv-steps">
            <li>Bewaar het nu, bijvoorbeeld in je wachtwoordbeheerder, of laat je browser het onthouden.</li>
            <li>
              Aanmelden doe je later met je e-mailadres (<strong>{result.email}</strong>) en dit wachtwoord.
            </li>
            <li>Ben je het kwijt, dan vraagt een hoofdbeheerder een nieuwe uitnodiging voor je aan.</li>
          </ul>
          <label className="check">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>Ik heb het wachtwoord bewaard</span>
          </label>
          <button type="button" className="btn btn-primary" disabled={!saved} onClick={onDone}>
            Verder naar het beheer
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <img className="login-logo" src="/sinterklaas/assets/oosthoek-logo-2026.webp" alt="Logo van VZW Wijkvereniging Oosthoek" width="96" height="105" />
        <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
        <h1>Account activeren</h1>
        <p className="muted small">
          Typ de activatiecode uit je uitnodiging. Je krijgt dan één keer een persoonlijk wachtwoord. De code is 72 uur geldig en werkt maar één keer.
        </p>
        <label className="field">
          <span>Activatiecode</span>
          <input
            className="gv-secret"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            placeholder="XXXX-XXXX-XXXX"
            disabled={busy}
            autoFocus
            required
          />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="btn btn-primary" disabled={busy || code.replace(/-/g, "").length < 12}>
          {busy ? "Bezig…" : "Activeren"}
        </button>
        <p className="muted small">
          Al een account? <a href="#dashboard" onClick={onDone}>Naar het aanmelden</a>.
        </p>
      </form>
    </main>
  );
}

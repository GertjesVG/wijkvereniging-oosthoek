// Aanmelden en activeren. Aanmelden kan met e-mailadres en persoonlijk wachtwoord, of (zolang het aan staat) met alleen het
// verenigingswachtwoord. Activeren (#activeren) is bereikbaar zonder aanmelding: de code uit de uitnodiging geeft het
// persoonlijke wachtwoord, één keer.
import { useState, type FormEvent } from "react";
import type { ActivationResult } from "../garage/api";
import { garage } from "../garage/client";
import { CopyButton } from "./garage/ui";
import { InstallButton } from "./AppBalk";
import { ErrorNote, useAction } from "./ui";

// Twee duidelijk gescheiden manieren, elk met een eigen formulier: zo vult de browser bij het verenigingswachtwoord geen
// e-mailadres in (er is daar geen e-mailveld) en bewaart hij beide wachtwoorden apart (vaste gebruikersnaam
// "Verenigingswachtwoord" in een verborgen veld). De gekozen manier onthoudt deze browser.
type Mode = "persoonlijk" | "vereniging";
const MODE_KEY = "oosthoek-beheer-aanmelden";
const LEGACY_NAME = "Verenigingswachtwoord";

function savedMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "vereniging" ? "vereniging" : "persoonlijk";
  } catch {
    return "persoonlijk";
  }
}

function rememberMode(mode: Mode) {
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Zonder opslag (privévenster): gewoon de standaard.
  }
}

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [mode, setModeState] = useState<Mode>(savedMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run, setError } = useAction();
  const personal = mode === "persoonlijk";

  function setMode(next: Mode) {
    setModeState(next);
    setPassword("");
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    const ok = await run(async () => {
      await garage.login(personal ? email.trim() : null, password);
      return true;
    });
    if (ok) {
      setPassword("");
      rememberMode(mode);
      onLoggedIn();
    }
  }

  return (
    <main className="login-wrap">
      <form className="login-card" onSubmit={submit} key={mode} aria-labelledby="login-title">
        <img className="login-logo" src="/sinterklaas/assets/oosthoek-logo-2026.webp" alt="Logo van VZW Wijkvereniging Oosthoek" width="96" height="105" />
        <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
        <h1 id="login-title">Beheeromgeving</h1>
        <div className="login-modes" role="radiogroup" aria-label="Hoe meld je je aan?">
          <button type="button" role="radio" aria-checked={personal} className={personal ? "is-on" : undefined} onClick={() => setMode("persoonlijk")} disabled={busy}>
            Persoonlijk account
            <small>e-mailadres en eigen wachtwoord</small>
          </button>
          <button type="button" role="radio" aria-checked={!personal} className={!personal ? "is-on" : undefined} onClick={() => setMode("vereniging")} disabled={busy}>
            Verenigingswachtwoord
            <small>gedeeld wachtwoord, zonder e-mail</small>
          </button>
        </div>
        {personal ? (
          <label className="field">
            <span>E-mailadres</span>
            <input type="email" name="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} required autoFocus />
          </label>
        ) : (
          <>
            {/* Alleen voor de wachtwoordbeheerder van de browser: bewaart dit wachtwoord onder een eigen naam. */}
            <input type="text" name="username" autoComplete="username" value={LEGACY_NAME} readOnly hidden />
            <p className="muted small login-mode-hint">Het gedeelde wachtwoord van de vereniging. Je meldt je aan als hoofdbeheerder.</p>
          </>
        )}
        <label className="field">
          <span>{personal ? "Persoonlijk wachtwoord" : "Verenigingswachtwoord"}</span>
          <input
            type="password"
            name={personal ? "password" : "vereniging"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            required
            autoFocus={!personal}
          />
        </label>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="btn btn-primary" disabled={busy || !password || (personal && !email.trim())}>
          {busy ? "Bezig…" : personal ? "Inloggen met persoonlijk account" : "Inloggen met verenigingswachtwoord"}
        </button>
        <p className="muted small">
          Een uitnodiging gekregen? <a href="#activeren">Activeer je account</a>.
        </p>
        <InstallButton variant="login" />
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
      rememberMode("persoonlijk");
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
              Aanmelden doe je later met <strong>Persoonlijk account</strong>: je e-mailadres (<strong>{result.email}</strong>) en dit wachtwoord.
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

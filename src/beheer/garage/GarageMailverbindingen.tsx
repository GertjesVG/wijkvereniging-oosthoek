// Garageverkoop › E-mailverbindingen (opdracht 04-12-2026 C5, §14): elke wijk verstuurt de mails van de Garageverkoop
// vanuit haar eigen Gmail-account, met dezelfde code van het Apps Script (mail/apps-script.js). Oosthoek is de centrale
// verbinding (het bestaande script met het Cloudflare-geheim); een andere wijk koppelt zich met een koppelsleutel die hier
// één keer getoond wordt. Een wijk zonder (werkende) verbinding: haar mails wachten veilig, nooit via een andere wijk.
// Rechten (server/communicatie.ts): iedere garagebeheerder ziet de verbindingen; alleen de eigen wijk beheren; technische
// details alleen voor de hoofdbeheerder.
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Send } from "lucide-react";
import type { MailConnection } from "../../communicatie/api";
import { CONNECTION_LABELS, shortName } from "../../communicatie/verbinding";
import { mailConnections, type MailConnectionPatch } from "../communicatie/api";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { CopyButton, PanelHead, isMainRole, useLoad, type GarageContext } from "./ui";

const STATE_BADGE = { verbonden: "badge-ok", tijdelijk: "badge-warn", niet_verbonden: "badge-bad" } as const;

function Counts({ c }: { c: MailConnection }) {
  const items: [string, number][] = [
    ["Wacht op verzending", c.counts.wachtend],
    ["Wordt verstuurd", c.counts.in_verwerking],
    ["Verzonden", c.counts.aanvaard],
    ["Mislukt", c.counts.mislukt],
    ["Verzending onzeker", c.counts.onzeker],
  ];
  return (
    <dl className="gv-facts">
      {items.map(([label, n]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{n}</dd>
        </div>
      ))}
    </dl>
  );
}

// Het stappenplan voor een wijk met een eigen Gmail-account (zelfde code als Oosthoek, eigen koppelsleutel).
function Steps({ name }: { name: string }) {
  const base = typeof location === "undefined" ? "https://wijkvereniging-oosthoek.pages.dev" : location.origin;
  return (
    <ol className="gv-steps">
      <li>Maak hieronder een koppelsleutel en kopieer ze meteen: ze wordt maar één keer getoond.</li>
      <li>Ga met het Gmail-account van {name} naar script.google.com en maak een nieuw project.</li>
      <li>Plak de code van het mailscript (de hoofdbeheerder bezorgt ze; dezelfde code als bij Oosthoek) in Code.gs en klik op Opslaan.</li>
      <li>
        Projectinstellingen (tandwiel) › Scripteigenschappen: voeg <code className="gv-code">BACKEND_BASE_URL</code> toe met{" "}
        <code className="gv-code">{base}</code> en <code className="gv-code">MAIL_API_TOKEN</code> met de koppelsleutel.
      </li>
      <li>Kies bovenaan de functie verwerkWachtrij en klik één keer op Uitvoeren. Geef de gevraagde toestemming.</li>
      <li>Kies daarna installeerTrigger en klik één keer op Uitvoeren.</li>
      <li>Binnen 5 minuten staat de verbinding hier op "Verbonden". Stuur dan een testmail.</li>
    </ol>
  );
}

function ConnectionCard({ connection, main, onChange }: { connection: MailConnection; main: boolean; onChange: (c: MailConnection) => void }) {
  const c = connection;
  const name = shortName(c.name);
  const settings = useAction();
  const keyAction = useAction();
  const testAction = useAction();
  const [signature, setSignature] = useState(c.signature ?? "");
  const [testTo, setTestTo] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => setSignature(c.signature ?? ""), [c.signature]);

  async function patch(change: MailConnectionPatch, message: string) {
    setDone(null);
    const next = await settings.run(() => mailConnections.update(c.associationId, change));
    if (next) {
      onChange(next);
      setDone(message);
    }
  }
  async function makeKey() {
    const warning = c.keySet
      ? `Een nieuwe koppelsleutel maken voor ${name}? De huidige sleutel werkt dan meteen niet meer: vul de nieuwe in bij het Apps Script van ${name}.`
      : `Een koppelsleutel maken voor ${name}?`;
    if (!window.confirm(warning)) return;
    setDone(null);
    const answer = await keyAction.run(() => mailConnections.newKey(c.associationId));
    if (answer) {
      setKey(answer.key);
      onChange(answer.connection);
    }
  }
  async function test(ev: FormEvent) {
    ev.preventDefault();
    setDone(null);
    const answer = await testAction.run(() => mailConnections.test(c.associationId, testTo.trim() || undefined));
    if (answer)
      setDone(
        c.state === "verbonden"
          ? `Testmail klaargezet voor ${answer.recipients} adres(sen). Ze vertrekt binnen 5 minuten via de verbinding van ${name}.`
          : `Testmail klaargezet. Ze wacht tot de verbinding van ${name} werkt; ze vertrekt nooit via een andere wijk.`,
      );
  }

  return (
    <section className="panel" aria-labelledby={`gm-${c.associationId}`}>
      <PanelHead
        id={`gm-${c.associationId}`}
        title={c.name}
        hint={c.central ? "Centrale verbinding: het bestaande Apps Script van vzwoosthoek@gmail.com." : `Eigen Gmail-account van ${name}.`}
      >
        <span className={`badge ${STATE_BADGE[c.state]}`}>{CONNECTION_LABELS[c.state]}</span>
      </PanelHead>
      {c.state !== "verbonden" && (
        <p className="note">
          {c.state === "niet_verbonden"
            ? `${name} is nog niet verbonden. De mails van ${name} wachten veilig tot de verbinding werkt; ze vertrekken nooit via een andere wijk.`
            : `Het script van ${name} meldde zich de laatste 15 minuten niet (of gaf een fout). De mails wachten tot het weer werkt.`}
        </p>
      )}
      {!c.sending && <p className="note">Verzenden staat op pauze: de Garageverkoopmails van {name} wachten. Een testmail vertrekt wel.</p>}
      <dl className="gv-facts">
        <div>
          <dt>Account</dt>
          <dd>{c.account ?? "nog niet gemeld"}</dd>
        </div>
        <div>
          <dt>Verzenden</dt>
          <dd>{c.sending ? "Actief" : "Op pauze"}</dd>
        </div>
        <div>
          <dt>Laatste contact</dt>
          <dd>{formatDateTime(c.lastContactAt)}</dd>
        </div>
        <div>
          <dt>Laatst verzonden</dt>
          <dd>{formatDateTime(c.lastSuccessAt)}</dd>
        </div>
        <div>
          <dt>Dagquotum Gmail (vandaag over)</dt>
          <dd>
            {c.quota.remaining === null ? "nog niet gemeld" : c.quota.remaining}
            {c.quota.reached && (
              <>
                {" "}
                <span className="badge badge-warn">Quotum bereikt</span>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>Automatische mails</dt>
          <dd>
            Ontvangstbevestiging {c.autoReceipt ? "aan" : "uit"} · deelnamebevestiging {c.autoApproval ? "aan" : "uit"}
          </dd>
        </div>
      </dl>
      <h3>Berichten van de Garageverkoop via deze verbinding</h3>
      <Counts c={c} />

      {c.canManage && (
        <div className="gv-card">
          <h3>Instellingen</h3>
          <div className="gv-checks">
            <label className="check">
              <input
                type="checkbox"
                checked={c.sending}
                disabled={settings.busy}
                onChange={(e) => void patch({ sending: e.target.checked }, e.target.checked ? "Verzenden staat weer aan." : "Verzenden staat op pauze.")}
              />
              <span>Verzenden actief</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={c.autoReceipt}
                disabled={settings.busy}
                onChange={(e) => void patch({ autoReceipt: e.target.checked }, "Opgeslagen.")}
              />
              <span>Automatische ontvangstbevestiging</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={c.autoApproval}
                disabled={settings.busy}
                onChange={(e) => void patch({ autoApproval: e.target.checked }, "Opgeslagen.")}
              />
              <span>Automatische deelnamebevestiging</span>
            </label>
          </div>
          <p className="muted small">
            Automatische mails vertrekken alleen als ook de bevestigingsmail van het jaar aan staat en er een goedgekeurde
            inschrijvings- of deelnamebevestiging van {name} is (Communicatie). Wie inschrijft of goedgekeurd wordt terwijl dit
            uit staat, krijgt achteraf geen automatische mail.
          </p>
          <form
            className="gv-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              void patch({ signature: signature.trim() || null }, "Handtekening opgeslagen.");
            }}
          >
            <label className="field gv-wide">
              <span>Handtekening onder de mails van {name}</span>
              <textarea rows={4} maxLength={500} value={signature} onChange={(e) => setSignature(e.target.value)} placeholder={`bv. Het bestuur van ${c.name}`} />
              <small className="muted">Hoogstens 500 tekens. Naam, logo en contactgegevens komen uit Instellingen › Wijken.</small>
            </label>
            <div className="gv-save">
              <button type="submit" className="btn btn-small" disabled={settings.busy || signature.trim() === (c.signature ?? "")}>
                Handtekening opslaan
              </button>
            </div>
          </form>
          <form className="gv-form" onSubmit={(ev) => void test(ev)}>
            <label className="field">
              <span>Testmail naar (leeg = je eigen adres)</span>
              <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="naam@example.org" />
            </label>
            <div className="gv-save">
              <button type="submit" className="btn btn-small" disabled={testAction.busy}>
                <Send size={15} aria-hidden="true" />
                Testmail sturen
              </button>
            </div>
          </form>
        </div>
      )}

      {c.canManage && !c.central && (
        <div className="gv-card">
          <h3>Koppelen met het Gmail-account van {name}</h3>
          <Steps name={name} />
          {key ? (
            <>
              <p>
                De koppelsleutel van {name}. Je ziet ze maar <strong>één keer</strong>: plak ze nu in de scripteigenschap
                MAIL_API_TOKEN en bewaar ze nergens anders.
              </p>
              <div className="gv-copy">
                <input className="gv-secret" readOnly value={key} onFocus={(e) => e.currentTarget.select()} autoComplete="off" aria-label="Koppelsleutel" />
                <CopyButton text={key} label="Sleutel kopiëren" />
                <button type="button" className="btn btn-small" onClick={() => setKey(null)}>
                  Verbergen
                </button>
              </div>
            </>
          ) : (
            <div className="gv-save">
              <button type="button" className="btn btn-small" disabled={keyAction.busy} onClick={() => void makeKey()}>
                <KeyRound size={15} aria-hidden="true" />
                {c.keySet ? "Nieuwe koppelsleutel maken" : "Koppelsleutel maken"}
              </button>
            </div>
          )}
        </div>
      )}
      {c.central && c.canManage && (
        <p className="muted small">
          Oosthoek heeft geen koppelsleutel: het bestaande script gebruikt het geheim MAIL_API_TOKEN uit Cloudflare. Dat wijzigen
          kan alleen in Cloudflare.
        </p>
      )}
      {main && c.technical && (
        <details className="gv-card">
          <summary>Technische details</summary>
          <dl className="gv-facts">
            <div>
              <dt>Sleutel ingesteld</dt>
              <dd>{c.keySet ? "ja" : "nee"}</dd>
            </div>
            <div>
              <dt>Koppelsleutel gemaakt</dt>
              <dd>
                {c.central ? "n.v.t. (Cloudflare-geheim)" : c.technical.keyCreatedAt ? `${formatDateTime(c.technical.keyCreatedAt)} door ${c.technical.keyCreatedBy ?? "onbekend"}` : "nog niet"}
              </dd>
            </div>
            <div>
              <dt>Laatste fout van het script</dt>
              <dd>{c.technical.lastError ?? "geen"}</dd>
            </div>
          </dl>
        </details>
      )}
      <ErrorNote>{settings.error ?? keyAction.error ?? testAction.error}</ErrorNote>
      {done && (
        <p className="muted small" role="status">
          {done}
        </p>
      )}
    </section>
  );
}

export function GarageMailverbindingen({ ctx }: { ctx: GarageContext }) {
  const main = isMainRole(ctx.me);
  const { data, setData, error, loading } = useLoad(() => mailConnections.list(), []);
  const replace = (next: MailConnection) =>
    setData((d) => (d ? { ...d, connections: d.connections.map((c) => (c.associationId === next.associationId ? next : c)) } : d));
  return (
    <>
      <section className="panel" aria-labelledby="gm-title">
        <PanelHead
          id="gm-title"
          title="E-mailverbindingen"
          hint="Elke wijk verstuurt de mails van de Garageverkoop vanuit haar eigen Gmail-account. Een verbinding haalt alleen de eigen berichten op; een bericht van een wijk zonder werkende verbinding wacht en vertrekt nooit via een andere wijk."
        />
        {loading && !data && <p className="muted">Laden…</p>}
        {data && !data.available && <p className="note">{data.message}</p>}
        <ErrorNote>{error}</ErrorNote>
      </section>
      {data?.connections.map((c) => <ConnectionCard key={c.associationId} connection={c} main={main} onChange={replace} />)}
    </>
  );
}

// Gebruikersbeheer (alleen hoofdbeheerder; opdracht §13-§14): accounts aanmaken, uitnodigen, (de)activeren en de toegang
// intrekken. Uitnodigen stuurt automatisch een mail met de eenmalige activatiecode via de bestaande mailwachtrij
// (server/uitnodiging.ts); de code staat daarnaast één keer in beeld om zelf te bezorgen (bv. via WhatsApp). Het
// persoonlijke wachtwoord kent alleen de gebruiker zelf; het gaat nooit per mail.
import { useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import type { AdminRole, AdminRights, AdminUser, Association, GarageEvent, InviteResult } from "../../garage/api";
import { garage, type UserInput } from "../../garage/client";
import { accessOf } from "../../garage/regels";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { CopyButton, PanelHead, ROLE_HINTS, ROLE_LABELS, associationName, useLoad } from "./ui";

const ROLES: AdminRole[] = ["hoofdbeheerder", "garage_beheerder", "alleen_lezen"];

type Draft = {
  name: string;
  email: string;
  role: AdminRole;
  associationId: string;
  years: string[];
  allYears: boolean;
  allWijken: boolean;
  allExport: boolean;
  joint: boolean;
};
const emptyDraft: Draft = { name: "", email: "", role: "garage_beheerder", associationId: "", years: [], allYears: false, allWijken: false, allExport: false, joint: false };

const draftOf = (u: AdminUser): Draft => ({
  name: u.name,
  email: u.email,
  role: u.role,
  associationId: u.associationId ?? "",
  years: u.rights.events ?? [],
  allYears: u.rights.alle_jaren === true,
  allWijken: u.rights.alle_wijken_lezen === true,
  allExport: u.rights.alle_wijken_exporteren === true,
  joint: u.rights.gezamenlijke_communicatie === true,
});

function inputOf(d: Draft): UserInput {
  const rights: AdminRights = {};
  if (d.role !== "hoofdbeheerder") {
    if (d.years.length) rights.events = d.years;
    if (d.allYears) rights.alle_jaren = true;
    if (d.allWijken && d.role === "garage_beheerder") rights.alle_wijken_lezen = true;
    if (d.allWijken && d.allExport && d.role === "garage_beheerder") rights.alle_wijken_exporteren = true;
    if (d.joint && d.role === "garage_beheerder") rights.gezamenlijke_communicatie = true;
  }
  return { name: d.name.trim(), email: d.email.trim(), role: d.role, associationId: d.role === "hoofdbeheerder" ? null : d.associationId || null, rights };
}

// Stand van het account in gewone woorden: uitgenodigd, geactiveerd of gedeactiveerd.
function accountBadge(u: AdminUser) {
  if (!u.active) return <span className="badge badge-bad">Gedeactiveerd</span>;
  if (u.activated) return <span className="badge badge-ok">Geactiveerd</span>;
  if (u.inviteExpiresAt) return <span className="badge badge-warn">Uitgenodigd</span>;
  return <span className="badge badge-bad">Uitnodiging verlopen</span>;
}

// Verzendstatus van de laatste uitnodigingsmail; alleen zolang die nog iets betekent (niet geactiveerd, of een
// nieuwe code voor een geactiveerd account die nog open staat).
function mailLine(u: AdminUser) {
  const m = u.inviteMail;
  if (!m || !u.active || (u.activated && !u.inviteExpiresAt)) return null;
  const text: Record<typeof m.status, string> = {
    wachtend: "staat klaar, vertrekt binnen ongeveer 5 minuten",
    in_verwerking: "wordt nu verstuurd",
    aanvaard: `verstuurd op ${m.at ? formatDateTime(m.at) : "?"} (door Gmail aanvaard)`,
    mislukt: `niet verstuurd${m.error ? `: ${m.error}` : ""}. Verstuur de uitnodiging opnieuw of bezorg ze zelf`,
    onzeker: "geen bevestiging van het mailscript; misschien toch verstuurd. Vraag het na of verstuur opnieuw",
    geannuleerd: "niet verstuurd (vervangen of code al gebruikt of vervallen)",
  };
  const tone = m.status === "aanvaard" ? "ok" : m.status === "mislukt" || m.status === "onzeker" ? "bad" : "muted";
  return (
    <span className="gv-row-sub small">
      <span className={`badge badge-${tone}`}>Uitnodigingsmail</span> {text[m.status]}
    </span>
  );
}

function UserForm({ initial, associations, events, onSave, onCancel, busy, error, submitLabel }: {
  initial: Draft;
  associations: Association[];
  events: GarageEvent[];
  onSave: (input: UserInput) => void;
  onCancel: () => void;
  busy: boolean;
  error: string | null;
  submitLabel: string;
}) {
  const [d, setD] = useState(initial);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((x) => ({ ...x, [key]: value }));
  const toggleYear = (id: string) => set("years", d.years.includes(id) ? d.years.filter((y) => y !== id) : [...d.years, id]);
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    onSave(inputOf(d));
  };
  return (
    <form className="gv-card gv-form" onSubmit={submit}>
      <div className="gv-grid">
        <label className="field">
          <span>Naam</span>
          <input value={d.name} onChange={(e) => set("name", e.target.value)} required />
        </label>
        <label className="field">
          <span>E-mailadres</span>
          <input type="email" value={d.email} onChange={(e) => set("email", e.target.value)} required />
          <small className="muted">Daarmee meldt de gebruiker zich aan. De uitnodiging met de activatiecode wordt naar dit adres gemaild; een wachtwoord nooit.</small>
        </label>
        <label className="field">
          <span>Rol</span>
          <select value={d.role} onChange={(e) => set("role", e.target.value as AdminRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <small className="muted">{ROLE_HINTS[d.role]}</small>
        </label>
        {d.role !== "hoofdbeheerder" && (
          <label className="field">
            <span>Wijkvereniging</span>
            <select value={d.associationId} onChange={(e) => set("associationId", e.target.value)} required>
              <option value="">Kies een wijk</option>
              {associations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {d.role !== "hoofdbeheerder" && (
        <fieldset className="gv-rights">
          <legend>Toegang tot Garageverkoop</legend>
          <p className="muted small">
            Toegekende jaren:{" "}
            {d.allYears ? "alle jaren, ook toekomstige." : d.years.length === 0 ? "nog geen jaar aangevinkt = geen toegang." : "alleen de aangevinkte jaren."}
          </p>
          <div className="gv-checks">
            {events.map((e) => (
              <label className="check" key={e.id}>
                <input type="checkbox" checked={d.allYears || d.years.includes(e.id)} disabled={d.allYears} onChange={() => toggleYear(e.id)} />
                <span>{e.year}</span>
              </label>
            ))}
            {events.length === 0 && <span className="muted small">Er zijn nog geen jaren.</span>}
          </div>
          <label className="check">
            <input type="checkbox" checked={d.allYears} onChange={(e) => set("allYears", e.target.checked)} />
            <span>Alle jaren, ook toekomstige edities</span>
          </label>
          <p className="muted small">Alleen aanzetten als deze persoon elk jaar opnieuw mee beheert. Anders vink je elk jaar apart aan.</p>
          {d.role === "garage_beheerder" && (
            <>
              <label className="check">
                <input type="checkbox" checked={d.allWijken} onChange={(e) => set("allWijken", e.target.checked)} />
                <span>Persoonsgegevens van alle wijken zien</span>
              </label>
              <p className="muted small">Standaard ziet iemand alleen de deelnemers van de eigen wijk. Zet dit alleen aan als de privacyafspraken tussen de wijken het toelaten.</p>
              {d.allWijken && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={d.allExport} onChange={(e) => set("allExport", e.target.checked)} />
                    <span>Gegevens van alle wijken ook exporteren</span>
                  </label>
                  <p className="muted small">Zonder dit vinkje exporteert deze persoon alleen de eigen wijk, ook al ziet hij de andere wijk.</p>
                </>
              )}
              <label className="check">
                <input type="checkbox" checked={d.joint} onChange={(e) => set("joint", e.target.checked)} />
                <span>Gezamenlijke communicatie naar alle wijken</span>
              </label>
              <p className="muted small">Mails naar de deelnemers van beide wijken tegelijk. Dit mag alleen volgens de gezamenlijke privacyafspraken tussen Oosthoek en Hemelrijk.</p>
            </>
          )}
        </fieldset>
      )}
      <div className="gv-save">
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? "Bezig…" : submitLabel}
        </button>
        <button type="button" className="btn btn-small btn-quiet" onClick={onCancel}>
          Annuleren
        </button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}

// De uitnodiging: de mail vertrekt automatisch; code en link staan daarnaast alleen nu in beeld om zelf te bezorgen.
// Het bericht bevat de code, nooit een wachtwoord.
function Invitation({ result, associations, onClose }: { result: InviteResult; associations: Association[]; onClose: () => void }) {
  const { user, code, expiresAt } = result;
  const link = `${window.location.origin}/beheer/?code=${encodeURIComponent(code.replace(/-/g, ""))}#activeren`;
  const wijk = user.associationId ? associationName(associations, user.associationId) : "Wijkvereniging Oosthoek";
  const message = [
    `Beste ${user.name},`,
    "",
    user.role === "hoofdbeheerder"
      ? "Je krijgt toegang tot het beheer van de website van Wijkvereniging Oosthoek."
      : `Je krijgt toegang tot de Garageverkoop in het beheer van de website van Wijkvereniging Oosthoek, voor ${wijk}.`,
    "",
    `1. Open deze link: ${link}`,
    `2. Staat de code er niet al in, typ dan deze activatiecode: ${code}`,
    "3. Je krijgt dan één keer je persoonlijke wachtwoord te zien. Kopieer het meteen en bewaar het, bijvoorbeeld in je wachtwoordbeheerder of laat je browser het onthouden.",
    `4. Daarna meld je je aan op ${window.location.origin}/beheer/: kies "Persoonlijk account" en vul dit e-mailadres (${user.email}) en dat wachtwoord in.`,
    "",
    `De code is geldig tot ${formatDateTime(expiresAt)} en kan maar één keer gebruikt worden. Geef hem niet door aan anderen.`,
  ].join("\n");
  return (
    <section className="panel gv-invite" aria-labelledby="gu-invite">
      <h2 id="gu-invite">Uitnodiging voor {user.name}</h2>
      {result.mail === "wachtrij" ? (
        <p className="note note-ok">
          De uitnodigingsmail staat klaar en vertrekt automatisch binnen ongeveer 5 minuten vanaf vzwoosthoek@gmail.com naar <strong>{user.email}</strong>. De
          verzendstatus zie je in de lijst hieronder.
        </p>
      ) : (
        <p className="note note-warn">De mailkoppeling is niet ingesteld: er vertrekt geen mail. Bezorg de uitnodiging hieronder zelf.</p>
      )}
      <p className="note">
        Liever ook zelf bezorgen, bijvoorbeeld via WhatsApp? Gebruik dan hieronder dezelfde code. Je ziet ze nu één keer; een nieuwe uitnodiging maakt ze
        ongeldig.
      </p>
      <dl className="gv-facts">
        <div>
          <dt>Activatiecode</dt>
          <dd>
            <code className="gv-code">{code}</code> <CopyButton text={code} />
          </dd>
        </div>
        <div>
          <dt>Geldig tot</dt>
          <dd>{formatDateTime(expiresAt)} (72 uur, één keer te gebruiken)</dd>
        </div>
        <div className="gv-wide">
          <dt>Link met de code</dt>
          <dd className="gv-copy">
            <input readOnly value={link} aria-label="Activatielink" onFocus={(e) => e.currentTarget.select()} />
            <CopyButton text={link} label="Link kopiëren" />
          </dd>
        </div>
      </dl>
      <label className="field">
        <span>Bericht om zelf te bezorgen (zonder wachtwoord)</span>
        <textarea readOnly rows={11} value={message} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="actions">
        <CopyButton text={message} label="Bericht kopiëren" small={false} />
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
          Delen via WhatsApp
        </a>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          Sluiten
        </button>
      </div>
    </section>
  );
}

export function Gebruikers() {
  const users = useLoad(() => garage.users(), []);
  const associations = useLoad(() => garage.associations(), []);
  const events = useLoad(() => garage.events(), []);
  const log = useLoad(() => garage.userLog(), []);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const action = useAction();
  const legacy = useAction();

  useEffect(() => {
    if (invite) document.getElementById("gu-invite")?.scrollIntoView({ block: "start" });
  }, [invite]);

  const list = users.data?.users ?? [];
  const wijken = associations.data ?? [];

  async function save(id: number | null, input: UserInput) {
    if (id === null) {
      const created = await action.run(() => garage.createUser(input));
      if (created) {
        setEditing(null);
        setInvite(created);
        await users.reload();
      }
    } else if (await action.run(() => garage.saveUser(id, input))) {
      setEditing(null);
      await users.reload();
    }
  }

  async function sendInvite(u: AdminUser) {
    const question = u.activated
      ? `${u.name} een nieuwe activatiecode mailen (${u.email})? Na het activeren werkt het huidige wachtwoord niet meer.`
      : `De uitnodiging opnieuw versturen naar ${u.email}? De vorige activatiecode wordt meteen ongeldig.`;
    if (!window.confirm(question)) return;
    const result = await action.run(() => garage.invite(u.id));
    if (result) {
      setInvite(result);
      await users.reload();
    }
  }

  async function setActive(u: AdminUser, active: boolean) {
    if (!active && !window.confirm(`${u.name} deactiveren? De gebruiker wordt meteen afgemeld en kan niet meer aanmelden.`)) return;
    if (await action.run(() => garage.saveUser(u.id, { active }))) await users.reload();
  }

  async function revoke(u: AdminUser) {
    if (!window.confirm(`Alle lopende aanmeldingen van ${u.name} intrekken? De gebruiker moet opnieuw aanmelden (het wachtwoord blijft hetzelfde; wil je dat het niet meer werkt, deactiveer dan het account).`)) return;
    if (await action.run(() => garage.revoke(u.id))) await users.reload();
  }

  async function toggleLegacy(on: boolean) {
    const question = on
      ? "Het gedeelde verenigingswachtwoord weer laten werken?"
      : "Het gedeelde verenigingswachtwoord uitzetten? Wie er nu mee aangemeld is, wordt meteen afgemeld. Zorg dat minstens één hoofdbeheerder een persoonlijk account heeft en daarmee kan aanmelden.";
    if (!window.confirm(question)) return;
    if (await legacy.run(() => garage.setLegacyLogin(on))) await users.reload();
  }

  return (
    <>
      {invite && <Invitation result={invite} associations={wijken} onClose={() => setInvite(null)} />}

      <section className="panel" aria-labelledby="gu-title">
        <PanelHead id="gu-title" title="Gebruikersbeheer" hint="Elke gebruiker krijgt een eigen account met een rol. De uitnodiging met een eenmalige code gaat automatisch per mail; het wachtwoord kiest het systeem en wordt nooit gemaild.">
          {editing === null && (
            <button type="button" className="btn btn-small" onClick={() => setEditing("new")}>
              <Plus size={15} aria-hidden="true" />
              Gebruiker aanmaken
            </button>
          )}
        </PanelHead>
        {editing === "new" && (
          <UserForm
            initial={emptyDraft}
            associations={wijken}
            events={events.data ?? []}
            busy={action.busy}
            error={action.error}
            submitLabel="Aanmaken en uitnodigen"
            onCancel={() => setEditing(null)}
            onSave={(input) => void save(null, input)}
          />
        )}
        <ErrorNote>{users.error ?? (editing === null ? action.error : null)}</ErrorNote>
        {!users.data && !users.error && <p className="muted">Gebruikers laden…</p>}
        {users.data && list.length === 0 && <p className="empty">Nog geen persoonlijke accounts. Je meldt je nu aan met het verenigingswachtwoord.</p>}
        <ul className="gv-rows">
          {list.map((u) => (
            <li key={u.id} className="gv-user">
              <div className="gv-row gv-row-plain">
                <div className="gv-row-main">
                  <div className="gv-row-head">
                    <strong>{u.name}</strong>
                    <span className="badge badge-muted">{ROLE_LABELS[u.role]}</span>
                    {accountBadge(u)}
                  </div>
                  <span className="gv-row-sub">
                    {u.email}
                    {u.associationId && ` · ${associationName(wijken, u.associationId)}`}
                  </span>
                  <ul className="access-chips" aria-label={`Toegang van ${u.name}`}>
                    {accessOf(u).map((a) => (
                      <li key={a.event} className={a.level === "geen" ? "is-none" : undefined}>
                        <strong>{a.event}</strong> {a.text}
                      </li>
                    ))}
                  </ul>
                  <span className="gv-row-sub muted small">
                    Laatste aanmelding: {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "nog nooit"}
                    {u.inviteExpiresAt && ` · activatiecode geldig tot ${formatDateTime(u.inviteExpiresAt)}`}
                  </span>
                  {mailLine(u)}
                </div>
                <div className="actions gv-row-actions">
                  <button type="button" className="btn btn-small btn-quiet" onClick={() => setEditing(editing === u.id ? null : u.id)}>
                    Wijzigen
                  </button>
                  {u.active && (
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={action.busy || u.inviteMail?.status === "in_verwerking"}
                      title={u.inviteMail?.status === "in_verwerking" ? "De vorige uitnodigingsmail wordt nu verstuurd" : undefined}
                      onClick={() => void sendInvite(u)}
                    >
                      {u.activated ? "Toegang herstellen (nieuwe code per mail)" : "Uitnodiging opnieuw versturen"}
                    </button>
                  )}
                  {u.active && u.activated && (
                    <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void revoke(u)}>
                      Toegang intrekken
                    </button>
                  )}
                  {u.active ? (
                    <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void setActive(u, false)}>
                      Deactiveren
                    </button>
                  ) : (
                    <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => void setActive(u, true)}>
                      Activeren
                    </button>
                  )}
                </div>
              </div>
              {editing === u.id && (
                <UserForm
                  initial={draftOf(u)}
                  associations={wijken}
                  events={events.data ?? []}
                  busy={action.busy}
                  error={action.error}
                  submitLabel="Opslaan"
                  onCancel={() => setEditing(null)}
                  onSave={(input) => void save(u.id, input)}
                />
              )}
            </li>
          ))}
        </ul>
        <p className="muted small">
          Rol en rechten gelden bij de volgende aanvraag van de gebruiker. Deactiveren en "Toegang intrekken" melden de gebruiker meteen af.
        </p>
      </section>

      {users.data && (
        <section className="panel" aria-labelledby="gu-legacy">
          <h2 id="gu-legacy">Verenigingswachtwoord</h2>
          <p className="muted">
            Het gedeelde wachtwoord van de vereniging meldt aan als hoofdbeheerder, zonder e-mailadres.{" "}
            <span className={`badge badge-${users.data.settings.legacyLogin ? "warn" : "ok"}`}>{users.data.settings.legacyLogin ? "Staat aan" : "Staat uit"}</span>
          </p>
          <p className="note">
            Zet het pas uit als minstens één hoofdbeheerder een geactiveerd persoonlijk account heeft. Wie nu met het verenigingswachtwoord werkt, wordt dan
            meteen afgemeld. Je kunt het later weer aanzetten, maar alleen als je nog met een persoonlijk account kunt aanmelden.
          </p>
          <button type="button" className="btn" disabled={legacy.busy} onClick={() => void toggleLegacy(!users.data!.settings.legacyLogin)}>
            {users.data.settings.legacyLogin ? "Verenigingswachtwoord uitzetten" : "Verenigingswachtwoord weer aanzetten"}
          </button>
          <ErrorNote>{legacy.error}</ErrorNote>
        </section>
      )}

      <section className="panel" aria-labelledby="gu-log">
        <h2 id="gu-log">Logboek</h2>
        <p className="muted small">Aanmeldingen, uitnodigingen en wijzigingen aan accounts en Garageverkoop. Zonder gegevens van deelnemers. De laatste 500 gebeurtenissen.</p>
        <ErrorNote>{log.error}</ErrorNote>
        {log.data && log.data.length === 0 && <p className="empty">Nog geen gebeurtenissen.</p>}
        <ul className="gv-log">
          {(log.data ?? []).slice(0, 100).map((l) => (
            <li key={l.id}>
              <span className="muted small">{formatDateTime(l.at)}</span> <strong>{l.action}</strong>
              {l.target && <span className="muted small"> · {l.target}</span>}
              <span className="muted small"> · {l.userName ?? "verenigingswachtwoord of bezoeker"}</span>
            </li>
          ))}
        </ul>
        {(log.data?.length ?? 0) > 100 && <p className="muted small">De laatste 100 van {log.data!.length} getoond.</p>}
      </section>
    </>
  );
}

// Gebruikersbeheer (alleen hoofdbeheerder; opdracht §13-§14): accounts aanmaken, uitnodigen, (de)activeren en de toegang
// intrekken. De activatiecode staat maar één keer in beeld; het persoonlijke wachtwoord kent alleen de gebruiker zelf.
import { useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import type { AdminRole, AdminRights, AdminUser, Association, GarageEvent, InviteResult } from "../../garage/api";
import { garage, type UserInput } from "../../garage/client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { CopyButton, PanelHead, ROLE_HINTS, ROLE_LABELS, associationName, useLoad } from "./ui";

const ROLES: AdminRole[] = ["hoofdbeheerder", "garage_beheerder", "alleen_lezen"];

type Draft = { name: string; email: string; role: AdminRole; associationId: string; years: string[]; allWijken: boolean; joint: boolean };
const emptyDraft: Draft = { name: "", email: "", role: "garage_beheerder", associationId: "", years: [], allWijken: false, joint: false };

const draftOf = (u: AdminUser): Draft => ({
  name: u.name,
  email: u.email,
  role: u.role,
  associationId: u.associationId ?? "",
  years: u.rights.events ?? [],
  allWijken: u.rights.alle_wijken_lezen === true,
  joint: u.rights.gezamenlijke_communicatie === true,
});

function inputOf(d: Draft): UserInput {
  const rights: AdminRights = {};
  if (d.role !== "hoofdbeheerder") {
    if (d.years.length) rights.events = d.years;
    if (d.allWijken && d.role === "garage_beheerder") rights.alle_wijken_lezen = true;
    if (d.joint && d.role === "garage_beheerder") rights.gezamenlijke_communicatie = true;
  }
  return { name: d.name.trim(), email: d.email.trim(), role: d.role, associationId: d.role === "hoofdbeheerder" ? null : d.associationId || null, rights };
}

// Toegang per evenement, in gewone woorden (de server past dezelfde regels toe: src/garage/regels.ts).
type Access = { event: string; text: string; level: "volledig" | "beperkt" | "geen" };
function accessOf(u: AdminUser): Access[] {
  if (u.role === "hoofdbeheerder") return [{ event: "Alle evenementen", text: "en alle onderdelen van de vereniging", level: "volledig" }];
  const years = u.rights.events?.length ? `jaren ${u.rights.events.map((y) => y.replace("garageverkoop-", "")).join(", ")}` : "alle jaren";
  const garageText =
    u.role === "alleen_lezen"
      ? `· alleen lezen · ${years}`
      : [
          "· beheren",
          years,
          u.rights.alle_wijken_lezen ? "gegevens van alle wijken" : "gegevens van de eigen wijk",
          u.rights.gezamenlijke_communicatie ? "ook gezamenlijke mails" : "",
        ]
          .filter(Boolean)
          .join(" · ");
  return [
    { event: "Garageverkoop", text: garageText, level: "beperkt" },
    { event: "Andere evenementen en verenigingsbeheer", text: "· geen toegang", level: "geen" },
  ];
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
          <small className="muted">Daarmee meldt de gebruiker zich aan. Er wordt niets naar dit adres gemaild.</small>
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
            Toegekende jaren: {d.years.length === 0 ? "geen vinkje = alle Garageverkoopjaren." : "alleen de aangevinkte jaren."}
          </p>
          <div className="gv-checks">
            {events.map((e) => (
              <label className="check" key={e.id}>
                <input type="checkbox" checked={d.years.includes(e.id)} onChange={() => toggleYear(e.id)} />
                <span>{e.year}</span>
              </label>
            ))}
            {events.length === 0 && <span className="muted small">Er zijn nog geen jaren.</span>}
          </div>
          {d.role === "garage_beheerder" && (
            <>
              <label className="check">
                <input type="checkbox" checked={d.allWijken} onChange={(e) => set("allWijken", e.target.checked)} />
                <span>Persoonsgegevens van alle wijken zien</span>
              </label>
              <p className="muted small">Standaard ziet iemand alleen de deelnemers van de eigen wijk. Zet dit alleen aan als de privacyafspraken tussen de wijken het toelaten.</p>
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

// De uitnodiging: code en link staan alleen nu in beeld. Het berichtje bevat de code, nooit een wachtwoord.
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
    `4. Daarna meld je je aan op ${window.location.origin}/beheer/ met dit e-mailadres (${user.email}) en dat wachtwoord.`,
    "",
    `De code is geldig tot ${formatDateTime(expiresAt)} en kan maar één keer gebruikt worden. Geef hem niet door aan anderen.`,
  ].join("\n");
  return (
    <section className="panel gv-invite" aria-labelledby="gu-invite">
      <h2 id="gu-invite">Uitnodiging voor {user.name}</h2>
      <p className="note">Deze code en link zie je nu één keer. Kopieer ze voor je dit scherm sluit; later kun je een nieuwe uitnodiging maken (die maakt deze ongeldig).</p>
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
        <span>Bericht om te bezorgen (zonder wachtwoord)</span>
        <textarea readOnly rows={11} value={message} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="actions">
        <CopyButton text={message} label="Bericht kopiëren" small={false} />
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
    if (!window.confirm(`Nieuwe uitnodiging voor ${u.name}? Een eerdere, nog niet gebruikte code wordt ongeldig.`)) return;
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
        <PanelHead id="gu-title" title="Gebruikersbeheer" hint="Elke gebruiker krijgt een eigen account met een rol. Uitnodigen gaat met een eenmalige code; het wachtwoord kiest het systeem.">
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
                    {u.active ? (
                      u.activated ? (
                        <span className="badge badge-ok">Actief</span>
                      ) : (
                        <span className="badge badge-warn">Nog niet geactiveerd</span>
                      )
                    ) : (
                      <span className="badge badge-bad">Gedeactiveerd</span>
                    )}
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
                    {u.inviteExpiresAt && ` · uitnodiging open tot ${formatDateTime(u.inviteExpiresAt)}`}
                  </span>
                </div>
                <div className="actions gv-row-actions">
                  <button type="button" className="btn btn-small btn-quiet" onClick={() => setEditing(editing === u.id ? null : u.id)}>
                    Wijzigen
                  </button>
                  {u.active && (
                    <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void sendInvite(u)}>
                      {u.activated ? "Toegang herstellen (nieuwe code)" : "Nieuwe uitnodiging"}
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

// Aanmelden (persoonlijk account of verenigingswachtwoord, duidelijk gescheiden) en Gebruikersbeheer (accountstatus,
// verzendstatus van de uitnodigingsmail, handmatig bezorgen). Nagebootste API, uitsluitend fictieve gegevens; er wordt
// niets verstuurd. Beheer op de preview van de build (5174), zoals beheer-overzicht.spec.ts.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { mockIk } from "./beheer-ik";

const BEHEER = "http://127.0.0.1:5174/beheer/";
const SHOTS = process.env.SCHERMEN_MAP;
// Willekeurige proefwaarde per run, geen echt wachtwoord.
const PROEF = randomUUID();

const user = (id: number, over: Record<string, unknown>) => ({
  id, name: `Fictief ${id}`, email: `fictief${id}@example.org`, role: "garage_beheerder", associationId: "hemelrijk",
  rights: {}, active: true, activated: false, createdAt: "2026-11-30T09:00:00.000Z", activatedAt: null, lastLoginAt: null,
  deactivatedAt: null, inviteExpiresAt: null, inviteMail: null, ...over,
});
const USERS = [
  user(1, { name: "Fictieve Uitgenodigde", inviteExpiresAt: "2026-12-03T09:00:00.000Z", inviteMail: { status: "aanvaard", createdAt: "2026-11-30T09:00:00.000Z", at: "2026-11-30T09:04:00.000Z", error: null } }),
  user(2, { name: "Fictieve Actieve", role: "hoofdbeheerder", associationId: null, activated: true, lastLoginAt: "2026-11-30T10:00:00.000Z", inviteMail: { status: "aanvaard", createdAt: "2026-11-29T09:00:00.000Z", at: "2026-11-29T09:03:00.000Z", error: null } }),
  user(3, { name: "Fictieve Gestopte", active: false, activated: true }),
  user(4, { name: "Fictieve Laatkomer", role: "alleen_lezen", associationId: "oosthoek", inviteMail: { status: "mislukt", createdAt: "2026-11-20T09:00:00.000Z", at: null, error: "Dagquotum bereikt" } }),
];
const WIJKEN = [
  { id: "oosthoek", name: "Wijkvereniging Oosthoek", prefix: "O" },
  { id: "hemelrijk", name: "Wijk Hemelrijk", prefix: "H" },
];

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test("aanmelden: persoonlijk account en verenigingswachtwoord gescheiden; bij het verenigingswachtwoord gaat er geen e-mailadres mee", async ({ page }) => {
  let loggedIn = false;
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/**", (r) => r.fulfill({ status: 404, json: { error: "NIET_GEVONDEN", message: "Niet nagebootst." } }));
  await page.route("**/api/beheer/ik", (r) =>
    loggedIn
      ? r.fulfill({ json: { id: null, name: "Verenigingswachtwoord", email: null, role: "hoofdbeheerder", associationId: null, associationName: null, rights: {}, legacy: true } })
      : r.fulfill({ status: 401, json: { error: "NIET_INGELOGD", message: "Log opnieuw in." } }),
  );
  await page.route("**/api/beheer/login", async (r) => {
    bodies.push(r.request().postDataJSON());
    loggedIn = true;
    await r.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BEHEER);
  const personal = page.getByRole("radio", { name: /Persoonlijk account/ });
  const legacy = page.getByRole("radio", { name: /Verenigingswachtwoord/ });
  await expect(personal).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("E-mailadres")).toBeVisible();
  await shot(page, "aanmelden-persoonlijk-390");
  await legacy.click();
  await expect(legacy).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("E-mailadres")).toHaveCount(0);
  await shot(page, "aanmelden-vereniging-390");
  await page.getByLabel("Verenigingswachtwoord", { exact: true }).fill(PROEF);
  await page.getByRole("button", { name: "Inloggen met verenigingswachtwoord" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(Object.keys(bodies[0])).toEqual(["password"]);
  // De browser onthoudt de gekozen manier.
  loggedIn = false;
  await page.reload();
  await expect(page.getByRole("radio", { name: /Verenigingswachtwoord/ })).toHaveAttribute("aria-checked", "true");
  // Persoonlijk account: e-mailadres verplicht en meegestuurd.
  await page.getByRole("radio", { name: /Persoonlijk account/ }).click();
  await page.getByLabel("E-mailadres").fill("fictief1@example.org");
  await page.getByLabel("Persoonlijk wachtwoord").fill(PROEF);
  await page.getByRole("button", { name: "Inloggen met persoonlijk account" }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1].email).toBe("fictief1@example.org");
});

for (const width of [1280, 390]) {
  test(`gebruikersbeheer ${width}px: status per account en uitnodigingsmail; na aanmaken melding van de mail en handmatig bezorgen`, async ({ page }) => {
    const created: unknown[] = [];
    await page.route("**/api/**", (r) => r.fulfill({ json: [] }));
    await mockIk(page);
    await page.route("**/api/beheer/gebruikers", async (r) => {
      if (r.request().method() === "POST") {
        created.push(r.request().postDataJSON());
        const u = user(5, { name: "Fictieve Nieuwe", email: "nieuw@example.org", inviteExpiresAt: "2026-12-03T12:00:00.000Z", inviteMail: { status: "wachtend", createdAt: "2026-11-30T12:00:00.000Z", at: null, error: null } });
        return r.fulfill({ status: 201, json: { user: u, code: "ABCD-EFGH-JKLM", expiresAt: "2026-12-03T12:00:00.000Z", link: "x", mail: "wachtrij" } });
      }
      return r.fulfill({ json: { users: USERS, settings: { legacyLogin: true } } });
    });
    await page.route("**/api/beheer/garage/wijken", (r) => r.fulfill({ json: WIJKEN }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BEHEER}#gebruikers`);
    const row = (name: string) => page.locator(".gv-user", { hasText: name });
    await expect(row("Fictieve Uitgenodigde").locator(".badge", { hasText: "Uitgenodigd" })).toBeVisible();
    await expect(row("Fictieve Uitgenodigde")).toContainText("verstuurd op");
    await expect(row("Fictieve Uitgenodigde").getByRole("button", { name: "Uitnodiging opnieuw versturen" })).toBeVisible();
    await expect(row("Fictieve Actieve").locator(".badge", { hasText: "Geactiveerd" })).toBeVisible();
    await expect(row("Fictieve Actieve")).not.toContainText("Uitnodigingsmail");
    await expect(row("Fictieve Gestopte").locator(".badge", { hasText: "Gedeactiveerd" })).toBeVisible();
    await expect(row("Fictieve Laatkomer").locator(".badge", { hasText: "Uitnodiging verlopen" })).toBeVisible();
    await expect(row("Fictieve Laatkomer")).toContainText("Dagquotum bereikt");
    await shot(page, `gebruikers-lijst-${width}`);
    await page.getByRole("button", { name: "Gebruiker aanmaken" }).click();
    await page.getByLabel("Naam").fill("Fictieve Nieuwe");
    await page.getByRole("textbox", { name: /^E-mailadres/ }).fill("nieuw@example.org");
    await page.getByLabel("Wijkvereniging").selectOption("hemelrijk");
    await page.getByRole("button", { name: "Aanmaken en uitnodigen" }).click();
    await expect(page.getByText("De uitnodigingsmail staat klaar en vertrekt automatisch")).toBeVisible();
    expect(created).toHaveLength(1);
    await expect(page.locator(".gv-code")).toHaveText("ABCD-EFGH-JKLM");
    const whatsapp = page.getByRole("link", { name: "Delen via WhatsApp" });
    expect(await whatsapp.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=.*ABCD-EFGH-JKLM/);
    const message = await page.getByLabel("Bericht om zelf te bezorgen (zonder wachtwoord)").inputValue();
    expect(message).toContain("Persoonlijk account");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, `gebruikers-uitnodiging-${width}`);
  });
}

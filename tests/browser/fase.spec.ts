// Beide evenementfasen aantoonbaar getest, onafhankelijk van de kalenderdatum (zie tests/browser/fase.ts).
import { ACTIEF, AFGESLOTEN, expect, test } from "./fase";

test.describe("actief evenement", () => {
  test.use({ fase: ACTIEF });
  test("volledige Sinterklaaswebsite: hero, menu met cadeauactie, geen bedankpagina", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".hero-illustration img")).toBeVisible();
    await expect(page.locator("#farewell-title")).toHaveCount(0);
    await page.goto("/#/cadeauactie");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page).not.toHaveTitle(/^Bedankt/);
  });
});

test.describe("afgesloten evenement", () => {
  test.use({ fase: AFGESLOTEN });
  test("bedankpagina met menu Bedankt en Kleurplatengalerij; geen hero en geen inschrijving", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#farewell-title")).toBeVisible();
    await expect(page.locator(".hero-illustration")).toHaveCount(0);
    await expect(page).toHaveTitle(/^Bedankt · Sinterklaas Oosthoek 2026/);
    const nav = page.getByRole("navigation").first();
    await expect(nav.getByRole("link", { name: "Bedankt" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Kleurplatengalerij" })).toBeVisible();
    // Ook een rechtstreekse link naar de cadeauactie toont de bedankpagina, geen formulier.
    await page.goto("/#/cadeauactie");
    await expect(page.locator("#farewell-title")).toBeVisible();
    await expect(page.locator("form")).toHaveCount(0);
  });
});

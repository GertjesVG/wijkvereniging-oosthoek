// Evenementfase in de browsertests, los van de kalenderdatum.
// GET /api/evenement (server/evenement.ts) beslist of bezoekers de volledige Sinterklaaswebsite of de bedankpagina zien.
// De lokale server rekent met de echte datum: na de afsluiting (28-11-2026 20.00) toont hij de bedankpagina en
// mislukken tests van de volledige website. Deze fixture zet de fase vast in elke pagina van de test-context:
// standaard ACTIEF, met `test.use({ fase: AFGESLOTEN })` de bedankpagina. Tests met een eigen browser.newContext()
// krijgen geen nagebootste fase.
import { test as base, expect } from "@playwright/test";

export type Fase = { show: "site" | "bedankt"; year: number; refreshSeconds: number };
export const ACTIEF: Fase = { show: "site", year: 2026, refreshSeconds: 3600 };
export const AFGESLOTEN: Fase = { show: "bedankt", year: 2026, refreshSeconds: 3600 };

export const test = base.extend<{ fase: Fase }>({
  fase: [ACTIEF, { option: true }],
  context: async ({ context, fase }, use) => {
    // Alleen /api/evenement zelf, niet /api/evenementen/...
    await context.route(/\/api\/evenement(\?.*)?$/, (route) => route.fulfill({ json: fase }));
    await use(context);
  },
});
export { expect };

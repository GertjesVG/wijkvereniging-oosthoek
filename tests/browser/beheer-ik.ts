// De beheerpagina vraagt eerst wie er is aangemeld (GET /api/beheer/ik); dat bepaalt het menu. De nagebootste API's van
// de beheertests melden een hoofdbeheerder aan (het verenigingswachtwoord), net als vroeger.
import type { Page } from "@playwright/test";

export const HOOFDBEHEERDER = {
  id: null,
  name: "Verenigingswachtwoord",
  email: null,
  role: "hoofdbeheerder",
  associationId: null,
  associationName: null,
  rights: {},
  legacy: true,
};

export const mockIk = (page: Page, me: Record<string, unknown> = HOOFDBEHEERDER) =>
  page.route("**/api/beheer/ik", (r) => r.fulfill({ json: me }));

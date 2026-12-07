// Wijkbeheer als installeerbare app (opdracht Gert 07-12-2026): manifest, serviceworker, versie en installatieknop.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { APP_SCOPE, OFFLINE_MESSAGE, VERSION_PLACEHOLDER, manifest, offlinePage, serviceWorker, versionOf } from "../beheer-pwa.mjs";
import { installWay, isNewer } from "../src/beheer/app.ts";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("manifest: Wijkbeheer, start en bereik /beheer/, zelfstandig venster, iconen 192, 512 en maskable", () => {
  const m = manifest();
  assert.equal(m.name, "Wijkbeheer");
  assert.equal(m.short_name, "Wijkbeheer");
  assert.equal(m.start_url, "/beheer/");
  assert.equal(m.scope, "/beheer/");
  assert.equal(m.id, APP_SCOPE);
  assert.equal(m.display, "standalone");
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(m.icons.map((i) => `${i.sizes} ${i.purpose}`), ["192x192 any", "512x512 any", "512x512 maskable"]);
  // De iconen bestaan echt en hebben de opgegeven maat (PNG: breedte en hoogte op byte 16 en 20).
  for (const icon of m.icons) {
    const file = new URL(`../public/assets/${icon.src.split("/").pop()}`, import.meta.url);
    assert.ok(existsSync(file), icon.src);
    const png = readFileSync(file);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
});

test("serviceworker: alleen navigatie, bewaart alleen offline.html, ruimt oude versies op, raakt nooit aan /api", () => {
  const sw = serviceWorker("abc123");
  assert.ok(sw.includes('const CACHE = "wijkbeheer-abc123"'));
  assert.ok(sw.includes('if (event.request.mode !== "navigate") return;'), "al de rest gaat ongemoeid naar de server");
  assert.equal((sw.match(/cache\.(add|addAll|put)\(/g) ?? []).length, 1, "één bewaaractie");
  assert.ok(sw.includes("cache.put(OFFLINE, new Response(html") && sw.includes('const OFFLINE = "offline.html"'));
  assert.ok(sw.includes("caches.delete(key)") && sw.includes('key.startsWith("wijkbeheer-") && key !== CACHE'));
  assert.ok(!/\/api|wachtwoord|password|token|cookie/i.test(sw), "geen gegevens, wachtwoorden of sleutels in de serviceworker");
  assert.ok(offlinePage().includes(OFFLINE_MESSAGE));
  assert.equal(OFFLINE_MESSAGE, "Geen internetverbinding. Controleer je verbinding en probeer opnieuw.");
});

test("versie: zelfde bestanden = zelfde versie, ander bestand = andere versie; index.html draagt de plaatshouder", () => {
  assert.equal(versionOf(["b.js", "a.css"]), versionOf(["a.css", "b.js"]));
  assert.notEqual(versionOf(["a.css", "b.js"]), versionOf(["a.css", "c.js"]));
  const page = text("../beheer/index.html");
  assert.ok(page.includes(`<meta name="wijkbeheer-versie" content="${VERSION_PLACEHOLDER}" />`));
  assert.ok(page.includes('<link rel="manifest" href="manifest.webmanifest" />'));
  assert.ok(page.includes('rel="apple-touch-icon"') && page.includes('name="apple-mobile-web-app-title" content="Wijkbeheer"'));
  assert.equal(isNewer("v1", "v2"), true);
  assert.equal(isNewer("v1", "v1"), false);
  assert.equal(isNewer(null, "v2"), false, "ontwikkeling: geen versie, geen melding");
  assert.equal(isNewer("v1", undefined), false);
});

test("installatieknop: in elke browser, behalve als het beheer als app geopend is", () => {
  const chrome = { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/143 Mobile Safari/537.36", platform: "Linux armv81", touchPoints: 5 };
  const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1 Mobile/15E148 Safari/604.1", platform: "iPhone", touchPoints: 5 };
  const ipad = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.1 Safari/605.1.15", platform: "MacIntel", touchPoints: 5 };
  const mac = { ...ipad, touchPoints: 0 };
  const firefox = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0", platform: "Win32", touchPoints: 0 };
  assert.equal(installWay({ ...chrome, standalone: false, prompt: true }), "knop");
  // Biedt de browser zijn eigen venster niet aan, dan blijft de knop en toont hij de weg via het browsermenu.
  assert.equal(installWay({ ...chrome, standalone: false, prompt: false }), "android");
  assert.equal(installWay({ ...chrome, standalone: true, prompt: true }), null, "geopend als app");
  assert.equal(installWay({ ...iphone, standalone: false, prompt: false }), "ios");
  assert.equal(installWay({ ...ipad, standalone: false, prompt: false }), "ios");
  assert.equal(installWay({ ...iphone, standalone: true, prompt: false }), null);
  assert.equal(installWay({ ...mac, standalone: false, prompt: false }), "computer");
  assert.equal(installWay({ ...firefox, standalone: false, prompt: false }), "computer");
  assert.deepEqual(manifest().related_applications, [{ platform: "webapp", url: "https://wijkvereniging-oosthoek.pages.dev/beheer/manifest.webmanifest" }]);
});

test("beheer blijft buiten elke cache: Cache-Control no-store op /beheer/*", () => {
  assert.ok(text("../cloudflare-pages.mjs").includes('"  Cache-Control: no-store"'));
});

// Kleurplaten en jaarafbeeldingen (src/media/regels.ts): bestandstype uit de magische bytes en de invoerregels.
import assert from "node:assert/strict";
import test from "node:test";
import { ALLOWED, LIMITS, cleanText, sniffType, validDay, validPart, validUploadId } from "../src/media/regels.ts";

const bytes = (...values) => new Uint8Array([...values, ...new Array(16).fill(0)]);
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));

test("bestandstype komt uit de eerste bytes, niet uit de naam", () => {
  assert.equal(sniffType(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(sniffType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
  assert.equal(sniffType(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBPVP8 "))), "image/webp");
  assert.equal(sniffType(bytes(...ascii("%PDF-1.7"))), "application/pdf");
  // Geen toegelaten type: GIF, HTML, SVG, een RIFF-bestand dat geen WebP is (bv. WAV), lege of te korte bestanden.
  assert.equal(sniffType(bytes(...ascii("GIF89a"))), null);
  assert.equal(sniffType(bytes(...ascii("<html><script>"))), null);
  assert.equal(sniffType(bytes(...ascii("<svg xmlns="))), null);
  assert.equal(sniffType(bytes(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVEfmt "))), null);
  assert.equal(sniffType(new Uint8Array()), null);
  assert.equal(sniffType(new Uint8Array([0xff, 0xd8])), null);
});

test("wedstrijdtekst, datum en upload-id worden nagekeken", () => {
  assert.equal(cleanText("  Kleur mee  ", 1000), "Kleur mee");
  assert.equal(cleanText("", 1000), null);
  assert.equal(cleanText("x".repeat(1001), 1000), undefined);
  assert.equal(cleanText(42, 1000), undefined);
  assert.equal(validDay("2027-11-27"), true);
  assert.equal(validDay("2027-02-30"), false);
  assert.equal(validUploadId("123e4567-e89b-42d3-a456-426614174000"), true);
  assert.equal(validUploadId("../../beelden/2026/hero"), false);
  assert.equal(validUploadId("123E4567-E89B-42D3-A456-426614174000"), false);
  assert.equal(validPart("a4"), true);
  assert.equal(validPart("groot"), false);
});

test("een kleurplaat past in één KV-bestand (25 MiB) en een foto is geen toegelaten soort meer", () => {
  assert.ok(LIMITS.colouring <= 25 * 1024 * 1024);
  assert.deepEqual(Object.keys(ALLOWED).sort(), ["a4", "colouring", "image", "preview"]);
  assert.deepEqual(ALLOWED.a4, ["application/pdf"]);
});

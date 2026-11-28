// Fotoalbums en kleurplaten (src/fotos/regels.ts): bestandstype uit de magische bytes en de publicatieregels.
import assert from "node:assert/strict";
import test from "node:test";
import { cleanText, coverOf, photoVisible, reorder, sniffType, validDay, validHash } from "../src/fotos/regels.ts";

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

test("een foto is alleen zichtbaar als foto én album gepubliceerd zijn", () => {
  assert.equal(photoVisible({ published: 1 }, { published: 1 }), true);
  assert.equal(photoVisible({ published: 0 }, { published: 1 }), false);
  assert.equal(photoVisible({ published: 1 }, { published: 0 }), false);
  assert.equal(photoVisible({ published: 1 }, null), false);
});

test("omslagfoto: de gekozen als die publiek is, anders de eerste publieke", () => {
  const photos = [
    { id: 1, published: 0 },
    { id: 2, published: 1 },
    { id: 3, published: 1 },
  ];
  assert.equal(coverOf(photos, 3)?.id, 3);
  assert.equal(coverOf(photos, 1)?.id, 2);
  assert.equal(coverOf(photos, null)?.id, 2);
  assert.equal(coverOf([{ id: 1, published: 0 }], 1), null);
});

test("volgorde: opgegeven ids eerst, onbekende weg, de rest behouden", () => {
  assert.deepEqual(reorder([1, 2, 3, 4], [3, 1]), [3, 1, 2, 4]);
  assert.deepEqual(reorder([1, 2, 3], [9, 2, 2]), [2, 1, 3]);
  assert.deepEqual(reorder([1, 2], []), [1, 2]);
});

test("onderschrift, datum en hash worden nagekeken", () => {
  assert.equal(cleanText("  Sint zwaait \u0007 ", 300), "Sint zwaait");
  assert.equal(cleanText("", 300), null);
  assert.equal(cleanText("x".repeat(301), 300), undefined);
  assert.equal(cleanText(42, 300), undefined);
  assert.equal(validDay("2027-11-27"), true);
  assert.equal(validDay("2027-02-30"), false);
  assert.equal(validHash("a".repeat(64)), true);
  assert.equal(validHash("A".repeat(64)), false);
});

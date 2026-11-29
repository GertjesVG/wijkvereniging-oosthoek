// Kleurplatengalerij (src/galerij/regels.ts): bewerkingen controleren en de rekenregels voor draaien, bijsnijden en verkleinen.
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_MASKS,
  NO_EDITS,
  cropBox,
  duplicateKey,
  fromRotated,
  outputSize,
  rotatedSize,
  toRotated,
  totalAngle,
  validEdits,
  validHash,
  validPage,
} from "../src/galerij/regels.ts";

const mask = (color = "wit") => ({ color, points: [[0.1, 0.1], [0.4, 0.1], [0.4, 0.2], [0.1, 0.2]] });

test("een bewerking zonder iets is geldig; foute waarden niet", () => {
  assert.equal(validEdits(NO_EDITS), true);
  assert.equal(validEdits({ rotate: 90, straighten: -4.5, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, masks: [mask(), mask("zwart")] }), true);
  for (const bad of [
    null,
    "x",
    { ...NO_EDITS, rotate: 45 },
    { ...NO_EDITS, straighten: 21 },
    { ...NO_EDITS, straighten: Number.NaN },
    { ...NO_EDITS, crop: { x: 0.5, y: 0, w: 0.6, h: 1 } },
    { ...NO_EDITS, crop: { x: 0, y: 0, w: 0.01, h: 1 } },
    { ...NO_EDITS, crop: { x: -0.1, y: 0, w: 0.5, h: 0.5 } },
    { ...NO_EDITS, masks: [{ color: "rood", points: mask().points }] },
    { ...NO_EDITS, masks: [{ color: "wit", points: [[0, 0], [1, 1]] }] },
    { ...NO_EDITS, masks: [{ color: "wit", points: [[0, 0], [1, 1], [9, 9]] }] },
    { ...NO_EDITS, masks: new Array(MAX_MASKS + 1).fill(mask()) },
    { ...NO_EDITS, masks: "geen lijst" },
  ])
    assert.equal(validEdits(bad), false, JSON.stringify(bad));
});

test("scan-kenmerk en pdf-pagina", () => {
  assert.equal(validHash("a".repeat(64)), true);
  assert.equal(validHash("A".repeat(64)), false);
  assert.equal(validHash("a".repeat(63)), false);
  assert.equal(validPage(null), true);
  assert.equal(validPage(1), true);
  assert.equal(validPage(0), false);
  assert.equal(validPage(1.5), false);
  assert.equal(validPage(501), false);
  // Dezelfde scan zonder pagina en als pagina 1 van een pdf zijn verschillende kunstwerkjes.
  assert.equal(duplicateKey("ab", null), "ab:0");
  assert.notEqual(duplicateKey("ab", null), duplicateKey("ab", 1));
});

test("een kwartslag wisselt breedte en hoogte; heen en terug geeft hetzelfde punt", () => {
  const quarter = totalAngle({ rotate: 90, straighten: 0 });
  const size = rotatedSize(1000, 1400, quarter);
  assert.ok(Math.abs(size.width - 1400) < 1e-9 && Math.abs(size.height - 1000) < 1e-9);
  for (const angle of [0, quarter, totalAngle({ rotate: 180, straighten: 7 }), totalAngle({ rotate: 270, straighten: -13 })]) {
    const [x, y] = toRotated(120, 860, 1000, 1400, angle);
    const [bx, by] = fromRotated(x, y, 1000, 1400, angle);
    assert.ok(Math.abs(bx - 120) < 1e-6 && Math.abs(by - 860) < 1e-6);
  }
  // Rechtzetten maakt het kader groter, zodat niets van de tekening wegvalt.
  const tilted = rotatedSize(1000, 1400, totalAngle({ rotate: 0, straighten: 5 }));
  assert.ok(tilted.width > 1000 && tilted.height > 1400);
});

test("bijsnijden en verkleinen: verhouding blijft, nooit groter dan de scan", () => {
  const box = cropBox(1000, 1400, { ...NO_EDITS, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 } });
  assert.deepEqual([box.x, box.y, box.width, box.height], [100, 280, 500, 700]);
  const big = outputSize({ width: 4000, height: 3000 }, 2000);
  assert.deepEqual([big.width, big.height], [2000, 1500]);
  const small = outputSize({ width: 800, height: 600 }, 2000);
  assert.deepEqual([small.width, small.height, small.scale], [800, 600, 1]);
});

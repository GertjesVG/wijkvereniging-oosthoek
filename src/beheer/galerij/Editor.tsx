// Bewerken van één kunstwerkje: draaien, rechtzetten, bijsnijden en persoonsgegevens afdekken, met voorvertoning.
// Geen filters of automatische aanpassingen: de tekening zelf blijft zoals het kind ze maakte.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Crop as CropIcon, EyeOff, RotateCcw, RotateCw, Save, Trash2, Undo2, X } from "lucide-react";
import { MAX_MASKS, MAX_STRAIGHTEN, NO_EDITS, fromRotated, rotatedSize, totalAngle, type Edits, type Point } from "../../galerij/regels";
import { drawEdited, type Drawing } from "./bewerken";

const VIEW_SIDE = 900;
type Mode = "bijsnijden" | "afdekken";
type Drag = { x0: number; y0: number; x1: number; y1: number };

export function Editor({
  drawing,
  initial,
  title,
  busy,
  onSave,
  onClose,
}: {
  drawing: Drawing;
  initial: Edits;
  title: string;
  busy: boolean;
  onSave: (edits: Edits) => void;
  onClose: () => void;
}) {
  const [edits, setEdits] = useState<Edits>(initial);
  const [mode, setMode] = useState<Mode>("afdekken");
  const [color, setColor] = useState<"wit" | "zwart">("wit");
  const [drag, setDrag] = useState<Drag | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const result = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  const angle = totalAngle(edits);
  const rotated = useMemo(() => rotatedSize(drawing.width, drawing.height, angle), [drawing, angle]);
  const scale = Math.min(1, VIEW_SIDE / Math.max(rotated.width, rotated.height));

  // Werkbeeld: gedraaid en met de afdekkingen, zonder bijsnijden (het kader staat erover).
  useEffect(() => {
    const canvas = drawEdited(drawing, { ...edits, crop: null }, VIEW_SIDE);
    const target = view.current;
    if (target) {
      target.width = canvas.width;
      target.height = canvas.height;
      target.getContext("2d")?.drawImage(canvas, 0, 0);
    }
    canvas.width = canvas.height = 0;
  }, [drawing, edits.rotate, edits.straighten, edits.masks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Voorvertoning van het eindresultaat (zoals bezoekers het zien), kort na de laatste wijziging.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const canvas = drawEdited(drawing, edits, 420);
      const target = result.current;
      if (target) {
        target.width = canvas.width;
        target.height = canvas.height;
        target.getContext("2d")?.drawImage(canvas, 0, 0);
      }
      canvas.width = canvas.height = 0;
    }, 150);
    return () => window.clearTimeout(timer);
  }, [drawing, edits]);

  useEffect(() => {
    dialog.current?.focus();
    const keys = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [busy, onClose]);

  // Schermpunt → punt in het gedraaide beeld (pixels van de scan).
  const toImage = (e: ReactPointerEvent) => {
    const rect = view.current!.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * rotated.width;
    const y = ((e.clientY - rect.top) / rect.height) * rotated.height;
    return { x: Math.min(Math.max(x, 0), rotated.width), y: Math.min(Math.max(y, 0), rotated.height) };
  };
  const down = (e: ReactPointerEvent) => {
    if (busy) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toImage(e);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const move = (e: ReactPointerEvent) => {
    if (!drag) return;
    const p = toImage(e);
    setDrag({ ...drag, x1: p.x, y1: p.y });
  };
  const up = () => {
    if (!drag) return;
    const x = Math.min(drag.x0, drag.x1);
    const y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    setDrag(null);
    if (w < 6 / scale || h < 6 / scale) return;
    if (mode === "bijsnijden") {
      setEdits({ ...edits, crop: { x: x / rotated.width, y: y / rotated.height, w: w / rotated.width, h: h / rotated.height } });
      return;
    }
    if (edits.masks.length >= MAX_MASKS) return;
    // De vier hoeken terug naar de oorspronkelijke scan: zo blijft de afdekking op haar plaats bij verder draaien.
    const corners: Point[] = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ].map(([px, py]) => {
      const [sx, sy] = fromRotated(px, py, drawing.width, drawing.height, angle);
      return [sx / drawing.width, sy / drawing.height];
    });
    setEdits({ ...edits, masks: [...edits.masks, { points: corners, color }] });
  };

  const turn = (step: 90 | -90) => setEdits({ ...edits, rotate: (((edits.rotate + step) % 360) + 360) % 360 as Edits["rotate"], crop: null });
  const box = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `${(r.x / rotated.width) * 100}%`,
    top: `${(r.y / rotated.height) * 100}%`,
    width: `${(r.w / rotated.width) * 100}%`,
    height: `${(r.h / rotated.height) * 100}%`,
  });
  const dragBox = drag && { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
  const crop = edits.crop && { x: edits.crop.x * rotated.width, y: edits.crop.y * rotated.height, w: edits.crop.w * rotated.width, h: edits.crop.h * rotated.height };
  const changed = JSON.stringify(edits) !== JSON.stringify(initial);

  return (
    <div className="gal-editor-backdrop" role="presentation">
      <div className="gal-editor" role="dialog" aria-modal="true" aria-labelledby="gal-editor-title" tabIndex={-1} ref={dialog}>
        <header className="gal-editor-head">
          <div>
            <h2 id="gal-editor-title">Kleurplaat bewerken</h2>
            <p className="muted small">{title}</p>
          </div>
          <button type="button" className="btn btn-small btn-quiet" onClick={onClose} disabled={busy} aria-label="Sluiten zonder opslaan">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="gal-editor-body">
          <div className="gal-editor-stage">
            <div className={`gal-editor-canvas gal-mode-${mode}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
              <canvas ref={view} aria-label="Werkbeeld: sleep een kader om bij te snijden of af te dekken" />
              {crop && mode === "bijsnijden" && <span className="gal-crop" style={box(crop)} />}
              {crop && mode !== "bijsnijden" && <span className="gal-crop gal-crop-quiet" style={box(crop)} />}
              {dragBox && <span className={mode === "bijsnijden" ? "gal-crop" : `gal-mask-draft gal-mask-${color}`} style={box(dragBox)} />}
            </div>
            <p className="muted small">
              {mode === "afdekken"
                ? "Sleep een kader over alles wat het kind herkenbaar maakt (naam, leeftijd, adres, handtekening of initialen, school of klas): dat stuk wordt volledig afgedekt in de openbare versie."
                : "Sleep een kader rond het deel van de tekening dat zichtbaar moet zijn."}
            </p>
          </div>

          <aside className="gal-editor-tools">
            <fieldset>
              <legend>Draaien en rechtzetten</legend>
              <div className="gal-row">
                <button type="button" className="btn btn-small" onClick={() => turn(-90)} disabled={busy}>
                  <RotateCcw size={15} aria-hidden="true" /> Kwartslag links
                </button>
                <button type="button" className="btn btn-small" onClick={() => turn(90)} disabled={busy}>
                  <RotateCw size={15} aria-hidden="true" /> Kwartslag rechts
                </button>
              </div>
              <label className="field">
                <span>Rechtzetten: {edits.straighten.toLocaleString("nl-BE")}°</span>
                <input
                  type="range"
                  min={-MAX_STRAIGHTEN}
                  max={MAX_STRAIGHTEN}
                  step={0.5}
                  value={edits.straighten}
                  onChange={(e) => setEdits({ ...edits, straighten: Number(e.target.value) })}
                  disabled={busy}
                />
              </label>
            </fieldset>

            <fieldset>
              <legend>Wat wil je doen?</legend>
              <div className="gal-row" role="radiogroup" aria-label="Bewerking">
                <button type="button" className={`btn btn-small ${mode === "afdekken" ? "btn-primary" : ""}`} aria-pressed={mode === "afdekken"} onClick={() => setMode("afdekken")}>
                  <EyeOff size={15} aria-hidden="true" /> Afdekken
                </button>
                <button type="button" className={`btn btn-small ${mode === "bijsnijden" ? "btn-primary" : ""}`} aria-pressed={mode === "bijsnijden"} onClick={() => setMode("bijsnijden")}>
                  <CropIcon size={15} aria-hidden="true" /> Bijsnijden
                </button>
              </div>
              {mode === "afdekken" && (
                <div className="gal-row">
                  <span className="small">Kleur:</span>
                  {(["wit", "zwart"] as const).map((c) => (
                    <label key={c} className="gal-radio">
                      <input type="radio" name="gal-kleur" checked={color === c} onChange={() => setColor(c)} /> {c}
                    </label>
                  ))}
                </div>
              )}
              {edits.masks.length > 0 && (
                <ul className="gal-masks">
                  {edits.masks.map((m, i) => (
                    <li key={i}>
                      Afdekking {i + 1} ({m.color})
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => setEdits({ ...edits, masks: edits.masks.filter((_, j) => j !== i) })} disabled={busy}>
                        <Trash2 size={14} aria-hidden="true" /> Weg
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {edits.crop && (
                <button type="button" className="btn btn-small btn-quiet" onClick={() => setEdits({ ...edits, crop: null })} disabled={busy}>
                  <CropIcon size={14} aria-hidden="true" /> Bijsnijden ongedaan maken
                </button>
              )}
            </fieldset>

            <div className="gal-result">
              <span className="small">Voorvertoning voor bezoekers</span>
              <canvas ref={result} aria-label="Voorvertoning van de openbare versie" />
            </div>

            <div className="gal-row gal-editor-actions">
              <button type="button" className="btn btn-primary" onClick={() => onSave(edits)} disabled={busy || !changed}>
                <Save size={15} aria-hidden="true" /> {busy ? "Bezig met opslaan…" : "Opslaan"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setEdits(NO_EDITS)} disabled={busy}>
                <Undo2 size={15} aria-hidden="true" /> Alles herstellen
              </button>
            </div>
            <p className="muted small">De oorspronkelijke scan blijft altijd ongewijzigd bewaard in het beheer en is nooit openbaar.</p>
          </aside>
        </div>
      </div>
    </div>
  );
}

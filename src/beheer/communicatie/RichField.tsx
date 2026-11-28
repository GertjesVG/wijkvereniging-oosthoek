// Tekstvak met eenvoudige opmaak (vet, cursief, koppeling) zonder dat iemand HTML ziet of kan plakken. Wat in het vak
// staat, wordt telkens omgezet naar "runs" (src/communicatie/inhoud.ts): alleen tekst, vet, cursief en https-links.
// Plakken voegt alleen platte tekst in. De server controleert alles nog eens (cleanContent).
import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { Bold, Italic, Link2, Link2Off } from "lucide-react";
import { safeHref, type Rich, type Run } from "../../communicatie/inhoud";
import { escapeHtml } from "../../communicatie/opmaak";

export function richToHtml(value: Rich) {
  return value
    .map((r) => {
      let html = escapeHtml(r.text).replace(/\n/g, "<br>");
      if (r.italic) html = `<i>${html}</i>`;
      if (r.bold) html = `<b>${html}</b>`;
      if (r.href) html = `<a href="${escapeHtml(r.href)}">${html}</a>`;
      return html;
    })
    .join("");
}

type Format = { bold?: boolean; italic?: boolean; href?: string };

// Leest het tekstvak terug als runs. Elementen die een browser zelf toevoegt (div, p, span) worden gewone tekst.
export function htmlToRich(root: HTMLElement): Rich {
  const runs: Run[] = [];
  const push = (text: string, f: Format) => {
    if (!text) return;
    const run: Run = { text };
    if (f.bold) run.bold = true;
    if (f.italic) run.italic = true;
    if (f.href) run.href = f.href;
    const last = runs[runs.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic && last.href === run.href) last.text += text;
    else runs.push(run);
  };
  const walk = (node: Node, f: Format) => {
    node.childNodes.forEach((child, index) => {
      if (child.nodeType === Node.TEXT_NODE) {
        push((child.textContent ?? "").replace(/ /g, " "), f);
        return;
      }
      if (!(child instanceof HTMLElement)) return;
      const tag = child.tagName;
      if (tag === "BR") return push("\n", f);
      if ((tag === "DIV" || tag === "P") && index > 0) push("\n", f);
      const weight = child.style.fontWeight;
      const next: Format = {
        bold: f.bold || tag === "B" || tag === "STRONG" || weight === "bold" || Number(weight) >= 600,
        italic: f.italic || tag === "I" || tag === "EM" || child.style.fontStyle === "italic",
        href: tag === "A" ? (safeHref(child.getAttribute("href")) ?? undefined) : f.href,
      };
      walk(child, next);
    });
  };
  walk(root, {});
  // Een afsluitend regeleinde (dat browsers soms toevoegen) telt niet.
  const last = runs[runs.length - 1];
  if (last) last.text = last.text.replace(/\n+$/, "");
  return runs.filter((r) => r.text);
}

export function RichField({
  label,
  value,
  onChange,
  disabled,
  multiline = true,
}: {
  label: string;
  value: Rich;
  onChange: (value: Rich) => void;
  disabled?: boolean;
  multiline?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const emitted = useRef<string>("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("https://");
  const [linkError, setLinkError] = useState<string | null>(null);
  const saved = useRef<Range | null>(null);

  // Alleen van buitenaf (laden, herstellen) de inhoud opnieuw zetten, niet bij elke toets: anders springt de cursor.
  useEffect(() => {
    const json = JSON.stringify(value);
    if (box.current && json !== emitted.current) {
      box.current.innerHTML = richToHtml(value);
      emitted.current = json;
    }
  }, [value]);

  const emit = () => {
    if (!box.current) return;
    const next = htmlToRich(box.current);
    emitted.current = JSON.stringify(next);
    onChange(next);
  };
  const command = (name: string, arg?: string) => {
    box.current?.focus();
    // execCommand is oud maar werkt in alle browsers en houdt de opmaak beperkt tot <b>, <i> en <a>.
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand(name, false, arg);
    emit();
  };
  const paste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, multiline ? text : text.replace(/\s*\n\s*/g, " "));
    emit();
  };
  const openLink = () => {
    const selection = window.getSelection();
    saved.current = selection && selection.rangeCount && box.current?.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    setLink("https://");
    setLinkError(null);
    setLinkOpen(true);
  };
  const applyLink = () => {
    const href = safeHref(link);
    if (!href) return setLinkError("Vul een volledig webadres in dat met https:// begint.");
    setLinkOpen(false);
    box.current?.focus();
    const selection = window.getSelection();
    if (saved.current && selection) {
      selection.removeAllRanges();
      selection.addRange(saved.current);
    }
    // Zonder geselecteerde tekst: het adres zelf als tekst invoegen.
    if (selection?.isCollapsed) document.execCommand("insertHTML", false, `<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`);
    else document.execCommand("createLink", false, href);
    emit();
  };

  return (
    <div className="rich">
      <div className="rich-top">
        <span className="rich-label">{label}</span>
        <div className="rich-tools" role="toolbar" aria-label={`Opmaak van ${label.toLowerCase()}`}>
          <button type="button" className="tool" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => command("bold")} title="Vet" aria-label="Vet">
            <Bold size={16} aria-hidden="true" />
          </button>
          <button type="button" className="tool" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => command("italic")} title="Cursief" aria-label="Cursief">
            <Italic size={16} aria-hidden="true" />
          </button>
          <button type="button" className="tool" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={openLink} title="Koppeling toevoegen" aria-label="Koppeling toevoegen">
            <Link2 size={16} aria-hidden="true" />
          </button>
          <button type="button" className="tool" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => command("unlink")} title="Koppeling weghalen" aria-label="Koppeling weghalen">
            <Link2Off size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={box}
        className="rich-box"
        role="textbox"
        aria-label={label}
        aria-multiline={multiline}
        contentEditable={!disabled}
        suppressContentEditableWarning
        onInput={emit}
        onPaste={paste}
        onKeyDown={(e) => {
          if (!multiline && e.key === "Enter") e.preventDefault();
        }}
      />
      {linkOpen && (
        <div className="rich-link">
          <label className="field">
            <span>Webadres van de koppeling</span>
            <input type="url" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyLink()} autoFocus />
          </label>
          <div className="actions">
            <button type="button" className="btn btn-small btn-primary" onClick={applyLink}>
              Koppeling toevoegen
            </button>
            <button type="button" className="btn btn-small btn-quiet" onClick={() => setLinkOpen(false)}>
              Annuleren
            </button>
          </div>
          {linkError && <p className="note note-error">{linkError}</p>}
        </div>
      )}
    </div>
  );
}

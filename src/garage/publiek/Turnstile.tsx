// Turnstile (Cloudflare) voor het Garageverkoopformulier: hetzelfde script en dezelfde werkwijze als het
// Sinterklaasformulier (src/inschrijving/RegistrationPanel.tsx). Het script laadt pas als het formulier open staat.
import { useEffect, useRef } from "react";

type TurnstileApi = {
  render(
    element: HTMLElement,
    options: { sitekey: string; language?: string; callback: (token: string) => void; "expired-callback": () => void; "error-callback": () => void },
  ): string;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
};
const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function load(): Promise<TurnstileApi> {
  const ready = api();
  if (ready) return Promise.resolve(ready);
  if (!loading) {
    loading = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        const t = api();
        if (t) resolve(t);
        else reject(new Error("Turnstile ontbreekt"));
      };
      script.onerror = () => reject(new Error("Turnstile laadt niet"));
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

export default function Turnstile({
  siteKey,
  resetSignal,
  onToken,
  onError,
}: {
  siteKey: string;
  // Verhoog dit getal om de widget opnieuw te laten beginnen (na een serverfout).
  resetSignal: number;
  onToken: (token: string | null) => void;
  onError: (message: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const handlers = useRef({ onToken, onError });
  handlers.current = { onToken, onError };

  useEffect(() => {
    let cancelled = false;
    let turnstile: TurnstileApi | null = null;
    load()
      .then((t) => {
        if (cancelled || !box.current) return;
        turnstile = t;
        widget.current = t.render(box.current, {
          sitekey: siteKey,
          language: "nl",
          callback: (token) => handlers.current.onToken(token),
          "expired-callback": () => handlers.current.onToken(null),
          "error-callback": () => {
            handlers.current.onToken(null);
            handlers.current.onError("De beveiligingscontrole kon niet starten. Laad de pagina opnieuw.");
          },
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onError("De beveiligingscontrole kon niet laden. Controleer je verbinding en laad de pagina opnieuw.");
      });
    return () => {
      cancelled = true;
      if (turnstile && widget.current) turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = api();
    if (t && widget.current) t.reset(widget.current);
  }, [resetSignal]);

  return <div ref={box} />;
}

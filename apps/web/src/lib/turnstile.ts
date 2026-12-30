interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface Challenge {
  /** Baixa o widget. Chamado no primeiro contato com o formulário, para poupar dados de quem só lê. */
  load(): void;
  token(): string;
  reset(): void;
}

export function createChallenge(container: HTMLElement, onProblem: () => void): Challenge | null {
  const siteKey = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY;
  if (!siteKey) return null;

  let started = false;
  let token = "";
  let widgetId: string | undefined;
  const clear = () => {
    token = "";
  };

  return {
    load() {
      if (started) return;
      started = true;
      container.hidden = false;
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.async = true;
      script.onload = () => {
        widgetId = window.turnstile?.render(container, {
          sitekey: siteKey,
          language: "pt-br",
          size: "flexible",
          callback: (value: string) => {
            token = value;
          },
          "expired-callback": clear,
          "error-callback": () => {
            clear();
            onProblem();
          },
        });
      };
      script.onerror = () => {
        started = false;
        script.remove();
        onProblem();
      };
      document.head.append(script);
    },
    token: () => token,
    reset() {
      clear();
      if (widgetId) window.turnstile?.reset(widgetId);
    },
  };
}

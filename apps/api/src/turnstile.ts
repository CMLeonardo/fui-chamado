import type { Config } from "./config.ts";
import type { VerifyTurnstile } from "./ports.ts";

export function createTurnstileVerifier(config: Config): VerifyTurnstile {
  // loadConfig só deixa o segredo vazio com ENVIRONMENT=local.
  if (!config.TURNSTILE_SECRET) return async () => true;
  return async (token, ip) => {
    if (!token) return false;
    try {
      const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: config.TURNSTILE_SECRET, response: token, ...(ip && { remoteip: ip }) }),
        signal: AbortSignal.timeout(10_000),
      });
      return ((await response.json()) as { success?: boolean }).success === true;
    } catch {
      return false;
    }
  };
}

import type { Config } from "./config.ts";
import type { SendEmail } from "./ports.ts";

const TIMEOUT_MS = 15_000;

function resend(config: Config): SendEmail {
  return async (email) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": email.idempotencyKey,
      },
      body: JSON.stringify({
        from: config.EMAIL_FROM,
        to: [email.to],
        reply_to: config.EMAIL_REPLY_TO || undefined,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: email.headers,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 409) {
      // Mesma chave com outro conteúdo (ex.: modelo mudou num deploy): a primeira tentativa já foi aceita.
      return (await response.text()).includes("invalid_idempotent_request") ? "sent" : "retry";
    }
    await response.body?.cancel();
    if (response.ok) return "sent";
    if (response.status === 429) return "throttled";
    if (response.status === 401 || response.status === 403) return "unauthorized";
    return response.status >= 500 || response.status === 408 ? "retry" : "rejected";
  };
}

function mailpit(config: Config): SendEmail {
  const from = /^\s*(.*?)\s*<(.+)>\s*$/.exec(config.EMAIL_FROM);
  const sender = from ? { Name: from[1]!.replace(/^"|"$/g, ""), Email: from[2]! } : { Name: "", Email: config.EMAIL_FROM };
  return async (email) => {
    const response = await fetch(new URL("/api/v1/send", config.MAILPIT_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        From: sender,
        To: [{ Email: email.to }],
        ReplyTo: config.EMAIL_REPLY_TO ? [{ Email: config.EMAIL_REPLY_TO }] : undefined,
        Subject: email.subject,
        HTML: email.html,
        Text: email.text,
        Headers: email.headers,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.ok) return "sent";
    return response.status >= 500 ? "retry" : "rejected";
  };
}

export const createEmailSender = (config: Config): SendEmail =>
  config.EMAIL_PROVIDER === "resend" ? resend(config) : mailpit(config);

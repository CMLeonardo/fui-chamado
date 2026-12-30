import type { UniversityStatus } from "@fui-chamado/shared";
import { errorMessage, getCalls, getUniversities, subscribe } from "../lib/api.ts";
import { readAcronyms, renderCalls } from "../lib/calls.ts";
import { relativeTime } from "../lib/dates.ts";
import { byId, checkedUniversities, setMessage, showState, whileBusy } from "../lib/dom.ts";
import { createChallenge } from "../lib/turnstile.ts";

const form = byId<HTMLFormElement>("signup");
const sheet = byId("signup-sheet");
const email = byId<HTMLInputElement>("email");
const emailError = byId("email-error");
const listError = byId("universities-error");
const formError = byId("form-error");

const challenge = createChallenge(byId("turnstile"), () =>
  setMessage(formError, "A verificação de segurança não carregou. Recarregue a página para tentar de novo."),
);
form.addEventListener("focusin", () => challenge?.load(), { once: true });

email.addEventListener("input", () => {
  if (email.validity.valid) {
    emailError.textContent = "";
    email.removeAttribute("aria-invalid");
  }
});
form.addEventListener("change", () => {
  if (checkedUniversities(form).length > 0) listError.textContent = "";
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  challenge?.load();
  formError.textContent = "";

  const ids = checkedUniversities(form);
  const emailOk = email.validity.valid;
  listError.textContent = ids.length > 0 ? "" : "Marque pelo menos uma universidade.";
  emailError.textContent = emailOk ? "" : "Escreva um e-mail completo, como nome@exemplo.com.";
  if (!emailOk) email.setAttribute("aria-invalid", "true");
  if (ids.length === 0) return form.querySelector<HTMLInputElement>("input[name='universityIds']")?.focus();
  if (!emailOk) return email.focus();
  if (challenge && !challenge.token()) {
    return setMessage(formError, "Espere a verificação de segurança terminar e toque de novo no botão.");
  }

  void whileBusy(byId<HTMLButtonElement>("signup-button"), "Enviando", async () => {
    try {
      await subscribe(email.value.trim(), ids, challenge?.token() ?? "");
      byId("sent-email").textContent = email.value.trim();
      showState(sheet, "sent", true);
    } catch (error) {
      setMessage(formError, errorMessage(error));
    } finally {
      challenge?.reset();
    }
  });
});

byId("signup-again").addEventListener("click", () => {
  showState(sheet, "form");
  email.focus();
});

function statusText(source: UniversityStatus, now: Date): string {
  const when = source.lastSuccessAt ? relativeTime(source.lastSuccessAt, now) : null;
  if (!when || source.health === "never") return "Ainda não verificada";
  if (source.health === "ok") return `Verificada ${when}`;
  if (source.health === "error") return `Falhou agora. Última verificação ${when}`;
  return `Atrasada. Última verificação ${when}`;
}

async function loadSources() {
  const summary = byId("sources-summary");
  try {
    const sources = await getUniversities();
    const paint = () => {
      const now = new Date();
      for (const source of sources) {
        const status = form.querySelector<HTMLElement>(`[data-status='${CSS.escape(source.id)}']`);
        if (!status) continue;
        status.textContent = statusText(source, now);
        status.dataset.health = source.health;
      }
    };
    paint();
    setInterval(paint, 60_000);
    const late = sources.some((s) => s.health !== "ok");
    summary.textContent = late
      ? "Alguma página está sem verificação recente. Enquanto isso, olhe também o site oficial dela."
      : "";
  } catch {
    for (const status of form.querySelectorAll<HTMLElement>("[data-status]")) status.textContent = "";
    summary.textContent =
      "Não conseguimos ver quando cada página foi verificada. Por garantia, olhe também os sites oficiais.";
  }
}

async function loadLatest() {
  const root = byId("latest");
  const list = byId("latest-list");
  showState(root, "loading");
  try {
    const calls = await getCalls();
    renderCalls(list, calls.slice(0, 3), readAcronyms(list));
    showState(root, calls.length > 0 ? "ready" : "empty");
  } catch {
    showState(root, "error");
  }
}

byId("latest-retry").addEventListener("click", () => void loadLatest());
void loadSources();
void loadLatest();

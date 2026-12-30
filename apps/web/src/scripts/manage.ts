import {
  deleteSubscription,
  errorCode,
  errorMessage,
  getSubscription,
  updateSubscription,
} from "../lib/api.ts";
import type { Subscription } from "@fui-chamado/shared";
import { byId, checkedUniversities, setMessage, showState, whileBusy } from "../lib/dom.ts";
import { onNewToken, takeToken } from "../lib/token.ts";

const root = byId("manage");
const form = byId<HTMLFormElement>("manage-form");
const message = byId("manage-message");
const deleteAsk = byId<HTMLButtonElement>("delete-ask");
const deletePanel = byId("delete-panel");
const deleteError = byId("delete-error");
let token = takeToken();

/** Token recusado ou cadastro já apagado: não há o que tentar de novo. */
function isInvalid(error: unknown): boolean {
  const code = errorCode(error);
  return code === "unauthorized" || code === "not_found";
}

function fill(subscription: Subscription) {
  byId("manage-email").textContent = subscription.emailMasked;
  const ids: string[] = subscription.universityIds;
  for (const input of form.querySelectorAll<HTMLInputElement>("input[name='universityIds']")) {
    input.checked = ids.includes(input.value);
  }
}

function toggleDelete(open: boolean) {
  deletePanel.hidden = !open;
  deleteAsk.hidden = open;
  deleteError.textContent = "";
}

async function load() {
  message.textContent = "";
  toggleDelete(false);
  if (!token) return showState(root, "invalid");
  showState(root, "loading");
  try {
    fill(await getSubscription(token));
    showState(root, "ready");
  } catch (error) {
    if (isInvalid(error)) return showState(root, "invalid");
    byId("manage-load-error").textContent = errorMessage(error);
    showState(root, "error");
  }
}

form.addEventListener("change", () => {
  message.textContent = "";
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const current = token;
  if (!current) return;
  const ids = checkedUniversities(form);
  if (ids.length === 0) {
    return setMessage(message, "Marque pelo menos uma. Para não receber mais nada, apague o cadastro abaixo.");
  }
  void whileBusy(byId<HTMLButtonElement>("save-button"), "Salvando", async () => {
    try {
      fill(await updateSubscription(current, ids));
      setMessage(message, "Alterações salvas.", "success");
    } catch (error) {
      if (isInvalid(error)) showState(root, "invalid", true);
      else setMessage(message, errorMessage(error));
    }
  });
});

deleteAsk.addEventListener("click", () => {
  toggleDelete(true);
  byId("delete-question").focus();
});
byId("delete-cancel").addEventListener("click", () => {
  toggleDelete(false);
  deleteAsk.focus();
});
const deleteButton = byId<HTMLButtonElement>("delete-confirm");
deleteButton.addEventListener("click", () => {
  const current = token;
  if (!current) return;
  deleteError.textContent = "";
  void whileBusy(deleteButton, "Apagando", async () => {
    try {
      await deleteSubscription(current);
      token = null;
      showState(root, "deleted", true);
    } catch (error) {
      if (isInvalid(error)) showState(root, "invalid", true);
      else setMessage(deleteError, errorMessage(error));
    }
  });
});

byId("manage-retry").addEventListener("click", () => void load());
onNewToken((next) => {
  token = next;
  void load();
});
void load();

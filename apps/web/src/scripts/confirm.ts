import { confirmSubscription, errorCode, errorMessage } from "../lib/api.ts";
import { byId, setMessage, showState, whileBusy } from "../lib/dom.ts";
import { onNewToken, takeToken } from "../lib/token.ts";

const root = byId("confirm");
const button = byId<HTMLButtonElement>("confirm-button");
const message = byId("confirm-error");
let token = takeToken();

function start() {
  message.textContent = "";
  showState(root, token ? "ready" : "invalid");
}

button.addEventListener("click", () => {
  const current = token;
  if (!current) return;
  message.textContent = "";
  void whileBusy(button, "Confirmando", async () => {
    try {
      const result = await confirmSubscription(current);
      token = null;
      for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-manage]")) {
        link.href = `/gerenciar#token=${encodeURIComponent(result.manageToken)}`;
      }
      showState(root, result.state, true);
    } catch (error) {
      const code = errorCode(error);
      if (code === "unauthorized" || code === "not_found" || code === "invalid_request") {
        showState(root, "invalid", true);
      } else {
        setMessage(message, errorMessage(error));
      }
    }
  });
});

onNewToken((next) => {
  token = next;
  start();
});
start();

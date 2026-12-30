import { errorMessage, getCalls } from "../lib/api.ts";
import { readAcronyms, renderCalls } from "../lib/calls.ts";
import { byId, showState } from "../lib/dom.ts";

const root = byId("calls");
const list = byId("calls-list");
const filter = byId<HTMLFormElement>("filter");
const count = byId("calls-count");
const acronyms = readAcronyms(list);
const PARAM = "universidade";
let pending: AbortController | undefined;

const selected = () => new FormData(filter).get(PARAM)?.toString() ?? "";

async function load() {
  // Trocar de filtro rápido em rede lenta não pode mostrar a resposta antiga.
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  const university = selected();
  showState(root, "loading");
  count.textContent = "";
  try {
    const calls = await getCalls(university || undefined, controller.signal);
    if (controller.signal.aborted) return;
    renderCalls(list, calls, acronyms);
    showState(root, calls.length > 0 ? "ready" : "empty");
    count.textContent = calls.length === 0 ? "" : calls.length === 1 ? "1 chamada" : `${calls.length} chamadas`;
  } catch (error) {
    if (controller.signal.aborted) return;
    byId("calls-error").textContent = errorMessage(error);
    showState(root, "error");
  }
}

const initial = new URLSearchParams(location.search).get(PARAM) ?? "";
for (const input of filter.querySelectorAll<HTMLInputElement>("input")) {
  input.checked = input.value === (initial in acronyms ? initial : "");
}

filter.addEventListener("change", () => {
  const university = selected();
  history.replaceState(null, "", university ? `?${PARAM}=${university}` : location.pathname);
  void load();
});
filter.addEventListener("submit", (event) => event.preventDefault());
byId("calls-retry").addEventListener("click", () => void load());
void load();

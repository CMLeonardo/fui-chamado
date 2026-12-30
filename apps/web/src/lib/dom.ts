export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento ausente: ${id}`);
  return element as T;
}

/** Cria elemento sempre com textContent: nada vindo da API é interpretado como HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...content: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...content);
  return element;
}

/** Mostra só um dos blocos [data-state] do contêiner. */
export function showState(root: HTMLElement, state: string, focus = false): void {
  for (const block of root.querySelectorAll<HTMLElement>("[data-state]")) {
    block.hidden = block.dataset.state !== state;
    if (focus && !block.hidden) block.querySelector<HTMLElement>("[tabindex='-1']")?.focus();
  }
}

export function setMessage(element: HTMLElement, text: string, kind: "error" | "success" = "error"): void {
  element.textContent = text;
  element.dataset.kind = kind;
}

/** Evita envio duplo sem tirar o foco do botão, o que "disabled" faria. */
export async function whileBusy(button: HTMLButtonElement, label: string, action: () => Promise<void>) {
  if (button.getAttribute("aria-disabled") === "true") return;
  const original = button.textContent;
  button.setAttribute("aria-disabled", "true");
  button.textContent = label;
  try {
    await action();
  } finally {
    button.removeAttribute("aria-disabled");
    button.textContent = original;
  }
}

export function checkedUniversities(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLInputElement>("input[name='universityIds']:checked")].map((i) => i.value);
}

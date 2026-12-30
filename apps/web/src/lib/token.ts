/** Lê "#token=..." do fragmento. Devolve null se faltar ou passar do limite do contrato. */
export function readToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token")?.trim();
  return token && token.length <= 500 ? token : null;
}

/** Lê o token e o tira da barra de endereço, para não ficar no histórico nem em capturas de tela. */
export function takeToken(): string | null {
  const token = readToken(location.hash);
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  return token;
}

/** Abrir outro link do e-mail na mesma aba só muda o fragmento, sem recarregar a página. */
export function onNewToken(callback: (token: string) => void): void {
  addEventListener("hashchange", () => {
    if (!readToken(location.hash)) return;
    const token = takeToken();
    if (token) callback(token);
  });
}

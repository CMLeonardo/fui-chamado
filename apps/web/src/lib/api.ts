import type {
  ConfirmResponse,
  ErrorResponse,
  PublicCall,
  Subscription,
  UniversityStatus,
} from "@fui-chamado/shared";

// Só tipos vêm de shared: importar valores traria o zod inteiro para o celular da pessoa.

type ErrorCode = ErrorResponse["error"]["code"] | "unavailable";
const TIMEOUT_MS = 20_000;

export class ApiError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

interface Options {
  method?: string;
  token?: string;
  body?: unknown;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);

  try {
    const response = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    if (response.status === 204) return undefined as T;
    const data = await response.json();
    if (!response.ok) throw new ApiError((data as ErrorResponse).error?.code ?? "unavailable");
    return data as T;
  } catch (error) {
    if (error instanceof ApiError || options.signal?.aborted) throw error;
    // Sem rede, tempo esgotado ou resposta que não é JSON: para a pessoa, é tudo "fora do ar".
    throw new ApiError("unavailable");
  }
}

export const getUniversities = async () =>
  (await request<{ universities: UniversityStatus[] }>("/universities")).universities;

export const getCalls = async (university?: string, signal?: AbortSignal) =>
  (
    await request<{ calls: PublicCall[] }>(
      university ? `/calls?university=${encodeURIComponent(university)}` : "/calls",
      { signal },
    )
  ).calls;

export const subscribe = (email: string, universityIds: string[], turnstileToken: string) =>
  request<unknown>("/subscriptions", { method: "POST", body: { email, universityIds, turnstileToken } });

export const confirmSubscription = (token: string) =>
  request<ConfirmResponse>("/subscriptions/confirm", { method: "POST", body: { token } });

export const getSubscription = (token: string) => request<Subscription>("/subscriptions/me", { token });

export const updateSubscription = (token: string, universityIds: string[]) =>
  request<Subscription>("/subscriptions/me", { method: "PUT", token, body: { universityIds } });

export const deleteSubscription = (token: string) =>
  request<void>("/subscriptions/me", { method: "DELETE", token });

const MESSAGES: Record<ErrorCode, string> = {
  invalid_request: "Não deu para aceitar esses dados. Confira o e-mail e as universidades.",
  unauthorized: "Este link não vale mais. Abra o link do e-mail mais recente.",
  not_found: "Este cadastro não existe mais.",
  rate_limited: "Foram muitas tentativas seguidas. Espere alguns minutos e tente de novo.",
  turnstile_failed: "A verificação de segurança falhou. Tente de novo.",
  internal: "O serviço falhou agora. Tente de novo em alguns minutos.",
  unavailable: "Não conseguimos falar com o serviço. Veja sua internet e tente de novo.",
};

export const errorCode = (error: unknown): ErrorCode =>
  error instanceof ApiError ? error.code : "internal";
export const errorMessage = (error: unknown): string => MESSAGES[errorCode(error)] ?? MESSAGES.internal;

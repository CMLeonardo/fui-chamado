/**
 * Erro cuja mensagem foi escrita por nós e pode ir para log e relatório.
 * Mensagens de outros erros nunca são repassadas: poderiam conter trechos de documentos.
 */
export class CollectorError extends Error {}

/** A página existe, mas não tem mais a forma esperada. */
export class StructureError extends CollectorError {}

/** permanent: repetir não adianta (ex.: 404); os demais valem para a próxima execução. */
export class HttpError extends CollectorError {
  readonly permanent: boolean;
  constructor(message: string, permanent: boolean) {
    super(message);
    this.permanent = permanent;
  }
}

/** Documento baixado, mas ilegível ou recusado. */
export class DocumentError extends CollectorError {}

export function safeMessage(error: unknown): string {
  if (error instanceof CollectorError) return error.message.slice(0, 500);
  return `falha inesperada (${error instanceof Error ? error.name : "desconhecida"})`;
}

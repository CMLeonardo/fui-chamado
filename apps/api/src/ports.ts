import type { Config } from "./config.ts";

/** Subconjunto do D1; o adaptador de node:sqlite implementa o mesmo. Usar sempre parâmetros ?N. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Database {
  prepare(sql: string): Statement;
  /** Transação única: tudo ou nada. */
  batch<T>(statements: Statement[]): Promise<{ results: T[] }[]>;
}

/** Grava o PDF conferindo o hash. false = o conteúdo não corresponde ao hash; nada fica gravado. */
export type PutPdf = (sha256: string, body: ReadableStream<Uint8Array>) => Promise<boolean>;

export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  idempotencyKey: string;
}
export type SendResult =
  | "sent"
  /** Recusa definitiva: repetir não adianta. */
  | "rejected"
  /** Falha ou resposta incerta: pode ter saído, repetir com a mesma chave. */
  | "retry"
  /** Limite do provedor: não saiu, e as próximas também não sairão agora. */
  | "throttled"
  /** Credencial ou domínio com problema: não saiu. */
  | "unauthorized";
export type SendEmail = (email: Email) => Promise<SendResult>;

export type VerifyTurnstile = (token: string, ip: string) => Promise<boolean>;

export interface Deps {
  config: Config;
  db: Database;
  putPdf: PutPdf;
  sendEmail: SendEmail;
  verifyTurnstile: VerifyTurnstile;
  now: () => Date;
}

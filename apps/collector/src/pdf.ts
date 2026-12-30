import { createHash } from "node:crypto";
import { extractText, getDocumentProxy } from "unpdf";
import { DocumentError } from "./errors.ts";

/** Instruções e cronogramas têm até umas 15 páginas; acima disso é provável que seja uma lista. */
const MAX_PAGES = 40;

export interface CollectedDocument {
  sha256: string;
  bytes: Uint8Array;
}

export async function readPdf(bytes: Uint8Array): Promise<string> {
  let text: string;
  let pages: number;
  try {
    // A biblioteca toma posse do buffer; a cópia preserva o original para o envio.
    const pdf = await getDocumentProxy(bytes.slice());
    pages = pdf.numPages;
    text = pages <= MAX_PAGES ? (await extractText(pdf, { mergePages: true })).text : "";
  } catch {
    throw new DocumentError("PDF ilegível");
  }
  if (pages > MAX_PAGES) throw new DocumentError("PDF recusado: páginas demais para um documento de instruções");
  if (looksNominal(text)) throw new DocumentError("PDF recusado: parece conter lista de candidatos");
  return text;
}

/** Números de inscrição do Enem ou CPFs, mesmo mascarados, repetidos indicam lista de pessoas. */
export function looksNominal(text: string): boolean {
  const ids = text.match(/\b\d{12}\b|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|[\dX*]{3}\.[\dX*]{3}\.[\dX*]{3}-[\dX*]{2}/g) ?? [];
  return ids.length >= 3;
}

export function toDocument(bytes: Uint8Array): CollectedDocument {
  return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes };
}

import { type CollectorReport, reportResponseSchema } from "@fui-chamado/shared";
import { CollectorError } from "./errors.ts";
import type { CollectedDocument } from "./pdf.ts";

export class ApiClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
  }

  async putDocument({ sha256, bytes }: CollectedDocument): Promise<void> {
    await this.send("PUT", `/internal/documents/${sha256}`, "application/pdf", bytes);
  }

  async postReport(report: CollectorReport) {
    const response = await this.send("POST", "/internal/reports", "application/json", JSON.stringify(report));
    const parsed = reportResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new CollectorError("resposta da API fora do contrato");
    return parsed.data;
  }

  private async send(method: string, path: string, contentType: string, body: string | Uint8Array): Promise<Response> {
    let status = "sem resposta";
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * attempt));
      try {
        const response = await fetch(this.baseUrl + path, {
          method,
          headers: { authorization: `Bearer ${this.token}`, "content-type": contentType },
          body: body as NonNullable<RequestInit["body"]>,
          redirect: "error",
          signal: AbortSignal.timeout(60_000),
        });
        if (response.ok) return response;
        await response.body?.cancel();
        status = `HTTP ${response.status}`;
        if (response.status < 500 && response.status !== 429) break;
      } catch {
        status = "sem resposta";
      }
    }
    throw new CollectorError(`${method} ${path.split("/").slice(0, 3).join("/")}: ${status}`);
  }
}

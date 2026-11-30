// Spec 14, 2ª revisão (F8): o corpo da API é recusado pelo Content-Length antes de ser lido e, sem o
// cabeçalho, a leitura para assim que passa do teto.
import { describe, expect, it } from "vitest";
import { lerCorpoComTeto } from "@/lib/limites";

/** Corpo em pedaços de 64 KB, sem Content-Length; conta quanto foi puxado. */
function corpoEmPedacos(total: number, headers: Record<string, string> = {}) {
  const pedaco = new Uint8Array(64 * 1024).fill(97);
  const lido = { bytes: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (lido.bytes >= total) return c.close();
      lido.bytes += pedaco.byteLength;
      c.enqueue(pedaco);
    },
  }, { highWaterMark: 0 }); // só puxa quando alguém lê
  return { req: new Request("http://x/api", { method: "POST", body, headers, duplex: "half" } as RequestInit), lido };
}

describe("F8 lerCorpoComTeto", () => {
  it("Content-Length acima do teto: recusa sem ler o corpo", async () => {
    const { req, lido } = corpoEmPedacos(10 * 1024 * 1024, { "content-length": String(2_000_000) });
    expect(req.headers.get("content-length")).toBe("2000000");
    expect(await lerCorpoComTeto(req, 1_000_000)).toBeNull();
    expect(lido.bytes).toBe(0);
  });

  it("sem Content-Length: para de ler logo depois de passar do teto", async () => {
    const { req, lido } = corpoEmPedacos(10 * 1024 * 1024);
    expect(req.headers.get("content-length")).toBeNull();
    expect(await lerCorpoComTeto(req, 1_000_000)).toBeNull();
    expect(lido.bytes).toBeLessThan(1_000_000 + 3 * 64 * 1024);
  });

  it("dentro do teto devolve o texto (UTF-8 inteiro)", async () => {
    const req = new Request("http://x/api", { method: "POST", body: JSON.stringify({ nome: "São José" }) });
    expect(await lerCorpoComTeto(req, 1_000_000)).toBe('{"nome":"São José"}');
  });
});

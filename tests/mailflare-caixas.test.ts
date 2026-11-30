// A4 (spec mailflare-caixa): listarCaixasMailflare contra fetch simulado — 200 lista as caixas
// (endereco = localPart@hostname, sem as disabled), 401/403 = chave sem permissão de admin,
// tempo limite injetado com um fetch que nunca responde. A chave nunca sai numa mensagem.
import { describe, expect, it } from "vitest";
import { CHAVE_SEM_ADMIN, listarCaixasMailflare } from "@/lib/mailflare-caixas";

const CHAVE = "mf-SECRETA_1a2b3c";

function fetchFalso(status: number, corpo: string) {
  const chamadas: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    chamadas.push({ url: String(url), init });
    return new Response(corpo, { status });
  }) as typeof fetch;
  return { f, chamadas };
}

describe("listarCaixasMailflare", () => {
  it("200: faz o GET do Contrato com Bearer e devolve id e endereco, sem as disabled", async () => {
    const { f, chamadas } = fetchFalso(
      200,
      JSON.stringify({
        mailboxes: [
          { id: "mbx_1", localPart: "financeiro", hostname: "aurora.example", disabled: false },
          { id: "mbx_2", localPart: "antiga", hostname: "aurora.example", disabled: true },
          { id: "mbx_3", localPart: "suporte", hostname: "aurora.example" },
        ],
      }),
    );
    const caixas = await listarCaixasMailflare("https://mail.exemplo.com/", CHAVE, { fetch: f });
    expect(caixas).toEqual([
      { id: "mbx_1", endereco: "financeiro@aurora.example" },
      { id: "mbx_3", endereco: "suporte@aurora.example" },
    ]);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].url).toBe("https://mail.exemplo.com/api/v1/mailboxes");
    expect((chamadas[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CHAVE}`);
    expect(chamadas[0].init.signal).toBeDefined();
  });

  it("401 e 403: mensagem do Contrato, sem a chave no texto", async () => {
    for (const status of [401, 403]) {
      const { f } = fetchFalso(status, `a chave ${CHAVE} não é admin`);
      const erro = await listarCaixasMailflare("https://mail.exemplo.com", CHAVE, { fetch: f }).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(Error);
      expect((erro as Error).message).toBe(CHAVE_SEM_ADMIN);
      expect((erro as Error).message).not.toContain(CHAVE);
    }
  });

  it("500: erro com o status do servidor", async () => {
    const { f } = fetchFalso(500, "explosão");
    const erro = await listarCaixasMailflare("https://mail.exemplo.com", CHAVE, { fetch: f }).catch((e: unknown) => e);
    expect((erro as Error).message).toContain("Mailflare respondeu 500");
  });

  it("A5: servidor que nunca responde estoura no tempo limite injetado", async () => {
    const f = (async (_url: string | URL, init: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(init.signal!.reason));
      })) as typeof fetch;
    const erro = await listarCaixasMailflare("https://mail.exemplo.com", CHAVE, { fetch: f, timeoutMs: 10 }).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toBe("Mailflare não respondeu em 20 s.");
  });

  it("corpo inválido: erro claro", async () => {
    const { f } = fetchFalso(200, "<html>oi</html>");
    const erro = await listarCaixasMailflare("https://mail.exemplo.com", CHAVE, { fetch: f }).catch((e: unknown) => e);
    expect((erro as Error).message).toContain("resposta inválida");
  });
});

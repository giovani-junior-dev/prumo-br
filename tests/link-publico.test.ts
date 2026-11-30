// Unitário do link público (spec seguranca-dados): linkVencido puro e regras de criação do link.
// O Prisma e a auditoria são substituídos; a leitura real fica no teste de integração.
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ criado: [] as Record<string, unknown>[], atualizados: 0, tipo: "INVOICE", status: "AUTHORISED" }));

vi.mock("@/lib/db", () => {
  const tx = {
    documentShare: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        estado.criado.push(data);
        return { id: "s1", ...data };
      },
      updateMany: async () => ({ count: ++estado.atualizados }),
    },
    document: {
      findUniqueOrThrow: async ({ where: { id } }: { where: { id: string } }) => ({ id, type: estado.tipo, status: estado.status }),
    },
    history: { create: async () => undefined },
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  };
  return { prisma: tx };
});

vi.mock("@/lib/auditoria", () => ({ registrar: async () => undefined }));
vi.mock("@/lib/servicos/servidor", () => ({ enderecoDoSistema: async () => "https://app.teste" }));

import { linkDoDocumento, linkVencido, renovarLink, TIPOS_COM_LINK, VALIDADE_LINK_DIAS } from "@/lib/servicos/link-publico";


const DIA = 86_400_000;

beforeEach(() => {
  estado.criado.length = 0;
  estado.atualizados = 0;
});

describe("linkVencido (puro)", () => {
  it("vencido quando expiresAt já passou", () => {
    const agora = new Date("2026-11-21T12:00:00Z");
    expect(linkVencido({ expiresAt: new Date("2026-11-20T00:00:00Z") }, { status: "AUTHORISED" }, null, agora)).toBe(true);
    expect(linkVencido({ expiresAt: new Date("2026-11-21T12:00:00Z") }, { status: "AUTHORISED" }, null, agora)).toBe(false);
    expect(linkVencido({ expiresAt: new Date("2026-12-01T00:00:00Z") }, { status: "AUTHORISED" }, null, agora)).toBe(false);
  });

  it("sem expiresAt: vencido quando PAID com último pagamento há mais de 90 dias", () => {
    const agora = new Date("2026-11-21T12:00:00Z");
    expect(linkVencido({ expiresAt: null }, { status: "PAID" }, new Date(agora.getTime() - 91 * DIA), agora)).toBe(true);
    expect(linkVencido({ expiresAt: null }, { status: "PAID" }, new Date(agora.getTime() - 90 * DIA), agora)).toBe(false);
    expect(linkVencido({ expiresAt: null }, { status: "PAID" }, null, agora)).toBe(false);
    expect(linkVencido({ expiresAt: null }, { status: "AUTHORISED" }, new Date(agora.getTime() - 91 * DIA), agora)).toBe(false);
  });
});

describe("linkDoDocumento", () => {
  it("recusa tipo fora da lista com a mensagem da SPEC", async () => {
    estado.tipo = "BILL";
    estado.status = "AUTHORISED";
    await expect(linkDoDocumento("d1")).rejects.toThrow("Link público só para fatura, nota de crédito ou orçamento já emitidos.");
  });

  it("recusa rascunho e anulado", async () => {
    estado.tipo = "INVOICE";
    estado.status = "DRAFT";
    await expect(linkDoDocumento("d1")).rejects.toThrow("Link público só para fatura, nota de crédito ou orçamento já emitidos.");
    estado.status = "VOIDED";
    await expect(linkDoDocumento("d1")).rejects.toThrow("Link público só para fatura, nota de crédito ou orçamento já emitidos.");
  });

  it("fatura emitida cria o link com validade de 90 dias", async () => {
    estado.tipo = "INVOICE";
    estado.status = "AUTHORISED";
    const antes = Date.now();
    const s = await linkDoDocumento("d1");
    expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(estado.criado).toHaveLength(1);
    const data = estado.criado[0];
    expect(data.documentId).toBe("d1");
    expect((data.expiresAt as Date).getTime()).toBeGreaterThanOrEqual(antes + VALIDADE_LINK_DIAS * DIA);
    expect((data.expiresAt as Date).getTime()).toBeLessThanOrEqual(Date.now() + VALIDADE_LINK_DIAS * DIA);
  });

  it("TIPOS_COM_LINK tem os três tipos", () => {
    expect([...TIPOS_COM_LINK]).toEqual(["INVOICE", "CREDIT_NOTE", "QUOTE"]);
  });
});

describe("renovarLink", () => {
  it("revoga o ativo e cria um novo com expiresAt de 90 dias", async () => {
    estado.tipo = "INVOICE";
    estado.status = "AUTHORISED";
    const antes = Date.now();
    await renovarLink("d1", "Teste");
    expect(estado.atualizados).toBe(1);
    expect(estado.criado).toHaveLength(1);
    expect((estado.criado[0].expiresAt as Date).getTime()).toBeGreaterThanOrEqual(antes + VALIDADE_LINK_DIAS * DIA);
  });
});

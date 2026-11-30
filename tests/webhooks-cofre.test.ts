// B1 (spec correcoes-bughunter): payload de webhook sem nenhum dado do cofre em claro.
import { describe, expect, it } from "vitest";
import { assinar, dadosDoEvento, dispararEventos, eventosDe } from "@/lib/webhooks";
import type { Registro } from "@/lib/auditoria";
import type { Tx } from "@/lib/db";

type Entrega = { webhookId: string; event: string; payload: string };

function txDe(eventos: string[], entregas: Entrega[]): Tx {
  return {
    webhook: { findMany: async () => eventos.map((e) => ({ id: `w-${e}`, active: true, events: JSON.stringify([e]) })) },
    webhookDelivery: { create: async ({ data }: { data: Entrega }) => void entregas.push(data) },
    document: { findUnique: async () => null },
  } as unknown as Tx;
}

describe("dispararEventos (B1)", () => {
  it("contato.criado leva só o resumo do contrato: nenhum campo do cofre nem v1:", async () => {
    const entregas: Entrega[] = [];
    const tx = txDe(["contato.criado"], entregas);
    const r: Registro = {
      entity: "Contact",
      entityId: "c1",
      action: "CREATE",
      after: {
        id: "c1",
        name: "Fulano",
        email: "fulano@x.com",
        isCustomer: true,
        createdAt: "2026-11-22T00:00:00.000Z",
        document: "v1:cifrado-do-cpf",
        bankAgency: "1234",
        bankAccount: "56789-0",
        pixKey: "v1:cifrado-do-pix",
        documentHash: "ab".repeat(32),
      },
    };
    await dispararEventos(tx, r);
    expect(entregas.length).toBe(1);
    const corpo = JSON.parse(entregas[0].payload) as { evento: string; dados: Record<string, unknown> };
    expect(corpo.evento).toBe("contato.criado");
    expect(corpo.dados).toEqual({ id: "c1", name: "Fulano", email: "fulano@x.com", isCustomer: true, createdAt: "2026-11-22T00:00:00.000Z" });
    expect(entregas[0].payload).not.toMatch(/v1:/);
    expect(entregas[0].payload).not.toContain("1234");
    expect(entregas[0].payload).not.toContain("ab".repeat(32));
  });

  it("outro modelo de CAMPOS_CIFRADOS tem os campos do cofre removidos", () => {
    const dados = dadosDoEvento("BankAccount", { id: "b1", bankId: "bco1", agency: "1234", number: "v1:cifrado-do-numero", pixKey: "chave-pix@x.com" }) as Record<string, unknown>;
    expect(dados).toEqual({ id: "b1", bankId: "bco1" });
  });

  it("modelo fora de CAMPOS_CIFRADOS sai como está", () => {
    const after = { id: "p1", documentId: "d1", amount: 100 };
    expect(dadosDoEvento("Payment", after)).toEqual(after);
  });

  it("contato.criado leva só o resumo do contrato", () => {
    expect(dadosDoEvento("Contact", { id: "c1", name: "Fulano", email: "f@x.com", isCustomer: true, document: "123", pixKey: "p", documentHash: "h" })).toEqual({ id: "c1", name: "Fulano", email: "f@x.com", isCustomer: true });
  });

  it("documento continua com resumoDocumento", async () => {
    const entregas: Entrega[] = [];
    const tx = txDe(["documento.aprovado"], entregas);
    const r: Registro = {
      entity: "Document",
      entityId: "d1",
      action: "UPDATE",
      before: { id: "d1", status: "DRAFT" },
      after: { id: "d1", type: "INVOICE", number: "NF-1", status: "AUTHORISED", contactId: "c1", currency: "BRL", total: 100, amountPaid: 0, amountDue: 100, issueDate: "2026-11-22", dueDate: "2026-12-22", obs: "texto em claro" },
    };
    await dispararEventos(tx, r);
    expect(entregas.length).toBe(1);
    const corpo = JSON.parse(entregas[0].payload) as { evento: string; dados: Record<string, unknown> };
    expect(corpo.evento).toBe("documento.aprovado");
    expect(corpo.dados).toEqual({ id: "d1", type: "INVOICE", number: "NF-1", status: "AUTHORISED", contactId: "c1", currency: "BRL", total: 100, amountPaid: 0, amountDue: 100, issueDate: "2026-11-22", dueDate: "2026-12-22" });
  });

  it("assinar segue igual (HMAC-SHA256)", () => {
    expect(assinar("corpo", "segredo")).toMatch(/^sha256=[0-9a-f]{64}$/);
  });
});

describe("eventosDe", () => {
  it("contato.criado e pagamento.registrado", () => {
    const ev = (entity: string, action: string, before?: object, after?: object) =>
      eventosDe({ entity, entityId: "x", action, before, after } as unknown as Registro);
    expect(ev("Contact", "CREATE", undefined, {})).toEqual(["contato.criado"]);
    expect(ev("Payment", "CREATE", undefined, {})).toEqual(["pagamento.registrado"]);
    expect(ev("Contact", "UPDATE", {}, {})).toEqual([]);
  });
});

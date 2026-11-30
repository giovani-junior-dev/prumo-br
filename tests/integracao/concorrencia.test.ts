// Correção B6: anular o mesmo documento duas vezes ao mesmo tempo estorna uma vez só.
// Trava otimista em voidDocument: a segunda chamada recusa com a mensagem da SPEC.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { saveDocument, voidDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";
import { comoUsuario } from "./sessao";

const MSG_TRAVA = "Este documento foi alterado por outra operação. Recarregue e tente de novo.";

afterAll(() => prisma.$disconnect());
beforeAll(() => comoUsuario("FINANCEIRO"));

describe("anular em corrida [A6]", () => {
  it("duas chamadas simultâneas na mesma fatura aprovada com estoque: uma passa, a outra recusa", async () => {
    const cliente = (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } });
    const entrada: DocumentInput = {
      type: "INVOICE",
      contactId: cliente,
      issueDate: today(),
      dueDate: today(),
      taxMode: "NONE",
      lines: [{ itemId: livro.id, description: "Item", quantity: 2, unitPrice: 4_990 }],
    };
    const id = await saveDocument(entrada, "approve", "Teste");
    expect(await prisma.stockMovement.count({ where: { sourceId: id, sourceType: "INVOICE" } })).toBe(1);

    const [ok, falha] = await Promise.allSettled([voidDocument(id, "Teste A"), voidDocument(id, "Teste B")]);
    const ful = [ok, falha].filter((r) => r.status === "fulfilled");
    const rej = [ok, falha].filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ful).toHaveLength(1);
    expect(rej).toHaveLength(1);
    // No SQLite as escritas são serializadas: a 2ª chamada pode achar VOIDED
    // e cair na recusa de estado, em vez da trava otimista.
    expect([MSG_TRAVA, "Este documento não pode ser anulado."]).toContain((rej[0].reason as Error).message);

    // Estorno do estoque uma vez só: um movimento VOID e a quantidade de volta ao original.
    expect(await prisma.stockMovement.findMany({ where: { sourceId: id, sourceType: "VOID" } })).toMatchObject([
      { itemId: livro.id, quantity: 2 },
    ]);
    expect((await prisma.item.findUniqueOrThrow({ where: { id: livro.id } })).quantityOnHand).toBe(livro.quantityOnHand);

    // Um único histórico "Anulado" e documento anulado uma vez.
    expect(await prisma.history.count({ where: { documentId: id, action: "Anulado" } })).toBe(1);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("VOIDED");
  });
});

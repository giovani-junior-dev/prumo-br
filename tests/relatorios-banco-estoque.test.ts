// Spec 11, fase 4: banco e estoque (cálculos puros).
import { describe, expect, it } from "vitest";
import { bankReconciliation, findDuplicateLines, staleLines } from "@/lib/contabil/relatorios-banco";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);

describe("R18/C10: relatório de conciliação", () => {
  it("explica a diferença entre extrato e sistema pelas linhas pendentes dos dois lados", () => {
    const r = bankReconciliation({
      statementBalance: 100000,
      unreconciledStatement: [
        { date: dia("2026-11-10"), description: "Tarifa", amount: -1500 },
        { date: dia("2026-11-11"), description: "PIX recebido", amount: 20000 },
      ],
      unmatchedSystem: [{ date: dia("2026-11-12"), description: "Cheque 123", amount: -5000 }],
      systemBalance: 76500,
    });
    expect(r.unreconciledTotal).toBe(18500);
    expect(r.unmatchedTotal).toBe(-5000);
    expect(r.explainedSystemBalance).toBe(76500);
    expect(r.difference).toBe(0);
  });
  it("mostra o que sobra sem explicação", () => {
    const r = bankReconciliation({ statementBalance: 1000, unreconciledStatement: [], unmatchedSystem: [], systemBalance: 900 });
    expect(r.difference).toBe(-100);
  });
});

describe("R18: linhas sem categoria e duplicadas", () => {
  const L = (id: string, bankAccountId: string, date: string, amount: number, payee: string, status = "UNRECONCILED") => ({ id, bankAccountId, date: dia(date), amount, payee, status });
  it("linhas não conciliadas há mais de N dias", () => {
    const lines = [L("a", "b1", "2026-11-01", -100, "Posto"), L("b", "b1", "2026-11-10", -200, "Mercado"), L("c", "b1", "2026-10-01", 50, "PIX", "RECONCILED")];
    expect(staleLines(lines, dia("2026-11-14"), 7).map((l) => [l.id, l.days])).toEqual([["a", 13]]);
    expect(staleLines(lines, dia("2026-11-14"), 0).map((l) => l.id)).toEqual(["a", "b"]);
  });
  it("mesma conta, data e valor com favorecido parecido forma um grupo de duplicadas", () => {
    const g = findDuplicateLines([
      L("1", "b1", "2026-11-05", -9990, "Posto Shell Av. Brasil"),
      L("2", "b1", "2026-11-05", -9990, "POSTO SHELL"),
      L("3", "b1", "2026-11-05", -9990, "Padaria Central"),
      L("4", "b2", "2026-11-05", -9990, "Posto Shell"),
      L("5", "b1", "2026-11-06", -9990, "Posto Shell"),
      L("6", "b1", "2026-11-07", 1000, "Cliente X"),
      L("7", "b1", "2026-11-07", 1000, "Cliente X"),
    ]);
    expect(g.map((x) => x.map((l) => l.id))).toEqual([["1", "2"], ["6", "7"]]);
  });
});

// ---------- Estoque [R19] ----------
import { inventoryList, salesByItem } from "@/lib/contabil/relatorios-estoque";

describe("R19: estoque", () => {
  it("lista itens com quantidade, custo médio das compras (ou custo cadastrado) e valor", () => {
    const r = inventoryList(
      [
        { id: "a", code: "LIVRO", name: "Livro", quantity: 10, costPrice: 1500 },
        { id: "b", code: "CANETA", name: "Caneta", quantity: 3, costPrice: 200 },
        { id: "c", code: "MOCHILA", name: "Mochila", quantity: 0, costPrice: null },
      ],
      [
        { itemId: "a", quantity: 4, amount: 4000 },
        { itemId: "a", quantity: 6, amount: 9000 },
      ],
    );
    expect(r.rows.map((x) => [x.code, x.quantity, x.avgCost, x.value])).toEqual([
      ["CANETA", 3, 200, 600],
      ["LIVRO", 10, 1300, 13000],
      ["MOCHILA", 0, 0, 0],
    ]);
    expect(r.totalValue).toBe(13600);
  });
  it("vendas por item: quantidade, receita e preço médio, com devoluções descontadas", () => {
    const r = salesByItem([
      { itemId: "a", code: "LIVRO", name: "Livro", docType: "INVOICE", quantity: 3, amount: 15000 },
      { itemId: "a", code: "LIVRO", name: "Livro", docType: "INVOICE", quantity: 2, amount: 9000 },
      { itemId: "a", code: "LIVRO", name: "Livro", docType: "CREDIT_NOTE", quantity: 1, amount: 5000 },
      { itemId: "b", code: "CANETA", name: "Caneta", docType: "INVOICE", quantity: 10, amount: 30000 },
    ]);
    expect(r.rows.map((x) => [x.code, x.quantity, x.revenue, x.avgPrice])).toEqual([
      ["CANETA", 10, 30000, 3000],
      ["LIVRO", 4, 19000, 4750],
    ]);
    expect(r.totalRevenue).toBe(49000);
  });
});

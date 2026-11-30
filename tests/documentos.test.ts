import { describe, expect, it } from "vitest";
import { addLines, allowedTaxIds, defaultTaxFor, lineFromItem, moveLine, taxOnAccountChange, taxOnItemPick } from "@/lib/documentos/linhas";
import { canTransition } from "@/lib/contabil/status";
import { parseDate } from "@/lib/contabil/datas";
import { exportHref, filtroDocumentos } from "@/lib/documentos/filtro";
import { parseContas } from "@/lib/contabil/fluxo";

// Contas: receita com ISS, receita sem alíquota, despesa com alíquota de compra.
const CONTAS = [
  { id: "rec", taxRateId: "iss" },
  { id: "rec-sem", taxRateId: null },
  { id: "desp", taxRateId: "compra" },
];
const PERMITIDAS = ["iss", "isento"];

describe("C19: alíquota padrão da conta", () => {
  it("usa a alíquota da conta quando é válida para o documento", () => {
    expect(defaultTaxFor("rec", CONTAS, PERMITIDAS)).toBe("iss");
    expect(defaultTaxFor("rec-sem", CONTAS, PERMITIDAS)).toBe("");
    expect(defaultTaxFor("desp", CONTAS, PERMITIDAS)).toBe("");
    expect(defaultTaxFor("nao-existe", CONTAS, PERMITIDAS)).toBe("");
  });

  it("linha sem alíquota recebe a da nova conta", () => {
    expect(taxOnAccountChange({ accountId: "rec-sem", taxRateId: "" }, "rec", CONTAS, PERMITIDAS)).toBe("iss");
  });

  it("alíquota que veio da conta anterior acompanha a troca", () => {
    expect(taxOnAccountChange({ accountId: "rec", taxRateId: "iss" }, "rec-sem", CONTAS, PERMITIDAS)).toBe("");
  });

  it("alíquota escolhida pelo usuário é mantida", () => {
    expect(taxOnAccountChange({ accountId: "rec-sem", taxRateId: "isento" }, "rec", CONTAS, PERMITIDAS)).toBe("isento");
    expect(taxOnAccountChange({ accountId: "rec", taxRateId: "isento" }, "rec-sem", CONTAS, PERMITIDAS)).toBe("isento");
  });

  it("alíquota do produto tem prioridade sobre a da conta", () => {
    expect(taxOnItemPick("isento", "rec", CONTAS, PERMITIDAS)).toBe("isento");
    expect(taxOnItemPick(null, "rec", CONTAS, PERMITIDAS)).toBe("iss");
  });
});

describe("alíquotas do documento", () => {
  it("venda aceita vendas e isentas; compra aceita compras e isentas", () => {
    const rates = [
      { id: "iss", kind: "SALES" },
      { id: "compra", kind: "PURCHASES" },
      { id: "isento", kind: "EXEMPT" },
    ];
    expect(allowedTaxIds(rates, true)).toEqual(["iss", "isento"]);
    expect(allowedTaxIds(rates, false)).toEqual(["compra", "isento"]);
  });
});

describe("V29: reabrir orçamento", () => {
  it("aceito ou recusado volta para enviado; faturado não reabre", () => {
    expect(canTransition("QUOTE", "ACCEPTED", "SENT")).toBe(true);
    expect(canTransition("QUOTE", "DECLINED", "SENT")).toBe(true);
    expect(canTransition("QUOTE", "INVOICED", "SENT")).toBe(false);
  });
});

describe("V06: exportação respeita os filtros da lista", () => {
  const sp = { aba: "pagas", q: "Abreu", inicio: "2026-10-01", fim: "2026-10-31", campo: "vencimento" };

  it("monta o where com a aba, a busca e as datas no campo escolhido", () => {
    const { tab, where } = filtroDocumentos("INVOICE", sp);
    expect(tab.key).toBe("pagas");
    const and = where.AND as object[];
    expect(and[0]).toEqual({ type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: "PAID" });
    expect(and).toContainEqual({ dueDate: { gte: parseDate("2026-10-01") } });
    expect(and).toContainEqual({ dueDate: { lte: parseDate("2026-10-31") } });
    expect(JSON.stringify(and)).toContain("Abreu");
  });

  it("aba desconhecida cai na primeira; sem campo, filtra pela emissão", () => {
    const { tab, where } = filtroDocumentos("BILL", { aba: "xyz", inicio: "2026-10-01" });
    expect(tab.key).toBe("todas");
    expect(where.AND).toContainEqual({ issueDate: { gte: parseDate("2026-10-01") } });
  });

  it("o link de exportar leva todos os filtros e a rota chega no mesmo where", () => {
    const href = exportHref("INVOICE", sp);
    expect(href.startsWith("/api/exportar/documentos?")).toBe(true);
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(params.tipo).toBe("INVOICE");
    expect(filtroDocumentos(params.tipo as "INVOICE", params).where).toEqual(filtroDocumentos("INVOICE", sp).where);
  });
});

describe("V15: mover e adicionar linhas", () => {
  const L = ["a", "b", "c", "d"];
  it("move uma linha para outra posição sem perder nenhuma", () => {
    expect(moveLine(L, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveLine(L, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveLine(L, 1, 1)).toBe(L);
  });
  it("fora dos limites não muda nada", () => {
    expect(moveLine(L, 0, -1)).toBe(L);
    expect(moveLine(L, 3, 4)).toBe(L);
  });
  it("adiciona N linhas novas no fim", () => {
    let n = 0;
    expect(addLines(["a"], 3, () => `n${++n}`)).toEqual(["a", "n1", "n2", "n3"]);
  });
});

describe("V34: linha a partir do produto", () => {
  const item = { id: "p1", name: "Livro", description: "Livro de gestão", price: 4990, accountId: "rec-sem", taxRateId: null };
  it("preenche item, descrição, preço, conta e alíquota", () => {
    expect(lineFromItem(item, "rec", CONTAS, PERMITIDAS)).toEqual({ itemId: "p1", description: "Livro de gestão", unitPrice: "49,90", accountId: "rec-sem", taxRateId: "" });
  });
  it("sem conta no produto usa a conta atual da linha e a alíquota dela", () => {
    expect(lineFromItem({ ...item, accountId: null, description: "" }, "rec", CONTAS, PERMITIDAS)).toMatchObject({ description: "Livro", accountId: "rec", taxRateId: "iss" });
  });
  it("alíquota do produto vence a da conta", () => {
    expect(lineFromItem({ ...item, accountId: "rec", taxRateId: "isento" }, "rec", CONTAS, PERMITIDAS).taxRateId).toBe("isento");
  });
});

describe("R10: contas do fluxo de caixa na URL", () => {
  it("aceita lista separada por vírgula ou parâmetro repetido; vazio é todas", () => {
    expect(parseContas("a,b")).toEqual(["a", "b"]);
    expect(parseContas(["a", "b,c"])).toEqual(["a", "b", "c"]);
    expect(parseContas(" , ")).toEqual([]);
    expect(parseContas(undefined)).toEqual([]);
  });
});

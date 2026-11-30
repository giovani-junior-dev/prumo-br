// Spec 06: estoque — saldo corrente, custo médio, efeito contábil do ajuste e contagem por CSV.
import { describe, expect, it } from "vitest";
import { custoMedio, efeitoAjuste, lerContagem, saldoCorrente, valorAjuste } from "@/lib/contabil/estoque";
import { validateJournal } from "@/lib/contabil/razao";

describe("saldoCorrente", () => {
  it("acumula a partir do saldo inicial, sem erro de ponto flutuante", () => {
    const r = saldoCorrente([{ quantity: 0.1 }, { quantity: 0.2 }, { quantity: -3 }], 10);
    expect(r.map((m) => m.saldo)).toEqual([10.1, 10.3, 7.3]);
  });

  it("sem saldo inicial começa do zero e mantém os campos do movimento", () => {
    expect(saldoCorrente([{ id: "a", quantity: 5 }, { id: "b", quantity: -2 }])).toEqual([
      { id: "a", quantity: 5, saldo: 5 },
      { id: "b", quantity: -2, saldo: 3 },
    ]);
  });
});

const contas = { estoque: "estoque", ajustes: "ajustes" };

describe("custoMedio", () => {
  it("média ponderada das entradas, em centavos arredondados", () => {
    expect(custoMedio([{ quantity: 10, unitCost: 1_000 }, { quantity: 5, unitCost: 1_300 }])).toBe(1_100);
    expect(custoMedio([{ quantity: 3, unitCost: 100 }, { quantity: 1, unitCost: 101 }])).toBe(100);
  });

  it("ignora saídas e entradas sem custo", () => {
    expect(custoMedio([{ quantity: 4, unitCost: 500 }, { quantity: -2, unitCost: 9_999 }, { quantity: 6, unitCost: 0 }])).toBe(500);
  });

  it("sem entrada com custo devolve null (quem chama usa o preço de custo)", () => {
    expect(custoMedio([])).toBeNull();
    expect(custoMedio([{ quantity: -1, unitCost: 100 }])).toBeNull();
  });
});

describe("efeitoAjuste", () => {
  it("aumento: debita Estoque e credita Ajustes de estoque pela diferença × custo", () => {
    const l = efeitoAjuste([{ quantityBefore: 10, quantityAfter: 12, unitCost: 950, description: "LIVRO" }], contas);
    expect(l).toEqual([
      { accountId: "estoque", debit: 1_900, credit: 0, description: "LIVRO" },
      { accountId: "ajustes", debit: 0, credit: 1_900, description: "LIVRO" },
    ]);
    validateJournal(l);
  });

  it("redução: o inverso", () => {
    const l = efeitoAjuste([{ quantityBefore: 10, quantityAfter: 7, unitCost: 420 }], contas);
    expect(l).toEqual([
      { accountId: "estoque", debit: 0, credit: 1_260, description: "" },
      { accountId: "ajustes", debit: 1_260, credit: 0, description: "" },
    ]);
  });

  it("sem diferença (ou sem custo), sem linha; várias linhas fecham débito = crédito", () => {
    expect(efeitoAjuste([{ quantityBefore: 5, quantityAfter: 5, unitCost: 100 }, { quantityBefore: 1, quantityAfter: 3, unitCost: 0 }], contas)).toEqual([]);
    const l = efeitoAjuste(
      [
        { quantityBefore: 5, quantityAfter: 8, unitCost: 333 },
        { quantityBefore: 2.5, quantityAfter: 0.5, unitCost: 1_001 },
      ],
      contas,
    );
    expect(l).toHaveLength(4);
    validateJournal(l);
  });

  it("valorAjuste arredonda para centavos", () => {
    expect(valorAjuste({ quantityBefore: 0, quantityAfter: 0.333, unitCost: 1_000 })).toBe(333);
    expect(valorAjuste({ quantityBefore: 1, quantityAfter: 0.7, unitCost: 1_000 })).toBe(-300);
  });
});

describe("lerContagem (CSV da contagem)", () => {
  const codigos = ["LIVRO", "BG-1"];

  it("lê código, quantidade contada e custo opcional", () => {
    expect(lerContagem("código;quantidade contada;custo\nlivro;40;9,50\nBG-1;300;", codigos)).toEqual({
      contagem: [
        { codigo: "LIVRO", quantidade: 40, custo: 950 },
        { codigo: "BG-1", quantidade: 300, custo: null },
      ],
      erros: [],
    });
  });

  it("recusa item fora da grade, quantidade negativa e código repetido", () => {
    const { contagem, erros } = lerContagem("codigo;quantidade\nXYZ;1\nLIVRO;-2\nBG-1;3\nbg-1;4", codigos);
    expect(contagem).toEqual([{ codigo: "BG-1", quantidade: 3, custo: null }]);
    expect(erros.map((e) => [e.linha, e.campo])).toEqual([
      [2, "codigo"],
      [3, "quantidade"],
      [5, "codigo"],
    ]);
  });
});

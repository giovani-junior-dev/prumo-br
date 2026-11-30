// Spec 09: cálculo de depreciação, puro e em centavos.
import { describe, expect, it } from "vitest";
import { baixa, cronograma, depreciar, lancamentoDepreciacao, type AtivoCalculo } from "@/lib/contabil/depreciacao";
import { isBalanced } from "@/lib/contabil/razao";

/** Data ao meio-dia UTC, como o resto do sistema guarda. */
const d = (s: string) => new Date(`${s}T12:00:00Z`);

const linhaReta = (extra: Partial<AtivoCalculo> = {}): AtivoCalculo => ({
  custo: 1_200_000,
  residual: 0,
  inicio: d("2026-01-01"),
  metodo: "STRAIGHT_LINE",
  vidaMeses: 60,
  rateio: "FULL_MONTH",
  ...extra,
});

describe("linha reta", () => {
  it("12.000,00 em 60 meses deprecia 200,00 por mês", () => {
    const a = linhaReta();
    expect(depreciar(a, d("2026-01-01"), d("2026-01-31"))).toBe(20_000);
    expect(depreciar(a, d("2026-02-01"), d("2026-02-28"))).toBe(20_000);
    expect(depreciar(a, d("2026-01-01"), d("2026-12-31"))).toBe(240_000);
  });

  it("com residual de 2.000,00 deprecia 166,67 por mês e o último mês fecha exato", () => {
    const a = linhaReta({ residual: 200_000 });
    expect(depreciar(a, d("2026-01-01"), d("2026-01-31"))).toBe(16_667);
    expect(depreciar(a, d("2026-02-01"), d("2026-02-28"))).toBe(16_667);
    // 59 meses de 166,67 = 9.833,53; o 60º mês leva o que falta para 10.000,00
    expect(depreciar(a, d("2030-12-01"), d("2030-12-31"))).toBe(1_000_000 - 59 * 16_667);
    expect(depreciar(a, d("2026-01-01"), d("2030-12-31"))).toBe(1_000_000);
  });

  it("não passa do valor depreciável depois do fim da vida útil", () => {
    const a = linhaReta({ residual: 200_000 });
    expect(depreciar(a, d("2031-01-01"), d("2031-12-31"))).toBe(0);
    expect(depreciar(a, d("2026-01-01"), d("2040-12-31"))).toBe(1_000_000);
  });

  it("com taxa anual usa custo × taxa: 20% a.a. sobre 12.000,00 = 200,00 por mês", () => {
    const a = linhaReta({ vidaMeses: null, taxaAnual: 20 });
    expect(depreciar(a, d("2026-01-01"), d("2026-01-31"))).toBe(20_000);
    expect(depreciar(a, d("2026-01-01"), d("2035-12-31"))).toBe(1_200_000);
  });

  it("nada antes da data de início", () => {
    const a = linhaReta({ inicio: d("2026-06-10") });
    expect(depreciar(a, d("2026-01-01"), d("2026-05-31"))).toBe(0);
  });

  it("exige vida útil ou taxa", () => {
    expect(() => depreciar(linhaReta({ vidaMeses: null, taxaAnual: null }), d("2026-01-01"), d("2026-01-31"))).toThrow(/vida útil ou taxa/);
  });
});

describe("rateio", () => {
  it("mês cheio: o mês de início conta inteiro, mesmo começando no dia 16", () => {
    const a = linhaReta({ inicio: d("2026-09-16") });
    expect(depreciar(a, d("2026-09-16"), d("2026-09-30"))).toBe(20_000);
  });

  it("dias corridos: começo no dia 16 de um mês de 30 dias deprecia metade do mês", () => {
    const a = linhaReta({ inicio: d("2026-09-16"), rateio: "ACTUAL_DAYS" });
    expect(depreciar(a, d("2026-09-16"), d("2026-09-30"))).toBe(10_000);
    expect(depreciar(a, d("2026-10-01"), d("2026-10-31"))).toBe(20_000);
  });

  it("dias corridos: a vida útil termina meio mês depois, no mesmo dia do início", () => {
    const a = linhaReta({ inicio: d("2026-09-16"), rateio: "ACTUAL_DAYS" });
    expect(depreciar(a, d("2031-09-01"), d("2031-09-30"))).toBe(10_000);
    expect(depreciar(a, d("2026-09-16"), d("2031-09-30"))).toBe(1_200_000);
  });
});

describe("saldo decrescente", () => {
  const decrescente = (extra: Partial<AtivoCalculo> = {}): AtivoCalculo => ({
    custo: 1_000_000,
    residual: 0,
    inicio: d("2026-01-01"),
    metodo: "DECLINING_200",
    taxaAnual: 20,
    rateio: "FULL_MONTH",
    ...extra,
  });

  it("200% com taxa linear de 20% a.a. sobre 10.000,00: 4.000,00 no 1º ano e 2.400,00 no 2º", () => {
    const a = decrescente();
    expect(depreciar(a, d("2026-01-01"), d("2026-12-31"))).toBe(400_000);
    expect(depreciar(a, d("2027-01-01"), d("2027-12-31"))).toBe(240_000);
    expect(depreciar(a, d("2028-01-01"), d("2028-12-31"))).toBe(144_000);
  });

  it("dentro do ano reparte o valor do ano em 12 meses", () => {
    const a = decrescente();
    expect(depreciar(a, d("2026-01-01"), d("2026-01-31"))).toBe(33_333);
    expect(depreciar(a, d("2027-01-01"), d("2027-01-31"))).toBe(20_000);
  });

  it("150% usa uma vez e meia a taxa linear: 3.000,00 no 1º ano", () => {
    const a = decrescente({ metodo: "DECLINING_150" });
    expect(depreciar(a, d("2026-01-01"), d("2026-12-31"))).toBe(300_000);
    expect(depreciar(a, d("2027-01-01"), d("2027-12-31"))).toBe(210_000);
  });

  it("taxa linear vem da vida útil quando não há taxa: 60 meses = 20% a.a.", () => {
    const a = decrescente({ taxaAnual: null, vidaMeses: 60 });
    expect(depreciar(a, d("2026-01-01"), d("2026-12-31"))).toBe(400_000);
  });

  it("nunca deixa o valor contábil abaixo do residual", () => {
    const a = decrescente({ residual: 500_000 });
    expect(depreciar(a, d("2026-01-01"), d("2026-12-31"))).toBe(400_000);
    expect(depreciar(a, d("2027-01-01"), d("2027-12-31"))).toBe(100_000);
    expect(depreciar(a, d("2028-01-01"), d("2040-12-31"))).toBe(0);
  });
});

describe("integral na compra e sem depreciação", () => {
  const ativo = (metodo: AtivoCalculo["metodo"]): AtivoCalculo => ({
    custo: 350_000,
    residual: 50_000,
    inicio: d("2026-03-20"),
    metodo,
    rateio: "ACTUAL_DAYS",
  });

  it("integral na compra lança todo o depreciável no primeiro período", () => {
    const a = ativo("FULL_PURCHASE");
    expect(depreciar(a, d("2026-03-01"), d("2026-03-31"))).toBe(300_000);
    expect(depreciar(a, d("2026-04-01"), d("2026-04-30"))).toBe(0);
    expect(depreciar(a, d("2026-01-01"), d("2026-02-28"))).toBe(0);
  });

  it("sem depreciação devolve zero em qualquer período", () => {
    const a = ativo("NONE");
    expect(depreciar(a, d("2026-03-01"), d("2030-12-31"))).toBe(0);
  });
});

describe("cronograma", () => {
  it("lista mês a mês o valor, o acumulado e o valor contábil", () => {
    const a = linhaReta({ residual: 200_000 });
    const c = cronograma(a, d("2026-03-31"));
    expect(c.map((l) => [l.mes.toISOString().slice(0, 10), l.valor, l.acumulada, l.valorContabil])).toEqual([
      ["2026-01-31", 16_667, 16_667, 1_183_333],
      ["2026-02-28", 16_667, 33_334, 1_166_666],
      ["2026-03-31", 16_667, 50_001, 1_149_999],
    ]);
  });

  it("dias corridos: o primeiro mês sai proporcional e o último para na data pedida", () => {
    const a = linhaReta({ inicio: d("2026-09-16"), rateio: "ACTUAL_DAYS" });
    const c = cronograma(a, d("2026-11-15"));
    expect(c.map((l) => [l.mes.toISOString().slice(0, 10), l.valor])).toEqual([
      ["2026-09-30", 10_000],
      ["2026-10-31", 20_000],
      ["2026-11-15", 10_000],
    ]);
  });

  it("vazio quando a data é anterior ao início", () => {
    expect(cronograma(linhaReta({ inicio: d("2026-06-01") }), d("2026-05-31"))).toEqual([]);
  });
});

describe("baixa e venda", () => {
  const contas = { imobilizado: "IMOB", acumulada: "ACUM", banco: "BANCO", ganho: "GANHO", perda: "PERDA" };
  const lado = (linhas: { accountId: string; debit: number; credit: number }[]) =>
    Object.fromEntries(linhas.map((l) => [l.accountId, l.debit ? `D ${l.debit}` : `C ${l.credit}`]));

  it("venda com ganho: D acumulada, D banco, C imobilizado e C ganho pela diferença", () => {
    const r = baixa({ custo: 1_000_000, acumulada: 600_000, preco: 500_000, contas });
    expect(r.ganhoPerda).toBe(100_000);
    expect(lado(r.linhas)).toEqual({ ACUM: "D 600000", BANCO: "D 500000", IMOB: "C 1000000", GANHO: "C 100000" });
    expect(isBalanced(r.linhas)).toBe(true);
  });

  it("venda com perda: D perda pela diferença", () => {
    const r = baixa({ custo: 1_000_000, acumulada: 600_000, preco: 300_000, contas });
    expect(r.ganhoPerda).toBe(-100_000);
    expect(lado(r.linhas)).toEqual({ ACUM: "D 600000", BANCO: "D 300000", IMOB: "C 1000000", PERDA: "D 100000" });
    expect(isBalanced(r.linhas)).toBe(true);
  });

  it("baixa sem venda: o valor contábil inteiro vira perda e não mexe no banco", () => {
    const r = baixa({ custo: 1_000_000, acumulada: 600_000, preco: 0, contas: { ...contas, banco: null } });
    expect(r.ganhoPerda).toBe(-400_000);
    expect(lado(r.linhas)).toEqual({ ACUM: "D 600000", IMOB: "C 1000000", PERDA: "D 400000" });
    expect(isBalanced(r.linhas)).toBe(true);
  });

  it("ativo totalmente depreciado baixado sem venda não tem ganho nem perda", () => {
    const r = baixa({ custo: 1_000_000, acumulada: 1_000_000, preco: 0, contas: { ...contas, banco: null } });
    expect(r.ganhoPerda).toBe(0);
    expect(lado(r.linhas)).toEqual({ ACUM: "D 1000000", IMOB: "C 1000000" });
  });

  it("venda exige a conta bancária", () => {
    expect(() => baixa({ custo: 1_000_000, acumulada: 0, preco: 100, contas: { ...contas, banco: null } })).toThrow(/conta bancária/);
  });
});

describe("lançamento da rodada", () => {
  it("agrupa por par de contas e cita os ativos na descrição", () => {
    const linhas = lancamentoDepreciacao([
      { numero: "FA-0001", contaDespesa: "DESP", contaAcumulada: "ACUM-A", valor: 10_000 },
      { numero: "FA-0002", contaDespesa: "DESP", contaAcumulada: "ACUM-A", valor: 5_000 },
      { numero: "FA-0003", contaDespesa: "DESP", contaAcumulada: "ACUM-B", valor: 2_500 },
      { numero: "FA-0004", contaDespesa: "DESP", contaAcumulada: "ACUM-B", valor: 0 },
    ]);
    expect(linhas).toEqual([
      { accountId: "DESP", debit: 15_000, credit: 0, description: "Depreciação FA-0001, FA-0002" },
      { accountId: "ACUM-A", debit: 0, credit: 15_000, description: "Depreciação FA-0001, FA-0002" },
      { accountId: "DESP", debit: 2_500, credit: 0, description: "Depreciação FA-0003" },
      { accountId: "ACUM-B", debit: 0, credit: 2_500, description: "Depreciação FA-0003" },
    ]);
    expect(isBalanced(linhas)).toBe(true);
  });

  it("sem valor a lançar devolve lista vazia", () => {
    expect(lancamentoDepreciacao([{ numero: "FA-0001", contaDespesa: "D", contaAcumulada: "A", valor: 0 }])).toEqual([]);
  });
});

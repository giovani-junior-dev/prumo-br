// Spec 11, fase 6: orçamento (cálculos puros).
import { describe, expect, it } from "vitest";
import type { LedgerRow } from "@/lib/contabil/relatorios";
import { actualByAccountMonth, budgetToCsv, budgetVariance, fillFromActual, parseBudgetCsv, repeatAcross } from "@/lib/contabil/orcamento";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);
const L = (accountId: string, type: string, date: string, debit: number, credit: number): LedgerRow => ({ accountId, code: accountId, name: accountId, type, date: dia(date), debit, credit });

describe("R14: orçamento", () => {
  const rows = [
    L("rec", "REVENUE", "2025-01-10", 0, 100000),
    L("rec", "REVENUE", "2025-01-20", 0, 50000),
    L("rec", "REVENUE", "2025-03-05", 2000, 0),
    L("alu", "EXPENSE", "2025-02-01", 30000, 0),
    L("ban", "BANK", "2025-02-01", 0, 30000),
    L("rec", "REVENUE", "2026-01-10", 0, 99999),
  ];
  const real = actualByAccountMonth(rows, 2025);

  it("realizado por conta e mês no lado natural, só contas de resultado", () => {
    expect(real.get("rec")).toEqual([150000, 0, -2000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(real.get("alu")?.[1]).toBe(30000);
    expect(real.has("ban")).toBe(false);
  });
  it("preenche a partir do realizado com % de ajuste", () => {
    const f = fillFromActual(real, 10);
    expect(f.get("rec")).toEqual([165000, 0, -2200, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(f.get("alu")?.[1]).toBe(33000);
    expect(fillFromActual(real, -5).get("alu")?.[1]).toBe(28500);
  });
  it("repete o valor de um mês nos meses seguintes", () => {
    expect(repeatAcross([0, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 900], 2)).toEqual([0, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500]);
  });
  it("exporta e importa CSV no padrão brasileiro", () => {
    const csv = budgetToCsv(new Map([["rec", [165000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 123456]]]), [{ id: "rec", code: "4.1.01", name: "Receita de serviços" }]);
    expect(csv.split("\r\n")[0]).toBe("﻿Conta;Nome;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez");
    expect(csv.split("\r\n")[1]).toBe("4.1.01;Receita de serviços;1.650,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;1.234,56");
    const back = parseBudgetCsv(csv + "\r\n9.9.99;Inexistente;1,00\r\n", [{ id: "rec", code: "4.1.01", name: "x" }]);
    expect(back.lines.get("rec")).toEqual([165000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 123456]);
    expect(back.errors).toEqual(["Linha 3: conta 9.9.99 não encontrada."]);
  });
  it("variação orçado × realizado no mês e acumulado, com diferença e %", () => {
    const budget = new Map([
      ["rec", [100000, 100000, 100000, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
      ["alu", [0, 20000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ]);
    const v = budgetVariance(budget, real, 2);
    const rec = v.find((r) => r.accountId === "rec")!;
    expect(rec.month).toEqual({ budget: 100000, actual: 0, diff: -100000, pct: -100 });
    expect(rec.ytd).toEqual({ budget: 200000, actual: 150000, diff: -50000, pct: -25 });
    const alu = v.find((r) => r.accountId === "alu")!;
    expect(alu.month).toEqual({ budget: 20000, actual: 30000, diff: 10000, pct: 50 });
    expect(budgetVariance(new Map([["x", Array(12).fill(0)]]), new Map([["x", [500, ...Array(11).fill(0)]]]), 1)[0].month.pct).toBeNull();
  });
});

// ---------- Indicadores [R11, X23] ----------
import { computeIndicators, DEFAULT_METRICS, INDICATORS, parseMetrics } from "@/lib/contabil/indicadores";

describe("R11/X23: indicadores", () => {
  const T: Record<string, string> = { banco: "BANK", ar: "CURRENT_ASSET", ap: "CURRENT_LIABILITY", emp: "LONG_TERM_LIABILITY", cap: "EQUITY", rec: "REVENUE", out: "OTHER_INCOME", cmv: "DIRECT_COST", alu: "EXPENSE", tar: "EXPENSE" };
  const j = (date: string, d: string, c: string, v: number): LedgerRow[] => [
    { accountId: d, code: d, name: d, type: T[d], date: dia(date), debit: v, credit: 0 },
    { accountId: c, code: c, name: c, type: T[c], date: dia(date), debit: 0, credit: v },
  ];
  const rows = [
    ...j("2025-12-01", "banco", "cap", 100000),
    ...j("2026-01-15", "ar", "rec", 60000),
    ...j("2026-02-01", "banco", "ar", 30000),
    ...j("2026-02-10", "alu", "ap", 20000),
    ...j("2026-02-11", "cmv", "ap", 10000),
    ...j("2026-03-01", "ap", "banco", 15000),
    ...j("2026-03-10", "banco", "emp", 50000),
    ...j("2026-03-15", "tar", "banco", 1000),
    ...j("2026-03-20", "banco", "out", 2000),
  ];
  const ind = computeIndicators(rows, dia("2026-01-01"), dia("2026-03-31"), { receivable: "ar", payable: "ap" });

  it("receita, despesa e lucro", () => {
    expect(ind.values.receita).toBe(62000);
    expect(ind.values.despesa).toBe(31000);
    expect(ind.values.lucro).toBe(31000);
  });
  it("margem bruta = lucro bruto / receita operacional e margem líquida = lucro / receita total", () => {
    expect(ind.values.margemBruta).toBeCloseTo(83.333, 2);
    expect(ind.values.margemLiquida).toBeCloseTo(50, 5);
  });
  it("maiores despesas em ordem de valor", () => {
    expect(ind.topExpenses.map((e) => [e.accountId, e.amount])).toEqual([["alu", 20000], ["cmv", 10000], ["tar", 1000]]);
  });
  it("prazo médio de recebimento e de pagamento em dias", () => {
    expect(ind.values.pmr).toBe(45);
    expect(ind.values.pmp).toBe(45);
  });
  it("liquidez corrente, endividamento e giro de caixa", () => {
    expect(ind.values.liquidez).toBeCloseTo(196000 / 15000, 5);
    expect(ind.values.endividamento).toBeCloseTo((65000 / 196000) * 100, 5);
    expect(ind.values.giroCaixa).toBeCloseTo(62000 / 133000, 5);
  });
  it("sem base de cálculo o índice fica vazio", () => {
    const vazio = computeIndicators(rows, dia("2025-01-01"), dia("2025-03-31"), { receivable: "ar", payable: "ap" });
    expect(vazio.values.receita).toBe(0);
    expect(vazio.values.margemBruta).toBeNull();
    expect(vazio.values.pmr).toBeNull();
    expect(vazio.values.liquidez).toBeNull();
  });
  it("cada índice tem rótulo e fórmula; a escolha do usuário ignora chaves inválidas", () => {
    expect(INDICATORS.every((i) => i.label && i.formula)).toBe(true);
    expect(parseMetrics("receita,xyz,pmr")).toEqual(["receita", "pmr"]);
    expect(parseMetrics("")).toEqual(DEFAULT_METRICS);
  });
});

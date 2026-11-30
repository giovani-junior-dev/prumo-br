// Spec 11, fase 5: fluxo de caixa completo (cálculos puros).
import { describe, expect, it } from "vitest";
import { cashflowProjection } from "@/lib/contabil/relatorios";
import { groupProjection, suggestedActions } from "@/lib/contabil/fluxo-projecao";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);
const hoje = dia("2026-11-11"); // quarta

describe("R10: agrupar a projeção", () => {
  const items = [
    { kind: "IN" as const, dueDate: dia("2026-11-05"), amount: 1000, label: "FAT-1", contactName: "Alfa" },
    { kind: "OUT" as const, dueDate: dia("2026-11-13"), amount: 4000, label: "CP-1", contactName: "Fornecedor" },
    { kind: "IN" as const, dueDate: dia("2026-11-17"), amount: 2500, label: "FAT-2", contactName: "Beta" },
    { kind: "OUT" as const, dueDate: dia("2026-12-02"), amount: 300, label: "CP-2", contactName: "Fornecedor" },
  ];
  const p = cashflowProjection(2000, items, hoje, 30);
  it("por semana (segunda a domingo), com entradas, saídas e saldo no fim de cada semana", () => {
    const g = groupProjection(p.series, "semana");
    expect(g.map((b) => [b.label, b.inflow, b.outflow, b.closing])).toEqual([
      ["09/11 a 15/11", 1000, 4000, -1000],
      ["16/11 a 22/11", 2500, 0, 1500],
      ["23/11 a 29/11", 0, 0, 1500],
      ["30/11 a 06/12", 0, 300, 1200],
      ["07/12 a 13/12", 0, 0, 1200],
    ]);
  });
  it("por mês e por dia", () => {
    expect(groupProjection(p.series, "mes").map((b) => [b.label, b.inflow, b.outflow, b.closing])).toEqual([
      ["nov/2026", 3500, 4000, 1500],
      ["dez/2026", 0, 300, 1200],
    ]);
    const d = groupProjection(p.series, "dia");
    expect(d).toHaveLength(31);
    expect(d[0]).toMatchObject({ label: "11/11", inflow: 1000, closing: 3000 });
  });
  it("ações sugeridas: cobrar vencidas e segurar contas que vencem antes do saldo ficar negativo", () => {
    const a = suggestedActions(p.items, p.series, hoje);
    expect(a.collect.map((i) => i.label)).toEqual(["FAT-1"]);
    expect(a.negativeOn).toEqual(dia("2026-11-13"));
    expect(a.hold.map((i) => i.label)).toEqual(["CP-1"]);
    const ok = suggestedActions(p.items, cashflowProjection(100000, items, hoje, 30).series, hoje);
    expect(ok.negativeOn).toBeNull();
    expect(ok.hold).toEqual([]);
  });
});

// ---------- X20: lançamentos manuais e previsões ----------
import { expandManualItems, forecastRecurring, itensDosDocumentos } from "@/lib/contabil/fluxo-projecao";

describe("X20: itens manuais recorrentes, previsões e exclusões", () => {
  const ate = dia("2027-01-10");
  const manuais = [
    { id: "m1", date: dia("2026-11-15"), description: "Aluguel", amount: -3000, recurring: true, frequency: "MENSAL", endDate: null },
    { id: "m2", date: dia("2026-11-20"), description: "Aporte", amount: 500, recurring: false, frequency: null, endDate: null },
    { id: "m3", date: dia("2026-11-12"), description: "Estacionamento", amount: -100, recurring: true, frequency: "SEMANAL", endDate: dia("2026-11-30") },
    { id: "m4", date: dia("2026-10-01"), description: "Passado", amount: -50, recurring: false, frequency: null, endDate: null },
  ];
  it("repete itens recorrentes até o fim do horizonte ou da data final", () => {
    const occ = expandManualItems(manuais, hoje, ate);
    expect(occ.map((o) => [o.label, o.dueDate?.toISOString().slice(0, 10), o.kind, o.amount])).toEqual([
      ["Estacionamento", "2026-11-12", "OUT", 100],
      ["Aluguel", "2026-11-15", "OUT", 3000],
      ["Estacionamento", "2026-11-19", "OUT", 100],
      ["Aporte", "2026-11-20", "IN", 500],
      ["Estacionamento", "2026-11-26", "OUT", 100],
      ["Aluguel", "2026-12-15", "OUT", 3000],
    ]);
  });

  const hist = (contactId: string, kind: "IN" | "OUT", accountId: string, amount: number, meses: string[]) =>
    meses.map((m) => ({ contactId, contactName: contactId, accountId, kind, date: dia(`${m}-10`), amount }));
  const historico = [
    ...hist("Alfa", "IN", "receita", 1000, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
    ...hist("Beta", "OUT", "despesa", 200, ["2026-09", "2026-10"]),
    ...hist("Gama", "OUT", "aluguel", 400, ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]),
    ...hist("Delta", "IN", "receita", 300, ["2026-07", "2026-08", "2026-09", "2026-10"]),
    ...hist("Alfa", "IN", "receita", 9999, ["2026-03"]),
  ];
  const prev = forecastRecurring(historico, hoje, ate, { contacts: ["Delta"], accounts: ["aluguel"] }, [{ contactId: "Alfa", kind: "IN", dueDate: dia("2026-12-05") }]);

  it("prevê pela média dos últimos 6 meses só para contatos recorrentes, sem excluídos e sem repetir mês com documento aberto", () => {
    expect(prev.map((p) => [p.contactName, p.kind, p.dueDate?.toISOString().slice(0, 10), p.amount])).toEqual([["Alfa", "IN", "2027-01-10", 833]]);
  });

  it("projeção semanal soma documentos, manuais e previsões", () => {
    const docs = [{ kind: "IN" as const, dueDate: dia("2026-11-13"), amount: 4000, label: "FAT-9", contactName: "Alfa" }];
    const p = cashflowProjection(1000, [...docs, ...expandManualItems(manuais, hoje, ate), ...prev], hoje, 60);
    const semanas = groupProjection(p.series, "semana");
    expect(semanas[0]).toMatchObject({ label: "09/11 a 15/11", inflow: 4000, outflow: 3100, closing: 1900 });
    expect(semanas[1]).toMatchObject({ inflow: 500, outflow: 100, closing: 2300 });
    expect(semanas.at(-1)).toMatchObject({ label: "04/01 a 10/01", inflow: 833 });
    expect(p.endBalance).toBe(1000 + 4000 + 500 + 833 - 3000 * 2 - 300);
  });
});

describe("R10: projeção semanal com recorrência e data planejada", () => {
  // CP-10 vence dia 13, mas o pagamento foi planejado para dia 25; CP-12 vence dia 30, planejada para ontem (entra hoje).
  const docs = [
    { id: "c1", type: "BILL", number: "CP-10", dueDate: dia("2026-11-13"), plannedPaymentDate: dia("2026-11-25"), amountDue: 4000, contactName: "Fornecedor" },
    { id: "c2", type: "BILL", number: "CP-11", dueDate: dia("2026-11-18"), plannedPaymentDate: null, amountDue: 700, contactName: "Fornecedor" },
    { id: "c3", type: "BILL", number: "CP-12", dueDate: dia("2026-11-30"), plannedPaymentDate: dia("2026-11-10"), amountDue: 300, contactName: "Fornecedor" },
    { id: "f1", type: "INVOICE", number: "FAT-10", dueDate: dia("2026-11-12"), amountDue: 2000, contactName: "Alfa" },
  ];
  const aluguel = [{ id: "m1", date: dia("2026-11-16"), description: "Aluguel", amount: -1000, recurring: true, frequency: "SEMANAL", endDate: null }];

  it("usa a data planejada no lugar do vencimento e marca o item", () => {
    const itens = itensDosDocumentos(docs);
    expect(itens.map((i) => [i.label, i.dueDate?.toISOString().slice(0, 10), i.planejada ?? false])).toEqual([
      ["CP-10", "2026-11-25", true],
      ["CP-11", "2026-11-18", false],
      ["CP-12", "2026-11-10", true],
      ["FAT-10", "2026-11-12", false],
    ]);
  });

  it("agrupa por semana com o aluguel semanal e as contas nas datas planejadas", () => {
    const p = cashflowProjection(3000, [...itensDosDocumentos(docs), ...expandManualItems(aluguel, hoje, dia("2026-12-11"))], hoje, 30);
    expect(groupProjection(p.series, "semana").map((b) => [b.label, b.inflow, b.outflow, b.closing])).toEqual([
      ["09/11 a 15/11", 2000, 300, 4700],
      ["16/11 a 22/11", 0, 1700, 3000],
      ["23/11 a 29/11", 0, 5000, -2000],
      ["30/11 a 06/12", 0, 1000, -3000],
      ["07/12 a 13/12", 0, 1000, -4000],
    ]);
    expect(suggestedActions(p.items, p.series, hoje).negativeOn).toEqual(dia("2026-11-25"));
  });
});

// Spec 11, fase 3: vendas, compras e contatos (cálculos puros).
import { describe, expect, it } from "vitest";
import { agingDetail, contactActivity, expenseDetail, revenueExpenseByContact, summarizeDocuments } from "@/lib/contabil/relatorios-documentos";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);

describe("R07: vencimentos detalhados", () => {
  const d = agingDetail(
    [
      { documentId: "1", number: "FAT-1", contactId: "b", contactName: "Beta", issueDate: dia("2026-08-01"), dueDate: dia("2026-08-31"), amount: 1000 },
      { documentId: "2", number: "FAT-2", contactId: "a", contactName: "Alfa", issueDate: dia("2026-11-01"), dueDate: dia("2026-11-30"), amount: 500 },
      { documentId: "3", number: "FAT-3", contactId: "b", contactName: "Beta", issueDate: dia("2026-10-01"), dueDate: dia("2026-10-31"), amount: 250 },
      { documentId: "4", number: "FAT-4", contactId: "a", contactName: "Alfa", issueDate: dia("2026-10-01"), dueDate: dia("2026-10-10"), amount: 0 },
    ],
    dia("2026-11-14"),
  );
  it("agrupa por contato em ordem alfabética, documento a documento, ordenado por vencimento", () => {
    expect(d.groups.map((g) => g.contactName)).toEqual(["Alfa", "Beta"]);
    expect(d.groups[1].docs.map((x) => x.number)).toEqual(["FAT-1", "FAT-3"]);
    expect(d.groups[1].total).toBe(1250);
  });
  it("calcula dias de atraso e faixa na data escolhida", () => {
    expect(d.groups[1].docs[0]).toMatchObject({ daysOverdue: 75, bucket: 3 });
    expect(d.groups[1].docs[1]).toMatchObject({ daysOverdue: 14, bucket: 1 });
    expect(d.groups[0].docs[0]).toMatchObject({ daysOverdue: 0, bucket: 0 });
    expect(d.totals).toEqual([500, 250, 0, 1000, 0]);
    expect(d.total).toBe(1750);
  });
});

describe("R16: faturas resumido por contato e situação", () => {
  it("soma quantidade, total, pago e em aberto por contato e situação", () => {
    const r = summarizeDocuments([
      { contactName: "Beta", status: "PAID", total: 300, amountPaid: 300, amountDue: 0 },
      { contactName: "Alfa", status: "AUTHORISED", total: 100, amountPaid: 40, amountDue: 60 },
      { contactName: "Alfa", status: "AUTHORISED", total: 200, amountPaid: 0, amountDue: 200 },
      { contactName: "Alfa", status: "PAID", total: 50, amountPaid: 50, amountDue: 0 },
    ]);
    expect(r.groups.map((g) => [g.contactName, g.status, g.count, g.total, g.paid, g.due])).toEqual([
      ["Alfa", "AUTHORISED", 2, 300, 40, 260],
      ["Alfa", "PAID", 1, 50, 50, 0],
      ["Beta", "PAID", 1, 300, 300, 0],
    ]);
    expect(r.totals).toEqual({ count: 4, total: 650, paid: 390, due: 260 });
  });
});

describe("R15: por contato", () => {
  it("receitas e despesas por contato a partir do razão", () => {
    const r = revenueExpenseByContact([
      { contactId: "a", contactName: "Alfa", type: "REVENUE", debit: 0, credit: 1000 },
      { contactId: "a", contactName: "Alfa", type: "REVENUE", debit: 100, credit: 0 },
      { contactId: "a", contactName: "Alfa", type: "EXPENSE", debit: 300, credit: 0 },
      { contactId: "b", contactName: "Beta", type: "DIRECT_COST", debit: 700, credit: 0 },
      { contactId: "b", contactName: "Beta", type: "CURRENT_ASSET", debit: 999, credit: 0 },
      { contactId: null, contactName: "", type: "REVENUE", debit: 0, credit: 5 },
    ]);
    expect(r.rows).toEqual([
      { contactId: "a", contactName: "Alfa", revenue: 900, expense: 300, net: 600 },
      { contactId: "b", contactName: "Beta", revenue: 0, expense: 700, net: -700 },
    ]);
  });
  it("atividade: emitidas e pagas no período e prazo médio ponderado pelo valor pago", () => {
    const r = contactActivity(
      [
        { contactId: "a", contactName: "Alfa", issueDate: dia("2026-10-01"), total: 1000, payments: [{ date: dia("2026-10-11"), amount: 600 }, { date: dia("2026-10-31"), amount: 400 }] },
        { contactId: "a", contactName: "Alfa", issueDate: dia("2026-10-20"), total: 500, payments: [] },
        { contactId: "a", contactName: "Alfa", issueDate: dia("2026-09-01"), total: 200, payments: [{ date: dia("2026-10-01"), amount: 200 }] },
        { contactId: "b", contactName: "Beta", issueDate: dia("2026-11-02"), total: 300, payments: [] },
      ],
      dia("2026-10-01"),
      dia("2026-10-31"),
    );
    expect(r.rows).toEqual([{ contactId: "a", contactName: "Alfa", issuedCount: 2, issuedTotal: 1500, paidCount: 2, paidTotal: 1200, avgDays: 20 }]);
    expect(r.avgDays).toBe(20);
  });
});

describe("R23: detalhe de despesas", () => {
  const claims = [
    { number: "DSP-1", date: dia("2026-11-01"), payee: "Posto", userName: "Carlos", accountName: "Combustível", status: "PAID", amount: 100 },
    { number: "DSP-2", date: dia("2026-11-02"), payee: "Hotel", userName: "Ana", accountName: "Viagens", status: "APPROVED", amount: 500 },
    { number: "DSP-3", date: dia("2026-11-03"), payee: "Táxi", userName: "Carlos", accountName: "Viagens", status: "APPROVED", amount: 40 },
  ];
  it("agrupa por situação, pessoa ou conta com subtotal", () => {
    expect(expenseDetail(claims, "status").map((g) => [g.label, g.total, g.items.length])).toEqual([
      ["Aprovada", 540, 2],
      ["Paga", 100, 1],
    ]);
    expect(expenseDetail(claims, "pessoa").map((g) => [g.label, g.total])).toEqual([
      ["Ana", 500],
      ["Carlos", 140],
    ]);
    expect(expenseDetail(claims, "conta").map((g) => [g.label, g.total])).toEqual([
      ["Combustível", 100],
      ["Viagens", 540],
    ]);
  });
});

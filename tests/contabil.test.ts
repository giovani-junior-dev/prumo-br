import { describe, expect, it } from "vitest";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate } from "@/lib/contabil/datas";
import { computeTotals, computeLine, type TaxRateInput } from "@/lib/contabil/totais";
import { applyPayment, canTransition, displayStatus, formatSequence, isOverdue } from "@/lib/contabil/status";
import { postBankTransaction, postDocument, postPayment, postTransfer, validateJournal, LancamentoInvalido } from "@/lib/contabil/razao";
import { agingBucket, agingReport, weeklyBuckets } from "@/lib/contabil/vencimentos";
import { matchScore, parseCSV, parseOFX, suggestMatches } from "@/lib/contabil/conciliacao";
import { balanceSheet, cashflowProjection, profitAndLoss, trialBalance, type LedgerRow } from "@/lib/contabil/relatorios";

const d = (s: string) => parseDate(s)!;

const ISS: TaxRateInput = { id: "iss", name: "Serviços", components: [{ name: "ISS", rate: 5 }, { name: "PIS", rate: 0.65 }, { name: "COFINS", rate: 3 }] };
const ICMS: TaxRateInput = { id: "icms", name: "Mercadorias", components: [{ name: "ICMS", rate: 18 }] };
const ACC = { receivable: "AR", payable: "AP", taxPayable: "TP", taxRecoverable: "TR" };

describe("formatação", () => {
  it("formata BRL", () => {
    expect(formatBRL(123456)).toBe("R$ 1.234,56");
    expect(formatBRL(-5)).toBe("-R$ 0,05");
  });
  it("lê valores digitados", () => {
    expect(parseBRL("1.234,56")).toBe(123456);
    expect(parseBRL("R$ 10")).toBe(1000);
    expect(parseBRL("1234.5")).toBe(123450);
    expect(parseBRL("-35,90")).toBe(-3590);
    expect(parseBRL("1.000")).toBe(100000);
    expect(parseBRL("abc")).toBeNull();
  });
  it("datas dd/mm/aaaa", () => {
    expect(formatDate(d("2026-11-13"))).toBe("13/11/2026");
    expect(formatDate(d("05/01/2026"))).toBe("05/01/2026");
  });
});

describe("totais e impostos", () => {
  it("imposto por fora soma ao total, por componente", () => {
    const t = computeTotals([{ quantity: 2, unitPrice: 50000, taxRateId: "iss" }], "EXCLUSIVE", [ISS]);
    expect(t.subtotal).toBe(100000);
    expect(t.taxTotal).toBe(5000 + 650 + 3000);
    expect(t.total).toBe(108650);
    expect(t.taxes.map((x) => x.name)).toEqual(["ISS", "PIS", "COFINS"]);
  });
  it("imposto incluso não muda o total", () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 55000, taxRateId: "iss" }], "INCLUSIVE", [ISS]);
    expect(t.total).toBe(55000);
    expect(t.subtotal).toBe(55000);
    // 550 − 550/1,0865 = 43,79
    expect(t.taxTotal).toBe(4379);
    expect(t.taxes.reduce((s, x) => s + x.amount, 0)).toBe(4379);
  });
  it("aplica desconto antes do imposto", () => {
    const l = computeLine({ quantity: 3, unitPrice: 1000, discountPct: 10, taxRateId: "icms" }, "EXCLUSIVE", ICMS);
    expect(l.lineAmount).toBe(2700);
    expect(l.taxAmount).toBe(486);
  });
  it("sem imposto", () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 999, taxRateId: "iss" }], "NONE", [ISS]);
    expect(t.taxTotal).toBe(0);
    expect(t.total).toBe(999);
  });
  it("quantidade fracionada arredonda em centavos", () => {
    const t = computeTotals([{ quantity: 1.5, unitPrice: 333 }], "EXCLUSIVE", []);
    expect(t.total).toBe(500);
  });
});

describe("status e pagamentos", () => {
  const hoje = d("2026-11-13");
  it("fatura vencida: aprovada, com saldo e vencimento passado", () => {
    expect(isOverdue({ status: "AUTHORISED", dueDate: d("2026-11-12"), amountDue: 100 }, hoje)).toBe(true);
    expect(isOverdue({ status: "AUTHORISED", dueDate: d("2026-11-13"), amountDue: 100 }, hoje)).toBe(false);
    expect(isOverdue({ status: "AUTHORISED", dueDate: d("2026-11-01"), amountDue: 0 }, hoje)).toBe(false);
    expect(isOverdue({ status: "DRAFT", dueDate: d("2026-11-01"), amountDue: 100 }, hoje)).toBe(false);
    expect(displayStatus({ type: "INVOICE", status: "AUTHORISED", dueDate: d("2026-10-01"), amountDue: 1 }, hoje)).toBe("OVERDUE");
  });
  it("pagamento parcial reduz o saldo; saldo zerado marca como paga", () => {
    const doc = { status: "AUTHORISED", total: 10000, amountPaid: 0, amountDue: 10000 };
    const p1 = applyPayment(doc, 4000);
    expect(p1).toEqual({ amountPaid: 4000, amountDue: 6000, status: "AUTHORISED" });
    const p2 = applyPayment({ ...doc, ...p1 }, 6000);
    expect(p2.status).toBe("PAID");
    expect(p2.amountDue).toBe(0);
  });
  it("recusa pagamento acima do saldo ou em rascunho", () => {
    expect(() => applyPayment({ status: "AUTHORISED", total: 100, amountPaid: 0, amountDue: 100 }, 101)).toThrow();
    expect(() => applyPayment({ status: "DRAFT", total: 100, amountPaid: 0, amountDue: 100 }, 50)).toThrow();
  });
  it("fluxo de status", () => {
    expect(canTransition("INVOICE", "DRAFT", "SUBMITTED")).toBe(true);
    expect(canTransition("INVOICE", "SUBMITTED", "AUTHORISED")).toBe(true);
    expect(canTransition("INVOICE", "PAID", "DRAFT")).toBe(false);
    expect(canTransition("INVOICE", "AUTHORISED", "VOIDED")).toBe(true);
    expect(canTransition("QUOTE", "ACCEPTED", "INVOICED")).toBe(true);
    expect(canTransition("PURCHASE_ORDER", "AUTHORISED", "BILLED")).toBe(true);
  });
  it("numeração sequencial", () => {
    expect(formatSequence("FAT", 1)).toBe("FAT-0001");
    expect(formatSequence("FAT", 123)).toBe("FAT-0123");
  });
});

describe("partidas dobradas", () => {
  it("rejeita lançamento desbalanceado", () => {
    expect(() => validateJournal([{ accountId: "a", debit: 100, credit: 0 }, { accountId: "b", debit: 0, credit: 90 }])).toThrow(LancamentoInvalido);
    expect(() => validateJournal([{ accountId: "a", debit: 100, credit: 100 }, { accountId: "b", debit: 0, credit: 0 }])).toThrow();
    expect(() => validateJournal([{ accountId: "a", debit: 100, credit: 0 }])).toThrow();
  });
  it("fatura: D clientes / C receita / C impostos", () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 100000, taxRateId: "iss" }], "EXCLUSIVE", [ISS]);
    const lines = postDocument(
      { id: "f1", type: "INVOICE", contactId: "c1", number: "FAT-0001", total: t.total, lines: [{ accountId: "REC", net: t.lines[0].net, taxAmount: t.lines[0].taxAmount }] },
      ACC,
    );
    const by = (id: string) => lines.find((l) => l.accountId === id)!;
    expect(by("AR").debit).toBe(108650);
    expect(by("REC").credit).toBe(100000);
    expect(by("TP").credit).toBe(8650);
  });
  it("fatura com imposto incluso continua balanceada", () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 55000, taxRateId: "iss" }, { quantity: 2, unitPrice: 1234, taxRateId: "icms" }], "INCLUSIVE", [ISS, ICMS]);
    const lines = postDocument(
      { id: "f", type: "INVOICE", contactId: "c", number: "X", total: t.total, lines: t.lines.map((l) => ({ accountId: "REC", net: l.net, taxAmount: l.taxAmount })) },
      ACC,
    );
    expect(() => validateJournal(lines)).not.toThrow();
  });
  it("conta a pagar: D despesa / D imposto a recuperar / C fornecedores", () => {
    const lines = postDocument({ id: "b", type: "BILL", contactId: "s", number: "CP-1", total: 11800, lines: [{ accountId: "DESP", net: 10000, taxAmount: 1800 }] }, ACC);
    expect(lines.find((l) => l.accountId === "AP")!.credit).toBe(11800);
    expect(lines.find((l) => l.accountId === "DESP")!.debit).toBe(10000);
    expect(lines.find((l) => l.accountId === "TR")!.debit).toBe(1800);
  });
  it("nota de crédito inverte a fatura", () => {
    const lines = postDocument({ id: "n", type: "CREDIT_NOTE", contactId: "c", number: "NC-1", total: 500, lines: [{ accountId: "REC", net: 500, taxAmount: 0 }] }, ACC);
    expect(lines.find((l) => l.accountId === "AR")!.credit).toBe(500);
    expect(lines.find((l) => l.accountId === "REC")!.debit).toBe(500);
  });
  it("pagamentos e movimentos bancários", () => {
    const rec = postPayment({ amount: 300, bankAccountId: "BCO", documentId: "f", contactId: "c", docType: "INVOICE", number: "FAT-1" }, ACC);
    expect(rec.find((l) => l.accountId === "BCO")!.debit).toBe(300);
    const pay = postPayment({ amount: 300, bankAccountId: "BCO", documentId: "b", contactId: "s", docType: "BILL", number: "CP-1" }, ACC);
    expect(pay.find((l) => l.accountId === "BCO")!.credit).toBe(300);
    const spent = postBankTransaction({ amount: -1100, bankAccountId: "BCO", accountId: "DESP", description: "Tarifa" });
    expect(spent.find((l) => l.accountId === "DESP")!.debit).toBe(1100);
    const tr = postTransfer({ amount: 500, fromAccountId: "BCO", toAccountId: "POUP", description: "Aplicação" });
    expect(tr.find((l) => l.accountId === "POUP")!.debit).toBe(500);
    expect(() => postTransfer({ amount: 1, fromAccountId: "A", toAccountId: "A", description: "" })).toThrow();
  });
});

describe("vencimentos", () => {
  const hoje = d("2026-11-13");
  it("faixas 30/60/90", () => {
    expect(agingBucket(d("2026-11-20"), hoje)).toBe(0);
    expect(agingBucket(d("2026-11-01"), hoje)).toBe(1);
    expect(agingBucket(d("2026-09-30"), hoje)).toBe(2);
    expect(agingBucket(d("2026-08-20"), hoje)).toBe(3);
    expect(agingBucket(d("2026-01-01"), hoje)).toBe(4);
  });
  it("agrupa por contato e soma", () => {
    const r = agingReport(
      [
        { contactId: "a", contactName: "Alfa", dueDate: d("2026-11-01"), amount: 100 },
        { contactId: "a", contactName: "Alfa", dueDate: d("2026-12-01"), amount: 50 },
        { contactId: "b", contactName: "Beta", dueDate: d("2026-07-01"), amount: 70 },
      ],
      hoje,
    );
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0].buckets).toEqual([50, 100, 0, 0, 0]);
    expect(r.totals).toEqual([50, 100, 0, 0, 70]);
    expect(r.total).toBe(220);
  });
  it("faixas semanais do painel", () => {
    const b = weeklyBuckets([{ dueDate: d("2026-11-01"), amount: 10 }, { dueDate: d("2026-11-14"), amount: 20 }, { dueDate: d("2027-01-01"), amount: 5 }], hoje);
    expect(b[0].value).toBe(10);
    expect(b[1].value).toBe(20);
    expect(b[4].value).toBe(5);
  });
});

describe("conciliação", () => {
  const line = { date: d("2026-10-30"), payee: "Universidade Serra Azul", reference: "0025", amount: 618750 };
  it("sugere o documento de mesmo valor e nome", () => {
    const s = suggestMatches(line, [
      { kind: "DOCUMENT", id: "x", date: d("2026-10-22"), contactName: "Universidade Serra Azul", reference: "FAT-0025", amount: 618750 },
      { kind: "DOCUMENT", id: "y", date: d("2026-10-22"), contactName: "Outro Cliente", reference: "FAT-0099", amount: 618750 },
      { kind: "DOCUMENT", id: "z", date: d("2026-10-22"), contactName: "Universidade Serra Azul", reference: "FAT-0026", amount: 10000 },
    ]);
    expect(s[0].id).toBe("x");
    expect(s.find((c) => c.id === "z")).toBeUndefined();
  });
  it("não casa recebimento com pagamento", () => {
    expect(matchScore(line, { kind: "TRANSACTION", id: "t", date: line.date, contactName: line.payee, reference: "", amount: -618750 })).toBe(0);
  });
  it("lê CSV brasileiro", () => {
    const csv = "Data;Histórico;Documento;Valor\n13/11/2026;Tarifa pacote;;-35,90\n12/11/2026;PIX recebido Cliente;123;1.500,00\n";
    const r = parseCSV(csv);
    expect(r).toHaveLength(2);
    expect(r[0].amount).toBe(-3590);
    expect(r[1].amount).toBe(150000);
    expect(r[1].reference).toBe("123");
  });
  it("lê OFX", () => {
    const ofx = `<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261110120000<TRNAMT>-110.00<FITID>abc<NAME>Telefonia<MEMO>Conta nov</STMTTRN></BANKTRANLIST></OFX>`;
    const r = parseOFX(ofx);
    expect(r).toHaveLength(1);
    expect(r[0].amount).toBe(-11000);
    expect(formatDate(r[0].date)).toBe("10/11/2026");
    expect(r[0].fitId).toBe("abc");
  });
});

describe("relatórios a partir do razão", () => {
  const row = (accountId: string, type: string, date: string, debit: number, credit: number): LedgerRow => ({ accountId, code: accountId, name: accountId, type, date: d(date), debit, credit });
  const rows: LedgerRow[] = [
    row("1.1", "BANK", "2025-12-01", 100000, 0),
    row("3.1", "EQUITY", "2025-12-01", 0, 100000),
    row("1.2", "CURRENT_ASSET", "2026-03-01", 50000, 0),
    row("4.1", "REVENUE", "2026-03-01", 0, 50000),
    row("5.1", "DIRECT_COST", "2026-04-01", 10000, 0),
    row("1.1", "BANK", "2026-04-01", 0, 10000),
    row("6.1", "EXPENSE", "2026-05-01", 5000, 0),
    row("2.1", "CURRENT_LIABILITY", "2026-05-01", 0, 5000),
  ];
  it("DRE", () => {
    const p = profitAndLoss(rows, d("2026-01-01"), d("2026-12-31"));
    expect(p.totalRevenue).toBe(50000);
    expect(p.grossProfit).toBe(40000);
    expect(p.netProfit).toBe(35000);
  });
  it("balanço fecha: ativo = passivo + patrimônio", () => {
    const b = balanceSheet(rows, d("2026-12-31"), d("2026-01-01"));
    expect(b.totalAssets).toBe(140000);
    expect(b.totalLiabilities + b.totalEquity).toBe(b.totalAssets);
    expect(b.currentYearEarnings).toBe(35000);
  });
  it("balancete soma débitos = créditos", () => {
    const t = trialBalance(rows, d("2026-12-31"));
    expect(t.debit).toBe(t.credit);
  });
  it("projeção de caixa", () => {
    const hoje = d("2026-11-13");
    const p = cashflowProjection(
      10000,
      [
        { kind: "IN", dueDate: d("2026-11-01"), amount: 2000, label: "", contactName: "" },
        { kind: "OUT", dueDate: d("2026-11-20"), amount: 3000, label: "", contactName: "" },
        { kind: "IN", dueDate: d("2027-03-01"), amount: 9999, label: "", contactName: "" },
      ],
      hoje,
      30,
    );
    expect(p.totalIn).toBe(2000);
    expect(p.totalOut).toBe(3000);
    expect(p.endBalance).toBe(9000);
    expect(p.series[0].balance).toBe(12000);
    expect(p.series.at(-1)!.balance).toBe(9000);
  });
});

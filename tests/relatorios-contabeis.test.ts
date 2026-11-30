// Spec 11, fase 2: relatórios contábeis (cálculos puros).
import { describe, expect, it } from "vitest";
import type { LedgerRow } from "@/lib/contabil/relatorios";
import { taxReport, cashflowDirect, cashSummary, equityChanges, executiveSummary, findExceptions, type CashJournal, generalLedgerDetail, generalLedgerSummary, journalReportRows, trialBalancePeriod, type ExceptionJournal } from "@/lib/contabil/relatorios-extra";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);
const TIPOS: Record<string, string> = { "1.1.01": "BANK", "1.1.10": "CURRENT_ASSET", "2.1.01": "CURRENT_LIABILITY", "3.1.01": "EQUITY", "4.1.01": "REVENUE", "6.1.01": "EXPENSE" };
const L = (code: string, date: string, debit: number, credit: number): LedgerRow => ({ accountId: code, code, name: `Conta ${code}`, type: TIPOS[code], date: dia(date), debit, credit });

const razao: LedgerRow[] = [
  L("1.1.01", "2026-09-01", 500000, 0),
  L("3.1.01", "2026-09-01", 0, 500000),
  L("1.1.10", "2026-10-05", 120000, 0),
  L("4.1.01", "2026-10-05", 0, 120000),
  L("1.1.01", "2026-10-20", 120000, 0),
  L("1.1.10", "2026-10-20", 0, 120000),
  L("6.1.01", "2026-10-25", 30000, 0),
  L("1.1.01", "2026-10-25", 0, 30000),
  L("6.1.01", "2026-11-03", 10000, 0),
  L("2.1.01", "2026-11-03", 0, 10000),
];

describe("R05: balancete por período", () => {
  const tb = trialBalancePeriod(razao, dia("2026-10-01"), dia("2026-10-31"));
  it("traz saldo inicial, débitos, créditos e saldo final por conta", () => {
    const banco = tb.rows.find((r) => r.code === "1.1.01")!;
    expect(banco).toMatchObject({ opening: 500000, debit: 120000, credit: 30000, closing: 590000 });
    const clientes = tb.rows.find((r) => r.code === "1.1.10")!;
    expect(clientes).toMatchObject({ opening: 0, debit: 120000, credit: 120000, closing: 0 });
    expect(tb.rows.find((r) => r.code === "4.1.01")).toMatchObject({ opening: 0, debit: 0, credit: 120000, closing: -120000 });
  });
  it("fecha: inicial e final somam zero e débitos = créditos no período", () => {
    expect(tb.totals.opening).toBe(0);
    expect(tb.totals.closing).toBe(0);
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect(tb.totals.debit).toBe(270000);
  });
  it("ignora o que vem depois do período e conta sem movimento nem saldo", () => {
    expect(tb.rows.some((r) => r.code === "2.1.01")).toBe(false);
    expect(tb.rows.map((r) => r.code)).toEqual(["1.1.01", "1.1.10", "3.1.01", "4.1.01", "6.1.01"]);
  });
});

describe("R09: razão geral", () => {
  const det = razao.map((r, i) => ({ ...r, journalId: `j${Math.floor(i / 2)}`, number: null, narration: `Lançamento ${Math.floor(i / 2)}`, contactName: "" }));
  it("detalhado: cada conta com saldo anterior, lançamentos com saldo acumulado no lado natural e saldo final", () => {
    const g = generalLedgerDetail(det, dia("2026-10-01"), dia("2026-10-31"));
    expect(g.map((a) => a.code)).toEqual(["1.1.01", "1.1.10", "4.1.01", "6.1.01"]);
    const banco = g[0];
    expect(banco.opening).toBe(500000);
    expect(banco.lines.map((l) => l.balance)).toEqual([620000, 590000]);
    expect(banco.closing).toBe(590000);
    const receita = g[2];
    expect(receita.lines.map((l) => l.balance)).toEqual([120000]);
    expect(receita).toMatchObject({ debit: 0, credit: 120000, closing: 120000 });
  });
  it("resumido: inicial, débitos, créditos, movimento e final por conta, no lado natural", () => {
    const s = generalLedgerSummary(razao, dia("2026-10-01"), dia("2026-10-31"));
    expect(s.find((a) => a.code === "1.1.01")).toMatchObject({ opening: 500000, debit: 120000, credit: 30000, movement: 90000, closing: 590000 });
    expect(s.find((a) => a.code === "3.1.01")).toMatchObject({ opening: 500000, movement: 0, closing: 500000 });
    expect(s.find((a) => a.code === "4.1.01")).toMatchObject({ opening: 0, movement: 120000, closing: 120000 });
  });
});

describe("R09: relatório de lançamentos", () => {
  const j = (number: string | null, sourceType: string, status: string, date: string, valor: number) => ({
    id: number ?? "sem",
    number,
    date: dia(date),
    narration: `Histórico ${number ?? "sem número"}`,
    sourceType,
    status,
    lines: [
      { code: "6.1.01", name: "Despesa", description: "linha 1", debit: valor, credit: 0 },
      { code: "1.1.01", name: "Banco", description: "linha 2", debit: 0, credit: valor },
    ],
  });
  const rows = journalReportRows([j("LM-0002", "MANUAL", "POSTED", "2026-11-02", 5000), j("LM-0001", "MANUAL", "DRAFT", "2026-11-01", 700), j(null, "BANK", "POSTED", "2026-11-03", 100)]);
  it("ordena por número e mostra origem e situação no cabeçalho de cada lançamento", () => {
    const heads = rows.filter((r) => r.kind === "section").map((r) => r.cells[0]);
    expect(heads).toEqual(["LM-0001 · Histórico LM-0001", "LM-0002 · Histórico LM-0002", "Sem número · Histórico sem número"]);
    expect(rows[0].cells.slice(1, 3)).toEqual(["Lançamento manual", "Rascunho"]);
    expect(rows.find((r) => r.cells[0] === "Sem número · Histórico sem número")?.cells.slice(1, 3)).toEqual(["Banco", "Efetivado"]);
  });
  it("lista as linhas com débito e crédito e fecha cada lançamento", () => {
    expect(rows[1].cells).toEqual(["6.1.01 Despesa — linha 1", "", "", 700, null]);
    expect(rows[3]).toEqual({ cells: ["Total LM-0001", "", "", 700, 700], kind: "total" });
    expect(rows.at(-1)).toEqual({ cells: ["Total geral (3 lançamentos)", "", "", 5800, 5800], kind: "grand" });
  });
});

describe("R09: exceções", () => {
  const base: ExceptionJournal = {
    id: "j",
    number: "LM-1",
    date: dia("2026-11-10"), // terça
    createdAt: dia("2026-11-10"),
    sourceType: "MANUAL",
    narration: "Ajuste",
    lines: [
      { accountType: "EXPENSE", systemKey: null, debit: 12345, credit: 0, contactId: null },
      { accountType: "CURRENT_LIABILITY", systemKey: null, debit: 0, credit: 12345, contactId: null },
    ],
  };
  const opts: { today: Date; roundLimit: number; lockDate: Date | null } = { today: dia("2026-11-14"), roundLimit: 500000, lockDate: null };
  const regras = (j: Partial<ExceptionJournal>, o: Partial<typeof opts> = {}) => findExceptions([{ ...base, ...j }], { ...opts, ...o }).map((e) => e.rule);

  it("lançamento comum não gera exceção", () => {
    expect(regras({})).toEqual([]);
  });
  it("lançamento manual em conta bancária", () => {
    const lines = [{ ...base.lines[0] }, { accountType: "BANK", systemKey: null, debit: 0, credit: 12345, contactId: null }];
    expect(regras({ lines })).toEqual(["BANCO_MANUAL"]);
    expect(regras({ lines, sourceType: "BANK" })).toEqual([]);
  });
  it("conta de controle movida sem contato", () => {
    const lines = [{ ...base.lines[0] }, { accountType: "CURRENT_LIABILITY", systemKey: "AP", debit: 0, credit: 12345, contactId: null }];
    expect(regras({ lines })).toEqual(["CONTROLE_SEM_CONTATO"]);
    expect(regras({ lines: [lines[0], { ...lines[1], contactId: "c1" }] })).toEqual([]);
  });
  it("valor redondo a partir do limite", () => {
    const linhas = (v: number) => [{ ...base.lines[0], debit: v }, { ...base.lines[1], credit: v }];
    expect(regras({ lines: linhas(1000000) })).toEqual(["VALOR_REDONDO"]);
    expect(regras({ lines: linhas(1000050) })).toEqual([]);
    expect(regras({ lines: linhas(400000) })).toEqual([]);
    expect(regras({ lines: linhas(400000) }, { roundLimit: 100000 })).toEqual(["VALOR_REDONDO"]);
  });
  it("data em fim de semana ou futura", () => {
    expect(regras({ date: dia("2026-11-15") })).toEqual(["FIM_DE_SEMANA", "DATA_FUTURA"]);
    expect(regras({ date: dia("2026-11-07") })).toEqual(["FIM_DE_SEMANA"]);
    expect(regras({ date: dia("2026-11-16") })).toEqual(["DATA_FUTURA"]);
  });
  it("lançado depois do bloqueio com data dentro do período bloqueado", () => {
    const lockDate = dia("2026-10-31");
    expect(regras({ date: dia("2026-10-20"), createdAt: dia("2026-11-03") }, { lockDate })).toEqual(["PERIODO_BLOQUEADO"]);
    expect(regras({ date: dia("2026-10-20"), createdAt: dia("2026-10-21") }, { lockDate })).toEqual([]);
    expect(regras({ date: dia("2026-11-03"), createdAt: dia("2026-11-03") }, { lockDate })).toEqual([]);
  });
});

describe("R13: demonstrações", () => {
  const C = (code: string, type: string, systemKey: string | null = null) => ({ accountId: code, code, name: `Conta ${code}`, type, systemKey });
  const banco = C("1.1.01", "BANK"), banco2 = C("1.1.02", "BANK"), clientes = C("1.1.10", "CURRENT_ASSET", "AR"), forn = C("2.1.01", "CURRENT_LIABILITY", "AP");
  const imp = C("2.1.02", "CURRENT_LIABILITY", "TAX_PAYABLE"), imob = C("1.2.01", "FIXED_ASSET"), emprest = C("2.2.01", "LONG_TERM_LIABILITY"), capital = C("3.1.01", "EQUITY");
  const receita = C("4.1.01", "REVENUE"), tarifa = C("6.1.02", "EXPENSE");
  const j = (d: typeof banco, c: typeof banco, v: number): CashJournal => ({ lines: [{ ...d, debit: v, credit: 0 }, { ...c, debit: 0, credit: v }] });
  const journals = [
    j(banco, capital, 500000),
    j(banco, clientes, 120000),
    j(forn, banco, 50000),
    j(imp, banco, 8000),
    j(imob, banco, 300000),
    j(tarifa, banco, 1500),
    j(banco2, banco, 10000),
    j(banco, emprest, 200000),
    j(clientes, receita, 99999),
  ];

  it("fluxo de caixa direto: cada atividade e soma igual à variação do caixa", () => {
    const d = cashflowDirect(journals, 100000);
    const val = (label: string) => d.sections.flatMap((s) => s.items).find((i) => i.label === label)?.amount;
    expect(val("Recebimentos de clientes")).toBe(120000);
    expect(val("Pagamentos a fornecedores")).toBe(-50000);
    expect(val("Impostos")).toBe(-8000);
    expect(val("Despesas pagas")).toBe(-1500);
    expect(d.sections.map((s) => [s.label, s.total])).toEqual([
      ["Atividades operacionais", 60500],
      ["Atividades de investimento", -300000],
      ["Atividades de financiamento", 700000],
    ]);
    expect(d.netChange).toBe(460500);
    expect(d.closing).toBe(560500);
  });

  it("resumo de caixa: entradas e saídas por conta somam a variação do caixa", () => {
    const r = cashSummary(journals);
    expect(r.rows.find((x) => x.code === "2.1.01")).toMatchObject({ inflow: 0, outflow: 50000 });
    expect(r.rows.find((x) => x.code === "3.1.01")).toMatchObject({ inflow: 500000, outflow: 0 });
    expect(r.rows.some((x) => x.code === "4.1.01" || x.code === "1.1.02")).toBe(false);
    expect(r.totalIn - r.totalOut).toBe(460500);
  });

  it("mutações do patrimônio líquido fecham com o balanço", () => {
    const rows: LedgerRow[] = [
      ...razao,
      { accountId: "3.1.01", code: "3.1.01", name: "Capital", type: "EQUITY", date: dia("2026-10-15"), debit: 0, credit: 100000 },
      { accountId: "1.1.01", code: "1.1.01", name: "Banco", type: "BANK", date: dia("2026-10-15"), debit: 100000, credit: 0 },
      { accountId: "3.1.03", code: "3.1.03", name: "Retiradas", type: "EQUITY", date: dia("2026-10-28"), debit: 20000, credit: 0 },
      { accountId: "1.1.01", code: "1.1.01", name: "Banco", type: "BANK", date: dia("2026-10-28"), debit: 0, credit: 20000 },
    ];
    const m = equityChanges(rows, dia("2026-10-01"), dia("2026-10-31"));
    expect(m.rows.find((r) => r.code === "3.1.01")).toMatchObject({ opening: 500000, movements: 100000, result: 0, closing: 600000 });
    expect(m.rows.find((r) => r.code === "3.1.03")).toMatchObject({ opening: 0, movements: -20000, closing: -20000 });
    expect(m.result).toMatchObject({ opening: 0, result: 90000, closing: 90000 });
    expect(m.total).toMatchObject({ opening: 500000, movements: 80000, result: 90000, closing: 670000 });
  });

  it("resumo executivo compara o mês com o anterior", () => {
    const e = executiveSummary(razao, { from: dia("2026-10-01"), to: dia("2026-10-31") }, { from: dia("2026-09-01"), to: dia("2026-09-30") }, { receivable: "1.1.10", payable: "2.1.01" });
    const m = Object.fromEntries(e.map((x) => [x.key, x]));
    expect(m.caixa).toMatchObject({ current: 590000, previous: 500000 });
    expect(m.receber).toMatchObject({ current: 0, previous: 0 });
    expect(m.receita).toMatchObject({ current: 120000, previous: 0 });
    expect(m.despesa).toMatchObject({ current: 30000, previous: 0 });
    expect(m.lucro).toMatchObject({ current: 90000, previous: 0 });
    expect(m.margem).toMatchObject({ current: 75, previous: null });
    expect(m.caixa.change).toBeCloseTo(18);
  });
});

describe("R12: impostos por componente e conciliação", () => {
  const rates = [
    { id: "serv", name: "Serviços", components: [{ name: "ISS", rate: 5 }, { name: "PIS", rate: 0.65 }, { name: "COFINS", rate: 3 }] },
    { id: "merc", name: "Mercadorias", components: [{ name: "ICMS", rate: 18 }] },
    { id: "compra", name: "Compras com crédito", components: [{ name: "ICMS a recuperar", rate: 12 }] },
  ];
  const t = taxReport(
    [
      { side: "SALES", taxRateId: "serv", debit: 0, credit: 865 },
      { side: "SALES", taxRateId: "merc", debit: 0, credit: 1800 },
      { side: "SALES", taxRateId: "merc", debit: 180, credit: 0 }, // nota de crédito
      { side: "PURCHASES", taxRateId: "compra", debit: 1200, credit: 0 },
      { side: "SALES", taxRateId: null, debit: 500, credit: 0 }, // recolhimento manual
    ],
    rates,
  );
  it("divide o imposto de cada alíquota pelos componentes", () => {
    expect(t.components.find((c) => c.name === "ISS")).toMatchObject({ sales: 500, purchases: 0, balance: 500 });
    expect(t.components.find((c) => c.name === "PIS")).toMatchObject({ sales: 65 });
    expect(t.components.find((c) => c.name === "COFINS")).toMatchObject({ sales: 300 });
  });
  it("junta imposto sobre vendas e a recuperar sobre compras no mesmo componente", () => {
    expect(t.components.find((c) => c.name === "ICMS")).toMatchObject({ sales: 1620, purchases: 1200, balance: 420 });
    expect(t.components.map((c) => c.name)).toEqual(["COFINS", "ICMS", "ISS", "PIS"]);
  });
  it("concilia o total do relatório com o movimento das contas de impostos e destaca a diferença", () => {
    expect(t.reportTotal).toBe(1285);
    expect(t.ledgerTotal).toBe(785);
    expect(t.difference).toBe(-500);
  });
});

// ---------- R22: ganhos e perdas cambiais ----------
import { fxByDocument } from "@/lib/contabil/relatorios-extra";

describe("R22: ganhos e perdas cambiais por documento", () => {
  it("soma ganhos (crédito) e perdas (débito) da conta de variação cambial por documento", () => {
    const r = fxByDocument([
      { documentId: "f2", number: "FAT-2", contactName: "Beta", currency: "EUR", date: dia("2026-11-03"), debit: 300, credit: 0 },
      { documentId: "f1", number: "FAT-1", contactName: "Alfa", currency: "USD", date: dia("2026-11-01"), debit: 0, credit: 2000 },
      { documentId: "f1", number: "FAT-1", contactName: "Alfa", currency: "USD", date: dia("2026-11-05"), debit: 500, credit: 0 },
      { documentId: null, number: "", contactName: "", currency: "", date: dia("2026-11-06"), debit: 0, credit: 70 },
    ]);
    expect(r.rows.map((x) => [x.label, x.gains, x.losses, x.net])).toEqual([
      ["FAT-1 · Alfa (USD)", 2000, 500, 1500],
      ["FAT-2 · Beta (EUR)", 0, 300, -300],
      ["Lançamentos sem documento", 70, 0, 70],
    ]);
    expect(r.totals).toEqual({ gains: 2070, losses: 800, net: 1270 });
  });
});

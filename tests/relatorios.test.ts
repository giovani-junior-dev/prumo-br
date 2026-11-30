import { describe, expect, it } from "vitest";
import { readCollapsed, toggleCollapsed } from "@/lib/relatorios/secoes";

describe("R01: seções recolhidas da lista de relatórios", () => {
  it("alterna a seção na lista de recolhidas", () => {
    expect(toggleCollapsed([], "Favoritos")).toEqual(["Favoritos"]);
    expect(toggleCollapsed(["Favoritos", "Contabilidade"], "Favoritos")).toEqual(["Contabilidade"]);
  });
  it("lê o que foi salvo e ignora valor inválido", () => {
    expect(readCollapsed('["Contabilidade"]')).toEqual(["Contabilidade"]);
    expect(readCollapsed(null)).toEqual([]);
    expect(readCollapsed("{quebrado")).toEqual([]);
    expect(readCollapsed('{"a":1}')).toEqual([]);
    expect(readCollapsed('["ok", 3]')).toEqual(["ok"]);
  });
});

// ==== spec 11: motor de relatórios ====
import { comparisonPeriods, parseReportParams } from "@/lib/relatorios/parametros";
import { regimeCaixa, type CashBasisRow } from "@/lib/contabil/regime-caixa";
import { profitAndLoss } from "@/lib/contabil/relatorios";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);

describe("S09: ReportParams", () => {
  const hoje = dia("2026-11-14");
  it("usa o mês atual, regime de competência e sem comparação por padrão", () => {
    const p = parseReportParams({}, { today: hoje });
    expect(p.from).toEqual(dia("2026-11-01"));
    expect(p.to).toEqual(dia("2026-11-30"));
    expect(p.asOf).toEqual(hoje);
    expect(p.basis).toBe("ACCRUAL");
    expect(p.compare).toBe("none");
    expect(p.periods).toBe(1);
    expect(p.tracking1Id).toBeUndefined();
  });
  it("lê período, regime caixa, comparação, quantidade de períodos e rastreio", () => {
    const p = parseReportParams({ inicio: "2026-01-01", fim: "2026-03-31", regime: "caixa", comparar: "ano", periodos: "3", rastreio1: "op1", rastreio2: "" }, { today: hoje });
    expect(p.from).toEqual(dia("2026-01-01"));
    expect(p.to).toEqual(dia("2026-03-31"));
    expect(p.basis).toBe("CASH");
    expect(p.compare).toBe("year");
    expect(p.periods).toBe(3);
    expect(p.tracking1Id).toBe("op1");
    expect(p.tracking2Id).toBeUndefined();
  });
  it("aceita o regime padrão da empresa e limita os períodos entre 1 e 12", () => {
    expect(parseReportParams({}, { today: hoje, basis: "CASH" }).basis).toBe("CASH");
    expect(parseReportParams({ regime: "competencia" }, { today: hoje, basis: "CASH" }).basis).toBe("ACCRUAL");
    expect(parseReportParams({ comparar: "anterior", periodos: "40" }, { today: hoje }).periods).toBe(12);
    expect(parseReportParams({ comparar: "anterior", periodos: "x" }, { today: hoje }).periods).toBe(1);
  });
  it("compara com meses anteriores inteiros quando o período é um mês", () => {
    const ps = comparisonPeriods(dia("2026-11-01"), dia("2026-11-30"), "previous", 2);
    expect(ps.map((p) => [p.from, p.to])).toEqual([
      [dia("2026-11-01"), dia("2026-11-30")],
      [dia("2026-10-01"), dia("2026-10-31")],
      [dia("2026-09-01"), dia("2026-09-30")],
    ]);
    expect(ps[1].label).toBe("01/10/2026 a 31/10/2026");
  });
  it("compara com o mesmo período de anos anteriores e com dias corridos", () => {
    const anos = comparisonPeriods(dia("2026-01-01"), dia("2026-03-31"), "year", 2);
    expect(anos.map((p) => p.from)).toEqual([dia("2026-01-01"), dia("2025-01-01"), dia("2024-01-01")]);
    const dias = comparisonPeriods(dia("2026-11-05"), dia("2026-11-14"), "previous", 1);
    expect(dias[1]).toMatchObject({ from: dia("2026-10-26"), to: dia("2026-11-04") });
    expect(comparisonPeriods(dia("2026-11-01"), dia("2026-11-30"), "none", 5)).toHaveLength(1);
  });
});

describe("S09: regime caixa", () => {
  const AR = "ar", AP = "ap", BANCO = "banco", REC = "receita", IMP = "imp-recolher", DESP = "despesa", IMPREC = "imp-recuperar", CAP = "capital";
  const conta: Record<string, { code: string; type: string }> = {
    [AR]: { code: "1.1.10", type: "CURRENT_ASSET" },
    [AP]: { code: "2.1.01", type: "CURRENT_LIABILITY" },
    [BANCO]: { code: "1.1.01", type: "BANK" },
    [REC]: { code: "4.1.01", type: "REVENUE" },
    [IMP]: { code: "2.1.02", type: "CURRENT_LIABILITY" },
    [DESP]: { code: "6.1.01", type: "EXPENSE" },
    [IMPREC]: { code: "1.1.20", type: "CURRENT_ASSET" },
    [CAP]: { code: "3.1.01", type: "EQUITY" },
  };
  const r = (journalId: string, sourceType: string, date: string, accountId: string, debit: number, credit: number, documentId: string | null = null): CashBasisRow => ({
    journalId,
    sourceType,
    documentId,
    accountId,
    code: conta[accountId].code,
    name: accountId,
    type: conta[accountId].type,
    date: dia(date),
    debit,
    credit,
  });
  const fatura = [
    r("j1", "INVOICE", "2026-10-10", AR, 100000, 0, "f1"),
    r("j1", "INVOICE", "2026-10-10", REC, 0, 90000, "f1"),
    r("j1", "INVOICE", "2026-10-10", IMP, 0, 10000, "f1"),
    r("j2", "PAYMENT", "2026-11-05", BANCO, 50000, 0, "f1"),
    r("j2", "PAYMENT", "2026-11-05", AR, 0, 50000, "f1"),
  ];
  const conta1 = [
    r("j3", "BILL", "2026-10-12", DESP, 45000, 0, "c1"),
    r("j3", "BILL", "2026-10-12", IMPREC, 5000, 0, "c1"),
    r("j3", "BILL", "2026-10-12", AP, 0, 50000, "c1"),
    r("j4", "PAYMENT", "2026-11-20", AP, 25000, 0, "c1"),
    r("j4", "PAYMENT", "2026-11-20", BANCO, 0, 25000, "c1"),
  ];
  const outros = [
    r("j5", "MANUAL", "2026-10-01", BANCO, 300000, 0),
    r("j5", "MANUAL", "2026-10-01", CAP, 0, 300000),
    r("j6", "BANK", "2026-10-15", DESP, 1500, 0),
    r("j6", "BANK", "2026-10-15", BANCO, 0, 1500),
  ];
  const pagamentos = [
    { journalId: "j2", documentId: "f1", amount: 50000 },
    { journalId: "j4", documentId: "c1", amount: 25000 },
  ];
  const caixa = regimeCaixa([...fatura, ...conta1, ...outros], pagamentos, [AR, AP]);
  const soma = (rows: CashBasisRow[], acc: string, mes: string) => rows.filter((x) => x.accountId === acc && x.date.toISOString().startsWith(mes)).reduce((s, x) => s + x.credit - x.debit, 0);

  it("fatura paga 50% em outro mês reconhece 450 + 50 no mês do pagamento e nada na emissão", () => {
    expect(soma(caixa, REC, "2026-10")).toBe(0);
    expect(soma(caixa, IMP, "2026-10")).toBe(0);
    expect(soma(caixa, REC, "2026-11")).toBe(45000);
    expect(soma(caixa, IMP, "2026-11")).toBe(5000);
    expect(profitAndLoss(caixa, dia("2026-10-01"), dia("2026-10-31")).totalRevenue).toBe(0);
    expect(profitAndLoss(caixa, dia("2026-11-01"), dia("2026-11-30")).totalRevenue).toBe(45000);
  });
  it("conta a pagar paga em parte reconhece a despesa e o imposto a recuperar na proporção do pagamento", () => {
    expect(soma(caixa, DESP, "2026-10")).toBe(-1500); // só a despesa bancária
    expect(soma(caixa, DESP, "2026-11")).toBe(-22500);
    expect(soma(caixa, IMPREC, "2026-11")).toBe(-2500);
  });
  it("contas de controle não aparecem e cada lançamento continua com débito = crédito", () => {
    expect(caixa.some((x) => x.accountId === AR || x.accountId === AP)).toBe(false);
    const porLancamento = new Map<string, number>();
    for (const x of caixa) porLancamento.set(x.journalId, (porLancamento.get(x.journalId) ?? 0) + x.debit - x.credit);
    expect([...porLancamento.values()].every((v) => v === 0)).toBe(true);
  });
  it("lançamento manual e lançamento de banco não mudam", () => {
    expect(caixa.filter((x) => x.journalId === "j5" || x.journalId === "j6")).toEqual(outros);
  });
  it("distribui centavos sem perder valor", () => {
    const f = [
      r("k1", "INVOICE", "2026-10-01", AR, 1000, 0, "f9"),
      r("k1", "INVOICE", "2026-10-01", REC, 0, 333, "f9"),
      r("k1", "INVOICE", "2026-10-01", REC, 0, 333, "f9"),
      r("k1", "INVOICE", "2026-10-01", IMP, 0, 334, "f9"),
      r("k2", "PAYMENT", "2026-11-01", BANCO, 500, 0, "f9"),
      r("k2", "PAYMENT", "2026-11-01", AR, 0, 500, "f9"),
    ];
    const out = regimeCaixa(f, [{ journalId: "k2", documentId: "f9", amount: 500 }], [AR]);
    expect(out.reduce((s, x) => s + x.credit, 0)).toBe(500);
    expect(out.reduce((s, x) => s + x.debit, 0)).toBe(500);
  });
  it("pagamento sem o lançamento do documento fica como está", () => {
    const so = [r("z1", "PAYMENT", "2026-11-01", BANCO, 700, 0, "x"), r("z1", "PAYMENT", "2026-11-01", AR, 0, 700, "x")];
    expect(regimeCaixa(so, [{ journalId: "z1", documentId: "x", amount: 700 }], [AR])).toEqual(so);
  });
});

// ==== spec 11: tabela dos relatórios (R01) ====
import { noteKey, sectionOf, withComparison } from "@/lib/relatorios/tabela";
import type { Report } from "@/lib/servicos/relatorios";

describe("R01: tabela com seções, variação e nota", () => {
  const rep: Report = {
    slug: "dre",
    title: "DRE",
    subtitle: "",
    columns: ["Conta", "Nov", "Out"],
    rows: [
      { cells: ["Receitas", null, null], kind: "section" },
      { cells: ["Serviços", 1200, 1000], kind: "line" },
      { cells: ["Produtos", 300, 0], kind: "line" },
      { cells: ["Total de receitas", 1500, 1000], kind: "total" },
      { cells: ["", null, null], kind: "blank" },
      { cells: ["Despesas", null, null], kind: "section" },
      { cells: ["Aluguel", 500, 800], kind: "line" },
      { cells: ["Lucro", 1000, 200], kind: "grand" },
    ],
  };
  it("cada linha sabe a que seção pertence; total e linhas fora de seção ficam sempre visíveis", () => {
    expect(sectionOf(rep.rows)).toEqual([-1, 0, 0, -1, -1, -1, 5, -1]);
  });
  it("acrescenta variação e % quando há comparação", () => {
    const r = withComparison(rep);
    expect(r.columns).toEqual(["Conta", "Nov", "Out", "Variação", "Var. %"]);
    expect(r.rows[1].cells.slice(3)).toEqual([200, "20,0%"]);
    expect(r.rows[2].cells.slice(3)).toEqual([300, "—"]);
    expect(r.rows[6].cells.slice(3)).toEqual([-300, "-37,5%"]);
    expect(r.rows[0].cells.slice(3)).toEqual([null, null]);
  });
  it("sem comparação a tabela não muda", () => {
    const one = { ...rep, columns: ["Conta", "Nov"], rows: rep.rows.map((x) => ({ ...x, cells: x.cells.slice(0, 2) })) };
    expect(withComparison(one)).toEqual(one);
  });
  it("a nota fica guardada por relatório e período", () => {
    expect(noteKey({ inicio: "2026-11-01", fim: "2026-11-30" })).toBe("2026-11-01..2026-11-30");
    expect(noteKey({ data: "2026-11-14" })).toBe("2026-11-14");
    expect(noteKey({})).toBe("padrao");
  });
});

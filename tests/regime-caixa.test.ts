// Spec 13 (Z7): regime caixa completo. Despesas de funcionários no reembolso, créditos do contato na
// data do pagamento que os gerou, nota de crédito na data da aplicação e lançamentos sem caixa como estão.
import { describe, expect, it } from "vitest";
import { regimeCaixa, type CashBasisRow } from "@/lib/contabil/regime-caixa";
import { profitAndLoss } from "@/lib/contabil/relatorios";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);
const AR = "ar", AP = "ap", BANCO = "banco", REC = "receita", DESP = "despesa", VIAGEM = "viagem", REEMB = "reembolsos", DEPR = "depreciacao", ACUM = "dep-acumulada";
const conta: Record<string, { code: string; type: string }> = {
  [AR]: { code: "1.1.10", type: "CURRENT_ASSET" },
  [AP]: { code: "2.1.01", type: "CURRENT_LIABILITY" },
  [BANCO]: { code: "1.1.01", type: "BANK" },
  [REC]: { code: "4.1.01", type: "REVENUE" },
  [DESP]: { code: "6.1.01", type: "EXPENSE" },
  [VIAGEM]: { code: "6.1.05", type: "EXPENSE" },
  [REEMB]: { code: "2.1.04", type: "CURRENT_LIABILITY" },
  [DEPR]: { code: "6.1.20", type: "EXPENSE" },
  [ACUM]: { code: "1.2.90", type: "FIXED_ASSET" },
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
const soma = (rows: CashBasisRow[], acc: string, mes: string) => rows.filter((x) => x.accountId === acc && x.date.toISOString().startsWith(mes)).reduce((s, x) => s + x.debit - x.credit, 0);
const fecha = (rows: CashBasisRow[]) => {
  const porLancamento = new Map<string, number>();
  for (const x of rows) porLancamento.set(x.journalId, (porLancamento.get(x.journalId) ?? 0) + x.debit - x.credit);
  return [...porLancamento.values()].every((v) => v === 0);
};

describe("Z7: despesas de funcionários no regime caixa", () => {
  // Duas despesas aprovadas em março, pagas num reembolso só em abril; uma terceira aprovada e não paga.
  const linhas = [
    r("e1", "EXPENSE", "2027-03-05", DESP, 30000, 0),
    r("e1", "EXPENSE", "2027-03-05", REEMB, 0, 30000),
    r("e2", "EXPENSE", "2027-03-08", VIAGEM, 12000, 0),
    r("e2", "EXPENSE", "2027-03-08", REEMB, 0, 12000),
    r("e3", "EXPENSE", "2027-03-20", DESP, 5000, 0),
    r("e3", "EXPENSE", "2027-03-20", REEMB, 0, 5000),
    r("p1", "EXPENSE_PAYMENT", "2027-04-10", REEMB, 42000, 0),
    r("p1", "EXPENSE_PAYMENT", "2027-04-10", BANCO, 0, 42000),
  ];
  const caixa = regimeCaixa(linhas, [], [AR, AP], { contaReembolsos: REEMB, reembolsos: [{ journalId: "p1", despesas: ["e1", "e2"] }] });

  it("entram na data do reembolso, cada uma na sua conta", () => {
    expect(soma(caixa, DESP, "2027-03")).toBe(0);
    expect(soma(caixa, VIAGEM, "2027-03")).toBe(0);
    expect(soma(caixa, DESP, "2027-04")).toBe(30000);
    expect(soma(caixa, VIAGEM, "2027-04")).toBe(12000);
    expect(profitAndLoss(caixa, dia("2027-04-01"), dia("2027-04-30")).netProfit).toBe(-42000);
  });

  it("aprovada e não reembolsada não aparece; reembolsos a pagar some e o lançamento fecha", () => {
    expect(caixa.some((x) => x.journalId === "e3")).toBe(false);
    expect(caixa.some((x) => x.accountId === REEMB)).toBe(false);
    expect(fecha(caixa)).toBe(true);
  });

  it("despesa paga sem vínculo com o reembolso (dado antigo) fica como estava, com o reembolso", () => {
    const antigo = regimeCaixa(linhas, [], [AR, AP], { contaReembolsos: REEMB, reembolsos: [], despesasLegado: ["e1", "e2"] });
    expect(antigo.filter((x) => ["e1", "e2", "p1"].includes(x.journalId))).toEqual(linhas.filter((x) => ["e1", "e2", "p1"].includes(x.journalId)));
  });
});

describe("Z7: créditos aplicados no regime caixa", () => {
  // Adiantamento de 600 recebido em janeiro; fatura de 1.000 em março; 600 do crédito usados nela; 400 pagos em abril.
  const linhas = [
    r("c1", "CREDIT", "2027-01-20", BANCO, 60000, 0),
    r("c1", "CREDIT", "2027-01-20", AR, 0, 60000),
    r("f1", "INVOICE", "2027-03-10", AR, 100000, 0, "fat1"),
    r("f1", "INVOICE", "2027-03-10", REC, 0, 100000, "fat1"),
    r("pg", "PAYMENT", "2027-04-15", BANCO, 40000, 0, "fat1"),
    r("pg", "PAYMENT", "2027-04-15", AR, 0, 40000, "fat1"),
  ];
  const caixa = regimeCaixa(linhas, [{ journalId: "pg", documentId: "fat1", amount: 40000 }], [AR, AP], { creditos: [{ journalId: "c1", documentId: "fat1", amount: 60000 }] });

  it("crédito usado na fatura entra na data do pagamento que gerou o crédito", () => {
    expect(soma(caixa, REC, "2027-01")).toBe(-60000);
    expect(soma(caixa, REC, "2027-03")).toBe(0);
    expect(soma(caixa, REC, "2027-04")).toBe(-40000);
    expect(profitAndLoss(caixa, dia("2027-01-01"), dia("2027-04-30")).totalRevenue).toBe(100000);
    expect(fecha(caixa)).toBe(true);
  });

  it("parte do crédito ainda não usada continua na conta do contato", () => {
    const meio = regimeCaixa(linhas, [{ journalId: "pg", documentId: "fat1", amount: 40000 }], [AR, AP], { creditos: [{ journalId: "c1", documentId: "fat1", amount: 25000 }] });
    expect(soma(meio, REC, "2027-01")).toBe(-25000);
    expect(soma(meio, AR, "2027-01")).toBe(-35000);
    expect(fecha(meio)).toBe(true);
  });

  it("nota de crédito aplicada em fatura entra na data da aplicação, dos dois lados", () => {
    const nota = [
      r("f2", "INVOICE", "2027-05-02", AR, 50000, 0, "fat2"),
      r("f2", "INVOICE", "2027-05-02", REC, 0, 50000, "fat2"),
      r("n1", "CREDIT_NOTE", "2027-05-03", REC, 20000, 0, "nc1"),
      r("n1", "CREDIT_NOTE", "2027-05-03", AR, 0, 20000, "nc1"),
      r("al", "ALLOCATION", "2027-06-01", AR, 20000, 0, "nc1"),
      r("al", "ALLOCATION", "2027-06-01", AR, 0, 20000, "fat2"),
    ];
    const out = regimeCaixa(nota, [], [AR, AP]);
    expect(soma(out, REC, "2027-05")).toBe(0);
    expect(out.filter((x) => x.accountId === REC && x.date.toISOString().startsWith("2027-06")).map((x) => [x.debit, x.credit]).sort()).toEqual([
      [0, 20000],
      [20000, 0],
    ]);
    expect(out.some((x) => x.accountId === AR)).toBe(false);
    expect(fecha(out)).toBe(true);
  });
});

describe("Z7: lançamentos sem caixa no regime caixa", () => {
  it("depreciação e lançamento manual entram na data do lançamento, como na referência", () => {
    const sem = [r("d1", "DEPRECIATION", "2027-02-28", DEPR, 8000, 0), r("d1", "DEPRECIATION", "2027-02-28", ACUM, 0, 8000), r("m1", "MANUAL", "2027-02-10", DESP, 1500, 0), r("m1", "MANUAL", "2027-02-10", REEMB, 0, 1500)];
    expect(regimeCaixa(sem, [], [AR, AP], { contaReembolsos: REEMB, reembolsos: [] })).toEqual(sem);
  });
});

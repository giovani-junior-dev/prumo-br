// Spec 13 (Z7): regime caixa completo contra o banco. Mesmo período em caixa e competência: despesas de
// funcionários no reembolso, crédito do contato na data em que foi recebido, nota de crédito na aplicação,
// depreciação e lançamento manual na data do lançamento. Tudo em 2044: nenhum outro teste usa esse ano
// (o painel usa o ano atual + 5 e espera esse ano sem receita).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { allocateCredit, recordPayment, saveDocument } from "@/lib/servicos/documentos";
import { aprovarDespesas, enviarDespesas, pagarDespesas, salvarDespesa } from "@/lib/servicos/despesas";
import { alocarCredito, receberAdiantamento } from "@/lib/servicos/creditos";
import { createJournal, systemAccounts } from "@/lib/servicos/razao";
import { reportBalanco, reportDRE } from "@/lib/servicos/relatorios";
import { comoUsuario } from "./sessao";

const dia = (s: string) => new Date(`${s}T12:00:00Z`);
const MESES = ["01", "02", "03", "04", "05", "06"] as const;

afterAll(() => prisma.$disconnect());
afterEach(() => vi.useRealTimers());
beforeAll(() => comoUsuario("ADMIN"));

/** Muda o "agora" do JavaScript (aprovação e aplicação de crédito usam a data de hoje). */
function emDia(s: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(dia(s));
}

const linha = (rep: Awaited<ReturnType<typeof reportDRE>>, rotulo: string) => rep.rows.find((r) => r.cells[0] === rotulo)?.cells[1] ?? 0;
async function dre(mes: string, regime: "caixa" | "competencia") {
  const fim = new Date(Date.UTC(2044, Number(mes), 0)).getUTCDate();
  const r = await reportDRE({ inicio: `2044-${mes}-01`, fim: `2044-${mes}-${fim}`, regime });
  return { receita: linha(r, "Total de receitas"), lucro: linha(r, "Lucro (prejuízo) líquido") };
}

describe("Z7: DRE caixa × competência no mesmo período", () => {
  it("cada fato entra no mês certo em cada regime e o semestre fecha igual, menos a despesa não reembolsada", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const conta = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
    const [publicidade, viagens, imobilizado, depAcumulada] = await Promise.all([conta("6.1.01"), conta("6.1.05"), conta("1.2.01"), conta("1.2.09")]);
    // Outros arquivos da suíte mexem no "aparece em despesas" do plano de contas: o teste garante o seu.
    await prisma.account.updateMany({ where: { id: { in: [publicidade, viagens] } }, data: { showInExpenses: true, archived: false } });

    // Janeiro: três despesas de funcionário aprovadas (300 + 120 + 50) e adiantamento de 600 do cliente.
    emDia("2044-01-15");
    const despesa = async (payee: string, accountId: string, amount: number) =>
      salvarDespesa({ userId: admin.id, payee, date: dia("2044-01-10"), amount, accountId, intent: "submit" }, admin);
    const e1 = await despesa("Gráfica Z7", publicidade, 30000);
    const e2 = await despesa("Hotel Z7", viagens, 12000);
    const e3 = await despesa("Táxi Z7 (não reembolsada)", viagens, 5000);
    await enviarDespesas([e1, e2, e3], admin.name);
    expect(await aprovarDespesas([e1, e2, e3], admin.name)).toBe(3);
    const credito = await receberAdiantamento({ contactId: cliente.id, side: "AR", amount: 60000, date: dia("2044-01-20"), bankAccountId: banco.id, reference: "Z7" }, admin.name);
    vi.useRealTimers();

    // Fevereiro: reembolso das duas primeiras num lançamento só; depreciação e ajuste manual sem caixa.
    expect(await pagarDespesas([e1, e2], { bankAccountId: banco.id, date: dia("2044-02-10") }, admin.name)).toEqual({ pagas: 2, lancamentos: 1 });
    await prisma.$transaction(async (tx) => {
      await createJournal(tx, { date: dia("2044-02-28"), narration: "Depreciação Z7", sourceType: "DEPRECIATION", lines: [{ accountId: publicidade, debit: 8000, credit: 0 }, { accountId: depAcumulada, debit: 0, credit: 8000 }] });
      await createJournal(tx, { date: dia("2044-02-20"), narration: "Ajuste manual Z7", sourceType: "MANUAL", lines: [{ accountId: viagens, debit: 1500, credit: 0 }, { accountId: imobilizado, debit: 0, credit: 1500 }] });
    });

    // Março: fatura de 1.000; 600 do adiantamento usados nela. Abril: o cliente paga os 400.
    const fatura = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: dia("2044-03-10"), dueDate: dia("2044-04-10"), taxMode: "NONE", lines: [{ description: "Consultoria Z7", quantity: 1, unitPrice: 100000 }] }, "approve", admin.name);
    emDia("2044-03-12");
    await alocarCredito(credito, fatura, 60000, admin.name);
    vi.useRealTimers();
    await recordPayment({ documentId: fatura, amount: 40000, date: dia("2044-04-15"), bankAccountId: banco.id }, admin.name);

    // Maio: fatura de 500 e nota de crédito de 200. Junho: a nota é aplicada e o cliente paga 300.
    const fatura2 = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: dia("2044-05-02"), dueDate: dia("2044-06-02"), taxMode: "NONE", lines: [{ description: "Treinamento Z7", quantity: 1, unitPrice: 50000 }] }, "approve", admin.name);
    const nota = await saveDocument({ type: "CREDIT_NOTE", contactId: cliente.id, issueDate: dia("2044-05-03"), dueDate: dia("2044-05-03"), taxMode: "NONE", lines: [{ description: "Desconto Z7", quantity: 1, unitPrice: 20000 }] }, "approve", admin.name);
    emDia("2044-06-01");
    await allocateCredit(nota, fatura2, 20000, admin.name);
    vi.useRealTimers();
    await recordPayment({ documentId: fatura2, amount: 30000, date: dia("2044-06-10"), bankAccountId: banco.id }, admin.name);

    const competencia = await Promise.all(MESES.map((m) => dre(m, "competencia")));
    const caixa = await Promise.all(MESES.map((m) => dre(m, "caixa")));
    expect(competencia).toEqual([
      { receita: 0, lucro: -47000 }, // despesas na aprovação
      { receita: 0, lucro: -9500 }, // depreciação 80 + ajuste 15
      { receita: 100000, lucro: 100000 },
      { receita: 0, lucro: 0 },
      { receita: 30000, lucro: 30000 }, // 500 − 200 da nota
      { receita: 0, lucro: 0 },
    ]);
    expect(caixa).toEqual([
      { receita: 60000, lucro: 60000 }, // crédito usado na fatura, na data em que o adiantamento entrou
      { receita: 0, lucro: -51500 }, // reembolso 420 + depreciação 80 + ajuste 15
      { receita: 0, lucro: 0 },
      { receita: 40000, lucro: 40000 },
      { receita: 0, lucro: 0 },
      { receita: 30000, lucro: 30000 }, // nota aplicada (500 × 200/500 − 200) + pagamento de 300
    ]);
    const semestre = async (regime: "caixa" | "competencia") => {
      const r = await reportDRE({ inicio: "2044-01-01", fim: "2044-06-30", regime });
      return { receita: linha(r, "Total de receitas"), lucro: linha(r, "Lucro (prejuízo) líquido") };
    };
    expect(await semestre("competencia")).toEqual({ receita: 130000, lucro: 73500 });
    expect(await semestre("caixa")).toEqual({ receita: 130000, lucro: 78500 }); // a despesa de 50 não foi reembolsada

    const balanco = await reportBalanco({ data: "2044-06-30", regime: "caixa" });
    expect(balanco.note).toContain("Ativo = Passivo + Patrimônio líquido.");
  });

  it("reembolso antigo, de uma despesa só e sem vínculo gravado, também vai para a data do pagamento", async () => {
    // Como o seed e os dados de antes da spec 13: o lançamento do reembolso aponta a despesa em sourceId.
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const viagens = (await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } })).id;
    const sys = await systemAccounts();
    const bancoConta = (await prisma.bankAccount.findFirstOrThrow()).accountId;
    const e = await prisma.expenseClaim.create({ data: { number: "DESP-Z7-ANTIGA", userId: admin.id, payee: "Antiga Z7", date: dia("2044-08-01"), amount: 7000, accountId: viagens, status: "PAID" } });
    await prisma.$transaction(async (tx) => {
      await createJournal(tx, { date: dia("2044-08-02"), narration: "Despesa antiga", sourceType: "EXPENSE", sourceId: e.id, lines: [{ accountId: viagens, debit: 7000, credit: 0 }, { accountId: sys.expenseClaims, debit: 0, credit: 7000 }] });
      await createJournal(tx, { date: dia("2044-09-05"), narration: "Reembolso antigo", sourceType: "EXPENSE_PAYMENT", sourceId: e.id, lines: [{ accountId: sys.expenseClaims, debit: 7000, credit: 0 }, { accountId: bancoConta, debit: 0, credit: 7000 }] });
    });
    const lucro = async (inicio: string, fim: string, regime: string) => linha(await reportDRE({ inicio, fim, regime }), "Lucro (prejuízo) líquido");
    expect(await lucro("2044-08-01", "2044-08-31", "competencia")).toBe(-7000);
    expect(await lucro("2044-08-01", "2044-08-31", "caixa")).toBe(0);
    expect(await lucro("2044-09-01", "2044-09-30", "caixa")).toBe(-7000);
  });

  it("a nota da DRE e do balanço em regime caixa explica a regra; em competência não", async () => {
    const caixa = await reportDRE({ inicio: "2044-01-01", fim: "2044-01-31", regime: "caixa" });
    for (const trecho of ["data do pagamento", "data do reembolso", "crédito do contato", "nota de crédito", "Depreciação e lançamentos manuais"]) expect(caixa.note).toContain(trecho);
    expect((await reportBalanco({ data: "2044-06-30", regime: "caixa" })).note).toContain("Depreciação e lançamentos manuais");
    expect((await reportDRE({ inicio: "2044-01-01", fim: "2044-01-31", regime: "competencia" })).note ?? "").not.toContain("Depreciação");
  });

  it("revisão S3: reembolso antigo de várias despesas, sem vínculo gravado, vale pela narração (DESP-x, DESP-y)", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const viagens = (await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } })).id;
    const sys = await systemAccounts();
    const bancoConta = (await prisma.bankAccount.findFirstOrThrow()).accountId;
    const criar = (number: string, amount: number) => prisma.expenseClaim.create({ data: { number, userId: admin.id, payee: number, date: dia("2044-10-01"), amount, accountId: viagens, status: "PAID" } });
    const [a, b] = [await criar("DESP-Z7-A", 4000), await criar("DESP-Z7-B", 6000)];
    await prisma.$transaction(async (tx) => {
      for (const e of [a, b])
        await createJournal(tx, { date: dia("2044-10-02"), narration: `Despesa ${e.number}`, sourceType: "EXPENSE", sourceId: e.id, lines: [{ accountId: viagens, debit: e.amount, credit: 0 }, { accountId: sys.expenseClaims, debit: 0, credit: e.amount }] });
      await createJournal(tx, {
        date: dia("2044-11-05"),
        narration: `Reembolso de ${admin.name} (DESP-Z7-A, DESP-Z7-B)`,
        sourceType: "EXPENSE_PAYMENT",
        sourceId: a.id,
        lines: [{ accountId: sys.expenseClaims, debit: 10000, credit: 0 }, { accountId: bancoConta, debit: 0, credit: 10000 }],
      });
    });
    const lucro = async (inicio: string, fim: string, regime: string) => linha(await reportDRE({ inicio, fim, regime }), "Lucro (prejuízo) líquido");
    expect(await lucro("2044-10-01", "2044-10-31", "competencia")).toBe(-10000);
    expect(await lucro("2044-10-01", "2044-10-31", "caixa")).toBe(0);
    expect(await lucro("2044-11-01", "2044-11-30", "caixa")).toBe(-10000);
  });

  it("revisão D1: todo relatório que aceita regime caixa traz a regra na nota, sem perder a nota própria", async () => {
    const { buildReport } = await import("@/lib/servicos/relatorios");
    const periodo = { inicio: "2044-01-01", fim: "2044-06-30" };
    const casos: [string, Record<string, string>][] = [
      ["balancete", { data: "2044-06-30" }],
      ["balancete-periodo", periodo],
      ["razao-resumido", periodo],
      ["mutacoes-pl", periodo],
      ["resumo-executivo", periodo],
    ];
    for (const [slug, p] of casos) {
      const caixa = await buildReport(slug, { ...p, regime: "caixa" });
      expect(caixa?.note, slug).toContain("Depreciação e lançamentos manuais");
      const competencia = await buildReport(slug, { ...p, regime: "competencia" });
      expect(competencia?.note ?? "", slug).not.toContain("Depreciação e lançamentos manuais");
      if (competencia?.note) expect(caixa?.note, slug).toContain(competencia.note); // a nota do relatório continua
    }
  });
});

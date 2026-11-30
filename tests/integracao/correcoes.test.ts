// Spec 01: um teste por defeito que grava no banco.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { saveDocument, voidDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";
import { projectStats } from "@/lib/servicos/projetos";
import { acaoDespesa } from "@/app/acoes/despesas";
import { arquivarTarefaProjeto, excluirTarefaProjeto, faturarProjeto, salvarTarefa } from "@/app/acoes/projetos";
import { anularLancamento, salvarLancamento } from "@/app/acoes/contabilidade";
import { statusOrcamento } from "@/app/acoes/documentos";
import { concluirTarefa, excluirTarefa } from "@/app/acoes/tarefas";
import { cashflowData } from "@/lib/servicos/relatorios";
import { salvarContato } from "@/app/acoes/cadastros";
import { createJournal } from "@/lib/servicos/razao";
import { ledgerRows } from "@/lib/servicos/razao";
import { trialBalance } from "@/lib/contabil/relatorios";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());

const base = async () => ({
  cliente: (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id,
  fornecedor: (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id,
  livro: await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } }),
});

const doc = (type: DocumentInput["type"], contactId: string, itemId: string, quantity: number, unitPrice: number): DocumentInput => ({
  type,
  contactId,
  issueDate: today(),
  dueDate: today(),
  taxMode: "NONE",
  lines: [{ itemId, description: "Livro", quantity, unitPrice }],
});

const estoque = async (id: string) => (await prisma.item.findUniqueOrThrow({ where: { id } })).quantityOnHand;

beforeAll(() => comoUsuario("FINANCEIRO"));

describe("V26: anular devolve o estoque", () => {
  it("fatura aprovada baixa o estoque e anular devolve a mesma quantidade", async () => {
    const { cliente, livro } = await base();
    const antes = await estoque(livro.id);
    const id = await saveDocument(doc("INVOICE", cliente, livro.id, 3, 4990), "approve", "Teste");
    expect(await estoque(livro.id)).toBe(antes - 3);
    await voidDocument(id, "Teste");
    expect(await estoque(livro.id)).toBe(antes);
  });

  it("conta a pagar anulada tira o que tinha entrado", async () => {
    const { fornecedor, livro } = await base();
    const antes = await estoque(livro.id);
    const id = await saveDocument(doc("BILL", fornecedor, livro.id, 5, 950), "approve", "Teste");
    expect(await estoque(livro.id)).toBe(antes + 5);
    await voidDocument(id, "Teste");
    expect(await estoque(livro.id)).toBe(antes);
  });

  it("rascunho anulado não mexe no estoque", async () => {
    const { cliente, livro } = await base();
    const antes = await estoque(livro.id);
    const id = await saveDocument(doc("INVOICE", cliente, livro.id, 2, 4990), "draft", "Teste");
    await expect(voidDocument(id, "Teste")).rejects.toThrow();
    expect(await estoque(livro.id)).toBe(antes);
  });
});

describe("CP12: despesa paga na conta escolhida", () => {
  const despesaAprovada = async () => {
    const u = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const conta = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } });
    return prisma.expenseClaim.create({
      data: { number: `T-${Date.now()}-${Math.random()}`, userId: u.id, payee: "Hotel", date: today(), amount: 12_345, accountId: conta.id, status: "APPROVED" },
    });
  };

  it("gera o crédito na conta contábil do banco escolhido", async () => {
    const e = await despesaAprovada();
    const [, segundo] = await prisma.bankAccount.findMany({ orderBy: { account: { code: "asc" } } });
    const r = await acaoDespesa(undefined, form({ op: "pagar", id: e.id, bankAccountId: segundo.id, date: "2026-11-10" }));
    expect(r?.ok).toBe("Despesa paga.");
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "EXPENSE_PAYMENT", sourceId: e.id }, include: { lines: true } });
    expect(j.lines.find((l) => l.credit === 12_345)?.accountId).toBe(segundo.accountId);
    expect(j.date.toISOString().slice(0, 10)).toBe("2026-11-10");
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("PAID");
  });

  it("exige a conta bancária", async () => {
    const e = await despesaAprovada();
    const r = await acaoDespesa(undefined, form({ op: "pagar", id: e.id }));
    expect(r?.error).toMatch(/conta bancária/i);
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("APPROVED");
  });

  it("recusa conta bancária inexistente", async () => {
    const e = await despesaAprovada();
    const r = await acaoDespesa(undefined, form({ op: "pagar", id: e.id, bankAccountId: "nao-existe" }));
    expect(r?.error).toMatch(/conta bancária/i);
  });
});

describe("P07: faturar despesas do projeto", () => {
  it("fatura horas e despesa faturável; depois disso nada fica a faturar", async () => {
    const { cliente } = await base();
    const u = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const conta = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } });
    const p = await prisma.project.create({ data: { name: "Projeto P07", contactId: cliente } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Consultoria", rate: 10_000 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: today(), minutes: 120 } });
    await prisma.expenseClaim.create({
      data: { number: `P07-${Date.now()}`, userId: u.id, payee: "Hotel Centro", description: "Hospedagem", date: today(), amount: 5_000, accountId: conta.id, status: "APPROVED", projectId: p.id, billable: true },
    });
    // Despesa não faturável e despesa recusada ficam de fora
    await prisma.expenseClaim.create({ data: { number: `P07b-${Date.now()}`, userId: u.id, payee: "Táxi", date: today(), amount: 700, accountId: conta.id, status: "APPROVED", projectId: p.id } });
    await prisma.expenseClaim.create({ data: { number: `P07c-${Date.now()}`, userId: u.id, payee: "Jantar", date: today(), amount: 900, accountId: conta.id, status: "DECLINED", projectId: p.id, billable: true } });

    expect((await projectStats(p.id)).toInvoice).toBe(25_000);
    const destino = await destinoDoRedirect(faturarProjeto(undefined, form({ id: p.id })));
    const fatura = await prisma.document.findUniqueOrThrow({ where: { id: destino.split("/").pop() }, include: { lines: { orderBy: { position: "asc" } } } });
    expect(fatura.subtotal).toBe(25_000);
    expect(fatura.lines).toHaveLength(2);
    expect(fatura.lines[1]).toMatchObject({ description: "Despesa: Hotel Centro — Hospedagem", lineAmount: 5_000, projectId: p.id });
    const receita = await prisma.account.findUniqueOrThrow({ where: { id: fatura.lines[1].accountId! } });
    expect(receita.systemKey).toBe("EXPENSE_REBILL");
    expect((await projectStats(p.id)).toInvoice).toBe(0);
    await expect(faturarProjeto(undefined, form({ id: p.id }))).resolves.toMatchObject({ error: expect.stringMatching(/a faturar/) });
  });
});

/** FormData de lançamento manual: cada linha repete accountId, debit, credit e lineDesc. */
const lancamento = (campos: Record<string, string>, linhas: [string, string, string][]) => {
  const fd = form(campos);
  for (const [accountId, debit, credit] of linhas) {
    fd.append("accountId", accountId);
    fd.append("debit", debit);
    fd.append("credit", credit);
    fd.append("lineDesc", "");
  }
  return fd;
};

describe("C19: lançamento manual usa a alíquota padrão da conta", () => {
  it("grava na linha a alíquota da conta que tem uma", async () => {
    const viagens = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } });
    const capital = await prisma.account.findUniqueOrThrow({ where: { code: "3.1.01" } });
    expect(viagens.taxRateId).not.toBeNull();
    await destinoDoRedirect(salvarLancamento(undefined, lancamento({ date: "2026-11-01", narration: "Teste C19", intent: "post" }, [[viagens.id, "10,00", ""], [capital.id, "", "10,00"]])));
    const j = await prisma.journal.findFirstOrThrow({ where: { narration: "Teste C19" }, include: { lines: true } });
    expect(j.lines.find((l) => l.accountId === viagens.id)?.taxRateId).toBe(viagens.taxRateId);
    expect(j.lines.find((l) => l.accountId === capital.id)?.taxRateId).toBeNull();
  });
});

describe("C21: anular lançamento efetivado", () => {
  it("lançamento manual POSTED anulado vira VOIDED e some do balancete", async () => {
    const moveis = await prisma.account.findUniqueOrThrow({ where: { code: "1.2.01" } });
    const capital = await prisma.account.findUniqueOrThrow({ where: { code: "3.1.01" } });
    const saldo = async () => trialBalance(await ledgerRows(), new Date("2100-01-01")).rows.find((r) => r.accountId === moveis.id)?.debit ?? 0;
    const antes = await saldo();
    await destinoDoRedirect(salvarLancamento(undefined, lancamento({ date: "2026-11-02", narration: "Teste C21", intent: "post" }, [[moveis.id, "77,00", ""], [capital.id, "", "77,00"]])));
    const j = await prisma.journal.findFirstOrThrow({ where: { narration: "Teste C21" } });
    expect(j.status).toBe("POSTED");
    expect(await saldo()).toBe(antes + 7_700);

    expect(await anularLancamento(undefined, form({ id: j.id }))).toEqual({ ok: "Lançamento anulado." });
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: j.id } })).status).toBe("VOIDED");
    expect(await saldo()).toBe(antes);
    expect(await anularLancamento(undefined, form({ id: j.id }))).toMatchObject({ error: expect.stringMatching(/já está anulado/) });
  });

  it("LEITURA não anula", async () => {
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "MANUAL" } });
    await comoUsuario("LEITURA");
    try {
      expect(await anularLancamento(undefined, form({ id: j.id }))).toMatchObject({ error: expect.stringMatching(/somente leitura/) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("V29: reabrir orçamento", () => {
  const orcamento = async (status: string) => {
    const { cliente } = await base();
    const id = await saveDocument({ type: "QUOTE", contactId: cliente, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 1_000 }] }, "send", "Teste");
    await prisma.document.update({ where: { id }, data: { status } });
    return id;
  };

  it.each(["ACCEPTED", "DECLINED"])("orçamento %s volta para SENT", async (status) => {
    const id = await orcamento(status);
    expect(await statusOrcamento(undefined, form({ id, status: "SENT" }))).toEqual({ ok: "Feito." });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("SENT");
    const h = await prisma.history.findFirst({ where: { documentId: id, action: "Reaberto" } });
    expect(h).not.toBeNull();
  });

  it("orçamento faturado não reabre", async () => {
    const id = await orcamento("INVOICED");
    expect(await statusOrcamento(undefined, form({ id, status: "SENT" }))).toMatchObject({ error: expect.any(String) });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("INVOICED");
  });
});

describe("I09: tarefas são do próprio usuário", () => {
  it("exclui a própria tarefa e não toca na de outro usuário", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const eu = await comoUsuario("FINANCEIRO");
    const minha = await prisma.task.create({ data: { title: "Minha", userId: eu!.id } });
    const alheia = await prisma.task.create({ data: { title: "Do admin", userId: admin.id } });

    expect(await excluirTarefa(undefined, form({ id: alheia.id }))).toMatchObject({ error: expect.stringMatching(/não encontrada/) });
    expect(await concluirTarefa(undefined, form({ id: alheia.id }))).toMatchObject({ error: expect.stringMatching(/não encontrada/) });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: alheia.id } })).toMatchObject({ done: false });

    expect(await excluirTarefa(undefined, form({ id: minha.id }))).toBeUndefined();
    expect(await prisma.task.findUnique({ where: { id: minha.id } })).toBeNull();
  });
});

describe("R10: fluxo de caixa só com as contas marcadas", () => {
  it("o saldo inicial soma só as contas escolhidas", async () => {
    const [b1, b2] = await prisma.account.findMany({ where: { type: "BANK" }, orderBy: { code: "asc" } });
    const capital = await prisma.account.findUniqueOrThrow({ where: { code: "3.1.01" } });
    await createJournal(prisma, {
      date: today(),
      narration: "Teste R10",
      sourceType: "MANUAL",
      lines: [
        { accountId: b1.id, debit: 30_000, credit: 0 },
        { accountId: b2.id, debit: 5_000, credit: 0 },
        { accountId: capital.id, debit: 0, credit: 35_000 },
      ],
    });
    const todas = await cashflowData(30);
    const so1 = await cashflowData(30, [b1.id]);
    const so2 = await cashflowData(30, [b2.id]);
    expect(so1.opening + so2.opening).toBe(todas.opening);
    expect(so1.banks.filter((b) => b.selected).map((b) => b.id)).toEqual([b1.id]);
    expect(todas.banks.every((b) => b.selected)).toBe(true);
    expect(so1.endBalance).toBe(so1.opening + so1.totalIn - so1.totalOut);
  });
});

describe("K07: contato recebe e-mails", () => {
  it("o campo é gravado pelo formulário e vem ligado por padrão", async () => {
    const destino = await destinoDoRedirect(salvarContato(undefined, form({ name: "Contato K07", email: "k07@exemplo.com", isCustomer: "on", receivesEmail: "on" })));
    const id = destino.split("/")[2].split("?")[0];
    expect((await prisma.contact.findUniqueOrThrow({ where: { id } })).receivesEmail).toBe(true);
    await destinoDoRedirect(salvarContato(undefined, form({ id, name: "Contato K07", email: "k07@exemplo.com", isCustomer: "on" })));
    expect((await prisma.contact.findUniqueOrThrow({ where: { id } })).receivesEmail).toBe(false);
  });
});

describe("P04: editar, excluir e arquivar tarefa do projeto", () => {
  it("edita nome, valor/hora e estimativa; exclui sem horas; com horas só arquiva", async () => {
    const { cliente } = await base();
    const u = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const p = await prisma.project.create({ data: { name: "Projeto P04", contactId: cliente } });
    const sem = await prisma.projectTask.create({ data: { projectId: p.id, name: "Sem horas", rate: 5_000 } });
    const com = await prisma.projectTask.create({ data: { projectId: p.id, name: "Com horas", rate: 5_000 } });
    await prisma.timeEntry.create({ data: { taskId: com.id, userId: u.id, date: today(), minutes: 30 } });

    expect(await salvarTarefa(undefined, form({ id: sem.id, projectId: p.id, name: "Renomeada", rate: "120,00", hours: "2,5" }))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: sem.id } })).toMatchObject({ name: "Renomeada", rate: 12_000, estimatedMinutes: 150 });

    expect(await excluirTarefaProjeto(undefined, form({ id: com.id }))).toMatchObject({ error: expect.stringMatching(/arquive/i) });
    expect(await prisma.projectTask.findUnique({ where: { id: com.id } })).not.toBeNull();
    expect(await arquivarTarefaProjeto(undefined, form({ id: com.id }))).toMatchObject({ ok: expect.any(String) });
    expect((await prisma.projectTask.findUniqueOrThrow({ where: { id: com.id } })).archived).toBe(true);

    expect(await excluirTarefaProjeto(undefined, form({ id: sem.id }))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.projectTask.findUnique({ where: { id: sem.id } })).toBeNull();
  });
});

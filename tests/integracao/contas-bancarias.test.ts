// Spec 13 (Z8): 12 contas bancárias criadas pelo serviço, com relatórios e lista de bancos.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { postBankTransaction } from "@/lib/contabil/razao";
import { balanceSheet, trialBalance } from "@/lib/contabil/relatorios";
import { createJournal, ledgerRows } from "@/lib/servicos/razao";
import { criarContaBancaria } from "@/lib/servicos/banco";
import { bankSummaries } from "@/lib/consultas";

const criados: { id: string; accountId: string }[] = [];

// Os bancos criados aqui saem no fim: outros arquivos contam as contas bancárias do seed mínimo.
afterAll(async () => {
  const contas = criados.map((b) => b.accountId);
  const journals = (await prisma.journalLine.findMany({ where: { accountId: { in: contas } }, select: { journalId: true } })).map((l) => l.journalId);
  await prisma.journal.deleteMany({ where: { id: { in: journals } } });
  await prisma.bankAccount.deleteMany({ where: { id: { in: criados.map((b) => b.id) } } });
  await prisma.account.deleteMany({ where: { id: { in: contas } } });
  await prisma.$disconnect();
});

describe("mais de 9 contas bancárias [C02]", () => {
  it("cria 12 contas com código único, sem mexer nas existentes, e todas entram na lista e nos relatórios", async () => {
    const antes = await prisma.account.findMany({ where: { type: "BANK" }, select: { id: true, code: true } });
    const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE", systemKey: null, archived: false } });

    for (let i = 1; i <= 12; i++) {
      const b = await criarContaBancaria({ name: `Banco Z8 ${i}`, bankName: "Banco Teste", agency: "0001", number: `${i}`, openingBalance: 0 });
      criados.push({ id: b.id, accountId: b.accountId });
      await prisma.$transaction((tx) =>
        createJournal(tx, { date: today(), narration: `Depósito ${i}`, sourceType: "BANK", lines: postBankTransaction({ amount: i * 100, bankAccountId: b.accountId, accountId: receita.id, description: "Depósito" }) }),
      );
    }

    const novas = await prisma.account.findMany({ where: { id: { in: criados.map((c) => c.accountId) } }, orderBy: { code: "asc" } });
    expect(novas).toHaveLength(12);
    expect(new Set(novas.map((a) => a.code)).size).toBe(12);
    expect(novas.every((a) => a.type === "BANK")).toBe(true);
    // as existentes não mudam de código
    const depois = await prisma.account.findMany({ where: { id: { in: antes.map((a) => a.id) } }, select: { id: true, code: true } });
    expect(depois.sort((a, b) => a.id.localeCompare(b.id))).toEqual(antes.sort((a, b) => a.id.localeCompare(b.id)));
    // no plano, os bancos ficam juntos, antes de "Clientes a receber" (1.1.10)
    const plano = (await prisma.account.findMany({ orderBy: { code: "asc" }, select: { code: true, type: true } })).map((a) => a.code);
    const ar = await prisma.account.findFirstOrThrow({ where: { systemKey: "AR" } });
    for (const a of novas) expect(plano.indexOf(a.code), a.code).toBeLessThan(plano.indexOf(ar.code));

    const lista = (await bankSummaries()).map((b) => b.id);
    for (const c of criados) expect(lista).toContain(c.id);

    const linhas = await ledgerRows();
    const balanco = balanceSheet(linhas, today(), new Date(today().getFullYear(), 0, 1));
    const balancete = trialBalance(linhas, today());
    for (const [i, c] of criados.entries()) {
      expect(balanco.bank.find((x) => x.accountId === c.accountId)?.amount, `balanço ${i + 1}`).toBe((i + 1) * 100);
      expect(balancete.rows.find((x) => x.accountId === c.accountId)?.debit, `balancete ${i + 1}`).toBe((i + 1) * 100);
    }

    // cada criação fica na auditoria
    expect(await prisma.auditLog.count({ where: { entity: "BankAccount", action: "CREATE", entityId: { in: criados.map((c) => c.id) } } })).toBe(12);
  });
});

import { prisma } from "@/lib/db";
import { addDays, dateOnly, startOfMonth, today } from "@/lib/contabil/datas";
import { isOverdue } from "@/lib/contabil/status";

/** Resumo das contas bancárias. Arquivadas (spec 08) só com `arquivadas: true`. */
export async function bankSummaries(opts: { arquivadas?: boolean } = {}) {
  const banks = await prisma.bankAccount.findMany({ where: opts.arquivadas ? undefined : { account: { archived: false } }, include: { account: true }, orderBy: { account: { code: "asc" } } });
  return Promise.all(
    banks.map(async (b) => {
      const [stmt, unrec, ledger, last, lines] = await Promise.all([
        prisma.statementLine.aggregate({ where: { bankAccountId: b.id }, _sum: { amount: true } }),
        prisma.statementLine.count({ where: { bankAccountId: b.id, status: "UNRECONCILED" } }),
        prisma.journalLine.aggregate({ where: { accountId: b.accountId, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } }),
        prisma.statementLine.findFirst({ where: { bankAccountId: b.id }, orderBy: { date: "desc" } }),
        prisma.statementLine.count({ where: { bankAccountId: b.id } }),
      ]);
      const statementBalance = b.openingBalance + (stmt._sum.amount ?? 0);
      const ledgerBalance = (ledger._sum.debit ?? 0) - (ledger._sum.credit ?? 0);
      return {
        id: b.id,
        accountId: b.accountId,
        name: b.account.name,
        bankName: b.bankName,
        number: `${b.agency} / ${b.number}`,
        statementBalance,
        ledgerBalance,
        difference: statementBalance - ledgerBalance,
        unreconciled: unrec,
        lastStatementDate: last?.date ?? null,
        hasStatement: lines > 0,
        archived: b.account.archived,
      };
    }),
  );
}

export type DocSummary = Awaited<ReturnType<typeof docSummary>>;

/** Totais por status de faturas (INVOICE) ou contas a pagar (BILL). */
export async function docSummary(type: "INVOICE" | "BILL") {
  const hoje = today();
  const docs = await prisma.document.findMany({ where: { type, status: { in: ["DRAFT", "SUBMITTED", "AUTHORISED"] } }, select: { status: true, total: true, amountDue: true, dueDate: true } });
  const by = (s: string) => docs.filter((d) => d.status === s);
  const open = by("AUTHORISED").filter((d) => d.amountDue > 0);
  const overdue = open.filter((d) => isOverdue(d, hoje));
  const sum = (xs: { amountDue: number }[]) => xs.reduce((a, b) => a + b.amountDue, 0);
  return {
    draft: { count: by("DRAFT").length, total: by("DRAFT").reduce((a, b) => a + b.total, 0) },
    submitted: { count: by("SUBMITTED").length, total: by("SUBMITTED").reduce((a, b) => a + b.total, 0) },
    awaiting: { count: open.length, total: sum(open) },
    overdue: { count: overdue.length, total: sum(overdue) },
    open: open.map((d) => ({ dueDate: d.dueDate, amount: d.amountDue, overdue: isOverdue(d, hoje) })),
  };
}

/** Entradas e saídas mensais nas contas bancárias (razão). */
export async function cashInOut(months: number) {
  const hoje = today();
  const start = startOfMonth(new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - (months - 1), 1, 12)));
  const banks = await prisma.account.findMany({ where: { type: "BANK" }, select: { id: true } });
  const lines = await prisma.journalLine.findMany({
    where: { accountId: { in: banks.map((b) => b.id) }, journal: { status: "POSTED", date: { gte: start }, sourceType: { not: "TRANSFER" } } },
    select: { debit: true, credit: true, journal: { select: { date: true } } },
  });
  const out: { key: string; date: Date; entradas: number; saidas: number }[] = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1, 12));
    out.push({ key: `${d.getUTCFullYear()}-${d.getUTCMonth()}`, date: d, entradas: 0, saidas: 0 });
  }
  for (const l of lines) {
    const d = l.journal.date;
    const row = out.find((o) => o.key === `${d.getUTCFullYear()}-${d.getUTCMonth()}`);
    if (!row) continue;
    row.entradas += l.debit;
    row.saidas += l.credit;
  }
  return out;
}

export function weekRange(offsetWeeks: number) {
  const hoje = today();
  const dow = (hoje.getUTCDay() + 6) % 7;
  const start = addDays(dateOnly(hoje), -dow + offsetWeeks * 7);
  return { start, end: addDays(start, 6) };
}

export async function contactsForSelect(kind: "customer" | "supplier" | "all") {
  return prisma.contact.findMany({
    where: { archived: false, ...(kind === "customer" ? { isCustomer: true } : kind === "supplier" ? { isSupplier: true } : {}) },
    select: { id: true, name: true, paymentTerms: true },
    orderBy: { name: "asc" },
  });
}

export async function bankAccountsForSelect() {
  const banks = await prisma.bankAccount.findMany({ where: { account: { archived: false } }, include: { account: true }, orderBy: { account: { code: "asc" } } });
  return banks.map((b) => ({ id: b.id, accountId: b.accountId, name: b.account.name, number: b.number }));
}

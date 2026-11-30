import { prisma, type Tx } from "@/lib/db";
import { validateJournal, type PostingLine, type SystemAccounts } from "@/lib/contabil/razao";
import { formatSequence } from "@/lib/contabil/status";
import { checarBloqueio } from "@/lib/contabil/bloqueio";
import { usuarioAtual } from "@/lib/contexto";
import type { LedgerRow } from "@/lib/contabil/relatorios";
import { regimeCaixa, type OpcoesCaixa } from "@/lib/contabil/regime-caixa";
import type { Basis } from "@/lib/relatorios/parametros";

export async function systemAccounts(tx: Tx = prisma): Promise<SystemAccounts & { expenseClaims: string; retained: string }> {
  const accs = await tx.account.findMany({ where: { systemKey: { not: null } } });
  const get = (k: string) => {
    const a = accs.find((x) => x.systemKey === k);
    if (!a) throw new Error(`Conta do sistema ${k} não encontrada no plano de contas.`);
    return a.id;
  };
  return {
    receivable: get("AR"),
    payable: get("AP"),
    taxPayable: get("TAX_PAYABLE"),
    taxRecoverable: get("TAX_RECOVERABLE"),
    expenseClaims: get("EXPENSE_CLAIMS"),
    retained: get("RETAINED"),
  };
}

/** Próximo número da sequência, sem reutilizar. Deve rodar dentro da transação. */
export async function nextNumber(tx: Tx, type: string): Promise<string> {
  const seq = await tx.sequence.update({ where: { type }, data: { next: { increment: 1 } } });
  return formatSequence(seq.prefix, seq.next - 1);
}

/** Recusa mexer no razão numa data bloqueada para o usuário do contexto (Company.lockDate e hardLockDate). */
export async function exigirPeriodoAberto(tx: Tx, date: Date) {
  const c = await tx.company.findFirst({ select: { lockDate: true, hardLockDate: true } });
  if (c) checarBloqueio(date, c, usuarioAtual().role);
}

/** Anula lançamentos (status VOIDED), recusando os que estão em período bloqueado. */
export async function voidJournals(tx: Tx, where: { id?: string; sourceId?: string; sourceType?: string }) {
  const js = await tx.journal.findMany({ where: { ...where, status: { not: "VOIDED" } }, select: { id: true, date: true, status: true } });
  for (const j of js) if (j.status === "POSTED") await exigirPeriodoAberto(tx, j.date);
  await tx.journal.updateMany({ where: { id: { in: js.map((j) => j.id) } }, data: { status: "VOIDED" } });
}

/** Grava um lançamento validado (débito = crédito), fora de período bloqueado. */
export async function createJournal(
  tx: Tx,
  j: { date: Date; narration: string; sourceType: string; sourceId?: string | null; status?: string; number?: string | null; lines: PostingLine[] },
) {
  if ((j.status ?? "POSTED") === "POSTED") validateJournal(j.lines);
  if ((j.status ?? "POSTED") !== "DRAFT") await exigirPeriodoAberto(tx, j.date);
  return tx.journal.create({
    data: {
      date: j.date,
      narration: j.narration,
      sourceType: j.sourceType,
      sourceId: j.sourceId ?? null,
      status: j.status ?? "POSTED",
      number: j.number ?? null,
      lines: {
        create: j.lines
          .filter((l) => l.debit || l.credit)
          .map((l) => ({
            accountId: l.accountId,
            debit: l.debit,
            credit: l.credit,
            description: l.description ?? "",
            contactId: l.contactId ?? null,
            documentId: l.documentId ?? null,
            taxRateId: l.taxRateId ?? null,
            projectId: l.projectId ?? null,
            tracking1Id: l.tracking1Id ?? null,
            tracking2Id: l.tracking2Id ?? null,
          })),
      },
    },
  });
}

/** Lançamento com as linhas, sem ids das linhas, para a auditoria. */
export async function fotoLancamento(tx: Tx, id: string) {
  const j = await tx.journal.findUnique({ where: { id }, include: { lines: true } });
  if (!j) return null;
  const { lines, ...rest } = j;
  return { ...rest, lines: lines.map(({ id: _id, journalId: _j, ...l }) => l) };
}

export interface LedgerFilter {
  to?: Date;
  from?: Date;
  accountIds?: string[];
  /** Regime: competência (padrão) ou caixa (receita e despesa de documentos no pagamento). */
  basis?: Basis;
  /** Rastreio (spec 02): só linhas com a opção escolhida. */
  tracking1Id?: string;
  tracking2Id?: string;
}

/** Linhas do razão (só lançamentos efetivados) para os relatórios. */
export async function ledgerRows(filter: LedgerFilter = {}): Promise<LedgerRow[]> {
  if (filter.basis === "CASH") return cashLedgerRows(filter);
  const lines = await prisma.journalLine.findMany({
    where: {
      journal: { status: "POSTED", date: { lte: filter.to, gte: filter.from } },
      accountId: filter.accountIds ? { in: filter.accountIds } : undefined,
      tracking1Id: filter.tracking1Id || undefined,
      tracking2Id: filter.tracking2Id || undefined,
    },
    select: { accountId: true, debit: true, credit: true, account: { select: { code: true, name: true, type: true } }, journal: { select: { date: true } } },
  });
  return lines.map((l) => ({
    accountId: l.accountId,
    code: l.account.code,
    name: l.account.name,
    type: l.account.type,
    date: l.journal.date,
    debit: l.debit,
    credit: l.credit,
  }));
}

/** Regime caixa: converte o razão inteiro e só depois aplica período e contas (o documento pode ser de antes do período). */
async function cashLedgerRows(filter: LedgerFilter): Promise<LedgerRow[]> {
  const lines = await prisma.journalLine.findMany({
    where: { journal: { status: "POSTED" } },
    select: {
      accountId: true,
      debit: true,
      credit: true,
      documentId: true,
      tracking1Id: true,
      tracking2Id: true,
      account: { select: { code: true, name: true, type: true } },
      journal: { select: { id: true, date: true, sourceType: true } },
    },
  });
  const payments = await prisma.payment.findMany({ where: { journal: { status: "POSTED" } }, select: { journalId: true, documentId: true, amount: true } });
  const acc = await systemAccounts();
  const opcoes = await opcoesCaixa(lines, acc.expenseClaims);
  const rows = regimeCaixa(
    lines.map((l) => ({
      journalId: l.journal.id,
      sourceType: l.journal.sourceType,
      documentId: l.documentId,
      accountId: l.accountId,
      code: l.account.code,
      name: l.account.name,
      type: l.account.type,
      date: l.journal.date,
      debit: l.debit,
      credit: l.credit,
      tracking1Id: l.tracking1Id,
      tracking2Id: l.tracking2Id,
    })),
    payments,
    [acc.receivable, acc.payable],
    opcoes,
  );
  return rows
    .filter(
      (r) =>
        (!filter.from || r.date >= filter.from) &&
        (!filter.to || r.date <= filter.to) &&
        (!filter.accountIds || filter.accountIds.includes(r.accountId)) &&
        (!filter.tracking1Id || r.tracking1Id === filter.tracking1Id) &&
        (!filter.tracking2Id || r.tracking2Id === filter.tracking2Id),
    )
    .map(({ accountId, code, name, type, date, debit, credit }) => ({ accountId, code, name, type, date, debit, credit }));
}

/**
 * O que o regime caixa precisa além do razão: que despesas cada reembolso pagou e onde os créditos do
 * contato foram usados. Reembolso antigo, sem o vínculo gravado, vale pelas despesas da narração
 * ("Reembolso de Fulano (DESP-1, DESP-2)") ou pela do sourceId, quando a soma bate com o valor; senão
 * a despesa e o reembolso ficam como estão (`despesasLegado`).
 */
async function opcoesCaixa(
  linhas: { accountId: string; debit: number; credit: number; journal: { id: string; sourceType: string } }[],
  contaReembolsos: string,
): Promise<OpcoesCaixa> {
  const [lancamentos, pagas, usos] = await Promise.all([
    prisma.journal.findMany({ where: { status: "POSTED", sourceType: { in: ["EXPENSE", "EXPENSE_PAYMENT"] } }, select: { id: true, sourceType: true, sourceId: true, narration: true } }),
    prisma.expenseClaim.findMany({ where: { status: "PAID" }, select: { id: true, number: true, amount: true, paymentJournalId: true } }),
    prisma.creditAllocation.findMany({ where: { documentId: { not: null } }, select: { documentId: true, amount: true, credit: { select: { journalId: true } } } }),
  ]);
  const despesaDe = new Map(lancamentos.filter((j) => j.sourceType === "EXPENSE" && j.sourceId).map((j) => [j.sourceId!, j.id]));
  const reembolsosPostados = new Set(lancamentos.filter((j) => j.sourceType === "EXPENSE_PAYMENT").map((j) => j.id));
  const reembolsos = new Map<string, string[]>();
  for (const e of pagas) {
    const d = despesaDe.get(e.id);
    if (d && e.paymentJournalId && reembolsosPostados.has(e.paymentJournalId)) reembolsos.set(e.paymentJournalId, [...(reembolsos.get(e.paymentJournalId) ?? []), d]);
  }
  const valorReembolso = new Map<string, number>();
  for (const l of linhas) if (l.journal.sourceType === "EXPENSE_PAYMENT" && l.accountId === contaReembolsos) valorReembolso.set(l.journal.id, (valorReembolso.get(l.journal.id) ?? 0) + l.debit - l.credit);
  const porId = new Map(pagas.map((e) => [e.id, e]));
  const porNumero = new Map(pagas.map((e) => [e.number, e]));
  const usadas = new Set<string>();
  for (const j of lancamentos) {
    if (j.sourceType !== "EXPENSE_PAYMENT" || reembolsos.has(j.id)) continue;
    // Despesas do reembolso antigo: as da narração "Reembolso de Fulano (DESP-1, DESP-2)" ou a do sourceId.
    const numeros = j.narration.match(/\(([^()]+)\)\s*$/)?.[1].split(",").map((x) => x.trim()) ?? [];
    const candidatas = numeros.length ? numeros.map((n) => porNumero.get(n)) : [j.sourceId ? porId.get(j.sourceId) : undefined];
    if (!candidatas.length || candidatas.some((e) => !e || e.paymentJournalId || usadas.has(e.id) || !despesaDe.get(e.id))) continue;
    const despesas = candidatas as NonNullable<(typeof candidatas)[number]>[];
    if (despesas.reduce((t, e) => t + e.amount, 0) !== valorReembolso.get(j.id)) continue;
    for (const e of despesas) usadas.add(e.id);
    reembolsos.set(j.id, despesas.map((e) => despesaDe.get(e.id)!));
  }
  const cobertas = new Set([...reembolsos.values()].flat());
  return {
    contaReembolsos,
    reembolsos: [...reembolsos].map(([journalId, despesas]) => ({ journalId, despesas })),
    despesasLegado: pagas.map((e) => despesaDe.get(e.id)).filter((d): d is string => !!d && !cobertas.has(d)),
    creditos: usos.flatMap((u) => (u.documentId && u.credit.journalId ? [{ journalId: u.credit.journalId, documentId: u.documentId, amount: u.amount }] : [])),
  };
}

/** Saldo no sistema por conta contábil (lado natural). */
export async function balancesByAccount(to?: Date): Promise<Map<string, number>> {
  const rows = await ledgerRows({ to });
  const map = new Map<string, number>();
  const debitNature = ["BANK", "CURRENT_ASSET", "FIXED_ASSET", "DIRECT_COST", "EXPENSE"];
  for (const r of rows) {
    const v = debitNature.includes(r.type) ? r.debit - r.credit : r.credit - r.debit;
    map.set(r.accountId, (map.get(r.accountId) ?? 0) + v);
  }
  return map;
}

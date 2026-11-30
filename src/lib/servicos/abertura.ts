// Saldos de abertura no banco (spec 03, S11): um único lançamento sourceType OPENING na data de
// conversão. Gravar de novo anula o anterior e cria outro. Clientes e fornecedores não são digitados:
// vêm das faturas e contas a pagar em aberto (aparecem só para conferência).
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { contaDeBalanco, montarAbertura, type SaldoAbertura } from "@/lib/contabil/abertura";
import { createJournal, fotoLancamento, voidJournals } from "./razao";

export const CONTA_AJUSTE = { systemKey: "OPENING", code: "3.9.99", name: "Ajuste de abertura", type: "EQUITY", description: "Diferença dos saldos de abertura" } as const;

/** Contas de controle que não se digitam na abertura. */
export const CONTROLE = ["AR", "AP"];

export async function contaAjusteAbertura(tx: Tx): Promise<string> {
  const a = (await tx.account.findUnique({ where: { systemKey: CONTA_AJUSTE.systemKey } })) ?? (await tx.account.findUnique({ where: { code: CONTA_AJUSTE.code } }));
  if (a) return a.id;
  return (await tx.account.create({ data: { ...CONTA_AJUSTE, locked: true } })).id;
}

/** Contas da grade: balanço, ativas, menos o ajuste. */
export async function contasDaAbertura() {
  const contas = await prisma.account.findMany({ where: { archived: false }, orderBy: { code: "asc" } });
  return contas.filter((a) => contaDeBalanco(a.type) && a.systemKey !== CONTA_AJUSTE.systemKey && a.code !== CONTA_AJUSTE.code);
}

/** Lançamento de abertura em vigor, ou null. */
export function aberturaAtual() {
  return prisma.journal.findFirst({ where: { sourceType: "OPENING", status: "POSTED" }, include: { lines: true }, orderBy: { createdAt: "desc" } });
}

/** Clientes e fornecedores em aberto na data de conversão (faturas e contas a pagar emitidas até ela). */
export async function conferenciaAbertura(data: Date) {
  const soma = async (type: string) =>
    (await prisma.document.aggregate({ where: { type, status: "AUTHORISED", issueDate: { lte: data } }, _sum: { amountDue: true } }))._sum.amountDue ?? 0;
  const [faturas, notas, contas] = await Promise.all([soma("INVOICE"), soma("CREDIT_NOTE"), soma("BILL")]);
  return { clientes: faturas - notas, fornecedores: contas };
}

/** Grava (ou substitui) o lançamento de abertura. */
export async function gravarAbertura(data: Date, saldos: SaldoAbertura[]) {
  return prisma.$transaction(async (tx) => {
    const controle = new Set((await tx.account.findMany({ where: { systemKey: { in: CONTROLE } }, select: { id: true } })).map((a) => a.id));
    const validas = new Set((await tx.account.findMany({ select: { id: true, type: true } })).filter((a) => contaDeBalanco(a.type)).map((a) => a.id));
    const linhas = montarAbertura(
      saldos.filter((s) => validas.has(s.accountId) && !controle.has(s.accountId)),
      await contaAjusteAbertura(tx),
    );
    if (!linhas.length) throw new Error("Informe pelo menos um saldo.");
    const anterior = await tx.journal.findFirst({ where: { sourceType: "OPENING", status: "POSTED" }, select: { id: true } });
    const before = anterior ? await fotoLancamento(tx, anterior.id) : null;
    await voidJournals(tx, { sourceType: "OPENING" });
    const j = await createJournal(tx, { date: data, narration: "Saldos de abertura", sourceType: "OPENING", lines: linhas });
    await registrar(tx, { entity: "Journal", entityId: j.id, action: before ? "UPDATE" : "CREATE", before, after: await fotoLancamento(tx, j.id), summary: "Saldos de abertura" });
    return j;
  });
}

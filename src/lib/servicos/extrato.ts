// Spec 07: ao anular um lançamento conciliado, a linha do extrato volta a "não conciliada".
import type { Tx } from "@/lib/db";

/** Solta do lançamento as linhas do extrato conciliadas com ele (chamar antes de anulá-lo). */
export async function soltarExtratoDoLancamento(tx: Tx, journalId: string) {
  await tx.statementLine.updateMany({ where: { journalId }, data: { journalId: null, status: "UNRECONCILED" } });
}

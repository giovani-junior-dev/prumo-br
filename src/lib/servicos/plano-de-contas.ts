// Plano de contas (spec 08): importação, exclusão e ações em massa.
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { previaImportacao, confirmarImportacao, type ConfigImportacao } from "@/lib/importar/servidor";
import { CAMPOS_PLANO, lerTipoConta, normalizar, validarContaImportada, type ContaImportada, type ContextoPlano } from "@/lib/contabil/plano-de-contas";

/** Contas com lançamento, documento, produto ou despesa apontando para elas. */
async function contasComMovimento(tx: Tx = prisma): Promise<Set<string>> {
  const [razao, linhas, despesas, vendas, compras] = await Promise.all([
    tx.journalLine.groupBy({ by: ["accountId"] }),
    tx.documentLine.groupBy({ by: ["accountId"], where: { accountId: { not: null } } }),
    tx.expenseClaim.groupBy({ by: ["accountId"], where: { accountId: { not: null } } }),
    tx.item.groupBy({ by: ["salesAccountId"], where: { salesAccountId: { not: null } } }),
    tx.item.groupBy({ by: ["purchaseAccountId"], where: { purchaseAccountId: { not: null } } }),
  ]);
  return new Set([...razao.map((r) => r.accountId), ...linhas.map((r) => r.accountId!), ...despesas.map((r) => r.accountId!), ...vendas.map((r) => r.salesAccountId!), ...compras.map((r) => r.purchaseAccountId!)]);
}

async function contexto(): Promise<ContextoPlano & { ids: Map<string, string>; aliquotaId: Map<string, string> }> {
  const [contas, taxas, usadas] = await Promise.all([prisma.account.findMany(), prisma.taxRate.findMany({ where: { archived: false } }), contasComMovimento()]);
  return {
    contas: new Map(contas.map((a) => [a.code, { type: a.type, comMovimento: usadas.has(a.id), sistema: Boolean(a.systemKey || a.locked) }])),
    aliquotas: new Map(taxas.map((t) => [normalizar(t.name), t.id])),
    ids: new Map(contas.map((a) => [a.code, a.id])),
    aliquotaId: new Map(taxas.map((t) => [normalizar(t.name), t.id])),
  };
}

async function config(): Promise<ConfigImportacao<ContaImportada>> {
  const ctx = await contexto();
  return {
    campos: CAMPOS_PLANO,
    validar: (c, _linha, anteriores) => validarContaImportada(c, ctx, anteriores),
    gravar: async (tx, linhas) => {
      let criadas = 0;
      let atualizadas = 0;
      for (const c of linhas) {
        const data = {
          name: c.nome,
          type: lerTipoConta(c.tipo)!,
          description: c.descricao,
          showInExpenses: c.despesas,
          ...(c.aliquota ? { taxRateId: ctx.aliquotaId.get(normalizar(c.aliquota))! } : {}),
        };
        const id = ctx.ids.get(c.codigo);
        if (id) {
          const before = await tx.account.findUniqueOrThrow({ where: { id } });
          const after = await tx.account.update({ where: { id }, data });
          await registrar(tx, { entity: "Account", entityId: id, action: "UPDATE", before, after });
          atualizadas++;
        } else {
          const after = await tx.account.create({ data: { ...data, code: c.codigo } });
          await registrar(tx, { entity: "Account", entityId: after.id, action: "CREATE", after, summary: `Conta importada: ${c.codigo} ${c.nome}` });
          criadas++;
        }
      }
      return `${criadas} conta(s) criada(s), ${atualizadas} atualizada(s).`;
    },
  };
}

export async function previaPlano(fd: FormData) {
  return previaImportacao(fd, await config());
}

export async function confirmarPlano(fd: FormData) {
  return confirmarImportacao(fd, await config());
}

/** Exclui conta sem movimento e que não é do sistema. */
export async function excluirConta(id: string) {
  await prisma.$transaction(async (tx) => {
    const a = await tx.account.findUniqueOrThrow({ where: { id }, include: { bankAccount: true } });
    if (a.systemKey || a.locked) throw new Error("Contas do sistema não podem ser excluídas.");
    if (a.bankAccount) throw new Error("Conta bancária: exclua em Contas bancárias.");
    if ((await contasComMovimento(tx)).has(id)) throw new Error("A conta tem movimento: arquive em vez de excluir.");
    const { bankAccount: _b, ...before } = a;
    await tx.account.delete({ where: { id } });
    await registrar(tx, { entity: "Account", entityId: id, action: "DELETE", before, summary: `Conta excluída: ${a.code} ${a.name}` });
  });
}

/** Seleção em massa: trocar a alíquota padrão ou arquivar. Contas do sistema não são arquivadas. Devolve quantas mudaram. */
export async function alterarContasEmMassa(ids: string[], mudar: { taxRateId?: string | null; arquivar?: boolean }): Promise<number> {
  if (!ids.length) throw new Error("Selecione pelo menos uma conta.");
  return prisma.$transaction(async (tx) => {
    const contas = await tx.account.findMany({ where: { id: { in: ids } } });
    let n = 0;
    for (const a of contas) {
      if (mudar.arquivar) {
        if (a.systemKey || a.locked || a.archived) continue;
        const after = await tx.account.update({ where: { id: a.id }, data: { archived: true } });
        await registrar(tx, { entity: "Account", entityId: a.id, action: "ARCHIVE", before: a, after, summary: "Conta arquivada (em massa)" });
      } else if (mudar.taxRateId !== undefined) {
        if (a.taxRateId === (mudar.taxRateId || null)) continue;
        const after = await tx.account.update({ where: { id: a.id }, data: { taxRateId: mudar.taxRateId || null } });
        await registrar(tx, { entity: "Account", entityId: a.id, action: "UPDATE", before: a, after });
      } else continue;
      n++;
    }
    return n;
  });
}

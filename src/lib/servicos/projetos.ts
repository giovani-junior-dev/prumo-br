import { prisma, type Tx } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { aFaturar, custoDasHoras, lucratividade, montarFatura, valorDasHoras, valoresDosApontamentos, type EscolhaFatura, type ProjetoFat } from "@/lib/contabil/projetos";
import { saveDocument } from "./documentos";
import { registrar } from "@/lib/auditoria";
import { juntarOrigens, LINHA_FATURAVEL, markBilled, origemDaDespesaDoProjeto, PREFIXO_LINHA, valorDaLinha, type ItensFaturados } from "./projetos-faturado";
import { LIMITES, caber } from "@/lib/limites";

/** Despesa do projeto que pode ir para a fatura: faturável, aprovada ou paga, ainda não cobrada. */
const BILLABLE_EXPENSE = { billable: true, invoiced: false, status: { in: ["APPROVED", "PAID"] } };

/** Conta de receita para despesas repassadas ao cliente; criada se o plano de contas ainda não tiver. */
export async function expenseRebillAccount(tx: Tx) {
  const found = await tx.account.findUnique({ where: { systemKey: "EXPENSE_REBILL" } });
  if (found) return found;
  const exempt = await tx.taxRate.findFirst({ where: { kind: "EXEMPT", archived: false } });
  const taken = new Set((await tx.account.findMany({ where: { code: { startsWith: "4.1." } }, select: { code: true } })).map((a) => a.code));
  let n = 4;
  while (taken.has(`4.1.${String(n).padStart(2, "0")}`)) n++;
  return tx.account.create({
    data: {
      code: `4.1.${String(n).padStart(2, "0")}`,
      name: "Reembolso de despesas",
      type: "REVENUE",
      systemKey: "EXPENSE_REBILL",
      taxRateId: exempt?.id ?? null,
      description: "Despesas de projeto cobradas do cliente",
    },
  });
}

/** Projeto no formato do faturamento: tarefas com apontamentos, despesas faturáveis em aberto e o valor fechado já cobrado. */
export async function loadProjetoFat(projectId: string, tx: Tx = prisma) {
  const p = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      contact: true,
      tasks: { orderBy: { name: "asc" }, include: { entries: { include: { user: true }, orderBy: { date: "asc" } } } },
      expenses: { where: BILLABLE_EXPENSE, orderBy: { date: "asc" } },
    },
  });
  const linhasFaturaveis = await tx.documentLine.findMany({ where: { ...LINHA_FATURAVEL, projectId }, include: { document: { include: { contact: true } } }, orderBy: { document: { issueDate: "asc" } } });
  const fixedBilled = await tx.projectInvoice.aggregate({ where: { projectId, document: { status: { not: "VOIDED" } } }, _sum: { fixedAmount: true } });
  const fat: ProjetoFat = {
    name: p.name,
    fixedPrice: p.billingMode === "FIXED" ? p.fixedPrice : 0,
    fixedBilled: fixedBilled._sum.fixedAmount ?? 0,
    tasks: p.tasks.map((t) => ({
      id: t.id,
      name: t.name,
      rate: t.rate,
      chargeType: t.chargeType,
      fixedAmount: t.fixedAmount,
      billed: t.billed,
      entries: t.entries.map((e) => ({ id: e.id, date: e.date, minutes: e.minutes, description: e.description, userName: e.user.name, invoiced: e.invoiced })),
    })),
    // Despesas de funcionário e (spec 07) linhas de conta a pagar faturáveis do projeto.
    despesas: [
      ...p.expenses.map((e) => ({ id: e.id, date: e.date, payee: e.payee, description: e.description, amount: e.amount })),
      ...linhasFaturaveis.map((l) => ({ id: `${PREFIXO_LINHA}${l.id}`, date: l.document.issueDate, payee: l.document.contact.name, description: l.description, amount: valorDaLinha(l, l.document) })),
    ],
  };
  return { project: p, fat };
}

const ESCOLHA_PADRAO: EscolhaFatura = { horas: "TAREFA", despesas: "SEPARADAS" };

/** Gera fatura em rascunho com o que o assistente escolheu e marca cada item como faturado por ela. */
export async function invoiceProject(projectId: string, userName: string, escolha: EscolhaFatura = ESCOLHA_PADRAO): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const { project: p, fat } = await loadProjetoFat(projectId, tx);
    const montada = montarFatura(fat, escolha);
    const serv = await tx.taxRate.findFirst({ where: { kind: "SALES" } });
    const rebill = montada.linhas.some((l) => l.tipo === "DESPESA") ? await expenseRebillAccount(tx) : null;
    const lines = montada.linhas.map((l) => ({
      description: caber(l.description, LIMITES.descricao),
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      accountId: l.tipo === "DESPESA" ? (rebill?.id ?? null) : null,
      taxRateId: l.tipo === "DESPESA" ? (rebill?.taxRateId ?? null) : (serv?.id ?? null),
      discountPct: 0,
      projectId: p.id,
      costCenter: "",
      // spec 07 e 13 [Z10]: a linha de despesa guarda as origens (todas, se agrupada); tirar a linha
      // ao editar as devolve ao "a faturar"
      repasseOrigem: juntarOrigens((l.origens ?? []).map(origemDaDespesaDoProjeto)),
    }));
    const company = await tx.company.findFirst();
    const hoje = today();
    const id = await saveDocument(
      {
        type: "INVOICE",
        contactId: p.contactId,
        issueDate: hoje,
        dueDate: addDays(hoje, p.contact.paymentTerms ?? company?.invoiceTerms ?? 15),
        reference: caber(p.name, LIMITES.referencia),
        taxMode: "EXCLUSIVE",
        currency: "BRL",
        projectId: p.id,
        lines,
      },
      "draft",
      userName,
      tx,
    );
    await tx.projectInvoice.create({ data: { documentId: id, projectId: p.id, fixedAmount: montada.valorFechado } });
    await markBilled(tx, montada, id);
    return id;
  });
}

/** "Marcar como faturado" sem gerar fatura: para o que foi cobrado por fora. */
export async function markProjectBilled(projectId: string, itens: ItensFaturados): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const n = itens.apontamentos.length + itens.tarefas.length + itens.despesas.length;
    if (!n) throw new Error("Escolha o que marcar como faturado.");
    const linhas = itens.despesas.filter((d) => d.startsWith(PREFIXO_LINHA)).map((d) => d.slice(PREFIXO_LINHA.length)); // spec 07
    const [entries, tasks, expenses, billLines] = await Promise.all([
      tx.timeEntry.count({ where: { id: { in: itens.apontamentos }, invoiced: false, task: { projectId, chargeType: "HOURLY" } } }),
      tx.projectTask.count({ where: { id: { in: itens.tarefas }, projectId, chargeType: "FIXED", billed: false } }),
      tx.expenseClaim.count({ where: { id: { in: itens.despesas.filter((d) => !d.startsWith(PREFIXO_LINHA)) }, projectId, ...BILLABLE_EXPENSE } }),
      tx.documentLine.count({ where: { id: { in: linhas }, projectId, ...LINHA_FATURAVEL } }),
    ]);
    if (entries + tasks + expenses + billLines !== n) throw new Error("Algum item escolhido não é deste projeto ou já foi faturado.");
    await markBilled(tx, itens, null);
    return n;
  });
}

/** Copia tarefas ativas, estimativas e equipe num projeto novo em rascunho. */
export async function duplicateProject(id: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const p = await tx.project.findUniqueOrThrow({ where: { id }, include: { tasks: { where: { archived: false } }, members: true, estimates: true } });
    const copy = await tx.project.create({
      data: {
        name: caber(`Cópia de ${p.name}`, LIMITES.nome),
        contactId: p.contactId,
        status: "DRAFT",
        estimate: p.estimate,
        deadline: p.deadline,
        billingMode: p.billingMode,
        fixedPrice: p.fixedPrice,
        members: { create: p.members.map((m) => ({ userId: m.userId })) },
        estimates: { create: p.estimates.map((e) => ({ description: e.description, amount: e.amount })) },
      },
    });
    for (const t of p.tasks) {
      await tx.projectTask.create({ data: { projectId: copy.id, name: t.name, rate: t.rate, estimatedMinutes: t.estimatedMinutes, chargeType: t.chargeType, fixedAmount: t.fixedAmount } });
    }
    return copy.id;
  });
}

/** Exclui projeto vazio. Com horas, despesas ou documentos, a saída é encerrar. */
export async function deleteProject(id: string) {
  const [entries, expenses, documents, lines] = await Promise.all([
    prisma.timeEntry.count({ where: { task: { projectId: id } } }),
    prisma.expenseClaim.count({ where: { projectId: id } }),
    prisma.document.count({ where: { projectId: id } }),
    prisma.documentLine.count({ where: { projectId: id } }),
  ]);
  if (entries + expenses + documents + lines > 0) throw new Error("O projeto tem horas, despesas ou documentos e não pode ser excluído. Encerre-o.");
  await prisma.project.delete({ where: { id } });
}

/** Linhas de contas a pagar do período ainda sem projeto, para vincular. */
export async function billLinesToLink(projectId: string, from: Date, to: Date) {
  return prisma.documentLine.findMany({
    where: { projectId: null, document: { type: "BILL", status: { not: "VOIDED" }, issueDate: { gte: from, lte: to } } },
    include: { document: { include: { contact: true } } },
    orderBy: [{ document: { issueDate: "desc" } }, { position: "asc" }],
  });
}

/** Marca o projeto nas linhas de conta a pagar escolhidas; recusa linha que não seja de conta a pagar ou já vinculada. */
export async function linkBillLines(projectId: string, lineIds: string[]): Promise<number> {
  if (!lineIds.length) throw new Error("Escolha pelo menos uma linha.");
  return prisma.$transaction(async (tx) => {
    const lines = await tx.documentLine.findMany({ where: { id: { in: lineIds } }, include: { document: true } });
    if (lines.length !== lineIds.length || lines.some((l) => l.document.type !== "BILL" || l.document.status === "VOIDED")) throw new Error("Só linhas de contas a pagar podem ser vinculadas ao projeto.");
    if (lines.some((l) => l.projectId && l.projectId !== projectId)) throw new Error("Alguma linha já está em outro projeto.");
    for (const { document, ...antes } of lines) {
      const depois = await tx.documentLine.update({ where: { id: antes.id }, data: { projectId } });
      await registrar(tx, { entity: "DocumentLine", entityId: antes.id, action: "UPDATE", before: antes, after: depois, summary: `Vinculada ao projeto (${document.number})` });
    }
    return lines.length;
  });
}

/** Números do projeto: estimativa, faturado, horas e despesas, a faturar. */
export async function projectStats(id: string) {
  const p = await prisma.project.findUniqueOrThrow({
    where: { id },
    include: { contact: true, tasks: { include: { entries: { include: { user: true }, orderBy: { date: "desc" } } } }, expenses: true, estimates: true },
  });
  const estimatedExpenses = p.estimates.reduce((a, e) => a + e.amount, 0);
  const invoiced = await prisma.documentLine.aggregate({ where: { projectId: id, document: { type: "INVOICE", status: { in: ["AUTHORISED", "PAID"] } } }, _sum: { lineAmount: true } });
  const billExpenses = await prisma.documentLine.aggregate({ where: { projectId: id, document: { type: "BILL", status: { in: ["AUTHORISED", "PAID"] } } }, _sum: { lineAmount: true } });
  // G3: horas por hora repartidas no projeto, como a fatura (o total é minutos × taxa / 60 do projeto, arredondado uma vez)
  const rateio = valoresDosApontamentos(p.tasks.filter((t) => t.chargeType === "HOURLY").flatMap((t) => t.entries.map((e) => ({ ...e, rate: t.rate }))));
  const tasks = p.tasks.map((t) => {
    const minutes = t.entries.reduce((a, e) => a + e.minutes, 0);
    const entries = t.entries.map((e) => ({ ...e, value: rateio.get(e.id) ?? valorDasHoras(e.minutes, t.rate) }));
    const value = t.chargeType === "FIXED" ? t.fixedAmount : t.chargeType === "NON_BILLABLE" ? 0 : entries.reduce((a, e) => a + e.value, 0);
    return { ...t, entries, minutes, value };
  });
  const timeValue = tasks.reduce((a, t) => a + t.value, 0);
  const expenses = p.expenses.filter((e) => ["APPROVED", "PAID"].includes(e.status)).reduce((a, e) => a + e.amount, 0) + (billExpenses._sum.lineAmount ?? 0);
  const toInvoice = aFaturar((await loadProjetoFat(id)).fat);
  const laborCost = custoDasHoras(p.tasks.flatMap((t) => t.entries.map((e) => ({ minutes: e.minutes, costRate: e.user.costRate }))));
  const invoicedTotal = invoiced._sum.lineAmount ?? 0;
  const { lucro: profit, margem: margin } = lucratividade({ faturado: invoicedTotal, despesas: expenses, custoHoras: laborCost });
  return { p, tasks, invoiced: invoicedTotal, timeAndExpenses: timeValue + expenses, expenses, toInvoice, estimatedExpenses, laborCost, profit, margin };
}

export function hm(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

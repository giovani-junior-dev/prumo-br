// Despesas faturáveis repassadas ao cliente [CP18, V02] (spec 07): linhas de conta a pagar marcadas
// como faturáveis e despesas de funcionário faturáveis, ainda não cobradas. O cliente é o da linha
// (ou da despesa) e, sem ele, o do projeto. "Adicionar à fatura" cria ou completa um rascunho e marca
// as origens com a fatura; anular ou excluir a fatura libera de novo (releaseBilled).
import { prisma, type Tx } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { precoComMargem } from "@/lib/contabil/despesas";
import { saveDocument } from "./documentos";
import { expenseRebillAccount } from "./projetos";
import { LINHA_FATURAVEL, markBilled, valorDaLinha } from "./projetos-faturado";
import { LIMITES, caber } from "@/lib/limites";

export type OrigemFaturavel = "LINHA" | "DESPESA";

export interface ItemFaturavel {
  origem: OrigemFaturavel;
  id: string;
  data: Date;
  descricao: string;
  /** fornecedor da conta a pagar ou favorecido da despesa */
  favorecido: string;
  /** documento de origem (número da conta ou da despesa) */
  numero: string;
  href: string;
  valor: number;
  projeto: string | null;
}

export interface GrupoFaturavel {
  contactId: string;
  nome: string;
  itens: ItemFaturavel[];
  total: number;
}

/** Despesa de funcionário faturável ainda não cobrada. */
const DESPESA_FATURAVEL = { billable: true, invoiced: false, status: { in: ["APPROVED", "PAID"] } };


/** Itens faturáveis em aberto, agrupados por cliente; `contactId` filtra um cliente. */
export async function listarFaturaveis(filtro: { contactId?: string; ate?: Date } = {}, tx: Tx = prisma): Promise<GrupoFaturavel[]> {
  const [linhas, despesas] = await Promise.all([
    tx.documentLine.findMany({ where: LINHA_FATURAVEL, include: { document: { include: { contact: true } }, project: true }, orderBy: { document: { issueDate: "asc" } } }),
    tx.expenseClaim.findMany({ where: DESPESA_FATURAVEL, include: { project: true }, orderBy: { date: "asc" } }),
  ]);
  const itens: (ItemFaturavel & { cliente: string | null })[] = [
    ...linhas.map((l) => ({
      origem: "LINHA" as const,
      id: l.id,
      data: l.document.issueDate,
      descricao: l.description,
      favorecido: l.document.contact.name,
      numero: l.document.number,
      href: `/compras/contas/${l.documentId}`,
      valor: valorDaLinha(l, l.document),
      projeto: l.project?.name ?? null,
      cliente: l.billableContactId ?? l.project?.contactId ?? null,
    })),
    ...despesas.map((e) => ({
      origem: "DESPESA" as const,
      id: e.id,
      data: e.date,
      descricao: e.description || e.payee,
      favorecido: e.payee,
      numero: e.number,
      href: `/compras/despesas/${e.id}`,
      valor: e.amount,
      projeto: e.project?.name ?? null,
      cliente: e.contactId ?? e.project?.contactId ?? null,
    })),
  ].filter((i) => i.cliente && (!filtro.contactId || i.cliente === filtro.contactId) && (!filtro.ate || i.data <= filtro.ate));
  const ids = [...new Set(itens.map((i) => i.cliente!))];
  const contatos = new Map((await tx.contact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  return ids
    .map((id) => {
      const doCliente = itens.filter((i) => i.cliente === id).map(({ cliente: _c, ...i }) => i);
      return { contactId: id, nome: contatos.get(id) ?? "Cliente", itens: doCliente, total: doCliente.reduce((s, i) => s + i.valor, 0) };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/** Para os relatórios (spec 11, R23/X20): despesas faturáveis em aberto, com o total. */
export async function despesasFaturaveisEmAberto(filtro: { contactId?: string; ate?: Date } = {}) {
  const grupos = await listarFaturaveis(filtro);
  return { grupos, total: grupos.reduce((s, g) => s + g.total, 0), quantidade: grupos.reduce((s, g) => s + g.itens.length, 0) };
}

/** Quantas despesas faturáveis o cliente tem (aviso do editor de fatura). */
export async function faturaveisDoCliente(contactId: string): Promise<{ quantidade: number; total: number }> {
  const [g] = await listarFaturaveis({ contactId });
  return { quantidade: g?.itens.length ?? 0, total: g?.total ?? 0 };
}

export const REFERENCIA_REPASSE = "Repasse de despesas";

/**
 * Adiciona os itens (`LINHA:<id>` ou `DESPESA:<id>`) à fatura de repasse do cliente: completa o
 * rascunho de repasse que já existe ou cria um, com a margem (%) sobre cada valor, na conta de
 * reembolso de despesas. As origens ficam marcadas com a fatura. Devolve o id da fatura.
 */
export async function adicionarAFatura(contactId: string, refs: string[], margem: number, userName: string): Promise<string> {
  if (!refs.length) throw new Error("Escolha pelo menos uma despesa.");
  return prisma.$transaction(async (tx) => {
    const [grupo] = await listarFaturaveis({ contactId }, tx);
    const disponiveis = new Map((grupo?.itens ?? []).map((i) => [`${i.origem}:${i.id}`, i]));
    const escolhidos = refs.map((r) => disponiveis.get(r));
    if (escolhidos.some((i) => !i)) throw new Error("Alguma despesa escolhida não é deste cliente ou já foi faturada.");
    const conta = await expenseRebillAccount(tx);
    const novas = escolhidos.map((i) => ({
      description: caber(`Despesa repassada: ${i!.descricao}${i!.favorecido && i!.favorecido !== i!.descricao ? ` (${i!.favorecido}, ${i!.numero})` : ` (${i!.numero})`}${margem ? ` + ${String(margem).replace(".", ",")}%` : ""}`, LIMITES.descricao),
      quantity: 1,
      unitPrice: precoComMargem(i!.valor, margem),
      accountId: conta.id,
      taxRateId: conta.taxRateId,
      discountPct: 0,
      repasseOrigem: `${i!.origem}:${i!.id}`,
    }));
    const rascunho = await tx.document.findFirst({ where: { type: "INVOICE", status: "DRAFT", contactId, reference: REFERENCIA_REPASSE }, include: { lines: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "desc" } });
    const hoje = today();
    const contato = await tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const empresa = await tx.company.findFirst();
    const id = await saveDocument(
      {
        id: rascunho?.id ?? null,
        type: "INVOICE",
        contactId,
        issueDate: rascunho?.issueDate ?? hoje,
        dueDate: rascunho?.dueDate ?? addDays(hoje, contato.paymentTerms ?? empresa?.invoiceTerms ?? 15),
        reference: REFERENCIA_REPASSE,
        taxMode: (rascunho?.taxMode as "EXCLUSIVE") ?? "EXCLUSIVE",
        currency: "BRL",
        terms: caber(rascunho?.terms ?? "", LIMITES.observacao),
        lines: [
          ...(rascunho?.lines ?? []).map((l) => ({
            itemId: l.itemId,
            description: caber(l.description, LIMITES.descricao),
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountPct: l.discountPct,
            accountId: l.accountId,
            taxRateId: l.taxRateId,
            projectId: l.projectId,
            costCenter: l.costCenter,
            tracking1Id: l.tracking1Id,
            tracking2Id: l.tracking2Id,
            repasseOrigem: l.repasseOrigem,
          })),
          ...novas,
        ],
      },
      "draft",
      userName,
      tx,
    );
    await markBilled(tx, { apontamentos: [], tarefas: [], despesas: refs.map((r) => (r.startsWith("LINHA:") ? r : r.replace(/^DESPESA:/, ""))) }, id);
    await tx.history.create({ data: { documentId: id, userName, action: "Despesas faturáveis adicionadas", detail: `${refs.length} item(ns)${margem ? `, margem ${String(margem).replace(".", ",")}%` : ""}` } });
    return id;
  });
}

/**
 * Spec 13 [Z9]: contatos do filtro "Cliente" das despesas faturáveis: todo contato com despesa
 * faturável em aberto, marcado ou não como cliente (e mesmo arquivado), em ordem de nome.
 */
export async function clientesComFaturaveis(tx: Tx = prisma): Promise<{ id: string; name: string }[]> {
  return (await listarFaturaveis({}, tx)).map((g) => ({ id: g.contactId, name: g.nome }));
}

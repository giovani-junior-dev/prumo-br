// Regras de aprovação [X07] de contas a pagar, pedidos de compra e despesas. Fica fora de compras.ts
// para que documentos.ts (aprovar) use sem import circular. A regra pura está em contabil/compras.ts.
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/contexto";
import { aprovadorExigido, podeAprovar, totalParaRegra, type RegraAprovacao, type TipoAprovacao } from "@/lib/contabil/compras";
import { lim } from "@/lib/limites";

/** Documento que passa pela regra; moeda e cotação convertem o total para reais (spec 03). */
export type DocParaRegra = { type: string; total: number; currency?: string; exchangeRate?: number };

/** Cotação de cada moeda cadastrada, para converter o total antes de aplicar a regra. */
async function cotacoes(tx: Tx): Promise<Map<string, number>> {
  return new Map((await tx.currency.findMany({ select: { code: true, rate: true } })).map((m) => [m.code, m.rate]));
}

export const TIPOS_APROVACAO: Record<TipoAprovacao, string> = { BILL: "Conta a pagar", PURCHASE_ORDER: "Pedido de compra", EXPENSE: "Despesa" };
const PRECISA: Record<TipoAprovacao, string> = { BILL: "Esta conta a pagar precisa ser aprovada", PURCHASE_ORDER: "Este pedido de compra precisa ser aprovado", EXPENSE: "Esta despesa precisa ser aprovada" };
// Sem importar @/lib/permissoes (puxa o Auth.js): documentos.ts também roda no seed e nos scripts.
const PAPEL: Record<string, string> = { ADMIN: "Administrador", FINANCEIRO: "Financeiro" };

export const regraSchema = z
  .object({
    docType: z.enum(["BILL", "PURCHASE_ORDER", "EXPENSE"], { invalid_type_error: "Escolha o tipo de documento." }),
    minAmount: z.number().int().min(0, "O valor mínimo não pode ser negativo."),
    approverId: z.string().max(...lim("id", "Aprovador")).nullable(),
    approverRole: z.enum(["ADMIN", "FINANCEIRO"]).nullable(),
  })
  .refine((r) => !!r.approverId !== !!r.approverRole, "Escolha um aprovador: uma pessoa ou um papel.");

export function listarRegrasAprovacao(tx: Tx = prisma): Promise<RegraAprovacao[]> {
  return tx.approvalRule.findMany({ orderBy: [{ docType: "asc" }, { minAmount: "asc" }, { position: "asc" }] });
}

export async function salvarRegraAprovacao(input: z.input<typeof regraSchema> & { id?: string | null }) {
  const r = regraSchema.parse(input);
  if (r.approverId) {
    const u = await prisma.user.findUnique({ where: { id: r.approverId } });
    if (!u || !u.active || !["ADMIN", "FINANCEIRO"].includes(u.role)) throw new Error("O aprovador precisa ser um usuário ativo que grava (Administrador ou Financeiro).");
  }
  return prisma.$transaction(async (tx) => {
    const before = input.id ? await tx.approvalRule.findUniqueOrThrow({ where: { id: input.id } }) : null;
    const position = before?.position ?? (await tx.approvalRule.count({ where: { docType: r.docType } }));
    const after = before ? await tx.approvalRule.update({ where: { id: before.id }, data: r }) : await tx.approvalRule.create({ data: { ...r, position } });
    await registrar(tx, { entity: "ApprovalRule", entityId: after.id, action: before ? "UPDATE" : "CREATE", before, after, summary: `Regra de aprovação: ${TIPOS_APROVACAO[r.docType]}` });
    return after;
  });
}

export async function excluirRegraAprovacao(id: string) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.approvalRule.findUniqueOrThrow({ where: { id } });
    await tx.approvalRule.delete({ where: { id } });
    await registrar(tx, { entity: "ApprovalRule", entityId: id, action: "DELETE", before, summary: "Regra de aprovação excluída" });
  });
}

async function nomeDoAprovador(regra: RegraAprovacao, tx: Tx): Promise<string> {
  if (regra.approverId) return (await tx.user.findUnique({ where: { id: regra.approverId } }))?.name ?? "o aprovador da regra";
  return `um usuário ${PAPEL[regra.approverRole ?? ""] ?? regra.approverRole}`;
}

/** Quem deve aprovar o documento (null = qualquer ADMIN ou FINANCEIRO). */
export async function aprovadorDoDocumento(doc: DocParaRegra, tx: Tx = prisma): Promise<{ regra: RegraAprovacao; nome: string } | null> {
  const total = totalParaRegra(doc, doc.currency ? (await cotacoes(tx)).get(doc.currency) : null);
  const regra = aprovadorExigido(await listarRegrasAprovacao(tx), { docType: doc.type, total });
  return regra ? { regra, nome: await nomeDoAprovador(regra, tx) } : null;
}

/**
 * Confere a regra ao aprovar (conta a pagar, pedido, despesa). Fora de uma ação de usuário (seed,
 * rotinas, recorrência), o Sistema aprova sem regra.
 */
export async function exigirAprovador(tx: Tx, doc: DocParaRegra) {
  if (!(doc.type in TIPOS_APROVACAO)) return;
  const u = usuarioAtual();
  if (u.role === "SISTEMA") return;
  const a = await aprovadorDoDocumento(doc, tx);
  if (!podeAprovar(a?.regra ?? null, { id: u.userId, role: u.role })) {
    throw new Error(a ? `${PRECISA[doc.type as TipoAprovacao]} por ${a.nome}.` : "Seu perfil não aprova documentos.");
  }
}

/**
 * Quem está no contexto pode aprovar o documento pela regra? O Sistema (recorrência) só quando
 * nenhuma regra vale para o documento; senão o documento vai para aprovação.
 */
export async function podeAprovarAgora(tx: Tx, doc: DocParaRegra): Promise<boolean> {
  if (!(doc.type in TIPOS_APROVACAO)) return true;
  const a = await aprovadorDoDocumento(doc, tx);
  const u = usuarioAtual();
  if (u.role === "SISTEMA") return !a;
  return podeAprovar(a?.regra ?? null, { id: u.userId, role: u.role });
}

/** Quantos documentos e despesas aguardam aprovação de uma regra que aponta para o usuário (sino). */
export async function aguardandoMinhaAprovacao(u: { id: string; role: string }): Promise<number> {
  const regras = await listarRegrasAprovacao();
  if (!regras.length) return 0;
  const [docs, despesas, taxas] = await Promise.all([
    prisma.document.findMany({ where: { type: { in: ["BILL", "PURCHASE_ORDER"] }, status: "SUBMITTED" }, select: { type: true, total: true, currency: true, exchangeRate: true } }),
    prisma.expenseClaim.findMany({ where: { status: "SUBMITTED" }, select: { amount: true } }),
    cotacoes(prisma),
  ]);
  const itens = [...docs.map((d) => ({ docType: d.type, total: totalParaRegra(d, taxas.get(d.currency)) })), ...despesas.map((e) => ({ docType: "EXPENSE", total: e.amount }))];
  return itens.filter((i) => {
    const r = aprovadorExigido(regras, i);
    return r && podeAprovar(r, u);
  }).length;
}

/** Nome de quem aprova cada documento pela regra (só os que têm regra), para a lista. */
export async function nomesDosAprovadores(docs: (DocParaRegra & { id: string })[]): Promise<Map<string, string>> {
  const regras = await listarRegrasAprovacao();
  const out = new Map<string, string>();
  if (!regras.length) return out;
  const taxas = await cotacoes(prisma);
  const cache = new Map<string, string>();
  for (const d of docs) {
    const r = aprovadorExigido(regras, { docType: d.type, total: totalParaRegra(d, d.currency ? taxas.get(d.currency) : null) });
    if (!r) continue;
    if (!cache.has(r.id)) cache.set(r.id, await nomeDoAprovador(r, prisma));
    out.set(d.id, cache.get(r.id)!);
  }
  return out;
}

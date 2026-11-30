// Link público do documento [V22]: /p/<token>, sem login. Token de 32 bytes aleatórios em base64url;
// um link ativo por documento; revogar invalida o token (o próximo link sai com outro).
// Spec seguranca-dados: o banco guarda só o hash do token (dev-1 cifra o token e preenche tokenHash);
// o link vale para fatura, nota de crédito e orçamento já emitidos e vence (expiresAt ou 90 dias
// depois do último pagamento de fatura paga).
import { randomBytes } from "node:crypto";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { hashToken } from "@/lib/tokens";

export const novoToken = () => randomBytes(32).toString("base64url");

/** Tipos de documento que podem ter link público. */
export const TIPOS_COM_LINK = ["INVOICE", "CREDIT_NOTE", "QUOTE"] as const;
export const VALIDADE_LINK_DIAS = 90;

const DIA = 86_400_000;
const MSG_LINK = "Link público só para fatura, nota de crédito ou orçamento já emitidos.";

/** Endereço público a partir da URL base do sistema. */
export const urlPublica = (token: string, base: string) => `${base.replace(/\/$/, "")}/p/${token}`;

/** URL base do sistema para os links que saem por e-mail (enderecoDoSistema: nunca a da requisição). */
export const urlBase = async () => enderecoDoSistema();

const podeTerLink = (doc: { type: string; status: string }) => (TIPOS_COM_LINK as readonly string[]).includes(doc.type) && doc.status !== "DRAFT" && doc.status !== "VOIDED";

/** Cria o token do link novo (o tokenHash e expiresAt ficam na própria linha). */
const criarShare = (tx: Tx, documentId: string) =>
  tx.documentShare.create({ data: { documentId, token: novoToken(), expiresAt: new Date(Date.now() + VALIDADE_LINK_DIAS * DIA) } });

/** Link ativo do documento; cria um se não houver. Só para os tipos e status do Contrato. */
export async function linkDoDocumento(documentId: string, tx: Tx = prisma) {
  const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId }, select: { id: true, type: true, status: true } });
  if (!podeTerLink(doc)) throw new Error(MSG_LINK);
  const ativo = await tx.documentShare.findFirst({ where: { documentId, revokedAt: null }, orderBy: { createdAt: "desc" } });
  if (ativo) return ativo;
  const s = await criarShare(tx, documentId);
  await registrar(tx, { entity: "Document", entityId: documentId, action: "UPDATE", summary: "Link público criado" });
  return s;
}

/** Revoga o link ativo: o endereço passa a dar 404. */
export async function revogarLink(documentId: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const r = await tx.documentShare.updateMany({ where: { documentId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new Error("Este documento não tem link público ativo.");
    await tx.history.create({ data: { documentId, userName, action: "Link público revogado" } });
    await registrar(tx, { entity: "Document", entityId: documentId, action: "UPDATE", summary: "Link público revogado" });
  });
}

/** Revoga o link ativo e cria outro, com nova validade de 90 dias (o endereço antigo deixa de abrir). */
export async function renovarLink(documentId: string, userName: string) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.documentShare.updateMany({ where: { documentId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new Error("Este documento não tem link público ativo.");
    const s = await criarShare(tx, documentId);
    await tx.history.create({ data: { documentId, userName, action: "Link público renovado" } });
    await registrar(tx, { entity: "Document", entityId: documentId, action: "UPDATE", summary: "Link público renovado" });
    return s;
  });
}

/**
 * Vencido: expiresAt já passou; ou (links antigos, sem expiresAt) documento PAID com o último
 * pagamento há mais de 90 dias. Função pura.
 */
export function linkVencido(share: { expiresAt: Date | null }, doc: { status: string }, ultimoPagamento: Date | null, agora: Date = new Date()): boolean {
  if (share.expiresAt) return share.expiresAt.getTime() < agora.getTime();
  if (doc.status !== "PAID" || !ultimoPagamento) return false;
  return agora.getTime() - ultimoPagamento.getTime() > VALIDADE_LINK_DIAS * DIA;
}

const mesmoDia = (a: Date, b: Date) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

/**
 * Abre o documento pelo token (página pública). Conta a visualização e grava no histórico
 * "Visualizada pelo cliente" uma vez por dia. Link revogado, documento anulado ou vencido: null.
 * `contar: false` só lê (PDF público).
 */
export async function abrirLink(token: string, opts: { contar?: boolean; agora?: Date } = {}) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  // tokenHash é índice, não unique (spec seguranca-dados): findFirst em vez de findUnique.
  const share = await prisma.documentShare.findFirst({ where: { tokenHash: hashToken(token) } });
  if (!share || share.revokedAt) return null;
  const doc = await prisma.document.findUniqueOrThrow({
    where: { id: share.documentId },
    include: { contact: true, lines: { orderBy: { position: "asc" }, include: { taxRate: { include: { components: true } } } } },
  });
  if (doc.status === "VOIDED") return null;
  const ultimoPagamento = (await prisma.payment.findFirst({ where: { documentId: doc.id }, orderBy: { date: "desc" }, select: { date: true } }))?.date ?? null;
  if (linkVencido(share, doc, ultimoPagamento, opts.agora ?? new Date())) return null;
  if (opts.contar !== false) {
    const agora = opts.agora ?? new Date();
    await prisma.$transaction(async (tx) => {
      await tx.documentShare.update({ where: { id: share.id }, data: { views: { increment: 1 }, lastViewedAt: agora } });
      if (!share.lastViewedAt || !mesmoDia(share.lastViewedAt, agora)) await tx.history.create({ data: { documentId: doc.id, userName: "Cliente", action: "Visualizada pelo cliente" } });
    });
  }
  return { share, doc };
}

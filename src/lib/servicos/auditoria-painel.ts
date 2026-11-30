// Painel de auditoria e relatório de histórico (spec 08, C27, C28, X29).
// Lê AuditLog (spec 02) e o History dos documentos; nada é gravado aqui.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { diff, type Diferenca } from "@/lib/contabil/diff";
import { DOC_META } from "./documentos";

export interface FiltroAuditoria {
  de?: Date | null;
  ate?: Date | null;
  /** Nome do usuário (AuditLog e History guardam o nome). */
  usuario?: string;
  /** Tipo de registro (AuditLog.entity). */
  tipo?: string;
  /** Ação do AuditLog, ou HISTORICO para só as notas e eventos do histórico dos documentos. */
  acao?: string;
}

/** Período inclusivo: datas de filtro são dias (meio-dia UTC); vale o dia inteiro. */
function periodo(f: FiltroAuditoria) {
  const de = f.de ? new Date(Date.UTC(f.de.getUTCFullYear(), f.de.getUTCMonth(), f.de.getUTCDate())) : undefined;
  const ate = f.ate ? new Date(Date.UTC(f.ate.getUTCFullYear(), f.ate.getUTCMonth(), f.ate.getUTCDate(), 23, 59, 59, 999)) : undefined;
  return de || ate ? { ...(de ? { gte: de } : {}), ...(ate ? { lte: ate } : {}) } : undefined;
}

function whereAuditoria(f: FiltroAuditoria): Prisma.AuditLogWhereInput {
  return { at: periodo(f), userName: f.usuario || undefined, entity: f.tipo || undefined, action: f.acao || undefined };
}

export const ROTULO_ACAO: Record<string, string> = {
  CREATE: "Criado",
  UPDATE: "Alterado",
  DELETE: "Excluído",
  VOID: "Anulado",
  STATUS: "Status alterado",
  RECONCILE: "Conciliado",
  UNRECONCILE: "Conciliação desfeita",
  ARCHIVE: "Arquivado",
  RECLASSIFY: "Reclassificado",
  TEST: "Testado",
  HISTORICO: "Histórico do documento",
  LOGIN: "Login",
  LOGIN_FALHA: "Login recusado",
};

export const ROTULO_REGISTRO: Record<string, string> = {
  Document: "Documento",
  Payment: "Pagamento",
  Journal: "Lançamento",
  JournalLine: "Linha de lançamento",
  StatementLine: "Linha do extrato",
  BankAccount: "Conta bancária",
  BankRule: "Regra bancária",
  Account: "Conta contábil",
  Contact: "Contato",
  Item: "Produto",
  Attachment: "Arquivo",
  ExpenseClaim: "Despesa",
  RecurringJournal: "Lançamento recorrente",
  Email: "E-mail",
};

/** Cartões, gráfico por dia e últimas ações. */
export async function painelAuditoria(f: FiltroAuditoria) {
  const where = whereAuditoria(f);
  const [porAcao, porUsuario, datas, ultimas, usuarios] = await Promise.all([
    prisma.auditLog.groupBy({ by: ["action"], where, _count: { _all: true }, orderBy: { action: "asc" } }),
    prisma.auditLog.groupBy({ by: ["userName"], where, _count: { _all: true }, orderBy: { userName: "asc" } }),
    prisma.auditLog.findMany({ where, select: { at: true } }),
    prisma.auditLog.findMany({ where, orderBy: [{ at: "desc" }, { id: "desc" }], take: 50 }),
    prisma.auditLog.findMany({ distinct: ["userName"], select: { userName: true }, orderBy: { userName: "asc" } }),
  ]);
  const dias = new Map<string, number>();
  for (const d of datas) {
    const k = d.at.toISOString().slice(0, 10);
    dias.set(k, (dias.get(k) ?? 0) + 1);
  }
  return {
    total: datas.length,
    porAcao: porAcao.map((a) => ({ action: a.action, n: a._count._all })),
    porUsuario: porUsuario.map((u) => ({ userName: u.userName, n: u._count._all })),
    porDia: [...dias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dia, n]) => ({ dia, n })),
    ultimas,
    usuarios: usuarios.map((u) => u.userName),
  };
}

export interface LinhaHistorico {
  id: string;
  origem: "AUDIT" | "HISTORY";
  at: Date;
  userName: string;
  entity: string;
  entityId: string;
  acao: string;
  resumo: string;
  diferenca: Diferenca;
}

const ler = (s: string | null) => (s ? (JSON.parse(s) as Record<string, unknown>) : null);

/** Campos sensíveis do User que só o ADMIN vê na auditoria (spec 14, Campos restritos). */
export const CAMPOS_RESTRITOS = ["costRate", "sessionVersion", "passwordHash"];

/** AuditLog + History dos documentos, do mais novo para o mais antigo (até `limite` linhas).
 *  Sem `opts.admin`, a diferença de registros de User perde os campos restritos (senha, sessão, custo/hora). */
export async function historico(f: FiltroAuditoria, limite = 1000, opts: { admin: boolean }): Promise<LinhaHistorico[]> {
  const soHistorico = f.acao === "HISTORICO";
  const incluiHistorico = (!f.acao || soHistorico) && (!f.tipo || f.tipo === "Document");
  const [logs, hist] = await Promise.all([
    soHistorico ? Promise.resolve([]) : prisma.auditLog.findMany({ where: whereAuditoria(f), orderBy: [{ at: "desc" }, { id: "desc" }], take: limite }),
    incluiHistorico ? prisma.history.findMany({ where: { at: periodo(f), userName: f.usuario || undefined }, orderBy: [{ at: "desc" }, { id: "desc" }], take: limite }) : Promise.resolve([]),
  ]);
  const linhas: LinhaHistorico[] = [
    ...logs.map((l) => ({ id: l.id, origem: "AUDIT" as const, at: l.at, userName: l.userName, entity: l.entity, entityId: l.entityId, acao: l.action, resumo: l.summary, diferenca: limpaDiferenca(l.entity, diff(ler(l.before), ler(l.after)), opts.admin) })),
    ...hist.map((h) => ({ id: h.id, origem: "HISTORY" as const, at: h.at, userName: h.userName, entity: "Document", entityId: h.documentId, acao: h.action, resumo: h.detail, diferenca: {} })),
  ];
  return linhas.sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id)).slice(0, limite);
}

/** Remove os campos restritos da diferença de User para quem não é admin. */
function limpaDiferenca(entity: string, d: Diferenca, admin: boolean): Diferenca {
  if (admin || entity !== "User") return d;
  const saida: Diferenca = {};
  for (const [k, v] of Object.entries(d)) {
    if (!CAMPOS_RESTRITOS.includes(k)) saida[k] = v;
  }
  return saida;
}

/** Endereço do registro na tela, quando ele tem uma. */
export function linkRegistro(entity: string, entityId: string, ctx: { tipoDocumento?: Map<string, string>; lancamentoDaLinha?: Map<string, string> } = {}): string | null {
  switch (entity) {
    case "Document": {
      const t = ctx.tipoDocumento?.get(entityId);
      return t ? `${DOC_META[t as keyof typeof DOC_META]?.base ?? "/vendas/faturas"}/${entityId}` : null;
    }
    case "Journal":
      return `/contabilidade/lancamentos/${entityId}`;
    case "JournalLine": {
      const j = ctx.lancamentoDaLinha?.get(entityId);
      return j ? `/contabilidade/lancamentos/${j}` : null;
    }
    case "BankAccount":
      return `/contabilidade/bancos/${entityId}/transacoes`;
    case "BankRule":
      return `/contabilidade/bancos/regras/${entityId}`;
    case "Account":
      return `/relatorios/razao?conta=${entityId}`;
    case "Contact":
      return `/contatos/${entityId}`;
    case "Item":
      return `/vendas/produtos/${entityId}`;
    default:
      return null;
  }
}

/** Tipos dos documentos e lançamento atual das linhas reclassificadas, para montar os links. */
export async function contextoLinks(linhas: { entity: string; entityId: string; diferenca: Diferenca }[]) {
  const docs = [...new Set(linhas.filter((l) => l.entity === "Document").map((l) => l.entityId))];
  const tipos = docs.length ? await prisma.document.findMany({ where: { id: { in: docs } }, select: { id: true, type: true } }) : [];
  const lancamentoDaLinha = new Map<string, string>();
  for (const l of linhas) {
    if (l.entity !== "JournalLine") continue;
    const j = l.diferenca.journalId?.depois ?? l.diferenca.journalId?.antes;
    if (typeof j === "string") lancamentoDaLinha.set(l.entityId, j);
  }
  return { tipoDocumento: new Map(tipos.map((d) => [d.id, d.type])), lancamentoDaLinha };
}

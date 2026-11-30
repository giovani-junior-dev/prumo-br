// Auditoria: grava quem fez, o que mudou e a versão anterior de cada registro relevante.
// O usuário vem do contexto (src/lib/contexto.ts); fora de uma action fica "Sistema".
// History dos documentos continua sendo a linha do tempo visível; AuditLog guarda as versões.
import type { Tx } from "@/lib/db";
import { usuarioAtual } from "@/lib/contexto";
import { diff, normalizar } from "@/lib/contabil/diff";
import { dispararEventos } from "@/lib/webhooks";
import { CAMPOS_CIFRADOS, mascarar } from "@/lib/cofre";

export type AcaoAuditoria = "CREATE" | "UPDATE" | "DELETE" | "VOID" | "STATUS" | "RECONCILE" | "UNRECONCILE" | "ARCHIVE" | "RECLASSIFY" | "TEST" | "LOGIN" | "LOGIN_FALHA";

export interface Registro {
  entity: string;
  entityId: string;
  action: AcaoAuditoria;
  before?: object | null;
  after?: object | null;
  summary?: string;
}

const VERBO: Record<AcaoAuditoria, string> = {
  CREATE: "Criado",
  UPDATE: "Alterado",
  DELETE: "Excluído",
  VOID: "Anulado",
  STATUS: "Status alterado",
  RECONCILE: "Conciliado",
  UNRECONCILE: "Conciliação desfeita",
  ARCHIVE: "Arquivado",
  RECLASSIFY: "Reclassificado", // spec 08
  TEST: "Testado", // spec 13: Testar envio de e-mail
  LOGIN: "Login",
  LOGIN_FALHA: "Login recusado",
};

const json = (v: object | null | undefined, entity?: string) => {
  if (!v) return null;
  const bruto = JSON.stringify(normalizar(v));
  const campos = entity ? (CAMPOS_CIFRADOS as Record<string, readonly string[]>)[entity] : undefined;
  if (!campos) return bruto;
  const obj = JSON.parse(bruto) as Record<string, unknown>;
  for (const campo of campos) if (typeof obj[campo] === "string") obj[campo] = mascarar(obj[campo] as string);
  return JSON.stringify(obj);
};

/** Grava uma linha de auditoria na mesma transação da alteração. */
export async function registrar(tx: Tx, r: Registro) {
  const u = usuarioAtual();
  const campos = r.action === "UPDATE" || r.action === "STATUS" ? Object.keys(diff(r.before as Record<string, unknown>, r.after as Record<string, unknown>)) : [];
  const summary = r.summary ?? (campos.length ? `${VERBO[r.action]}: ${campos.join(", ")}` : VERBO[r.action]);
  const linha = await tx.auditLog.create({
    data: { userId: u.userId, userName: u.userName, entity: r.entity, entityId: r.entityId, action: r.action, summary, before: json(r.before, r.entity), after: json(r.after, r.entity) },
  });
  await dispararEventos(tx, r); // spec 03: webhooks dos eventos (documento aprovado, pago, anulado...)
  return linha;
}

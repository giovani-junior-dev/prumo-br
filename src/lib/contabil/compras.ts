// Regras puras de compras (spec 07): avisos de conta duplicada ou fora do padrão [X12] e
// aprovador exigido pelas regras de aprovação [X07].
import { diffDays, formatDate } from "./datas";
import { formatBRL } from "./dinheiro";
import { cotacaoDoDocumento, emReais, MOEDA_BASE } from "./cambio";

export interface ContaParaAviso {
  id?: string | null;
  contactId: string;
  reference: string;
  total: number;
  issueDate: Date;
}

export interface ContaDoHistorico extends ContaParaAviso {
  id: string;
  number: string;
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Dias de folga para "mesmo total do mesmo fornecedor". */
export const JANELA_MESMO_TOTAL = 7;
/** Quantas contas recentes entram na média e quantas vezes a média dispara o aviso. */
export const CONTAS_NA_MEDIA = 6;
export const VEZES_A_MEDIA = 3;

/**
 * Avisos ao salvar uma conta a pagar: mesma referência do mesmo fornecedor; mesmo total do mesmo
 * fornecedor em até 7 dias; total acima de 3× a média das últimas 6 contas do fornecedor.
 * `historico` são as outras contas (não anuladas); a própria conta, na edição, fica de fora pelo id.
 */
export function avisosConta(nova: ContaParaAviso, historico: ContaDoHistorico[]): string[] {
  const doFornecedor = historico.filter((h) => h.contactId === nova.contactId && h.id !== nova.id);
  const avisos: string[] = [];
  const ref = norm(nova.reference);
  const mesmaRef = ref ? doFornecedor.find((h) => norm(h.reference) === ref) : undefined;
  if (mesmaRef) avisos.push(`Já existe a conta ${mesmaRef.number} deste fornecedor com a referência ${mesmaRef.reference.trim()}.`);
  const mesmoTotal = doFornecedor.find((h) => h.total === nova.total && Math.abs(diffDays(h.issueDate, nova.issueDate)) <= JANELA_MESMO_TOTAL);
  if (mesmoTotal) avisos.push(`A conta ${mesmoTotal.number} deste fornecedor tem o mesmo total (${formatBRL(nova.total)}) em ${formatDate(mesmoTotal.issueDate)}.`);
  const recentes = [...doFornecedor].sort((a, b) => b.issueDate.getTime() - a.issueDate.getTime()).slice(0, CONTAS_NA_MEDIA);
  if (recentes.length) {
    const media = Math.round(recentes.reduce((s, h) => s + h.total, 0) / recentes.length);
    if (media > 0 && nova.total > VEZES_A_MEDIA * media)
      avisos.push(`O total (${formatBRL(nova.total)}) passa de ${VEZES_A_MEDIA} vezes a média das últimas ${recentes.length} contas deste fornecedor (${formatBRL(media)}).`);
  }
  return avisos;
}

// ---------- Regras de aprovação [X07] ----------

export type TipoAprovacao = "BILL" | "PURCHASE_ORDER" | "EXPENSE";

export interface RegraAprovacao {
  id: string;
  docType: string;
  /** centavos: a regra vale a partir deste total */
  minAmount: number;
  approverId: string | null;
  approverRole: string | null;
  position: number;
}

/**
 * Regra que decide quem aprova: a de maior valor mínimo que o total alcança (empate: menor posição).
 * Sem regra (null), qualquer ADMIN ou FINANCEIRO aprova.
 */
export function aprovadorExigido(regras: RegraAprovacao[], doc: { docType: string; total: number }): RegraAprovacao | null {
  const valem = regras.filter((r) => r.docType === doc.docType && doc.total >= r.minAmount);
  if (!valem.length) return null;
  return valem.sort((a, b) => b.minAmount - a.minAmount || a.position - b.position)[0];
}

/**
 * Total em reais que a regra compara com o valor mínimo: documento em moeda estrangeira pela cotação
 * gravada (a da aprovação, spec 03) ou, antes dela, pela cotação da moeda.
 */
export function totalParaRegra(doc: { total: number; currency?: string; exchangeRate?: number }, taxaDaMoeda?: number | null): number {
  if (!doc.currency || doc.currency === MOEDA_BASE) return doc.total;
  return emReais(doc.total, cotacaoDoDocumento(doc.currency, doc.exchangeRate && doc.exchangeRate !== 1 ? doc.exchangeRate : null, taxaDaMoeda));
}

/** Quem pode aprovar: o aprovador da regra (pessoa ou papel; ADMIN vale para regra de FINANCEIRO); sem regra, ADMIN ou FINANCEIRO. */
export function podeAprovar(regra: RegraAprovacao | null, u: { id: string | null; role: string }): boolean {
  if (!regra) return u.role === "ADMIN" || u.role === "FINANCEIRO";
  if (regra.approverId) return u.id === regra.approverId;
  if (regra.approverRole === "FINANCEIRO") return u.role === "FINANCEIRO" || u.role === "ADMIN";
  return !!regra.approverRole && u.role === regra.approverRole;
}

/** Situação do pagamento em lote [X06]. */
export const STATUS_LOTE: Record<string, { rotulo: string; tom: "info" | "success" | "neutral" }> = {
  OPEN: { rotulo: "Em aberto", tom: "info" },
  SENT: { rotulo: "Enviado ao banco", tom: "success" },
  VOIDED: { rotulo: "Anulado", tom: "neutral" },
};

/** Situação do pagamento no retorno do banco (spec 13). */
export const STATUS_RETORNO: Record<string, { rotulo: string; tom: "info" | "success" | "neutral" | "danger" }> = {
  CONFIRMED: { rotulo: "Confirmado", tom: "success" },
  PENDING: { rotulo: "Agendado", tom: "info" },
  REJECTED: { rotulo: "Rejeitado", tom: "danger" },
};

/**
 * Spec 13 (B5): o crédito de ICMS, PIS, COFINS e IPI (empresa industrial, S9) da NF-e vai para a conta 1.1.20 (Impostos a recuperar,
 * TAX_RECOVERABLE), a mesma das alíquotas das contas a pagar. Cada imposto é identificado por uma alíquota
 * técnica de compra (componente único, taxa 0: nunca calcula imposto), que separa ICMS, PIS, COFINS e IPI no
 * relatório de impostos.
 */
export const ALIQUOTAS_DE_CREDITO: Record<"ICMS" | "PIS" | "COFINS" | "IPI", { systemKey: string; nome: string; componente: string }> = {
  ICMS: { systemKey: "CREDITO_NFE_ICMS", nome: "ICMS a recuperar (crédito da NF-e)", componente: "ICMS a recuperar" },
  PIS: { systemKey: "CREDITO_NFE_PIS", nome: "PIS a recuperar (crédito da NF-e)", componente: "PIS a recuperar" },
  COFINS: { systemKey: "CREDITO_NFE_COFINS", nome: "COFINS a recuperar (crédito da NF-e)", componente: "COFINS a recuperar" },
  IPI: { systemKey: "CREDITO_NFE_IPI", nome: "IPI a recuperar (crédito da NF-e)", componente: "IPI a recuperar" },
};

/**
 * B7: o banco aceitou (agendou) ou confirmou algum pagamento do lote, pela situação mais recente de cada um
 * nos retornos (itens em ordem de gravação). Rejeitado depois de agendado não conta.
 */
export function bancoAceitouLote(itens: { seuNumero: string; status: string }[]): boolean {
  const ultima = new Map(itens.map((i) => [i.seuNumero, i.status]));
  return [...ultima.values()].some((s) => s === "CONFIRMED" || s === "PENDING");
}

import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import type { Document, DocumentLine } from "@prisma/client";
import { computeTotals, type TaxMode, type TaxRateInput } from "@/lib/contabil/totais";
import { applyPayment, canTransition, revertPayment, type DocType } from "@/lib/contabil/status";
import { postDocument, postPayment, type PostingLine } from "@/lib/contabil/razao";
import { registrar } from "@/lib/auditoria";
import { ACOES_RECORRENCIA, ehFrequencia, proximaData } from "@/lib/contabil/recorrencia";
import { aplicarSinais } from "./sinal";
import { createJournal, nextNumber, systemAccounts, voidJournals } from "./razao";
import { alocacaoEmMoeda, converterDocumento, COTACAO_MAXIMA, ERRO_COTACAO, MOEDA_BASE } from "@/lib/contabil/cambio";
import { contaVariacaoCambial, cotacaoNaAprovacao, linhasPagamentoEmMoeda } from "./cambio";
import { lerOrigens, liberarRepassesRemovidos, PREFIXO_DESPESA, PREFIXO_LINHA, releaseBilled } from "./projetos-faturado";
import { LIMITES, lim } from "@/lib/limites";
import { registrarMovimento, type OrigemMovimento } from "./estoque"; // spec 06
import { today } from "@/lib/contabil/datas"; // spec 06
import { exigirAprovador } from "./aprovacao"; // spec 07
import { anularCreditoDoPagamento, criarCredito } from "./creditos"; // spec 07
import { soltarExtratoDoLancamento } from "./extrato"; // spec 07
import { excedenteDoPagamento } from "@/lib/contabil/creditos"; // spec 07
import { cancelarBoletoDaFatura, estornarLiquidacaoDoBoleto } from "./boletos-fatura"; // spec 13

export const DOC_META: Record<DocType, { label: string; plural: string; seq: string; base: string; isSale: boolean; posts: boolean }> = {
  INVOICE: { label: "Fatura", plural: "Faturas", seq: "INVOICE", base: "/vendas/faturas", isSale: true, posts: true },
  CREDIT_NOTE: { label: "Nota de crédito", plural: "Notas de crédito", seq: "CREDIT_NOTE", base: "/vendas/faturas", isSale: true, posts: true },
  QUOTE: { label: "Orçamento", plural: "Orçamentos", seq: "QUOTE", base: "/vendas/orcamentos", isSale: true, posts: false },
  PURCHASE_ORDER: { label: "Pedido de compra", plural: "Pedidos de compra", seq: "PURCHASE_ORDER", base: "/compras/pedidos", isSale: false, posts: false },
  BILL: { label: "Conta a pagar", plural: "Contas a pagar", seq: "BILL", base: "/compras/contas", isSale: false, posts: true },
};

export function docHref(doc: { id: string; type: string }): string {
  return `${DOC_META[doc.type as DocType]?.base ?? "/vendas/faturas"}/${doc.id}`;
}

export async function loadTaxRates(tx: Tx = prisma): Promise<TaxRateInput[]> {
  const rates = await tx.taxRate.findMany({ include: { components: true } });
  return rates.map((r) => ({ id: r.id, name: r.name, components: r.components.map((c) => ({ name: c.name, rate: c.rate })) }));
}

/** Spec 14 (F8): número de linhas de um documento, no editor e na API. */
export const MAIS_LINHAS = `Linhas: no máximo ${LIMITES.linhasDocumento} por documento.`;

export const lineSchema = z.object({
  itemId: z.string().max(...lim("id", "Item")).optional().nullable(),
  description: z.string().trim().max(...lim("descricao", "Descrição da linha")).min(1, "Toda linha precisa de descrição."),
  quantity: z.number().positive("Quantidade deve ser maior que zero."),
  unitPrice: z.number().int(), // spec 05: negativo só na linha de abatimento de sinal (conferido em montarLinhas)
  discountPct: z.number().min(0).max(100).default(0),
  accountId: z.string().max(...lim("id", "Conta")).optional().nullable(),
  taxRateId: z.string().max(...lim("id", "Alíquota")).optional().nullable(),
  projectId: z.string().max(...lim("id", "Projeto")).optional().nullable(),
  costCenter: z.string().max(...lim("referencia", "Centro de custo")).default(""),
  tracking1Id: z.string().max(...lim("id", "Rastreio 1")).optional().nullable(),
  tracking2Id: z.string().max(...lim("id", "Rastreio 2")).optional().nullable(),
  billable: z.boolean().default(false), // spec 07 [CP18]: linha de conta a pagar a repassar ao cliente
  billableContactId: z.string().max(...lim("id", "Contato")).optional().nullable(), // spec 07
  repasseOrigem: z.string().max(...lim("lista", "Origem do repasse")).default(""), // spec 07: origem da linha da fatura de repasse (LINHA:<id> | DESPESA:<id>)
});

export const documentSchema = z.object({
  id: z.string().max(...lim("id", "Identificador")).optional().nullable(),
  number: z.string().trim().max(...lim("referencia", "Número")).optional().nullable(), // spec 05: número informado (importação); sem ele, a sequência
  type: z.enum(["INVOICE", "CREDIT_NOTE", "QUOTE", "PURCHASE_ORDER", "BILL"]),
  contactId: z.string({ required_error: "Escolha o contato." }).max(...lim("id", "Contato")).min(1, "Escolha o contato."),
  issueDate: z.date({ required_error: "Informe a data de emissão.", invalid_type_error: "Data de emissão inválida." }),
  dueDate: z.date().nullable(),
  reference: z.string().max(...lim("referencia", "Referência")).default(""),
  taxMode: z.enum(["EXCLUSIVE", "INCLUSIVE", "NONE"]),
  currency: z.string().max(...lim("codigo", "Moeda")).default("BRL"),
  exchangeRate: z.number().positive(ERRO_COTACAO).max(COTACAO_MAXIMA, ERRO_COTACAO).nullable().optional(), // spec 03: vazio = cotação da moeda na aprovação
  title: z.string().max(...lim("assunto", "Título")).default(""),
  terms: z.string().max(...lim("observacao", "Termos")).default(""),
  recurring: z.boolean().default(false),
  frequency: z.string().max(...lim("codigo", "Frequência")).nullable().default(null),
  // spec 05: recorrência que gera [V10]
  nextRunDate: z.date().nullable().optional(),
  endDate: z.date().nullable().optional(),
  recurringAction: z.enum(ACOES_RECORRENCIA).default("DRAFT"),
  recurringPaused: z.boolean().default(false),
  dueDays: z.number().int().min(0).max(365).nullable().optional(),
  themeId: z.string().max(...lim("id", "Tema")).nullable().optional(), // spec 05: tema [V17]
  projectId: z.string().max(...lim("id", "Projeto")).nullable().default(null),
  sourceId: z.string().max(...lim("id", "Origem")).nullable().optional(), // spec 05: orçamento de origem (ex.: fatura recorrente criada do orçamento)
  lines: z.array(lineSchema).min(1, "Inclua pelo menos uma linha.").max(LIMITES.linhasDocumento, MAIS_LINHAS),
});
export type DocumentInput = z.input<typeof documentSchema>;

export type Intent = "draft" | "submit" | "approve" | "approve_send" | "send";

const EDITABLE: Record<string, string[]> = {
  INVOICE: ["DRAFT", "SUBMITTED"],
  CREDIT_NOTE: ["DRAFT", "SUBMITTED"],
  BILL: ["DRAFT", "SUBMITTED"],
  QUOTE: ["DRAFT", "SENT"],
  PURCHASE_ORDER: ["DRAFT", "SUBMITTED"],
};

export function isEditable(type: string, status: string) {
  return EDITABLE[type]?.includes(status) ?? false;
}

/** Documento com as linhas, sem ids das linhas (que mudam a cada gravação), para a auditoria. */
export async function fotoDocumento(tx: Tx, id: string) {
  const d = await tx.document.findUnique({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!d) return null;
  const { lines, ...rest } = d;
  return { ...rest, lines: lines.map(({ id: _id, documentId: _doc, ...l }) => l) };
}

async function defaultAccount(tx: Tx, isSale: boolean) {
  const code = isSale ? "4.1.01" : "6.1.99";
  return (await tx.account.findUnique({ where: { code } }))?.id ?? null;
}

/** Contas em que a linha de abatimento de sinal (preço negativo) é aceita. */
export const CONTAS_DE_SINAL = ["DEPOSITS", "SUPPLIER_DEPOSITS"];

/** Linhas gravadas e totais do documento: conta padrão onde falta, imposto calculado por linha. */
export async function montarLinhas(tx: Tx, data: z.output<typeof documentSchema>) {
  const meta = DOC_META[data.type];
  const rates = await loadTaxRates(tx);
  const fallbackAccount = await defaultAccount(tx, meta.isSale);
  const lines = data.lines.map((l) => ({ ...l, accountId: l.accountId || fallbackAccount }));
  // spec 05: preço negativo só na linha de abatimento de sinal (conta de adiantamentos).
  const negativas = lines.filter((l) => l.unitPrice < 0);
  if (negativas.length) {
    const contasSinal = (await tx.account.findMany({ where: { systemKey: { in: CONTAS_DE_SINAL } }, select: { id: true } })).map((a) => a.id);
    if (negativas.some((l) => !l.accountId || !contasSinal.includes(l.accountId))) throw new Error("Preço negativo só em linha de abatimento de sinal.");
  }
  const totals = computeTotals(lines, data.taxMode as TaxMode, rates);
  if (totals.total < 0) throw new Error("O total do documento não pode ficar negativo.");
  const lineRows = lines.map((l, i) => ({
    position: i,
    itemId: l.itemId || null,
    description: l.description,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    discountPct: l.discountPct,
    accountId: l.accountId || null,
    taxRateId: data.taxMode === "NONE" ? null : l.taxRateId || null,
    taxAmount: totals.lines[i].taxAmount,
    lineAmount: totals.lines[i].lineAmount,
    projectId: l.projectId || data.projectId || null,
    costCenter: l.costCenter,
    tracking1Id: l.tracking1Id || null,
    tracking2Id: l.tracking2Id || null,
    // spec 07: só conta a pagar tem linha faturável
    billable: data.type === "BILL" && l.billable,
    billableContactId: data.type === "BILL" && l.billable ? l.billableContactId || null : null,
    // spec 13 [Z1]: fora da fatura, a origem marca a linha que veio de repasse já cobrado
    repasseOrigem: l.repasseOrigem,
  }));
  return { lineRows, totals };
}

/**
 * Spec 13: regras das linhas de crédito da NF-e (alíquota técnica CREDITO_NFE_* na conta 1.1.20).
 * S6: a alíquota técnica só vale em conta a pagar, na conta 1.1.20; e 1.1.20 só recebe essas linhas.
 * N2: numa conta a pagar com crédito, as linhas de despesa não levam alíquota com imposto (crédito em dobro) e
 * as linhas de crédito ficam travadas na edição (não saem nem trocam de alíquota).
 */
export async function conferirLinhasDeCredito(tx: Tx, data: z.output<typeof documentSchema>) {
  const tecnicas = (await tx.taxRate.findMany({ where: { systemKey: { startsWith: "CREDITO_NFE_" } }, select: { id: true } })).map((r) => r.id);
  const recuperar = (await tx.account.findFirst({ where: { systemKey: "TAX_RECOVERABLE" }, select: { id: true } }))?.id ?? null;
  const ehCredito = (l: { taxRateId?: string | null }) => !!l.taxRateId && tecnicas.includes(l.taxRateId);
  for (const l of data.lines) {
    if (ehCredito(l) && (data.type !== "BILL" || l.accountId !== recuperar)) throw new Error("A alíquota do crédito da NF-e só vale na linha de crédito, na conta 1.1.20 (Impostos a recuperar).");
    if (data.type === "BILL" && recuperar && l.accountId === recuperar && !ehCredito(l)) throw new Error("A conta 1.1.20 (Impostos a recuperar) só recebe as linhas de crédito da NF-e.");
  }
  if (data.type !== "BILL") return;
  const credito = data.lines.filter(ehCredito);
  const antes = data.id ? await tx.documentLine.findMany({ where: { documentId: data.id, taxRateId: { in: tecnicas } }, select: { taxRateId: true } }) : [];
  // N6: a recorrência copiaria a nota (e o crédito dela) todo mês
  if (data.recurring) {
    const daNota = data.id ? (await tx.document.findUnique({ where: { id: data.id }, select: { nfeKey: true } }))?.nfeKey : null;
    if (credito.length || antes.length || daNota) throw new Error("Conta a pagar da NF-e não pode ser recorrente: a nota e o crédito de impostos valem uma vez só.");
  }
  // N4: "Sem impostos" descartaria a alíquota das linhas de crédito (e o crédito)
  if (data.taxMode === "NONE" && (credito.length || antes.length)) throw new Error("A conta a pagar com crédito da NF-e fica com imposto incluso: “Sem impostos” apagaria o crédito.");
  const chave = (ls: { taxRateId?: string | null }[]) => ls.map((l) => l.taxRateId).sort().join(",");
  if (antes.length && chave(antes) !== chave(credito)) throw new Error("As linhas de crédito da NF-e ficam travadas: não dá para tirar a linha nem trocar a conta ou a alíquota dela.");
  if (!credito.length) return;
  const comImposto = new Set(
    (await tx.taxRate.findMany({ include: { components: true } })).filter((r) => r.components.some((c) => c.rate > 0)).map((r) => r.id),
  );
  if (data.lines.some((l) => !ehCredito(l) && l.taxRateId && comImposto.has(l.taxRateId)))
    throw new Error("Esta conta a pagar já tem o crédito de impostos da NF-e: as linhas de despesa ficam sem alíquota com imposto, para o crédito não entrar em dobro.");
}

/** Cria ou atualiza documento e aplica a intenção (rascunho, enviar para aprovação, aprovar...). */
export async function saveDocument(input: DocumentInput, intent: Intent, userName: string, outerTx?: Tx): Promise<string> {
  const data = documentSchema.parse(input);
  const meta = DOC_META[data.type];
  if (data.dueDate && data.dueDate < data.issueDate && data.type !== "PURCHASE_ORDER") throw new Error("O vencimento não pode ser anterior à emissão.");
  // spec 13 [Z1, B1]: cada fatura gerada cobraria a despesa repassada de novo
  if (data.recurring && data.lines.some((l) => l.repasseOrigem)) throw new Error("Documento com despesa repassada ao cliente não pode ser recorrente: a despesa seria cobrada a cada período. Tire as linhas de repasse ou desmarque a recorrência.");
  const run = async (tx: Tx) => {
    await conferirLinhasDeCredito(tx, data); // spec 13
    const { lineRows, totals } = await montarLinhas(tx, data);
    const common = {
      contactId: data.contactId,
      issueDate: data.issueDate,
      dueDate: data.dueDate,
      reference: data.reference,
      taxMode: data.taxMode,
      currency: data.currency,
      exchangeRate: data.currency === MOEDA_BASE ? 1 : (data.exchangeRate ?? 1),
      title: data.title,
      terms: data.terms,
      recurring: data.recurring,
      frequency: data.recurring ? (ehFrequencia(data.frequency) ? data.frequency : "MENSAL") : null,
      nextRunDate: data.recurring ? (data.nextRunDate ?? proximaData(data.issueDate, ehFrequencia(data.frequency) ? data.frequency : "MENSAL")) : null,
      endDate: data.recurring ? (data.endDate ?? null) : null,
      recurringAction: data.recurringAction,
      recurringPaused: data.recurring ? data.recurringPaused : false,
      dueDays: data.dueDays ?? null,
      themeId: data.themeId || null,
      projectId: data.projectId || null,
      subtotal: totals.subtotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
      amountDue: totals.total,
    };

    let doc;
    const before = data.id ? await fotoDocumento(tx, data.id) : null;
    if (data.id) {
      const cur = await tx.document.findUniqueOrThrow({ where: { id: data.id } });
      if (!isEditable(cur.type, cur.status)) throw new Error("Este documento não pode mais ser editado.");
      const repasses = await origensDeRepasse(tx, cur.id);
      await tx.documentLine.deleteMany({ where: { documentId: cur.id } });
      doc = await tx.document.update({ where: { id: cur.id }, data: { ...common, lines: { create: lineRows } } });
      await liberarRepassesRemovidos(tx, cur.id, repasses); // spec 07
      await tx.history.create({ data: { documentId: doc.id, userName, action: "Editado", detail: `Total R$ ${(totals.total / 100).toFixed(2).replace(".", ",")}` } });
    } else {
      const number = data.number || (await nextNumber(tx, meta.seq));
      doc = await tx.document.create({ data: { ...common, type: data.type, number, status: "DRAFT", sourceId: data.sourceId || null, lines: { create: lineRows } } });
      await tx.history.create({ data: { documentId: doc.id, userName, action: "Criado", detail: `${meta.label} ${number}` } });
      if (data.sourceId) await faturarOrigem(tx, data.sourceId, data.type, number, userName);
    }
    await applyIntent(tx, doc.id, intent, userName);
    await registrar(tx, { entity: "Document", entityId: doc.id, action: before ? "UPDATE" : "CREATE", before, after: await fotoDocumento(tx, doc.id) });
    return doc.id;
  };
  if (outerTx) return run(outerTx);
  const id = await prisma.$transaction(run);
  if (intent === "approve_send") await enviarAoAprovar(id, userName);
  return id;
}

/** Spec 13 [Z1]: histórico da fatura feita de outro documento quando linhas de repasse ficaram de fora. */
export const AVISO_REPASSE_FORA = "Despesa repassada fora da fatura";

/** Faturas que hoje cobram a origem de repasse ("LINHA:<id>" ou "DESPESA:<id>"); vazio = voltou ao "a faturar". */
async function quemCobra(tx: Tx, origem: string): Promise<string | null> {
  if (origem.startsWith(PREFIXO_LINHA)) return (await tx.documentLine.findUnique({ where: { id: origem.slice(PREFIXO_LINHA.length) }, select: { billedInvoiceId: true } }))?.billedInvoiceId ?? null;
  if (origem.startsWith(PREFIXO_DESPESA)) return (await tx.expenseClaim.findUnique({ where: { id: origem.slice(PREFIXO_DESPESA.length) }, select: { invoiceId: true } }))?.invoiceId ?? null;
  return null;
}

/**
 * Spec 13 [Z1, CP18]: linhas que entram numa fatura feita de outro documento (cópia, conversão,
 * editor aberto do orçamento, recorrência). Linha com origem de repasse fica de fora: a despesa segue
 * presa à fatura que a cobrou ou, se essa fatura foi anulada, é cobrada por Despesas faturáveis (S3).
 * O aviso diz qual dos dois casos. Recusa quando só sobram essas linhas.
 */
export async function linhasParaFatura<T extends { repasseOrigem: string }>(tx: Tx, linhas: T[], numero: string): Promise<{ linhas: T[]; fora: number; aviso: string }> {
  const ficam = linhas.filter((l) => !l.repasseOrigem);
  const fora = linhas.filter((l) => l.repasseOrigem);
  if (!fora.length) return { linhas: ficam, fora: 0, aviso: "" };
  const cobradas = new Set<string>();
  let liberadas = 0;
  for (const l of fora) {
    const ids = await Promise.all(lerOrigens(l.repasseOrigem).map((o) => quemCobra(tx, o)));
    if (ids.length && ids.every(Boolean)) ids.forEach((id) => cobradas.add(id!));
    else liberadas++;
  }
  const numeros = (await tx.document.findMany({ where: { id: { in: [...cobradas] } }, select: { number: true }, orderBy: { number: "asc" } })).map((d) => d.number);
  const partes: string[] = [];
  if (fora.length - liberadas) partes.push(`${fora.length - liberadas} linha(s) de ${numero} com despesa já cobrada em ${numeros.join(", ")} não entraram, para não cobrar duas vezes.`);
  if (liberadas) partes.push(`${liberadas} linha(s) de ${numero} com despesa que voltou ao "a faturar" (a fatura que a cobrava foi anulada) não entraram. Cobre essa despesa por Despesas faturáveis.`);
  const aviso = partes.join(" ");
  if (!ficam.length) throw new Error(`${numero} só tem despesas repassadas e não vira fatura. ${aviso}`);
  return { linhas: ficam, fora: fora.length, aviso };
}

/** Spec 13 [Z1]: registra no histórico da fatura nova as linhas de repasse que ficaram de fora. */
export async function avisarRepasseFora(tx: Tx, documentId: string, aviso: string, userName: string) {
  if (!aviso) return;
  await tx.history.create({ data: { documentId, userName, action: AVISO_REPASSE_FORA, detail: aviso } });
}

/** Spec 13 [Z1, C4]: linhas do orçamento que entram na fatura nova aberta no editor, e o aviso. */
export async function linhasDaOrigemParaFatura(sourceId: string, tx: Tx = prisma): Promise<{ linhas: DocumentLine[]; fora: number; aviso: string }> {
  const src = await tx.document.findUniqueOrThrow({ where: { id: sourceId }, include: { lines: { orderBy: { position: "asc" } } } });
  return linhasParaFatura(tx, src.lines, src.number);
}

/** Spec 07: origens de repasse das linhas do documento (antes de uma edição). */
export async function origensDeRepasse(tx: Tx, documentId: string): Promise<string[]> {
  return (await tx.documentLine.findMany({ where: { documentId, repasseOrigem: { not: "" } }, select: { repasseOrigem: true } })).map((l) => l.repasseOrigem);
}

/**
 * "Aprovar e enviar" [V21]: depois da transação que aprovou, enfileira o e-mail com o padrão
 * (contato, modelo, PDF e link). Fica fora da transação porque gera o PDF em arquivo.
 */
export async function enviarAoAprovar(id: string, userName: string) {
  const { enviarDocumentoPadrao } = await import("./cobranca");
  await enviarDocumentoPadrao(id, userName);
}

/** Orçamento que deu origem a uma fatura criada no editor passa a "Faturado". */
async function faturarOrigem(tx: Tx, sourceId: string, type: string, number: string, userName: string) {
  const src = await tx.document.findUnique({ where: { id: sourceId } });
  if (!src || src.type !== "QUOTE" || type !== "INVOICE" || !canTransition("QUOTE", src.status, "INVOICED")) return;
  await tx.document.update({ where: { id: src.id }, data: { status: "INVOICED" } });
  await tx.history.create({ data: { documentId: src.id, userName, action: "Convertido em fatura", detail: number } });
}

type DocEstoque = {
  id: string;
  type: string;
  number: string | null;
  issueDate: Date;
  taxMode: string;
  lines: { itemId: string | null; quantity: number; lineAmount: number; taxAmount: number }[];
};

/**
 * Estoque: venda baixa, compra e devolução repõem (só itens controlados), sempre por registrarMovimento.
 * `direction` -1 desfaz (origem VOID). Compra entra pelo custo da linha (sem imposto); venda e devolução
 * pelo custo padrão do item.
 */
async function moveStock(tx: Tx, doc: DocEstoque, direction: 1 | -1) {
  const sign = (doc.type === "INVOICE" ? -1 : 1) * direction;
  const label = `${DOC_META[doc.type as DocType]?.label ?? doc.type} ${doc.number ?? ""}`.trim();
  for (const l of doc.lines) {
    if (!l.itemId) continue;
    const net = doc.taxMode === "INCLUSIVE" ? l.lineAmount - l.taxAmount : l.lineAmount;
    await registrarMovimento(tx, {
      itemId: l.itemId,
      date: direction === 1 ? doc.issueDate : today(),
      quantity: sign * l.quantity,
      unitCost: doc.type === "BILL" && l.quantity > 0 ? Math.round(net / l.quantity) : null,
      sourceType: direction === 1 ? (doc.type as OrigemMovimento) : "VOID",
      sourceId: doc.id,
      note: direction === 1 ? label : `Anulação: ${label}`,
    });
  }
}

/** Muda status conforme a intenção, gerando o lançamento quando aprova. */
export async function applyIntent(tx: Tx, id: string, intent: Intent, userName: string) {
  const doc = await tx.document.findUniqueOrThrow({ where: { id }, include: { lines: true, contact: true } });
  const meta = DOC_META[doc.type as DocType];
  if (intent === "draft") return;

  if (intent === "submit") {
    if (doc.status === "SUBMITTED") return;
    if (!canTransition(doc.type, doc.status, "SUBMITTED")) throw new Error("Não é possível enviar para aprovação neste status.");
    await tx.document.update({ where: { id }, data: { status: "SUBMITTED" } });
    await tx.history.create({ data: { documentId: id, userName, action: "Enviado para aprovação" } });
    return;
  }

  if (intent === "send") {
    if (doc.type === "QUOTE" && doc.status !== "SENT" && !canTransition("QUOTE", doc.status, "SENT")) throw new Error("Não é possível enviar neste status.");
    const to = doc.type === "QUOTE" ? "SENT" : doc.status;
    await tx.document.update({ where: { id }, data: { status: to, sentAt: new Date() } });
    await tx.history.create({ data: { documentId: id, userName, action: "Enviado por e-mail", detail: doc.contact.email || "contato sem e-mail" } });
    return;
  }

  // approve / approve_send
  if (doc.type === "QUOTE") throw new Error("Orçamentos não são aprovados; marque como aceito.");
  if (!canTransition(doc.type, doc.status, "AUTHORISED")) throw new Error("Documento não pode ser aprovado neste status.");
  if (doc.total <= 0) throw new Error("O total precisa ser maior que zero para aprovar.");
  await exigirAprovador(tx, doc); // spec 07 [X07]: regra de aprovação de conta a pagar e pedido
  if (doc.type === "INVOICE" || doc.type === "BILL") await aplicarSinais(tx, id, [id]); // spec 07: sinal de fornecedor
  const atual = await tx.document.findUniqueOrThrow({ where: { id } });
  const taxa = await cotacaoNaAprovacao(tx, atual); // spec 03: o razão é sempre em reais
  if (meta.posts) await lancarDocumento(tx, id, taxa);
  await tx.document.update({
    where: { id },
    data: { status: "AUTHORISED", approvedAt: new Date(), amountDue: atual.total - atual.amountPaid, exchangeRate: taxa },
  });
  await tx.history.create({ data: { documentId: id, userName, action: "Aprovado", detail: meta.posts ? "Lançamento gerado no razão" : "" } });
}

/**
 * Lança o documento no razão (partidas dobradas, convertido para reais pela `taxa`, spec 03) e,
 * com `estoque`, mexe no estoque. Usado ao aprovar e ao editar aprovado.
 */
export async function lancarDocumento(tx: Tx, id: string, taxa: number, opts: { estoque?: boolean } = {}) {
  const doc = await tx.document.findUniqueOrThrow({ where: { id }, include: { lines: true, contact: true } });
  const meta = DOC_META[doc.type as DocType];
  const acc = await systemAccounts(tx);
  const missing = doc.lines.find((l) => !l.accountId);
  if (missing) throw new Error(`Informe a conta contábil da linha "${missing.description}".`);
  const lines = postDocument(
    converterDocumento(
      {
        id: doc.id,
        type: doc.type as "INVOICE" | "CREDIT_NOTE" | "BILL",
        contactId: doc.contactId,
        number: doc.number,
        total: doc.total,
        lines: doc.lines.map((l) => ({
          accountId: l.accountId!,
          net: doc.taxMode === "INCLUSIVE" ? l.lineAmount - l.taxAmount : l.lineAmount,
          taxAmount: l.taxAmount,
          taxRateId: l.taxRateId,
          projectId: l.projectId,
          tracking1Id: l.tracking1Id,
          tracking2Id: l.tracking2Id,
          description: l.description,
        })),
      },
      taxa,
    ),
    acc,
  );
  const journal = await createJournal(tx, { date: doc.issueDate, narration: `${meta.label} ${doc.number} · ${doc.contact.name}`, sourceType: doc.type, sourceId: doc.id, lines });
  await lancarTributosReforma(tx, doc); // fiscal-reforma: CBS/IBS num lançamento extra com a mesma origem
  if (opts.estoque !== false) await moveStock(tx, doc, 1);
  return journal;
}

/** Conta do sistema pelo systemKey, com o mesmo erro de `systemAccounts` quando falta. */
async function contaReforma(tx: Tx, key: string): Promise<string> {
  const a = await tx.account.findFirst({ where: { systemKey: key }, select: { id: true } });
  if (!a) throw new Error(`Conta do sistema ${key} não encontrada no plano de contas.`);
  return a.id;
}

/**
 * fiscal-reforma: com `reformaContabilizar`, o CBS/IBS calculado no documento aprovado vira um
 * lançamento a mais, com o mesmo sourceType/sourceId do documento — por isso anular (`voidDocument`)
 * e relançar (`relancarDocumento`), que anulam por origem, já o cobrem. Valores informativos: não
 * mexem no total nem no lançamento principal. Sem valor calculado (ou zero), não lança nada.
 */
export async function lancarTributosReforma(
  tx: Tx,
  doc: Pick<Document, "id" | "type" | "number" | "issueDate" | "reformaEstado" | "reformaCBS" | "reformaIBS">,
) {
  if (!["CALCULADO", "SIMULADO", "PARCIAL"].includes(doc.reformaEstado)) return;
  const meta = DOC_META[doc.type as DocType];
  if (!meta?.posts) return;
  const cbs = doc.reformaCBS;
  const ibs = doc.reformaIBS;
  if (cbs + ibs <= 0) return;
  const company = await tx.company.findFirstOrThrow();
  if (!company.reformaAtiva || !company.reformaContabilizar) return;
  let lines: PostingLine[];
  if (doc.type === "BILL") {
    // D CBS a recuperar e IBS a recuperar / C créditos de CBS e IBS
    lines = [
      { accountId: await contaReforma(tx, "CBS_RECUPERAR"), debit: cbs, credit: 0, description: "CBS" },
      { accountId: await contaReforma(tx, "IBS_RECUPERAR"), debit: ibs, credit: 0, description: "IBS" },
      { accountId: await contaReforma(tx, "REFORMA_CREDITO"), debit: 0, credit: cbs + ibs, description: "Créditos de CBS e IBS" },
    ];
  } else if (doc.type === "CREDIT_NOTE") {
    // o inverso da fatura: D CBS a recolher e IBS a recolher / C despesa de CBS e IBS
    lines = [
      { accountId: await contaReforma(tx, "CBS_RECOLHER"), debit: cbs, credit: 0, description: "CBS" },
      { accountId: await contaReforma(tx, "IBS_RECOLHER"), debit: ibs, credit: 0, description: "IBS" },
      { accountId: await contaReforma(tx, "REFORMA_DESPESA"), debit: 0, credit: cbs + ibs, description: "CBS e IBS sobre vendas" },
    ];
  } else {
    // fatura: D CBS e IBS sobre vendas / C CBS a recolher e IBS a recolher
    lines = [
      { accountId: await contaReforma(tx, "REFORMA_DESPESA"), debit: cbs + ibs, credit: 0, description: "CBS e IBS sobre vendas" },
      { accountId: await contaReforma(tx, "CBS_RECOLHER"), debit: 0, credit: cbs, description: "CBS" },
      { accountId: await contaReforma(tx, "IBS_RECOLHER"), debit: 0, credit: ibs, description: "IBS" },
    ];
  }
  await createJournal(tx, { date: doc.issueDate, narration: `Tributos da reforma · ${meta.label} ${doc.number}`, sourceType: doc.type, sourceId: doc.id, lines });
}

/**
 * Refaz o lançamento de documento aprovado a partir das linhas atuais: anula o antigo e lança o novo,
 * convertido pela cotação gravada no documento (spec 03). Não mexe no estoque. Caminho único para a
 * edição após aprovação (spec 05) e para reclassificar linhas de documento (spec 08).
 */
export async function relancarDocumento(tx: Tx, documentId: string) {
  const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId } });
  if (!DOC_META[doc.type as DocType]?.posts || !["AUTHORISED", "PAID"].includes(doc.status)) throw new Error("Só documentos aprovados têm lançamento para refazer.");
  await voidJournals(tx, { sourceId: doc.id, sourceType: doc.type });
  return lancarDocumento(tx, doc.id, doc.currency === MOEDA_BASE ? 1 : doc.exchangeRate, { estoque: false });
}

export async function changeStatus(id: string, intent: Intent, userName: string) {
  await prisma.$transaction(async (tx) => {
    const before = await fotoDocumento(tx, id);
    await applyIntent(tx, id, intent, userName);
    await registrar(tx, { entity: "Document", entityId: id, action: "STATUS", before, after: await fotoDocumento(tx, id) });
  });
  if (intent === "approve_send") await enviarAoAprovar(id, userName);
}

/** Orçamento: aceito / recusado / volta para enviado. */
export async function setQuoteStatus(id: string, status: "ACCEPTED" | "DECLINED" | "SENT", userName: string) {
  const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
  if (doc.type !== "QUOTE") throw new Error("Documento não é um orçamento.");
  if (!canTransition("QUOTE", doc.status, status)) throw new Error("Mudança de status não permitida.");
  const label = { ACCEPTED: "Marcado como aceito", DECLINED: "Marcado como recusado", SENT: "Reaberto" }[status];
  await prisma.$transaction(async (tx) => {
    const before = await fotoDocumento(tx, id);
    await tx.document.update({ where: { id }, data: { status } });
    await tx.history.create({ data: { documentId: id, userName, action: label } });
    await registrar(tx, { entity: "Document", entityId: id, action: "STATUS", before, after: await fotoDocumento(tx, id) });
  });
}

/** Anula: documento aprovado sem pagamentos; o lançamento sai do razão e o estoque volta. */
export async function voidDocument(id: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const doc = await tx.document.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    const before = await fotoDocumento(tx, id);
    if (doc.amountPaid > 0) {
      // spec 07: crédito do contato usado no documento não é pagamento; desfaz-se na tela de créditos
      if (await tx.creditAllocation.count({ where: { documentId: id } })) throw new Error("Este documento foi pago com crédito do contato. Desfaça o uso do crédito (Contato › Créditos) e estorne os pagamentos antes de anular.");
      throw new Error("Estorne os pagamentos antes de anular.");
    }
    if (!canTransition(doc.type, doc.status, "VOIDED")) throw new Error("Este documento não pode ser anulado.");
    // Correção B6: trava otimista — só anula se o documento não mudou desde a leitura.
    const trava = await tx.document.updateMany({ where: { id, status: doc.status, amountPaid: 0 }, data: { status: "VOIDED", amountDue: 0 } });
    if (trava.count !== 1) throw new Error("Este documento foi alterado por outra operação. Recarregue e tente de novo.");
    const movedStock = DOC_META[doc.type as DocType].posts && ["AUTHORISED", "PAID"].includes(doc.status);
    if (movedStock) await moveStock(tx, doc, -1);
    await voidJournals(tx, { sourceId: id, sourceType: doc.type });
    await releaseBilled(tx, id);
    await cancelarBoletoDaFatura(tx, id, userName); // spec 13 [C6]
    await tx.history.create({ data: { documentId: id, userName, action: "Anulado" } });
    await registrar(tx, { entity: "Document", entityId: id, action: "VOID", before, after: await fotoDocumento(tx, id) });
  });
}

/** Exclui rascunho. O número não volta para a sequência. */
export async function deleteDraft(id: string) {
  const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
  if (!["DRAFT", "SUBMITTED"].includes(doc.status)) throw new Error("Só rascunhos podem ser excluídos. Use anular.");
  await prisma.$transaction(async (tx) => {
    await registrar(tx, { entity: "Document", entityId: id, action: "DELETE", before: await fotoDocumento(tx, id) });
    await releaseBilled(tx, id);
    await cancelarBoletoDaFatura(tx, id, "Sistema"); // spec 13 [C6]
    await tx.document.delete({ where: { id } });
  });
}

export const paymentSchema = z.object({
  documentId: z.string().max(...lim("id", "Documento")),
  amount: z.number().int().positive("Informe o valor pago."),
  date: z.date({ invalid_type_error: "Data inválida." }),
  bankAccountId: z.string().max(...lim("id", "Conta bancária")).min(1, "Escolha a conta bancária."),
  reference: z.string().max(...lim("referencia", "Referência")).default(""),
  exchangeRate: z.number().positive(ERRO_COTACAO).max(COTACAO_MAXIMA, ERRO_COTACAO).nullable().optional(), // spec 03: cotação do dia, documento em moeda estrangeira
  excedenteComoCredito: z.boolean().default(false), // spec 07 [X09]: o que passar do saldo vira crédito do contato
});

/**
 * Registra pagamento: lança D banco / C clientes (ou D fornecedores / C banco) e reduz o saldo.
 * Spec 07: com `excedenteComoCredito`, o valor acima do saldo (fatura ou conta a pagar em reais)
 * vira crédito OVERPAYMENT do contato, com lançamento próprio pelo banco.
 */
export async function recordPayment(input: z.input<typeof paymentSchema>, userName: string, tx?: Tx) {
  const p = paymentSchema.parse(input);
  const run = async (t: Tx) => {
    const doc = await t.document.findUniqueOrThrow({ where: { id: p.documentId }, include: { contact: true } });
    const aceitaCredito = p.excedenteComoCredito && (doc.type === "INVOICE" || doc.type === "BILL") && doc.currency === MOEDA_BASE && doc.status === "AUTHORISED";
    const excedente = aceitaCredito ? excedenteDoPagamento(doc.amountDue, p.amount) : 0;
    const valor = p.amount - excedente;
    const next = applyPayment(doc, valor);
    const bank = await t.bankAccount.findUniqueOrThrow({ where: { id: p.bankAccountId } });
    const acc = await systemAccounts(t);
    const lines =
      doc.currency === MOEDA_BASE
        ? postPayment({ amount: valor, bankAccountId: bank.accountId, documentId: doc.id, contactId: doc.contactId, docType: doc.type, number: doc.number }, acc)
        : await linhasPagamentoEmMoeda(t, doc, { amount: valor, exchangeRate: p.exchangeRate, bankAccountId: bank.accountId, quita: next.amountDue === 0 }, acc);
    const journal = await createJournal(t, { date: p.date, narration: `Pagamento ${doc.number} · ${doc.contact.name}`, sourceType: "PAYMENT", sourceId: doc.id, lines });
    const payment = await t.payment.create({ data: { documentId: doc.id, bankAccountId: bank.id, date: p.date, amount: valor, reference: p.reference, journalId: journal.id } });
    await t.document.update({ where: { id: doc.id }, data: next });
    await t.history.create({ data: { documentId: doc.id, userName, action: "Pagamento registrado", detail: `R$ ${(valor / 100).toFixed(2).replace(".", ",")} · ${bank.bankName} ${bank.number}` } });
    await registrar(t, { entity: "Payment", entityId: payment.id, action: "CREATE", after: payment, summary: `Pagamento de ${doc.number}` });
    if (excedente) {
      await criarCredito(t, { contactId: doc.contactId, side: doc.type === "INVOICE" ? "AR" : "AP", kind: "OVERPAYMENT", amount: excedente, date: p.date, bankAccountId: bank.id, reference: `Excedente do pagamento de ${doc.number}`, paymentId: payment.id }, userName);
      await t.history.create({ data: { documentId: doc.id, userName, action: "Excedente como crédito do contato", detail: `R$ ${(excedente / 100).toFixed(2).replace(".", ",")}` } });
    }
    return { payment, journal };
  };
  return tx ? run(tx) : prisma.$transaction(run);
}

/**
 * Estorna pagamento: lançamento anulado, saldo devolvido, extrato volta a não conciliado.
 * Spec 07: pagamento de lote só sai com o lote inteiro (`peloLote`, usado por anularLote).
 */
export async function removePayment(paymentId: string, userName: string, outerTx?: Tx, opts: { peloLote?: boolean } = {}) {
  const run = async (tx: Tx) => {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { document: true, batch: { select: { number: true } } } });
    if (p.batch && !opts.peloLote) throw new Error(`Este pagamento é do lote ${p.batch.number}. Anule o lote inteiro em Pagamentos em lote.`);
    const { document: _doc, batch: _lote, ...antes } = p;
    await registrar(tx, { entity: "Payment", entityId: p.id, action: "DELETE", before: antes, summary: `Pagamento de ${p.document.number} estornado` });
    await anularCreditoDoPagamento(tx, p.id, userName); // spec 07: excedente do pagamento a maior
    await soltarExtratoDoLancamento(tx, p.journalId);
    await tx.payment.delete({ where: { id: p.id } });
    await voidJournals(tx, { id: p.journalId });
    await tx.document.update({ where: { id: p.documentId }, data: revertPayment(p.document, p.amount) });
    await estornarLiquidacaoDoBoleto(tx, p.id, userName); // spec 13 [B3]: juros e desconto do boleto saem junto
    await tx.history.create({ data: { documentId: p.documentId, userName, action: "Pagamento estornado", detail: `R$ ${(p.amount / 100).toFixed(2).replace(".", ",")}` } });
  };
  // spec 07: o lote anula todos os pagamentos na mesma transação
  if (outerTx) return run(outerTx);
  await prisma.$transaction(run);
}

/** Copia um documento em outro tipo (orçamento → fatura, pedido → conta a pagar). */
export async function convertDocument(id: string, target: "INVOICE" | "BILL", userName: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const src = await tx.document.findUniqueOrThrow({ where: { id }, include: { lines: true, contact: true } });
    if (target === "INVOICE" && !(src.type === "QUOTE" && ["ACCEPTED", "SENT", "DRAFT"].includes(src.status))) throw new Error("Só orçamentos em aberto ou aceitos viram fatura.");
    if (target === "BILL" && !(src.type === "PURCHASE_ORDER" && src.status === "AUTHORISED")) throw new Error("Só pedidos aprovados viram conta a pagar.");
    const company = await tx.company.findFirst();
    const number = await nextNumber(tx, target);
    const fallback = await defaultAccount(tx, target === "INVOICE");
    const now = new Date();
    const issue = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
    const due = new Date(issue.getTime() + (src.contact.paymentTerms ?? company?.invoiceTerms ?? 15) * 86_400_000);
    // spec 13 [Z1]: na fatura, a linha de repasse já cobrado fica de fora e os totais saem das que ficam
    const { linhas, fora, aviso } = target === "INVOICE" ? await linhasParaFatura(tx, [...src.lines].sort((a, b) => a.position - b.position), src.number) : { linhas: src.lines, fora: 0, aviso: "" };
    const subtotal = fora ? linhas.reduce((s, l) => s + l.lineAmount, 0) : src.subtotal;
    const taxTotal = fora ? linhas.reduce((s, l) => s + l.taxAmount, 0) : src.taxTotal;
    const total = fora ? (src.taxMode === "INCLUSIVE" ? subtotal : subtotal + taxTotal) : src.total;
    const doc = await tx.document.create({
      data: {
        type: target,
        number,
        status: "DRAFT",
        contactId: src.contactId,
        issueDate: issue,
        dueDate: due,
        reference: src.number,
        taxMode: src.taxMode,
        currency: src.currency,
        subtotal,
        taxTotal,
        total,
        amountDue: total,
        sourceId: src.id,
        projectId: src.projectId,
        lines: {
          create: linhas.map((l, i) => ({
            position: fora ? i : l.position,
            itemId: l.itemId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountPct: l.discountPct,
            accountId: l.accountId ?? fallback,
            taxRateId: l.taxRateId,
            taxAmount: l.taxAmount,
            lineAmount: l.lineAmount,
            projectId: l.projectId,
            costCenter: l.costCenter,
            tracking1Id: l.tracking1Id,
            tracking2Id: l.tracking2Id,
            repasseOrigem: target === "INVOICE" ? "" : l.repasseOrigem,
          })),
        },
      },
    });
    await avisarRepasseFora(tx, doc.id, aviso, userName);
    await aplicarSinais(tx, doc.id, [src.id]); // spec 07: conta a pagar do pedido desconta o sinal pago ao fornecedor
    await tx.document.update({ where: { id: src.id }, data: { status: target === "INVOICE" ? "INVOICED" : "BILLED" } });
    await tx.history.create({ data: { documentId: src.id, userName, action: target === "INVOICE" ? "Convertido em fatura" : "Convertido em conta a pagar", detail: number } });
    await tx.history.create({ data: { documentId: doc.id, userName, action: "Criado", detail: `A partir de ${src.number}` } });
    return doc.id;
  });
}

/** Aplica nota de crédito aprovada a uma fatura em aberto do mesmo cliente. */
export async function allocateCredit(creditNoteId: string, invoiceId: string, amount: number, userName: string) {
  await prisma.$transaction(async (tx) => {
    const cn = await tx.document.findUniqueOrThrow({ where: { id: creditNoteId } });
    const inv = await tx.document.findUniqueOrThrow({ where: { id: invoiceId } });
    if (cn.type !== "CREDIT_NOTE" || inv.type !== "INVOICE") throw new Error("Documentos inválidos.");
    if (cn.contactId !== inv.contactId) throw new Error("A nota de crédito e a fatura devem ser do mesmo cliente.");
    if (cn.currency !== inv.currency) throw new Error("A nota de crédito e a fatura estão em moedas diferentes.");
    const a = applyPayment(cn, amount);
    const b = applyPayment(inv, amount);
    const acc = await systemAccounts(tx);
    await createJournal(tx, {
      date: new Date(),
      narration: `Crédito ${cn.number} aplicado em ${inv.number}`,
      sourceType: "ALLOCATION",
      sourceId: cn.id,
      // spec 03: em reais, cada lado pela cotação do próprio documento (real: cotação 1, sem variação)
      lines: alocacaoEmMoeda({
        amount,
        taxaNota: cn.currency === MOEDA_BASE ? 1 : cn.exchangeRate,
        taxaFatura: inv.currency === MOEDA_BASE ? 1 : inv.exchangeRate,
        receivable: acc.receivable,
        fxAccountId: cn.currency === MOEDA_BASE ? "" : await contaVariacaoCambial(tx),
        notaId: cn.id,
        faturaId: inv.id,
        contactId: cn.contactId,
        descricao: `Crédito ${cn.number} em ${inv.number}`,
      }),
    });
    await tx.document.update({ where: { id: cn.id }, data: a });
    await tx.document.update({ where: { id: inv.id }, data: b });
    await tx.history.create({ data: { documentId: cn.id, userName, action: "Crédito aplicado", detail: inv.number } });
    await tx.history.create({ data: { documentId: inv.id, userName, action: "Nota de crédito aplicada", detail: cn.number } });
  });
}

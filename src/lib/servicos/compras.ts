// Serviços de compras (spec 07): pedidos (faturado sem conta, duplicar), data planejada de pagamento,
// avisos de conta duplicada, últimos itens do fornecedor, conta a pagar a partir do XML da NF-e,
// pagamento em lote (remessa CNAB 240 e CSV de Pix) e comprovante ao fornecedor.
// Cópia, importação, recorrência, e-mail e sinal vêm dos caminhos genéricos da spec 05.
import { createHash } from "node:crypto";
import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { usuarioAtual } from "@/lib/contexto";
import { lerAnexo, salvarAnexo } from "@/lib/anexos";
import { addDays, formatDate } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { computeTotals, type TaxMode } from "@/lib/contabil/totais";
import { ALIQUOTAS_DE_CREDITO, avisosConta, bancoAceitouLote, type ContaParaAviso } from "@/lib/contabil/compras";
import { AVISO_PROTOCOLO_SEM_ASSINATURA, AVISO_SEM_ASSINATURA, AVISO_SEM_PROTOCOLO, IMPOSTOS_CREDITAVEIS, avisosDaNFe, consultaPublicaDaNota, rotuloDaAutorizacao, creditoDaAliquota, exigirTamanhoXml, impostosDoCredito, lerNFe, linhasDaNFe, ratearCreditos, SEM_CREDITO, type CreditoDaNota, type ImpostoCreditavel, type NotaFiscal, type OpcoesNFe } from "@/lib/contabil/nfe";
import { documentSchema, fotoDocumento, loadTaxRates, recordPayment, removePayment, saveDocument, type DocumentInput } from "./documentos";
import { copiarDocumento } from "./vendas";
import { nextNumber } from "./razao";
import { MOEDA_BASE } from "@/lib/contabil/cambio";
import { cnab240, csvPixLote, faltasRemessa, lerRetornoPagamentos, seuNumeroDaRemessa, type EmpresaRemessa, type FavorecidoRemessa, type LoteRemessa, type SituacaoRetorno } from "@/lib/contabil/cnab240";
import { dispararEnvio, enfileirar, montarEmail } from "@/lib/email";
import { escaparHtml } from "@/lib/email/modelos";
import { LIMITES, caber } from "@/lib/limites";

// ---------- Pedidos [CP07, X14] ----------

/** Pedido aprovado passa a "Faturado" sem gerar conta a pagar (a conta veio por outro caminho). */
export async function marcarPedidoFaturado(id: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const po = await tx.document.findUniqueOrThrow({ where: { id } });
    if (po.type !== "PURCHASE_ORDER" || po.status !== "AUTHORISED") throw new Error("Só pedidos aprovados podem ser marcados como faturados.");
    const before = await fotoDocumento(tx, id);
    await tx.document.update({ where: { id }, data: { status: "BILLED" } });
    await tx.history.create({ data: { documentId: id, userName, action: "Marcado como faturado", detail: "Sem gerar conta a pagar" } });
    await registrar(tx, { entity: "Document", entityId: id, action: "STATUS", before, after: await fotoDocumento(tx, id) });
  });
}

/** Novo pedido em rascunho com as mesmas linhas e fornecedor. */
export function duplicarPedido(id: string, userName: string): Promise<string> {
  return copiarDocumento(id, "PURCHASE_ORDER", userName);
}

// ---------- Data planejada de pagamento [X08] ----------

const CONTA_EM_ABERTO = ["DRAFT", "SUBMITTED", "AUTHORISED"];

/** Define (ou limpa, com `null`) a data planejada das contas a pagar em aberto; devolve quantas mudaram. */
export async function definirDataPlanejada(ids: string[], data: Date | null, userName: string): Promise<number> {
  if (!ids.length) throw new Error("Selecione pelo menos uma conta a pagar.");
  return prisma.$transaction(async (tx) => {
    const docs = await tx.document.findMany({ where: { id: { in: ids }, type: "BILL", status: { in: CONTA_EM_ABERTO } } });
    for (const d of docs) {
      const before = await fotoDocumento(tx, d.id);
      await tx.document.update({ where: { id: d.id }, data: { plannedPaymentDate: data } });
      await tx.history.create({ data: { documentId: d.id, userName, action: "Data planejada de pagamento", detail: data ? formatDate(data) : "Removida" } });
      await registrar(tx, { entity: "Document", entityId: d.id, action: "UPDATE", before, after: await fotoDocumento(tx, d.id), summary: "Data planejada de pagamento" });
    }
    return docs.length;
  });
}

// ---------- Avisos de duplicada [X12] ----------

/** Avisos para uma conta a pagar (mesma referência, mesmo total em 7 dias, acima de 3× a média). */
export async function avisosDaConta(c: ContaParaAviso, tx: Tx = prisma): Promise<string[]> {
  const historico = await tx.document.findMany({
    where: { type: "BILL", contactId: c.contactId, status: { not: "VOIDED" } },
    select: { id: true, number: true, contactId: true, reference: true, total: true, issueDate: true },
  });
  return avisosConta(c, historico);
}

/** Avisos do documento como o editor mandou (o total é calculado como ao salvar). Só contas a pagar. */
export async function avisosAoSalvar(input: DocumentInput): Promise<string[]> {
  const data = documentSchema.parse(input);
  if (data.type !== "BILL") return [];
  const totals = computeTotals(data.lines, data.taxMode as TaxMode, await loadTaxRates());
  return avisosDaConta({ id: data.id, contactId: data.contactId, reference: data.reference, total: totals.total, issueDate: data.issueDate });
}

// ---------- Últimos itens do fornecedor [X13] ----------

/** Linhas da conta a pagar mais recente do fornecedor (não anulada), na ordem do documento. */
export async function ultimosItensDoFornecedor(contactId: string) {
  const ultima = await prisma.document.findFirst({
    where: { type: "BILL", contactId, status: { not: "VOIDED" } },
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    include: { lines: { orderBy: { position: "asc" } } },
  });
  return (ultima?.lines ?? [])
    .filter((l) => l.unitPrice >= 0)
    .map((l) => ({
      itemId: l.itemId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountPct: l.discountPct,
      accountId: l.accountId,
      taxRateId: l.taxRateId,
      projectId: l.projectId,
      tracking1Id: l.tracking1Id,
      tracking2Id: l.tracking2Id,
    }));
}

// ---------- Conta a pagar a partir da NF-e [X11] ----------

const digitos = (s: string) => s.replace(/\D/g, "");

export interface PreviaNFe {
  nota: NotaFiscal;
  fornecedor: { id: string; name: string } | null;
  linhas: ReturnType<typeof linhasDaNFe>;
  /** spec 13: avisos que não impedem a importação (nota sem assinatura) */
  avisos: string[];
}

/** Prévia pura: fornecedor achado pelo CNPJ/CPF entre os contatos e as linhas da conta (com os créditos). */
export function previaNFe(xml: string, contatos: { id: string; name: string; document: string }[], credito: CreditoDaNota = SEM_CREDITO, opcoes: OpcoesNFe = {}): PreviaNFe {
  const nota = lerNFe(xml, opcoes);
  const doc = digitos(nota.emitente.documento);
  const f = contatos.find((c) => digitos(c.document) === doc && doc.length >= 11);
  return { nota, fornecedor: f ? { id: f.id, name: f.name } : null, linhas: linhasDaNFe(nota, credito), avisos: avisosDaNFe(nota) };
}

/** Conta a pagar que já usa esta chave de acesso (anuladas não contam). */
export function contaDaChave(chave: string, tx: Tx = prisma) {
  return tx.document.findFirst({ where: { type: "BILL", nfeKey: chave, status: { not: "VOIDED" } } });
}

// ---------- Crédito de ICMS, PIS, COFINS e IPI (spec 13) ----------

/**
 * Spec 13 (B5): conta do crédito (1.1.20, Impostos a recuperar) e alíquotas técnicas por imposto, criadas
 * quando faltam. Idempotente; roda no seed e na primeira NF-e com crédito. (S5: as contas 1.1.21–1.1.23 da
 * primeira versão nunca saíram desta branch, então não há migração.)
 */
export async function garantirCreditoDeImpostos(tx: Tx = prisma): Promise<{ conta: string; aliquotas: Record<ImpostoCreditavel, string> }> {
  const conta = (await tx.account.findUniqueOrThrow({ where: { systemKey: "TAX_RECOVERABLE" } })).id;
  const aliquotas = {} as Record<ImpostoCreditavel, string>;
  for (const imposto of IMPOSTOS_CREDITAVEIS) {
    const def = ALIQUOTAS_DE_CREDITO[imposto];
    let aliquota = await tx.taxRate.findFirst({ where: { systemKey: def.systemKey } });
    if (!aliquota) {
      aliquota = await tx.taxRate.create({ data: { name: def.nome, kind: "PURCHASES", systemKey: def.systemKey, components: { create: [{ name: def.componente, rate: 0 }] } } });
      await registrar(tx, { entity: "TaxRate", entityId: aliquota.id, action: "CREATE", after: aliquota, summary: `Alíquota técnica ${def.nome} criada para o crédito de ${imposto} da NF-e` });
    }
    aliquotas[imposto] = aliquota.id;
  }
  return { conta, aliquotas };
}

/** S3: regime de PIS/COFINS da empresa (NAO_CUMULATIVO credita; CUMULATIVO não). */
async function creditoDaEmpresa(tx: Tx, aliquota: Parameters<typeof creditoDaAliquota>[0]): Promise<CreditoDaNota> {
  const e = await tx.company.findFirst();
  return creditoDaAliquota(aliquota, e?.pisCofinsRegime ?? "NAO_CUMULATIVO", e?.ipiRecuperavel ?? false);
}

/** Spec 13 (M2): alíquotas de compra para o crédito de impostos na tela da NF-e (sem as técnicas CREDITO_NFE_*). */
export function aliquotasDeCompra() {
  return prisma.taxRate.findMany({ where: { kind: "PURCHASES", archived: false, systemKey: null }, include: { components: true }, orderBy: { name: "asc" } });
}

type AliquotaDeCompra = { id: string; name: string; kind: string; components: { name: string; rate: number }[] };

/**
 * Alíquota que decide o crédito das linhas da NF-e: a escolhida na importação (null = sem crédito) ou,
 * sem escolha, a padrão da conta contábil das linhas (a última usada com o fornecedor ou a de compras).
 */
async function aliquotaDaNota(tx: Tx, escolhida: string | null | undefined, accountId: string | null): Promise<AliquotaDeCompra | null> {
  if (escolhida === null) return null;
  if (escolhida) {
    const a = await tx.taxRate.findUnique({ where: { id: escolhida }, include: { components: true } });
    if (!a || a.kind !== "PURCHASES") throw new Error("Escolha uma alíquota de compra para o crédito de impostos.");
    return a;
  }
  const contaId = accountId ?? (await tx.account.findUnique({ where: { code: "6.1.99" } }))?.id;
  if (!contaId) return null;
  const conta = await tx.account.findUnique({ where: { id: contaId }, include: { taxRate: { include: { components: true } } } });
  return conta?.taxRate ?? null;
}

const valorDeCredito = (linhas: { credito?: ImpostoCreditavel; quantidade: number; precoUnitario: number }[]) =>
  linhas
    .filter((l) => l.credito)
    .map((l) => `${l.credito} ${formatBRL(Math.round(l.quantidade * l.precoUnitario))}`)
    .join(" · ");

/** Arquivo XML da caixa (ou já anexado) com a prévia, a conta que já usa a chave e a alíquota do crédito. */
export async function previaDoArquivo(attachmentId: string, opcoes: OpcoesNFe = {}) {
  const a = await lerAnexo(attachmentId);
  if (!a) throw new Error("Arquivo não encontrado.");
  exigirTamanhoXml(a.bytes.length);
  const contatos = await prisma.contact.findMany({ where: { document: { not: "" } }, select: { id: true, name: true, document: true } });
  const sem = previaNFe(a.bytes.toString("utf8"), contatos, SEM_CREDITO, opcoes);
  const aliquota = await aliquotaDaNota(prisma, undefined, sem.fornecedor ? await contaDoFornecedor(prisma, sem.fornecedor.id) : null);
  const credito = await creditoDaEmpresa(prisma, aliquota);
  return {
    arquivo: a.anexo,
    ...sem,
    linhas: linhasDaNFe(sem.nota, credito),
    aliquota: aliquota ? { id: aliquota.id, name: aliquota.name, creditos: impostosDoCredito(credito) } : null,
    existente: await contaDaChave(sem.nota.chave),
    consultaPublica: consultaPublicaDaNota(sem.nota),
  };
}

/** Última conta contábil usada nas contas a pagar do fornecedor (null = conta padrão de compras); linhas de crédito não contam. */
async function contaDoFornecedor(tx: Tx, contactId: string): Promise<string | null> {
  // linhas de crédito (1.1.20) não são a "conta do fornecedor"
  const credito = (await tx.account.findMany({ where: { systemKey: "TAX_RECOVERABLE" }, select: { id: true } })).map((c) => c.id);
  const l = await tx.documentLine.findFirst({
    where: {
      accountId: { not: null, notIn: credito },
      unitPrice: { gte: 0 },
      document: { type: "BILL", contactId, status: { not: "VOIDED" } },
    },
    orderBy: [{ document: { issueDate: "desc" } }, { document: { createdAt: "desc" } }],
  });
  return l?.accountId ?? null;
}

/** N3: linhas de crédito de cada conta da nota, pelo rateio sobre o vNF (`ratearCreditos`); conta sem crédito de um imposto fica sem a linha. */
function creditosDaParcela(linhas: ReturnType<typeof linhasDaNFe>, parcelas: { valor: number }[], total: number) {
  const creditos = linhas.filter((l) => l.credito);
  const rateio = ratearCreditos(Object.fromEntries(creditos.map((l) => [l.credito!, l.precoUnitario])), parcelas.map((p) => p.valor), total);
  return rateio.map((r) => creditos.map((l) => ({ ...l, precoUnitario: r[l.credito!] ?? 0 })).filter((l) => l.precoUnitario > 0));
}

/**
 * Cria a conta a pagar (rascunho) do XML de NF-e que está na caixa de documentos: fornecedor pelo
 * CNPJ/CPF (criado se não existir), linhas na última conta usada pelo fornecedor, vencimento da
 * primeira duplicata e as demais parcelas nas notas; ou, com `porParcela`, uma conta por duplicata.
 * O XML vai anexado (à primeira conta; as outras recebem cópia). Chave já importada é recusada.
 * Spec 13: assinatura conferida (sem assinatura: aviso no histórico) e, quando a alíquota tem crédito,
 * o ICMS, o PIS e o COFINS recuperáveis vão para as contas de ativo do crédito, não para a despesa.
 */
export async function criarContaDaNFe(attachmentId: string, opts: { porParcela?: boolean; contactId?: string | null; taxRateId?: string | null } & OpcoesNFe = {}): Promise<string[]> {
  const a = await lerAnexo(attachmentId);
  if (!a || a.anexo.status === "ATTACHED") throw new Error("Este arquivo não está mais na caixa de documentos.");
  exigirTamanhoXml(a.bytes.length);
  const nota = lerNFe(a.bytes.toString("utf8"), { confianca: opts.confianca });
  const titulo = `NF-e ${nota.numero} série ${nota.serie}`;
  const u = usuarioAtual();
  const ids = await prisma.$transaction(async (tx) => {
    const ja = await contaDaChave(nota.chave, tx);
    if (ja) throw new Error(`A ${titulo} já foi importada na conta a pagar ${ja.number}.`);
    const contactId = opts.contactId || (await fornecedorDaNota(tx, nota));
    const contato = await tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const empresa = await tx.company.findFirst();
    const accountId = await contaDoFornecedor(tx, contactId);
    const aliquota = await aliquotaDaNota(tx, opts.taxRateId, accountId);
    const linhas = linhasDaNFe(nota, await creditoDaEmpresa(tx, aliquota));
    const credito = linhas.some((l) => l.credito) ? await garantirCreditoDeImpostos(tx) : null;
    const linhaDoc = (l: (typeof linhas)[number]) =>
      l.credito
        ? { description: l.descricao, quantity: l.quantidade, unitPrice: l.precoUnitario, accountId: credito!.conta, taxRateId: credito!.aliquotas[l.credito] }
        : { description: l.descricao, quantity: l.quantidade, unitPrice: l.precoUnitario, accountId };
    const vencimentoPadrao = addDays(nota.emissao, contato.paymentTerms ?? empresa?.invoiceTerms ?? 15);
    // Com crédito, a conta sai "imposto incluso" para gravar a alíquota técnica das linhas de crédito (taxa 0:
    // nada é calculado; o total continua o da nota). Sem crédito, "sem impostos", como antes.
    const base = { type: "BILL" as const, contactId, issueDate: nota.emissao, taxMode: credito ? ("INCLUSIVE" as const) : ("NONE" as const), currency: "BRL" };
    const criadas: { id: string; linhas: typeof linhas }[] = [];
    if (opts.porParcela && nota.duplicatas.length > 1) {
      // N3 (LC 87/96, arts. 20 e 23; Leis 10.637/2002 e 10.833/2003, art. 3º): duplicatas que não somam o vNF →
      // a diferença é entrada/pagamento à vista, uma conta a mais com vencimento na emissão; as contas somam o vNF e
      // o crédito de cada imposto é rateado por valor da conta ÷ vNF, sem descartar centavos.
      const somaDuplicatas = nota.duplicatas.reduce((s, d) => s + d.valor, 0);
      const aVista = nota.totais.nota - somaDuplicatas;
      const parcelas = [...(aVista > 0 ? [{ numero: "", vencimento: nota.emissao, valor: aVista }] : []), ...nota.duplicatas];
      const creditos = creditosDaParcela(linhas, parcelas, Math.max(nota.totais.nota, somaDuplicatas));
      for (const [i, d] of parcelas.entries()) {
        const credito = creditos[i].reduce((s, l) => s + l.precoUnitario, 0);
        const nome = d.numero ? `${titulo} · parcela ${d.numero} de ${nota.duplicatas.length}` : `Entrada/à vista da ${titulo}`;
        const daParcela = [{ descricao: nome, quantidade: 1, precoUnitario: d.valor - credito }, ...creditos[i]];
        const id = await saveDocument({ ...base, dueDate: d.vencimento, reference: caber(d.numero ? `${titulo} · parcela ${d.numero}` : `Entrada/à vista da ${titulo}`, LIMITES.referencia), lines: daParcela.map(linhaDoc) }, "draft", u.userName, tx);
        criadas.push({ id, linhas: daParcela });
      }
    } else {
      const parcelas = nota.duplicatas.length > 1 ? `Parcelas da ${titulo}:\n${nota.duplicatas.map((d) => `${d.numero} · ${formatDate(d.vencimento)} · ${formatBRL(d.valor)}`).join("\n")}` : "";
      const id = await saveDocument({ ...base, dueDate: nota.duplicatas[0]?.vencimento ?? vencimentoPadrao, reference: caber(titulo, LIMITES.referencia), terms: caber(parcelas, LIMITES.observacao), lines: linhas.map(linhaDoc) }, "draft", u.userName, tx);
      criadas.push({ id, linhas });
    }
    const ids = criadas.map((c) => c.id);
    await tx.document.updateMany({ where: { id: { in: ids } }, data: { nfeKey: nota.chave } });
    for (const c of criadas) {
      const historico = [{ action: "Criada da NF-e", detail: `Chave ${nota.chave}` }];
      if (nota.assinatura.situacao === "VALIDA") historico.push({ action: "Assinatura digital conferida", detail: `${nota.assinatura.titular} · ${nota.assinatura.algoritmo} · cadeia até ${nota.assinatura.raiz}` });
      else historico.push({ action: "NF-e sem assinatura digital", detail: AVISO_SEM_ASSINATURA });
      // spec 13 (M1): o protocolo da SEFAZ só conta como autorização quando conferido com a nota assinada
      const p = nota.protocolo;
      if (p.situacao === "AUTORIZADA")
        historico.push({ action: rotuloDaAutorizacao(p), detail: `Protocolo ${p.numero} (cStat ${p.cStat}: ${p.motivo}) · ${p.autorizadora?.nome ?? ""}` });
      else if (p.situacao === "AUSENTE") historico.push({ action: "NF-e sem protocolo de autorização", detail: AVISO_SEM_PROTOCOLO });
      else if (p.situacao === "SEM_ASSINATURA_SEFAZ")
        historico.push({ action: "Protocolo informado no arquivo, sem assinatura da SEFAZ", detail: `Protocolo ${p.numero} (cStat ${p.cStat}: ${p.motivo}). ${AVISO_PROTOCOLO_SEM_ASSINATURA}` });
      else if (p.situacao === "NAO_CONFERIDO") historico.push({ action: "Protocolo da SEFAZ não conferido", detail: avisosDaNFe(nota).at(-1)! });
      else historico.push({ action: "Protocolo da SEFAZ não autoriza a NF-e", detail: avisosDaNFe(nota).at(-1)! });
      // M1: sempre a chave e o link da Consulta Pública (AUTORIZADA é a assinatura de uma autorizadora, não consulta à SEFAZ)
      const consulta = consultaPublicaDaNota(nota);
      historico.push({ action: "Conferir na Consulta Pública da NF-e", detail: `Chave ${consulta.chave} · ${consulta.url}` });
      // N3: em cada conta da nota, o crédito dela e o da nota inteira
      if (aliquota && c.linhas.some((l) => l.credito))
        historico.push({
          action: "Crédito de impostos",
          detail: criadas.length > 1 ? `Nesta conta: ${valorDeCredito(c.linhas)}; na nota: ${valorDeCredito(linhas)} pela alíquota ${aliquota.name}` : `${valorDeCredito(c.linhas)} pela alíquota ${aliquota.name}`,
        });
      for (const h of historico) await tx.history.create({ data: { documentId: c.id, userName: u.userName, ...h } });
    }
    const antes = a.anexo;
    const depois = await tx.attachment.update({ where: { id: attachmentId }, data: { status: "ATTACHED", folder: "", ownerType: "Document", ownerId: ids[0] } });
    await registrar(tx, { entity: "Attachment", entityId: attachmentId, action: "UPDATE", before: antes, after: depois, summary: `Anexado à conta a pagar da ${titulo}: ${antes.fileName}` });
    return ids;
  });
  for (const id of ids.slice(1)) await salvarAnexo({ ownerType: "Document", ownerId: id, fileName: a.anexo.fileName, bytes: a.bytes });
  return ids;
}

/** Fornecedor da nota pelo CNPJ/CPF do emitente; criado (ou marcado como fornecedor) quando preciso. */
async function fornecedorDaNota(tx: Tx, nota: NotaFiscal): Promise<string> {
  const doc = digitos(nota.emitente.documento);
  const candidatos = await tx.contact.findMany({ where: { document: { not: "" } }, select: { id: true, document: true, isSupplier: true } });
  const achado = candidatos.find((c) => digitos(c.document) === doc);
  if (achado) {
    if (!achado.isSupplier) await tx.contact.update({ where: { id: achado.id }, data: { isSupplier: true } });
    return achado.id;
  }
  const novo = await tx.contact.create({ data: { name: nota.emitente.nome || `Emitente ${doc}`, document: doc, isSupplier: true } });
  await registrar(tx, { entity: "Contact", entityId: novo.id, action: "CREATE", after: novo, summary: `Fornecedor criado da NF-e ${nota.numero}` });
  return novo.id;
}

// ---------- Pagamento em lote [X06] ----------

export interface NovoLote {
  bankAccountId: string;
  date: Date;
  reference: string;
  itens: { documentId: string; amount: number }[];
}

/** Próximo número da sequência LOTE (criada na primeira vez). */
async function numeroDoLote(tx: Tx): Promise<string> {
  await tx.sequence.upsert({ where: { type: "LOTE" }, create: { type: "LOTE", prefix: "LOTE", next: 1 }, update: {} });
  return nextNumber(tx, "LOTE");
}

/**
 * Paga várias contas a pagar aprovadas de uma vez: um pagamento (e um lançamento) por conta, como no
 * pagamento avulso, todos ligados ao lote. Valor por conta até o saldo; contas só em reais.
 */
export async function criarLote(input: NovoLote, userName: string): Promise<string> {
  if (!input.itens.length) throw new Error("Escolha pelo menos uma conta a pagar.");
  if (!input.bankAccountId) throw new Error("Escolha a conta bancária do lote.");
  if (new Set(input.itens.map((i) => i.documentId)).size !== input.itens.length) throw new Error("A mesma conta aparece duas vezes no lote.");
  return prisma.$transaction(async (tx) => {
    const docs = await tx.document.findMany({ where: { id: { in: input.itens.map((i) => i.documentId) } } });
    for (const i of input.itens) {
      const d = docs.find((x) => x.id === i.documentId);
      if (!d || d.type !== "BILL" || d.status !== "AUTHORISED") throw new Error(`Só contas a pagar aprovadas entram no lote${d ? ` (${d.number})` : ""}.`);
      if (d.currency !== MOEDA_BASE) throw new Error(`A conta ${d.number} está em ${d.currency}; o lote é só em reais.`);
      if (!Number.isInteger(i.amount) || i.amount <= 0) throw new Error(`Informe o valor a pagar de ${d.number}.`);
      if (i.amount > d.amountDue) throw new Error(`O valor de ${d.number} é maior que o saldo devido (${formatBRL(d.amountDue)}).`);
    }
    const number = await numeroDoLote(tx);
    const total = input.itens.reduce((s, i) => s + i.amount, 0);
    const lote = await tx.batchPayment.create({ data: { number, date: input.date, bankAccountId: input.bankAccountId, reference: input.reference.trim(), total } });
    for (const i of input.itens) {
      const { payment } = await recordPayment({ documentId: i.documentId, amount: i.amount, date: input.date, bankAccountId: input.bankAccountId, reference: input.reference.trim() || number }, userName, tx);
      await tx.payment.update({ where: { id: payment.id }, data: { batchId: lote.id } });
      await tx.history.create({ data: { documentId: i.documentId, userName, action: "Pago em lote", detail: number } });
    }
    await registrar(tx, { entity: "BatchPayment", entityId: lote.id, action: "CREATE", after: lote, summary: `Lote ${number}: ${input.itens.length} conta(s), ${formatBRL(total)}` });
    return lote.id;
  });
}

/** Anula o lote: estorna todos os pagamentos (lançamentos anulados, contas voltam a ficar devidas). */
export async function anularLote(id: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const lote = await tx.batchPayment.findUniqueOrThrow({ where: { id }, include: { payments: true } });
    if (lote.status === "VOIDED") throw new Error("Este lote já foi anulado.");
    // O banco pode ter pago: estornar aqui deixaria o sistema diferente do extrato.
    if (lote.status === "SENT") throw new Error(`O lote ${lote.number} já foi enviado ao banco e não pode ser anulado. Se o banco recusou o arquivo, reabra o lote antes.`);
    if (lote.statementLineId) throw new Error("O lote está conciliado com o extrato. Desfaça a conciliação antes de anular.");
    for (const p of lote.payments) await removePayment(p.id, userName, tx, { peloLote: true });
    const { payments: _p, ...before } = lote;
    const after = await tx.batchPayment.update({ where: { id }, data: { status: "VOIDED" } });
    await registrar(tx, { entity: "BatchPayment", entityId: id, action: "VOID", before, after, summary: `Lote ${lote.number} anulado` });
  });
}

/** O arquivo foi enviado ao banco. */
/**
 * Banco recusou o arquivo: o lote enviado volta a "em aberto" (motivo obrigatório, na auditoria). Daí
 * pode gerar outra remessa ou ser anulado. Lote conciliado com o extrato não é reaberto (o banco pagou).
 */
export async function reabrirLote(id: string, motivo: string, userName: string) {
  const m = motivo.trim();
  if (!m) throw new Error("Informe o motivo da reabertura (ex.: o banco recusou o arquivo).");
  await prisma.$transaction(async (tx) => {
    const before = await tx.batchPayment.findUniqueOrThrow({ where: { id } });
    if (before.status !== "SENT") throw new Error("Só lotes enviados ao banco são reabertos.");
    if (before.statementLineId) throw new Error("O lote está conciliado com o extrato: o banco pagou. Desfaça a conciliação antes.");
    // spec 13: o retorno do banco já confirmou pagamento; reabrir permitiria pagar de novo
    const itens = await tx.batchReturnItem.findMany({ where: { batchId: id }, orderBy: { createdAt: "asc" }, select: { seuNumero: true, status: true } });
    if (bancoAceitouLote(itens)) throw new Error("O banco já aceitou ou confirmou pagamentos deste lote no retorno: o lote não é reaberto.");
    const after = await tx.batchPayment.update({ where: { id }, data: { status: "OPEN", sentAt: null } });
    await registrar(tx, { entity: "BatchPayment", entityId: id, action: "STATUS", before, after, summary: `Lote ${before.number} reaberto por ${userName}: ${m}` });
  });
}

export async function marcarLoteEnviado(id: string, userName: string) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.batchPayment.findUniqueOrThrow({ where: { id } });
    if (before.status !== "OPEN") throw new Error("Só lotes em aberto podem ser marcados como enviados.");
    const after = await tx.batchPayment.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
    await registrar(tx, { entity: "BatchPayment", entityId: id, action: "STATUS", before, after, summary: `Lote ${before.number} enviado ao banco por ${userName}` });
  });
}

function empresaDaRemessa(
  b: { bankCode: string; bankName: string; agency: string; number: string; cnabAgreement: string; cnabCompanyCode: string },
  c: { name: string; legalName: string; cnpj: string; address: string; city: string; state: string; zip: string } | null,
): EmpresaRemessa {
  return {
    nome: c?.legalName || c?.name || "",
    cnpj: c?.cnpj ?? "",
    bancoCodigo: b.bankCode,
    bancoNome: b.bankName,
    agencia: b.agency,
    conta: b.number,
    convenio: b.cnabAgreement,
    codigoEmpresa: b.cnabCompanyCode,
    endereco: c ? { logradouro: c.address, numero: "", complemento: "", cidade: c.city, cep: c.zip, uf: c.state } : undefined,
  };
}

/** Lote no formato da remessa: pagamentos, dados da empresa, dados bancários de cada fornecedor e o que falta. */
export async function dadosDaRemessa(id: string) {
  const lote = await prisma.batchPayment.findUniqueOrThrow({
    where: { id },
    include: { bankAccount: true, payments: { include: { document: { include: { contact: true } } }, orderBy: { document: { number: "asc" } } } },
  });
  const empresa = empresaDaRemessa(lote.bankAccount, await prisma.company.findFirst());
  const fornecedores: Record<string, FavorecidoRemessa> = {};
  for (const p of lote.payments) {
    const c = p.document.contact;
    fornecedores[c.id] = {
      nome: c.name,
      documento: c.document,
      bancoCodigo: c.bankCode,
      agencia: c.bankAgency,
      conta: c.bankAccount,
      tipoConta: c.bankAccountType,
      pixTipo: c.pixKeyType,
      pixChave: c.pixKey,
      endereco: { logradouro: c.billingStreet, numero: "", complemento: "", cidade: c.billingCity, cep: c.billingZip, uf: c.billingState },
    };
  }
  const remessa: LoteRemessa = {
    numero: Number(lote.number.replace(/\D/g, "")) || 1,
    geradoEm: new Date(),
    pagamentos: lote.payments.map((p) => ({ fornecedorId: p.document.contactId, valor: p.amount, data: p.date, seuNumero: p.document.number })),
  };
  return { lote, empresa, fornecedores, remessa, faltas: faltasRemessa(empresa, remessa.pagamentos, fornecedores) };
}

/** Gera o arquivo do lote (CNAB 240 ou CSV de Pix) e grava o nome no lote. */
/** Monta o arquivo de remessa sem gravar nada (download pelo GET). */
export async function montarRemessa(id: string, formato: "CNAB" | "PIX") {
  const d = await dadosDaRemessa(id);
  if (d.lote.status === "VOIDED") throw new Error("Lote anulado não gera remessa.");
  const conteudo = formato === "CNAB" ? cnab240(d.remessa, d.empresa, d.fornecedores) : csvPixLote(d.remessa, d.fornecedores);
  const nome = formato === "CNAB" ? `REMESSA-${d.lote.number}.rem` : `PIX-${d.lote.number}.csv`;
  return { d, nome, conteudo, mime: formato === "CNAB" ? "text/plain" : "text/csv" };
}

/** Gera a remessa e registra no lote o nome do arquivo, com auditoria (POST da tela). */
export async function gerarRemessa(id: string, formato: "CNAB" | "PIX"): Promise<{ nome: string; conteudo: string; mime: string }> {
  const { d, nome, conteudo, mime } = await montarRemessa(id, formato);
  await prisma.$transaction(async (tx) => {
    const { payments: _p, bankAccount: _b, ...before } = d.lote;
    const after = await tx.batchPayment.update({ where: { id }, data: { fileName: nome } });
    await registrar(tx, { entity: "BatchPayment", entityId: id, action: "UPDATE", before, after, summary: `Remessa ${nome} gerada` });
  });
  return { nome, conteudo, mime };
}

// ---------- Retorno do banco [X06] (spec 13, Z3) ----------

export interface ResultadoRetorno {
  confirmados: number;
  rejeitados: number;
  pendentes: number;
  semMudanca: number;
}

const STATUS_DO_RETORNO: Record<SituacaoRetorno, string> = { CONFIRMADO: "CONFIRMED", REJEITADO: "REJECTED", PENDENTE: "PENDING" };
const contagem = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Texto do resultado para a tela e a auditoria: "1 confirmado, 0 rejeitados, 2 agendados". */
export function resumoDoRetorno(r: ResultadoRetorno): string {
  return [contagem(r.confirmados, "confirmado", "confirmados"), contagem(r.rejeitados, "rejeitado", "rejeitados"), contagem(r.pendentes, "agendado", "agendados")].join(", ");
}

/**
 * Importa o retorno CNAB 240 de pagamentos do lote enviado ao banco. Cada pagamento fica confirmado,
 * rejeitado (com o motivo pelos códigos FEBRABAN) ou agendado. Rejeitado estorna o pagamento daquela
 * conta pelo lote (a conta volta a aguardar pagamento) e baixa o total do lote. Tudo numa transação:
 * arquivo que não bate com o lote (banco, empresa, pagamento ou valor) não aplica nada. O mesmo arquivo
 * não entra duas vezes; outro arquivo só aplica o que mudou de situação.
 */
export async function importarRetornoLote(id: string, fileName: string, texto: string, userName: string): Promise<ResultadoRetorno> {
  const retorno = lerRetornoPagamentos(texto);
  const hash = createHash("sha256").update(texto.replace(/\r\n/g, "\n").replace(/\n+$/, "")).digest("hex");
  return prisma.$transaction(async (tx) => {
    const lote = await tx.batchPayment.findUniqueOrThrow({ where: { id }, include: { bankAccount: true, payments: { include: { document: true } } } });
    if (lote.status === "VOIDED") throw new Error("Lote anulado não recebe retorno.");
    if (lote.status !== "SENT") throw new Error("Marque o lote como enviado ao banco antes de importar o retorno.");
    const anterior = await tx.batchReturn.findUnique({ where: { batchId_hash: { batchId: id, hash } } });
    if (anterior) throw new Error(`Este retorno já foi importado em ${formatDate(anterior.createdAt)} (${anterior.fileName}). Nada foi alterado.`);
    if (lote.bankAccount.bankCode && retorno.banco !== lote.bankAccount.bankCode) throw new Error(`O retorno é do banco ${retorno.banco}; a conta do lote é do banco ${lote.bankAccount.bankCode}.`);
    // v11.0: a inscrição pode ser o CNPJ alfanumérico
    const limpo = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^0+/, "");
    const cnpj = limpo((await tx.company.findFirst())?.cnpj ?? "");
    if (cnpj && limpo(retorno.inscricao) !== cnpj) throw new Error(`O retorno é de outra empresa (inscrição ${retorno.inscricao}).`);

    const situacaoAtual = new Map<string, { status: string; amount: number }>();
    for (const i of await tx.batchReturnItem.findMany({ where: { batchId: id }, orderBy: { createdAt: "asc" } })) situacaoAtual.set(i.seuNumero, i);
    const vistos = new Set<string>();
    const planos = retorno.pagamentos.map((p) => {
      if (vistos.has(p.seuNumero)) throw new Error(`O pagamento ${p.seuNumero} aparece duas vezes no retorno.`);
      vistos.add(p.seuNumero);
      const pagamento = lote.payments.find((x) => seuNumeroDaRemessa(x.document.number) === p.seuNumero);
      const ultimo = situacaoAtual.get(p.seuNumero);
      if (!pagamento && ultimo?.status !== "REJECTED") throw new Error(`O pagamento ${p.seuNumero} não é deste lote.`);
      const valorNoLote = pagamento?.amount ?? ultimo!.amount;
      if (p.valor !== valorNoLote) throw new Error(`${p.seuNumero}: valor no retorno ${formatBRL(p.valor)}, no lote ${formatBRL(valorNoLote)}.`);
      return { p, pagamento, ultimo: ultimo?.status, status: STATUS_DO_RETORNO[p.situacao] };
    });
    // O lote conciliado bate com o extrato pelo total: estornar parte dele desfaria a conciliação.
    if (lote.statementLineId && planos.some((x) => x.status === "REJECTED" && x.pagamento)) {
      throw new Error("O lote está conciliado com o extrato. Desfaça a conciliação antes de importar um retorno com pagamentos rejeitados.");
    }

    const r: ResultadoRetorno = { confirmados: 0, rejeitados: 0, pendentes: 0, semMudanca: 0 };
    const importado = await tx.batchReturn.create({ data: { batchId: id, fileName, hash, userName } });
    for (const { p, pagamento, ultimo, status } of planos) {
      // sem efeito: segmento sem ocorrência, mesma situação, pagamento já estornado, ou agendado depois de confirmado
      const semInformacao = status === "PENDING" && !p.ocorrencias.length;
      if (!pagamento || semInformacao || ultimo === status || (ultimo === "CONFIRMED" && status === "PENDING")) {
        r.semMudanca++;
        continue;
      }
      await tx.batchReturnItem.create({
        data: {
          returnId: importado.id,
          batchId: id,
          documentId: pagamento.documentId,
          paymentId: pagamento.id,
          seuNumero: p.seuNumero,
          amount: pagamento.amount,
          status,
          codes: p.ocorrencias.join(" "),
          reason: p.motivo,
          bankReference: p.nossoNumero,
          effectiveDate: p.dataReal,
        },
      });
      if (status === "REJECTED") {
        await removePayment(pagamento.id, userName, tx, { peloLote: true });
        await tx.history.create({ data: { documentId: pagamento.documentId, userName, action: "Pagamento rejeitado pelo banco", detail: `${lote.number}: ${p.motivo}` } });
        r.rejeitados++;
      } else if (status === "CONFIRMED") {
        const detalhe = [lote.number, p.nossoNumero && `nosso número ${p.nossoNumero}`, p.dataReal && `pago em ${formatDate(p.dataReal)}`].filter(Boolean).join(" · ");
        await tx.history.create({ data: { documentId: pagamento.documentId, userName, action: "Pagamento confirmado pelo banco", detail: detalhe } });
        r.confirmados++;
      } else {
        await tx.history.create({ data: { documentId: pagamento.documentId, userName, action: "Pagamento agendado pelo banco", detail: `${lote.number}: ${p.motivo}` } });
        r.pendentes++;
      }
    }
    const { payments: _p, bankAccount: _b, ...before } = lote;
    const after = r.rejeitados
      ? await tx.batchPayment.update({ where: { id }, data: { total: (await tx.payment.aggregate({ where: { batchId: id }, _sum: { amount: true } }))._sum.amount ?? 0 } })
      : before;
    await tx.batchReturn.update({ where: { id: importado.id }, data: { confirmed: r.confirmados, rejected: r.rejeitados, pending: r.pendentes } });
    const semMudanca = r.semMudanca ? `; ${contagem(r.semMudanca, "sem mudança", "sem mudança")}` : "";
    await registrar(tx, { entity: "BatchPayment", entityId: id, action: "UPDATE", before, after, summary: `Retorno ${fileName} importado no lote ${lote.number}: ${resumoDoRetorno(r)}${r.rejeitados ? " (estornados)" : ""}${semMudanca}` });
    return r;
  });
}

// ---------- Comprovante ao fornecedor [X10] ----------

const recebeEmail = (c: { email: string; receivesEmail: boolean }) => !!c.email.trim() && c.receivesEmail;

interface LinhaAviso {
  numero: string;
  valor: number;
  data: Date;
  reference: string;
  contaBancaria: string;
}

/** Enfileira o aviso de pagamento (modelo REMITTANCE): o {link} do modelo sai, entra o detalhe de cada conta. */
async function enfileirarAviso(to: string, linhas: LinhaAviso[], contato: string, relatedType: string, relatedId: string) {
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  const r = await montarEmail("REMITTANCE", { contato, numero: linhas.map((l) => l.numero).join(", "), valor: formatBRL(total), vencimento: formatDate(linhas[0].data), link: "" });
  const detalhe = linhas.map((l) => `${l.numero} · ${formatBRL(l.valor)} · pago em ${formatDate(l.data)} · ${l.contaBancaria}${l.reference ? ` · ref. ${l.reference}` : ""}`);
  const corpo = r.text
    .split("\n")
    .filter((l) => !l.trim().toLowerCase().startsWith("comprovante em"))
    .join("\n");
  const texto = [corpo, "", "Detalhe do pagamento:", ...detalhe].join("\n");
  const html = texto
    .split("\n")
    .map((l) => escaparHtml(l))
    .join("<br>\n");
  return enfileirar({ to, subject: r.subject, text: texto, html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>`, relatedType, relatedId });
}

const numeroComReferencia = (d: { number: string; reference: string }) => `${d.number}${d.reference ? ` (${d.reference})` : ""}`;

/** Aviso de pagamento ao fornecedor de um pagamento avulso. */
export async function enviarComprovante(paymentId: string, userName: string) {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { document: { include: { contact: true } }, bankAccount: { include: { account: true } } } });
  const c = p.document.contact;
  if (p.document.type !== "BILL") throw new Error("Comprovante só de pagamento de conta a pagar.");
  if (!recebeEmail(c)) throw new Error(c.email ? "O fornecedor não recebe e-mails." : "O fornecedor não tem e-mail cadastrado.");
  const m = await enfileirarAviso(c.email, [{ numero: numeroComReferencia(p.document), valor: p.amount, data: p.date, reference: p.reference, contaBancaria: p.bankAccount.account.name }], c.name, "Payment", p.id);
  await prisma.history.create({ data: { documentId: p.documentId, userName, action: "Comprovante enviado", detail: `Para ${c.email}` } });
  void dispararEnvio();
  return m.id;
}

/**
 * Spec 14 (R28): pagamentos do lote que o banco confirmou. Lote conciliado com o extrato: todos (o débito
 * saiu). Lote enviado: os que estão CONFIRMED no último retorno importado. Em aberto ou anulado: nenhum.
 */
export function pagamentosConfirmados<P extends { id: string }>(
  lote: { status: string; statementLineId: string | null; payments: P[] },
  itensRetorno: { paymentId: string; status: string; createdAt: Date }[],
): P[] {
  if (lote.status === "VOIDED") return [];
  if (lote.statementLineId) return lote.payments;
  if (lote.status !== "SENT") return [];
  const ultimo = new Map([...itensRetorno].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((i) => [i.paymentId, i.status]));
  return lote.payments.filter((p) => ultimo.get(p.id) === "CONFIRMED");
}

/** No lote, um aviso por fornecedor com as contas dele já pagas pelo banco; quem não tem e-mail fica de fora. */
export async function enviarComprovantesDoLote(id: string, userName: string): Promise<{ enviados: number; semEmail: number }> {
  const lote = await prisma.batchPayment.findUniqueOrThrow({ where: { id }, include: { bankAccount: { include: { account: true } }, payments: { include: { document: { include: { contact: true } } } } } });
  if (lote.status === "VOIDED") throw new Error("Lote anulado.");
  if (lote.status === "OPEN" && !lote.statementLineId) throw new Error("O lote ainda não foi enviado ao banco: o comprovante sai depois que o banco paga.");
  const confirmados = pagamentosConfirmados(lote, await prisma.batchReturnItem.findMany({ where: { batchId: id } }));
  if (!confirmados.length) throw new Error("Nenhum pagamento deste lote foi confirmado pelo banco ainda. Importe o retorno do banco ou concilie o lote com o extrato.");
  const porFornecedor = new Map<string, typeof lote.payments>();
  for (const p of confirmados) porFornecedor.set(p.document.contactId, [...(porFornecedor.get(p.document.contactId) ?? []), p]);
  let enviados = 0;
  let semEmail = 0;
  for (const ps of porFornecedor.values()) {
    const c = ps[0].document.contact;
    if (!recebeEmail(c)) {
      semEmail++;
      continue;
    }
    const linhas = ps.map((p) => ({ numero: numeroComReferencia(p.document), valor: p.amount, data: p.date, reference: lote.reference || lote.number, contaBancaria: lote.bankAccount.account.name }));
    await enfileirarAviso(c.email, linhas, c.name, "BatchPayment", lote.id);
    for (const p of ps) await prisma.history.create({ data: { documentId: p.documentId, userName, action: "Comprovante enviado", detail: `${lote.number} · para ${c.email}` } });
    enviados++;
  }
  void dispararEnvio();
  return { enviados, semEmail };
}

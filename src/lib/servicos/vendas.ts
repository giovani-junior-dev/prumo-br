// Serviços da spec 05 que gravam documentos: ações em massa, cópia, edição após aprovação,
// recorrência e sinal. Genéricos pelo tipo de documento (a spec 07 reaproveita em compras).
import type { Prisma } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { canTransition } from "@/lib/contabil/status";
import { registrar } from "@/lib/auditoria";
import { applyIntent, avisarRepasseFora, conferirLinhasDeCredito, enviarAoAprovar, DOC_META, linhasParaFatura, docHref, documentSchema, fotoDocumento, montarLinhas, origensDeRepasse, relancarDocumento, saveDocument, type DocumentInput } from "./documentos";
import { liberarRepassesRemovidos } from "./projetos-faturado";
import { contaDeSinal, contaDeSinalFornecedor } from "./sinal";
import { exigirAprovador, podeAprovarAgora } from "./aprovacao";
import { totalParaRegra } from "@/lib/contabil/compras";
import { MOEDA_BASE } from "@/lib/contabil/cambio";
import { registrarMovimento, type OrigemMovimento } from "./estoque";
import { formatBRL } from "@/lib/contabil/dinheiro";
import type { DocType } from "@/lib/contabil/status";
import { addDays, today } from "@/lib/contabil/datas";
import { allowedTaxIds, linhasSemCredito } from "@/lib/documentos/linhas";
import { datasDevidas, ehFrequencia, proximaData } from "@/lib/contabil/recorrencia";
import { LIMITES, caber } from "@/lib/limites";

/**
 * Copia um documento para outro tipo [V23] (fatura, orçamento, nota de crédito, conta a pagar,
 * pedido): rascunho novo com as linhas, emissão hoje e referência "Cópia de FAT-0001". O contato
 * fica quando ele tem o papel do tipo novo (cliente ou fornecedor); senão, `contactId` é obrigatório.
 * Do outro lado (venda ↔ compra) as linhas vão para a conta padrão e perdem a alíquota que não vale.
 */
export async function copiarDocumento(id: string, alvo: DocType, userName: string, opts: { contactId?: string | null } = {}): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const src = await tx.document.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } }, contact: true } });
    const venda = DOC_META[alvo].isSale;
    const mesmoLado = DOC_META[src.type as DocType].isSale === venda;
    const papel = venda ? "cliente" : "fornecedor";
    let contactId = (venda ? src.contact.isCustomer : src.contact.isSupplier) ? src.contactId : null;
    if (opts.contactId) {
      const c = await tx.contact.findUniqueOrThrow({ where: { id: opts.contactId } });
      if (!(venda ? c.isCustomer : c.isSupplier)) throw new Error(`O contato escolhido não é ${papel}.`);
      contactId = c.id;
    }
    if (!contactId) throw new Error(`Escolha o ${papel} da cópia.`);
    const contato = await tx.contact.findUniqueOrThrow({ where: { id: contactId } });
    const empresa = await tx.company.findFirst();
    const permitidas = allowedTaxIds(await tx.taxRate.findMany({ select: { id: true, kind: true } }), venda);
    const hoje = today();
    const prazo = alvo === "QUOTE" ? 30 : (contato.paymentTerms ?? empresa?.invoiceTerms ?? 15);
    // spec 07 e 13 [Z1]: em outra fatura, a despesa repassada seria cobrada duas vezes e fica de fora;
    // nos outros tipos (nota de crédito, orçamento, conta a pagar) vai com a origem, que marca a linha
    // como repasse já cobrado e a deixa de fora quando o documento voltar a ser fatura.
    const base = alvo === "INVOICE" ? await linhasParaFatura(tx, src.lines, src.number) : { linhas: src.lines, aviso: "" };
    // spec 13 (N5): o crédito de impostos só nasce da NF-e; a cópia leva o valor dele de volta às despesas
    const tecnicas = (await tx.taxRate.findMany({ where: { systemKey: { startsWith: "CREDITO_NFE_" } }, select: { id: true } })).map((r) => r.id);
    const linhas = linhasSemCredito(base.linhas, tecnicas);
    const aviso = base.aviso;
    const novoId = await saveDocument(
      {
        type: alvo,
        contactId,
        issueDate: hoje,
        dueDate: alvo === "PURCHASE_ORDER" ? null : addDays(hoje, prazo),
        reference: `Cópia de ${src.number}`,
        taxMode: src.taxMode as "EXCLUSIVE" | "INCLUSIVE" | "NONE",
        currency: src.currency,
        terms: caber(src.terms, LIMITES.observacao),
        projectId: src.projectId,
        themeId: src.themeId,
        lines: linhas.map((l) => ({
          itemId: l.itemId,
          description: caber(l.description, LIMITES.descricao),
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountPct: l.discountPct,
          accountId: mesmoLado ? l.accountId : null,
          taxRateId: l.taxRateId && permitidas.includes(l.taxRateId) ? l.taxRateId : null,
          projectId: l.projectId,
          costCenter: l.costCenter,
          tracking1Id: l.tracking1Id,
          tracking2Id: l.tracking2Id,
          repasseOrigem: alvo === "INVOICE" ? "" : l.repasseOrigem,
        })),
      },
      "draft",
      userName,
      tx,
    );
    await avisarRepasseFora(tx, novoId, aviso, userName);
    const novo = await tx.document.findUniqueOrThrow({ where: { id: novoId } });
    await tx.history.create({ data: { documentId: src.id, userName, action: "Copiado", detail: `Para ${DOC_META[alvo].label.toLowerCase()} ${novo.number}` } });
    await tx.history.create({ data: { documentId: novoId, userName, action: "Copiado de", detail: src.number } });
    return novoId;
  });
}

/**
 * Edita documento aprovado [V25] (fatura, nota de crédito, conta a pagar), no mesmo número: anula o
 * lançamento antigo e lança o novo, refaz o estoque pela diferença e respeita as datas de bloqueio
 * (do lançamento antigo e do novo). Com pagamento, o novo total não pode ficar abaixo do pago.
 */
export async function editarAprovada(input: DocumentInput, userName: string): Promise<string> {
  const data = documentSchema.parse(input);
  if (!data.id) throw new Error("Informe o documento.");
  if (data.dueDate && data.dueDate < data.issueDate) throw new Error("O vencimento não pode ser anterior à emissão.");
  return prisma.$transaction(async (tx) => {
    const cur = await tx.document.findUniqueOrThrow({ where: { id: data.id! }, include: { lines: true } });
    if (!DOC_META[cur.type as DocType].posts || !["AUTHORISED", "PAID"].includes(cur.status)) throw new Error("Só documentos aprovados são editados assim.");
    if (data.type !== cur.type) throw new Error("O tipo do documento não muda na edição.");
    // spec 03: o razão foi lançado na moeda e na cotação da aprovação
    if (data.currency !== cur.currency) throw new Error("A moeda de documento aprovado não muda. Para mudar a moeda, anule e lance de novo.");
    if (data.currency !== MOEDA_BASE && data.exchangeRate != null && data.exchangeRate !== cur.exchangeRate) throw new Error("A cotação de documento aprovado não muda. Para mudar a cotação, anule e lance de novo.");
    if (cur.depositForId) throw new Error("Fatura de sinal não é editada: anule e peça outro sinal.");
    if (cur.lines.some((l) => l.billed)) throw new Error("Esta conta tem linhas já repassadas ao cliente. Anule ou exclua a fatura de repasse antes de editar."); // spec 07
    const before = await fotoDocumento(tx, cur.id);
    await conferirLinhasDeCredito(tx, data); // spec 13: as mesmas regras do crédito da NF-e da edição comum
    const { lineRows, totals } = await montarLinhas(tx, data);
    if (totals.total <= 0) throw new Error("O total precisa ser maior que zero.");
    if (totals.total < cur.amountPaid) throw new Error(`O novo total não pode ser menor que o valor já pago (${formatBRL(cur.amountPaid)}).`);
    // spec 07 [X07]: total maior (em reais) que o aprovado passa de novo pela regra de aprovação
    const novo = { type: cur.type, total: totals.total, currency: data.currency, exchangeRate: data.currency === MOEDA_BASE ? 1 : cur.exchangeRate };
    if (totalParaRegra(novo) > totalParaRegra(cur)) await exigirAprovador(tx, novo);
    const repasses = await origensDeRepasse(tx, cur.id); // spec 07
    await tx.documentLine.deleteMany({ where: { documentId: cur.id } });
    const amountDue = totals.total - cur.amountPaid;
    // spec 03: relança com a cotação gravada na aprovação (o razão é sempre em reais).
    const taxa = data.currency === MOEDA_BASE ? 1 : cur.exchangeRate;
    await tx.document.update({
      where: { id: cur.id },
      data: {
        contactId: data.contactId,
        issueDate: data.issueDate,
        dueDate: data.dueDate,
        reference: data.reference,
        taxMode: data.taxMode,
        currency: data.currency,
        title: data.title,
        terms: data.terms,
        projectId: data.projectId || null,
        themeId: data.themeId || null,
        exchangeRate: taxa,
        subtotal: totals.subtotal,
        taxTotal: totals.taxTotal,
        total: totals.total,
        amountDue,
        status: amountDue === 0 ? "PAID" : "AUTHORISED",
        lines: { create: lineRows },
      },
    });
    await liberarRepassesRemovidos(tx, cur.id, repasses); // spec 07: linha de repasse que saiu volta ao "a faturar"
    await relancarDocumento(tx, cur.id);
    await estoqueDaEdicao(tx, cur, lineRows, data.issueDate);
    await tx.history.create({ data: { documentId: cur.id, userName, action: "Editada após aprovação", detail: `Total ${formatBRL(cur.total)} → ${formatBRL(totals.total)}` } });
    await registrar(tx, { entity: "Document", entityId: cur.id, action: "UPDATE", before, after: await fotoDocumento(tx, cur.id), summary: "Editado após aprovação" });
    return cur.id;
  });
}

/**
 * Rotina faturas:recorrentes [V10]: para cada documento recorrente (fatura ou conta a pagar) ativo,
 * gera os documentos devidos até `hoje` — inclusive os atrasados, um por período —, aplica a ação
 * (rascunho, aprovar, aprovar e enviar), avança a próxima data e para no fim. Idempotente:
 * (generatedFromId, issueDate) é único, e o que já existe para a data não é gerado de novo.
 */
export async function gerarRecorrentes(hoje: Date, userName = "Sistema"): Promise<{ gerados: number; erros: string[] }> {
  const modelos = await prisma.document.findMany({
    where: { recurring: true, recurringPaused: false, type: { in: ["INVOICE", "BILL"] }, status: { not: "VOIDED" }, nextRunDate: { not: null, lte: hoje } },
    include: { lines: { orderBy: { position: "asc" } }, contact: true },
    orderBy: { nextRunDate: "asc" },
  });
  const empresa = await prisma.company.findFirst();
  let gerados = 0;
  const erros: string[] = [];
  for (const m of modelos) {
    const freq = ehFrequencia(m.frequency) ? m.frequency : "MENSAL";
    const dia = m.issueDate.getUTCDate();
    const { datas, proxima } = datasDevidas(m.nextRunDate!, freq, hoje, { fim: m.endDate, dia });
    try {
      for (const data of datas) {
        const existe = await prisma.document.findFirst({ where: { generatedFromId: m.id, issueDate: data }, select: { id: true } });
        if (!existe) {
          await gerarUma(m, data, empresa?.invoiceTerms ?? 15, userName);
          gerados++;
        }
        await prisma.document.update({ where: { id: m.id }, data: { nextRunDate: proximaData(data, freq, dia) } });
      }
      if (m.endDate && proxima.getTime() > m.endDate.getTime()) await prisma.document.update({ where: { id: m.id }, data: { nextRunDate: null } });
    } catch (e) {
      erros.push(`${m.number}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { gerados, erros };
}

type Modelo = Prisma.DocumentGetPayload<{ include: { lines: true; contact: true } }>;

/** Gera um documento do modelo recorrente na data, numa transação (com a ação de aprovar, se for o caso). */
async function gerarUma(m: Modelo, data: Date, prazoEmpresa: number, userName: string) {
  const intent = m.recurringAction === "DRAFT" ? "draft" : m.recurringAction === "APPROVE_SEND" && m.type === "INVOICE" ? "approve_send" : "approve";
  await prisma.$transaction(async (tx) => {
    // spec 13 [Z1, B1]: modelo recorrente antigo com linha de repasse não cobra a despesa de novo
    const { linhas, aviso } = m.type === "INVOICE" ? await linhasParaFatura(tx, m.lines, m.number) : { linhas: m.lines, aviso: "" };
    // spec 13 (N6): modelo antigo com crédito da NF-e: a conta gerada não repete o crédito
    const tecnicas = (await tx.taxRate.findMany({ where: { systemKey: { startsWith: "CREDITO_NFE_" } }, select: { id: true } })).map((r) => r.id);
    const id: string = await saveDocument(
      {
        type: m.type as DocType,
        contactId: m.contactId,
        issueDate: data,
        dueDate: addDays(data, m.dueDays ?? m.contact.paymentTerms ?? prazoEmpresa),
        reference: caber(m.reference, LIMITES.referencia),
        taxMode: m.taxMode as "EXCLUSIVE" | "INCLUSIVE" | "NONE",
        currency: m.currency,
        title: caber(m.title, LIMITES.assunto),
        terms: caber(m.terms, LIMITES.observacao),
        projectId: m.projectId,
        themeId: m.themeId,
        lines: linhasSemCredito(linhas, tecnicas).map((l) => ({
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
        })),
      },
      "draft",
      userName,
      tx,
    );
    await tx.document.update({ where: { id }, data: { generatedFromId: m.id } });
    await tx.history.create({ data: { documentId: id, userName, action: "Gerado pela recorrência", detail: m.number } });
    await avisarRepasseFora(tx, id, aviso, userName); // spec 13 [Z1, B1]
    // spec 07 [X07]: conta a pagar que a regra manda outro aprovar sai enviada para aprovação
    let acao: typeof intent | "submit" = intent;
    if (acao !== "draft" && !(await podeAprovarAgora(tx, await tx.document.findUniqueOrThrow({ where: { id } })))) {
      acao = "submit";
      await tx.history.create({ data: { documentId: id, userName, action: "Não aprovado pela recorrência", detail: "A regra de aprovação exige outro aprovador." } });
    }
    if (acao !== "draft") await applyIntent(tx, id, acao, userName);
    return id;
  }).then(async (id) => {
    if (intent === "approve_send") await enviarAoAprovar(id, userName);
  });
}

/** Sinal [X05]: orçamento aceito, fatura ainda não aprovada ou (spec 07) pedido de compra em aberto. */
export function podePedirSinal(d: { type: string; status: string; depositForId: string | null }): boolean {
  return (
    (d.type === "QUOTE" && d.status === "ACCEPTED") ||
    (d.type === "INVOICE" && ["DRAFT", "SUBMITTED"].includes(d.status) && !d.depositForId) ||
    (d.type === "PURCHASE_ORDER" && ["DRAFT", "SUBMITTED", "AUTHORISED"].includes(d.status))
  );
}

/**
 * Pede sinal [X05] de orçamento aceito ou de fatura ainda não aprovada: valor ou percentual do total.
 * Gera e aprova a fatura de sinal (D Clientes a receber, C 2.1.08 Adiantamentos de clientes), ligada
 * ao documento por depositForId. Os sinais pagos são descontados na fatura final (aplicarSinais).
 */
export async function pedirSinal(id: string, opts: { valor?: number | null; percentual?: number | null }, userName: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const src = await tx.document.findUniqueOrThrow({ where: { id } });
    if (!podePedirSinal(src)) throw new Error("Peça o sinal de orçamento aceito ou de fatura ainda não aprovada."); // spec 07: ou de pedido de compra em aberto
    const compra = src.type === "PURCHASE_ORDER"; // spec 07: sinal pago ao fornecedor
    const valor = opts.valor ?? (opts.percentual ? Math.round((src.total * opts.percentual) / 100) : 0);
    if (!valor || valor <= 0) throw new Error("Informe o valor ou o percentual do sinal.");
    const ja = await tx.document.aggregate({ where: { depositForId: src.id, status: { not: "VOIDED" } }, _sum: { total: true } });
    const aberto = src.total - (ja._sum.total ?? 0);
    if (valor > aberto) throw new Error(`O sinal não pode passar do valor em aberto do documento (${formatBRL(Math.max(0, aberto))}).`);
    const conta = compra ? await contaDeSinalFornecedor(tx) : await contaDeSinal(tx);
    const hoje = today();
    const label = DOC_META[src.type as DocType].label.toLowerCase();
    const sinalId = await saveDocument(
      {
        type: compra ? "BILL" : "INVOICE",
        contactId: src.contactId,
        issueDate: hoje,
        dueDate: hoje,
        reference: `Sinal de ${src.number}`,
        taxMode: "NONE",
        currency: src.currency,
        projectId: src.projectId,
        themeId: src.themeId,
        lines: [{ description: `Sinal de ${label} ${src.number}`, quantity: 1, unitPrice: valor, accountId: conta }],
      },
      "draft",
      userName,
      tx,
    );
    await tx.document.update({ where: { id: sinalId }, data: { depositForId: src.id } });
    await applyIntent(tx, sinalId, "approve", userName);
    const sinal = await tx.document.findUniqueOrThrow({ where: { id: sinalId } });
    await tx.history.create({ data: { documentId: src.id, userName, action: "Sinal pedido", detail: `${sinal.number} · ${formatBRL(valor)}` } });
    return sinalId;
  });
}

/**
 * Estoque na edição após aprovação (spec 06): um movimento por item com a diferença entre as linhas
 * antigas e as novas, pelo registrarMovimento. Venda baixa; compra e devolução repõem.
 */
async function estoqueDaEdicao(
  tx: Tx,
  cur: { id: string; type: string; number: string; taxMode: string; lines: { itemId: string | null; quantity: number }[] },
  novas: { itemId: string | null; quantity: number; lineAmount: number; taxAmount: number }[],
  data: Date,
) {
  const sinal = cur.type === "INVOICE" ? -1 : 1;
  const soma = (ls: { itemId: string | null; quantity: number }[]) => ls.reduce((m, l) => (l.itemId ? m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.quantity) : m), new Map<string, number>());
  const antes = soma(cur.lines);
  const depois = soma(novas);
  for (const itemId of new Set([...antes.keys(), ...depois.keys()])) {
    const diferenca = (depois.get(itemId) ?? 0) - (antes.get(itemId) ?? 0);
    if (!diferenca) continue;
    const linha = novas.find((l) => l.itemId === itemId && l.quantity > 0);
    const liquido = linha ? (cur.taxMode === "INCLUSIVE" ? linha.lineAmount - linha.taxAmount : linha.lineAmount) : 0;
    await registrarMovimento(tx, {
      itemId,
      date: data,
      quantity: sinal * diferenca,
      unitCost: cur.type === "BILL" && linha ? Math.round(liquido / linha.quantity) : null,
      sourceType: cur.type as OrigemMovimento,
      sourceId: cur.id,
      note: `Edição após aprovação: ${DOC_META[cur.type as DocType].label} ${cur.number}`,
    });
  }
}

/** Endereço do editor vazio de cada tipo ("Salvar e criar outra"). */
export function hrefNovo(type: DocType): string {
  if (type === "CREDIT_NOTE") return "/vendas/faturas/nova?tipo=nota";
  const base = DOC_META[type].base;
  return `${base}/${type === "QUOTE" || type === "PURCHASE_ORDER" ? "novo" : "nova"}`;
}

/**
 * Para onde ir depois de salvar [V19]: "nova" abre o editor vazio; "proxima" abre o próximo
 * documento aguardando aprovação (por emissão; faturas e notas de crédito juntas), ou a aba
 * Aguardando aprovação quando não há. Sem `then`, o próprio documento.
 */
export async function destinoDepoisDeSalvar(type: DocType, id: string, then: string): Promise<string> {
  if (then === "nova") return hrefNovo(type);
  if (then === "proxima") {
    const tipos = type === "INVOICE" || type === "CREDIT_NOTE" ? ["INVOICE", "CREDIT_NOTE"] : [type];
    const prox = await prisma.document.findFirst({ where: { type: { in: tipos }, status: "SUBMITTED", id: { not: id } }, orderBy: [{ issueDate: "asc" }, { number: "asc" }] });
    return prox ? docHref(prox) : `${DOC_META[type].base}?aba=aprovacao`;
  }
  return docHref({ id, type });
}

export type OperacaoEmMassa = "recusar" | "faturado";

const ROTULO_MASSA: Record<OperacaoEmMassa, { para: string; acao: string; feito: string }> = {
  recusar: { para: "DECLINED", acao: "Marcado como recusado", feito: "recusado(s)" },
  faturado: { para: "INVOICED", acao: "Marcado como faturado", feito: "marcado(s) como faturado(s)" },
};

/** Recusa ou marca como faturados vários orçamentos; os que o status não permite ficam de fora. */
export async function orcamentosEmMassa(ids: string[], op: OperacaoEmMassa, userName: string): Promise<{ feitos: number; ignorados: number; mensagem: string }> {
  const r = ROTULO_MASSA[op];
  let feitos = 0;
  await prisma.$transaction(async (tx: Tx) => {
    const docs = await tx.document.findMany({ where: { id: { in: ids }, type: "QUOTE" } });
    for (const d of docs) {
      if (!canTransition("QUOTE", d.status, r.para)) continue;
      const before = await fotoDocumento(tx, d.id);
      await tx.document.update({ where: { id: d.id }, data: { status: r.para } });
      await tx.history.create({ data: { documentId: d.id, userName, action: r.acao, detail: "Ação em massa" } });
      await registrar(tx, { entity: "Document", entityId: d.id, action: "STATUS", before, after: await fotoDocumento(tx, d.id) });
      feitos++;
    }
  });
  const ignorados = ids.length - feitos;
  const mensagem = `${feitos} orçamento(s) ${r.feito}.` + (ignorados ? ` ${ignorados} ignorado(s): o status não permite.` : "");
  return { feitos, ignorados, mensagem };
}

export interface DadosRecorrencia {
  frequency: string;
  nextRunDate: Date | null;
  endDate: Date | null;
  recurringAction: string;
  dueDays: number | null;
}

/** Edita só a programação da recorrência (aba Recorrentes e detail), em qualquer status. */
export async function alterarRecorrencia(id: string, d: DadosRecorrencia, userName: string) {
  if (!ehFrequencia(d.frequency)) throw new Error("Frequência inválida.");
  if (!["DRAFT", "APPROVE", "APPROVE_SEND"].includes(d.recurringAction)) throw new Error("Ação inválida.");
  if (d.nextRunDate && d.endDate && d.endDate < d.nextRunDate) throw new Error("O fim não pode ser antes da próxima emissão.");
  await prisma.$transaction(async (tx) => {
    const before = await fotoDocumento(tx, id);
    const cur = await tx.document.findUniqueOrThrow({ where: { id } });
    if (!cur.recurring) throw new Error("Este documento não é recorrente.");
    await tx.document.update({
      where: { id },
      data: { frequency: d.frequency, nextRunDate: d.nextRunDate, endDate: d.endDate, recurringAction: cur.type === "INVOICE" ? d.recurringAction : d.recurringAction.replace("APPROVE_SEND", "APPROVE"), dueDays: d.dueDays },
    });
    await tx.history.create({ data: { documentId: id, userName, action: "Recorrência alterada" } });
    await registrar(tx, { entity: "Document", entityId: id, action: "UPDATE", before, after: await fotoDocumento(tx, id), summary: "Recorrência alterada" });
  });
}

/** Pausa ou retoma a recorrência. */
export async function pausarRecorrencia(id: string, userName: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const cur = await tx.document.findUniqueOrThrow({ where: { id } });
    if (!cur.recurring) throw new Error("Este documento não é recorrente.");
    await tx.document.update({ where: { id }, data: { recurringPaused: !cur.recurringPaused } });
    await tx.history.create({ data: { documentId: id, userName, action: cur.recurringPaused ? "Recorrência retomada" : "Recorrência pausada" } });
    await registrar(tx, { entity: "Document", entityId: id, action: "STATUS", summary: cur.recurringPaused ? "Recorrência retomada" : "Recorrência pausada" });
    return !cur.recurringPaused;
  });
}

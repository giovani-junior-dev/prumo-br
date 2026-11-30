// Cobrança [V21, V08, V09]: envio de documento por e-mail (com PDF e link público), extratos de
// cliente e lembretes automáticos. Tudo passa pela caixa de saída da spec 02 (enfileirar).
// Genérico pelo tipo de documento: a spec 07 reaproveita para pedido de compra e aviso de pagamento.
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ZodError } from "zod";
import { prisma } from "@/lib/db";
import { dispararEnvio, enfileirar, montarEmail } from "@/lib/email";
import { CHAVES_MODELO, ROTULO_MODELO, renderModelo, type ChaveModelo } from "@/lib/email/modelos";
import { pastaAnexos } from "@/lib/anexos";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, formatDate, today } from "@/lib/contabil/datas";
import type { DocType } from "@/lib/contabil/status";
import { DOC_META } from "./documentos";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { linkDoDocumento, urlPublica } from "./link-publico";
import { pdfDoDocumento } from "@/lib/documentos/pdf";
import { garantirTemaPadrao } from "@/lib/documentos/temas";
import { extratoToPdf } from "@/lib/documentos/extrato-pdf";
import { lembreteDevido, montarExtrato, TOLERANCIA_LEMBRETE, type Extrato, type MovimentoExtrato } from "@/lib/contabil/cobranca";
import { anexosDaNota } from "@/lib/nota/servico";

/** Modelo de e-mail de cada tipo de documento. */
const MODELO_DO_TIPO: Partial<Record<DocType, ChaveModelo>> = { INVOICE: "INVOICE", CREDIT_NOTE: "CREDIT_NOTE", QUOTE: "QUOTE", PURCHASE_ORDER: "PURCHASE_ORDER" };

/** Status em que cada tipo pode ser enviado. */
const ENVIAVEL: Partial<Record<DocType, string[]>> = {
  INVOICE: ["AUTHORISED", "PAID"],
  CREDIT_NOTE: ["AUTHORISED", "PAID"],
  QUOTE: ["DRAFT", "SENT", "ACCEPTED"],
  PURCHASE_ORDER: ["AUTHORISED", "BILLED"],
};

/** Variáveis do modelo para o documento. O {link} fica para o envio (o link público pode nem existir ainda). */
function variaveis(doc: { number: string; type: string; total: number; amountDue: number; dueDate: Date | null; contact: { name: string } }) {
  const devido = doc.type === "INVOICE" && doc.amountDue > 0 ? doc.amountDue : doc.total;
  return { contato: doc.contact.name, numero: doc.number, valor: formatBRL(devido), vencimento: formatDate(doc.dueDate), link: "{link}" };
}

/** Diálogo Enviar: para (e-mail do contato), assunto e texto do modelo (spec 02), já preenchidos. */
export async function rascunhoDeEnvio(documentId: string) {
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, include: { contact: true } });
  const chave = MODELO_DO_TIPO[doc.type as DocType];
  if (!chave) throw new Error("Este tipo de documento não é enviado por e-mail.");
  const r = await montarEmail(chave, variaveis(doc));
  return { to: doc.contact.email, cc: "", subject: r.subject, body: r.text };
}

/** Texto final: {link} vira o endereço público; sem link, some a linha que o citava. */
function comLink(texto: string, url: string | null) {
  if (url) return texto.replaceAll("{link}", url);
  return texto
    .split("\n")
    .filter((l) => !l.includes("{link}"))
    .join("\n");
}

/**
 * Grava o PDF já gerado numa pasta própria para anexar na mensagem (a caixa de saída aceita caminho de
 * arquivo). A pasta só nasce depois do PDF pronto e sai se a gravação falhar: nada fica vazio no storage.
 */
async function gravarAnexo(nome: string, pdf: Uint8Array): Promise<string> {
  const pasta = path.join(pastaAnexos(), "emails", randomUUID());
  await mkdir(pasta, { recursive: true });
  const arquivo = path.join(pasta, nome);
  try {
    await writeFile(arquivo, pdf);
  } catch (e) {
    await rm(pasta, { recursive: true, force: true });
    throw e;
  }
  return arquivo;
}

/** PDF do documento como anexo da mensagem. */
const pdfParaAnexo = async (documentId: string, numero: string) => gravarAnexo(`${numero.replace(/[^\w.-]/g, "_")}.pdf`, await pdfDoDocumento(documentId));

/** Enfileira com os PDFs já gravados; se não der, apaga a pasta de cada um (nada fica órfão no storage). */
async function comAnexos<T>(anexos: string[], enfileirarMensagem: () => Promise<T>): Promise<T> {
  try {
    return await enfileirarMensagem();
  } catch (e) {
    await Promise.all(anexos.map((a) => rm(path.dirname(a), { recursive: true, force: true })));
    throw e;
  }
}

/** Motivo legível da falha (o ZodError do enfileirar traz a mensagem em `issues`). */
const motivoDoErro = (e: unknown) => (e instanceof ZodError ? e.issues.map((i) => i.message).join(" ") : e instanceof Error ? e.message : String(e));

export interface EnvioDocumento {
  documentId: string;
  to: string;
  cc?: string;
  subject: string;
  body: string;
  anexarPdf: boolean;
  incluirLink: boolean;
}

/**
 * Envia o documento [V21]: enfileira a mensagem (com PDF e link público, se pedidos), marca
 * `sentAt`, passa orçamento em rascunho para Enviado e grava "Enviada por e-mail" no histórico.
 */
export async function enviarDocumento(e: EnvioDocumento, userName: string, base?: string) {
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: e.documentId }, include: { contact: true } });
  const type = doc.type as DocType;
  if (!MODELO_DO_TIPO[type]) throw new Error("Este tipo de documento não é enviado por e-mail.");
  if (!ENVIAVEL[type]?.includes(doc.status)) throw new Error("Aprove o documento antes de enviar.");
  const baseFinal = base ?? (await enderecoDoSistema());
  const url = e.incluirLink ? urlPublica((await linkDoDocumento(doc.id)).token, baseFinal) : null;
  const r = renderModelo({ subject: comLink(e.subject, url), body: comLink(e.body, url) }, variaveis(doc));
  const anexosPdf = e.anexarPdf ? [await pdfParaAnexo(doc.id, doc.number)] : [];
  const anexosNota = type === "INVOICE" ? await anexosDaNota(doc.id) : [];
  const anexos = [...anexosPdf, ...anexosNota];
  const id = await comAnexos(anexosPdf, () =>
    prisma.$transaction(async (tx) => {
      const m = await enfileirar({ to: e.to, cc: e.cc, subject: r.subject, html: r.html, text: r.text, attachments: anexos, relatedType: "Document", relatedId: doc.id }, tx);
      await tx.document.update({ where: { id: doc.id }, data: { sentAt: new Date(), ...(type === "QUOTE" && doc.status === "DRAFT" ? { status: "SENT" } : {}) } });
      await tx.history.create({ data: { documentId: doc.id, userName, action: "Enviada por e-mail", detail: `Para ${e.to}` } });
      return m.id;
    }),
  );
  void dispararEnvio();
  return id;
}

/** Contato que pode receber: tem e-mail e não pediu para ficar sem. */
const recebe = (c: { email: string; receivesEmail: boolean }) => !!c.email.trim() && c.receivesEmail;

/**
 * Envio com o padrão (e-mail do contato, modelo, PDF e link). Usado por "Aprovar e enviar", pela
 * recorrência e pelo envio em massa. Contato sem e-mail: não envia e avisa no histórico.
 */
export async function enviarDocumentoPadrao(documentId: string, userName: string, base?: string): Promise<boolean> {
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, include: { contact: true } });
  if (!recebe(doc.contact)) {
    await prisma.history.create({ data: { documentId, userName, action: "Não enviada", detail: doc.contact.email ? "O contato não recebe e-mails" : "Contato sem e-mail" } });
    return false;
  }
  const r = await rascunhoDeEnvio(documentId);
  await enviarDocumento({ documentId, to: r.to, subject: r.subject, body: r.body, anexarPdf: true, incluirLink: DOC_META[doc.type as DocType].isSale }, userName, base ?? (await enderecoDoSistema()));
  return true;
}

/**
 * Envio em massa a partir da lista: manda os que podem; os outros ficam de fora. Um envio que falha
 * (ex.: e-mail do contato inválido) fica no histórico do documento e em `falhas`; o laço segue.
 */
export async function enviarEmMassa(ids: string[], userName: string, base?: string): Promise<{ enviadas: number; ignoradas: number; falhas: string[] }> {
  const baseFinal = base ?? (await enderecoDoSistema());
  let enviadas = 0;
  const falhas: string[] = [];
  for (const id of ids) {
    const doc = await prisma.document.findUnique({ where: { id }, include: { contact: true } });
    if (!doc || !recebe(doc.contact) || !ENVIAVEL[doc.type as DocType]?.includes(doc.status)) continue;
    try {
      await enviarDocumentoPadrao(id, userName, baseFinal);
      enviadas++;
    } catch (e) {
      const detail = `Para ${doc.contact.email}: ${motivoDoErro(e)}`;
      falhas.push(`${doc.number}: ${detail}`);
      await prisma.history.create({ data: { documentId: id, userName, action: "Não enviada", detail } });
    }
  }
  return { enviadas, ignoradas: ids.length - enviadas - falhas.length, falhas };
}

// ---------- Extratos de cliente [V08] ----------
export type TipoExtrato = "ATIVIDADE" | "ABERTO";

/** Movimentos do cliente na conta Clientes a receber (razão efetivado): + aumenta o devido. */
async function movimentosDoCliente(contactId: string): Promise<MovimentoExtrato[]> {
  const ar = await prisma.account.findUniqueOrThrow({ where: { systemKey: "AR" } });
  const linhas = await prisma.journalLine.findMany({
    where: { accountId: ar.id, contactId, journal: { status: "POSTED" } },
    include: { journal: { select: { date: true, narration: true, sourceType: true, createdAt: true } } },
    orderBy: [{ journal: { date: "asc" } }, { journal: { createdAt: "asc" } }],
  });
  const docs = await prisma.document.findMany({ where: { id: { in: [...new Set(linhas.map((l) => l.documentId).filter((x): x is string => !!x))] } }, select: { id: true, number: true } });
  const numero = new Map(docs.map((d) => [d.id, d.number]));
  const rotulo: Record<string, string> = { INVOICE: "Fatura", CREDIT_NOTE: "Nota de crédito", PAYMENT: "Pagamento", ALLOCATION: "Crédito aplicado" };
  return linhas.map((l) => ({
    data: l.journal.date,
    numero: (l.documentId && numero.get(l.documentId)) || "",
    descricao: rotulo[l.journal.sourceType] ?? l.journal.narration,
    valor: l.debit - l.credit,
  }));
}

/**
 * Extrato do cliente: ATIVIDADE (saldo inicial, faturas, notas, pagamentos e saldo final no período)
 * ou ABERTO (só o que ele deve hoje, por vencimento, com as notas de crédito em aberto abatendo).
 */
export async function extratoDoCliente(contactId: string, tipo: TipoExtrato, inicio: Date, fim: Date): Promise<Extrato> {
  if (tipo === "ATIVIDADE") return montarExtrato(await movimentosDoCliente(contactId), inicio, fim);
  const abertos = await prisma.document.findMany({
    where: { contactId, type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: "AUTHORISED", amountDue: { gt: 0 } },
    orderBy: [{ dueDate: "asc" }, { number: "asc" }],
  });
  let saldo = 0;
  const linhas = abertos.map((d) => {
    const valor = d.type === "CREDIT_NOTE" ? -d.amountDue : d.amountDue;
    saldo += valor;
    return { data: d.dueDate ?? d.issueDate, numero: d.number, descricao: d.type === "CREDIT_NOTE" ? "Nota de crédito" : `Fatura emitida em ${formatDate(d.issueDate)}`, valor, saldo };
  });
  return { saldoInicial: 0, linhas, saldoFinal: saldo };
}

/** Clientes do extrato: com saldo em aberto, todos ou de um grupo. */
export async function clientesDoExtrato(filtro: "saldo" | "todos" | "grupo", grupo?: string) {
  const base = { isCustomer: true, archived: false, ...(filtro === "grupo" ? { group: grupo || "" } : {}) };
  if (filtro !== "saldo") return prisma.contact.findMany({ where: base, orderBy: { name: "asc" } });
  const comSaldo = await prisma.document.groupBy({ by: ["contactId"], where: { type: "INVOICE", status: "AUTHORISED", amountDue: { gt: 0 } } });
  return prisma.contact.findMany({ where: { ...base, id: { in: comSaldo.map((x) => x.contactId) } }, orderBy: { name: "asc" } });
}

/** PDF do extrato do cliente. */
export async function pdfDoExtrato(contactId: string, tipo: TipoExtrato, inicio: Date, fim: Date): Promise<Uint8Array> {
  const [c, empresa, tema, e] = await Promise.all([
    prisma.contact.findUniqueOrThrow({ where: { id: contactId } }),
    prisma.company.findFirstOrThrow(),
    garantirTemaPadrao(),
    extratoDoCliente(contactId, tipo, inicio, fim),
  ]);
  return extratoToPdf({
    empresa: { nome: empresa.legalName, cnpj: empresa.cnpj, endereco: `${empresa.address} · ${empresa.city}/${empresa.state}`, cor: tema.color },
    cliente: { nome: c.name, documento: c.document, endereco: [c.billingStreet, c.billingCity, c.billingState].filter(Boolean).join(", ") },
    titulo: tipo === "ATIVIDADE" ? "Extrato de atividade" : "Extrato de valores em aberto",
    periodo: tipo === "ATIVIDADE" ? `${formatDate(inicio)} a ${formatDate(fim)}` : `Posição em ${formatDate(today())}`,
    tipo,
    extrato: e,
  });
}

/** Envia o extrato pelo modelo STATEMENT, com o PDF anexado. Devolve o id da mensagem. */
export async function enviarExtrato(p: { contactId: string; tipo: TipoExtrato; inicio: Date; fim: Date }, userName: string) {
  const c = await prisma.contact.findUniqueOrThrow({ where: { id: p.contactId } });
  if (!recebe(c)) throw new Error(`${c.name} não tem e-mail ou não recebe e-mails.`);
  const e = await extratoDoCliente(p.contactId, p.tipo, p.inicio, p.fim);
  const aberto = await extratoDoCliente(p.contactId, "ABERTO", p.inicio, p.fim);
  const r = await montarEmail("STATEMENT", { contato: c.name, valor: formatBRL(aberto.saldoFinal), vencimento: "", link: "" });
  const arquivo = await gravarAnexo(`extrato-${formatDate(today()).replaceAll("/", "-")}.pdf`, await pdfDoExtrato(p.contactId, p.tipo, p.inicio, p.fim));
  const m = await comAnexos([arquivo], () => enfileirar({ to: c.email, subject: r.subject, html: r.html, text: r.text, attachments: [arquivo], relatedType: "Contact", relatedId: c.id }));
  await prisma.note.create({ data: { contactId: c.id, userName, text: `Extrato ${p.tipo === "ATIVIDADE" ? "de atividade" : "em aberto"} enviado para ${c.email} (saldo ${formatBRL(e.saldoFinal)}).` } });
  void dispararEnvio();
  return m.id;
}

// ---------- Lembretes automáticos [V09] ----------
/**
 * Rotina faturas:lembretes: para cada regra ativa, as faturas aprovadas com saldo cuja data da regra
 * (vencimento + dias) é hoje ou foi até 3 dias atrás, de contatos com e-mail que recebem e não
 * desligaram os lembretes. ReminderLog (fatura, regra) garante que cada lembrete sai uma vez.
 * Um lembrete que falha (ex.: e-mail do contato inválido) grava o motivo no histórico da fatura, sem
 * repetir o mesmo aviso a cada rodada, e os outros seguem; a rodada seguinte tenta de novo.
 */
export async function enviarLembretes(hoje: Date, base?: string): Promise<{ enviados: number; falhas: string[] }> {
  const baseFinal = base ?? (await enderecoDoSistema());
  const regras = await prisma.reminderRule.findMany({ where: { active: true }, orderBy: { days: "asc" } });
  let enviados = 0;
  const falhas: string[] = [];
  for (const r of regras) {
    const ate = addDays(hoje, -r.days);
    const desde = addDays(ate, -TOLERANCIA_LEMBRETE);
    const faturas = await prisma.document.findMany({
      where: {
        type: "INVOICE",
        status: "AUTHORISED",
        amountDue: { gt: 0 },
        dueDate: { gte: desde, lte: ate },
        contact: { receivesEmail: true, remindersOff: false, email: { not: "" } },
      },
      include: { contact: true },
    });
    for (const f of faturas) {
      if (!f.dueDate || !lembreteDevido(f.dueDate, r.days, hoje)) continue;
      if (await prisma.reminderLog.findUnique({ where: { documentId_ruleId: { documentId: f.id, ruleId: r.id } } })) continue;
      const chave = (CHAVES_MODELO as readonly string[]).includes(r.templateKey) ? (r.templateKey as ChaveModelo) : "REMINDER_1";
      try {
        const url = urlPublica((await linkDoDocumento(f.id)).token, baseFinal);
        const m = await montarEmail(chave, { ...variaveis(f), link: url });
        const anexo = await pdfParaAnexo(f.id, f.number);
        await comAnexos([anexo], () =>
          prisma.$transaction(async (tx) => {
            await tx.reminderLog.create({ data: { documentId: f.id, ruleId: r.id } });
            await enfileirar({ to: f.contact.email, subject: m.subject, html: m.html, text: m.text, attachments: [anexo], relatedType: "Document", relatedId: f.id }, tx);
            await tx.history.create({ data: { documentId: f.id, userName: "Sistema", action: "Lembrete na caixa de saída", detail: `${ROTULO_MODELO[chave]} · para ${f.contact.email}` } });
          }),
        );
        enviados++;
      } catch (e) {
        // Outra execução gravou o mesmo lembrete ao mesmo tempo: não manda de novo.
        if ((e as { code?: string }).code === "P2002") continue;
        const detail = `${ROTULO_MODELO[chave]} · para ${f.contact.email}: ${motivoDoErro(e)}`;
        falhas.push(`${f.number}: ${detail}`);
        const ultimo = await prisma.history.findFirst({ where: { documentId: f.id, action: "Lembrete não enviado" }, orderBy: { at: "desc" } });
        if (ultimo?.detail !== detail) await prisma.history.create({ data: { documentId: f.id, userName: "Sistema", action: "Lembrete não enviado", detail } });
      }
    }
  }
  return { enviados, falhas };
}

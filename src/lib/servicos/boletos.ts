// Cobrança por boleto (spec 13, Z2) [V28, S16]: dados de cobrança da conta bancária, boleto da
// fatura (PDF e página pública, ao lado do Pix, só depois do registro confirmado pelo banco), remessa
// CNAB 240 que registra os boletos e pede a baixa dos que deixaram de valer, e importação do retorno:
// a liquidação dá baixa na fatura (no banco e na data do crédito; juros em receita financeira,
// desconto e abatimento em despesa de descontos, tarifa em despesa bancária, saldo que sobra volta à
// cobrança), a rejeição fica na fatura, e a mesma ocorrência não é aplicada duas vezes.
// Leitura (PDF, página pública, telas) não cria boleto nem gasta nosso número: o boleto nasce na
// remessa ou em "Gerar novo boleto", ações de quem grava.
import { createHash } from "node:crypto";
import { readdir, readFile, rename, mkdir } from "node:fs/promises";
import path from "node:path";
import { prisma, type Tx } from "@/lib/db";
import type { Boleto, ContaCobranca } from "@prisma/client";
import { BANCOS_BOLETO, faltasCobranca, formatarLinha, identificacaoBeneficiario, montarBoleto, type DadosCobranca, type FichaBoleto } from "@/lib/contabil/boleto";
import { decodificarRetorno, faltasBeneficiario, faltasPagadorNoBanco, faltasRemessa, lerRetornoCobranca, remessaCobranca, type OcorrenciaRetorno, type PagadorCobranca, type TituloRemessa } from "@/lib/contabil/cnab240-cobranca";
import { formatDate, today } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { MOEDA_BASE } from "@/lib/contabil/cambio";
import { registrar } from "@/lib/auditoria";
import { createJournal, systemAccounts } from "./razao";
import { recordPayment } from "./documentos";
import { applyPayment } from "@/lib/contabil/status";
import { LIMITES, passouDoLimite } from "@/lib/limites";

/** Boleto que ainda vale na fatura (o banco pode receber). */
const VALE = ["EMITIDO", "ENVIADO", "REGISTRADO"];
/** Boleto que o banco conhece: deixar de valer pede baixa na remessa. */
const NO_BANCO = ["ENVIADO", "REGISTRADO"];

export const SITUACAO_BOLETO: Record<string, string> = {
  EMITIDO: "Emitido, aguardando remessa",
  ENVIADO: "Enviado ao banco",
  REGISTRADO: "Registrado no banco",
  REJEITADO: "Rejeitado pelo banco",
  LIQUIDADO: "Pago",
  BAIXA_PENDENTE: "Baixa na próxima remessa",
  BAIXA_SOLICITADA: "Baixa pedida ao banco",
  BAIXADO: "Baixado",
  SUBSTITUIDO: "Substituído",
};

type ContaComBanco = ContaCobranca & { bank: { id: string; accountId: string; bankName: string; agency: string; number: string; bankCode: string; account: { name: string } } };

type Cobranca = { conta: ContaComBanco; dados: DadosCobranca; faltas: string[] };

async function comBanco(tx: Tx, conta: ContaCobranca | null): Promise<Cobranca | null> {
  if (!conta) return null;
  const bank = await tx.bankAccount.findUnique({ where: { id: conta.bankAccountId }, include: { account: true } });
  if (!bank) return null;
  const dados: DadosCobranca = { banco: bank.bankCode, agencia: bank.agency, conta: bank.number, carteira: conta.carteira, convenio: conta.convenio };
  return { conta: { ...conta, bank }, dados, faltas: faltasCobranca(dados) };
}

/** Conta de cobrança ativa, os dados do boleto e o que falta. Null quando o boleto está desligado. */
export async function cobrancaAtiva(tx: Tx = prisma): Promise<Cobranca | null> {
  return comBanco(tx, await tx.contaCobranca.findFirst({ where: { ativo: true } }));
}

/** Dados de cobrança da conta bancária de um boleto (ativa ou não). */
const cobrancaDaConta = async (tx: Tx, bankAccountId: string) => comBanco(tx, await tx.contaCobranca.findUnique({ where: { bankAccountId } }));

/** Configuração de Pagamentos online › Boleto (ADMIN). Liga uma conta e desliga as outras. */
export async function salvarCobranca(input: { ativo: boolean; bankAccountId: string; carteira: string; convenio: string; variacao?: string; instrucoes: string }) {
  const carteira = input.carteira.trim();
  const convenio = input.convenio.trim();
  const variacao = (input.variacao ?? "").trim();
  const instrucoes = input.instrucoes.trim();
  if (instrucoes.length > LIMITES.instrucoesBoleto) throw new Error(passouDoLimite("Instruções", LIMITES.instrucoesBoleto));
  if (input.ativo && !input.bankAccountId) throw new Error("Escolha a conta bancária que emite os boletos.");
  await prisma.$transaction(async (tx) => {
    if (input.bankAccountId) {
      const bank = await tx.bankAccount.findUnique({ where: { id: input.bankAccountId } });
      if (!bank) throw new Error("Conta bancária não encontrada.");
      if (input.ativo) {
        const c = await tx.company.findFirstOrThrow();
        const faltas = [...new Set([...faltasCobranca({ banco: bank.bankCode, agencia: bank.agency, conta: bank.number, carteira, convenio }), ...faltasRemessa({ nome: c.legalName, cnpj: c.cnpj, banco: bank.bankCode, agencia: bank.agency, conta: bank.number, carteira, convenio, variacao })])];
        if (faltas.length) throw new Error(faltas.join(" "));
      }
    }
    const before = await tx.contaCobranca.findMany({ orderBy: { bankAccountId: "asc" } });
    await tx.contaCobranca.updateMany({ where: { bankAccountId: { not: input.bankAccountId } }, data: { ativo: false } });
    if (input.bankAccountId) {
      await tx.contaCobranca.upsert({
        where: { bankAccountId: input.bankAccountId },
        create: { bankAccountId: input.bankAccountId, ativo: input.ativo, carteira, convenio, variacao, instrucoes },
        update: { ativo: input.ativo, carteira, convenio, variacao, instrucoes },
      });
    }
    const after = await tx.contaCobranca.findMany({ orderBy: { bankAccountId: "asc" } });
    await registrar(tx, { entity: "ContaCobranca", entityId: input.bankAccountId || "boleto", action: "UPDATE", before, after, summary: input.ativo ? "Boleto ligado" : "Boleto desligado" });
  });
}

interface DocDoBoleto {
  id: string;
  type: string;
  status: string;
  number: string;
  amountDue: number;
  dueDate: Date | null;
  currency: string;
}

/** Fatura que pode ter boleto: aprovada, em reais, com saldo e vencimento. */
const podeTerBoleto = (d: DocDoBoleto) => d.type === "INVOICE" && d.status === "AUTHORISED" && d.amountDue > 0 && d.currency === MOEDA_BASE && !!d.dueDate;

/** Reserva o próximo nosso número da conta de cobrança. */
async function proximoSequencial(tx: Tx, contaId: string): Promise<number> {
  const c = await tx.contaCobranca.update({ where: { id: contaId }, data: { proximoNossoNumero: { increment: 1 } } });
  return c.proximoNossoNumero - 1;
}

/** Cria o boleto vigente da fatura com o próximo nosso número. */
async function criarBoleto(tx: Tx, ativa: Cobranca, d: DocDoBoleto): Promise<Boleto> {
  const seq = await proximoSequencial(tx, ativa.conta.id);
  const m = montarBoleto(ativa.dados, seq, d.dueDate!, d.amountDue);
  return tx.boleto.create({
    data: {
      documentId: d.id,
      vigente: d.id,
      bankAccountId: ativa.conta.bankAccountId,
      banco: ativa.dados.banco,
      sequencial: seq,
      nossoNumero: m.nossoNumero.numero,
      nossoNumeroImpresso: m.nossoNumero.impresso,
      nossoNumeroArquivo: m.nossoNumero.arquivo,
      valor: d.amountDue,
      vencimento: d.dueDate!,
      codigoBarras: m.codigoBarras,
      linhaDigitavel: m.linhaDigitavel,
    },
  });
}

/**
 * Boleto vigente da fatura, criado na primeira vez. Antes de ir ao banco (EMITIDO), acompanha o
 * saldo e o vencimento da fatura. Depois de enviado, fica como o banco registrou; se o saldo mudou,
 * não vale mais (devolve null) até "Gerar novo boleto".
 */
export async function garantirBoleto(tx: Tx, d: DocDoBoleto): Promise<Boleto | null> {
  if (!podeTerBoleto(d)) return null;
  const ativa = await cobrancaAtiva(tx);
  if (!ativa || ativa.faltas.length) return null;
  let atual = await tx.boleto.findUnique({ where: { vigente: d.id } });
  // Boleto ainda não enviado de outra conta (a cobrança mudou de banco): vale o da conta ativa.
  if (atual && atual.status === "EMITIDO" && atual.bankAccountId !== ativa.conta.bankAccountId) {
    await tx.boleto.update({ where: { id: atual.id }, data: { status: "SUBSTITUIDO", vigente: null } });
    atual = null;
  }
  if (!atual) {
    try {
      return await criarBoleto(tx, ativa, d);
    } catch (e) {
      // Outra requisição criou ao mesmo tempo (vigente é único): usa o dela.
      const outro = await tx.boleto.findUnique({ where: { vigente: d.id } });
      if (outro) return outro;
      throw e;
    }
  }
  if (atual.status === "EMITIDO" && (atual.valor !== d.amountDue || atual.vencimento.getTime() !== d.dueDate!.getTime())) {
    const m = montarBoleto(ativa.dados, atual.sequencial, d.dueDate!, d.amountDue);
    return tx.boleto.update({ where: { id: atual.id }, data: { valor: d.amountDue, vencimento: d.dueDate!, codigoBarras: m.codigoBarras, linhaDigitavel: m.linhaDigitavel } });
  }
  return VALE.includes(atual.status) && atual.valor === d.amountDue ? atual : null;
}

/** Ficha de compensação de um boleto registrado. */
async function fichaDo(tx: Tx, b: Boleto): Promise<FichaBoleto | null> {
  const cob = await cobrancaDaConta(tx, b.bankAccountId);
  if (!cob) return null;
  const [doc, c] = await Promise.all([tx.document.findUniqueOrThrow({ where: { id: b.documentId }, include: { contact: true } }), tx.company.findFirstOrThrow()]);
  const m = identificacaoBeneficiario(cob.dados);
  const ct = doc.contact;
  return {
    banco: m.bancoComDv,
    bancoNome: BANCOS_BOLETO[b.banco]?.nome ?? b.banco,
    linhaDigitavel: formatarLinha(b.linhaDigitavel),
    codigoBarras: b.codigoBarras,
    vencimento: formatDate(b.vencimento),
    valor: b.valor,
    nossoNumero: b.nossoNumeroImpresso,
    agenciaCodigo: m.agenciaCodigo,
    carteira: cob.dados.carteira,
    numeroDocumento: doc.number,
    dataDocumento: formatDate(doc.issueDate),
    dataProcessamento: formatDate(b.createdAt),
    localPagamento: "Pagável em qualquer banco ou aplicativo de banco até o vencimento",
    instrucoes: cob.conta.instrucoes || "Não receber após 60 dias do vencimento.",
    beneficiario: { nome: c.legalName, documento: c.cnpj, endereco: [c.address, `${c.city}/${c.state}`, c.zip && `CEP ${c.zip}`].filter(Boolean).join(" · ") },
    pagador: { nome: ct.name, documento: ct.document, endereco: [ct.billingStreet, ct.billingCity && `${ct.billingCity}/${ct.billingState}`, ct.billingZip && `CEP ${ct.billingZip}`].filter(Boolean).join(" · ") },
  };
}

export const AVISO_AGUARDANDO_REGISTRO = "Boleto aguardando registro no banco: a linha digitável aparece aqui assim que o banco confirmar o registro.";

/**
 * Spec 13 [C1, S4]: o que o PDF e a página pública mostram do boleto. Ficha só do boleto registrado
 * pelo banco e no saldo de agora; antes disso, o aviso "aguardando registro no banco", sem linha
 * digitável. Null quando a fatura não tem cobrança por boleto. Só lê: não cria boleto.
 */
export async function boletoDoDocumento(d: DocDoBoleto, tx: Tx = prisma): Promise<{ ficha: FichaBoleto | null; aviso: string } | null> {
  if (!podeTerBoleto(d)) return null;
  const b = await tx.boleto.findUnique({ where: { vigente: d.id } });
  if (b?.status === "REGISTRADO" && b.valor === d.amountDue) {
    const ficha = await fichaDo(tx, b);
    if (ficha) return { ficha, aviso: "" };
  }
  const ativa = await cobrancaAtiva(tx);
  return b || (ativa && !ativa.faltas.length) ? { ficha: null, aviso: AVISO_AGUARDANDO_REGISTRO } : null;
}

/** Boletos da fatura (o vigente primeiro) e o que a página da fatura precisa dizer. */
export async function boletosDaFatura(documentId: string) {
  const boletos = await prisma.boleto.findMany({ where: { documentId }, include: { ocorrencias: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" } });
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  const vigente = boletos.find((b) => b.vigente === documentId) ?? null;
  const desatualizado = !!vigente && NO_BANCO.includes(vigente.status) && podeTerBoleto(doc) && vigente.valor !== doc.amountDue;
  // C6: fatura anulada cujo boleto nunca foi ao banco não mostra o cartão
  const ativa = await prisma.contaCobranca.count({ where: { ativo: true } });
  const mostrar = boletos.some((b) => b.status !== "SUBSTITUIDO") || (podeTerBoleto(doc) && ativa > 0);
  return { boletos, vigente, desatualizado, mostrar, podeGerarNovo: podeTerBoleto(doc) && (!vigente || desatualizado || ["REJEITADO", "BAIXADO"].includes(vigente.status)) };
}

/**
 * "Gerar novo boleto": o vigente deixa de valer (o que o banco conhece entra como baixa na próxima
 * remessa) e a fatura ganha boleto novo, com outro nosso número, no saldo e no vencimento de agora.
 */
export async function gerarNovoBoleto(documentId: string, userName: string): Promise<Boleto> {
  return prisma.$transaction(async (tx) => {
    const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId } });
    if (!podeTerBoleto(doc)) throw new Error("Só fatura aprovada, em reais, com saldo e vencimento tem boleto.");
    const ativa = await cobrancaAtiva(tx);
    if (!ativa) throw new Error("O boleto está desligado em Configurações › Pagamentos online.");
    if (ativa.faltas.length) throw new Error(ativa.faltas.join(" "));
    const atual = await tx.boleto.findUnique({ where: { vigente: documentId } });
    if (atual) {
      const status = NO_BANCO.includes(atual.status) ? "BAIXA_PENDENTE" : atual.status === "EMITIDO" ? "SUBSTITUIDO" : atual.status;
      await tx.boleto.update({ where: { id: atual.id }, data: { vigente: null, status } });
    }
    const novo = await criarBoleto(tx, ativa, doc);
    await tx.history.create({ data: { documentId, userName, action: "Boleto novo", detail: `Nosso número ${novo.nossoNumeroImpresso}${atual ? ` no lugar de ${atual.nossoNumeroImpresso}` : ""}` } });
    return novo;
  });
}

/** Pagador da remessa a partir do contato. */
const pagadorDo = (c: { name: string; document: string; billingStreet: string; billingCity: string; billingState: string; billingZip: string }): PagadorCobranca => ({
  nome: c.name,
  documento: c.document,
  endereco: c.billingStreet,
  bairro: "",
  cep: c.billingZip,
  cidade: c.billingCity,
  uf: c.billingState,
});

export interface PreviaRemessa {
  entradas: { boletoId: string; numero: string; contato: string; nossoNumero: string; vencimento: Date; valor: number }[];
  baixas: { boletoId: string; numero: string; contato: string; nossoNumero: string; motivo: string }[];
  fora: { documentId: string; numero: string; contato: string; motivo: string }[];
  faltas: string[];
}

/**
 * O que vai na próxima remessa: boletos a registrar (faturas em aberto, a vencer, com o pagador
 * completo) e baixas (boleto no banco de fatura anulada, paga por fora ou substituída). Com
 * `gravar`, garante o boleto das faturas que ainda não têm (gerarRemessa); sem, só mostra.
 */
export async function previaRemessa(tx: Tx = prisma, { gravar = false } = {}): Promise<PreviaRemessa> {
  const ativa = await cobrancaAtiva(tx);
  if (!ativa) return { entradas: [], baixas: [], fora: [], faltas: ["O boleto está desligado em Configurações › Pagamentos online."] };
  const c = await tx.company.findFirstOrThrow();
  const faltas = [...ativa.faltas, ...faltasBeneficiario({ nome: c.legalName, cnpj: c.cnpj, banco: ativa.dados.banco, agencia: ativa.dados.agencia, conta: ativa.dados.conta, convenio: ativa.dados.convenio, carteira: ativa.dados.carteira, variacao: ativa.conta.variacao })];
  if (faltas.length) return { entradas: [], baixas: [], fora: [], faltas };
  const hoje = today();
  const abertas = await tx.document.findMany({ where: { type: "INVOICE", status: "AUTHORISED", amountDue: { gt: 0 }, currency: MOEDA_BASE }, include: { contact: true }, orderBy: { number: "asc" } });
  const entradas: PreviaRemessa["entradas"] = [];
  const fora: PreviaRemessa["fora"] = [];
  for (const d of abertas) {
    if (!d.dueDate) {
      fora.push({ documentId: d.id, numero: d.number, contato: d.contact.name, motivo: "Fatura sem vencimento." });
      continue;
    }
    const vigente = await tx.boleto.findUnique({ where: { vigente: d.id } });
    if (vigente?.status === "REJEITADO") {
      fora.push({ documentId: d.id, numero: d.number, contato: d.contact.name, motivo: `Boleto rejeitado pelo banco (${vigente.motivo}): corrija e gere um boleto novo na fatura.` });
      continue;
    }
    if (vigente && NO_BANCO.includes(vigente.status) && vigente.valor !== d.amountDue) {
      fora.push({ documentId: d.id, numero: d.number, contato: d.contact.name, motivo: `O saldo mudou depois do registro (${formatBRL(vigente.valor)} no banco): gere um boleto novo na fatura.` });
      continue;
    }
    if (vigente && vigente.status !== "EMITIDO") continue;
    if (d.dueDate < hoje) {
      fora.push({ documentId: d.id, numero: d.number, contato: d.contact.name, motivo: "Vencida: mude o vencimento da fatura para registrar o boleto." });
      continue;
    }
    const f = faltasPagadorNoBanco(pagadorDo(d.contact), ativa.dados.banco);
    if (f.length) {
      fora.push({ documentId: d.id, numero: d.number, contato: d.contact.name, motivo: `Falta ${f.join(", ")} no contato.` });
      continue;
    }
    const b = gravar ? await garantirBoleto(tx, d) : vigente;
    if (gravar && (!b || b.status !== "EMITIDO")) continue;
    entradas.push({ boletoId: b?.id ?? "", numero: d.number, contato: d.contact.name, nossoNumero: b?.nossoNumeroImpresso ?? "a gerar", vencimento: d.dueDate, valor: d.amountDue });
  }
  // Boleto não enviado de fatura que deixou de ter saldo: só deixa de valer.
  if (gravar) {
    const parados = await tx.boleto.findMany({ where: { status: "EMITIDO", vigente: { not: null } } });
    for (const b of parados) {
      const d = await tx.document.findUnique({ where: { id: b.documentId } });
      if (!d || !podeTerBoleto(d)) await tx.boleto.update({ where: { id: b.id }, data: { status: "SUBSTITUIDO", vigente: null } });
    }
  }
  const noBanco = await tx.boleto.findMany({ where: { bankAccountId: ativa.conta.bankAccountId, status: { in: [...NO_BANCO, "BAIXA_PENDENTE"] } } });
  const baixas: PreviaRemessa["baixas"] = [];
  for (const b of noBanco) {
    const d = await tx.document.findUnique({ where: { id: b.documentId }, include: { contact: true } });
    const motivo =
      b.status === "BAIXA_PENDENTE" ? "Substituído por boleto novo" : !d || d.status === "VOIDED" ? "Fatura anulada" : d.status === "PAID" ? "Fatura paga por outro meio" : d.amountDue <= 0 ? "Fatura sem saldo" : "";
    if (motivo) baixas.push({ boletoId: b.id, numero: d?.number ?? "—", contato: d?.contact.name ?? "—", nossoNumero: b.nossoNumeroImpresso, motivo });
  }
  return { entradas, baixas, fora, faltas: [] };
}

/** Gera o arquivo de remessa (registro dos boletos e pedidos de baixa) e marca os boletos. */
export async function gerarRemessa(userName: string, agora: Date = new Date()) {
  return prisma.$transaction(async (tx) => {
    const previa = await previaRemessa(tx, { gravar: true });
    if (previa.faltas.length) throw new Error(previa.faltas.join(" "));
    if (!previa.entradas.length && !previa.baixas.length) throw new Error("Não há boletos para registrar nem baixas para pedir.");
    const ativa = (await cobrancaAtiva(tx))!;
    const c = await tx.company.findFirstOrThrow();
    const ids = [...previa.entradas.map((e) => e.boletoId), ...previa.baixas.map((b) => b.boletoId)];
    const boletos = new Map((await tx.boleto.findMany({ where: { id: { in: ids } } })).map((b) => [b.id, b]));
    const docs = new Map((await tx.document.findMany({ where: { id: { in: [...boletos.values()].map((b) => b.documentId) } }, include: { contact: true } })).map((d) => [d.id, d]));
    const titulo = (id: string, movimento: TituloRemessa["movimento"]): TituloRemessa => {
      const b = boletos.get(id)!;
      const d = docs.get(b.documentId)!;
      return { movimento, nossoNumero: b.nossoNumero, dvNossoNumero: b.nossoNumeroArquivo.slice(b.nossoNumero.length), seuNumero: d.number, vencimento: b.vencimento, emissao: d.issueDate, valor: b.valor, pagador: pagadorDo(d.contact) };
    };
    const conta = await tx.contaCobranca.update({ where: { id: ativa.conta.id }, data: { proximaRemessa: { increment: 1 } } });
    const numero = conta.proximaRemessa - 1;
    const conteudo = remessaCobranca(
      { numero, geradoEm: agora, titulos: [...previa.entradas.map((e) => titulo(e.boletoId, "ENTRADA")), ...previa.baixas.map((b) => titulo(b.boletoId, "BAIXA"))] },
      { nome: c.legalName, cnpj: c.cnpj, banco: ativa.dados.banco, agencia: ativa.dados.agencia, conta: ativa.dados.conta, convenio: ativa.dados.convenio, carteira: ativa.dados.carteira, variacao: ativa.conta.variacao },
    );
    const remessa = await tx.remessaCobranca.create({
      data: { bankAccountId: ativa.conta.bankAccountId, numero, userName, entradas: previa.entradas.length, baixas: previa.baixas.length, total: previa.entradas.reduce((s, e) => s + e.valor, 0), conteudo },
    });
    for (const e of previa.entradas) {
      await tx.boleto.update({ where: { id: e.boletoId }, data: { status: "ENVIADO", remessaId: remessa.id } });
      await tx.history.create({ data: { documentId: boletos.get(e.boletoId)!.documentId, userName, action: "Boleto enviado ao banco", detail: `Remessa ${numero} · nosso número ${e.nossoNumero}` } });
    }
    for (const b of previa.baixas) {
      await tx.boleto.update({ where: { id: b.boletoId }, data: { status: "BAIXA_SOLICITADA", vigente: null, baixaRemessaId: remessa.id } });
      await tx.history.create({ data: { documentId: boletos.get(b.boletoId)!.documentId, userName, action: "Baixa do boleto pedida ao banco", detail: `Remessa ${numero} · ${b.motivo}` } });
    }
    await registrar(tx, { entity: "RemessaCobranca", entityId: remessa.id, action: "CREATE", after: { numero, entradas: previa.entradas.length, baixas: previa.baixas.length }, summary: `Remessa de cobrança ${numero}` });
    return remessa;
  });
}

/** Conta de despesa das tarifas bancárias: "Tarifas bancárias" do plano ou criada com chave do sistema. */
export async function contaDeTarifas(tx: Tx) {
  const chave = await tx.account.findUnique({ where: { systemKey: "BANK_FEES" } });
  if (chave) return chave;
  const pelaNome = await tx.account.findFirst({ where: { name: "Tarifas bancárias", type: "EXPENSE", archived: false }, orderBy: { code: "asc" } });
  if (pelaNome) return pelaNome;
  const usados = new Set((await tx.account.findMany({ where: { code: { startsWith: "6.1." } }, select: { code: true } })).map((a) => a.code));
  let n = 2;
  while (usados.has(`6.1.${String(n).padStart(2, "0")}`)) n++;
  return tx.account.create({ data: { code: `6.1.${String(n).padStart(2, "0")}`, name: "Tarifas bancárias", type: "EXPENSE", systemKey: "BANK_FEES", description: "Tarifas de cobrança e serviços bancários" } });
}

/** Conta do plano pelo nome; sem ela, criada com a chave do sistema (o seed garante as duas). */
async function contaDoPlano(tx: Tx, chave: string, nome: string, tipo: string, prefixo: string, descricao: string) {
  const porChave = await tx.account.findUnique({ where: { systemKey: chave } });
  if (porChave) return porChave;
  const porNome = await tx.account.findFirst({ where: { name: nome, type: tipo, archived: false }, orderBy: { code: "asc" } });
  if (porNome) return porNome;
  const usados = new Set((await tx.account.findMany({ where: { code: { startsWith: prefixo } }, select: { code: true } })).map((a) => a.code));
  let n = 1;
  while (usados.has(`${prefixo}${String(n).padStart(2, "0")}`)) n++;
  return tx.account.create({ data: { code: `${prefixo}${String(n).padStart(2, "0")}`, name: nome, type: tipo, systemKey: chave, description: descricao } });
}

/** B4: juros e multa recebidos no boleto. */
export const contaDeJuros = (tx: Tx) => contaDoPlano(tx, "FINANCIAL_INCOME", "Receitas financeiras", "OTHER_INCOME", "4.2.", "Juros e multas recebidos");
/** B4: desconto e abatimento concedidos no boleto. */
export const contaDeDescontos = (tx: Tx) => contaDoPlano(tx, "DISCOUNTS_GIVEN", "Descontos concedidos", "EXPENSE", "6.1.", "Descontos e abatimentos concedidos na cobrança");

/** Seed idempotente: as contas que a cobrança por boleto usa existem no plano. */
export async function garantirContasDaCobranca(tx: Tx = prisma) {
  await contaDeTarifas(tx);
  await contaDeJuros(tx);
  await contaDeDescontos(tx);
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "-");
const digitos = (s: string) => (s ?? "").replace(/\D/g, "");

export interface LinhaResumo {
  linha: number;
  codigo: string;
  descricao: string;
  nossoNumero: string;
  fatura: string | null;
  documentId: string | null;
  resultado: "APLICADA" | "SEM_EFEITO" | "CONFERIR" | "JA_IMPORTADA" | "NAO_ENCONTRADO" | "ERRO";
  mensagem: string;
}

/** Boleto da ocorrência: pelo nosso número do arquivo e, sem ele, pelo número da fatura (seu número). */
async function acharBoleto(tx: Tx, bankAccountId: string, o: OcorrenciaRetorno) {
  const nn = digitos(o.nossoNumero);
  if (nn) {
    const candidatos = await tx.boleto.findMany({ where: { bankAccountId, OR: [{ nossoNumeroArquivo: nn }, { nossoNumero: nn }] } });
    if (candidatos.length === 1) return candidatos[0];
    // Bancos que devolvem o nosso número com outros zeros à esquerda ou com a carteira na frente:
    // vale o mesmo número sem os zeros, ou o número completo no fim. Só com um boleto que confere.
    const semZeros = (s: string) => s.replace(/^0+/, "");
    const todos = await tx.boleto.findMany({ where: { bankAccountId }, select: { id: true, nossoNumero: true, nossoNumeroArquivo: true } });
    const achados = todos.filter((b) => semZeros(nn) === semZeros(b.nossoNumeroArquivo) || semZeros(nn) === semZeros(b.nossoNumero) || nn.endsWith(b.nossoNumeroArquivo));
    if (achados.length === 1) return tx.boleto.findUnique({ where: { id: achados[0].id } });
  }
  if (o.seuNumero) {
    const doc = await tx.document.findFirst({ where: { type: "INVOICE", number: o.seuNumero } });
    if (doc) return tx.boleto.findFirst({ where: { documentId: doc.id, bankAccountId }, orderBy: { createdAt: "desc" } });
  }
  return null;
}

/** Aplica uma ocorrência do retorno ao boleto, numa transação só dela. */
async function aplicarOcorrencia(o: OcorrenciaRetorno, bankAccountId: string, retornoId: string, arquivoId: string, userName: string): Promise<LinhaResumo> {
  const base = { linha: o.linha, codigo: o.codigo, descricao: o.descricao, nossoNumero: o.nossoNumero };
  return prisma.$transaction(async (tx) => {
    const b = await acharBoleto(tx, bankAccountId, o);
    if (!b) return { ...base, fatura: null, documentId: null, resultado: "NAO_ENCONTRADO", mensagem: "Nenhum boleto desta conta com este nosso número." };
    const doc = await tx.document.findUniqueOrThrow({ where: { id: b.documentId } });
    const resumo = { ...base, fatura: doc.number, documentId: doc.id };
    // S2: a ocorrência é a do registro no arquivo (NSA e sequência do T), não o conteúdo: duas
    // tarifas iguais no mesmo arquivo entram as duas; o mesmo arquivo de novo não repete nada.
    const chave = [bankAccountId, arquivoId, o.sequencia || `l${o.linha}`, b.id, o.codigo].join("|");
    if (await tx.boletoOcorrencia.findUnique({ where: { chave } })) return { ...resumo, resultado: "JA_IMPORTADA", mensagem: "Ocorrência já importada antes: nada foi feito de novo." };
    const data = o.dataCredito ?? o.dataOcorrencia ?? today();
    let situacao: "APLICADA" | "SEM_EFEITO" | "CONFERIR" = "APLICADA";
    let mensagem = "";
    let paymentId: string | null = null;
    const ajustes: string[] = [];
    let desconto = 0;
    const motivo = o.motivos.join("; ");
    switch (o.codigo) {
      case "02":
        if (["ENVIADO", "REJEITADO", "EMITIDO"].includes(b.status)) await tx.boleto.update({ where: { id: b.id }, data: { status: "REGISTRADO", motivo: "" } });
        else situacao = "SEM_EFEITO";
        mensagem = "Boleto registrado no banco.";
        break;
      case "03":
        if (b.status === "LIQUIDADO") {
          situacao = "SEM_EFEITO";
          mensagem = "Rejeição de boleto já pago: nada mudou.";
          break;
        }
        await tx.boleto.update({ where: { id: b.id }, data: { status: "REJEITADO", motivo: motivo || "Sem motivo informado pelo banco." } });
        await tx.history.create({ data: { documentId: doc.id, userName, action: "Boleto rejeitado pelo banco", detail: `${b.nossoNumeroImpresso}: ${motivo || "sem motivo informado"}` } });
        mensagem = `Rejeitado: ${motivo || "sem motivo informado"}.`;
        break;
      case "06":
      case "17": {
        if (b.status === "LIQUIDADO") {
          situacao = "SEM_EFEITO";
          mensagem = "Boleto já estava pago: a baixa não se repete.";
          break;
        }
        const pago = o.valorPago || o.valor;
        if (pago <= 0) throw new Error("Liquidação sem valor pago.");
        // B4: juros e multa do U não são da fatura; o resto do valor pago é
        const juros = Math.min(o.juros, pago);
        const principal = pago - juros;
        if (doc.status !== "AUTHORISED" || doc.amountDue <= 0) {
          situacao = "CONFERIR";
          mensagem = `Fatura ${doc.status === "VOIDED" ? "anulada" : "já paga"}: ${formatBRL(pago)} entraram no banco em ${formatDate(data)}. Trate o valor pela conciliação (devolução ou crédito do cliente).`;
          await tx.boleto.update({ where: { id: b.id }, data: { status: "LIQUIDADO", vigente: null, valorPago: pago, liquidadoEm: data, motivo: mensagem } });
          await tx.history.create({ data: { documentId: doc.id, userName, action: "Boleto pago com a fatura sem saldo", detail: mensagem } });
          break;
        }
        const partes: string[] = [];
        if (principal > 0) {
          const { payment } = await recordPayment({ documentId: doc.id, amount: principal, date: data, bankAccountId, reference: `Boleto ${b.nossoNumeroImpresso}`, excedenteComoCredito: principal > doc.amountDue }, userName, tx);
          paymentId = payment.id;
          partes.push(`Pagamento de ${formatBRL(Math.min(principal, doc.amountDue))} registrado em ${formatDate(data)}.`);
          if (principal > doc.amountDue) partes.push(`${formatBRL(principal - doc.amountDue)} a mais viraram crédito do cliente.`);
        }
        const bank = await tx.bankAccount.findUniqueOrThrow({ where: { id: bankAccountId } });
        if (juros > 0) {
          const conta = await contaDeJuros(tx);
          const narracao = `Juros e multa do boleto ${b.nossoNumeroImpresso} · ${doc.number}`;
          const j = await createJournal(tx, {
            date: data,
            narration: narracao,
            sourceType: "BANK",
            sourceId: b.id,
            lines: [
              { accountId: bank.accountId, debit: juros, credit: 0, description: narracao },
              { accountId: conta.id, debit: 0, credit: juros, description: narracao, contactId: doc.contactId },
            ],
          });
          ajustes.push(j.id);
          partes.push(`Juros e multa de ${formatBRL(juros)} em ${conta.name}.`);
        }
        // B4: desconto e abatimento concedidos pelo banco baixam o que faltar da fatura
        const atual = await tx.document.findUniqueOrThrow({ where: { id: doc.id } });
        desconto = atual.status === "AUTHORISED" ? Math.min(o.desconto + o.abatimento, atual.amountDue) : 0;
        if (desconto > 0) {
          const conta = await contaDeDescontos(tx);
          const acc = await systemAccounts(tx);
          const narracao = `Desconto e abatimento do boleto ${b.nossoNumeroImpresso} · ${doc.number}`;
          const j = await createJournal(tx, {
            date: data,
            narration: narracao,
            sourceType: "BANK",
            sourceId: b.id,
            lines: [
              { accountId: conta.id, debit: desconto, credit: 0, description: narracao, contactId: doc.contactId },
              { accountId: acc.receivable, debit: 0, credit: desconto, description: narracao, contactId: doc.contactId, documentId: doc.id },
            ],
          });
          ajustes.push(j.id);
          await tx.document.update({ where: { id: doc.id }, data: applyPayment(atual, desconto) });
          await tx.history.create({ data: { documentId: doc.id, userName, action: "Desconto do banco no boleto", detail: `${formatBRL(desconto)} em ${conta.name}` } });
          partes.push(`Desconto e abatimento de ${formatBRL(desconto)} em ${conta.name}.`);
        }
        // B3: o boleto pago sai da fatura; saldo que sobrar volta à prévia da remessa (boleto novo)
        await tx.boleto.update({ where: { id: b.id }, data: { status: "LIQUIDADO", vigente: null, valorPago: pago, liquidadoEm: data, motivo: "" } });
        const depois = await tx.document.findUniqueOrThrow({ where: { id: doc.id } });
        if (depois.status === "AUTHORISED" && depois.amountDue > 0) partes.push(`Saldo de ${formatBRL(depois.amountDue)} volta para a próxima remessa.`);
        mensagem = partes.join(" ");
        break;
      }
      case "09":
        if (!["LIQUIDADO", "BAIXADO"].includes(b.status)) await tx.boleto.update({ where: { id: b.id }, data: { status: "BAIXADO", vigente: null } });
        else situacao = "SEM_EFEITO";
        mensagem = "Boleto baixado no banco.";
        break;
      case "26":
      case "30":
        await tx.boleto.update({ where: { id: b.id }, data: { motivo: `${o.descricao}: ${motivo || "sem motivo informado"}` } });
        await tx.history.create({ data: { documentId: doc.id, userName, action: o.descricao, detail: `${b.nossoNumeroImpresso}: ${motivo || "sem motivo informado"}` } });
        mensagem = `${o.descricao}: ${motivo || "sem motivo informado"}.`;
        break;
      case "28":
        mensagem = "Tarifa debitada.";
        break;
      default:
        situacao = "SEM_EFEITO";
        mensagem = "Ocorrência registrada, sem efeito na fatura.";
    }
    let journalId: string | null = null;
    // S5 e F1: tarifa já lançada se decide pelo histórico, não pela situação do boleto. Nas
    // ocorrências que acontecem uma vez por boleto (02, 03, 06, 17, 09), basta uma anterior do mesmo
    // código com a tarifa no razão. Na 28 (débito de tarifas), só a mesma tarifa, da mesma data, vinda
    // de outro arquivo (reenvio do banco); duas iguais no mesmo arquivo entram as duas (S2).
    let tarifaJaLancada = false;
    if (o.tarifa > 0) {
      const anteriores = await tx.boletoOcorrencia.findMany({ where: { boletoId: b.id, codigo: o.codigo, journalId: { not: null } }, select: { chave: true, tarifa: true, dataOcorrencia: true } });
      tarifaJaLancada = ["02", "03", "06", "17", "09"].includes(o.codigo)
        ? anteriores.length > 0
        : anteriores.some((a) => !a.chave.startsWith(`${bankAccountId}|${arquivoId}|`) && a.tarifa === o.tarifa && ymd(a.dataOcorrencia) === ymd(o.dataOcorrencia));
    }
    if (tarifaJaLancada) mensagem = `${mensagem} Tarifa já lançada antes: não entra de novo.`.trim();
    if (o.tarifa > 0 && !tarifaJaLancada) {
      const bank = await tx.bankAccount.findUniqueOrThrow({ where: { id: bankAccountId } });
      const conta = await contaDeTarifas(tx);
      const narracao = `Tarifa do boleto ${b.nossoNumeroImpresso} · ${doc.number}`;
      const j = await createJournal(tx, {
        date: data,
        narration: narracao,
        sourceType: "BANK",
        sourceId: b.id,
        lines: [
          { accountId: conta.id, debit: o.tarifa, credit: 0, description: narracao, contactId: doc.contactId },
          { accountId: bank.accountId, debit: 0, credit: o.tarifa, description: narracao },
        ],
      });
      journalId = j.id;
      await tx.boleto.update({ where: { id: b.id }, data: { tarifas: { increment: o.tarifa } } });
      mensagem = `${mensagem} Tarifa de ${formatBRL(o.tarifa)} em ${conta.name}.`.trim();
      if (situacao === "SEM_EFEITO") situacao = "APLICADA";
    }
    await tx.boletoOcorrencia.create({
      data: { chave, boletoId: b.id, retornoId, codigo: o.codigo, descricao: o.descricao, motivos: motivo, dataOcorrencia: o.dataOcorrencia, dataCredito: o.dataCredito, valorPago: o.valorPago, tarifa: o.tarifa, situacao, mensagem, paymentId, journalId, ajustes: ajustes.join(","), desconto },
    });
    return { ...resumo, resultado: situacao, mensagem };
  });
}

export interface ResultadoRetorno {
  id: string;
  lidas: number;
  aplicadas: number;
  jaImportadas: number;
  naoEncontradas: number;
  erros: number;
  /** o mesmo arquivo já tinha sido importado nesta data */
  repetidoDe: Date | null;
  linhas: LinhaResumo[];
}

const semZerosEsq = (s: string) => digitos(s).replace(/^0+/, "");
/** Agência ou conta sem o dígito ("1234-5" → "1234"), sem zeros à esquerda. */
function semDigito(s: string, comDigito: boolean): string {
  const t = (s ?? "").trim();
  const m = /^(.*?)[-\s][0-9xX]$/.exec(t);
  const d = m ? digitos(m[1]) : digitos(t);
  return (comDigito && !m && d.length > 1 ? d.slice(0, -1) : d).replace(/^0+/, "");
}

/**
 * B5: a conta de cobrança do arquivo, pela agência e conta do header (na Caixa, pelo código do
 * beneficiário). Recusa o arquivo quando nenhuma conta de cobrança confere.
 */
async function contaDoRetorno(banco: string, lido: { agencia: string; conta: string; codigoBeneficiario: string }) {
  const contas = await prisma.contaCobranca.findMany();
  const bancos = await prisma.bankAccount.findMany({ where: { id: { in: contas.map((c) => c.bankAccountId) } } });
  const doBanco = contas.map((c) => ({ c, bank: bancos.find((b) => b.id === c.bankAccountId) })).filter((x) => x.bank && digitos(x.bank.bankCode) === digitos(banco));
  if (!doBanco.length) throw new Error(`O retorno é do banco ${banco}, e nenhuma conta de cobrança é desse banco.`);
  const achada = doBanco.find(({ c, bank }) => {
    const agenciaConfere = semDigito(bank!.agency, false) === lido.agencia || semZerosEsq(bank!.agency) === lido.agencia;
    const contaConfere = lido.codigoBeneficiario ? semZerosEsq(c.convenio) === lido.codigoBeneficiario : semDigito(bank!.number, true) === lido.conta;
    return agenciaConfere && contaConfere;
  });
  if (!achada) {
    const conta = lido.codigoBeneficiario ? `código do beneficiário ${lido.codigoBeneficiario}` : `conta ${lido.conta}`;
    throw new Error(`O retorno é da agência ${lido.agencia}, ${conta}, que não é de nenhuma conta de cobrança: nada foi importado.`);
  }
  return achada.c;
}

/**
 * Importa o retorno de cobrança CNAB 240. O arquivo inteiro é conferido antes (trailers, contagens,
 * liquidação com o U) e vale só para a conta de cobrança do header (B5). Cada ocorrência é aplicada
 * na sua transação; a que já foi aplicada não se repete, e a que falhou pode ser importada de novo.
 */
export async function importarRetorno(arquivo: string, texto: string, userName: string): Promise<ResultadoRetorno> {
  const lido = lerRetornoCobranca(texto);
  const cobranca = await contaDoRetorno(lido.banco, lido);
  const hash = createHash("sha256").update(texto.replace(/\r\n/g, "\n").trimEnd()).digest("hex");
  const bankAccountId = cobranca.bankAccountId;
  // S2: o arquivo do banco é identificado pelo NSA e pela data de geração; sem eles, pelo conteúdo.
  const arquivoId = lido.nsa ? `nsa${lido.nsa}-${ymd(lido.geradoEm)}` : `h${hash.slice(0, 16)}`;
  const anterior = await prisma.retornoCobranca.findFirst({ where: { hash, bankAccountId }, orderBy: { importadoEm: "asc" } });
  const retorno = await prisma.retornoCobranca.create({ data: { bankAccountId, arquivo: arquivo.slice(0, LIMITES.nomeArquivo), hash, userName } });
  const linhas: LinhaResumo[] = [];
  for (const o of lido.ocorrencias) {
    try {
      linhas.push(await aplicarOcorrencia(o, bankAccountId, retorno.id, arquivoId, userName));
    } catch (e) {
      linhas.push({ linha: o.linha, codigo: o.codigo, descricao: o.descricao, nossoNumero: o.nossoNumero, fatura: null, documentId: null, resultado: "ERRO", mensagem: e instanceof Error ? e.message : String(e) });
    }
  }
  const conta = (r: LinhaResumo["resultado"][]) => linhas.filter((l) => r.includes(l.resultado)).length;
  const r = { lidas: linhas.length, aplicadas: conta(["APLICADA", "CONFERIR", "SEM_EFEITO"]), jaImportadas: conta(["JA_IMPORTADA"]), naoEncontradas: conta(["NAO_ENCONTRADO"]), erros: conta(["ERRO"]) };
  await prisma.retornoCobranca.update({ where: { id: retorno.id }, data: { ...r, resumo: JSON.stringify(linhas) } });
  await prisma.$transaction((tx) => registrar(tx, { entity: "RetornoCobranca", entityId: retorno.id, action: "CREATE", after: { arquivo, ...r }, summary: `Retorno de cobrança ${arquivo}` }));
  return { id: retorno.id, ...r, repetidoDe: anterior?.importadoEm ?? null, linhas };
}

/** Linhas do resumo gravado de um retorno importado. */
export function linhasDoRetorno(resumo: string): LinhaResumo[] {
  try {
    const v = JSON.parse(resumo);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Rotina boletos:retorno: importa os arquivos .ret/.txt da pasta COBRANCA_RETORNO_DIR (onde a VAN
 * ou o aplicativo do banco deixa o retorno) e move cada um para "importados" (ou "com-erro"). Sem a variável, não faz nada.
 */
export async function importarRetornosDaPasta(pasta = process.env.COBRANCA_RETORNO_DIR ?? "", userName = "Sistema"): Promise<string> {
  if (!pasta) return "COBRANCA_RETORNO_DIR não configurado.";
  if (!(await prisma.contaCobranca.count())) return "Boleto desligado.";
  const arquivos = (await readdir(pasta, { withFileTypes: true })).filter((f) => f.isFile() && /\.(ret|txt|rem240|cnab)$/i.test(f.name)).map((f) => f.name).sort();
  if (!arquivos.length) return "Nenhum retorno na pasta.";
  const destino = path.join(pasta, "importados");
  const comErro = path.join(pasta, "com-erro");
  await mkdir(destino, { recursive: true });
  await mkdir(comErro, { recursive: true });
  const partes: string[] = [];
  for (const nome of arquivos) {
    const origem = path.join(pasta, nome);
    // O arquivo sai da pasta de qualquer jeito, para a rotina não repetir a cada rodada: com erro,
    // vai para "com-erro" e pode ser importado de novo pela tela (o que já entrou não se repete).
    try {
      const r = await importarRetorno(nome, decodificarRetorno(await readFile(origem)), userName);
      await rename(origem, path.join(r.erros ? comErro : destino, `${Date.now()}-${nome}`));
      partes.push(`${nome}: ${r.aplicadas} aplicada(s), ${r.jaImportadas} já importada(s), ${r.naoEncontradas} sem boleto, ${r.erros} com erro`);
    } catch (e) {
      await rename(origem, path.join(comErro, `${Date.now()}-${nome}`)).catch(() => undefined);
      partes.push(`${nome}: ${e instanceof Error ? e.message : String(e)} (movido para com-erro)`);
    }
  }
  return partes.join(" · ");
}

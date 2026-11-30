// Serviço de cobrança online pelo Asaas (spec cobranca-asaas): configuração, geração sem
// duplicar, cancelamento, recebimento de webhook e rotinas de processamento e emissão automática.
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { comUsuario } from "@/lib/contexto";
import { confere, novoToken } from "@/lib/tokens";
import { today } from "@/lib/contabil/datas";
import { MOEDA_BASE } from "@/lib/contabil/cambio";
import { enderecoDoSistema } from "@/lib/servicos/servidor";
import { recordPayment } from "@/lib/servicos/documentos";
import { createJournal } from "@/lib/servicos/razao";
import { criarAsaas } from "./asaas";
import { ErroProvedor, TempoEsgotado, type CobrancaExterna, type ProvedorCobranca } from "./provedor";

const PROVEDOR_ASAAS = "ASAAS";
const ID_UNICO = "unica";
const STATUS_VIGENTE_ATIVO = new Set(["CRIANDO", "PENDENTE", "VENCIDA"]);
const DOIS_MINUTOS_MS = 2 * 60_000;
const LIMITE_GERAR_POR_RODADA = 20;

type Ambiente = "SANDBOX" | "PRODUCAO";

function normalizarAmbiente(v: string): Ambiente {
  return v === "PRODUCAO" ? "PRODUCAO" : "SANDBOX";
}

function mensagemErro(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function erroTemporario(e: unknown): boolean {
  return e instanceof TempoEsgotado || (e instanceof ErroProvedor && e.temporaria);
}

/** Lê a configuração pública da cobrança pelo Asaas (sem expor chave nem hash do token). */
export async function lerConfigCobranca(): Promise<{
  ativo: boolean;
  ambiente: Ambiente;
  chaveSalva: boolean;
  webhookConfigurado: boolean;
  automatico: boolean;
  bankAccountId: string | null;
  tarifaAccountId: string | null;
}> {
  const linha = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  return {
    ativo: linha?.ativo ?? false,
    ambiente: normalizarAmbiente(linha?.ambiente ?? "SANDBOX"),
    chaveSalva: !!linha?.chave,
    webhookConfigurado: !!linha?.webhookTokenHash,
    automatico: linha?.automatico ?? false,
    bankAccountId: linha?.bankAccountId ?? null,
    tarifaAccountId: linha?.tarifaAccountId ?? null,
  };
}

/** Valida e salva a configuração do Asaas; chave vazia mantém a salva. */
export async function salvarConfigCobranca(
  i: { ativo: boolean; ambiente: string; chave?: string; automatico: boolean; bankAccountId: string; tarifaAccountId: string },
  autor: { id: string; name: string },
): Promise<void> {
  if (i.ambiente !== "SANDBOX" && i.ambiente !== "PRODUCAO") throw new Error("Escolha o ambiente.");
  const linha = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  const chaveNova = i.chave?.trim() ?? "";
  const chaveSalva = linha?.chave ?? "";
  const bankAccountId = i.bankAccountId?.trim() ?? "";
  const tarifaAccountId = i.tarifaAccountId?.trim() ?? "";

  if (i.ativo) {
    if (!chaveNova && !chaveSalva) throw new Error("Informe a chave da API do Asaas.");
    if (!bankAccountId) throw new Error("Escolha a conta bancária que recebe pelo Asaas.");
    if (!tarifaAccountId) throw new Error("Escolha a conta de despesa da tarifa.");
  }

  const ativandoPrimeiraVez = i.ativo && !linha?.ativadoEm;
  const antes = linha ?? null;
  const depois = await prisma.configCobranca.upsert({
    where: { id: ID_UNICO },
    create: {
      id: ID_UNICO,
      provedor: PROVEDOR_ASAAS,
      ativo: i.ativo,
      ambiente: i.ambiente,
      chave: chaveNova,
      automatico: i.automatico,
      bankAccountId: bankAccountId || null,
      tarifaAccountId: tarifaAccountId || null,
      ativadoEm: ativandoPrimeiraVez ? new Date() : null,
    },
    update: {
      ativo: i.ativo,
      ambiente: i.ambiente,
      ...(chaveNova ? { chave: chaveNova } : {}),
      automatico: i.automatico,
      bankAccountId: bankAccountId || null,
      tarifaAccountId: tarifaAccountId || null,
      ...(ativandoPrimeiraVez ? { ativadoEm: new Date() } : {}),
    },
  });

  await comUsuario({ id: autor.id, name: autor.name, role: "ADMIN" }, () =>
    registrar(prisma, {
      entity: "ConfigCobranca",
      entityId: ID_UNICO,
      action: antes ? "UPDATE" : "CREATE",
      before: antes,
      after: depois,
      summary: i.ativo ? "Cobrança Asaas ativada" : "Configuração Asaas salva",
    }),
  );
}

/** Gera um novo token de webhook, salva apenas seu sha256 e devolve o token uma única vez. */
export async function gerarTokenWebhook(autor: { id: string; name: string }): Promise<string> {
  const { token, hash } = novoToken();
  const antes = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  const depois = await prisma.configCobranca.upsert({
    where: { id: ID_UNICO },
    create: { id: ID_UNICO, provedor: PROVEDOR_ASAAS, webhookTokenHash: hash },
    update: { webhookTokenHash: hash },
  });
  await comUsuario({ id: autor.id, name: autor.name, role: "ADMIN" }, () =>
    registrar(prisma, {
      entity: "ConfigCobranca",
      entityId: ID_UNICO,
      action: antes ? "UPDATE" : "CREATE",
      before: antes,
      after: depois,
      summary: "Token do webhook Asaas gerado",
    }),
  );
  return token;
}

/** URL pública do webhook do Asaas neste sistema. */
export async function urlDoWebhook(): Promise<string> {
  return `${await enderecoDoSistema()}/api/webhooks/asaas`;
}

/** Testa a conexão com o Asaas usando a configuração salva. */
export async function testarConexao(): Promise<{ ok: true; conta: string } | { ok: false; erro: string }> {
  const linha = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  if (!linha?.chave) return { ok: false, erro: "Informe a chave da API do Asaas." };
  try {
    const asaas = criarAsaas({ ambiente: normalizarAmbiente(linha.ambiente), chave: linha.chave });
    return await asaas.testar();
  } catch (e) {
    return { ok: false, erro: mensagemErro(e) };
  }
}

/** Devolve o provedor ativo configurado, ou null quando desligado/sem chave. */
export async function provedorAtivo(opts?: { fetch?: typeof fetch; baseUrl?: string }): Promise<ProvedorCobranca | null> {
  const linha = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  if (!linha || !linha.ativo || !linha.chave) return null;
  return criarAsaas({ ambiente: normalizarAmbiente(linha.ambiente), chave: linha.chave }, opts);
}

async function obterClienteExterno(
  provedor: ProvedorCobranca,
  contact: { id: string; name: string; document: string; email: string },
): Promise<string> {
  const salvo = await prisma.clienteCobranca.findUnique({
    where: { contactId_provedor: { contactId: contact.id, provedor: PROVEDOR_ASAAS } },
  });
  if (salvo) return salvo.externoId;

  const externoId = await provedor.buscarOuCriarCliente({
    nome: contact.name,
    documento: contact.document ?? "",
    email: contact.email ?? "",
    referencia: contact.id,
  });

  await prisma.clienteCobranca.upsert({
    where: { contactId_provedor: { contactId: contact.id, provedor: PROVEDOR_ASAAS } },
    create: { contactId: contact.id, provedor: PROVEDOR_ASAAS, externoId },
    update: { externoId },
  });
  return externoId;
}

function acharCobrancaReaproveitavel(lista: CobrancaExterna[], valor: number): CobrancaExterna | undefined {
  return lista.find((c) => c.valor === valor && (c.status === "PENDENTE" || c.status === "VENCIDA"));
}

async function concluirCriacaoCobranca(
  cobranca: { id: string; documentId: string; referencia: string; valor: number; vencimento: Date },
  doc: { id: string; number: string; contact: { id: string; name: string; document: string; email: string } },
  provedor: ProvedorCobranca,
  userName: string,
): Promise<{ ok: true; cobrancaId: string } | { ok: false; erro: string }> {
  try {
    const clienteId = await obterClienteExterno(provedor, doc.contact);
    const existentes = await provedor.buscarPorReferencia(cobranca.referencia);
    let externa = acharCobrancaReaproveitavel(existentes, cobranca.valor);

    if (!externa) {
      try {
        externa = await provedor.criarCobranca({
          clienteId,
          valor: cobranca.valor,
          vencimento: cobranca.vencimento,
          descricao: `Fatura ${doc.number}`,
          referencia: cobranca.referencia,
        });
      } catch (e) {
        if (!erroTemporario(e)) throw e;
        const msg = mensagemErro(e);
        try {
          const aposErro = await provedor.buscarPorReferencia(cobranca.referencia);
          externa = acharCobrancaReaproveitavel(aposErro, cobranca.valor);
        } catch {
          externa = undefined;
        }
        if (!externa) {
          await prisma.cobrancaOnline.update({ where: { id: cobranca.id }, data: { erro: msg } });
          return { ok: false, erro: msg };
        }
      }
    }

    const dados = await provedor.dadosDePagamento(externa.externoId);
    await prisma.cobrancaOnline.update({
      where: { id: cobranca.id },
      data: {
        status: "PENDENTE",
        externoId: externa.externoId,
        pixPayload: dados.pixPayload,
        pixImagem: dados.pixImagem,
        linhaDigitavel: dados.linhaDigitavel,
        invoiceUrl: dados.invoiceUrl || externa.invoiceUrl,
        erro: "",
      },
    });
    await prisma.history.create({
      data: { documentId: doc.id, userName, action: "Cobrança Asaas gerada", detail: externa.externoId },
    });
    return { ok: true, cobrancaId: cobranca.id };
  } catch (e) {
    const msg = mensagemErro(e);
    if (erroTemporario(e)) {
      await prisma.cobrancaOnline.update({ where: { id: cobranca.id }, data: { erro: msg } });
      return { ok: false, erro: msg };
    }
    await prisma.cobrancaOnline.update({
      where: { id: cobranca.id },
      data: { status: "ERRO", erro: msg, vigente: null },
    });
    return { ok: false, erro: msg };
  }
}

/** Gera cobrança no Asaas para uma fatura aprovada, em reais e com saldo, sem duplicar. */
export async function gerarCobranca(
  documentId: string,
  userName: string,
  opts?: { provedor?: ProvedorCobranca },
): Promise<{ ok: true; cobrancaId: string } | { ok: false; erro: string }> {
  const provedor = opts?.provedor ?? (await provedorAtivo());
  if (!provedor) return { ok: false, erro: "Cobrança pelo Asaas desligada." };

  const doc = await prisma.document.findUnique({ where: { id: documentId }, include: { contact: true } });
  if (!doc || doc.type !== "INVOICE" || doc.status !== "AUTHORISED" || doc.amountDue <= 0 || doc.currency !== MOEDA_BASE) {
    return { ok: false, erro: "Só fatura aprovada, em reais e com saldo, gera cobrança." };
  }

  const existente = await prisma.cobrancaOnline.findUnique({ where: { vigente: documentId } });
  if (existente && STATUS_VIGENTE_ATIVO.has(existente.status)) {
    return { ok: false, erro: "Esta fatura já tem cobrança no Asaas." };
  }

  const cobranca = await prisma.$transaction(async (tx) => {
    if (existente) {
      await tx.cobrancaOnline.update({ where: { id: existente.id }, data: { vigente: null } });
    }
    const criada = await tx.cobrancaOnline.create({
      data: {
        documentId: doc.id,
        vigente: doc.id,
        provedor: PROVEDOR_ASAAS,
        externoId: `pendente:${randomUUID()}`,
        referencia: doc.number,
        valor: doc.amountDue,
        vencimento: doc.dueDate ?? today(),
        status: "CRIANDO",
      },
    });
    return tx.cobrancaOnline.update({
      where: { id: criada.id },
      data: { externoId: `pendente:${criada.id}` },
    });
  });

  return concluirCriacaoCobranca(cobranca, doc, provedor, userName);
}

/** Cancela a cobrança vigente da fatura no Asaas e solta a vigência local. */
export async function cancelarCobranca(
  documentId: string,
  userName: string,
  opts?: { provedor?: ProvedorCobranca },
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const provedor = opts?.provedor ?? (await provedorAtivo());
  if (!provedor) return { ok: false, erro: "Cobrança pelo Asaas desligada." };

  const cobranca = await prisma.cobrancaOnline.findUnique({ where: { vigente: documentId } });
  if (!cobranca || !STATUS_VIGENTE_ATIVO.has(cobranca.status)) {
    return { ok: false, erro: "Nenhuma cobrança ativa para cancelar." };
  }

  try {
    if (cobranca.externoId && !cobranca.externoId.startsWith("pendente:")) {
      await provedor.cancelar(cobranca.externoId);
    }
  } catch (e) {
    return { ok: false, erro: mensagemErro(e) };
  }

  await prisma.cobrancaOnline.update({
    where: { id: cobranca.id },
    data: { status: "CANCELADA", vigente: null },
  });
  await prisma.history.create({
    data: { documentId, userName, action: "Cobrança Asaas cancelada", detail: cobranca.externoId },
  });
  return { ok: true };
}

function isUniqueConstraintError(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}

/** Recebe um evento de webhook do Asaas: autentica, valida e grava na fila sem processar na hora. */
export async function receberWebhook(
  token: string | null,
  corpo: unknown,
): Promise<{ status: 200 | 401 | 400; repetido?: boolean }> {
  const cfg = await prisma.configCobranca.findUnique({
    where: { id: ID_UNICO },
    select: { webhookTokenHash: true },
  });
  if (!token || !cfg?.webhookTokenHash || !confere(token, cfg.webhookTokenHash)) {
    return { status: 401 };
  }

  const evento = criarAsaas({ ambiente: "SANDBOX", chave: "" }).lerEvento(corpo);
  if (!evento) return { status: 400 };

  try {
    await prisma.eventoCobranca.create({
      data: {
        provedor: PROVEDOR_ASAAS,
        eventoId: evento.eventoId,
        tipo: evento.tipoOriginal,
        externoId: evento.externoId,
        corpo: JSON.stringify(corpo),
      },
    });
    return { status: 200 };
  } catch (e) {
    if (isUniqueConstraintError(e)) return { status: 200, repetido: true };
    throw e;
  }
}

const HISTORICO_STATUS: Record<"VENCIDA" | "ESTORNADA" | "CANCELADA", string> = {
  VENCIDA: "Cobrança Asaas vencida",
  ESTORNADA: "Cobrança Asaas estornada",
  CANCELADA: "Cobrança Asaas cancelada",
};

/** Processa eventos pendentes da fila em ordem de chegada, cada um em sua transação. */
export async function processarEventos(
  opts?: { provedor?: ProvedorCobranca; limite?: number },
): Promise<{ processados: number; erros: number }> {
  const pendentes = await prisma.eventoCobranca.findMany({
    where: { processadoEm: null },
    orderBy: { recebidoEm: "asc" },
    take: opts?.limite ?? 50,
  });

  const parser = opts?.provedor ?? criarAsaas({ ambiente: "SANDBOX", chave: "" });
  let processados = 0;
  let erros = 0;

  for (const ev of pendentes) {
    try {
      const resultado = await prisma.$transaction(async (tx) => {
        const evento = parser.lerEvento(JSON.parse(ev.corpo));
        if (!evento || evento.tipo === "OUTRO") {
          await tx.eventoCobranca.update({ where: { id: ev.id }, data: { processadoEm: new Date(), erro: "" } });
          return "ok" as const;
        }

        const cobranca = await tx.cobrancaOnline.findUnique({
          where: { provedor_externoId: { provedor: ev.provedor, externoId: evento.externoId } },
        });
        if (!cobranca) {
          await tx.eventoCobranca.update({
            where: { id: ev.id },
            data: { processadoEm: new Date(), erro: "Cobrança não encontrada." },
          });
          return "erro" as const;
        }

        if (evento.tipo === "RECEBIDA") {
          if (cobranca.status === "RECEBIDA") {
            await tx.eventoCobranca.update({ where: { id: ev.id }, data: { processadoEm: new Date(), erro: "" } });
            return "ok" as const;
          }

          const doc = await tx.document.findUniqueOrThrow({ where: { id: cobranca.documentId } });
          if (doc.amountDue <= 0 || doc.status === "PAID") {
            await tx.eventoCobranca.update({
              where: { id: ev.id },
              data: { processadoEm: new Date(), erro: "Fatura já quitada: confira o pagamento no Asaas." },
            });
            return "erro" as const;
          }

          const cfg = await tx.configCobranca.findUnique({ where: { id: ID_UNICO } });
          if (!cfg?.bankAccountId) throw new Error("Conta bancária do Asaas não configurada.");

          const valorPago = Math.min(evento.valor, doc.amountDue);
          const dataPgto = evento.pagoEm ?? ev.recebidoEm;
          const { payment } = await recordPayment(
            {
              documentId: doc.id,
              amount: valorPago,
              date: dataPgto,
              bankAccountId: cfg.bankAccountId,
              reference: `Asaas ${evento.externoId}`,
            },
            "Asaas",
            tx,
          );

          const tarifa = Math.max(0, evento.valor - evento.valorLiquido);
          if (tarifa > 0 && cfg.tarifaAccountId) {
            const bank = await tx.bankAccount.findUniqueOrThrow({ where: { id: cfg.bankAccountId } });
            await createJournal(tx, {
              date: dataPgto,
              narration: `Tarifa Asaas · ${doc.number}`,
              sourceType: "PAYMENT",
              sourceId: payment.id,
              lines: [
                { accountId: cfg.tarifaAccountId, debit: tarifa, credit: 0, documentId: doc.id, contactId: doc.contactId },
                { accountId: bank.accountId, debit: 0, credit: tarifa, documentId: doc.id, contactId: doc.contactId },
              ],
            });
          }

          await tx.cobrancaOnline.update({
            where: { id: cobranca.id },
            data: { valorPago, tarifa, pagoEm: dataPgto, paymentId: payment.id, status: "RECEBIDA", erro: "" },
          });
          await tx.history.create({
            data: { documentId: doc.id, userName: "Asaas", action: "Pagamento recebido pelo Asaas", detail: evento.externoId },
          });
          await tx.eventoCobranca.update({ where: { id: ev.id }, data: { processadoEm: new Date(), erro: "" } });
          return "ok" as const;
        }

        await tx.cobrancaOnline.update({
          where: { id: cobranca.id },
          data: {
            status: evento.tipo,
            ...(evento.tipo === "CANCELADA" ? { vigente: null } : {}),
          },
        });
        await tx.history.create({
          data: {
            documentId: cobranca.documentId,
            userName: "Asaas",
            action: HISTORICO_STATUS[evento.tipo],
            detail: evento.externoId,
          },
        });
        await tx.eventoCobranca.update({ where: { id: ev.id }, data: { processadoEm: new Date(), erro: "" } });
        return "ok" as const;
      });

      if (resultado === "ok") processados++;
      else erros++;
    } catch (e) {
      await prisma.eventoCobranca.update({ where: { id: ev.id }, data: { erro: mensagemErro(e) } });
      erros++;
    }
  }

  return { processados, erros };
}

/** Retoma cobranças CRIANDO (> 2 min) e gera cobranças pendentes quando o automático está ligado. */
export async function gerarPendentes(opts?: { provedor?: ProvedorCobranca }): Promise<{ geradas: number; erros: number }> {
  const cfg = await prisma.configCobranca.findUnique({ where: { id: ID_UNICO } });
  const provedor = opts?.provedor ?? (await provedorAtivo());
  if (!provedor || !cfg?.ativo) return { geradas: 0, erros: 0 };

  let geradas = 0;
  let erros = 0;
  let processados = 0;

  const corte = new Date(Date.now() - DOIS_MINUTOS_MS);
  const criando = await prisma.cobrancaOnline.findMany({
    where: { status: "CRIANDO", updatedAt: { lt: corte } },
    orderBy: { createdAt: "asc" },
    take: LIMITE_GERAR_POR_RODADA,
  });

  for (const c of criando) {
    processados++;
    const doc = await prisma.document.findUnique({ where: { id: c.documentId }, include: { contact: true } });
    if (!doc) {
      await prisma.cobrancaOnline.update({
        where: { id: c.id },
        data: { status: "ERRO", erro: "Fatura não encontrada.", vigente: null },
      });
      erros++;
      continue;
    }
    const r = await concluirCriacaoCobranca(c, doc, provedor, "Agenda");
    if (r.ok) geradas++;
    else erros++;
  }

  if (cfg.automatico && processados < LIMITE_GERAR_POR_RODADA) {
    const vigentes = await prisma.cobrancaOnline.findMany({
      where: { vigente: { not: null } },
      select: { vigente: true },
    });
    const faturas = await prisma.document.findMany({
      where: {
        type: "INVOICE",
        status: "AUTHORISED",
        currency: MOEDA_BASE,
        amountDue: { gt: 0 },
        ...(cfg.ativadoEm ? { approvedAt: { gte: cfg.ativadoEm } } : {}),
        ...(vigentes.length > 0 ? { id: { notIn: vigentes.map((v) => v.vigente!) } } : {}),
      },
      orderBy: { approvedAt: "asc" },
      take: LIMITE_GERAR_POR_RODADA - processados,
      select: { id: true },
    });

    for (const f of faturas) {
      const r = await gerarCobranca(f.id, "Agenda", { provedor });
      if (r.ok) geradas++;
      else erros++;
    }
  }

  return { geradas, erros };
}

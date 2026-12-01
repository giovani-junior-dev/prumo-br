// Fila de e-mail. Tudo entra na caixa de saída (EmailMessage QUEUED); enviarPendentes() manda pelo
// EnviadorEmail da configuração efetiva (SMTP do .env ou provedor da tela; desligado, nada sai e as
// mensagens ficam na caixa de saída). A chave e a senha ficam no cofre, nunca na tela.
// Falha temporária (4xx, conexão, 429/5xx da API) volta a ser tentada nas rodadas seguintes, até
// MAX_TENTATIVAS; falha permanente só volta pelo "Reenviar".
import { existsSync } from "node:fs";
import path from "node:path";
import type { Transporter } from "nodemailer";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db";
import { lerAnexo } from "@/lib/anexos";
import { MODELOS_PADRAO, renderModelo, type ChaveModelo, type VariaveisModelo } from "./modelos";
import { emailValido } from "./endereco";
import { MARCADOR_LINK, emitirLinkSeguro } from "./link-seguro";
import { lim } from "@/lib/limites";
import { configEnvioEfetiva, remetenteEfetivo } from "@/lib/servicos/servidor";
import { criarEnviador, enviadorSmtp, ErroEnvio, type EnviadorEmail, type MensagemSaida } from "./enviador";

export interface NovaMensagem {
  to: string;
  cc?: string;
  subject: string;
  html: string;
  text?: string;
  /** Ids de Attachment ou caminhos de arquivos gerados (PDF da fatura, relatório...). */
  attachments?: string[];
  relatedType?: string | null;
  relatedId?: string | null;
}

const listaDeEmails = (msg: string) =>
  z
    .string()
    .trim()
    .max(...lim("listaEmails", "Destinatários"))
    .refine((v) => v === "" || v.split(/[,;]/).every(emailValido), msg);

/** Envio ligado? Pela configuração efetiva (SMTP_URL do .env vence; senão, a tela). */
export async function envioAtivo(): Promise<boolean> {
  return (await configEnvioEfetiva()).provedor !== "DESLIGADO";
}

/** Quantas vezes a fila tenta sozinha uma mensagem com falha temporária. */
export const MAX_TENTATIVAS = 5;

/**
 * Mensagem em SENDING há mais que isso foi interrompida (o processo caiu no meio do envio). O servidor
 * pode ter aceitado: ela vira FAILED sem nova tentativa automática, para alguém conferir e reenviar.
 */
export const RESERVA_MS = 10 * 60_000;
export const ENVIO_INTERROMPIDO = "Envio interrompido: o servidor pode ter aceitado; confira antes de reenviar.";

/** Message-ID estável por mensagem: reenvio e nova tentativa saem com o mesmo, e o destino descarta a duplicata. */
export function messageIdDa(id: string, remetente?: string) {
  const dominio = remetente?.split("@")[1]?.trim() || "prumo.local";
  return `<${id}@${dominio}>`;
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Grava SENT depois do aceite do servidor, repetindo se o banco falhar (ex.: SQLITE_BUSY). Nunca grava FAILED. */
async function gravarEnviada(id: string): Promise<boolean> {
  for (let tentativa = 1; tentativa <= 5; tentativa++) {
    try {
      await prisma.emailMessage.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), error: "", retry: false, sendingSince: null, attempts: { increment: 1 } } });
      return true;
    } catch (e) {
      console.error(`E-mail ${id} aceito pelo servidor; falha ao gravar SENT (tentativa ${tentativa} de 5).`, e);
      await espera(50 * tentativa);
    }
  }
  return false; // fica em SENDING; depois de RESERVA_MS vira "envio interrompido", sem reenvio automático
}

/** Remetente e resposta da empresa, iguais para a fila e para o teste. Com Mailflare, sai da caixa. */
async function remetente() {
  const [empresa, efetivo] = await Promise.all([prisma.company.findFirst(), remetenteEfetivo()]);
  return {
    from: empresa ? { name: empresa.name, address: efetivo || empresa.emailFrom || empresa.email } : undefined,
    replyTo: empresa?.emailReplyTo || undefined,
  };
}

/** Enviador da rodada: o injetado, o do transporte injetado, ou o montado pela config efetiva (null = desligado). */
async function enviadorDa(opts: { enviador?: EnviadorEmail; transporte?: Transporter }): Promise<EnviadorEmail | null> {
  if (opts.enviador) return opts.enviador;
  if (opts.transporte) return enviadorSmtp(opts.transporte);
  return criarEnviador(await configEnvioEfetiva());
}

const CODIGOS_TEMPORARIOS = ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ECONNRESET"];

/** Falha que pode passar sozinha: ErroEnvio do fornecedor (429/5xx/rede) ou resposta 4xx/conexão do SMTP. */
export function falhaTemporaria(e: unknown): boolean {
  if (e instanceof ErroEnvio) return e.temporaria;
  const { responseCode, code } = (e ?? {}) as { responseCode?: number; code?: string };
  if (typeof responseCode === "number") return responseCode >= 400 && responseCode < 500;
  return !!code && CODIGOS_TEMPORARIOS.includes(code);
}

const mensagemDeErro = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Põe a mensagem na caixa de saída. */
export async function enfileirar(msg: NovaMensagem, tx: Tx = prisma) {
  const to = listaDeEmails("E-mail do destinatário inválido.").refine((v) => v !== "", "E-mail do destinatário inválido.").parse(msg.to);
  const cc = listaDeEmails("E-mail em cópia inválido.").parse(msg.cc ?? "");
  return tx.emailMessage.create({
    data: {
      to,
      cc,
      subject: msg.subject,
      html: msg.html,
      text: msg.text ?? "",
      attachments: JSON.stringify(msg.attachments ?? []),
      relatedType: msg.relatedType ?? null,
      relatedId: msg.relatedId ?? null,
    },
  });
}

/** Modelo do banco (ou o padrão), com os valores e a assinatura da empresa. */
export async function montarEmail(chave: ChaveModelo, vars: VariaveisModelo) {
  const [salvo, empresa] = await Promise.all([prisma.emailTemplate.findUnique({ where: { key: chave } }), prisma.company.findFirst()]);
  const tpl = salvo ?? MODELOS_PADRAO[chave];
  const assinatura = empresa?.emailSignature?.trim();
  return renderModelo({ subject: tpl.subject, body: assinatura ? `${tpl.body}\n\n${assinatura}` : tpl.body }, { empresa: empresa?.name ?? "", ...vars });
}

async function anexosDaMensagem(json: string): Promise<NonNullable<MensagemSaida["attachments"]>> {
  const ids = JSON.parse(json || "[]") as string[];
  const out: NonNullable<MensagemSaida["attachments"]> = [];
  for (const ref of ids) {
    const a = await lerAnexo(ref).catch(() => null);
    if (a) out.push({ filename: a.anexo.fileName, content: a.bytes, contentType: a.anexo.mime });
    else if (existsSync(ref)) out.push({ path: ref, filename: path.basename(ref) }); // sem o caminho do servidor no nome
    else throw new Error(`Anexo não encontrado: ${ref}`);
  }
  return out;
}

/**
 * Manda as mensagens QUEUED e as FAILED com falha temporária (até MAX_TENTATIVAS). Sem enviador e
 * sem transporte (e config desligada), não tenta: as mensagens ficam na caixa de saída. Cada mensagem
 * vira SENT ou FAILED (com o erro); uma falha não impede as outras.
 */
export async function enviarPendentes(opts: { enviador?: EnviadorEmail; transporte?: Transporter; limite?: number } = {}) {
  const enviador = await enviadorDa(opts);
  if (!enviador) return { enviadas: 0, falhas: 0, desligado: true };
  const { from, replyTo } = await remetente();
  const presaDesde = new Date(Date.now() - RESERVA_MS);
  // Interrompidas: o servidor pode ter aceitado; vão para FAILED sem reenvio automático.
  await prisma.emailMessage.updateMany({
    where: { status: "SENDING", sendingSince: { lt: presaDesde } },
    data: { status: "FAILED", retry: false, sendingSince: null, error: ENVIO_INTERROMPIDO },
  });
  const fila = await prisma.emailMessage.findMany({
    where: { OR: [{ status: "QUEUED" }, { status: "FAILED", retry: true, attempts: { lt: MAX_TENTATIVAS } }] },
    orderBy: { createdAt: "asc" },
    take: opts.limite ?? 50,
  });
  let enviadas = 0;
  let falhas = 0;
  for (const m of fila) {
    // Reserva: só uma rodada (deste ou de outro processo) passa daqui com a mensagem.
    const reserva = await prisma.emailMessage.updateMany({
      where: { id: m.id, status: m.status, attempts: m.attempts },
      data: { status: "SENDING", sendingSince: new Date() },
    });
    if (reserva.count !== 1) continue;
    // O link real só existe aqui: o marcador gravado no banco é trocado na memória, e nada volta para o banco.
    let html = m.html;
    let text = m.text;
    if (html.includes(MARCADOR_LINK) || text.includes(MARCADOR_LINK)) {
      try {
        const link = await emitirLinkSeguro(m.relatedId ?? "");
        html = html.replaceAll(MARCADOR_LINK, link);
        text = text.replaceAll(MARCADOR_LINK, link);
      } catch (e) {
        // Sem link possível (token usado ou vencido): a mensagem não sai com marcador, vira FAILED sem nova tentativa.
        await prisma.emailMessage.update({ where: { id: m.id }, data: { status: "FAILED", error: mensagemDeErro(e), retry: false, sendingSince: null, attempts: { increment: 1 } } });
        falhas++;
        continue;
      }
    }
    // Só o envio no try: depois do aceite do servidor a mensagem nunca vira FAILED.
    try {
      await enviador.enviar({
        from,
        replyTo,
        messageId: messageIdDa(m.id, from?.address),
        to: m.to,
        cc: m.cc || undefined,
        subject: m.subject,
        html,
        text: text || undefined,
        attachments: await anexosDaMensagem(m.attachments),
      });
    } catch (e) {
      // Recusa ou queda (inclusive depois do DATA, ETIMEDOUT/ECONNRESET): 4xx e conexão são temporárias;
      // se o servidor tiver aceitado mesmo assim, o Message-ID estável deixa o destino descartar a repetição.
      await prisma.emailMessage.update({ where: { id: m.id }, data: { status: "FAILED", error: mensagemDeErro(e), retry: falhaTemporaria(e), sendingSince: null, attempts: { increment: 1 } } });
      falhas++;
      continue;
    }
    await gravarEnviada(m.id);
    enviadas++;
  }
  return { enviadas, falhas, desligado: false };
}

let envioRodando = false;
let envioPendente = false;

/**
 * Esvazia a caixa de saída logo depois de uma ação do usuário, sem esperar a rotina. Não lança nunca.
 * Por processo, só um envio roda por vez: chamadas durante um envio pedem uma única rodada a mais.
 * Em teste (NODE_ENV=test) não faz nada, salvo com `forcar`, para as mensagens ficarem QUEUED.
 */
export async function dispararEnvio(opts: { enviar?: () => Promise<unknown>; forcar?: boolean } = {}): Promise<void> {
  if (process.env.NODE_ENV === "test" && !opts.forcar) return;
  if (envioRodando) {
    envioPendente = true;
    return;
  }
  const enviar = opts.enviar ?? (() => enviarPendentes());
  envioRodando = true;
  try {
    do {
      envioPendente = false;
      try {
        await enviar();
      } catch (e) {
        console.error("E-mail: falha no envio imediato.", e);
      }
    } while (envioPendente);
  } finally {
    envioRodando = false;
  }
}

/**
 * "Testar envio": manda na hora, fora da caixa de saída, uma mensagem pela configuração atual
 * (config efetiva, remetente e resposta da empresa). Desligado, devolve erro sem tentar.
 */
export async function enviarTeste(para: string, opts: { enviador?: EnviadorEmail; transporte?: Transporter } = {}): Promise<{ ok: true; resposta: string } | { ok: false; erro: string }> {
  const enviador = await enviadorDa(opts);
  if (!enviador) return { ok: false, erro: "Envio desligado." };
  const { from, replyTo } = await remetente();
  const quando = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  try {
    const r = await enviador.enviar({
      from,
      replyTo,
      to: para,
      subject: "Teste de envio do Prummo",
      text: `Esta é uma mensagem de teste enviada em ${quando}. Se ela chegou, o envio de e-mails está funcionando.`,
      html: `<p>Esta é uma mensagem de teste enviada em ${quando}.</p><p>Se ela chegou, o envio de e-mails está funcionando.</p>`,
    });
    return { ok: true, resposta: r.resposta };
  } catch (e) {
    return { ok: false, erro: mensagemDeErro(e) };
  }
}

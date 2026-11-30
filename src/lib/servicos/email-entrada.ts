// Rotina documentos:email (spec 08): lê as mensagens não lidas da caixa IMAP_URL, põe os anexos
// na caixa de documentos e marca a mensagem como lida. Sem IMAP_URL, a rotina não é registrada.
// Formato: imaps://usuario:senha@servidor:993/INBOX (senha com caracteres especiais em %XX).
import type { Readable } from "node:stream";
import type { ImapFlow } from "imapflow";
import { prisma } from "@/lib/db";
import { LIMITE_ANEXO } from "@/lib/anexos";
import { mensagemParaAnexos, motivoRecusa, partesAnexoDetalhadas, type Ignorado, type NoMime } from "@/lib/documentos/email-entrada";
import { enviarParaCaixa } from "./documentos-recebidos";

// Tetos por rodada (spec seguranca-dados 11): no máximo 20 mensagens e 50 MB de anexos;
// numa mensagem, no máximo 10 anexos aceitos — os seguintes viram "ignorado".
export const TETO_MENSAGENS_RODADA = 20;
export const TETO_BYTES_ANEXOS_RODADA = 50 * 1024 * 1024;
export const TETO_ANEXOS_MENSAGEM = 10;
export const MOTIVO_TETO_ANEXOS = "Mais de 10 anexos na mensagem.";
const MOTIVO_TETO_RODADA = "Mais de 50 MB de anexos na rodada.";

async function lerTudo(s: Readable): Promise<Uint8Array> {
  const partes: Buffer[] = [];
  for await (const c of s) partes.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return new Uint8Array(Buffer.concat(partes));
}

function conexao(url: string) {
  const u = new URL(url);
  if (u.protocol !== "imaps:" && u.protocol !== "imap:") throw new Error("IMAP_URL deve começar com imaps:// ou imap://.");
  const seguro = u.protocol === "imaps:";
  return {
    host: u.hostname,
    port: Number(u.port) || (seguro ? 993 : 143),
    secure: seguro,
    auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) },
    pasta: decodeURIComponent(u.pathname.replace(/^\//, "")) || "INBOX",
  };
}

interface MensagemImap {
  uid: number;
  envelope?: { subject?: string; from?: { name?: string; address?: string }[] };
  bodyStructure?: unknown;
}

const remetente = (m: MensagemImap) => m.envelope?.from?.map((a) => (a.name ? `${a.name} <${a.address}>` : (a.address ?? ""))).join(", ") ?? "";

/**
 * Uma mensagem: baixa só os anexos que podem entrar (o que passa de 10 MB pela estrutura nem é baixado;
 * acima de 10 anexos aceitos ou do teto de 50 MB da rodada, também não) e grava tudo ou nada na caixa.
 * `restanteDaRodada` leva e traz os bytes que ainda cabem na rodada.
 */
async function importarMensagem(client: ImapFlow, m: MensagemImap, de: string, assunto: string, restanteDaRodada: { valor: number }) {
  const anexos = [];
  const ignorados: Ignorado[] = [];
  let aceitos = 0;
  for (const p of partesAnexoDetalhadas((m.bodyStructure ?? {}) as NoMime)) {
    if (p.tamanho > LIMITE_ANEXO) {
      ignorados.push({ nome: p.nome, motivo: "maior que 10 MB" });
      continue;
    }
    if (aceitos >= TETO_ANEXOS_MENSAGEM) {
      ignorados.push({ nome: p.nome, motivo: MOTIVO_TETO_ANEXOS });
      continue;
    }
    if (p.tamanho > restanteDaRodada.valor) {
      ignorados.push({ nome: p.nome, motivo: MOTIVO_TETO_RODADA });
      continue;
    }
    const d = await client.download(String(m.uid), p.part, { uid: true });
    // Sem conteúdo (ex.: a conexão caiu no meio) é falha da importação, não mensagem sem anexo.
    if (!d?.content) throw new Error(`Anexo ${p.nome} não foi baixado do servidor.`);
    const bytes = await lerTudo(d.content);
    const nome = d.meta.filename || p.nome;
    const motivo = motivoRecusa(nome, bytes.byteLength);
    if (motivo) {
      ignorados.push({ nome, motivo });
      continue;
    }
    restanteDaRodada.valor -= bytes.byteLength;
    aceitos++;
    anexos.push({ nome, bytes });
  }
  const r = mensagemParaAnexos({ de, assunto, anexos });
  if (r.arquivos.length) await enviarParaCaixa(r.arquivos);
  return { arquivos: r.arquivos.length, ignorados: [...r.motivos, ...ignorados] };
}

/** Tentativas de importar uma mensagem com falha operacional antes de marcá-la lida com aviso. */
export const MAX_TENTATIVAS_ENTRADA = 3;

/**
 * Lê a caixa e devolve o resumo para a tela de rotinas. Cada mensagem é independente:
 * - anexo recusado vira "ignorado", com o motivo no resumo;
 * - falha operacional (disco, banco, download) não marca lida: o erro fica em EmailInboxError (RETRY)
 *   e a mensagem é tentada de novo; na 3ª falha ela fica lida e o aviso aparece na caixa (GAVE_UP);
 * - quando ela entra, o registro sai; se marcar como lida falhar depois de entrar, fica IMPORTED e a
 *   rodada seguinte só marca (sem importar de novo e sem aviso);
 * - o registro é por pasta + UIDVALIDITY + uid (caixa recriada repete uid); quando a mensagem entra,
 *   todo registro dela sai, inclusive o aviso;
 * - se a conexão cai no meio, a rodada para com ERRO sem contar tentativa em mensagem nenhuma.
 */
export async function lerCaixaDeEmail(url = process.env.IMAP_URL ?? ""): Promise<string> {
  if (!url) return "IMAP_URL não configurado.";
  const { ImapFlow } = await import("imapflow");
  const { pasta, ...opts } = conexao(url);
  const client = new ImapFlow({ ...opts, logger: false });
  // Queda de conexão chega como evento 'error'; sem listener, derruba o processo (servidor ou `npm run agenda`).
  // O laço trata a queda por client.usable; aqui só registra (sem a URL, que tem a senha).
  client.on("error", (e: unknown) => console.error("Caixa por e-mail: erro na conexão IMAP.", e instanceof Error ? e.message : e));
  await client.connect();
  let mensagens = 0;
  let arquivos = 0;
  let pendentes = 0;
  let desistidas = 0;
  let semMarcar = 0;
  let conexaoCaiu = false;
  const ignorados: Ignorado[] = [];
  const restanteDaRodada = { valor: TETO_BYTES_ANEXOS_RODADA };
  let processadas = 0;
  let tetoMensagens = false;
  try {
    const lock = await client.getMailboxLock(pasta);
    try {
      const naoLidas = (await client.fetchAll({ seen: false }, { uid: true, envelope: true, bodyStructure: true }, { uid: true })) as MensagemImap[];
      // Chave da mensagem: pasta + UIDVALIDITY + uid. O uid sozinho se repete se a caixa for recriada.
      const uidValidity = String(client.mailbox ? client.mailbox.uidValidity : "");
      for (const m of naoLidas) {
        if (processadas >= TETO_MENSAGENS_RODADA) {
          tetoMensagens = true;
          break;
        }
        if (restanteDaRodada.valor <= 0) break; // teto de 50 MB da rodada: o resto fica para a próxima
        processadas++;
        const de = remetente(m);
        const assunto = m.envelope?.subject ?? "";
        const uid = String(m.uid);
        const chave = { mailbox: pasta, uidValidity, uid };
        const registro = await prisma.emailInboxError.findFirst({ where: { ...chave, status: { in: ["RETRY", "IMPORTED"] } }, orderBy: { createdAt: "desc" } });
        let marcar = true;
        let entrou = registro?.status === "IMPORTED";
        if (!entrou) {
          // IMPORTED: já entrou numa rodada anterior e só faltou marcar como lida; não importa de novo.
          try {
            const r = await importarMensagem(client, m, de, assunto, restanteDaRodada);
            arquivos += r.arquivos;
            ignorados.push(...r.ignorados);
            await prisma.emailInboxError.deleteMany({ where: chave }); // entrou: sai todo registro dela, inclusive o aviso
            entrou = true;
          } catch (e) {
            // Conexão caiu: não é culpa desta mensagem nem das próximas; aborta a rodada sem contar tentativa.
            if (!client.usable) {
              conexaoCaiu = true;
              break;
            }
            // Falha operacional (disco, banco, download): tenta de novo nas próximas rodadas; na 3ª, desiste.
            const reason = e instanceof Error ? e.message : String(e);
            const attempts = (registro?.attempts ?? 0) + 1;
            const desiste = attempts >= MAX_TENTATIVAS_ENTRADA;
            const status = desiste ? "GAVE_UP" : "RETRY";
            if (registro) await prisma.emailInboxError.update({ where: { id: registro.id }, data: { reason, attempts, status, from: de, subject: assunto } });
            else await prisma.emailInboxError.create({ data: { ...chave, from: de, subject: assunto, reason, attempts, status } });
            if (desiste) desistidas++;
            else pendentes++;
            marcar = desiste;
          }
        }
        if (!marcar) continue;
        const marcou = await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch(() => false); // flag do sistema \Seen (com a barra), não a keyword "Seen"
        if (marcou) {
          mensagens++;
          await prisma.emailInboxError.deleteMany({ where: { ...chave, status: "IMPORTED" } });
          continue;
        }
        // Não marcou: se a mensagem entrou, guarda isso para não importar de novo (sem aviso de "não entrou").
        semMarcar++;
        if (entrou && registro?.status !== "IMPORTED") {
          await prisma.emailInboxError.create({ data: { ...chave, from: de, subject: assunto, reason: "Entrou na caixa; falta marcar como lida no servidor.", status: "IMPORTED" } });
        }
        if (!client.usable) {
          conexaoCaiu = true;
          break;
        }
        if (restanteDaRodada.valor <= 0) break; // teto de 50 MB da rodada: o resto fica para a próxima
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  const resumo = [
    `${mensagens} mensagem(ns) lida(s), ${arquivos} arquivo(s) na caixa de documentos.`,
    ignorados.length ? `Ignorado(s): ${ignorados.map((x) => `${x.nome} (${x.motivo})`).join(", ")}.` : "",
    pendentes ? `Com erro: ${pendentes} mensagem(ns), nova tentativa na próxima rodada.` : "",
    semMarcar ? `Sem marcar como lida: ${semMarcar} mensagem(ns), nova tentativa na próxima rodada.` : "",
    desistidas ? `Não entrou depois de ${MAX_TENTATIVAS_ENTRADA} tentativas: ${desistidas} mensagem(ns), veja a caixa de documentos.` : "",
    tetoMensagens ? `Teto da rodada: ${TETO_MENSAGENS_RODADA} mensagens; o resto fica para a próxima.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (conexaoCaiu) throw new Error(`A conexão com o servidor de e-mail caiu no meio da leitura; as mensagens restantes ficam para a próxima rodada. ${resumo}`);
  return resumo;
}

/** Mensagens que não entraram (desistência depois das tentativas) nos últimos 30 dias, para a tela da caixa de documentos. */
export function errosDaCaixaDeEmail(agora = new Date()) {
  return prisma.emailInboxError.findMany({ where: { status: "GAVE_UP", createdAt: { gte: new Date(agora.getTime() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 20 });
}

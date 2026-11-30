// Contrato do envio de e-mail: a fila, o "Testar envio" e as rotinas falam com um EnviadorEmail,
// nunca com um fornecedor direto. SMTP continua nodemailer; Resend, Brevo e Mailflare saem por fetch,
// sem SDK. A chave da API nunca aparece em erro nem em log.
import { readFile } from "node:fs/promises";
import nodemailer, { type Transporter } from "nodemailer";

export type Provedor = "DESLIGADO" | "SMTP" | "RESEND" | "BREVO" | "MAILFLARE";
export const PROVEDORES: Provedor[] = ["DESLIGADO", "SMTP", "RESEND", "BREVO", "MAILFLARE"];
export const ROTULO_PROVEDOR: Record<Provedor, string> = {
  DESLIGADO: "Desligado",
  SMTP: "SMTP",
  RESEND: "Resend (API)",
  BREVO: "Brevo (API)",
  MAILFLARE: "Mailflare (API)",
};

export interface ConfigEnvio {
  provedor: Provedor;
  smtpUrl: string;
  apiUrl: string;
  apiChave: string;
  /** Mailflare: caixa de envio (vazios fora do Mailflare e no SMTP_URL do .env). */
  caixaId: string;
  caixaEndereco: string;
}

/** Tempo limite de todo fetch por API: estouro vira ErroEnvio temporário, a fila volta a tentar. */
export const TEMPO_LIMITE_MS = 20_000;

/** type do anexo pelo nome do arquivo (Contrato Mailflare). */
const tipoAnexo = (filename: string) =>
  filename.toLowerCase().endsWith(".pdf") ? "application/pdf" : filename.toLowerCase().endsWith(".xml") ? "application/xml" : "application/octet-stream";

export interface MensagemSaida {
  from?: { name: string; address: string };
  replyTo?: string;
  messageId?: string;
  to: string;
  cc?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; content?: Buffer; path?: string; contentType?: string }[];
}

export interface EnviadorEmail {
  enviar(m: MensagemSaida): Promise<{ resposta: string }>;
}

/** Falha que pode voltar a ser tentada sozinha (429, 5xx, rede) ou não (4xx de chave/parâmetro). */
export class ErroEnvio extends Error {
  constructor(mensagem: string, public temporaria: boolean) {
    super(mensagem);
  }
}

/** Enviador por um transporte nodemailer (SMTP): mesmo formato de mensagem da fila. */
export function enviadorSmtp(t: Transporter): EnviadorEmail {
  return {
    async enviar(m: MensagemSaida) {
      const info = await t.sendMail(m as Parameters<typeof t.sendMail>[0]);
      return { resposta: String((info as { response?: string }).response ?? "") };
    },
  };
}

/** Anexos com path são lidos do disco; todos viram base64 para o corpo da API. */
async function anexosBase64(m: MensagemSaida) {
  const out: { filename: string; content: string }[] = [];
  for (const a of m.attachments ?? []) {
    const content = a.path ? (await readFile(a.path)).toString("base64") : (a.content ?? Buffer.alloc(0)).toString("base64");
    out.push({ filename: a.filename, content });
  }
  return out;
}

const remetenteStr = (m: MensagemSaida) => (m.from ? `${m.from.name} <${m.from.address}>` : "");
const listaDestinatarios = (v: string) => v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const trecho = (corpo: string) => (corpo || "").slice(0, 200);

/** POST JSON com o fetch dado (ou o global), convertendo respostas e erros nas regras do Contrato. */
function enviadorApi(
  nome: string,
  cfg: ConfigEnvio,
  montar: (m: MensagemSaida, anexos: { filename: string; content: string }[]) => Record<string, unknown>,
  url: string,
  cabecalhos: Record<string, string>,
  opts?: { fetch?: typeof fetch; timeoutMs?: number },
): EnviadorEmail {
  const fetchF = opts?.fetch ?? fetch;
  return {
    async enviar(m: MensagemSaida) {
      const corpo = montar(m, await anexosBase64(m));
      // Tempo limite do provedor: AbortSignal.timeout corta o fetch; provedor parado nunca deixa o
      // chamador girando (A5, spec mailflare-caixa).
      const sinal = AbortSignal.timeout(opts?.timeoutMs ?? TEMPO_LIMITE_MS);
      let res: Response;
      try {
        res = await fetchF(url, { method: "POST", headers: cabecalhos, body: JSON.stringify(corpo), signal: sinal });
      } catch (e) {
        if (sinal.aborted || (e instanceof Error && e.name === "TimeoutError")) {
          throw new ErroEnvio(`${nome} não respondeu em 20 s.`, true);
        }
        throw new ErroEnvio(`${nome} respondeu erro de rede: ${trecho((e instanceof Error ? e.message : String(e)).replaceAll(cfg.apiChave, "***"))}`, true);
      }
      const texto = await res.text();
      if (res.ok) {
        let id = "";
        try {
          const j = JSON.parse(texto) as Record<string, unknown>;
          id = String(j.id ?? j.messageId ?? "");
        } catch {
          id = "";
        }
        return { resposta: id ? `${res.status} ${id}` : `${res.status}` };
      }
      const temporaria = res.status === 429 || res.status >= 500;
      // A chave nunca aparece em erro nem em log: se o corpo a ecoar, sai da mensagem.
      throw new ErroEnvio(`${nome} respondeu ${res.status}: ${trecho(texto.replaceAll(cfg.apiChave, "***"))}`, temporaria);
    },
  };
}

/**
 * Monta o enviador pela configuração efetiva. DESLIGADO → null (a fila e o teste ficam parados).
 * SMTP cria o transporte com o listener de 'error' (um evento sem listener derruba o processo).
 */
export function criarEnviador(cfg: ConfigEnvio, opts?: { fetch?: typeof fetch; timeoutMs?: number }): EnviadorEmail | null {
  switch (cfg.provedor) {
    case "DESLIGADO":
      return null;
    case "SMTP": {
      const t = nodemailer.createTransport(cfg.smtpUrl);
      t.on("error", (e) => console.error("E-mail: erro no transporte SMTP.", e instanceof Error ? e.message : e));
      return enviadorSmtp(t);
    }
    case "RESEND":
      return enviadorApi(
        "Resend",
        cfg,
        (m, anexos) => ({
          ...(m.from ? { from: remetenteStr(m) } : {}),
          to: listaDestinatarios(m.to),
          ...(m.cc ? { cc: listaDestinatarios(m.cc) } : {}),
          ...(m.replyTo ? { reply_to: m.replyTo } : {}),
          subject: m.subject,
          html: m.html,
          ...(m.text ? { text: m.text } : {}),
          ...(m.messageId ? { headers: { "Message-ID": m.messageId } } : {}),
          ...(anexos.length ? { attachments: anexos } : {}),
        }),
        "https://api.resend.com/emails",
        { Authorization: `Bearer ${cfg.apiChave}` },
        opts,
      );
    case "BREVO":
      return enviadorApi(
        "Brevo",
        cfg,
        (m, anexos) => ({
          ...(m.from ? { sender: { name: m.from.name, email: m.from.address } } : {}),
          to: listaDestinatarios(m.to).map((email) => ({ email })),
          ...(m.cc ? { cc: listaDestinatarios(m.cc).map((email) => ({ email })) } : {}),
          ...(m.replyTo ? { replyTo: { email: m.replyTo } } : {}),
          subject: m.subject,
          htmlContent: m.html,
          ...(m.text ? { textContent: m.text } : {}),
          ...(m.messageId ? { headers: { "Message-ID": m.messageId } } : {}),
          ...(anexos.length ? { attachment: anexos.map((a) => ({ name: a.filename, content: a.content })) } : {}),
        }),
        "https://api.brevo.com/v3/smtp/email",
        { "api-key": cfg.apiChave },
        opts,
      );
    case "MAILFLARE":
      return enviadorApi(
        "Mailflare",
        cfg,
        (m, anexos) => {
          const remetente = cfg.caixaEndereco || m.from?.address || "";
          return {
            ...(cfg.caixaId ? { mailboxId: cfg.caixaId } : {}),
            ...(remetente ? { from: `${m.from?.name ?? ""} <${remetente}>` } : {}),
            to: m.to,
            ...(m.cc ? { cc: m.cc } : {}),
            subject: m.subject,
            html: m.html,
            ...(m.text ? { text: m.text } : {}),
            ...(anexos.length ? { attachments: anexos.map((a) => ({ filename: a.filename, type: tipoAnexo(a.filename), contentBase64: a.content })) } : {}),
          };
        },
        `${cfg.apiUrl.replace(/\/+$/, "")}/api/v1/send`,
        { Authorization: `Bearer ${cfg.apiChave}` },
        opts,
      );
  }
}

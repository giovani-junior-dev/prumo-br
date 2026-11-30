// A2 (spec configuracao-servidor): Resend, Brevo e Mailflare fazem a requisição do Contrato (URL,
// cabeçalho de chave e corpo) com fetch simulado; 429/500 viram ErroEnvio temporário, 401 permanente;
// a chave da API não aparece em nenhuma mensagem de erro. SMTP continua pelo nodemailer.
import { describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { criarEnviador, enviadorSmtp, ErroEnvio, PROVEDORES, ROTULO_PROVEDOR, type ConfigEnvio, type MensagemSaida } from "@/lib/email/enviador";

const CHAVE = "re-SECRETA_9f8q7w";
const cfg = (provedor: ConfigEnvio["provedor"], apiUrl = "https://mail.exemplo.com/"): ConfigEnvio => ({
  provedor,
  smtpUrl: "",
  apiUrl,
  apiChave: CHAVE,
  caixaId: "mbx_caixa_01",
  caixaEndereco: "envios@aurora.example",
});

const mensagem: MensagemSaida = {
  from: { name: "Aurora", address: "financeiro@aurora.example" },
  replyTo: "responda@aurora.example",
  messageId: "<m1@aurora.example>",
  to: "cliente@exemplo.com, outro@exemplo.com",
  cc: "copia@exemplo.com",
  subject: "Fatura FAT-1",
  html: "<p>Olá</p>",
  text: "Olá",
  attachments: [{ filename: "fatura.pdf", content: Buffer.from("pdf") }],
};

type Chamada = { url: string; init: RequestInit };
function fetchFalso(status: number, corpo: string) {
  const chamadas: Chamada[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    chamadas.push({ url: String(url), init });
    return new Response(corpo, { status });
  }) as typeof fetch;
  return { f, chamadas };
}

describe("contrato do enviador", () => {
  it("PROVEDORES e rótulos", () => {
    expect(PROVEDORES).toEqual(["DESLIGADO", "SMTP", "RESEND", "BREVO", "MAILFLARE"]);
    expect(ROTULO_PROVEDOR.MAILFLARE).toBe("Mailflare (API)");
  });

  it("DESLIGADO → null", () => {
    expect(criarEnviador(cfg("DESLIGADO"))).toBeNull();
  });
});

describe("Resend (API)", () => {
  it("faz a requisição do Contrato", async () => {
    const { f, chamadas } = fetchFalso(200, JSON.stringify({ id: "abc-1" }));
    const r = await criarEnviador(cfg("RESEND"), { fetch: f })!.enviar(mensagem);
    expect(r).toEqual({ resposta: "200 abc-1" });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].url).toBe("https://api.resend.com/emails");
    expect((chamadas[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CHAVE}`);
    const corpo = JSON.parse(String(chamadas[0].init.body)) as Record<string, unknown>;
    expect(corpo).toMatchObject({
      from: "Aurora <financeiro@aurora.example>",
      to: ["cliente@exemplo.com", "outro@exemplo.com"],
      cc: ["copia@exemplo.com"],
      reply_to: "responda@aurora.example",
      subject: "Fatura FAT-1",
      html: "<p>Olá</p>",
      text: "Olá",
      headers: { "Message-ID": "<m1@aurora.example>" },
    });
    expect(corpo.attachments).toEqual([{ filename: "fatura.pdf", content: Buffer.from("pdf").toString("base64") }]);
  });

  it("429 vira ErroEnvio temporário e 401 permanente, sem a chave na mensagem", async () => {
    for (const [status, temporaria] of [[429, true], [500, true], [401, false]] as const) {
      const { f } = fetchFalso(status, "limite de requisições com a chave re-SECRETA_9f8q7w");
      const erro = await criarEnviador(cfg("RESEND"), { fetch: f })!.enviar(mensagem).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(ErroEnvio);
      expect(erro).toMatchObject({ temporaria, message: expect.not.stringContaining(CHAVE) });
    }
  });
});

describe("Brevo (API)", () => {
  it("faz a requisição do Contrato", async () => {
    const { f, chamadas } = fetchFalso(201, JSON.stringify({ messageId: "b-9" }));
    const r = await criarEnviador(cfg("BREVO"), { fetch: f })!.enviar(mensagem);
    expect(r).toEqual({ resposta: "201 b-9" });
    expect(chamadas[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect((chamadas[0].init.headers as Record<string, string>)["api-key"]).toBe(CHAVE);
    const corpo = JSON.parse(String(chamadas[0].init.body)) as Record<string, unknown>;
    expect(corpo).toMatchObject({
      sender: { name: "Aurora", email: "financeiro@aurora.example" },
      to: [{ email: "cliente@exemplo.com" }, { email: "outro@exemplo.com" }],
      cc: [{ email: "copia@exemplo.com" }],
      replyTo: { email: "responda@aurora.example" },
      subject: "Fatura FAT-1",
      htmlContent: "<p>Olá</p>",
      textContent: "Olá",
      headers: { "Message-ID": "<m1@aurora.example>" },
    });
    expect(corpo.attachment).toEqual([{ name: "fatura.pdf", content: Buffer.from("pdf").toString("base64") }]);
  });

  it("500 vira ErroEnvio temporário", async () => {
    const { f } = fetchFalso(500, "erro interno com a chave re-SECRETA_9f8q7w");
    const erro = await criarEnviador(cfg("BREVO"), { fetch: f })!.enviar(mensagem).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroEnvio);
    expect(erro).toMatchObject({ temporaria: true, message: expect.not.stringContaining(CHAVE) });
  });
});

describe("Mailflare (API)", () => {
  it("faz a requisição do Contrato com a caixa de envio (mailboxId, from da caixa, sem reply_to)", async () => {
    const { f, chamadas } = fetchFalso(200, JSON.stringify({ id: "mf-3" }));
    const r = await criarEnviador(cfg("MAILFLARE", "https://mail.exemplo.com/"), { fetch: f })!.enviar(mensagem);
    expect(r).toEqual({ resposta: "200 mf-3" });
    expect(chamadas[0].url).toBe("https://mail.exemplo.com/api/v1/send");
    expect((chamadas[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CHAVE}`);
    const corpo = JSON.parse(String(chamadas[0].init.body)) as Record<string, unknown>;
    expect(corpo).toMatchObject({
      mailboxId: "mbx_caixa_01",
      from: "Aurora <envios@aurora.example>",
      to: "cliente@exemplo.com, outro@exemplo.com",
      cc: "copia@exemplo.com",
      subject: "Fatura FAT-1",
      html: "<p>Olá</p>",
      text: "Olá",
    });
    expect(corpo.reply_to).toBeUndefined();
    // Anexos no formato do Mailflare, type pelo nome do arquivo.
    expect(corpo.attachments).toEqual([
      { filename: "fatura.pdf", type: "application/pdf", contentBase64: Buffer.from("pdf").toString("base64") },
    ]);
  });

  it("anexo sem extensão conhecida sai como application/octet-stream; .xml como application/xml", async () => {
    const { f, chamadas } = fetchFalso(200, "{}");
    await criarEnviador(cfg("MAILFLARE"), { fetch: f })!.enviar({
      ...mensagem,
      attachments: [
        { filename: "nota.xml", content: Buffer.from("xml") },
        { filename: "binario", content: Buffer.from("x") },
      ],
    });
    const corpo = JSON.parse(String(chamadas[0].init.body)) as { attachments: { filename: string; type: string }[] };
    expect(corpo.attachments.map((a) => [a.filename, a.type])).toEqual([
      ["nota.xml", "application/xml"],
      ["binario", "application/octet-stream"],
    ]);
  });

  it("sem caixa configurada, o from cai no remetente da mensagem", async () => {
    const { f, chamadas } = fetchFalso(200, "{}");
    const semCaixa = { ...cfg("MAILFLARE"), caixaId: "", caixaEndereco: "" };
    await criarEnviador(semCaixa, { fetch: f })!.enviar({ ...mensagem, attachments: [] });
    const corpo = JSON.parse(String(chamadas[0].init.body)) as Record<string, unknown>;
    expect(corpo.mailboxId).toBeUndefined();
    expect(corpo.from).toBe("Aurora <financeiro@aurora.example>");
  });

  it("resposta 2xx sem id no JSON devolve só o status", async () => {
    const { f } = fetchFalso(200, "ok");
    const r = await criarEnviador(cfg("MAILFLARE"), { fetch: f })!.enviar({ ...mensagem, attachments: [] });
    expect(r.resposta).toBe("200");
  });

  it("erro de rede vira ErroEnvio temporário", async () => {
    const f = (async () => {
      throw new Error("socket caiu com a chave re-SECRETA_9f8q7w");
    }) as typeof fetch;
    const erro = await criarEnviador(cfg("MAILFLARE"), { fetch: f })!.enviar(mensagem).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroEnvio);
    expect(erro).toMatchObject({ temporaria: true, message: expect.not.stringContaining(CHAVE) });
  });

  it("A5: provedor que não responde estoura em ErroEnvio temporário com o tempo limite injetado", async () => {
    // fetch falso que nunca responde, mas honra o AbortSignal como o fetch real
    const f = (async (_url: string | URL, init: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(init.signal!.reason));
      })) as typeof fetch;
    const erro = await criarEnviador(cfg("MAILFLARE"), { fetch: f, timeoutMs: 10 })!.enviar(mensagem).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroEnvio);
    expect(erro).toMatchObject({ temporaria: true, message: "Mailflare não respondeu em 20 s." });
  });

  it("todo fetch por API usa o tempo limite de 20 s por padrão (Resend)", async () => {
    const f = (async (_url: string | URL, init: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(init.signal!.reason));
      })) as typeof fetch;
    const erro = await criarEnviador(cfg("RESEND"), { fetch: f, timeoutMs: 10 })!.enviar(mensagem).catch((e: unknown) => e);
    expect(erro).toMatchObject({ temporaria: true, message: "Resend não respondeu em 20 s." });
  });
});

describe("SMTP", () => {
  it("enviadorSmtp manda pela sendMail do transporte e devolve a resposta", async () => {
    const t = nodemailer.createTransport({ jsonTransport: true });
    const espiao = vi.spyOn(t, "sendMail");
    const r = await enviadorSmtp(t).enviar(mensagem);
    expect(espiao).toHaveBeenCalledTimes(1);
    const m = espiao.mock.calls[0][0] as { from: { name: string; address: string }; attachments: { content: Buffer }[] };
    expect(m.from).toEqual({ name: "Aurora", address: "financeiro@aurora.example" });
    expect(m.attachments[0].content).toBe(Buffer.from("pdf").toString("base64"));
    expect(typeof r.resposta).toBe("string");
  });

  it("criarEnviador SMTP monta o transporte a partir da smtpUrl", () => {
    const enviador = criarEnviador({ ...cfg("SMTP"), smtpUrl: "smtp://usuario:senha@127.0.0.1:2525" });
    expect(enviador).not.toBeNull();
  });
});

describe("ErroEnvio", () => {
  it("carrega a marca de temporária", () => {
    expect(new ErroEnvio("x", true).temporaria).toBe(true);
    expect(new ErroEnvio("y", false).temporaria).toBe(false);
  });
});

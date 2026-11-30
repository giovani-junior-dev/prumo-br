// A3 e Comportamento 2 (spec configuracao-servidor): precedência do envio (SMTP_URL do .env vence a
// tela), cofre (smtpUrl/apiChave cifrados "v1:" e mascarados na auditoria) e envio real pela config
// da tela contra um SMTP falso.
import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma, prismaBase } from "@/lib/db";
import {
  configEnvioEfetiva,
  enderecoDoSistema,
  estadoEndereco,
  estadoEnvio,
  lerConfigTela,
  remetenteEfetivo,
  salvarConfigEnvio,
  salvarEndereco,
} from "@/lib/servicos/servidor";
import { enviarPendentes, enviarTeste, enfileirar } from "@/lib/email";

interface Recebida {
  de: string;
  para: string[];
  dados: string;
}

/** Servidor SMTP mínimo: aceita tudo e guarda envelope e corpo de cada mensagem. */
function servidorSmtp() {
  const recebidas: Recebida[] = [];
  const server = net.createServer((sock) => {
    let atual: Recebida = { de: "", para: [], dados: "" };
    let emDados = false;
    let resto = "";
    sock.on("error", () => undefined);
    sock.write("220 teste ESMTP\r\n");
    sock.on("data", (chunk) => {
      resto += chunk.toString("utf8");
      let i: number;
      while ((i = resto.indexOf("\r\n")) >= 0) {
        const linha = resto.slice(0, i);
        resto = resto.slice(i + 2);
        if (emDados) {
          if (linha === ".") {
            emDados = false;
            recebidas.push(atual);
            atual = { de: "", para: [], dados: "" };
            sock.write("250 ok\r\n");
          } else atual.dados += linha + "\n";
          continue;
        }
        const cmd = linha.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") sock.write("250 teste\r\n");
        else if (cmd === "MAIL") (atual.de = linha.match(/<(.*)>/)?.[1] ?? ""), sock.write("250 ok\r\n");
        else if (cmd === "RCPT") (atual.para.push(linha.match(/<(.*)>/)?.[1] ?? ""), sock.write("250 ok\r\n"));
        else if (cmd === "DATA") (emDados = true), sock.write("354 manda\r\n");
        else if (cmd === "QUIT") sock.end("221 tchau\r\n");
        else sock.write("250 ok\r\n");
      }
    });
  });
  return { server, recebidas };
}

const smtp = servidorSmtp();
const AUTOR = { id: "teste", name: "Teste" };
const smtpUrlPorta = () => {
  const { port } = smtp.server.address() as net.AddressInfo;
  return `smtp://127.0.0.1:${port}?ignoreTLS=true`;
};

beforeAll(async () => {
  await new Promise<void>((r) => smtp.server.listen(0, "127.0.0.1", () => r()));
});

afterAll(async () => {
  smtp.server.close();
  await prisma.$disconnect();
  await prismaBase.$disconnect();
});

beforeEach(async () => {
  delete process.env.SMTP_URL;
  delete process.env.APP_URL;
  await prisma.configServidor.deleteMany();
  await prisma.emailMessage.deleteMany();
  await prisma.auditLog.deleteMany({ where: { entity: "ConfigServidor" } });
});

describe("precedência do envio (A3)", () => {
  it("SMTP_URL no ambiente vence a tela", async () => {
    await salvarConfigEnvio({ provedor: "RESEND", apiChave: "chave-tela" }, AUTOR);
    process.env.SMTP_URL = smtpUrlPorta();
    await expect(configEnvioEfetiva()).resolves.toMatchObject({ provedor: "SMTP", origem: "env" });
    await expect(estadoEnvio()).resolves.toMatchObject({ ligado: true, origem: "env", provedor: "SMTP" });
  });

  it("sem SMTP_URL, vale a linha ConfigServidor; ausente é DESLIGADO", async () => {
    await expect(estadoEnvio()).resolves.toMatchObject({ ligado: false, origem: "tela", provedor: "DESLIGADO" });
    await expect(enviarPendentes()).resolves.toEqual({ enviadas: 0, falhas: 0, desligado: true });
    await salvarConfigEnvio({ provedor: "RESEND", apiChave: "re-chave" }, AUTOR);
    await expect(configEnvioEfetiva()).resolves.toMatchObject({ provedor: "RESEND", apiChave: "re-chave", origem: "tela" });
    await expect(estadoEnvio()).resolves.toMatchObject({ ligado: true, origem: "tela", provedor: "RESEND" });
  });
});

describe("salvarConfigEnvio", () => {
  it("valida com as mensagens exatas", async () => {
    await expect(salvarConfigEnvio({ provedor: "ENIGMA" }, AUTOR)).rejects.toThrow("Escolha o servidor de envio.");
    await expect(salvarConfigEnvio({ provedor: "SMTP", smtpUrl: "http://x" }, AUTOR)).rejects.toThrow("Informe o endereço SMTP (smtp://usuario:senha@servidor:587).");
    await expect(salvarConfigEnvio({ provedor: "SMTP" }, AUTOR)).rejects.toThrow("Informe o endereço SMTP (smtp://usuario:senha@servidor:587).");
    await expect(salvarConfigEnvio({ provedor: "RESEND" }, AUTOR)).rejects.toThrow("Informe a chave da API.");
    await expect(salvarConfigEnvio({ provedor: "BREVO" }, AUTOR)).rejects.toThrow("Informe a chave da API.");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE" }, AUTOR)).rejects.toThrow("Informe a chave da API.");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "ftp://x" }, AUTOR)).rejects.toThrow("Informe o endereço da API do Mailflare (https://...).");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "http://10.0.0.1" }, AUTOR)).rejects.toThrow("Informe o endereço da API do Mailflare (https://...).");
  });

  it("Mailflare sem caixa é recusado (A2); com caixa válida passa", async () => {
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example" }, AUTOR)).rejects.toThrow("Informe o ID da caixa do Mailflare (mbx_...).");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "caixa-1" }, AUTOR)).rejects.toThrow("Informe o ID da caixa do Mailflare (mbx_...).");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_12" }, AUTOR)).rejects.toThrow("Informe o ID da caixa do Mailflare (mbx_...).");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01" }, AUTOR)).rejects.toThrow("Informe o endereço da caixa do Mailflare.");
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "nao-e-email" }, AUTOR)).rejects.toThrow("Informe o endereço da caixa do Mailflare.");
    await salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "envios@aurora.example" }, AUTOR);
    await expect(lerConfigTela()).resolves.toMatchObject({ caixaId: "mbx_caixa_01", caixaEndereco: "envios@aurora.example" });
  });

  it("Mailflare: salvar de novo com ID da caixa vazio recusa e mantém o salvo (A2)", async () => {
    await salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "envios@aurora.example" }, AUTOR);
    await expect(
      salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "", apiCaixaEndereco: "financeiro-e2e@meusapp.uk" }, AUTOR),
    ).rejects.toThrow("Informe o ID da caixa do Mailflare (mbx_...).");
    await expect(
      salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "" }, AUTOR),
    ).rejects.toThrow("Informe o endereço da caixa do Mailflare.");
    await expect(lerConfigTela()).resolves.toMatchObject({ caixaId: "mbx_caixa_01", caixaEndereco: "envios@aurora.example" });
  });

  it("Mailflare aceita http:// só para localhost e 127.0.0.1", async () => {
    const caixa = { apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "envios@aurora.example" };
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "http://localhost:8080", ...caixa }, AUTOR)).resolves.toBeUndefined();
    await salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "http://127.0.0.1:9000", ...caixa }, AUTOR);
    await expect(salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", ...caixa }, AUTOR)).resolves.toBeUndefined();
  });

  it("grava cifrado no banco e lê em claro pelo prisma estendido", async () => {
    await salvarConfigEnvio({ provedor: "SMTP", smtpUrl: "smtp://usuario:senha-secreta@127.0.0.1:587" }, AUTOR);
    const bruto = await prismaBase.configServidor.findUniqueOrThrow({ where: { id: "unica" } });
    expect(bruto.smtpUrl).toMatch(/^v1:/);
    expect(bruto.smtpUrl).not.toContain("senha-secreta");
    const claro = await prisma.configServidor.findUniqueOrThrow({ where: { id: "unica" } });
    expect(claro.smtpUrl).toBe("smtp://usuario:senha-secreta@127.0.0.1:587");
  });

  it("campo vazio mantém o valor salvo; auditoria mascara o cofre", async () => {
    await salvarConfigEnvio({ provedor: "RESEND", apiChave: "chave-original-9876" }, AUTOR);
    await salvarConfigEnvio({ provedor: "RESEND" }, AUTOR);
    await expect(configEnvioEfetiva()).resolves.toMatchObject({ provedor: "RESEND", apiChave: "chave-original-9876" });
    const [linha] = await prisma.auditLog.findMany({ where: { entity: "ConfigServidor" }, orderBy: { at: "desc" } });
    expect(linha?.action).toBe("UPDATE");
    expect(linha?.before).not.toContain("chave-original-9876");
    expect(linha?.before).toContain("••••9876");
    expect(linha?.after).not.toContain("chave-original-9876");
    expect(linha?.after).toContain("••••9876");
  });

  it("a tela vê só salvo/não salvo", async () => {
    await salvarConfigEnvio({ provedor: "SMTP", smtpUrl: "smtp://u:senha@srv:587" }, AUTOR);
    await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "" } });
    await expect(lerConfigTela()).resolves.toEqual({
      provedor: "SMTP",
      smtpSalvo: true,
      apiUrl: "",
      chaveSalva: false,
      appUrl: "",
      caixaId: "",
      caixaEndereco: "",
      remetente: expect.any(String),
    });
  });
});

describe("caixa de envio do Mailflare (spec mailflare-caixa)", () => {
  it("configEnvioEfetiva traz caixaId/caixaEndereco só no Mailflare", async () => {
    await salvarConfigEnvio({ provedor: "RESEND", apiChave: "re-chave" }, AUTOR);
    await expect(configEnvioEfetiva()).resolves.toMatchObject({ caixaId: "", caixaEndereco: "" });
    await salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "envios@aurora.example" }, AUTOR);
    await expect(configEnvioEfetiva()).resolves.toMatchObject({ provedor: "MAILFLARE", caixaId: "mbx_caixa_01", caixaEndereco: "envios@aurora.example" });
  });

  it("remetente efetivo: a caixa no Mailflare, a empresa fora (A3 e Comportamento 2)", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "financeiro@aurora.example" } });
    await salvarConfigEnvio({ provedor: "RESEND", apiChave: "re-chave" }, AUTOR);
    await expect(remetenteEfetivo()).resolves.toBe("financeiro@aurora.example");
    await salvarConfigEnvio({ provedor: "MAILFLARE", apiChave: "c", apiUrl: "https://mail.aurora.example", apiCaixaId: "mbx_caixa_01", apiCaixaEndereco: "envios@aurora.example" }, AUTOR);
    await expect(remetenteEfetivo()).resolves.toBe("envios@aurora.example");
    await expect(lerConfigTela()).resolves.toMatchObject({ remetente: "envios@aurora.example", caixaId: "mbx_caixa_01" });
  });
});

describe("envio pela config da tela (SMTP falso)", () => {
  beforeEach(() => {
    smtp.recebidas.length = 0;
  });

  it("a fila usa a config da tela quando não há SMTP_URL", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "financeiro@aurora.example" } });
    await salvarConfigEnvio({ provedor: "SMTP", smtpUrl: smtpUrlPorta() }, AUTOR);
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Fatura FAT-1", html: "<p>Olá</p>" });
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    expect(smtp.recebidas).toHaveLength(1);
    expect(smtp.recebidas[0].para).toEqual(["cliente@exemplo.com"]);
    expect((await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("SENT");
  });

  it("enviarTeste usa a config efetiva", async () => {
    await salvarConfigEnvio({ provedor: "SMTP", smtpUrl: smtpUrlPorta() }, AUTOR);
    const r = await enviarTeste("eu@exemplo.com");
    expect(r.ok).toBe(true);
    expect(smtp.recebidas).toHaveLength(1);
    expect(smtp.recebidas[0].para).toEqual(["eu@exemplo.com"]);
  });
});

describe("endereço do sistema", () => {
  it("salvarEndereco grava só a origem e recusa o que não é http/https", async () => {
    await expect(salvarEndereco("ftp://x.com", AUTOR)).rejects.toThrow("Informe o endereço completo, por exemplo https://financeiro.suaempresa.com.br.");
    await expect(salvarEndereco("sem esquema", AUTOR)).rejects.toThrow("Informe o endereço completo, por exemplo https://financeiro.suaempresa.com.br.");
    await expect(salvarEndereco("https://financeiro.suaempresa.com.br/planos", AUTOR)).resolves.toBe("https://financeiro.suaempresa.com.br");
    await expect(enderecoDoSistema()).resolves.toBe("https://financeiro.suaempresa.com.br");
  });

  it("estadoEndereco: tela > env > padrão, com aviso para localhost", async () => {
    await expect(estadoEndereco({})).resolves.toMatchObject({ origem: "padrao", aviso: true, url: expect.stringContaining("localhost") });
    await expect(estadoEndereco({ APP_URL: "http://127.0.0.1:3000" })).resolves.toMatchObject({ url: "http://127.0.0.1:3000", origem: "env", aviso: true });
    await salvarEndereco("https://financeiro.suaempresa.com.br", AUTOR);
    await expect(estadoEndereco()).resolves.toMatchObject({ url: "https://financeiro.suaempresa.com.br", origem: "tela", aviso: false });
  });

  it("enderecoDoSistema sem tela usa o do .env", async () => {
    await expect(enderecoDoSistema({ APP_URL: "https://do-env.example" })).resolves.toBe("https://do-env.example");
  });
});

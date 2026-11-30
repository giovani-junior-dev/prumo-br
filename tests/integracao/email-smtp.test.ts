// Fila de e-mail pelo caminho real: enviarPendentes() sem transporte injetado chama
// nodemailer.createTransport(SMTP_URL) e conversa SMTP com um servidor em memória (node:net).
// Protege a troca de versão do nodemailer (6 → 7, exigida pelo next-auth do Next 16).
import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { enfileirar, enviarPendentes } from "@/lib/email";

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
    sock.on("error", () => undefined); // o cliente pode fechar a conexão sem QUIT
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

beforeAll(async () => {
  await new Promise<void>((r) => smtp.server.listen(0, "127.0.0.1", () => r()));
  const { port } = smtp.server.address() as net.AddressInfo;
  process.env.SMTP_URL = `smtp://127.0.0.1:${port}?ignoreTLS=true`;
});

afterAll(async () => {
  delete process.env.SMTP_URL;
  await new Promise((r) => smtp.server.close(r));
  await prisma.$disconnect();
});

describe("fila de e-mail por SMTP (createTransport com SMTP_URL)", () => {
  beforeEach(async () => {
    smtp.recebidas.length = 0;
    await prisma.emailMessage.deleteMany();
    await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "financeiro@aurora.example", emailReplyTo: "responda@aurora.example" } });
  });

  it("entrega a mensagem ao servidor SMTP e marca SENT", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", cc: "copia@exemplo.com", subject: "Fatura FAT-7", html: "<p>Olá</p>", text: "Olá" });
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });

    expect(smtp.recebidas).toHaveLength(1);
    const [r] = smtp.recebidas;
    expect(r.de).toBe("financeiro@aurora.example");
    expect(r.para.sort()).toEqual(["cliente@exemplo.com", "copia@exemplo.com"]);
    expect(r.dados).toMatch(/^Subject: Fatura FAT-7$/m);
    expect(r.dados).toMatch(/^Reply-To: responda@aurora\.example$/m);
    expect((await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("SENT");
  });
});

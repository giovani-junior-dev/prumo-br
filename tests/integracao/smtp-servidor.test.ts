// Spec 13 (Z6): fila de e-mail e "Testar envio" contra um servidor SMTP de verdade (pacote smtp-server,
// em 127.0.0.1, porta livre). Sem rede externa. O servidor pode recusar com erro temporário (4xx) ou
// permanente (5xx) para provar a falha e o reenvio.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { enfileirar, enviarPendentes } from "@/lib/email";
import { saveDocument } from "@/lib/servicos/documentos";
import { enviarDocumento } from "@/lib/servicos/cobranca";
import { excluirEmail, reenviarEmail, testarEnvio } from "@/app/acoes/email";
import { comoUsuario, form } from "./sessao";

// Banco falhando sob demanda (re-revisão D4): as próximas N gravações de SENT lançam "database is locked".
const banco = vi.hoisted(() => ({ falharSent: 0 }));
vi.mock("@/lib/db", async (original) => {
  const m = await original<typeof import("@/lib/db")>();
  const embrulhar = <T extends object>(alvo: T, get: (t: T, k: PropertyKey) => unknown): T =>
    new Proxy(alvo, { get: (t, k) => get(t, k) });
  const prisma = embrulhar(m.prisma, (t, k) => {
    const v = Reflect.get(t, k);
    if (k !== "emailMessage") return typeof v === "function" ? v.bind(t) : v;
    return embrulhar(v as object, (d, k2) => {
      const f = Reflect.get(d, k2);
      if (k2 !== "update" || typeof f !== "function") return typeof f === "function" ? f.bind(d) : f;
      return async (args: { data?: { status?: string } }) => {
        if (banco.falharSent > 0 && args.data?.status === "SENT") {
          banco.falharSent--;
          throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
        }
        return f.call(d, args);
      };
    });
  });
  return { ...m, prisma };
});

interface Recebida {
  de: string;
  para: string[];
  bruto: string;
}

let recusa: { codigo: number; texto: string } | null = null;
let lentidao = 0; // ms que o servidor espera antes de aceitar o DATA (revisão B2)
const recebidas: Recebida[] = [];
const servidor = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS", "AUTH"],
  logger: false,
  onRcptTo(_endereco, _sessao, cb) {
    if (recusa) return cb(Object.assign(new Error(recusa.texto), { responseCode: recusa.codigo }));
    cb();
  },
  onData(stream, sessao, cb) {
    const partes: Buffer[] = [];
    stream.on("data", (c: Buffer) => partes.push(c));
    stream.on("end", () => {
      recebidas.push({
        de: sessao.envelope.mailFrom ? sessao.envelope.mailFrom.address : "",
        para: sessao.envelope.rcptTo.map((r) => r.address),
        bruto: Buffer.concat(partes).toString("utf8"),
      });
      setTimeout(() => cb(), lentidao);
    });
  },
});

servidor.on("error", (e) => console.error("smtp-server:", e)); // erro de socket do servidor de teste não vira exceção solta

/** Anexo do MIME bruto: nome, tipo e bytes (base64). */
function anexo(bruto: string) {
  const parte = bruto.split(/\r?\n--/).find((p) => /Content-Disposition: attachment/i.test(p));
  if (!parte) return null;
  const [cabecalho, ...corpo] = parte.split(/\r?\n\r?\n/);
  // Nome longo vem em pedaços (RFC 2231: filename*0, filename*1...).
  const pedacos = [...cabecalho.matchAll(/filename\*(\d+)="?([^";\r\n]*)"?/gi)].sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => m[2]);
  return {
    nome: (pedacos.join("") || cabecalho.match(/filename="?([^";\r\n]+)"?/i)?.[1] || "").replaceAll("\\\\", "\\"),
    tipo: cabecalho.match(/Content-Type: ([^;\r\n]+)/i)?.[1] ?? "",
    bytes: Buffer.from(corpo.join("").replace(/\s+/g, ""), "base64"),
  };
}

const pasta = mkdtempSync(path.join(tmpdir(), "prumo-smtp-"));


beforeAll(async () => {
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", () => r()));
  const { port } = servidor.server.address() as AddressInfo;
  process.env.SMTP_URL = `smtp://127.0.0.1:${port}?ignoreTLS=true`;
  process.env.STORAGE_DIR = pasta;
});

afterAll(async () => {
  delete process.env.SMTP_URL;
  delete process.env.STORAGE_DIR;
  await new Promise<void>((r) => servidor.close(() => r()));
  rmSync(pasta, { recursive: true, force: true });
  await prisma.$disconnect();
});

beforeEach(async () => {
  recusa = null;
  lentidao = 0;
  recebidas.length = 0;
  await prisma.emailMessage.deleteMany();
  await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "financeiro@aurora.example", emailReplyTo: "" } });
});

describe("Z6: fila de e-mail contra servidor SMTP", () => {
  async function faturaEnviada() {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: new Date("2026-11-10T12:00:00Z"), dueDate: new Date("2026-11-30T12:00:00Z"), taxMode: "NONE", lines: [{ description: "Consultoria SMTP", quantity: 1, unitPrice: 123400 }] }, "approve", "Teste");
    const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
    const msgId = await enviarDocumento({ documentId: id, to: "cliente@exemplo.com", subject: `Fatura ${doc.number}`, body: "Segue a fatura.", anexarPdf: true, incluirLink: false }, "Teste");
    return { numero: doc.number, msgId };
  }

  it("envia a fatura: o servidor recebe remetente, destinatário, assunto e o PDF anexo", async () => {
    const { numero, msgId } = await faturaEnviada();
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    expect(recebidas).toHaveLength(1);
    const [r] = recebidas;
    expect(r.de).toBe("financeiro@aurora.example");
    expect(r.para).toEqual(["cliente@exemplo.com"]);
    expect(r.bruto).toMatch(new RegExp(`^Subject: Fatura ${numero}\\r?$`, "m"));
    const pdf = anexo(r.bruto);
    expect(pdf).toMatchObject({ nome: `${numero}.pdf`, tipo: "application/pdf" });
    expect(pdf!.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: msgId } })).toMatchObject({ status: "SENT", error: "" });
  });

  it("recusa temporária (4xx): fica com falha e a rodada seguinte reenvia sozinha", async () => {
    const { msgId } = await faturaEnviada();
    recusa = { codigo: 451, texto: "Servidor ocupado, tente mais tarde" };
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 1, desligado: false });
    const falha = await prisma.emailMessage.findUniqueOrThrow({ where: { id: msgId } });
    expect(falha.status).toBe("FAILED");
    expect(falha.error).toContain("Servidor ocupado, tente mais tarde");
    expect(recebidas).toHaveLength(0);

    recusa = null;
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    expect(recebidas).toHaveLength(1);
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: msgId } })).toMatchObject({ status: "SENT", error: "" });
  });

  it("recusa temporária para de tentar sozinha depois de 5 tentativas", async () => {
    const { msgId } = await faturaEnviada();
    recusa = { codigo: 451, texto: "Servidor ocupado" };
    for (let i = 0; i < 5; i++) expect((await enviarPendentes()).falhas).toBe(1);
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 0, desligado: false });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: msgId } })).toMatchObject({ status: "FAILED" });
  });

  it("recusa permanente (5xx): fica com falha e só volta pelo Reenviar", async () => {
    const { msgId } = await faturaEnviada();
    recusa = { codigo: 550, texto: "Caixa postal inexistente" };
    expect((await enviarPendentes()).falhas).toBe(1);
    recusa = null;
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 0, desligado: false });
    expect(recebidas).toHaveLength(0);
    await comoUsuario("FINANCEIRO");
    expect(await reenviarEmail(undefined, form({ id: msgId }))).toEqual({ ok: "Mensagem de volta na fila." });
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    expect(recebidas).toHaveLength(1);
  });
});

describe("Z6: Testar envio em Configurações › E-mail", () => {
  it("ADMIN manda a mensagem de teste para o próprio e-mail, vê o resultado e fica na auditoria", async () => {
    const u = await comoUsuario("ADMIN");
    const r = await testarEnvio(undefined, form({}));
    expect(r).toEqual({ ok: `Mensagem de teste enviada de financeiro@aurora.example para ${u!.email}. O servidor aceitou.` });
    expect(recebidas).toHaveLength(1);
    expect(recebidas[0]).toMatchObject({ de: "financeiro@aurora.example", para: [u!.email] });
    expect(recebidas[0].bruto).toMatch(/^Subject: Teste de envio/m);
    expect(await prisma.emailMessage.count()).toBe(0); // não passa pela caixa de saída
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Email", action: "TEST" }, orderBy: { at: "desc" } });
    expect(log).toMatchObject({ userId: u!.id, entityId: "teste" });
    expect(log.summary).toContain(u!.email);
  });

  it("servidor recusando: resultado com o erro do servidor, também na auditoria", async () => {
    const u = await comoUsuario("ADMIN");
    recusa = { codigo: 550, texto: "Sender not authorized" }; // resposta SMTP é ASCII (RFC 5321)
    const r = await testarEnvio(undefined, form({}));
    expect(r?.error).toContain(`O envio para ${u!.email} falhou:`);
    expect(r?.error).toContain("Sender not authorized");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Email", action: "TEST" }, orderBy: { at: "desc" } });
    expect(log.summary).toContain("falhou");
  });

  it("sem SMTP_URL avisa que o envio está desligado; FINANCEIRO não pode testar", async () => {
    await comoUsuario("ADMIN");
    const url = process.env.SMTP_URL;
    delete process.env.SMTP_URL;
    try {
      expect(await testarEnvio(undefined, form({}))).toEqual({ error: "Envio desligado: configure o servidor de envio em Configurações › E-mail." });
    } finally {
      process.env.SMTP_URL = url;
    }
    await comoUsuario("FINANCEIRO");
    expect(await testarEnvio(undefined, form({}))).toEqual({ error: "Só administradores podem alterar isso." });
    expect(recebidas).toHaveLength(0);
  });
});

describe("Revisão B2 e D3: envio sem duplicar e reenvio", () => {
  it("duas rodadas ao mesmo tempo contra servidor lento entregam cada mensagem uma vez só", async () => {
    lentidao = 300;
    const ids = [];
    for (const n of [1, 2, 3]) ids.push((await enfileirar({ to: `cliente${n}@exemplo.com`, subject: `Mensagem ${n}`, html: "<p>x</p>" })).id);
    const [a, b] = await Promise.all([enviarPendentes(), enviarPendentes()]);
    expect(a.enviadas + b.enviadas).toBe(3);
    expect(recebidas.map((r) => r.para[0]).sort()).toEqual(["cliente1@exemplo.com", "cliente2@exemplo.com", "cliente3@exemplo.com"]);
    for (const id of ids) expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "SENT", attempts: 1 });
  });

  it("re-revisão: SENDING vencido (processo caiu) vira falha para conferir, sem reenviar sozinho; o recente fica", async () => {
    const presa = await enfileirar({ to: "presa@exemplo.com", subject: "Presa", html: "x" });
    const recente = await enfileirar({ to: "recente@exemplo.com", subject: "Recente", html: "x" });
    await prisma.emailMessage.update({ where: { id: presa.id }, data: { status: "SENDING", sendingSince: new Date(Date.now() - 11 * 60_000) } });
    await prisma.emailMessage.update({ where: { id: recente.id }, data: { status: "SENDING", sendingSince: new Date(Date.now() - 60_000) } });
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 0, desligado: false });
    expect(recebidas).toEqual([]);
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: presa.id } })).toMatchObject({
      status: "FAILED",
      retry: false,
      sendingSince: null,
      error: "Envio interrompido: o servidor pode ter aceitado; confira antes de reenviar.",
    });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: recente.id } })).toMatchObject({ status: "SENDING" });
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 0, desligado: false }); // não volta sozinha
    expect(recebidas).toEqual([]);
  });

  it("re-revisão: Message-ID estável; o reenvio chega com o mesmo Message-ID", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Com Message-ID", html: "x" });
    await enviarPendentes();
    await comoUsuario("ADMIN");
    await reenviarEmail(undefined, form({ id: m.id }));
    await enviarPendentes();
    const ids = recebidas.map((r) => r.bruto.match(/^Message-ID: (.+?)\r?$/im)?.[1]);
    expect(ids).toEqual([`<${m.id}@aurora.example>`, `<${m.id}@aurora.example>`]);
  });

  it("re-revisão D4: aceita pelo servidor e o banco falhou ao gravar SENT: repete a gravação, nunca grava FAILED", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Banco ocupado", html: "x" });
    banco.falharSent = 2;
    try {
      expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    } finally {
      banco.falharSent = 0;
    }
    expect(recebidas).toHaveLength(1);
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "SENT", error: "", attempts: 1, sendingSince: null });
  });

  it("re-revisão D4: se o banco nunca aceita gravar SENT, a mensagem fica em SENDING (não FAILED) e não é reenviada", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Banco fora", html: "x" });
    banco.falharSent = 99;
    try {
      expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    } finally {
      banco.falharSent = 0;
    }
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "SENDING", error: "" });
    await enviarPendentes();
    expect(recebidas).toHaveLength(1);
  });

  it("re-revisão S7: Excluir recusa mensagem em SENDING", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Enviando", html: "x" });
    await prisma.emailMessage.update({ where: { id: m.id }, data: { status: "SENDING", sendingSince: new Date() } });
    await comoUsuario("ADMIN");
    expect(await excluirEmail(undefined, form({ id: m.id }))).toEqual({ error: "A mensagem está sendo enviada agora." });
    expect(await prisma.emailMessage.count({ where: { id: m.id } })).toBe(1);
  });

  it("Reenviar zera tentativas: 5 falhas temporárias, Reenviar, nova 4xx e a rotina volta a tentar sozinha", async () => {
    const m = await enfileirar({ to: "x@exemplo.com", subject: "Teimosa", html: "x" });
    recusa = { codigo: 451, texto: "Servidor ocupado" };
    for (let i = 0; i < 5; i++) await enviarPendentes();
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "FAILED", attempts: 5, retry: true });
    expect((await enviarPendentes()).falhas).toBe(0); // esgotou
    await comoUsuario("ADMIN");
    expect(await reenviarEmail(undefined, form({ id: m.id }))).toEqual({ ok: "Mensagem de volta na fila." });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "QUEUED", attempts: 0, retry: false, error: "" });
    expect((await enviarPendentes()).falhas).toBe(1);
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "FAILED", attempts: 1, retry: true });
    recusa = null;
    expect(await enviarPendentes()).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "SENT", attempts: 2 });
  });
});

describe("Revisão S4: Testar envio não expõe a senha do SMTP", () => {
  it("login recusado: o erro na tela e na auditoria não traz a senha da SMTP_URL", async () => {
    const comLogin = new SMTPServer({
      disabledCommands: ["STARTTLS"],
      allowInsecureAuth: true,
      logger: false,
      onAuth(_auth, _sessao, cb) {
        cb(Object.assign(new Error("Invalid credentials"), { responseCode: 535 }));
      },
    });
    comLogin.on("error", (e) => console.error("smtp-server (login):", e));
    await new Promise<void>((r) => comLogin.listen(0, "127.0.0.1", () => r()));
    const original = process.env.SMTP_URL;
    const { port } = comLogin.server.address() as AddressInfo;
    process.env.SMTP_URL = `smtp://usuario%40aurora.example:Senh%40Secreta-987@127.0.0.1:${port}?ignoreTLS=true`;
    try {
      await comoUsuario("ADMIN");
      const r = await testarEnvio(undefined, form({}));
      expect(r?.error).toMatch(/falhou/);
      for (const segredo of ["Senh@Secreta-987", "Senh%40Secreta-987"]) expect(r?.error).not.toContain(segredo);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Email", action: "TEST" }, orderBy: { at: "desc" } });
      for (const segredo of ["Senh@Secreta-987", "Senh%40Secreta-987"]) expect(`${log.summary} ${log.after}`).not.toContain(segredo);
    } finally {
      process.env.SMTP_URL = original;
      await new Promise<void>((r) => comLogin.close(() => r()));
    }
  });
});

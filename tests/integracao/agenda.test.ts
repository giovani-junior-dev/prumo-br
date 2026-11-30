// Spec 02, fase 3: fila de e-mail e rotinas automáticas.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import nodemailer from "nodemailer";
import { prisma } from "@/lib/db";
import { enfileirar, enviarPendentes, montarEmail } from "@/lib/email";
import { reenviarEmail } from "@/app/acoes/email";
import { rodarVencidas, rotinas, semSobreposicao, type Rotina } from "@/lib/agenda";
import { rodarAgora } from "@/app/acoes/rotinas";
import { comoUsuario, form } from "./sessao";

afterAll(() => prisma.$disconnect());

describe("fila de e-mail", () => {
  beforeEach(async () => {
    delete process.env.SMTP_URL;
    await prisma.emailMessage.deleteMany();
  });

  it("enfileirar grava QUEUED com destino, assunto e vínculo", async () => {
    const m = await enfileirar({ to: "cliente@exemplo.com", subject: "Fatura FAT-1", html: "<p>Olá</p>", text: "Olá", relatedType: "Document", relatedId: "doc-1" });
    expect(m).toMatchObject({ status: "QUEUED", to: "cliente@exemplo.com", cc: "", relatedType: "Document", relatedId: "doc-1", attachments: "[]" });
  });

  it("recusa destinatário inválido", async () => {
    await expect(enfileirar({ to: "sem-arroba", subject: "x", html: "x" })).rejects.toThrow("E-mail do destinatário inválido.");
  });

  it("sem SMTP_URL não tenta enviar e mantém QUEUED", async () => {
    const m = await enfileirar({ to: "a@exemplo.com", subject: "A", html: "<p>A</p>" });
    expect(await enviarPendentes()).toEqual({ enviadas: 0, falhas: 0, desligado: true });
    expect((await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("QUEUED");
  });

  it("com transporte falso (jsonTransport) marca SENT e usa o remetente da empresa", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { emailFrom: "financeiro@aurora.example", emailReplyTo: "responda@aurora.example" } });
    const m = await enfileirar({ to: "a@exemplo.com", cc: "b@exemplo.com", subject: "Teste", html: "<p>Oi</p>", text: "Oi" });
    const enviados: string[] = [];
    const transporte = nodemailer.createTransport({ jsonTransport: true });
    const original = transporte.sendMail.bind(transporte);
    transporte.sendMail = (async (opts: Parameters<typeof original>[0]) => {
      const info = await original(opts);
      enviados.push(String((info as { message: string }).message));
      return info;
    }) as typeof transporte.sendMail;
    expect(await enviarPendentes({ transporte })).toEqual({ enviadas: 1, falhas: 0, desligado: false });
    const depois = await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } });
    expect(depois.status).toBe("SENT");
    expect(depois.sentAt).not.toBeNull();
    const json = JSON.parse(enviados[0]);
    expect(json.from.address).toBe("financeiro@aurora.example");
    expect(json.replyTo[0].address).toBe("responda@aurora.example");
    expect(json.subject).toBe("Teste");
  });

  it("falha no transporte marca FAILED com o erro e reenviar volta para a fila", async () => {
    const m = await enfileirar({ to: "a@exemplo.com", subject: "Falha", html: "<p>x</p>" });
    const transporte = nodemailer.createTransport({ jsonTransport: true });
    transporte.sendMail = (async () => {
      throw new Error("Servidor SMTP recusou");
    }) as unknown as typeof transporte.sendMail;
    expect(await enviarPendentes({ transporte })).toEqual({ enviadas: 0, falhas: 1, desligado: false });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "FAILED", error: "Servidor SMTP recusou" });
    await comoUsuario("FINANCEIRO");
    expect(await reenviarEmail(undefined, form({ id: m.id }))).toEqual({ ok: "Mensagem de volta na fila." });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: "QUEUED", error: "" });
  });

  it("montarEmail usa o modelo do banco (ou o padrão) com a assinatura da empresa", async () => {
    await prisma.company.update({ where: { id: "empresa" }, data: { emailSignature: "Equipe Financeira" } });
    await prisma.emailTemplate.upsert({ where: { key: "INVOICE" }, create: { key: "INVOICE", subject: "Sua fatura {numero}", body: "Olá {contato}" }, update: { subject: "Sua fatura {numero}", body: "Olá {contato}" } });
    const r = await montarEmail("INVOICE", { numero: "FAT-9", contato: "Ana" });
    expect(r.subject).toBe("Sua fatura FAT-9");
    expect(r.text).toBe("Olá Ana\n\nEquipe Financeira");
    await prisma.emailTemplate.delete({ where: { key: "INVOICE" } });
    const padrao = await montarEmail("INVOICE", { numero: "FAT-9", empresa: "Aurora" });
    expect(padrao.subject).toContain("FAT-9");
  });
});

describe("agenda de rotinas", () => {
  const agora = new Date("2026-11-14T12:00:00Z");
  beforeEach(() => prisma.jobRun.deleteMany());

  it("rotina com trava não roda em paralelo", async () => {
    // A rotina só termina depois que a outra chamada voltou: a sobreposição não depende do relógio
    // (antes, com setTimeout de 200 ms, a segunda chamada às vezes chegava depois da primeira soltar a trava).
    let rodadas = 0;
    let soltar!: () => void;
    const solta = new Promise<void>((r) => (soltar = r));
    const lenta: Rotina = {
      chave: "teste:lenta",
      titulo: "Lenta",
      rodar: async () => {
        rodadas++;
        if (rodadas > 1) soltar(); // trava furada: libera a primeira para o teste falhar, e não esperar o timeout
        await solta;
        return "ok";
      },
    };
    const chamadas = [rodarVencidas(agora, [lenta]), rodarVencidas(agora, [lenta])];
    await Promise.race(chamadas); // com a trava certa, a primeira a voltar é a que achou a rotina ocupada
    soltar();
    const [a, b] = await Promise.all(chamadas);
    expect(rodadas).toBe(1);
    expect([...a, ...b].map((r) => r.status).sort()).toEqual(["OCUPADA", "OK"]);
    const job = await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:lenta" } });
    expect(job).toMatchObject({ lastStatus: "OK", lastMessage: "ok", lockedUntil: null });
    expect(job.lastRunAt?.toISOString()).toBe(agora.toISOString());
  });

  it("depois de terminar, a trava sai e a rotina roda de novo", async () => {
    let rodadas = 0;
    const r: Rotina = { chave: "teste:repete", titulo: "Repete", rodar: async () => void rodadas++ };
    await rodarVencidas(agora, [r]);
    await rodarVencidas(new Date(agora.getTime() + 60_000), [r]);
    expect(rodadas).toBe(2);
  });

  it("trava vencida (servidor caiu no meio) é retomada", async () => {
    await prisma.jobRun.create({ data: { key: "teste:presa", lockedUntil: new Date(agora.getTime() - 1) } });
    let rodou = false;
    await rodarVencidas(agora, [{ chave: "teste:presa", titulo: "Presa", rodar: async () => void (rodou = true) }]);
    expect(rodou).toBe(true);
  });

  it("erro na rotina fica gravado e não impede as outras", async () => {
    let segunda = false;
    const res = await rodarVencidas(agora, [
      { chave: "teste:erro", titulo: "Erro", rodar: async () => { throw new Error("Deu ruim"); } },
      { chave: "teste:depois", titulo: "Depois", rodar: async () => void (segunda = true) },
    ]);
    expect(res.map((r) => r.status)).toEqual(["ERRO", "OK"]);
    expect(segunda).toBe(true);
    expect(await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:erro" } })).toMatchObject({ lastStatus: "ERRO", lastMessage: "Deu ruim", lockedUntil: null });
  });

  it("email:enviar vem registrada e, sem envio, grava DESLIGADO e deixa a fila como está", async () => {
    delete process.env.SMTP_URL;
    await prisma.configServidor.deleteMany();
    expect(rotinas().map((r) => r.chave)).toContain("email:enviar");
    const m = await enfileirar({ to: "a@exemplo.com", subject: "Agenda", html: "x" });
    const res = await rodarVencidas(agora);
    expect(res.find((r) => r.chave === "email:enviar")).toMatchObject({ status: "DESLIGADO", mensagem: "Envio desligado: as mensagens ficam na caixa de saída." });
    expect((await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("QUEUED");
    expect(await prisma.jobRun.findUniqueOrThrow({ where: { key: "email:enviar" } })).toMatchObject({ lastStatus: "DESLIGADO" });
  });

  it("Rodar agora é só para ADMIN", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await rodarAgora(undefined, form({ chave: "email:enviar" }))).toEqual({ error: "Só administradores podem alterar isso." });
    await comoUsuario("ADMIN");
    expect((await rodarAgora(undefined, form({ chave: "email:enviar" })))?.ok).toMatch(/^Enviar e-mails da caixa de saída:/);
    expect(await prisma.jobRun.findUnique({ where: { key: "email:enviar" } })).toMatchObject({ lastStatus: "DESLIGADO" });
  });

  it("rotina que devolve { desligado: true } grava status DESLIGADO com a mensagem", async () => {
    const res = await rodarVencidas(agora, [
      { chave: "teste:desligada", titulo: "Desligada", rodar: async () => ({ desligado: true, mensagem: "Fora do ar." }) },
    ]);
    expect(res[0]).toMatchObject({ status: "DESLIGADO", mensagem: "Fora do ar." });
    expect(await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:desligada" } })).toMatchObject({ lastStatus: "DESLIGADO", lastMessage: "Fora do ar." });
  });
});

/** Spec 14: tempos dos testes de agenda derivados de constantes generosas, para a máquina carregada não derrubar. */
const TRAVA_TESTE_MS = 2_000;
const LIMITE_ESPERA_MS = 30_000;

/** Espera a condição ficar verdadeira (sem prazo fixo); erro só depois de LIMITE_ESPERA_MS. */
async function esperarAte(condicao: () => Promise<boolean>) {
  const fim = Date.now() + LIMITE_ESPERA_MS;
  while (!(await condicao())) {
    if (Date.now() > fim) throw new Error(`Condição não ficou verdadeira em ${LIMITE_ESPERA_MS} ms.`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("Revisão B2: trava da agenda renovada e tiques sem sobreposição", () => {
  beforeEach(() => prisma.jobRun.deleteMany());

  it("rotina mais longa que a trava continua com ela: outra rodada no meio fica OCUPADA", async () => {
    // Sem prazo fixo (spec 14): a rotina só termina quando o teste solta, e a segunda rodada só vem depois que a
    // trava original já teria vencido e o banco mostra a renovação. A trava de TRAVA_TESTE_MS (renovada a cada 1/3)
    // aguenta o processo parado por centenas de ms com a máquina carregada.
    let rodadas = 0;
    let comecou!: () => void;
    let soltar!: () => void;
    const iniciada = new Promise<void>((r) => (comecou = r));
    const solta = new Promise<void>((r) => (soltar = r));
    const longa: Rotina = {
      chave: "teste:longa",
      titulo: "Longa",
      rodar: async () => {
        rodadas++;
        comecou();
        await solta;
        return "ok";
      },
    };
    const primeira = rodarVencidas(new Date(), [longa], { travaMs: TRAVA_TESTE_MS });
    await iniciada;
    const original = (await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:longa" } })).lockedUntil!;
    // a trava original venceu e a renovação a empurrou para depois de agora
    await esperarAte(async () => Date.now() > original.getTime() && (await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:longa" } })).lockedUntil!.getTime() > Date.now());
    const [segunda] = await rodarVencidas(new Date(), [longa], { travaMs: TRAVA_TESTE_MS });
    soltar();
    expect(segunda.status).toBe("OCUPADA");
    expect((await primeira)[0].status).toBe("OK");
    expect(rodadas).toBe(1);
    expect(await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:longa" } })).toMatchObject({ lockedUntil: null, lastStatus: "OK" });
  }, LIMITE_ESPERA_MS + 10_000);

  it("o tique do agendador não começa enquanto o anterior ainda roda", async () => {
    let chamadas = 0;
    let soltar!: () => void;
    const tique = semSobreposicao(async () => {
      chamadas++;
      await new Promise<void>((r) => (soltar = r));
      return chamadas;
    });
    const primeiro = tique();
    // o anterior ainda roda: este é pulado na hora (volta num microtask; o prazo generoso só evita pendurar o teste)
    const espera = new Promise((r) => setTimeout(() => r("ainda rodando"), LIMITE_ESPERA_MS).unref());
    expect(await Promise.race([tique(), espera])).toBeUndefined();
    soltar();
    expect(await primeiro).toBe(1);
    const terceiro = tique(); // depois de terminar, roda de novo
    soltar();
    expect(await terceiro).toBe(2);
    expect(chamadas).toBe(2);
  }, LIMITE_ESPERA_MS + 10_000); // I2: a regra quebrada falha pela asserção ("ainda rodando"), não pelo timeout do vitest
});

describe("Re-revisão S8: o fim da rodada só solta a trava que ainda é dela", () => {
  beforeEach(() => prisma.jobRun.deleteMany());

  it("se outra execução pegou a trava no meio, a rodada grava o resultado sem soltar a trava alheia", async () => {
    const alheia = new Date("2099-01-01T00:00:00Z");
    const rotina: Rotina = {
      chave: "teste:tomada",
      titulo: "Tomada",
      rodar: async () => {
        // Simula outra execução que achou a trava vencida e a pegou.
        await prisma.jobRun.update({ where: { key: "teste:tomada" }, data: { lockedUntil: alheia } });
        return "terminou";
      },
    };
    const [r] = await rodarVencidas(new Date(), [rotina], { travaMs: 60_000 });
    expect(r.status).toBe("OK");
    const job = await prisma.jobRun.findUniqueOrThrow({ where: { key: "teste:tomada" } });
    expect(job.lockedUntil?.toISOString()).toBe(alheia.toISOString());
    expect(job).toMatchObject({ lastStatus: "OK", lastMessage: "terminou" });
  });
});

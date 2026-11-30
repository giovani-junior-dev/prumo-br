// Spec 03: configurações que gravam no banco (convite, senha, perfil, financeiro, despesas, câmbio,
// abertura, exportação, API e webhooks).
import { afterAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { aceitarConvite, convidarUsuario, esqueciSenha, redefinirSenha, salvarPerfil, trocarSenha } from "@/app/acoes/usuarios";
import { alterarUsuario } from "@/app/acoes/config";
import { bloquearAteAbertura, criarTokenApi, revogarTokenApi, salvarAbertura, salvarDespesas, salvarFinanceiro, salvarWebhook } from "@/app/acoes/configuracoes";
import { assinar, enviarWebhooks } from "@/lib/webhooks";
import { salvarDespesa } from "@/app/acoes/despesas";
import { fusoAtual } from "@/lib/contabil/datas";
import { allocateCredit, recordPayment, saveDocument } from "@/lib/servicos/documentos";
import { today } from "@/lib/contabil/datas";
import { strFromU8, unzipSync } from "fflate";
import { pedirRedefinicao, processarPedidosRedefinicao } from "@/lib/servicos/usuarios";
import { hashEmail } from "@/lib/email-chave";
import { MARCADOR_LINK, emitirLinkSeguro } from "@/lib/email/link-seguro";
import { conferirSenha } from "@/lib/hash-senha";
import { atrasoLogin, autenticar, ipBloqueado } from "@/lib/servicos/login";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

// Os outros arquivos contam os 3 usuários do seed: apaga quem foi criado aqui.
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: "@exemplo.com" } } });
  await prisma.$disconnect();
});

/** Garante que a mensagem na fila tem só o marcador (spec 14: o link real nunca vai para o banco). */
async function mensagemComMarcador(to: string, rota: "convite" | "senha") {
  const m = await prisma.emailMessage.findFirstOrThrow({ where: { to }, orderBy: { createdAt: "desc" } });
  expect(m.html).toContain(MARCADOR_LINK);
  expect(m.html).not.toContain(`/${rota}/`);
  return m;
}

/** Link real que o envio produziria, a partir do UserToken na fila. */
async function linkDoToken(userTokenId: string) {
  return emitirLinkSeguro(userTokenId);
}

// ---------- 1.1 Convite e redefinição ----------
describe("convite de usuário", () => {
  it("admin convida: token de 7 dias, e-mail na fila e link para copiar", async () => {
    await comoUsuario("ADMIN");
    const r = await convidarUsuario(undefined, form({ name: "Bruno Lima", email: "Bruno@Exemplo.com", role: "FINANCEIRO" }));
    expect(r?.error).toBeUndefined();
    expect(r?.link).toMatch(/\/convite\/[A-Za-z0-9_-]{43}$/);
    const token = r!.link!.split("/").pop()!;
    const t = await prisma.userToken.findFirstOrThrow({ where: { email: "bruno@exemplo.com" } });
    expect(t).toMatchObject({ kind: "INVITE", role: "FINANCEIRO", name: "Bruno Lima", usedAt: null, tokenHash: hashToken(token) });
    expect(t.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(await mensagemComMarcador("bruno@exemplo.com", "convite").then((m) => m.relatedId)).toBe(t.id);
    expect(await prisma.user.findUnique({ where: { email: "bruno@exemplo.com" } })).toBeNull();
  });

  it("FINANCEIRO não convida; e-mail já cadastrado é recusado", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await convidarUsuario(undefined, form({ name: "X Y", email: "xy@exemplo.com", role: "LEITURA" })))?.error).toMatch(/administradores/);
    await comoUsuario("ADMIN");
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    expect((await convidarUsuario(undefined, form({ name: "Outra", email: leitura.email, role: "LEITURA" })))?.error).toMatch(/Já existe/);
  });

  it("aceitar cria o usuário com o papel do convite; senha curta, convite usado ou expirado são recusados", async () => {
    await comoUsuario("ADMIN");
    const r = await convidarUsuario(undefined, form({ name: "Clara Dias", email: "clara@exemplo.com", role: "LEITURA" }));
    const token = r!.link!.split("/").pop()!;
    await comoUsuario(null);
    expect((await aceitarConvite(undefined, form({ token, password: "curta" })))?.error).toMatch(/10 caracteres/);
    expect(await destinoDoRedirect(aceitarConvite(undefined, form({ token, password: "senha-forte-123" })))).toMatch(/^\/login/);
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "clara@exemplo.com" } });
    expect(u).toMatchObject({ name: "Clara Dias", role: "LEITURA", active: true });
    expect(await conferirSenha("senha-forte-123", u.passwordHash)).toBe(true);
    expect((await prisma.userToken.findFirstOrThrow({ where: { tokenHash: hashToken(token) } })).usedAt).not.toBeNull();

    expect((await aceitarConvite(undefined, form({ token, password: "outra-senha-123" })))?.error).toMatch(/inválido|usado|expirou/);

    await comoUsuario("ADMIN");
    const r2 = await convidarUsuario(undefined, form({ name: "Davi Reis", email: "davi@exemplo.com", role: "LEITURA" }));
    const token2 = r2!.link!.split("/").pop()!;
    await prisma.userToken.update({ where: { tokenHash: hashToken(token2) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await comoUsuario(null);
    expect((await aceitarConvite(undefined, form({ token: token2, password: "senha-forte-123" })))?.error).toMatch(/inválido|usado|expirou/);
    expect(await prisma.user.findUnique({ where: { email: "davi@exemplo.com" } })).toBeNull();
  });
});

describe("esqueci a senha e redefinição", () => {
  it("a resposta é a mesma exista ou não o e-mail; só o existente recebe link de 1 hora", async () => {
    await comoUsuario(null);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const existe = await esqueciSenha(undefined, form({ email: leitura.email }));
    const naoExiste = await esqueciSenha(undefined, form({ email: "ninguem@exemplo.com" }));
    await processarPedidosRedefinicao(); // spec 14 (F14): token e e-mail saem da rotina
    expect(existe).toEqual(naoExiste);
    expect(await prisma.emailMessage.count({ where: { to: "ninguem@exemplo.com" } })).toBe(0);
    const t = await prisma.userToken.findFirstOrThrow({ where: { email: leitura.email, kind: "RESET" }, orderBy: { expiresAt: "desc" } });
    expect(t.userId).toBe(leitura.id);
    expect(t.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(3_600_000);
    expect(t.expiresAt.getTime() - Date.now()).toBeGreaterThan(3_500_000);
  });

  it("redefine uma vez; o mesmo link não serve de novo e o expirado é recusado", async () => {
    await comoUsuario(null);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    await esqueciSenha(undefined, form({ email: leitura.email }));
    await processarPedidosRedefinicao();
    await mensagemComMarcador(leitura.email, "senha");
    const token = (await linkDoToken((await prisma.userToken.findFirstOrThrow({ where: { email: leitura.email, kind: "RESET", usedAt: null }, orderBy: { expiresAt: "desc" } })).id)).split("/").pop()!;
    expect(await destinoDoRedirect(redefinirSenha(undefined, form({ token, password: "nova-senha-123" })))).toMatch(/^\/login/);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: leitura.id } });
    expect(await conferirSenha("nova-senha-123", u.passwordHash)).toBe(true);
    expect((await redefinirSenha(undefined, form({ token, password: "mais-uma-123" })))?.error).toMatch(/inválido|usado|expirou/);

    await esqueciSenha(undefined, form({ email: leitura.email }));
    await processarPedidosRedefinicao();
    const token2 = (await linkDoToken((await prisma.userToken.findFirstOrThrow({ where: { email: leitura.email, kind: "RESET", usedAt: null }, orderBy: { expiresAt: "desc" } })).id)).split("/").pop()!;
    await prisma.userToken.updateMany({ where: { email: leitura.email, kind: "RESET", usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await redefinirSenha(undefined, form({ token: token2, password: "mais-uma-123" })))?.error).toMatch(/inválido|usado|expirou/);
    // Volta a senha do seed para os outros testes.
    await prisma.user.update({ where: { id: leitura.id }, data: { passwordHash: await bcrypt.hash("leitura123", 10) } });
  });
});

describe("último administrador", () => {
  it("não pode ser rebaixado nem desativado; com outro ADMIN ativo, pode", async () => {
    const admin = await comoUsuario("ADMIN");
    const outro = await prisma.user.create({ data: { name: "Admin Dois", email: "admin2@exemplo.com", passwordHash: "x", role: "ADMIN" } });
    // Desativa o admin da sessão no banco: o "outro" passa a ser o único ADMIN ativo.
    await prisma.user.update({ where: { id: admin!.id }, data: { active: false } });
    try {
      expect((await alterarUsuario(undefined, form({ id: outro.id, op: "papel", role: "FINANCEIRO" })))?.error).toMatch(/pelo menos um administrador/);
      expect((await alterarUsuario(undefined, form({ id: outro.id, op: "ativo" })))?.error).toMatch(/pelo menos um administrador/);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: outro.id } })).role).toBe("ADMIN");
    } finally {
      await prisma.user.update({ where: { id: admin!.id }, data: { active: true } });
    }
    expect((await alterarUsuario(undefined, form({ id: outro.id, op: "papel", role: "FINANCEIRO" })))?.ok).toBeTruthy();
    await prisma.user.delete({ where: { id: outro.id } });
  });
});

// ---------- 1.2 Meu perfil ----------
describe("meu perfil", () => {
  it("qualquer papel muda o próprio nome e e-mail; e-mail de outro usuário é recusado", async () => {
    const u = await comoUsuario("LEITURA");
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    expect((await salvarPerfil(undefined, form({ name: "Juliana P.", email: admin.email })))?.error).toMatch(/Já existe/);
    expect((await salvarPerfil(undefined, form({ name: "Juliana P.", email: "Juliana.Nova@Exemplo.com", current: "leitura123" })))?.ok).toBeTruthy();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: u!.id } })).toMatchObject({ name: "Juliana P.", email: "juliana.nova@exemplo.com" });
    await prisma.user.update({ where: { id: u!.id }, data: { name: u!.name, email: u!.email } });
  });

  it("trocar a senha exige a senha atual e a nova com 10 caracteres", async () => {
    const u = await comoUsuario("FINANCEIRO");
    expect((await trocarSenha(undefined, form({ current: "errada", password: "nova-senha-123", confirm: "nova-senha-123" })))?.error).toMatch(/senha atual/);
    expect((await trocarSenha(undefined, form({ current: "financeiro123", password: "curta", confirm: "curta" })))?.error).toMatch(/10 caracteres/);
    expect((await trocarSenha(undefined, form({ current: "financeiro123", password: "nova-senha-123", confirm: "outra-senha-12" })))?.error).toMatch(/não conferem/);
    expect(await destinoDoRedirect(trocarSenha(undefined, form({ current: "financeiro123", password: "nova-senha-123", confirm: "nova-senha-123" })))).toBe("/login?aviso=senha-trocada");
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: u!.id } });
    expect(await conferirSenha("nova-senha-123", depois.passwordHash)).toBe(true);
    await prisma.user.update({ where: { id: u!.id }, data: { passwordHash: await bcrypt.hash("financeiro123", 10) } });
  });
});

// ---------- 2.1 Logo ----------
describe("logo da empresa (anexo COMPANY)", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
  const enviar = async (nome: string, bytes: Uint8Array) => {
    const { POST } = await import("@/app/api/anexos/route");
    const fd = new FormData();
    fd.set("ownerType", "COMPANY");
    fd.set("ownerId", "empresa");
    fd.set("arquivo", new File([new Uint8Array(bytes)], nome));
    return POST(new Request("http://x/api/anexos", { method: "POST", body: fd }));
  };

  it("só ADMIN envia o logo; o último enviado é o logo da empresa", async () => {
    process.env.STORAGE_DIR = (await import("node:path")).resolve("storage", "teste-03");
    await comoUsuario("FINANCEIRO");
    expect((await enviar("logo.png", PNG)).status).toBe(403);
    await comoUsuario("ADMIN");
    expect((await enviar("logo.pdf", PNG)).status).toBe(400);
    expect((await enviar("logo.png", PNG)).status).toBe(201);
    const r = await enviar("logo-novo.png", PNG);
    expect(r.status).toBe(201);
    const { lerLogo } = await import("@/lib/logo");
    const logo = await lerLogo();
    expect(logo?.id).toBe((await r.json()).id);
    expect(logo?.mime).toBe("image/png");
    expect(Buffer.from(logo!.bytes).equals(PNG)).toBe(true);
  });
});

// ---------- 2.2 Financeiro ----------
describe("configurações financeiras", () => {
  const campos = { fiscalYearStart: 4, lockDate: "2026-03-31", hardLockDate: "2025-12-31", timezone: "America/Manaus", reportBasis: "CASH" };

  it("só ADMIN grava; FINANCEIRO é recusado", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarFinanceiro(undefined, form(campos)))?.error).toMatch(/administradores/);
  });

  it("grava exercício, datas de bloqueio, fuso e regime; troca o fuso em memória e audita", async () => {
    await comoUsuario("ADMIN");
    const antes = await prisma.company.findFirstOrThrow();
    try {
      expect((await salvarFinanceiro(undefined, form(campos)))?.ok).toBeTruthy();
      const c = await prisma.company.findFirstOrThrow();
      expect(c).toMatchObject({ fiscalYearStart: 4, timezone: "America/Manaus", reportBasis: "CASH" });
      expect(c.lockDate?.toISOString()).toBe("2026-03-31T12:00:00.000Z");
      expect(c.hardLockDate?.toISOString()).toBe("2025-12-31T12:00:00.000Z");
      expect(fusoAtual()).toBe("America/Manaus");
      const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Company" }, orderBy: { at: "desc" } });
      expect(log.summary).toMatch(/timezone|reportBasis|lockDate/);
    } finally {
      await prisma.company.update({ where: { id: antes.id }, data: { fiscalYearStart: antes.fiscalYearStart, lockDate: null, hardLockDate: null, timezone: "America/Sao_Paulo", reportBasis: "ACCRUAL" } });
      const { definirFuso } = await import("@/lib/contabil/datas");
      definirFuso("America/Sao_Paulo");
    }
  });

  it("recusa fuso desconhecido, regime inválido e bloqueio total depois do bloqueio comum", async () => {
    await comoUsuario("ADMIN");
    expect((await salvarFinanceiro(undefined, form({ ...campos, timezone: "Marte/Base_Alfa" })))?.error).toMatch(/Fuso/);
    expect((await salvarFinanceiro(undefined, form({ ...campos, reportBasis: "MISTO" })))?.error).toBeTruthy();
    expect((await salvarFinanceiro(undefined, form({ ...campos, lockDate: "2025-12-31", hardLockDate: "2026-03-31" })))?.error).toMatch(/bloqueio/);
    expect((await prisma.company.findFirstOrThrow()).reportBasis).toBe("ACCRUAL");
  });
});

// ---------- 2.3 Despesas ----------
describe("configurações de despesas", () => {
  const conta = (code: string) => prisma.account.findUniqueOrThrow({ where: { code } });

  it("o seed marca as contas de despesa usuais e libera todos os usuários", async () => {
    const marcadas = await prisma.account.findMany({ where: { showInExpenses: true }, select: { code: true } });
    expect(marcadas.map((a) => a.code)).toEqual(expect.arrayContaining(["6.1.05", "6.1.13", "6.1.99"]));
    expect(marcadas.map((a) => a.code)).not.toContain("1.1.10");
    expect(await prisma.user.count({ where: { canClaimExpenses: false } })).toBe(0);
    expect((await prisma.company.findFirstOrThrow()).mileageRate).toBe(70);
  });

  it("ADMIN grava a taxa por km, quem lança e as contas que aparecem", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarDespesas(undefined, form({ mileageRate: "0,90" })))?.error).toMatch(/administradores/);
    await comoUsuario("ADMIN");
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const viagens = await conta("6.1.05");
    const combustivel = await conta("6.1.13");
    const fd = form({ mileageRate: "0,90" });
    fd.append("usuarios", admin.id);
    fd.append("contas", viagens.id);
    fd.append("contas", combustivel.id);
    expect((await salvarDespesas(undefined, fd))?.ok).toBeTruthy();
    expect((await prisma.company.findFirstOrThrow()).mileageRate).toBe(90);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: fin.id } })).canClaimExpenses).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).canClaimExpenses).toBe(true);
    expect((await prisma.account.findMany({ where: { showInExpenses: true } })).map((a) => a.code).sort()).toEqual(["6.1.05", "6.1.13"]);
  });

  it("nova despesa usa a taxa por km e recusa usuário sem permissão e conta não marcada", async () => {
    const combustivel = await conta("6.1.13");
    const gerais = await conta("6.1.99");
    await comoUsuario("FINANCEIRO"); // desmarcado no teste anterior
    expect((await salvarDespesa(undefined, form({ kind: "MILEAGE", km: "10", date: "2026-11-10", accountId: combustivel.id })))?.error).toMatch(/não pode lançar despesas/);
    const admin = await comoUsuario("ADMIN");
    expect((await salvarDespesa(undefined, form({ kind: "RECEIPT", payee: "Papelaria", amount: "50,00", date: "2026-11-10", accountId: gerais.id })))?.error).toMatch(/não aparece em despesas/);
    expect(await destinoDoRedirect(salvarDespesa(undefined, form({ kind: "MILEAGE", km: "10", date: "2026-11-10", accountId: combustivel.id })))).toBe("/compras/despesas");
    const e = await prisma.expenseClaim.findFirstOrThrow({ where: { userId: admin!.id, kind: "MILEAGE" }, orderBy: { createdAt: "desc" } });
    expect(e.amount).toBe(900);
    // volta ao padrão do seed
    await prisma.company.updateMany({ data: { mileageRate: 70 } });
    await prisma.user.updateMany({ data: { canClaimExpenses: true } });
    await prisma.account.updateMany({ where: { code: { in: ["6.1.01", "6.1.05", "6.1.06", "6.1.08", "6.1.09", "6.1.10", "6.1.12", "6.1.13", "6.1.99"] } }, data: { showInExpenses: true } });
  });
});

// ---------- 3.1 Moeda converte ----------
describe("documento em moeda estrangeira", () => {
  const linhasDoRazao = (documentId: string) =>
    prisma.journalLine.findMany({ where: { documentId, journal: { status: "POSTED" } }, include: { account: true, journal: true } });
  const saldo = (ls: { debit: number; credit: number }[]) => ls.reduce((a, l) => a + l.debit - l.credit, 0);
  const faturaUsd = async (exchangeRate?: number) => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    return saveDocument(
      { type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", currency: "USD", exchangeRate, lines: [{ description: "Licença anual", quantity: 1, unitPrice: 10_000 }] },
      "approve",
      "Teste",
    );
  };

  it("o seed cria a conta de sistema de variação cambial", async () => {
    expect(await prisma.account.findUnique({ where: { systemKey: "FX" } })).toMatchObject({ name: "Variação cambial" });
  });

  it("aprovação grava a cotação da moeda e lança em reais convertidos", async () => {
    const usd = await prisma.currency.findUniqueOrThrow({ where: { code: "USD" } });
    const id = await faturaUsd();
    const doc = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(doc.exchangeRate).toBe(usd.rate);
    expect(doc.total).toBe(10_000); // na moeda do documento
    const ar = (await linhasDoRazao(id)).filter((l) => l.account.systemKey === "AR");
    expect(saldo(ar)).toBe(Math.round(10_000 * usd.rate));
  });

  it("cotação informada no editor vale no lugar da cotação da moeda", async () => {
    const id = await faturaUsd(5);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).exchangeRate).toBe(5);
    expect(saldo((await linhasDoRazao(id)).filter((l) => l.account.systemKey === "AR"))).toBe(50_000);
  });

  it("fatura em USD paga com cotação diferente lança a variação cambial e zera o saldo em reais", async () => {
    const id = await faturaUsd(5);
    const banco = await prisma.bankAccount.findFirstOrThrow();
    await expect(recordPayment({ documentId: id, amount: 10_000, date: today(), bankAccountId: banco.id }, "Teste")).rejects.toThrow(/cotação do dia/);
    await recordPayment({ documentId: id, amount: 4_000, date: today(), bankAccountId: banco.id, exchangeRate: 5.2 }, "Teste");
    await recordPayment({ documentId: id, amount: 6_000, date: today(), bankAccountId: banco.id, exchangeRate: 5.1 }, "Teste");
    const ls = await linhasDoRazao(id);
    expect(saldo(ls.filter((l) => l.account.systemKey === "AR"))).toBe(0);
    const pagamentos = ls.filter((l) => l.journal.sourceType === "PAYMENT");
    expect(saldo(pagamentos.filter((l) => l.accountId === banco.accountId))).toBe(20_800 + 30_600);
    // ganho: 800 na primeira parcela (4.000 × 0,20) e 600 na segunda (6.000 × 0,10)
    expect(-saldo(pagamentos.filter((l) => l.account.systemKey === "FX"))).toBe(1_400);
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("PAID");
  });

  it("documento em reais continua igual: cotação 1 e sem variação cambial", async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 7_000 }] }, "approve", "Teste");
    const banco = await prisma.bankAccount.findFirstOrThrow();
    await recordPayment({ documentId: id, amount: 7_000, date: today(), bankAccountId: banco.id }, "Teste");
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).exchangeRate).toBe(1);
    expect((await linhasDoRazao(id)).some((l) => l.account.systemKey === "FX")).toBe(false);
  });
});

// ---------- 3.2 Saldos de abertura ----------
describe("saldos de abertura", () => {
  const conta = (code: string) => prisma.account.findUniqueOrThrow({ where: { code } });
  const aberturas = () => prisma.journal.findMany({ where: { sourceType: "OPENING", status: "POSTED" }, include: { lines: { include: { account: true } } } });

  it("só ADMIN grava", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarAbertura(undefined, form({ date: "2025-12-31" })))?.error).toMatch(/administradores/);
  });

  it("grava um lançamento OPENING na data de conversão; a diferença vai para 3.9.99 e clientes/fornecedores são ignorados", async () => {
    await comoUsuario("ADMIN");
    const [banco, moveis, capital, ar] = await Promise.all([conta("1.1.01"), conta("1.2.01"), conta("3.1.01"), conta("1.1.10")]);
    const r = await salvarAbertura(undefined, form({ date: "2025-12-31", [`d_${banco.id}`]: "1.500,00", [`d_${moveis.id}`]: "800,00", [`c_${capital.id}`]: "2.000,00", [`d_${ar.id}`]: "999,00" }));
    expect(r?.ok).toMatch(/31\/12\/2025/);
    const [j] = await aberturas();
    expect(j.date.toISOString()).toBe("2025-12-31T12:00:00.000Z");
    const por = (code: string) => j.lines.find((l) => l.account.code === code);
    expect(por("1.1.01")).toMatchObject({ debit: 150_000, credit: 0 });
    expect(por("3.1.01")).toMatchObject({ debit: 0, credit: 200_000 });
    expect(por("3.9.99")).toMatchObject({ debit: 0, credit: 30_000 });
    expect(por("1.1.10")).toBeUndefined();
    expect(por("3.9.99")?.account.name).toBe("Ajuste de abertura");
  });

  it("abertura regravada substitui a anterior e não duplica", async () => {
    await comoUsuario("ADMIN");
    const [banco, capital] = await Promise.all([conta("1.1.01"), conta("3.1.01")]);
    expect((await salvarAbertura(undefined, form({ date: "2025-12-31", [`d_${banco.id}`]: "1.000,00", [`c_${capital.id}`]: "1.000,00" })))?.ok).toBeTruthy();
    const js = await aberturas();
    expect(js).toHaveLength(1);
    expect(js[0].lines.map((l) => l.account.code).sort()).toEqual(["1.1.01", "3.1.01"]);
    expect(await prisma.journal.count({ where: { sourceType: "OPENING", status: "VOIDED" } })).toBeGreaterThanOrEqual(1);
  });

  it("sugere e aplica o bloqueio na data de conversão", async () => {
    await comoUsuario("ADMIN");
    expect((await bloquearAteAbertura(undefined, form({})))?.ok).toBeTruthy();
    expect((await prisma.company.findFirstOrThrow()).lockDate?.toISOString()).toBe("2025-12-31T12:00:00.000Z");
    await prisma.company.updateMany({ data: { lockDate: null } });
  });
});

// ---------- 4.1 Exportar dados contábeis ----------
describe("exportação contábil", () => {
  const baixar = async (q = "?de=2020-01-01&ate=2030-12-31") => {
    const { GET } = await import("@/app/api/exportar/contabil/route");
    return GET(new Request(`http://x/api/exportar/contabil${q}`));
  };

  it("só ADMIN exporta", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await baixar()).status).toBe(403);
    await comoUsuario(null);
    expect((await baixar()).status).toBe(401);
  });

  it("ZIP tem os 8 arquivos CSV com ; e BOM, e a exportação fica na auditoria", async () => {
    const admin = await comoUsuario("ADMIN");
    const r = await baixar();
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toBe("application/zip");
    expect(r.headers.get("Content-Disposition")).toMatch(/contabil-2020-01-01-a-2030-12-31\.zip/);
    const arquivos = unzipSync(new Uint8Array(await r.arrayBuffer()));
    expect(Object.keys(arquivos).sort()).toEqual(
      ["ativos.csv", "contatos.csv", "documentos-linhas.csv", "documentos.csv", "lancamentos.csv", "pagamentos.csv", "plano-de-contas.csv", "produtos.csv"].sort(),
    );
    for (const [nome, bytes] of Object.entries(arquivos)) {
      const texto = strFromU8(bytes);
      expect([...bytes.slice(0, 3)], nome).toEqual([0xef, 0xbb, 0xbf]); // BOM do UTF-8 (o TextDecoder do strFromU8 o descarta)
      expect(texto.split("\r\n")[0], nome).toContain(";");
    }
    const plano = strFromU8(arquivos["plano-de-contas.csv"]);
    expect(plano).toContain("1.1.10;Clientes a receber");
    const lancamentos = strFromU8(arquivos["lancamentos.csv"]).split("\r\n");
    expect(lancamentos.length).toBeGreaterThan(2); // cabeçalho + linhas dos lançamentos dos testes acima
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Exportacao" }, orderBy: { at: "desc" } });
    expect(log.userId).toBe(admin!.id);
    expect(log.summary).toMatch(/01\/01\/2020 a 31\/12\/2030/);
  });

  it("período inválido é recusado", async () => {
    await comoUsuario("ADMIN");
    expect((await baixar("?de=2026-02-01&ate=2026-01-01")).status).toBe(400);
  });
});

// ---------- 4.2 Aplicativos conectados ----------
describe("API REST por token", () => {
  const chamar = async (metodo: "GET" | "POST", recurso: string, token?: string, corpo?: unknown, q = "") => {
    const { GET, POST } = await import("@/app/api/v1/[recurso]/route");
    const req = new Request(`http://x/api/v1/${recurso}${q}`, {
      method: metodo,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const ctx = { params: Promise.resolve({ recurso }) };
    return metodo === "GET" ? GET(req, ctx) : POST(req, ctx);
  };
  const criarToken = async (name: string, scope: "READ" | "WRITE") => {
    await comoUsuario("ADMIN");
    const r = await criarTokenApi(undefined, form({ name, scope }));
    expect(r?.error).toBeUndefined();
    return r!.link!;
  };

  it("só ADMIN cria token; o token aparece uma vez e o banco guarda só o hash", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await criarTokenApi(undefined, form({ name: "ERP", scope: "READ" })))?.error).toMatch(/administradores/);
    const token = await criarToken("Planilha de vendas", "READ");
    const t = await prisma.apiToken.findFirstOrThrow({ where: { name: "Planilha de vendas" } });
    expect(t.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(t)).not.toContain(token);
    expect(t.scope).toBe("READ");
  });

  it("sem token ou com token desconhecido: 401", async () => {
    expect((await chamar("GET", "contatos")).status).toBe(401);
    expect((await chamar("GET", "contatos", "nao-existe")).status).toBe(401);
  });

  it("GET com paginação nos 5 recursos e lastUsedAt atualizado", async () => {
    const token = await criarToken("Leitor", "READ");
    for (const recurso of ["contatos", "faturas", "contas-a-pagar", "pagamentos", "plano-de-contas"]) {
      const r = await chamar("GET", recurso, token, undefined, "?pagina=1&tamanho=2");
      expect(r.status, recurso).toBe(200);
      const json = await r.json();
      expect(json).toMatchObject({ pagina: 1, tamanho: 2 });
      expect(json.dados.length, recurso).toBeLessThanOrEqual(2);
      expect(typeof json.total).toBe("number");
    }
    expect((await chamar("GET", "inexistente", token)).status).toBe(404);
    expect((await prisma.apiToken.findFirstOrThrow({ where: { name: "Leitor" } })).lastUsedAt).not.toBeNull();
  });

  it("escopo READ recebe 403 no POST; token revogado recebe 401", async () => {
    const token = await criarToken("Só leitura", "READ");
    expect((await chamar("POST", "contatos", token, { name: "Pelo leitor" })).status).toBe(403);
    const t = await prisma.apiToken.findFirstOrThrow({ where: { name: "Só leitura" } });
    await comoUsuario("ADMIN");
    expect((await revogarTokenApi(undefined, form({ id: t.id })))?.ok).toBeTruthy();
    expect((await chamar("GET", "contatos", token)).status).toBe(401);
  });

  it("escopo WRITE cria contato e fatura em rascunho, validados pelos mesmos schemas", async () => {
    const token = await criarToken("ERP", "WRITE");
    const ruim = await chamar("POST", "contatos", token, { name: "X", email: "nao-é-email" });
    expect(ruim.status).toBe(400);
    expect((await ruim.json()).erro).toMatch(/E-mail inválido|nome/);
    const c = await chamar("POST", "contatos", token, { name: "Cliente via API", email: "api@exemplo.com", isCustomer: true });
    expect(c.status).toBe(201);
    const contato = await c.json();
    expect(await prisma.contact.findUniqueOrThrow({ where: { id: contato.id } })).toMatchObject({ name: "Cliente via API", isCustomer: true });
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entity: "Contact", entityId: contato.id } })).userName).toBe("API: ERP");

    expect((await chamar("POST", "faturas", token, { contactId: contato.id, issueDate: "2026-11-10", lines: [] })).status).toBe(400);
    const f = await chamar("POST", "faturas", token, { contactId: contato.id, issueDate: "2026-11-10", dueDate: "2026-11-25", taxMode: "NONE", lines: [{ description: "Mensalidade", quantity: 1, unitPrice: 12_345 }] });
    expect(f.status).toBe(201);
    const doc = await prisma.document.findUniqueOrThrow({ where: { id: (await f.json()).id } });
    expect(doc).toMatchObject({ type: "INVOICE", status: "DRAFT", total: 12_345, contactId: contato.id });
    expect((await chamar("POST", "pagamentos", token, {})).status).toBe(405);
  });
});

/** Resolvedor de DNS falso: o host aponta para um IP público. */
const IP_PUBLICO = async () => ["93.184.216.34"];

describe("webhooks", () => {
  const capturar = () => {
    const chamadas: { url: string; corpo: string; cabecalhos: Record<string, string> }[] = [];
    let status = 200;
    const enviar = async (url: string, init: RequestInit) => {
      chamadas.push({ url, corpo: String(init.body), cabecalhos: init.headers as Record<string, string> });
      return new Response(null, { status });
    };
    return { chamadas, enviar, falhar: () => (status = 500) };
  };

  it("só ADMIN cadastra; URL precisa ser http(s) e ter pelo menos um evento", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarWebhook(undefined, form({ url: "https://exemplo.com/gancho", eventos: "documento.aprovado" })))?.error).toMatch(/administradores/);
    await comoUsuario("ADMIN");
    expect((await salvarWebhook(undefined, form({ url: "ftp://exemplo.com", eventos: "documento.aprovado" })))?.error).toMatch(/URL/);
    expect((await salvarWebhook(undefined, form({ url: "https://exemplo.com/gancho" })))?.error).toMatch(/evento/);
  });

  it("documento aprovado vira entrega assinada com X-Prumo-Assinatura; resposta 2xx marca como enviada", async () => {
    await comoUsuario("ADMIN");
    const fd = form({ url: "https://erp.exemplo.com/prumo" });
    fd.append("eventos", "documento.aprovado");
    fd.append("eventos", "pagamento.registrado");
    expect((await salvarWebhook(undefined, fd))?.ok).toBeTruthy();
    const gancho = await prisma.webhook.findFirstOrThrow({ where: { url: "https://erp.exemplo.com/prumo" } });
    expect(gancho.secret.length).toBeGreaterThanOrEqual(32);

    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 5_000 }] }, "approve", "Teste");
    const pendentes = await prisma.webhookDelivery.findMany({ where: { webhookId: gancho.id } });
    expect(pendentes.map((d) => d.event)).toEqual(["documento.aprovado"]);

    const { chamadas, enviar } = capturar();
    const r = await enviarWebhooks(new Date(), enviar, IP_PUBLICO);
    expect(r).toMatchObject({ enviados: 1, falhas: 0 });
    expect(chamadas[0].url).toBe("https://erp.exemplo.com/prumo");
    expect(chamadas[0].cabecalhos["X-Prumo-Assinatura"]).toBe(assinar(chamadas[0].corpo, gancho.secret));
    expect(JSON.parse(chamadas[0].corpo)).toMatchObject({ evento: "documento.aprovado", dados: { id, type: "INVOICE", status: "AUTHORISED" } });
    expect((await prisma.webhookDelivery.findFirstOrThrow({ where: { webhookId: gancho.id } })).status).toBe("SENT");
  });

  it("falha 3 vezes e desiste; evento não assinado não gera entrega", async () => {
    const gancho = await prisma.webhook.findFirstOrThrow({ where: { url: "https://erp.exemplo.com/prumo" } });
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 5_000 }] }, "approve", "Teste");
    const banco = await prisma.bankAccount.findFirstOrThrow();
    await recordPayment({ documentId: id, amount: 5_000, date: today(), bankAccountId: banco.id }, "Teste");
    const eventos = (await prisma.webhookDelivery.findMany({ where: { webhookId: gancho.id, status: "PENDING" } })).map((d) => d.event).sort();
    expect(eventos).toEqual(["documento.aprovado", "pagamento.registrado"]); // documento.pago não foi assinado

    const { chamadas, enviar, falhar } = capturar();
    falhar();
    let agora = new Date();
    for (let i = 0; i < 3; i++) {
      await enviarWebhooks(agora, enviar, IP_PUBLICO);
      agora = new Date(agora.getTime() + 60 * 60_000);
    }
    await enviarWebhooks(agora, enviar, IP_PUBLICO); // depois da 3ª falha não tenta mais
    expect(chamadas).toHaveLength(6);
    const finais = await prisma.webhookDelivery.findMany({ where: { webhookId: gancho.id, event: { in: eventos } }, orderBy: { createdAt: "desc" }, take: 2 });
    expect(finais.map((d) => [d.status, d.attempts])).toEqual([["FAILED", 3], ["FAILED", 3]]);
    expect(finais[0].lastError).toMatch(/500/);
  });
});

// ---------- Correção da revisão 2: limite de tentativas e mesmo trabalho ----------
describe("limite de tentativas (esqueci a senha e login)", () => {
  afterAll(() => prisma.rateLimitHit.deleteMany());

  it("e-mail inexistente responde igual, sem token nem e-mail (spec 14, F4)", async () => {
    expect(await pedirRedefinicao("fantasma@exemplo.com", "203.0.113.1")).toBe("ok");
    expect(await prisma.userToken.count({ where: { email: "fantasma@exemplo.com" } })).toBe(0);
    expect(await prisma.emailMessage.count({ where: { to: "fantasma@exemplo.com" } })).toBe(0);
  });

  it("5 pedidos por e-mail por hora: o 6º não gera link, e a resposta da tela continua igual", async () => {
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    for (let i = 0; i < 5; i++) expect(await pedirRedefinicao(fin.email, `198.51.100.${i}`)).toBe("ok");
    expect(await pedirRedefinicao(fin.email, "198.51.100.99")).toBe("ok");
    await processarPedidosRedefinicao();
    expect(await prisma.userToken.count({ where: { email: fin.email, kind: "RESET", usedAt: null } })).toBe(5);
  });

  it("20 pedidos por IP por hora: o 21º é recusado", async () => {
    for (let i = 0; i < 20; i++) expect(await pedirRedefinicao(`ninguem${i}@exemplo.com`, "192.0.2.50")).toBe("ok");
    expect(await pedirRedefinicao("mais-um@exemplo.com", "192.0.2.50")).toBe("limite-ip");
  });

  it("login: 10 falhas em 15 min no e-mail não travam a conta (spec 14, R6: viram atraso)", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const T0 = Date.now();
    let t = 0;
    expect(await autenticar(leitura.email, "leitura123", "203.0.113.10", new Date(T0))).toMatchObject({ id: leitura.id });
    for (let i = 0; i < 10; i++) {
      t += atrasoLogin(i); // cada falha na sua vaga (spec 14, F1)
      expect(await autenticar(leitura.email, "errada", `203.0.113.${20 + i}`, new Date(T0 + t))).toBeNull();
    }
    expect(await autenticar(leitura.email, "leitura123", "203.0.113.99", new Date(T0 + t + atrasoLogin(10)))).toMatchObject({ id: leitura.id });
    expect(await ipBloqueado("203.0.113.99")).toBe(false);
    await prisma.rateLimitHit.deleteMany();
  });

  it("login: 10 falhas do mesmo IP bloqueiam o IP para qualquer e-mail; sucesso não limpa as falhas do e-mail (spec 14, F2)", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    for (let i = 0; i < 10; i++) expect(await autenticar(`x${i}@exemplo.com`, "errada", "192.0.2.77")).toBeNull();
    expect(await autenticar(admin.email, "admin123", "192.0.2.77")).toBeNull();
    const t = Date.now();
    for (let i = 0; i < 3; i++) await autenticar(admin.email, "errada", "192.0.2.78", new Date(t));
    expect(await autenticar(admin.email, "admin123", "192.0.2.78", new Date(t + atrasoLogin(3)))).toMatchObject({ id: admin.id });
    expect(await prisma.rateLimitHit.count({ where: { key: `login:email:${hashEmail(admin.email)}` } })).toBe(3);
    await prisma.rateLimitHit.deleteMany();
  });
});

describe("webhook só para destino público", () => {
  it("cadastro recusa http, localhost e IP privado; com WEBHOOK_PERMITIR_PRIVADO=1, aceita", async () => {
    await comoUsuario("ADMIN");
    for (const url of ["http://erp.exemplo.com/x", "https://localhost/x", "https://10.0.0.5/x", "https://[::1]/x"])
      expect((await salvarWebhook(undefined, form({ url, eventos: "contato.criado" })))?.error, url).toMatch(/URL/);
    process.env.WEBHOOK_PERMITIR_PRIVADO = "1";
    try {
      expect((await salvarWebhook(undefined, form({ url: "http://localhost:4000/teste", eventos: "contato.criado" })))?.ok).toBeTruthy();
    } finally {
      delete process.env.WEBHOOK_PERMITIR_PRIVADO;
    }
    await prisma.webhook.deleteMany({ where: { url: "http://localhost:4000/teste" } });
  });

  it("no envio, host que resolve para IP privado não recebe o POST", async () => {
    const g = await prisma.webhook.create({ data: { url: "https://interno.exemplo.com/x", events: JSON.stringify(["contato.criado"]), secret: "s".repeat(32) } });
    await prisma.webhookDelivery.create({ data: { webhookId: g.id, event: "contato.criado", payload: "{}" } });
    const chamadas: string[] = [];
    const enviar = async (url: string) => {
      chamadas.push(url);
      return new Response(null, { status: 200 });
    };
    await enviarWebhooks(new Date(), enviar, async () => ["10.0.0.8"]);
    expect(chamadas).toEqual([]);
    const d = await prisma.webhookDelivery.findFirstOrThrow({ where: { webhookId: g.id } });
    expect(d).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(d.lastError).toMatch(/rede interna/);
    await prisma.webhook.delete({ where: { id: g.id } });
  });
});

// ---------- Correção da revisão 4: nota de crédito aplicada em moeda estrangeira ----------
describe("aplicar nota de crédito em moeda estrangeira", () => {
  const doc = async (type: "INVOICE" | "CREDIT_NOTE", currency: string, exchangeRate?: number) => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { name: "Abreu & Wells Contadores" } });
    return saveDocument({ type, contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", currency, exchangeRate, lines: [{ description: "Serviço", quantity: 1, unitPrice: 10_000 }] }, "approve", "Teste");
  };
  const saldoAR = async (documentId: string) => {
    const r = await prisma.journalLine.aggregate({ where: { documentId, account: { systemKey: "AR" }, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
    return (r._sum.debit ?? 0) - (r._sum.credit ?? 0);
  };

  it("recusa aplicar entre documentos de moedas diferentes", async () => {
    const fatura = await doc("INVOICE", "BRL");
    const nota = await doc("CREDIT_NOTE", "USD", 5);
    await expect(allocateCredit(nota, fatura, 10_000, "Teste")).rejects.toThrow(/moedas diferentes/);
  });

  it("mesma moeda, cotações diferentes: baixa cada lado em reais pela própria cotação e a diferença vai para 4.2.90", async () => {
    const fatura = await doc("INVOICE", "USD", 5);
    const nota = await doc("CREDIT_NOTE", "USD", 5.2);
    expect(await saldoAR(fatura)).toBe(50_000);
    expect(await saldoAR(nota)).toBe(-52_000);
    await allocateCredit(nota, fatura, 10_000, "Teste");
    expect(await saldoAR(fatura)).toBe(0);
    expect(await saldoAR(nota)).toBe(0);
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "ALLOCATION", sourceId: nota }, include: { lines: { include: { account: true } } } });
    const fx = j.lines.find((l) => l.account.code === "4.2.90");
    expect(fx).toMatchObject({ debit: 0, credit: 2_000 });
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fatura } })).status).toBe("PAID");
  });

  it("documentos em reais continuam sem variação cambial", async () => {
    const fatura = await doc("INVOICE", "BRL");
    const nota = await doc("CREDIT_NOTE", "BRL");
    await allocateCredit(nota, fatura, 4_000, "Teste");
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "ALLOCATION", sourceId: nota }, include: { lines: { include: { account: true } } } });
    expect(j.lines.map((l) => [l.account.systemKey, l.debit, l.credit])).toEqual(expect.arrayContaining([["AR", 4_000, 0], ["AR", 0, 4_000]]));
    expect(j.lines).toHaveLength(2);
  });
});

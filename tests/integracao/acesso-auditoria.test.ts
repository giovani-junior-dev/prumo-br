// Integração (spec seguranca-acesso, dev-2): auditoria das ações de configuração, link de convite e
// redefinição que nunca fica no banco, tokens irmãos, senha do próprio admin e sair de todos.
//
// @/lib/hash-senha é do dev-1 e pode não estar neste worktree ainda: o mock abaixo segue o Contrato
// da SPEC (gerarHash reversível só para o teste, conferirSenha, precisaRehash, exigirSenhaForte).
vi.mock("@/lib/hash-senha", async () => {
  return {
    PARAMETROS_ARGON2: { memoryCost: 19456, timeCost: 2, parallelism: 1 },
    gerarHash: async (s: string) => `fake$${s}`,
    conferirSenha: async (s: string, hash: string) => hash === `fake$${s}`,
    precisaRehash: (hash: string) => !hash.startsWith("$argon2id$"),
    exigirSenhaForte: async () => {},
    SenhaOcupada: class SenhaOcupada extends Error {},
  };
});

import { afterAll, describe, expect, it, vi } from "vitest";
import type { Transporter } from "nodemailer";
import { prisma } from "@/lib/db";
import { convidarUsuario, aceitarConvite, esqueciSenha, redefinirSenha, sairDeTodosOsAparelhos } from "@/app/acoes/usuarios";
import { alterarUsuario, criarUsuario, salvarEmpresa, salvarModelo, salvarAliquota, arquivarAliquota, salvarMoeda } from "@/app/acoes/config";
import { salvarCustoHora } from "@/app/acoes/horas";
import { pedirRedefinicao, processarPedidosRedefinicao } from "@/lib/servicos/usuarios";
import { enviarPendentes } from "@/lib/email";
import { MARCADOR_LINK } from "@/lib/email/link-seguro";
import { hashToken } from "@/lib/tokens";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

const SENHA_FORTE = "Coruja Turquesa 77";

/** Última linha de auditoria do registro. */
async function ultima(entity: string, entityId?: string) {
  return prisma.auditLog.findFirstOrThrow({ where: { entity, ...(entityId ? { entityId } : {}) }, orderBy: { at: "desc" } });
}

/** Mensagem mais recente da fila para o destinatário. */
async function mensagem(to: string) {
  return prisma.emailMessage.findFirstOrThrow({ where: { to }, orderBy: { createdAt: "desc" } });
}

/** Transporte falso que guarda o que o "servidor de e-mail" recebeu. */
function transporteFalso() {
  const recebidas: { to: string; html: string; text: string }[] = [];
  return {
    recebidas,
    // sendMail suficiente para o teste; o tipo completo de Transporter não interessa aqui.
    transporte: { sendMail: async (o: { to: string; html: string; text?: string }) => { recebidas.push({ to: o.to, html: o.html, text: o.text ?? "" }); return { response: "250 OK" }; } } as unknown as Transporter,
  };
}

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: "@exemplo.com" } } });
  await prisma.currency.deleteMany({ where: { code: "XYA" } });
  await prisma.taxRate.deleteMany({ where: { name: "Teste Acesso" } });
  await prisma.$disconnect();
});

describe("auditoria das configurações", () => {
  it("criarUsuario: CREATE de User com after sem hash e nome do admin", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const r = await criarUsuario(undefined, form({ name: "Nina Souza", email: "nina@exemplo.com", password: SENHA_FORTE, role: "FINANCEIRO" }));
    expect(r?.error).toBeUndefined();
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "nina@exemplo.com" } });
    const linha = await ultima("User", u.id);
    expect(linha).toMatchObject({ userId: admin.id, userName: admin.name, entity: "User", action: "CREATE", summary: "Criado" });
    expect(JSON.parse(linha.after!)).not.toHaveProperty("passwordHash");
    expect(JSON.parse(linha.after!)).toMatchObject({ name: "Nina Souza", email: "nina@exemplo.com", role: "FINANCEIRO" });
  });

  it("alterarUsuario papel e ativo: UPDATE com semSenha antes/depois", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const nina = await prisma.user.findUniqueOrThrow({ where: { email: "nina@exemplo.com" } });
    await alterarUsuario(undefined, form({ id: nina.id, op: "papel", role: "LEITURA" }));
    let linha = await ultima("User", nina.id);
    expect(linha).toMatchObject({ userId: admin.id, userName: admin.name, action: "UPDATE" });
    expect(JSON.parse(linha.before!)).not.toHaveProperty("passwordHash");
    expect(JSON.parse(linha.before!)).toMatchObject({ role: "FINANCEIRO" });
    expect(JSON.parse(linha.after!)).toMatchObject({ role: "LEITURA" });
    await alterarUsuario(undefined, form({ id: nina.id, op: "ativo" }));
    linha = await ultima("User", nina.id);
    expect(JSON.parse(linha.before!)).toMatchObject({ active: true });
    expect(JSON.parse(linha.after!)).toMatchObject({ active: false });
    // própria linha: papel e ativo seguem bloqueados
    expect((await alterarUsuario(undefined, form({ id: admin.id, op: "papel", role: "LEITURA" })))?.error).toMatch(/próprio acesso/);
    await alterarUsuario(undefined, form({ id: nina.id, op: "ativo" })); // reativa
  });

  it("alterarUsuario senha de outro: 'Senha redefinida pelo administrador', hash novo e sessão derrubada", async () => {
    const nina = await prisma.user.findUniqueOrThrow({ where: { email: "nina@exemplo.com" } });
    await alterarUsuario(undefined, form({ id: nina.id, op: "senha", password: "Falcão Agulha 55" }));
    const linha = await ultima("User", nina.id);
    expect(linha).toMatchObject({ action: "UPDATE", summary: "Senha redefinida pelo administrador" });
    expect(linha.before).toBeNull();
    const u = await prisma.user.findUniqueOrThrow({ where: { id: nina.id } });
    expect(u.passwordHash).toBe(`fake$Falcão Agulha 55`);
    expect(u.sessionVersion).toBeGreaterThan(nina.sessionVersion);
  });

  it("senha do próprio admin exige current: sem o campo ou errada não troca", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const antes = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    const original = antes.passwordHash;
    await prisma.user.update({ where: { id: admin.id }, data: { passwordHash: `fake$admin123` } });
    expect((await alterarUsuario(undefined, form({ id: admin.id, op: "senha", password: "Coruja Turquesa 77" })))?.error).toBe("A senha atual não confere.");
    expect((await alterarUsuario(undefined, form({ id: admin.id, op: "senha", password: "Coruja Turquesa 77", current: "errada-123" })))?.error).toBe("A senha atual não confere.");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).toMatchObject({ passwordHash: "fake$admin123" });
    expect((await alterarUsuario(undefined, form({ id: admin.id, op: "senha", password: "Coruja Turquesa 77", current: "admin123" })))?.ok).toBeTruthy();
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(depois.passwordHash).toBe("fake$Coruja Turquesa 77");
    expect(depois.sessionVersion).toBeGreaterThan(antes.sessionVersion);
    expect((await ultima("User", admin.id)).summary).toBe("Senha trocada pelo próprio usuário");
    await prisma.user.update({ where: { id: admin.id }, data: { passwordHash: original } });
  });

  it("salvarCustoHora: UPDATE de User com { costRate } antes/depois", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const nina = await prisma.user.findUniqueOrThrow({ where: { email: "nina@exemplo.com" } });
    const r = await salvarCustoHora(undefined, form({ userId: nina.id, costRate: "12,50" }));
    expect(r?.error).toBeUndefined();
    const linha = await ultima("User", nina.id);
    expect(linha).toMatchObject({ userId: admin.id, action: "UPDATE" });
    expect(JSON.parse(linha.before!)).toEqual({ costRate: null });
    expect(JSON.parse(linha.after!)).toEqual({ costRate: 1250 });
  });

  it("salvarEmpresa e salvarModelo: UPDATE de Company com os campos antes/depois", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const empresa = await prisma.company.findFirstOrThrow();
    const r = await salvarEmpresa(undefined, form({ name: "Aurora Editada", legalName: empresa.legalName, cnpj: empresa.cnpj, email: empresa.email, phone: empresa.phone, address: empresa.address, city: empresa.city, state: empresa.state, zip: empresa.zip }));
    expect(r?.error).toBeUndefined();
    let linha = await ultima("Company");
    expect(linha).toMatchObject({ userId: admin.id, entity: "Company", action: "UPDATE" });
    expect(JSON.parse(linha.before!)).toMatchObject({ name: empresa.name });
    expect(JSON.parse(linha.after!)).toMatchObject({ name: "Aurora Editada" });
    const r2 = await salvarModelo(undefined, form({ invoiceTerms: "15", defaultTaxMode: "EXCLUSIVE", prefix_INVOICE: "FAT" }));
    expect(r2?.error).toBeUndefined();
    linha = await ultima("Company");
    expect(JSON.parse(linha.before!)).toMatchObject({ invoiceTerms: empresa.invoiceTerms });
    expect(JSON.parse(linha.after!)).toMatchObject({ invoiceTerms: 15 });
  });

  it("salvarAliquota e arquivarAliquota: CREATE, UPDATE e ARCHIVE de TaxRate", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    await salvarAliquota(undefined, form({ name: "Teste Acesso", kind: "SALES", components: "ISS 5; PIS 0,65" }));
    const r = await prisma.taxRate.findFirstOrThrow({ where: { name: "Teste Acesso" }, include: { components: true } });
    let linha = await ultima("TaxRate", r.id);
    expect(linha).toMatchObject({ userId: admin.id, action: "CREATE" });
    expect(JSON.parse(linha.after!)).toMatchObject({ name: "Teste Acesso", kind: "SALES" });
    expect(JSON.parse(linha.after!).components).toHaveLength(2);
    await salvarAliquota(undefined, form({ id: r.id, name: "Teste Acesso", kind: "SALES", components: "ISS 3" }));
    linha = await ultima("TaxRate", r.id);
    expect(linha.action).toBe("UPDATE");
    expect(JSON.parse(linha.after!).components).toHaveLength(1);
    await arquivarAliquota(undefined, form({ id: r.id }));
    linha = await ultima("TaxRate", r.id);
    expect(linha).toMatchObject({ action: "ARCHIVE" });
    expect(JSON.parse(linha.after!)).toEqual({ archived: true });
    await prisma.taxRate.update({ where: { id: r.id }, data: { archived: false } });
  });

  it("salvarMoeda: CREATE e UPDATE de Currency", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    await salvarMoeda(undefined, form({ code: "XYA", name: "Moeda Teste", symbol: "X", rate: "2,5", enabled: "on" }));
    let linha = await ultima("Currency", "XYA");
    expect(linha).toMatchObject({ userId: admin.id, entity: "Currency", action: "CREATE" });
    expect(JSON.parse(linha.after!)).toMatchObject({ name: "Moeda Teste", rate: 2.5 });
    await salvarMoeda(undefined, form({ code: "XYA", name: "Moeda Teste", symbol: "X", rate: "3", enabled: "" }));
    linha = await ultima("Currency", "XYA");
    expect(linha.action).toBe("UPDATE");
    expect(JSON.parse(linha.after!)).toMatchObject({ rate: 3, enabled: false });
  });

  it("sairDeTodosOsAparelhos: sobe sessionVersion e registra a auditoria", async () => {
    const admin = (await comoUsuario("ADMIN"))!;
    const antes = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    // O signOut do Auth.js (com redirectTo) faz o redirect no app; no mock da sessão ele só resolve.
    await sairDeTodosOsAparelhos(undefined, form({}));
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(depois.sessionVersion).toBeGreaterThan(antes.sessionVersion);
    expect((await ultima("User", admin.id)).summary).toBe("Saiu de todos os aparelhos");
  });
});

describe("link seguro: nunca no banco", () => {
  it("convite: e-mail com marcador e relatedId; o link real aparece só na resposta da action", async () => {
    await comoUsuario("ADMIN");
    const r = await convidarUsuario(undefined, form({ name: "Otávio Reis", email: "otavio@exemplo.com", role: "LEITURA" }));

    expect(r?.link).toMatch(/\/convite\/[A-Za-z0-9_-]{43}$/);
    const m = await mensagem("otavio@exemplo.com");
    expect(m.html).toContain(MARCADOR_LINK);
    expect(m.text).toContain(MARCADOR_LINK);
    expect(m.html).not.toContain("/convite/");
    expect(m.relatedType).toBe("UserToken");
    const t = await prisma.userToken.findFirstOrThrow({ where: { email: "otavio@exemplo.com", kind: "INVITE" } });
    expect(m.relatedId).toBe(t.id);
    // Abrir o link copiado cria a conta.
    await comoUsuario(null);
    expect(await destinoDoRedirect(aceitarConvite(undefined, form({ token: r!.link!.split("/").pop()!, password: SENHA_FORTE })))).toMatch(/^\/login/);
  });

  it("enviarPendentes troca o marcador pelo link real só no envio; o banco continua com o marcador", async () => {
    await comoUsuario("ADMIN");
    await prisma.emailMessage.deleteMany({ where: { to: "otavio@exemplo.com" } }); // o convite de otávio já foi aceito
    // Isole o envio: outros testes deixaram mensagens na fila (QUEUED e FAILED reenviável); sai só o que este teste cria.
    await prisma.emailMessage.deleteMany({ where: { OR: [{ status: "QUEUED" }, { status: "SENDING" }, { status: "FAILED", retry: true }] } });
    await convidarUsuario(undefined, form({ name: "Lívia Mota", email: "livia@exemplo.com", role: "LEITURA" }));

    const { recebidas, transporte } = transporteFalso();
    const r = await enviarPendentes({ transporte });
    expect(r).toMatchObject({ enviadas: expect.any(Number), falhas: 0, desligado: false });
    const m = await mensagem("livia@exemplo.com");
    const recebida = recebidas.find((x) => x.to === "livia@exemplo.com");
    expect(recebida).toBeDefined();
    const tokenEnviado = /\/convite\/([A-Za-z0-9_-]{43})/.exec(recebida!.html)?.[1];
    expect(tokenEnviado).toBeDefined();
    expect(recebida!.html).not.toContain(MARCADOR_LINK);
    expect(recebida!.text).not.toContain(MARCADOR_LINK);
    // O token que saiu é um UserToken novo, válido para aceitar o convite.
    const novo = await prisma.userToken.findUniqueOrThrow({ where: { tokenHash: hashToken(tokenEnviado!) } });
    expect(novo).toMatchObject({ kind: "INVITE", email: "livia@exemplo.com" });
    // E o banco nunca ganhou o link: a mensagem gravada continua com o marcador.
    expect(m.html).toContain(MARCADOR_LINK);
    expect(m.html).not.toContain("/convite/");
    await expect(prisma.emailMessage.count({ where: { relatedType: "UserToken", html: { contains: "/convite/" } } })).resolves.toBe(0);
    await expect(prisma.emailMessage.count({ where: { relatedType: "UserToken", html: { contains: "/senha/" } } })).resolves.toBe(0);
  });

  it("sem token possível (usado), a mensagem vira FAILED sem nova tentativa", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const usado = await prisma.userToken.create({ data: { kind: "RESET", email: "usado@exemplo.com", name: "Usado Teste", userId: leitura.id, tokenHash: "b".repeat(64), expiresAt: new Date(Date.now() + 60_000), usedAt: new Date() } });
    const m = await prisma.emailMessage.create({ data: { to: "usado@exemplo.com", subject: "Redefinição de senha", html: `Use ${MARCADOR_LINK} para trocar a senha.`, text: `Use ${MARCADOR_LINK} para trocar a senha.`, relatedType: "UserToken", relatedId: usado.id } });
    const { recebidas, transporte } = transporteFalso();
    const r = await enviarPendentes({ transporte });
    expect(r.falhas).toBeGreaterThan(0);
    const depois = await prisma.emailMessage.findUniqueOrThrow({ where: { id: m.id } });
    expect(depois.status).toBe("FAILED");
    expect(depois.retry).toBe(false);
    expect(depois.error).toContain("venceu ou já foi usado");
    expect(recebidas.find((x) => x.to === "usado@exemplo.com")).toBeUndefined();
    await prisma.emailMessage.delete({ where: { id: m.id } });
    await prisma.userToken.delete({ where: { id: usado.id } });
  });

  it("redefinição: marcador no banco, link real no envio, tokens irmãos usados juntos", async () => {
    await comoUsuario(null);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const hashOriginal = leitura.passwordHash;
    await pedirRedefinicao(leitura.email);
    await pedirRedefinicao(leitura.email);
    await processarPedidosRedefinicao();
    await expect(prisma.emailMessage.count({ where: { to: leitura.email, html: { contains: "/senha/" } } })).resolves.toBe(0);
    await expect(prisma.emailMessage.count({ where: { to: leitura.email, text: { contains: "/senha/" } } })).resolves.toBe(0);
    const ms = await prisma.emailMessage.findMany({ where: { to: leitura.email }, orderBy: { createdAt: "desc" }, take: 2 });
    expect(ms).toHaveLength(2);
    for (const m of ms) {
      expect(m.html).toContain(MARCADOR_LINK);
      expect(m.relatedType).toBe("UserToken");
      expect(m.relatedId).toBeTruthy();
    }
    const { recebidas, transporte } = transporteFalso();
    await enviarPendentes({ transporte });
    const links = recebidas.filter((x) => x.to === leitura.email).map((x) => /\/senha\/([A-Za-z0-9_-]{43})/.exec(x.html)?.[1]);
    expect(links.filter(Boolean)).toHaveLength(2);
    // O primeiro link redefine; o irmão (outro pedido, mesmo e-mail) já não serve.
    expect(await destinoDoRedirect(redefinirSenha(undefined, form({ token: links[0]!, password: SENHA_FORTE })))).toMatch(/^\/login/);
    expect((await redefinirSenha(undefined, form({ token: links[1]!, password: SENHA_FORTE })))?.error).toMatch(/inválido|usado|expirou/);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: leitura.id } });
    expect(u.passwordHash).toBe(`fake$${SENHA_FORTE}`);
    // Restaura a conta do seed para os outros arquivos de teste.
    await prisma.user.update({ where: { id: leitura.id }, data: { passwordHash: hashOriginal } });
  });

  it("limparLinksAntigos: a rotina de redefinição limpa o legado das mensagens enviadas", async () => {
    await prisma.emailMessage.create({ data: { to: "legado@exemplo.com", subject: "Convite", html: "Entre em https://app.teste/convite/AbC-_1234567890123456789012345678901234567890", text: "Entre em https://app.teste/convite/AbC-_1234567890123456789012345678901234567890", status: "SENT", relatedType: "UserToken" } });
    await processarPedidosRedefinicao();
    const m = await prisma.emailMessage.findFirstOrThrow({ where: { to: "legado@exemplo.com" } });
    expect(m.html).toBe("Entre em (link oculto)");
    expect(m.text).toBe("Entre em (link oculto)");
    await prisma.emailMessage.delete({ where: { id: m.id } });
  });
});

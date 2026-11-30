// Spec 14, frente A (segurança): correções da revisão do PR #3 que gravam no banco.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import bcrypt from "bcryptjs";
import argon2 from "@node-rs/argon2";
import { gerarHash, precisaRehash } from "@/lib/hash-senha";
import { emitirLinkSeguro } from "@/lib/email/link-seguro";
import { prisma } from "@/lib/db";
import { gerarZipContabil } from "@/lib/exportacao-contabil";
import { convidarUsuario, esqueciSenha, salvarPerfil, trocarSenha as trocarSenhaAcao } from "@/app/acoes/usuarios";
import { alterarUsuario } from "@/app/acoes/config";
import { authConfig } from "@/auth.config";
import { enviarDocumentoAcao } from "@/app/acoes/vendas";
import { saveDocument } from "@/lib/servicos/documentos";
import { atrasoLogin, autenticar, avisoDeLogin, ipBloqueado } from "@/lib/servicos/login";
import { emitirDispositivo } from "@/lib/dispositivo";
import { hashEmail } from "@/lib/email-chave";
import { ativarWal } from "@/lib/db";
import { pedirRedefinicao, processarPedidosRedefinicao, redefinirSenha, rotinaPedidosRedefinicao, trocarSenha } from "@/lib/servicos/usuarios";
import { ROTINAS_DE_MINUTO, rodarVencidas, rotinas } from "@/lib/agenda";
import { registrarTentativa } from "@/lib/servicos/limite";
import { today } from "@/lib/contabil/datas";
import { enviarWebhooks } from "@/lib/webhooks";
import { conferirSessao } from "@/lib/sessao";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

// Cabeçalhos da "requisição" atual: o teste forja Host e X-Forwarded-* como faria um atacante.
const req = vi.hoisted(() => ({ cabecalhos: {} as Record<string, string> }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(req.cabecalhos), cookies: async () => new Map() }));

const FORJADO = { host: "atacante.example", "x-forwarded-host": "atacante.example", "x-forwarded-proto": "https" };
const LOCAL = `http://localhost:${process.env.PORT ?? 3000}`;
const APP_URL_INICIAL = process.env.APP_URL;
const AUTH_URL_INICIAL = process.env.AUTH_URL;

beforeEach(() => {
  delete process.env.APP_URL;
  delete process.env.AUTH_URL;
});

afterEach(() => {
  req.cabecalhos = {};
  delete process.env.APP_URL;
  delete process.env.AUTH_URL;
});

// Os outros arquivos contam tokens e e-mails dos usuários do seed: apaga o que foi criado aqui.
const INICIO = new Date();
afterAll(async () => {
  if (APP_URL_INICIAL === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = APP_URL_INICIAL;
  if (AUTH_URL_INICIAL === undefined) delete process.env.AUTH_URL;
  else process.env.AUTH_URL = AUTH_URL_INICIAL;
  await prisma.userToken.deleteMany({ where: { createdAt: { gte: INICIO } } });
  await prisma.rateLimitHit.deleteMany();
  await prisma.user.deleteMany({ where: { email: { endsWith: "@revisao-a.example" } } });
  await prisma.$disconnect();
});

/** Último e-mail na fila para o destinatário. */
const ultimoEmail = (to: string) => prisma.emailMessage.findFirstOrThrow({ where: { to }, orderBy: { createdAt: "desc" } });

describe("R1 links de e-mail não usam o host da requisição", () => {
  it("redefinição de senha com X-Forwarded-Host forjado sai com o endereço configurado, nunca com o do atacante", async () => {
    await comoUsuario(null);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    req.cabecalhos = FORJADO;
    await esqueciSenha(undefined, form({ email: leitura.email }));
    await processarPedidosRedefinicao(); // F14: o e-mail sai da rotina, com o endereço configurado
    const m = await ultimoEmail(leitura.email);
    expect(m.html).not.toContain("atacante.example");
    expect(m.html).not.toMatch(/\/senha\//); // o link nunca fica gravado: sai só na hora do envio
    const link = await emitirLinkSeguro(m.relatedId!);
    expect(link).toMatch(new RegExp(`^${LOCAL}/senha/`));
    expect(link).not.toContain("atacante.example");

    process.env.APP_URL = "https://prumo.exemplo.com.br/";
    await esqueciSenha(undefined, form({ email: leitura.email }));
    await processarPedidosRedefinicao();
    const link2 = await emitirLinkSeguro((await ultimoEmail(leitura.email)).relatedId!);
    expect(link2).toContain("https://prumo.exemplo.com.br/senha/");
    expect(link2).not.toContain("atacante.example");
    await prisma.rateLimitHit.deleteMany();
  });

  it("convite com Host forjado sai com o endereço configurado", async () => {
    await comoUsuario("ADMIN");
    req.cabecalhos = FORJADO;
    const r = await convidarUsuario(undefined, form({ name: "Rita Souza", email: "rita@revisao-a.example", role: "LEITURA" }));
    expect(r?.link).toMatch(new RegExp(`^${LOCAL}/convite/`));
  });

  it("link público da fatura no e-mail sai com o endereço configurado", async () => {
    await comoUsuario("ADMIN");
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 5_000 }] }, "approve", "Teste");
    req.cabecalhos = FORJADO;
    const r = await enviarDocumentoAcao(undefined, form({ id, to: "cliente@revisao-a.example", subject: "Fatura", body: "Veja em {link}", incluirLink: "on" }));
    expect(r?.error).toBeUndefined();
    const m = await ultimoEmail("cliente@revisao-a.example");
    expect(m.text).not.toContain("atacante.example");
    expect(m.text).toContain(`${LOCAL}/p/`);
  });
});

describe("R8 CSV do contador sem fórmula", () => {
  it("nome de contato vindo de XML com = sai com o prefixo ' no ZIP do contador", async () => {
    const c = await prisma.contact.create({ data: { name: '=HYPERLINK("http://x","clique")' } });
    try {
      const zip = unzipSync(await gerarZipContabil(new Date(2000, 0, 1), new Date(2100, 0, 1)));
      expect(strFromU8(zip["contatos.csv"])).toContain(`"'=HYPERLINK(""http://x"",""clique"")"`);
    } finally {
      await prisma.contact.delete({ where: { id: c.id } });
    }
  });
});

describe("R4 limites com IP confiável e sem corrida", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.rateLimitHit.deleteMany();
  });

  it("sem PROXY_CONFIAVEIS, o X-Forwarded-For forjado não cria chave de limite", async () => {
    await comoUsuario(null);
    req.cabecalhos = { "x-forwarded-for": "198.51.100.66" };
    await esqueciSenha(undefined, form({ email: "ninguem@revisao-a.example" }));
    expect(await prisma.rateLimitHit.count({ where: { key: { contains: "198.51.100.66" } } })).toBe(0);
  });

  it("IP desconhecido não entra no limite por IP: falhas de outros não travam o login", async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    for (let i = 0; i < 12; i++) expect(await autenticar(`x${i}@revisao-a.example`, "errada", "desconhecido")).toBeNull();
    expect(await autenticar(admin.email, "admin123", "desconhecido")).toMatchObject({ id: admin.id });
  });

  it("login em paralelo do mesmo IP: a tentativa conta antes da conferência (só a 10ª ainda confere a senha)", async () => {
    for (let i = 0; i < 9; i++) await registrarTentativa("login:ip:198.51.100.7");
    const compare = vi.spyOn(argon2, "verify");
    const r = await Promise.all(Array.from({ length: 5 }, (_, i) => autenticar(`p${i}@revisao-a.example`, "errada", "198.51.100.7")));
    expect(r.every((x) => x === null)).toBe(true);
    expect(compare.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("redefinição em paralelo: não passa do limite por IP nem do limite por e-mail", async () => {
    for (let i = 0; i < 19; i++) await registrarTentativa("reset:ip:198.51.100.8");
    const porIp = await Promise.all(Array.from({ length: 5 }, (_, i) => pedirRedefinicao(`q${i}@revisao-a.example`, "198.51.100.8")));
    expect(porIp.filter((x) => x === "ok").length).toBeLessThanOrEqual(1);

    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const antes = await prisma.userToken.count({ where: { email: fin.email, kind: "RESET" } });
    await Promise.all(Array.from({ length: 10 }, (_, i) => pedirRedefinicao(fin.email, `198.51.100.${100 + i}`)));
    await processarPedidosRedefinicao();
    expect((await prisma.userToken.count({ where: { email: fin.email, kind: "RESET" } })) - antes).toBeLessThanOrEqual(5);
  });
});

describe("R6 e revisão F1/F2: falha por conta dá vaga com atraso, sem trava", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.rateLimitHit.deleteMany();
  });
  const admin = () => prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  // O espião é no argon2 (conferência atual); o hash do admin pode ter virado argon2 no rehash do login.
  beforeEach(async () => {
    const a = await admin();
    if (precisaRehash(a.passwordHash)) {
      await prisma.user.update({ where: { id: a.id }, data: { passwordHash: await gerarHash("admin123") } });
    }
  });

  it("12 falhas no e-mail do admin: cada conferência espera a vaga (última + atraso); antes dela, recusa sem bcrypt; na vaga, a senha certa entra", async () => {
    const a = await admin();
    const compare = vi.spyOn(argon2, "verify");
    const T0 = Date.now();
    let t = 0;
    for (let i = 0; i < 12; i++) {
      t += atrasoLogin(i); // 0, 0, 0, 1 s, 2 s, 4 s, 8 s, 16 s, 30 s...
      expect(await autenticar(a.email, "errada", `203.0.113.${40 + i}`, new Date(T0 + t))).toBeNull();
    }
    expect(compare).toHaveBeenCalledTimes(12);
    const antes = new Date(T0 + t + 29_000);
    expect(await autenticar(a.email, "admin123", "203.0.113.99", antes)).toBeNull();
    expect(compare).toHaveBeenCalledTimes(12);
    expect(await avisoDeLogin(a.email, "203.0.113.99", antes)).toMatch(/aguarde 1 s/i);
    // A recusa não empurrou a vaga: 30 s depois da última conferência, entra.
    expect(await autenticar(a.email, "admin123", "203.0.113.99", new Date(T0 + t + 30_000))).toMatchObject({ id: a.id });
    // F2: o sucesso não zera as falhas (elas vencem pela janela de 15 min).
    expect(await prisma.rateLimitHit.count({ where: { key: `login:email:${hashEmail(a.email)}` } })).toBe(12);
  });

  it("revisão F1: 30 tentativas em paralelo no mesmo e-mail (IP desconhecido): no máximo 3 chegam ao bcrypt", async () => {
    const a = await admin();
    const compare = vi.spyOn(argon2, "verify");
    const r = await Promise.all(Array.from({ length: 30 }, (_, i) => autenticar(a.email, i === 29 ? "admin123" : `errada-${i}`, "desconhecido")));
    expect(compare.mock.calls.length).toBeLessThanOrEqual(3);
    expect(r.filter(Boolean).length).toBeLessThanOrEqual(1);
  }, 60_000);

  it("o limite por IP confiável continua: 10 falhas do mesmo IP param o login desse IP", async () => {
    const a = await admin();
    for (let i = 0; i < 10; i++) await autenticar(`z${i}@revisao-a.example`, "errada", "203.0.113.77");
    expect(await ipBloqueado("203.0.113.77")).toBe(true);
    expect(await autenticar(a.email, "admin123", "203.0.113.77")).toBeNull();
    expect(await avisoDeLogin(a.email, "203.0.113.77")).toMatch(/deste endereço/);
    expect(await autenticar(a.email, "admin123", "203.0.113.78")).toMatchObject({ id: a.id });
  });
});

describe("revisão F10: sem teto geral de conferências de senha", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.rateLimitHit.deleteMany();
  });

  it("40 falhas em e-mails diferentes no mesmo minuto, com IP desconhecido, não impedem o admin (a vazão fica na vaga de cada conta)", async () => {
    const a = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const t = new Date();
    for (let i = 0; i < 40; i++) await autenticar(`g${i}@revisao-a.example`, "errada", "desconhecido", t);
    expect(await autenticar(a.email, "admin123", "desconhecido", t)).toMatchObject({ id: a.id });
    expect(await avisoDeLogin(a.email, "desconhecido", t)).toBeNull();
  });
});

describe("revisão F4/F11: esqueci a senha sem IP confiável", () => {
  const DIA = 24 * 60 * 60_000;
  afterEach(() => prisma.rateLimitHit.deleteMany());

  it("e-mail que não existe não cria token nem e-mail", async () => {
    expect(await pedirRedefinicao("fantasma-f4@revisao-a.example")).toBe("ok");
    expect(await prisma.userToken.count({ where: { email: "fantasma-f4@revisao-a.example" } })).toBe(0);
    expect(await prisma.emailMessage.count({ where: { to: "fantasma-f4@revisao-a.example" } })).toBe(0);
  });

  it("revisão F11: sem teto geral; 40 pedidos com e-mails aleatórios não impedem o pedido de quem tem conta", async () => {
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    for (let i = 0; i < 40; i++) expect(await pedirRedefinicao(`r${i}@revisao-a.example`)).toBe("ok");
    const antes = await prisma.userToken.count({ where: { email: fin.email, kind: "RESET" } });
    expect(await pedirRedefinicao(fin.email)).toBe("ok");
    await processarPedidosRedefinicao();
    expect(await prisma.userToken.count({ where: { email: fin.email, kind: "RESET" } })).toBe(antes + 1);
  });

  it("limpeza: tentativa de qualquer chave com mais de 1 dia (no pedido) e token vencido (na rotina) saem do banco", async () => {
    await prisma.rateLimitHit.create({ data: { key: "outra:chave", at: new Date(Date.now() - 2 * DIA) } });
    const t = await prisma.userToken.create({ data: { kind: "RESET", email: "velho@revisao-a.example", tokenHash: `f4-velho-${Date.now()}`, expiresAt: new Date(Date.now() - 1_000) } });
    await pedirRedefinicao("qualquer@revisao-a.example");
    await processarPedidosRedefinicao();
    expect(await prisma.rateLimitHit.count({ where: { key: "outra:chave" } })).toBe(0);
    expect(await prisma.userToken.findUnique({ where: { id: t.id } })).toBeNull();
  });
});

describe("R3 sessão conferida no banco", () => {
  type Token = Record<string, unknown>;
  /** O callback jwt do Auth.js: roda no login e em cada uso da sessão (proxy, páginas, ações, API). */
  const jwt = (token: Token, user?: unknown) => authConfig.callbacks.jwt({ token, user } as never) as Promise<Token | null>;
  const entrar = async (email: string, senha: string) => jwt({}, await autenticar(email, senha, "desconhecido"));
  const EMAIL = "sessao@revisao-a.example";
  let alvo: { id: string };

  const novoAlvo = async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    alvo = await prisma.user.create({ data: { name: "Sessão Teste", email: EMAIL, role: "FINANCEIRO", passwordHash: await bcrypt.hash("senha-sessao-1", 10) } });
    return entrar(EMAIL, "senha-sessao-1");
  };
  afterEach(() => prisma.rateLimitHit.deleteMany());

  it("token de usuário que não existe é recusado", async () => {
    expect(await jwt({ uid: "nao-existe", sv: 0, role: "ADMIN" })).toBeNull();
  });

  it("o login grava a versão da sessão; o papel de cada uso vem do banco, não do token", async () => {
    const t = await novoAlvo();
    expect(t).toMatchObject({ uid: alvo.id, sv: 0, role: "FINANCEIRO" });
    await prisma.user.update({ where: { id: alvo.id }, data: { role: "LEITURA" } });
    expect(await jwt({ ...t, role: "ADMIN" })).toMatchObject({ uid: alvo.id, role: "LEITURA" });
  });

  it("desativar, mudar o papel e trocar a senha pelo admin derrubam as sessões abertas", async () => {
    await comoUsuario("ADMIN");
    for (const op of [{ op: "ativo" }, { op: "papel", role: "LEITURA" }, { op: "senha", password: "outra-senha-123" }]) {
      const t = await novoAlvo();
      expect((await alterarUsuario(undefined, form({ id: alvo.id, ...op })))?.ok, op.op).toBeTruthy();
      expect(await jwt(t!), op.op).toBeNull();
    }
  });

  it("trocar a própria senha e redefinir pelo link derrubam as sessões abertas", async () => {
    let t = await novoAlvo();
    await trocarSenha(alvo.id, "senha-sessao-1", "Xq7#mR2v!Ld9kP4w");
    expect(await jwt(t!)).toBeNull();

    t = await entrar(EMAIL, "Xq7#mR2v!Ld9kP4w");
    expect(t).not.toBeNull();
    await pedirRedefinicao(EMAIL);
    await processarPedidosRedefinicao();
    const m = await ultimoEmail(EMAIL);
    const link = await emitirLinkSeguro(m.relatedId!);
    await redefinirSenha(/\/senha\/([A-Za-z0-9_-]{43})/.exec(link)![1], "Zt3!nW8q#Vb5yJ1r");
    expect(await jwt(t!)).toBeNull();
    expect(await entrar(EMAIL, "Zt3!nW8q#Vb5yJ1r")).not.toBeNull();
  });

  it("depois de trocar a própria senha, a tela vai para o login com aviso", async () => {
    const u = await comoUsuario("FINANCEIRO");
    // A senha do FINANCEIRO pode ter sido trocada por outro arquivo de teste: garante a atual aqui.
    await prisma.user.update({ where: { id: u!.id }, data: { passwordHash: await gerarHash("financeiro123") } });
    const destino = await destinoDoRedirect(trocarSenhaAcao(undefined, form({ current: "financeiro123", password: "nova-senha-123", confirm: "nova-senha-123" })));
    expect(destino).toBe("/login?aviso=senha-trocada");
    await prisma.user.update({ where: { id: u!.id }, data: { passwordHash: await bcrypt.hash("financeiro123", 10) } });
  });
});

describe("R7 trocar o e-mail no perfil pede a senha atual", () => {
  it("sem a senha atual ou com a errada, recusa; com a certa, troca; só o nome não pede senha", async () => {
    const u = await comoUsuario("LEITURA");
    const novo = "leitura.nova@revisao-a.example";
    expect((await salvarPerfil(undefined, form({ name: u!.name, email: novo })))?.error).toMatch(/senha atual/);
    expect((await salvarPerfil(undefined, form({ name: u!.name, email: novo, current: "errada" })))?.error).toMatch(/senha atual/);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u!.id } })).email).toBe(u!.email);
    expect((await salvarPerfil(undefined, form({ name: u!.name, email: novo, current: "leitura123" })))?.ok).toBeTruthy();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u!.id } })).email).toBe(novo);
    expect((await salvarPerfil(undefined, form({ name: "Juliana R.", email: novo })))?.ok).toBeTruthy();
    await prisma.user.update({ where: { id: u!.id }, data: { name: u!.name, email: u!.email } });
  });
});

describe("R5 envio do webhook", () => {
  it("resolve o host uma vez, manda o IP validado para a conexão e trata 3xx como falha registrada", async () => {
    const g = await prisma.webhook.create({ data: { url: "https://erp.revisao-a.example/gancho", events: JSON.stringify(["contato.criado"]), secret: "s".repeat(32) } });
    // Entrega "vencida" em 2000: a rodada com agora = 2000 pega só ela, não a fila dos outros arquivos.
    const ANO_2000 = new Date(Date.UTC(2000, 0, 1));
    await prisma.webhookDelivery.create({ data: { webhookId: g.id, event: "contato.criado", payload: "{}", nextAttemptAt: ANO_2000 } });
    const resolvidos: string[] = [];
    const chamadas: (string | null)[] = [];
    try {
      const r = await enviarWebhooks(
        ANO_2000,
        async (_url, _init, ip) => {
          chamadas.push(ip);
          return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } });
        },
        async (host) => {
          resolvidos.push(host);
          return ["93.184.216.34"];
        },
      );
      expect(r).toMatchObject({ enviados: 0, falhas: 1 });
      expect(resolvidos).toEqual(["erp.revisao-a.example"]);
      expect(chamadas).toEqual(["93.184.216.34"]);
      const d = await prisma.webhookDelivery.findFirstOrThrow({ where: { webhookId: g.id } });
      expect(d).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(d.lastError).toMatch(/redirecionamento/i);
    } finally {
      await prisma.webhook.delete({ where: { id: g.id } });
    }
  });
});

describe("F5 conferirSessao com erro transitório do banco", () => {
  const tokenDoAdmin = async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    return { uid: admin.id, sv: admin.sessionVersion };
  };
  /**
   * Troca prisma.user.findUnique enquanto `fn` roda: as `falhas` primeiras leituras dão SQLITE_BUSY.
   * Sem vi.spyOn: o cliente do Prisma é global (src/lib/db.ts) e o restore do espião apagava o método
   * para os outros arquivos de teste.
   */
  async function comFalhas<T>(falhas: number, fn: () => Promise<T>) {
    const delegate = prisma.user as unknown as { findUnique: (...a: unknown[]) => Promise<unknown> };
    const proprio = Object.prototype.hasOwnProperty.call(delegate, "findUnique");
    const original = delegate.findUnique;
    let leituras = 0;
    delegate.findUnique = (...a) => (++leituras <= falhas ? Promise.reject(new Error("SQLITE_BUSY: database is locked")) : original.apply(prisma.user, a));
    try {
      return { r: await fn(), leituras };
    } finally {
      if (proprio) delegate.findUnique = original;
      else delete (delegate as { findUnique?: unknown }).findUnique;
    }
  }

  it("erro na primeira leitura (SQLITE_BUSY): tenta de novo e a sessão continua", async () => {
    const t = await tokenDoAdmin();
    const { r, leituras } = await comFalhas(1, () => conferirSessao(t));
    expect(r).toMatchObject({ uid: t.uid, role: "ADMIN" });
    expect(leituras).toBe(2);
  });

  it("erro que continua na nova tentativa: falha fechado, sem sessão", async () => {
    const t = await tokenDoAdmin();
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { r, leituras } = await comFalhas(2, () => conferirSessao(t));
    erro.mockRestore();
    expect(r).toBeNull();
    expect(leituras).toBe(2);
    expect(typeof prisma.user.findUnique).toBe("function");
  });
});

describe("revisão F13: índice da limpeza do limite", () => {
  it("RateLimitHit tem índice só em at (a limpeza apaga por data, de qualquer chave)", async () => {
    const indices = await prisma.$queryRawUnsafe<{ name: string }[]>("PRAGMA index_list('RateLimitHit')");
    const colunas = await Promise.all(indices.map(async (i) => (await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA index_info('${i.name}')`)).map((c) => c.name)));
    expect(colunas).toContainEqual(["at"]);
  });
});

describe("revisão F9: cookie de dispositivo (OWASP) contra ataque contínuo na conta", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.rateLimitHit.deleteMany();
  });
  const admin = () => prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });

  it("5 min de falhas contínuas no e-mail do admin (4 por segundo): o admin com o cookie do aparelho entra todas as vezes", async () => {
    const a = await admin();
    const T0 = Date.now();
    const primeiro = await autenticar(a.email, "admin123", "desconhecido", new Date(T0));
    const cookie = primeiro!.dispositivo;
    let tentativas = 0;
    let entradas = 0;
    for (let ms = 250; ms <= 300_000; ms += 250) {
      await autenticar(a.email, `errada-${ms}`, "desconhecido", new Date(T0 + ms));
      if (ms % 10_000 === 0) {
        tentativas++;
        if (await autenticar(a.email, "admin123", "desconhecido", new Date(T0 + ms), cookie)) entradas++;
      }
    }
    expect(tentativas).toBe(30);
    expect(entradas).toBe(30);
    // Só falhas conferidas contam (uma por vaga), não os ~1.200 pedidos recusados.
    expect(await prisma.rateLimitHit.count({ where: { key: `login:email:${hashEmail(a.email)}` } })).toBeLessThan(20);
  }, 120_000);

  it("em paralelo com 30 tentativas do atacante, o admin com o cookie entra; de aparelho novo, pode esperar (decisão D14)", async () => {
    const a = await admin();
    const cookie = (await autenticar(a.email, "admin123", "desconhecido"))!.dispositivo;
    const t = new Date();
    for (let i = 0; i < 3; i++) await autenticar(a.email, "errada", "desconhecido", t); // vaga fechada por 1 s
    const ataque = Array.from({ length: 30 }, (_, i) => autenticar(a.email, `errada-${i}`, "desconhecido", t));
    const [comCookie, semCookie] = await Promise.all([autenticar(a.email, "admin123", "desconhecido", t, cookie), autenticar(a.email, "admin123", "desconhecido", t), ...ataque]);
    expect(comCookie).toMatchObject({ id: a.id });
    expect(semCookie).toBeNull();
  });

  it("10 falhas com o cookie invalidam aquele aparelho na janela; cookie de outro e-mail não vale", async () => {
    const a = await admin();
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const cookie = emitirDispositivo(a.email, a.sessionVersion);
    const t = new Date();
    for (let i = 0; i < 3; i++) await autenticar(a.email, "errada", "desconhecido", t); // vaga da conta fechada
    for (let i = 0; i < 10; i++) expect(await autenticar(a.email, "errada", "desconhecido", t, cookie)).toBeNull();
    expect(await autenticar(a.email, "admin123", "desconhecido", t, cookie)).toBeNull();
    expect(await autenticar(a.email, "admin123", "desconhecido", t, emitirDispositivo(leitura.email, leitura.sessionVersion))).toBeNull();
    expect(await autenticar(a.email, "admin123", "desconhecido", t, emitirDispositivo(a.email, a.sessionVersion))).toMatchObject({ id: a.id });
  });

  it("o login certo devolve um cookie novo, válido para aquele e-mail", async () => {
    const a = await admin();
    const r = await autenticar(a.email, "admin123", "desconhecido");
    expect(r?.dispositivo).toMatch(/^v1\./);
  });
});

describe("revisão F15: trocar a senha invalida os cookies de dispositivo antigos", () => {
  afterEach(() => prisma.rateLimitHit.deleteMany());
  const EMAIL = "aparelho-f15@revisao-a.example";

  it("depois de trocar a senha, o cookie antigo não tira mais o aparelho da vaga da conta; o do login novo tira", async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    const u = await prisma.user.create({ data: { name: "Aparelho F15", email: EMAIL, role: "FINANCEIRO", passwordHash: await bcrypt.hash("senha-f15-um", 10) } });
    const t = new Date();
    const antigo = (await autenticar(EMAIL, "senha-f15-um", "desconhecido", t))!.dispositivo;
    await trocarSenha(u.id, "senha-f15-um", "senha-f15-dois");
    for (let i = 0; i < 3; i++) await autenticar(EMAIL, "errada", "desconhecido", t); // vaga da conta fechada por 1 s
    expect(await autenticar(EMAIL, "senha-f15-dois", "desconhecido", t, antigo)).toBeNull();
    const novo = (await autenticar(EMAIL, "senha-f15-dois", "desconhecido", new Date(t.getTime() + 1_000)))!.dispositivo;
    expect(await autenticar(EMAIL, "senha-f15-dois", "desconhecido", new Date(t.getTime() + 1_000), novo)).toMatchObject({ id: u.id });
  });

  it("o admin mudar o papel (que também sobe a versão, como desativar e redefinir) invalida o cookie", async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    const u = await prisma.user.create({ data: { name: "Aparelho F15", email: EMAIL, role: "FINANCEIRO", passwordHash: await bcrypt.hash("senha-f15-um", 10) } });
    const cookie = emitirDispositivo(EMAIL, u.sessionVersion);
    const t = new Date();
    for (let i = 0; i < 3; i++) await autenticar(EMAIL, "errada", "desconhecido", t);
    await comoUsuario("ADMIN");
    expect((await alterarUsuario(undefined, form({ id: u.id, op: "papel", role: "LEITURA" })))?.ok).toBeTruthy();
    expect(await autenticar(EMAIL, "senha-f15-um", "desconhecido", t, cookie)).toBeNull();
  });
});

describe("revisão F14: esqueci a senha só grava a fila; a rotina de minuto faz o resto", () => {
  afterEach(async () => {
    await prisma.rateLimitHit.deleteMany();
    await prisma.pedidoRedefinicao.deleteMany();
  });

  /** Operações no banco feitas por `fn`, na ordem, por modelo (troca os métodos e devolve no fim). */
  async function operacoesDe(fn: () => Promise<unknown>) {
    const modelos = ["user", "userToken", "emailMessage", "pedidoRedefinicao", "rateLimitHit"] as const;
    const metodos = ["findUnique", "findFirst", "findMany", "count", "create", "update", "updateMany", "deleteMany", "upsert"];
    const feitas: string[] = [];
    const desfazer: (() => void)[] = [];
    for (const m of modelos) {
      const d = prisma[m] as unknown as Record<string, (...a: unknown[]) => unknown>;
      for (const op of metodos) {
        const proprio = Object.prototype.hasOwnProperty.call(d, op);
        const original = d[op];
        d[op] = (...a: unknown[]) => {
          feitas.push(`${m}.${op}`);
          return original.apply(d, a);
        };
        desfazer.push(() => (proprio ? (d[op] = original) : delete d[op]));
      }
    }
    try {
      await fn();
    } finally {
      desfazer.forEach((f) => f());
    }
    return feitas;
  }

  it("e-mail cadastrado e inexistente fazem as mesmas operações no banco dentro do pedido, sem ler usuário, token ou e-mail", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const cadastrado = await operacoesDe(() => pedirRedefinicao(leitura.email));
    const inexistente = await operacoesDe(() => pedirRedefinicao("ninguem-f14@revisao-a.example"));
    expect(cadastrado).toEqual(inexistente);
    expect(cadastrado.filter((o) => /^(user|userToken|emailMessage)\./.test(o))).toEqual([]);
    expect(cadastrado).toContain("pedidoRedefinicao.create");
    expect(await prisma.pedidoRedefinicao.count()).toBe(2);
  });

  it("a rotina cria token e e-mail só para conta ativa, e apaga a fila inteira", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const inativo = await prisma.user.create({ data: { name: "Inativo F14", email: "inativo-f14@revisao-a.example", role: "LEITURA", active: false, passwordHash: "x" } });
    const conta = (email: string) => Promise.all([prisma.userToken.count({ where: { email, kind: "RESET" } }), prisma.emailMessage.count({ where: { to: email } })]);
    const antes = await conta(leitura.email);
    for (const e of [leitura.email, inativo.email, "ninguem-f14@revisao-a.example"]) await pedirRedefinicao(e);
    expect(await conta(leitura.email)).toEqual(antes);
    expect(await processarPedidosRedefinicao()).toBe(3);
    expect(await conta(leitura.email)).toEqual([antes[0] + 1, antes[1] + 1]);
    expect(await conta(inativo.email)).toEqual([0, 0]);
    expect(await conta("ninguem-f14@revisao-a.example")).toEqual([0, 0]);
    expect(await prisma.pedidoRedefinicao.count()).toBe(0);
    expect(await processarPedidosRedefinicao()).toBe(0);
  });

  it("a ação responde igual e sem token nem e-mail para os dois; quem tem conta recebe depois da rotina", async () => {
    await comoUsuario(null);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const emails = () => prisma.emailMessage.count({ where: { to: leitura.email } });
    const e0 = await emails();
    const existe = await esqueciSenha(undefined, form({ email: leitura.email }));
    const naoExiste = await esqueciSenha(undefined, form({ email: "ninguem-f14@revisao-a.example" }));
    expect(existe).toEqual(naoExiste);
    expect(existe?.ok).toMatch(/até 1 minuto/);
    expect(await emails()).toBe(e0);
    await processarPedidosRedefinicao();
    expect(await emails()).toBe(e0 + 1);
  });

  it("a rotina usuarios:redefinicoes está na agenda e roda a cada minuto dentro do servidor", () => {
    expect(rotinas().map((r) => r.chave)).toContain("usuarios:redefinicoes");
    expect(ROTINAS_DE_MINUTO.map((r) => r.chave)).toEqual(["usuarios:redefinicoes"]);
  });
});

describe("revisão F16: e-mail grande ou inválido não vira chave nem fila", () => {
  afterEach(async () => {
    await prisma.rateLimitHit.deleteMany();
    await prisma.pedidoRedefinicao.deleteMany();
  });
  const GRANDE = `${"a".repeat(500_000)}@x.example`;

  it("esqueci a senha: e-mail com mais de 254 caracteres ou inválido não grava nada (o serviço responde ok; a ação recusa acima de 254 com o limite da frente F)", async () => {
    await prisma.rateLimitHit.deleteMany();
    for (const e of [GRANDE, `${"b".repeat(250)}@x.co`, "não é e-mail"]) expect(await pedirRedefinicao(e, "198.51.100.9")).toBe("ok");
    await comoUsuario(null);
    // Na ação, a conferência de tamanho da frente F (R39) responde com o limite acima de 254; e-mail inválido até 254 continua respondendo ok.
    expect(await esqueciSenha(undefined, form({ email: GRANDE }))).toEqual({ error: "E-mail: no máximo 254 caracteres." });
    expect(await esqueciSenha(undefined, form({ email: "não é e-mail" }))).toEqual(
      await esqueciSenha(undefined, form({ email: "ninguem-f16@revisao-a.example" })),
    );
    expect(await prisma.rateLimitHit.count({ where: { key: { not: { contains: hashEmail("ninguem-f16@revisao-a.example") } } } })).toBe(0);
    expect(await prisma.pedidoRedefinicao.count()).toBe(1);
  });

  it("login: e-mail com mais de 254 caracteres é recusado sem gravar nada", async () => {
    await prisma.rateLimitHit.deleteMany();
    expect(await autenticar(GRANDE, "qualquer", "198.51.100.9")).toBeNull();
    expect(await autenticar("não é e-mail", "qualquer", "desconhecido")).toBeNull();
    expect(await prisma.rateLimitHit.count()).toBe(0);
  });

  it("chaves de limite e linha da fila guardam o sha256 do e-mail normalizado (tamanho fixo, sem o e-mail)", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    await pedirRedefinicao(` ${leitura.email.toUpperCase()} `);
    await autenticar(leitura.email, "errada", "desconhecido");
    const chaves = (await prisma.rateLimitHit.findMany()).map((h) => h.key);
    expect(chaves).toEqual(expect.arrayContaining([`reset:email:${hashEmail(leitura.email)}`, `login:email:${hashEmail(leitura.email)}`]));
    expect(chaves.filter((k) => k.includes("@"))).toEqual([]);
    expect((await prisma.pedidoRedefinicao.findFirstOrThrow()).emailHash).toBe(hashEmail(leitura.email));
    await processarPedidosRedefinicao();
    expect(await prisma.userToken.count({ where: { email: leitura.email, kind: "RESET", createdAt: { gte: new Date(Date.now() - 60_000) } } })).toBeGreaterThan(0);
  });
});

describe("revisão F17: rotina da fila sem APP_URL em produção", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await prisma.pedidoRedefinicao.deleteMany();
  });

  it("apaga os pedidos sem conta ativa e os de mais de 1 h; os de conta ativa esperam, com ERRO visível \"configure APP_URL\"", async () => {
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const inativo = await prisma.user.create({ data: { name: "Inativo F17", email: "inativo-f17@revisao-a.example", role: "LEITURA", active: false, passwordHash: "x" } });
    const agora = new Date();
    const ha = (ms: number) => new Date(agora.getTime() - ms);
    await prisma.pedidoRedefinicao.createMany({
      data: [
        { emailHash: hashEmail(leitura.email), createdAt: ha(5 * 60_000) },
        { emailHash: hashEmail(leitura.email), createdAt: ha(2 * 60 * 60_000) }, // mais de 1 h: sai
        { emailHash: hashEmail(inativo.email), createdAt: ha(60_000) },
        { emailHash: hashEmail("ninguem-f17@revisao-a.example"), createdAt: ha(60_000) },
      ],
    });
    const tokens = () => prisma.userToken.count({ where: { email: leitura.email, kind: "RESET" } });
    const t0 = await tokens();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("AUTH_URL", "");
    const [r] = await rodarVencidas(agora, [rotinaPedidosRedefinicao]);
    expect(r).toMatchObject({ chave: "usuarios:redefinicoes", status: "ERRO" });
    expect(r.mensagem).toMatch(/configure APP_URL/i);
    expect((await prisma.pedidoRedefinicao.findMany()).map((p) => p.emailHash)).toEqual([hashEmail(leitura.email)]);
    expect(await tokens()).toBe(t0);
    // Com o endereço configurado, o pedido que esperou sai.
    vi.unstubAllEnvs();
    expect(await processarPedidosRedefinicao(agora)).toBe(1);
    expect(await tokens()).toBe(t0 + 1);
    expect(await prisma.pedidoRedefinicao.count()).toBe(0);
  });
});

describe("revisão F18: SQLite em WAL", () => {
  it("ativarWal põe o banco em WAL (leitura não espera a escrita da rotina de minuto)", async () => {
    expect(await ativarWal()).toBe("wal");
    const [r] = await prisma.$queryRawUnsafe<{ journal_mode: string }[]>("PRAGMA journal_mode");
    expect(r.journal_mode).toBe("wal");
  });
});

describe("revisão F16 (achado próprio na sonda do F18): pedido além do limite não grava tentativa", () => {
  afterEach(async () => {
    await prisma.rateLimitHit.deleteMany();
    await prisma.pedidoRedefinicao.deleteMany();
  });

  it("50 pedidos do mesmo e-mail, 30 do mesmo IP e 30 logins do mesmo IP deixam no máximo o limite de linhas por chave", async () => {
    for (let i = 0; i < 50; i++) await pedirRedefinicao("limite-f16@revisao-a.example");
    expect(await prisma.rateLimitHit.count({ where: { key: `reset:email:${hashEmail("limite-f16@revisao-a.example")}` } })).toBeLessThanOrEqual(5);
    for (let i = 0; i < 30; i++) await pedirRedefinicao(`l${i}@revisao-a.example`, "198.51.100.33");
    expect(await prisma.rateLimitHit.count({ where: { key: "reset:ip:198.51.100.33" } })).toBeLessThanOrEqual(20);
    for (let i = 0; i < 30; i++) await autenticar(`m${i}@revisao-a.example`, "errada", "198.51.100.34");
    expect(await prisma.rateLimitHit.count({ where: { key: "login:ip:198.51.100.34" } })).toBeLessThanOrEqual(10);
    expect(await ipBloqueado("198.51.100.34")).toBe(true);
  });
});

describe("sugestão da 5ª revisão: retenção das tentativas de redefinição = janela do limite", () => {
  afterEach(() => prisma.rateLimitHit.deleteMany());

  it("a rotina de minuto apaga reset:* com mais de 1 h (de qualquer e-mail, com ou sem conta) e mantém as da janela", async () => {
    const agora = new Date();
    const ha = (min: number) => new Date(agora.getTime() - min * 60_000);
    await prisma.rateLimitHit.createMany({
      data: [
        { key: `reset:email:${hashEmail("aleatorio-1@revisao-a.example")}`, at: ha(61) },
        { key: `reset:email:${hashEmail("admin@aurora.example")}`, at: ha(61) },
        { key: "reset:ip:198.51.100.40", at: ha(61) },
        { key: `reset:email:${hashEmail("aleatorio-2@revisao-a.example")}`, at: ha(30) },
        { key: "login:ip:198.51.100.41", at: ha(61) },
      ],
    });
    await processarPedidosRedefinicao(agora);
    const chaves = (await prisma.rateLimitHit.findMany()).map((h) => h.key).sort();
    expect(chaves).toEqual(["login:ip:198.51.100.41", `reset:email:${hashEmail("aleatorio-2@revisao-a.example")}`].sort());
  });
});

describe("revisão J1 (5ª revisão): avisoDeLogin valida e-mail e cookie antes de consultar o banco", () => {
  it("e-mail com mais de 254 caracteres ou inválido e pedido sem cookie não consultam prisma.user.findUnique", async () => {
    const delegate = prisma.user as unknown as { findUnique: (...a: unknown[]) => Promise<unknown> };
    const proprio = Object.prototype.hasOwnProperty.call(delegate, "findUnique");
    const original = delegate.findUnique;
    let leituras = 0;
    delegate.findUnique = (...a) => {
      leituras++;
      return original.apply(prisma.user, a);
    };
    try {
      expect(await avisoDeLogin(`${"a".repeat(500_000)}@x.example`, "198.51.100.50", new Date(), "v1.x.y.z.w")).toBeNull();
      expect(await avisoDeLogin("não é e-mail", "198.51.100.50", new Date(), "v1.x.y.z.w")).toBeNull();
      expect(await avisoDeLogin("admin@aurora.example", "198.51.100.50", new Date(), undefined)).toBeNull();
      expect(leituras).toBe(0);
    } finally {
      if (proprio) delegate.findUnique = original;
      else delete (delegate as { findUnique?: unknown }).findUnique;
    }
  });
});

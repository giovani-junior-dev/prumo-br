// Spec 14, R39: texto acima do limite é recusado com mensagem que diz o limite (actions, formulários
// públicos e API v1); senha acima de 72 bytes é recusada, não cortada, no cadastro, troca e redefinição.
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { conferirSenha, gerarHash } from "@/lib/hash-senha";
import { LIMITES } from "@/lib/limites";
import { novoToken, validade } from "@/lib/tokens";
import { salvarContato, salvarItem } from "@/app/acoes/cadastros";
import { alterarUsuario, salvarEmpresa, criarUsuario } from "@/app/acoes/config";
import { SENHA_MINIMA } from "@/lib/senha";
import { aceitarConvite, convidarUsuario, esqueciSenha, redefinirSenha, trocarSenha } from "@/app/acoes/usuarios";
import { entrar } from "@/app/acoes/auth";
import { criarTarefa } from "@/app/acoes/tarefas";
import { criarTokenApi } from "@/app/acoes/configuracoes";
import { salvarVisao } from "@/app/acoes/listas";
import { saveDocument } from "@/lib/servicos/documentos";
import { salvarNotaRelatorio } from "@/app/acoes/relatorios";
import { salvarCobrancaAcao } from "@/app/acoes/boletos";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

// acoes/auth importa AuthError de next-auth, que não carrega fora do Next; signIn já é simulado em sessao.ts.
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));

const a = (n: number) => "a".repeat(n);
const senhaDeBytes = (n: number) => "aB3$xZ9!mQ5&kL2#pW8@vU4^nR7*".repeat(4).slice(0, n - 2) + "é"; // "é" ocupa 2 bytes; caracteres distintos (regras de senha fraca)

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: "@limites.exemplo" } } });
  await prisma.$disconnect();
});

describe("R39 actions recusam texto acima do limite", () => {
  it("F8: documento com mais de 500 linhas é recusado pelo serviço", async () => {
    await comoUsuario("FINANCEIRO");
    const contato = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const linhas = Array(LIMITES.linhasDocumento + 1).fill({ description: "Item", quantity: 1, unitPrice: 100 });
    await expect(saveDocument({ type: "INVOICE", contactId: contato.id, issueDate: new Date(), dueDate: null, taxMode: "NONE", lines: linhas } as never, "draft", "teste")).rejects.toThrow(
      `Linhas: no máximo ${LIMITES.linhasDocumento} por documento.`,
    );
  });

  it("contato: nome do zod e campos lidos direto do formulário (telefone, endereço)", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarContato(undefined, form({ name: a(LIMITES.nome + 1), isCustomer: "on" })))?.error).toBe(`Nome: no máximo ${LIMITES.nome} caracteres.`);
    expect((await salvarContato(undefined, form({ name: "Contato Limite", phone: "9".repeat(LIMITES.telefone + 1), isCustomer: "on" })))?.error).toBe(`Telefone: no máximo ${LIMITES.telefone} caracteres.`);
    expect((await salvarContato(undefined, form({ name: "Contato Limite", billingStreet: a(LIMITES.endereco + 1), isCustomer: "on" })))?.error).toBe(`Endereço de cobrança: no máximo ${LIMITES.endereco} caracteres.`);
    expect(await prisma.contact.count({ where: { name: { in: ["Contato Limite", a(LIMITES.nome + 1)] } } })).toBe(0);
    // no limite exato, passa
    expect(await destinoDoRedirect(salvarContato(undefined, form({ name: a(LIMITES.nome), phone: "9".repeat(LIMITES.telefone), isCustomer: "on" })))).toMatch(/^\/contatos/);
  });

  it("item: descrição acima do limite", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await salvarItem(undefined, form({ code: "LIM-1", name: "Item limite", description: a(LIMITES.descricao + 1) })))?.error).toBe(`Descrição: no máximo ${LIMITES.descricao} caracteres.`);
  });

  it("linha de documento com descrição acima do limite é recusada pelo serviço", async () => {
    await comoUsuario("FINANCEIRO");
    const contato = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    await expect(
      saveDocument({ type: "INVOICE", contactId: contato.id, issueDate: new Date(), dueDate: null, taxMode: "NONE", lines: [{ description: a(LIMITES.descricao + 1), quantity: 1, unitPrice: 100 }] } as never, "draft", "teste"),
    ).rejects.toThrow(`Descrição da linha: no máximo ${LIMITES.descricao} caracteres.`);
  });

  it("actions sem acao(): empresa (ADMIN) e tarefa", async () => {
    await comoUsuario("ADMIN");
    const c = await prisma.company.findFirstOrThrow();
    expect((await salvarEmpresa(undefined, form({ name: c.name, legalName: c.legalName, cnpj: c.cnpj, email: c.email, address: a(LIMITES.endereco + 1) })))?.error).toBe(
      `Endereço: no máximo ${LIMITES.endereco} caracteres.`,
    );
    expect((await criarTarefa(undefined, form({ title: a(LIMITES.assunto + 1) })))?.error).toBe(`Título: no máximo ${LIMITES.assunto} caracteres.`);
  });
});

describe("R39 texto longo é recusado, não cortado em silêncio", () => {
  it("nota do relatório acima de 2000 e instruções do boleto acima de 400", async () => {
    await comoUsuario("ADMIN");
    expect((await salvarNotaRelatorio(undefined, form({ slug: "dre", periodo: "padrao", texto: a(LIMITES.notaRelatorio + 1) })))?.error).toBe(`Nota: no máximo ${LIMITES.notaRelatorio} caracteres.`);
    expect(await prisma.reportNote.count({ where: { text: { startsWith: a(LIMITES.notaRelatorio) } } })).toBe(0); // nada gravado, nem cortado
    expect((await salvarCobrancaAcao(undefined, form({ instrucoes: a(LIMITES.instrucoesBoleto + 1) })))?.error).toBe(`Instruções: no máximo ${LIMITES.instrucoesBoleto} caracteres.`);
  });
});

describe("F3 filtros da visão salva", () => {
  it("a query string inteira da lista cabe; acima do limite próprio é recusada com o rótulo certo", async () => {
    await comoUsuario("FINANCEIRO");
    const qs = new URLSearchParams({ aba: "vencidas", q: "Clínica Odontológica São José", de: "2026-01-01", ate: "2026-12-31", contato: "clx0a1b2c3d4e5f6g7h8i9j0k", status: "AUTHORISED", ordem: "vencimento", dir: "asc", cidade: "São José dos Campos" }).toString();
    expect(qs.length).toBeGreaterThan(LIMITES.busca);
    expect((await salvarVisao(undefined, form({ lista: "documentos:INVOICE", nome: "Vencidas SJC", query: qs })))?.error).toBeUndefined();
    expect((await salvarVisao(undefined, form({ lista: "documentos:INVOICE", nome: "Longa", query: `q=${a(LIMITES.queryVisao)}` })))?.error).toBe(`Filtros da visão: no máximo ${LIMITES.queryVisao} caracteres.`);
  });
});

describe("R39 formulários públicos", () => {
  it("entrar e esqueci a senha recusam texto gigante antes de qualquer trabalho", async () => {
    await comoUsuario(null);
    expect((await entrar(undefined, form({ email: "x@limites.exemplo", password: a(LIMITES.senhaLogin + 1) })))?.error).toBe(`Senha: no máximo ${LIMITES.senhaLogin} caracteres.`);
    expect((await esqueciSenha(undefined, form({ email: `${a(LIMITES.email)}@x.com` })))?.error).toBe(`E-mail: no máximo ${LIMITES.email} caracteres.`);
  });
});

describe("R39 senha acima de 72 bytes é recusada (não cortada)", () => {
  const BYTES_73 = senhaDeBytes(73);
  const BYTES_72 = senhaDeBytes(72);

  it("a senha de 73 bytes tem menos de 73 caracteres (acento conta 2 bytes)", () => {
    expect(new TextEncoder().encode(BYTES_73).length).toBe(73);
    expect(BYTES_73.length).toBe(72);
  });

  it("convite: 73 bytes recusada; 72 bytes aceita e o login confere a senha inteira", async () => {
    await comoUsuario("ADMIN");
    const r = await convidarUsuario(undefined, form({ name: "Lia Limite", email: "lia@limites.exemplo", role: "LEITURA" }));
    const token = r!.link!.split("/").pop()!;
    expect((await aceitarConvite(undefined, form({ token, password: BYTES_73, confirm: BYTES_73 })))?.error).toMatch(/no máximo 72 bytes/);
    expect(await prisma.user.findUnique({ where: { email: "lia@limites.exemplo" } })).toBeNull();
    expect(await destinoDoRedirect(aceitarConvite(undefined, form({ token, password: BYTES_72, confirm: BYTES_72 })))).toMatch(/^\/login/);
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "lia@limites.exemplo" } });
    expect(await conferirSenha(BYTES_72, u.passwordHash)).toBe(true);
  });

  it("redefinição pelo link: 73 bytes recusada e o token continua valendo", async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "lia@limites.exemplo" } });
    const { token, hash } = novoToken();
    await prisma.userToken.create({ data: { kind: "RESET", email: u.email, name: u.name, role: u.role, userId: u.id, tokenHash: hash, expiresAt: validade("RESET") } });
    expect((await redefinirSenha(undefined, form({ token, password: BYTES_73, confirm: BYTES_73 })))?.error).toMatch(/no máximo 72 bytes/);
    expect((await prisma.userToken.findUniqueOrThrow({ where: { tokenHash: hash } })).usedAt).toBeNull();
  });

  it("troca da própria senha e cadastro pelo admin: 73 bytes recusada", async () => {
    // A senha do FINANCEIRO pode ter sido trocada por outro arquivo de teste: garante a atual aqui.
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    await prisma.user.update({ where: { id: fin.id }, data: { passwordHash: await gerarHash("financeiro123") } });
    await comoUsuario("FINANCEIRO");
    expect((await trocarSenha(undefined, form({ current: "financeiro123", password: BYTES_73, confirm: BYTES_73 })))?.error).toMatch(/no máximo 72 bytes/);
    await comoUsuario("ADMIN");
    expect((await criarUsuario(undefined, form({ name: "Rui Limite", email: "rui@limites.exemplo", password: BYTES_73, role: "LEITURA" })))?.error).toMatch(/no máximo 72 bytes/);
    expect(await prisma.user.findUnique({ where: { email: "rui@limites.exemplo" } })).toBeNull();
  });

  it("cadastro e troca pelo admin seguem a senha mínima do projeto (SENHA_MINIMA)", async () => {
    await comoUsuario("ADMIN");
    const curta = a(SENHA_MINIMA - 1);
    expect((await criarUsuario(undefined, form({ name: "Rui Limite", email: "rui@limites.exemplo", password: curta, role: "LEITURA" })))?.error).toBe(`A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    expect((await alterarUsuario(undefined, form({ id: leitura.id, op: "senha", password: curta })))?.error).toBe(`A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);
  });
});

describe("R39 API v1", () => {
  const chamar = async (token: string, recurso: string, corpo: unknown) => {
    const { POST } = await import("@/app/api/v1/[recurso]/route");
    const req = new Request(`http://x/api/v1/${recurso}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    return POST(req, { params: Promise.resolve({ recurso }) });
  };

  it("contato e fatura com texto acima do limite voltam 400 com o limite na mensagem", async () => {
    await comoUsuario("ADMIN");
    const token = (await criarTokenApi(undefined, form({ name: "Limites", scope: "WRITE" })))!.link!;
    const r1 = await chamar(token, "contatos", { name: a(LIMITES.nome + 1) });
    expect(r1.status).toBe(400);
    expect((await r1.json()).erro).toBe(`Nome: no máximo ${LIMITES.nome} caracteres.`);
    const r2 = await chamar(token, "contatos", { name: "API Limite", phone: "9".repeat(LIMITES.telefone + 1) });
    expect(r2.status).toBe(400);
    expect((await r2.json()).erro).toBe(`Telefone: no máximo ${LIMITES.telefone} caracteres.`);
    const contato = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const r3 = await chamar(token, "faturas", { contactId: contato.id, issueDate: "2026-11-16", reference: a(LIMITES.referencia + 1) });
    expect(r3.status).toBe(400);
    expect((await r3.json()).erro).toBe(`Referência: no máximo ${LIMITES.referencia} caracteres.`);
  });

  it("F8: corpo acima do teto volta 413 antes do JSON.parse; fatura com mais de 500 linhas volta 400", async () => {
    await comoUsuario("ADMIN");
    const token = (await criarTokenApi(undefined, form({ name: "Limites F8", scope: "WRITE" })))!.link!;
    const r1 = await chamar(token, "contatos", { name: "Ana", extra: a(LIMITES.corpoApi) });
    expect(r1.status).toBe(413);
    expect((await r1.json()).erro).toBe(`Corpo da requisição: no máximo ${LIMITES.corpoApi} bytes.`);
    const contato = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const linha = { description: "Item", quantity: 1, unitPrice: 100 };
    const r2 = await chamar(token, "faturas", { contactId: contato.id, issueDate: "2026-11-16", lines: Array(LIMITES.linhasDocumento + 1).fill(linha) });
    expect(r2.status).toBe(400);
    expect((await r2.json()).erro).toBe(`Linhas: no máximo ${LIMITES.linhasDocumento} por documento.`);
  });
});

describe("S1 envio de anexo com teto antes de ler o corpo", () => {
  /** Corpo em pedaços de 64 KB que só são puxados quando alguém lê; conta quanto foi lido. */
  const corpo = (total: number, headers: Record<string, string>) => {
    const pedaco = new Uint8Array(64 * 1024).fill(97);
    const lido = { bytes: 0 };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (lido.bytes >= total) return c.close();
          lido.bytes += pedaco.byteLength;
          c.enqueue(pedaco);
        },
      },
      { highWaterMark: 0 },
    );
    return { req: new Request("http://x/api/anexos", { method: "POST", body, headers: { "content-type": "multipart/form-data; boundary=x", ...headers }, duplex: "half" } as RequestInit), lido };
  };

  it("Content-Length acima do limite do anexo mais a folga do multipart: 413 sem ler o corpo", async () => {
    await comoUsuario("ADMIN");
    const { POST } = await import("@/app/api/anexos/route");
    const { req, lido } = corpo(30 * 1024 * 1024, { "content-length": String(20 * 1024 * 1024) });
    const r = await POST(req);
    expect(r.status).toBe(413);
    expect(await r.text()).toBe("Arquivo maior que 10 MB.");
    expect(lido.bytes).toBe(0);
  });

  it("sem Content-Length: a leitura para logo depois de passar do teto", async () => {
    await comoUsuario("ADMIN");
    const { POST } = await import("@/app/api/anexos/route");
    const { req, lido } = corpo(30 * 1024 * 1024, {});
    const r = await POST(req);
    expect(r.status).toBe(413);
    expect(lido.bytes).toBeLessThan(11 * 1024 * 1024);
  });
});

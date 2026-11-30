// Spec configuracao-servidor: CLI usuario:redefinir (A7) e usuários de demonstração (A8).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { redefinirSenha } from "@/lib/servicos/usuarios";
import { usuariosDemoAtivos } from "@/lib/servicos/demo";
import { main } from "../../scripts/redefinir-usuario";
import { conferirSenha } from "@/lib/hash-senha";

// O endereço vem de @/lib/servicos/servidor (dev-1): mockado aqui, o script e o serviço
// recebem o mesmo módulo (o caminho relativo do script resolve para o mesmo arquivo).
const endereco = vi.hoisted(() => ({ aviso: false }));

vi.mock("@/lib/servicos/servidor", () => ({
  estadoEndereco: async () => ({ url: "http://localhost:3000", origem: "env", aviso: endereco.aviso }),
  enderecoDoSistema: async () => "http://localhost:3000",
}));

let log: string[] = [];
let erros: string[] = [];

beforeEach(() => {
  endereco.aviso = false;
  log = [];
  erros = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => log.push(a.map(String).join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => erros.push(a.map(String).join(" ")));
});

afterAll(async () => {
  vi.restoreAllMocks();
  await prisma.$disconnect();
});

describe("A7: npm run usuario:redefinir", () => {
  it("imprime um link /senha/<token> que troca a senha na tela", async () => {
    await main(["admin@aurora.example"]);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^http:\/\/localhost:3000\/senha\/[A-Za-z0-9_-]{43}$/);
    const token = log[0].split("/").pop()!;
    const t = await prisma.userToken.findFirstOrThrow({ where: { kind: "RESET", email: "admin@aurora.example" }, orderBy: { createdAt: "desc" } });
    expect(t.tokenHash).toBeTruthy();
    expect(t.usedAt).toBeNull();
    const hashOriginal = (await prisma.user.findUniqueOrThrow({ where: { email: "admin@aurora.example" } })).passwordHash;
    await redefinirSenha(token, "NovaSenhaForte123");
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@aurora.example" } });
    expect(await conferirSenha("NovaSenhaForte123", admin.passwordHash)).toBe(true);
    // Devolve a senha do seed: os outros arquivos de teste contam com ela.
    await prisma.user.update({ where: { id: admin.id }, data: { passwordHash: hashOriginal, sessionVersion: { increment: 1 } } });
    expect(erros).toEqual([]);
  });

  it("com o endereço sem confirmação, imprime o aviso T4 no stderr e o link mesmo assim", async () => {
    endereco.aviso = true;
    await main(["admin@aurora.example"]);
    expect(log[0]).toContain("/senha/");
    expect(erros).toEqual(["O endereço do sistema não foi confirmado: o link pode não abrir de fora desta máquina. Confirme em Configurações › Servidor."]);
  });

  it("e-mail sem usuário ativo falha com a mensagem do contrato", async () => {
    await expect(main(["ninguem@exemplo.com"])).rejects.toThrow("Usuário ativo não encontrado.");
  });

  it("sem argumento falha com o uso", async () => {
    await expect(main([])).rejects.toThrow("Uso: npm run usuario:redefinir -- <email>");
  });
});

describe("A8: usuários de demonstração", () => {
  it("conta os @aurora.example ativos com demo = false e zera com demo = true", async () => {
    const empresa = await prisma.company.findFirstOrThrow();
    const ativos = await prisma.user.count({ where: { active: true, email: { endsWith: "@aurora.example" } } });
    expect(ativos).toBeGreaterThan(0);
    await prisma.company.update({ where: { id: empresa.id }, data: { demo: false } });
    expect(await usuariosDemoAtivos()).toBe(ativos);
    await prisma.company.update({ where: { id: empresa.id }, data: { demo: true } });
    expect(await usuariosDemoAtivos()).toBe(0);
  });

  it("não conta usuário de demo inativo", async () => {
    const empresa = await prisma.company.findFirstOrThrow();
    await prisma.company.update({ where: { id: empresa.id }, data: { demo: false } });
    const leitura = await prisma.user.findFirstOrThrow({ where: { email: "leitura@aurora.example" } });
    const antes = await usuariosDemoAtivos();
    await prisma.user.update({ where: { id: leitura.id }, data: { active: false } });
    expect(await usuariosDemoAtivos()).toBe(antes - 1);
    await prisma.user.update({ where: { id: leitura.id }, data: { active: true } });
    await prisma.company.update({ where: { id: empresa.id }, data: { demo: true } });
  });
});

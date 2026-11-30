// Spec 14, revisão F2: o script de linha de comando segue as mesmas regras de nome, e-mail e senha do sistema.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

vi.mock("@/lib/hash-senha", () => ({
  gerarHash: vi.fn(async (senha: string) => `$argon2id$v=19$m=19456,t=2,p=1$${senha}`),
  conferirSenha: vi.fn(async () => true),
  precisaRehash: vi.fn(() => false),
  exigirSenhaForte: vi.fn(async () => {}),
  SenhaOcupada: class SenhaOcupada extends Error {},
}));

vi.mock("../src/lib/hash-senha", () => ({
  gerarHash: vi.fn(async (senha: string) => `$argon2id$v=19$m=19456,t=2,p=1$${senha}`),
  conferirSenha: vi.fn(async () => true),
  precisaRehash: vi.fn(() => false),
  exigirSenhaForte: vi.fn(async () => {}),
  SenhaOcupada: class SenhaOcupada extends Error {},
}));

import { dadosDoUsuario, montarSenha } from "../scripts/criar-usuario";
import { LIMITES } from "@/lib/limites";
import { SENHA_MINIMA } from "@/lib/senha";

afterEach(() => {
  vi.restoreAllMocks();
});

const erro = (args: string[]) => {
  try {
    dadosDoUsuario(args);
  } catch (e) {
    return e instanceof ZodError ? e.issues.map((i) => i.message).join(" · ") : (e as Error).message;
  }
  return null;
};

describe("F2 scripts/criar-usuario.ts", () => {
  it("senha acima de 72 bytes e abaixo da mínima do projeto são recusadas", () => {
    expect(erro(["Ana", "ana@x.com", `${"a".repeat(71)}é`])).toMatch(/no máximo 72 bytes/);
    expect(erro(["Ana", "ana@x.com", "a".repeat(SENHA_MINIMA - 1)])).toBe(`A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);
  });

  it("nome e e-mail acima do limite são recusados com o limite", () => {
    expect(erro(["a".repeat(LIMITES.nome + 1), "ana@x.com", "senha-forte-123"])).toBe(`Nome: no máximo ${LIMITES.nome} caracteres.`);
    expect(erro(["Ana", `${"a".repeat(LIMITES.email)}@x.com`, "senha-forte-123"])).toMatch(`E-mail: no máximo ${LIMITES.email} caracteres.`);
  });

  it("dados válidos: e-mail em minúsculas e papel padrão ADMIN", () => {
    expect(dadosDoUsuario(["Ana Lima", "Ana@X.com", "senha-forte-123"])).toEqual({ name: "Ana Lima", email: "ana@x.com", password: "senha-forte-123", role: "ADMIN" });
    expect(erro(["Ana", "ana@x.com", "senha-forte-123", "DONO"])).toMatch(/Papel/);
  });

  it("forma antiga, com senha na linha de comando, imprime o aviso e mantém o papel", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(dadosDoUsuario(["Ana Lima", "ana@x.com", "senha-forte-123", "LEITURA"])).toEqual({ name: "Ana Lima", email: "ana@x.com", password: "senha-forte-123", role: "LEITURA" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Aviso: senha na linha de comando fica no histórico do terminal."));
  });

  it("forma nova: senha vem do stdin, papel opcional (padrão ADMIN) e sem aviso", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(dadosDoUsuario(["Ana Lima", "Ana@X.com"], "senha-forte-123")).toEqual({ name: "Ana Lima", email: "ana@x.com", password: "senha-forte-123", role: "ADMIN" });
    expect(dadosDoUsuario(["Ana Lima", "ana@x.com", "FINANCEIRO"], "senha-forte-123")).toEqual({ name: "Ana Lima", email: "ana@x.com", password: "senha-forte-123", role: "FINANCEIRO" });
    expect(log).not.toHaveBeenCalled();
  });

  it("sem senha do stdin e sem senha nos argumentos, erro de uso", () => {
    expect(erro(["Ana", "ana@x.com"])).toMatch(/Uso:/);
  });

  it("montarSenha junta os bytes até Enter, tratando Backspace e Ctrl+C (spec 14, item 16)", () => {
    const bytes = (s: string) => Buffer.from(s, "utf8");
    expect(montarSenha(bytes("senha123\r"))).toBe("senha123");
    expect(montarSenha(bytes("senha123\n"))).toBe("senha123");
    expect(montarSenha(bytes("senhax\x7f123\r"))).toBe("senha123");
    expect(montarSenha(bytes("abc\x08\x08d\r"))).toBe("ad");
    expect(montarSenha(bytes("fei\r"))).toBe("fei");
    expect(montarSenha(bytes("feiã\r"))).toBe("feiã");
    expect(() => montarSenha(bytes("senha\x03"))).toThrow(/Cancelado/);
  });
});

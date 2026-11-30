// Spec: seguranca-acesso — regras de senha fraca (forca-senha.ts), na ordem em que são conferidas.
import { describe, expect, it } from "vitest";
import { senhaFraca } from "@/lib/forca-senha";

const CTX = { email: "joao.silva@empresa.com", empresa: "Aurora Contabilidade" };

describe("regra 1: poucos caracteres distintos", () => {
  it("menos de 5 distintos recusa", () => {
    expect(senhaFraca("abab1abab1")).toBe("A senha repete poucos caracteres. Use pelo menos 5 caracteres diferentes.");
    expect(senhaFraca("aabbcc1a")).toBe("A senha repete poucos caracteres. Use pelo menos 5 caracteres diferentes.");
    expect(senhaFraca("AaAaAaAaAa!")).toBe("A senha repete poucos caracteres. Use pelo menos 5 caracteres diferentes.");
  });
});

describe("regra 2: sequência do teclado", () => {
  it("trecho do alfabeto, dos dígitos ou do qwerty, nos dois sentidos", () => {
    expect(senhaFraca("1234567890")).toBe("A senha é uma sequência do teclado. Escolha outra.");
    expect(senhaFraca("0987654321")).toBe("A senha é uma sequência do teclado. Escolha outra.");
    expect(senhaFraca("abcdefghijk")).toBe("A senha é uma sequência do teclado. Escolha outra.");
    expect(senhaFraca("MNBVCXZLKJ")).toBe("A senha é uma sequência do teclado. Escolha outra.");
    expect(senhaFraca("qwertzuiop0")).toBeNull(); // não é trecho contínuo
  });
});

describe("regra 3: senha muito comum", () => {
  it("senhas da lista comum", () => {
    expect(senhaFraca("1q2w3e4r5t")).toBe("Essa senha é muito comum. Escolha outra.");
    expect(senhaFraca("SENHA12345")).toBe("Essa senha é muito comum. Escolha outra.");
  });

  it("palavra comum com dígitos e símbolos no fim", () => {
    expect(senhaFraca("Brasil2024!!")).toBe("Essa senha é muito comum. Escolha outra.");
    expect(senhaFraca("senha#2024_")).toBe("Essa senha é muito comum. Escolha outra.");
    expect(senhaFraca("Admin1234")).toBe("Essa senha é muito comum. Escolha outra."); // sobra "admin"
    expect(senhaFraca("abcd1!")).toBe("Essa senha é muito comum. Escolha outra."); // sobra "abcd"
    expect(senhaFraca("flamengo@2024")).toBe("Essa senha é muito comum. Escolha outra.");
  });

  it("palavra grande não comum com final numérico passa", () => {
    expect(senhaFraca("tangerina2024")).toBeNull();
    expect(senhaFraca("jX9#kQ2$mL5")).toBeNull();
  });
});

describe("regra 4 (com ctx): e-mail e empresa", () => {
  it("contém o e-mail (parte local de 4+)", () => {
    expect(senhaFraca("joao.silva9#kQ2", CTX)).toBe("A senha não pode conter o seu e-mail nem o nome da empresa.");
  });

  it("contém o nome da empresa (sem espaços, 4+)", () => {
    expect(senhaFraca("auroracontabilidade9#kQ", CTX)).toBe("A senha não pode conter o seu e-mail nem o nome da empresa.");
  });

  it("parte local com menos de 4 não conta", () => {
    expect(senhaFraca("ab9#kQ2$mL5z", { email: "ab@empresa.com" })).toBeNull();
  });

  it("sem ctx, a regra 4 não vale", () => {
    expect(senhaFraca("joao2024abcd")).toBeNull();
  });
});

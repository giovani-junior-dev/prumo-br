// Spec 14, R38: tabela única de limites, helpers zod e a conferência do FormData das actions.
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { z } from "zod";
import { bytesUtf8, conferirLimites, LIMITES, lim, limiteDoCampo, senha } from "@/lib/limites";
import { SENHA_MINIMA } from "@/lib/senha";

const fd = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};
const erroDe = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ZodError ? e.issues.map((i) => i.message).join(" · ") : (e as Error).message;
  }
  return null;
};

describe("R38 tabela de limites", () => {
  it("valores dos padrões e dos layouts que consomem o dado", () => {
    expect(LIMITES).toMatchObject({
      email: 254, // RFC 5321
      url: 2048,
      senha: 72, // bytes que o bcrypt usa
      chavePix: 77, // e-mail do DICT
      pixNome: 25, // BR Code, campo 59
      pixCidade: 15, // BR Code, campo 60
      convenio: 20, // CNAB 240, convênio e código da empresa
      uf: 2,
      documento: 18, // 00.000.000/0000-00
      instrucoesBoleto: 400, // ficha de compensação: 4 linhas de instruções
      notaRelatorio: 2000,
    });
    for (const [tipo, n] of Object.entries(LIMITES)) expect(n, tipo).toBeGreaterThan(0);
    expect(LIMITES.nome).toBeLessThan(LIMITES.descricao);
    expect(LIMITES.descricao).toBeLessThan(LIMITES.observacao);
  });

  it("lim() dá ao .max() do zod o limite e a mensagem que diz o limite", () => {
    expect(z.string().max(...lim("nome", "Nome")).safeParse("a".repeat(LIMITES.nome)).success).toBe(true);
    expect(erroDe(() => z.string().max(...lim("nome", "Nome")).parse("a".repeat(LIMITES.nome + 1)))).toBe(`Nome: no máximo ${LIMITES.nome} caracteres.`);
    expect(lim("email", "E-mail")).toEqual([254, "E-mail: no máximo 254 caracteres."]);
  });

  it("senha() conta bytes UTF-8: 72 passam, 73 são recusados (não cortados)", () => {
    expect(bytesUtf8("é")).toBe(2);
    expect(bytesUtf8("a".repeat(72))).toBe(72);
    // senha de 72 bytes com caracteres distintos (as regras de força valem junto)
    const FORTE = "aB3$xZ9!mQ5&kL2#pW8@vU4^nR7*".slice(0, 24).repeat(3).slice(0, 72);
    expect(bytesUtf8(FORTE)).toBe(72);
    expect(senha().safeParse(FORTE).success).toBe(true);
    expect(erroDe(() => senha().parse(FORTE + "x"))).toMatch(/72 bytes/);
    // 36 letras acentuadas de 5 tipos = 72 bytes: 72 passam; 38 = 76 bytes, recusadas
    expect(senha().safeParse("éáíóú".repeat(7) + "é").success).toBe(true);
    expect(senha().safeParse("éáíóú".repeat(7) + "éá").success).toBe(false);
    expect(erroDe(() => senha().parse("a".repeat(SENHA_MINIMA - 1)))).toMatch(String(SENHA_MINIMA));
  });

  it("senha() recusa as senhas fracas de forca-senha (regras 1 a 3)", () => {
    expect(erroDe(() => senha().parse("1234567890"))).toBe("A senha é uma sequência do teclado. Escolha outra.");
    expect(erroDe(() => senha().parse("Brasil2024!!"))).toBe("Essa senha é muito comum. Escolha outra.");
    expect(erroDe(() => senha().parse("abab1abab1"))).toBe("A senha repete poucos caracteres. Use pelo menos 5 caracteres diferentes.");
    expect(senha().safeParse("jX9#kQ2$mL5@B").success).toBe(true);
  });

  it("limite de cada campo do formulário pelo nome", () => {
    expect(limiteDoCampo("name")).toEqual({ limite: LIMITES.nome, rotulo: "Nome" });
    expect(limiteDoCampo("email").limite).toBe(254);
    expect(limiteDoCampo("pixKey").limite).toBe(77);
    expect(limiteDoCampo("cnabAgreement").limite).toBe(20);
    expect(limiteDoCampo("contactId").limite).toBe(LIMITES.id);
    expect(limiteDoCampo("billingStreet").limite).toBe(LIMITES.endereco);
    expect(limiteDoCampo("payload").limite).toBe(LIMITES.json);
    expect(limiteDoCampo("campoQueNinguemConhece")).toEqual({ limite: LIMITES.observacao, rotulo: 'Campo "campoQueNinguemConhece"' });
  });

  it("conferirLimites recusa o FormData com campo acima do limite e deixa o resto passar", () => {
    expect(erroDe(() => conferirLimites(fd({ name: "Ana", description: "x".repeat(LIMITES.descricao) })))).toBeNull();
    expect(erroDe(() => conferirLimites(fd({ name: "a".repeat(LIMITES.nome + 1) })))).toBe(`Nome: no máximo ${LIMITES.nome} caracteres.`);
    expect(erroDe(() => conferirLimites(fd({ phone: "9".repeat(LIMITES.telefone + 1) })))).toBe(`Telefone: no máximo ${LIMITES.telefone} caracteres.`);
    const comArquivo = new FormData();
    comArquivo.set("arquivo", new File(["x".repeat(LIMITES.observacao + 10)], "a.csv"));
    expect(erroDe(() => conferirLimites(comArquivo))).toBeNull();
  });
});

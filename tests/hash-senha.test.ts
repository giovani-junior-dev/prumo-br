import { describe, expect, it } from "vitest";
import { conferirSenha, exigirSenhaForte, gerarHash, precisaRehash, SenhaOcupada, PARAMETROS_ARGON2 } from "@/lib/hash-senha";
import bcrypt from "bcryptjs";

describe("gerarHash", () => {
  it("devolve hash argon2id com os parâmetros da SPEC", async () => {
    const hash = await gerarHash("senha-forte-2026");
    expect(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(PARAMETROS_ARGON2).toEqual({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
  });
});

describe("conferirSenha", () => {
  it("confere hash argon2id", async () => {
    const hash = await gerarHash("senha-forte-2026");
    expect(await conferirSenha("senha-forte-2026", hash)).toBe(true);
    expect(await conferirSenha("outra", hash)).toBe(false);
  });

  it("confere hash bcrypt antigo ($2a$, $2b$, $2y$)", async () => {
    for (const prefixo of ["$2a$", "$2b$", "$2y$"]) {
      const hash = bcrypt.hashSync("senha-forte-2026", 10).replace(/^\$2[ab]\$/, prefixo);
      expect(hash.startsWith(prefixo)).toBe(true);
      expect(await conferirSenha("senha-forte-2026", hash)).toBe(true);
      expect(await conferirSenha("outra", hash)).toBe(false);
    }
  });

  it("recusa hash desconhecido sem lançar", async () => {
    expect(await conferirSenha("qualquer", "$md5$abc")).toBe(false);
  });

  it("semáforo: mais do que 4 ativos + 8 na fila lança SenhaOcupada", async () => {
    const hash = bcrypt.hashSync("senha-forte-2026", 10);
    const rs = await Promise.all(Array.from({ length: 30 }, () => conferirSenha("senha-forte-2026", hash).catch((e) => e)));
    const ocupadas = rs.filter((r) => r instanceof SenhaOcupada);
    expect(ocupadas.length).toBeGreaterThanOrEqual(1);
    expect((ocupadas[0] as Error).message).toContain("Muitos acessos ao mesmo tempo");
  });
});

describe("precisaRehash", () => {
  it("só aceita argon2id com os parâmetros exatos", async () => {
    expect(precisaRehash(await gerarHash("senha-forte-2026"))).toBe(false);
    expect(precisaRehash(bcrypt.hashSync("x", 10))).toBe(true);
    expect(precisaRehash("$argon2id$v=19$m=65536,t=2,p=1$abc")).toBe(true);
    expect(precisaRehash("$argon2i$v=19$m=19456,t=2,p=1$abc")).toBe(true);
  });
});

describe("exigirSenhaForte", () => {
  it("recusa as regras 1 a 4 com a mensagem de forca-senha", async () => {
    await expect(exigirSenhaForte("abab1abab1", { email: "joao@empresa.com", empresa: "Aurora" })).rejects.toThrow("repete poucos caracteres");
    await expect(exigirSenhaForte("1234567890", { email: "joao@empresa.com", empresa: "Aurora" })).rejects.toThrow("sequência do teclado");
    await expect(exigirSenhaForte("Brasil2024!!", { email: "joao@empresa.com", empresa: "Aurora" })).rejects.toThrow("muito comum");
    await expect(exigirSenhaForte("joao12345678", { email: "joao@empresa.com", empresa: "Aurora" })).rejects.toThrow("seu e-mail");
  });

  it("recusa senha com o nome da empresa do ctx", async () => {
    await expect(exigirSenhaForte("aurora9#kQ2$mL", { email: "joao@empresa.com", empresa: "Aurora" })).rejects.toThrow("nome da empresa");
  });

  it("aceita senha forte", async () => {
    await expect(exigirSenhaForte("jX9#kQ2$mL5@B", { email: "joao@empresa.com", empresa: "Aurora" })).resolves.toBeUndefined();
  });
});

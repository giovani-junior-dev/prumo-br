import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = {
  users: 0,
  instalacao: null as { id: string; codigoHash: string; criadoEm: Date; usadoEm: Date | null } | null,
  hits: new Map<string, number>(),
};

vi.mock("@/lib/db", () => ({
  prisma: {
    user: {
      count: vi.fn(async () => estado.users),
    },
    instalacao: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        estado.instalacao && estado.instalacao.id === where.id ? estado.instalacao : null,
      ),
      upsert: vi.fn(async ({ where, update, create }: { where: { id: string }; update: Record<string, unknown>; create: Record<string, unknown> }) => {
        if (estado.instalacao && estado.instalacao.id === where.id) {
          estado.instalacao = { ...estado.instalacao, ...update } as typeof estado.instalacao;
        } else {
          estado.instalacao = {
            id: (create.id as string) ?? "unica",
            codigoHash: (create.codigoHash as string) ?? "",
            criadoEm: new Date(),
            usadoEm: (create.usadoEm as Date | null) ?? null,
          };
        }
        return estado.instalacao;
      }),
    },
  },
}));

vi.mock("@/lib/servicos/limite", () => ({
  registrarDentroDoLimite: vi.fn(async (chave: string, _janelaMs: number, limite: number) => {
    const n = (estado.hits.get(chave) ?? 0) + 1;
    if (n > limite) return null;
    estado.hits.set(chave, n);
    return `hit-${n}`;
  }),
  apagarTentativa: vi.fn(async () => {}),
}));

vi.mock("@/lib/hash-senha", () => ({
  gerarHash: vi.fn(async (senha: string) => `$argon2id$v=19$m=19456,t=2,p=1$${senha}`),
  conferirSenha: vi.fn(async () => true),
  precisaRehash: vi.fn(() => false),
  exigirSenhaForte: vi.fn(async () => {}),
  SenhaOcupada: class SenhaOcupada extends Error {},
}));

import {
  compararHashSeguro,
  conferirCodigo,
  garantirCodigo,
  hashCodigo,
  imprimirCodigoSePrecisar,
  normalizarCodigo,
  precisaInstalar,
  regenerarCodigo,
} from "../src/lib/servicos/instalacao";
import { IP_DESCONHECIDO } from "../src/lib/endereco";

beforeEach(() => {
  estado.users = 0;
  estado.instalacao = null;
  estado.hits.clear();
});

describe("serviço de instalação — código, hash, uso único e tempo constante", () => {
  it("gera código no formato XXXX-XXXX-XXXX em base32 sem 0, O, 1 ou I", async () => {
    const codigo = await garantirCodigo();
    expect(codigo).not.toBeNull();
    expect(codigo).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    expect(codigo).not.toMatch(/[0O1I]/);
  });

  it("grava apenas o hash sha256 no banco e gera código novo na segunda chamada invalidando o anterior", async () => {
    const primeiro = await garantirCodigo();
    expect(primeiro).not.toBeNull();
    expect(estado.instalacao?.codigoHash).toBe(hashCodigo(primeiro!));
    expect(estado.instalacao?.codigoHash).toMatch(/^[0-9a-f]{64}$/);
    expect(estado.instalacao?.codigoHash).not.toContain(normalizarCodigo(primeiro!));

    const segundo = await garantirCodigo();
    expect(segundo).not.toBeNull();
    expect(segundo).not.toBe(primeiro);
    expect(estado.instalacao?.codigoHash).toBe(hashCodigo(segundo!));
    expect(await conferirCodigo(primeiro!, "198.51.100.10")).toBe("invalido");
    expect(await conferirCodigo(segundo!, "198.51.100.10")).toBe("ok");
  });

  it("imprimirCodigoSePrecisar gera código novo e imprime o bloco a cada subida enquanto precisaInstalar", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await imprimirCodigoSePrecisar();
      await imprimirCodigoSePrecisar();
      expect(logSpy).toHaveBeenCalledTimes(2);
      const saida1 = String(logSpy.mock.calls[0]?.[0] ?? "");
      const saida2 = String(logSpy.mock.calls[1]?.[0] ?? "");
      expect(saida1).toContain("Prummo: primeiro acesso");
      expect(saida2).toContain("Prummo: primeiro acesso");
      expect(saida1).not.toBe(saida2);

      estado.users = 1;
      await imprimirCodigoSePrecisar();
      expect(logSpy).toHaveBeenCalledTimes(2);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("retorna null quando já existe usuário", async () => {
    estado.users = 1;
    expect(await precisaInstalar()).toBe(false);
    expect(await garantirCodigo()).toBeNull();
    expect(await regenerarCodigo()).toBeNull();
  });

  it("compara hashes em tempo constante", () => {
    const h1 = hashCodigo("ABCD-EFGH-JKLM");
    const h2 = hashCodigo("abcd efgh jklm");
    const h3 = hashCodigo("XXXX-YYYY-ZZZZ");
    expect(compararHashSeguro(h1, h2)).toBe(true);
    expect(compararHashSeguro(h1, h3)).toBe(false);
    expect(compararHashSeguro(h1, "curto")).toBe(false);
  });

  it("confere código válido (aceitando minúsculas e sem hífen) e recusa código já usado", async () => {
    const codigo = await garantirCodigo();
    expect(await conferirCodigo(codigo!.toLowerCase().replace(/-/g, ""), "198.51.100.1")).toBe("ok");

    estado.instalacao!.usadoEm = new Date();
    expect(await conferirCodigo(codigo!, "198.51.100.1")).toBe("invalido");
  });

  it("regenerarCodigo invalida o código anterior", async () => {
    const primeiro = await garantirCodigo();
    const segundo = await regenerarCodigo();
    expect(segundo).not.toBeNull();
    expect(segundo).not.toBe(primeiro);
    expect(await conferirCodigo(primeiro!, "198.51.100.2")).toBe("invalido");
    expect(await conferirCodigo(segundo!, "198.51.100.2")).toBe("ok");
  });

  it("código criado há mais de 24 horas vence (spec 14, item 13 / A11)", async () => {
    await garantirCodigo();
    estado.instalacao!.criadoEm = new Date(Date.now() - 25 * 60 * 60_000);
    expect(await conferirCodigo("AAAA-BBBB-CCCC", "203.0.113.7")).toBe("vencido");
    // Criado há 23 horas ainda vale.
    const codigoNovo = await garantirCodigo();
    estado.instalacao!.criadoEm = new Date(Date.now() - 23 * 60 * 60_000);
    expect(await conferirCodigo(codigoNovo!, "203.0.113.7")).toBe("ok");
  });

  it("sem proxy (IP_DESCONHECIDO) não conta tentativas: 15 códigos errados não travam o certo", async () => {
    const codigo = await garantirCodigo();
    for (let i = 0; i < 15; i++) {
      expect(await conferirCodigo("AAAA-BBBB-CCCC", IP_DESCONHECIDO)).toBe("invalido");
    }
    expect(await conferirCodigo(codigo!, IP_DESCONHECIDO)).toBe("ok");
  });

  it("limita a 10 tentativas por IP em 15 minutos", async () => {
    await garantirCodigo();
    for (let i = 0; i < 10; i++) {
      expect(await conferirCodigo("AAAA-BBBB-CCCC", "203.0.113.5")).toBe("invalido");
    }
    await expect(conferirCodigo("AAAA-BBBB-CCCC", "203.0.113.5")).rejects.toThrow("Muitas tentativas. Espere 15 minutos.");
  });
});

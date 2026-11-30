// Spec 14, Campos restritos: sem ADMIN, o histórico de User perde costRate, sessionVersion e passwordHash.
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = { logs: [] as { id: string; at: Date; userName: string; entity: string; entityId: string; action: string; summary: string | null; before: string | null; after: string | null }[] };

vi.mock("@/lib/db", () => ({
  prisma: {
    auditLog: {
      findMany: vi.fn(async ({ take }: { take: number }) => estado.logs.slice(0, take)),
    },
    history: { findMany: vi.fn(async () => []) },
  },
}));

import { CAMPOS_RESTRITOS, historico } from "../src/lib/servicos/auditoria-painel";

beforeEach(() => {
  estado.logs = [
    {
      id: "a1",
      at: new Date("2026-11-21T10:00:00Z"),
      userName: "Admin",
      entity: "User",
      entityId: "u1",
      action: "UPDATE",
      summary: "Senha redefinida pelo administrador",
      before: JSON.stringify({ costRate: 0, sessionVersion: 1, passwordHash: "$2a$10$antigo", name: "Ana" }),
      after: JSON.stringify({ costRate: 90, sessionVersion: 2, passwordHash: "$argon2id$novo", name: "Ana Lima" }),
    },
  ];
});

describe("histórico com campos restritos (A5)", () => {
  it("admin vê os campos restritos", async () => {
    const linhas = await historico({}, 1000, { admin: true });
    const d = linhas[0].diferenca as Record<string, { antes: unknown; depois: unknown }>;
    expect(Object.keys(d)).toEqual(expect.arrayContaining(CAMPOS_RESTRITOS));
    expect(d.costRate?.depois).toBe(90);
  });

  it("não-admin não vê costRate, sessionVersion nem passwordHash", async () => {
    const linhas = await historico({}, 1000, { admin: false });
    const d = linhas[0].diferenca as Record<string, { antes: unknown; depois: unknown }>;
    for (const k of CAMPOS_RESTRITOS) expect(d).not.toHaveProperty(k);
    expect(d.name?.depois).toBe("Ana Lima");
  });

  it("CAMPOS_RESTRITOS são exatamente os três previstos", () => {
    expect(CAMPOS_RESTRITOS).toEqual(["costRate", "sessionVersion", "passwordHash"]);
  });
});

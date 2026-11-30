import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { currentUser, requireWrite } from "@/lib/permissoes";
import { comoUsuario } from "./sessao";

afterAll(() => prisma.$disconnect());

describe("infraestrutura de integração", () => {
  it("usa o banco de teste, nunca o dev.db", () => {
    expect(process.env.DATABASE_URL).toBe("file:./test.db");
  });

  // Os arquivos de teste dividem o banco; outros testes podem ter criado registros antes deste.
  it("tem o seed mínimo", async () => {
    expect(await prisma.company.count()).toBe(1);
    expect(await prisma.user.count()).toBe(3);
    expect(await prisma.contact.count({ where: { name: { in: ["Abreu & Wells Contadores", "Atacado Baía Azul"] } } })).toBe(2);
    expect(await prisma.bankAccount.count()).toBe(2);
    expect(await prisma.item.count({ where: { code: { in: ["LIVRO", "DEV-H"] } } })).toBe(2);
    expect(await prisma.sequence.count()).toBeGreaterThanOrEqual(7);
    expect(await prisma.account.count({ where: { systemKey: { not: null } } })).toBeGreaterThanOrEqual(7);
  });

  it("comoUsuario troca a sessão vista pelas permissões", async () => {
    await comoUsuario("FINANCEIRO");
    expect((await currentUser()).role).toBe("FINANCEIRO");
    await comoUsuario("LEITURA");
    await expect(requireWrite()).rejects.toThrow("somente leitura");
    await comoUsuario(null);
    await expect(currentUser()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });
});

describe("seed da spec 01 (prisma/seed/01-correcoes.ts)", () => {
  it("garante a conta de reembolso de despesas sem duplicar", async () => {
    const { seedCorrecoes } = await import("../../prisma/seed/01-correcoes");
    await seedCorrecoes(prisma, { minimo: true });
    await seedCorrecoes(prisma, { minimo: true });
    const contas = await prisma.account.findMany({ where: { systemKey: "EXPENSE_REBILL" } });
    expect(contas).toHaveLength(1);
    expect(contas[0]).toMatchObject({ code: "4.1.04", name: "Reembolso de despesas", type: "REVENUE" });
  });
});

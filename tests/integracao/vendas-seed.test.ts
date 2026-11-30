// Spec 05: o seed mínimo (o dos testes) já traz o que as regras de vendas precisam.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";

afterAll(() => prisma.$disconnect());

describe("seed da spec 05 (mínimo)", () => {
  it("cria a conta 2.1.08 de sinal e as regras de lembrete −3, +7 e +21", async () => {
    expect(await prisma.account.findUnique({ where: { systemKey: "DEPOSITS" } })).toMatchObject({ code: "2.1.08", type: "CURRENT_LIABILITY" });
    for (const [days, templateKey] of [
      [-3, "REMINDER_1"],
      [7, "REMINDER_2"],
      [21, "REMINDER_3"],
    ] as const)
      expect(await prisma.reminderRule.findFirst({ where: { days, templateKey } })).not.toBeNull();
  });
});

// A5: importar extrato conta as repetidas por ocorrência contra o que já está no banco.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { comoUsuario } from "./sessao";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("importStatement com linhas iguais", () => {
  it("importa as iguais do arquivo, ignora o reenvio e entra só a ocorrência a mais", async () => {
    await comoUsuario("ADMIN");
    const { importStatement } = await import("@/lib/servicos/banco");
    const banco = await prisma.bankAccount.findFirstOrThrow({ orderBy: { account: { code: "asc" } } });
    const cabecalho = "data;historico;valor\n";
    const igual = "05/11/2026;Cafeteria Repetida A5;-12,50\n";
    const outra = "05/11/2026;Papelaria Repetida A5;-30,00\n";

    expect(await importStatement(banco.id, "a.csv", `${cabecalho}${igual}${igual}${outra}`)).toEqual({ created: 3, skipped: 0 });
    expect(await importStatement(banco.id, "a.csv", `${cabecalho}${igual}${igual}${outra}`)).toEqual({ created: 0, skipped: 3 });
    expect(await importStatement(banco.id, "b.csv", `${cabecalho}${igual}${igual}${igual}`)).toEqual({ created: 1, skipped: 2 });
    expect(await prisma.statementLine.count({ where: { bankAccountId: banco.id, payee: "Cafeteria Repetida A5" } })).toBe(3);
  });
});

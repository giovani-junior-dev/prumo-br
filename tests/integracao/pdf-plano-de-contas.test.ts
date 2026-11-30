// PDF do plano de contas (spec 08, C18) com conta de nome fora do WinAnsi: o seed tem
// "(−) Depreciação acumulada" (U+2212), que a Helvetica padrão do pdf-lib não codifica.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { GET } from "@/app/api/exportar/plano-de-contas/pdf/route";
import { comoUsuario } from "./sessao";

afterAll(() => prisma.$disconnect());

describe("PDF do plano de contas", () => {
  it("gera o PDF com a conta (−) Depreciação acumulada", async () => {
    await comoUsuario("ADMIN");
    const nome = "(−) Depreciação acumulada";
    if (!(await prisma.account.findFirst({ where: { name: nome, archived: false } })))
      await prisma.account.create({ data: { code: "1.2.98", name: nome, type: "FIXED_ASSET" } });

    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const corpo = Buffer.from(await res.arrayBuffer());
    expect(corpo.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

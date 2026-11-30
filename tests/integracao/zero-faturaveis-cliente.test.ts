// Spec 13, frente A (vendas): filtro de cliente das despesas faturáveis (Z9).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { clientesComFaturaveis, despesasFaturaveisEmAberto } from "@/lib/servicos/faturaveis";
import { cliente, linhaFaturavel, marca } from "./zero-vendas-apoio";
import { comoUsuario } from "./sessao";

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("Z9: filtro de cliente das despesas faturáveis", () => {
  it("lista todo contato com despesa faturável em aberto, marcado ou não como cliente", async () => {
    const naoCliente = await prisma.contact.create({ data: { name: `Parceiro sem papel ${marca()}`, isSupplier: true } });
    const arquivado = await cliente({ archived: true });
    const semNada = await cliente();
    await linhaFaturavel(naoCliente.id);
    await linhaFaturavel(arquivado.id);
    const lista = await clientesComFaturaveis();
    const ids = lista.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([naoCliente.id, arquivado.id]));
    expect(ids).not.toContain(semNada.id);
    expect(lista.find((c) => c.id === naoCliente.id)?.name).toBe(naoCliente.name);
    // Todo contato do relatório está no filtro.
    const doRelatorio = (await despesasFaturaveisEmAberto()).grupos.map((g) => g.contactId);
    expect(ids.sort()).toEqual([...doRelatorio].sort());
  });
});

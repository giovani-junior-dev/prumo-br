// Spec 13, frente A (vendas): despesas agrupadas na fatura de projeto (Z10).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { changeStatus, saveDocument } from "@/lib/servicos/documentos";
import { editarAprovada } from "@/lib/servicos/vendas";
import { despesasFaturaveisEmAberto } from "@/lib/servicos/faturaveis";
import { invoiceProject } from "@/lib/servicos/projetos";
import { cliente, fornecedor, marca } from "./zero-vendas-apoio";
import { comoUsuario } from "./sessao";

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("Z10: linha que agrupa despesas na fatura de projeto", () => {
  async function projetoComDespesas() {
    const u = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const cli = await cliente();
    const p = await prisma.project.create({ data: { name: `Projeto agrupado ${marca()}`, contactId: cli.id } });
    const d = await prisma.expenseClaim.create({ data: { number: `AGR-${marca()}`, userId: u.id, payee: "Hotel", date: today(), amount: 7_000, status: "APPROVED", projectId: p.id, billable: true } });
    const f = await fornecedor();
    const contaId = await saveDocument(
      { type: "BILL", contactId: f.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Servidor", quantity: 1, unitPrice: 9_000, billable: true, projectId: p.id }] },
      "approve",
      "Teste",
    );
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: contaId } });
    const fatId = await invoiceProject(p.id, "Teste", { horas: "NENHUM", despesas: "AGRUPADAS" });
    const fatura = await prisma.document.findUniqueOrThrow({ where: { id: fatId }, include: { lines: { orderBy: { position: "asc" } } } });
    return { p, cli, d, linha, fatura };
  }
  const base = (f: { id: string; contactId: string; issueDate: Date; dueDate: Date | null; projectId: string | null }) => ({ id: f.id, type: "INVOICE" as const, contactId: f.contactId, issueDate: f.issueDate, dueDate: f.dueDate, taxMode: "EXCLUSIVE" as const, projectId: f.projectId });
  const outra = { description: "Ajuste combinado", quantity: 1, unitPrice: 500 };
  const emAberto = async (contactId: string) => (await despesasFaturaveisEmAberto({ contactId })).grupos.flatMap((g) => g.itens.map((i) => `${i.origem}:${i.id}`));

  it("a linha agrupada guarda todas as origens", async () => {
    const { d, linha, fatura } = await projetoComDespesas();
    expect(fatura.lines).toHaveLength(1);
    expect(fatura.lines[0].repasseOrigem.split(",").sort()).toEqual([`DESPESA:${d.id}`, `LINHA:${linha.id}`].sort());
  });

  it("tirar a linha agrupada do rascunho devolve todas as despesas ao 'a faturar'", async () => {
    const { cli, d, linha, fatura } = await projetoComDespesas();
    await saveDocument({ ...base(fatura), lines: [outra] }, "draft", "Teste");
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: false, invoiceId: null });
    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: false, billedInvoiceId: null });
    expect(await emAberto(cli.id)).toEqual(expect.arrayContaining([`DESPESA:${d.id}`, `LINHA:${linha.id}`]));
  });

  it("tirar a linha agrupada da fatura aprovada também devolve todas", async () => {
    const { d, linha, fatura } = await projetoComDespesas();
    await changeStatus(fatura.id, "approve", "Teste");
    await editarAprovada({ ...base(fatura), lines: [outra] }, "Teste");
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: false, invoiceId: null });
    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: false, billedInvoiceId: null });
  });

  it("manter a linha agrupada ao editar não devolve nada", async () => {
    const { d, linha, fatura } = await projetoComDespesas();
    const [l] = fatura.lines;
    await saveDocument({ ...base(fatura), lines: [{ description: l.description, quantity: 1, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId, repasseOrigem: l.repasseOrigem }, outra] }, "draft", "Teste");
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: true, invoiceId: fatura.id });
    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: true, billedInvoiceId: fatura.id });
  });
});

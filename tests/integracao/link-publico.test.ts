// Spec seguranca-dados: link público — abre fatura, anulação recusa, vencido e renovar, tipo recusado.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { recordPayment, saveDocument, voidDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { abrirLink, linkDoDocumento, renovarLink, VALIDADE_LINK_DIAS } from "@/lib/servicos/link-publico";
import { GET as pdfPublico } from "@/app/p/[token]/pdf/route";
import { comoUsuario } from "./sessao";

afterAll(async () => {
  await prisma.$disconnect();
});
beforeAll(() => comoUsuario("FINANCEIRO"));

const DIA = 86_400_000;
const cliente = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
const fornecedor = async () => (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
const linhas = (unitPrice = 100_000) => [{ description: "Serviço", quantity: 1, unitPrice }];
const novoDoc = async (type: DocumentInput["type"], extra: Partial<DocumentInput> = {}, intent: "draft" | "approve" = "approve") =>
  saveDocument({ type, contactId: type === "BILL" ? await fornecedor() : await cliente(), issueDate: new Date(), dueDate: new Date(), taxMode: "NONE", lines: linhas(), ...extra }, intent, "Teste");
const pedir = (token: string) => pdfPublico(new Request(`http://localhost/p/${token}/pdf`), { params: Promise.resolve({ token }) });

describe("Link público com hash e validade", () => {
  it("link de fatura emitida abre (página e PDF)", async () => {
    const id = await novoDoc("INVOICE");
    const { token } = await linkDoDocumento(id);
    expect((await abrirLink(token))?.doc.id).toBe(id);
    const r = await pedir(token);
    expect(r.status).toBe(200);
  });

  it("fatura anulada dá null e o PDF público dá 404", async () => {
    const id = await novoDoc("INVOICE");
    const { token } = await linkDoDocumento(id);
    await voidDocument(id, "Teste");
    expect(await abrirLink(token)).toBeNull();
    expect((await pedir(token)).status).toBe(404);
  });

  it("paga há mais de 100 dias e sem expiresAt fica vencido; renovar abre de novo", async () => {
    const id = await novoDoc("INVOICE");
    const total = (await prisma.document.findUniqueOrThrow({ where: { id } })).amountDue;
    await recordPayment({ documentId: id, amount: total, date: new Date(Date.now() - (VALIDADE_LINK_DIAS + 10) * DIA), bankAccountId: (await prisma.bankAccount.findFirstOrThrow()).id }, "Teste");
    // Link antigo: sem expiresAt (o token e o tokenHash vêm pela extensão de cifragem).
    const { token } = await prisma.documentShare.create({ data: { documentId: id, token: "link-antigo-token-00000000000000" } });
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("PAID");
    expect(await abrirLink(token)).toBeNull();
    const s = await renovarLink(id, "Teste");
    const { token: novo } = s as unknown as { token: string };
    expect(novo).not.toBe(token);
    expect((await abrirLink(novo))?.doc.id).toBe(id);
  });

  it("tipo fora da lista ou rascunho é recusado", async () => {
    const bill = await novoDoc("BILL", {}, "draft");
    await expect(linkDoDocumento(bill)).rejects.toThrow("Link público só para fatura, nota de crédito ou orçamento já emitidos.");
    const rascunho = await novoDoc("INVOICE", {}, "draft");
    await expect(linkDoDocumento(rascunho)).rejects.toThrow("Link público só para fatura, nota de crédito ou orçamento já emitidos.");
  });
});

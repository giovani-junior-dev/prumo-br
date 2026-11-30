// Spec 13, frente A: apoio comum dos testes de vendas (Z1, Z9, Z10).
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument, type DocumentInput } from "@/lib/servicos/documentos";
import { adicionarAFatura } from "@/lib/servicos/faturaveis";

let seq = 0;
export const marca = () => `${Date.now()}-${++seq}`;
export const cliente = (extra: Record<string, unknown> = {}) => prisma.contact.create({ data: { name: `Cliente zero ${marca()}`, isCustomer: true, ...extra } });
export const fornecedor = () => prisma.contact.create({ data: { name: `Fornecedor zero ${marca()}`, isSupplier: true } });
export const linhasDe = (documentId: string) => prisma.documentLine.findMany({ where: { documentId }, orderBy: { position: "asc" } });

/** Conta a pagar aprovada com uma linha faturável para o cliente; devolve a linha de origem. */
export async function linhaFaturavel(clienteId: string, valor = 4_000, extra: Record<string, unknown> = {}) {
  const f = await fornecedor();
  const billId = await saveDocument(
    { type: "BILL", contactId: f.id, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Táxi do cliente", quantity: 1, unitPrice: valor, billable: true, billableContactId: clienteId, ...extra }] },
    "approve",
    "Teste",
  );
  return prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
}

/** Fatura de repasse com uma linha comum de consultoria (R$ 10,00) e a despesa repassada (R$ 40,00). */
export async function faturaMista() {
  const cli = await cliente();
  const origem = await linhaFaturavel(cli.id);
  const fatId = await adicionarAFatura(cli.id, [`LINHA:${origem.id}`], 0, "Teste");
  const [l] = await linhasDe(fatId);
  await saveDocument(
    {
      id: fatId,
      type: "INVOICE",
      contactId: cli.id,
      issueDate: today(),
      dueDate: today(),
      taxMode: "EXCLUSIVE",
      lines: [
        { description: "Consultoria", quantity: 1, unitPrice: 1_000 },
        { description: l.description, quantity: 1, unitPrice: l.unitPrice, accountId: l.accountId, taxRateId: l.taxRateId, repasseOrigem: l.repasseOrigem },
      ],
    } as DocumentInput,
    "approve",
    "Teste",
  );
  return { cli, origem, fatId };
}

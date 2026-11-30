/* Seed da spec 03 (configurações). Chamado por prisma/seed.ts depois da base.
 * Idempotente: pode rodar de novo no mesmo banco sem duplicar.
 *   minimo=true  → só o que as regras precisam (contas que aparecem em despesas)
 *   minimo=false → também dados para as telas (fatura em dólar, token de API e webhook de exemplo)
 */
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { hashToken, novoToken } from "../../src/lib/tokens";
import { addDays, today } from "../../src/lib/contabil/datas";
import { saveDocument } from "../../src/lib/servicos/documentos";
import { CONTA_FX } from "../../src/lib/servicos/cambio";
import { CONTA_AJUSTE } from "../../src/lib/servicos/abertura";

/** Contas de despesa usuais que aparecem na nova despesa (S08). */
export const CONTAS_DE_DESPESA = ["6.1.01", "6.1.05", "6.1.06", "6.1.08", "6.1.09", "6.1.10", "6.1.12", "6.1.13", "6.1.99"];

export async function seedConfiguracoes(prisma: PrismaClient, { minimo }: { minimo: boolean }) {
  await prisma.account.updateMany({ where: { code: { in: CONTAS_DE_DESPESA } }, data: { showInExpenses: true } });
  const isento = await prisma.taxRate.findFirst({ where: { kind: "EXEMPT" } });
  await prisma.account.upsert({ where: { systemKey: CONTA_FX.systemKey }, update: {}, create: { ...CONTA_FX, locked: true, taxRateId: isento?.id ?? null } }); // S05
  await prisma.account.upsert({ where: { systemKey: CONTA_AJUSTE.systemKey }, update: {}, create: { ...CONTA_AJUSTE, locked: true } }); // S11
  if (minimo) return;

  // S05: uma fatura em dólar aprovada, para a lista e o detalhe mostrarem a moeda e o valor em reais.
  const cliente = await prisma.contact.findFirst({ where: { name: "Sistemas Marinhos Ltda." } });
  if (cliente && !(await prisma.document.findFirst({ where: { currency: "USD", reference: "Contrato internacional" } }))) {
    const hoje = today();
    await saveDocument(
      { type: "INVOICE", contactId: cliente.id, issueDate: addDays(hoje, -3), dueDate: addDays(hoje, 27), reference: "Contrato internacional", taxMode: "NONE", currency: "USD", exchangeRate: 5.35, lines: [{ description: "Licença anual de software (US$)", quantity: 1, unitPrice: 120_000 }] },
      "approve",
      "Sistema",
    );
  }

  // S15: um token de leitura (o valor não fica salvo, só o hash) e um webhook desligado, para a tela.
  if (!(await prisma.apiToken.findFirst({ where: { name: "Planilha de exemplo" } })))
    await prisma.apiToken.create({ data: { name: "Planilha de exemplo", scope: "READ", tokenHash: hashToken(novoToken().token), createdBy: "Ana Beatriz Souza" } });
  const url = "https://exemplo.com.br/webhooks/prumo";
  if (!(await prisma.webhook.findFirst({ where: { url } })))
    await prisma.webhook.create({ data: { url, events: JSON.stringify(["documento.aprovado", "pagamento.registrado"]), secret: randomBytes(24).toString("hex"), active: false } });
}

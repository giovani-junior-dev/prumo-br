/* Seed da spec 05 (vendas). Chamado por prisma/seed.ts depois da base. Pode rodar de novo.
 *   minimo=true  → só o que as regras precisam: conta 2.1.08 de sinal (DEPOSITS) e as regras de
 *                  lembrete padrão (−3, +7, +21)
 *   minimo=false → também dados para as telas: temas, Pix, recorrências programadas (uma já
 *                  gerada, uma pausada, uma com fim), links públicos (um de fatura anulada), sinal
 *                  pago de orçamento aceito, cópia, lembrete já enviado e contato sem lembretes.
 */
import type { PrismaClient } from "@prisma/client";
import { addDays, dateOnly, today } from "../../src/lib/contabil/datas";
import { contaDeSinal } from "../../src/lib/servicos/sinal";
import { garantirTemaPadrao } from "../../src/lib/documentos/temas";
import { copiarDocumento, gerarRecorrentes, pedirSinal } from "../../src/lib/servicos/vendas";
import { recordPayment, saveDocument, voidDocument } from "../../src/lib/servicos/documentos";
import { novoToken } from "../../src/lib/servicos/link-publico";

export async function seedVendas(prisma: PrismaClient, { minimo }: { minimo: boolean }) {
  await prisma.$transaction((tx) => contaDeSinal(tx));
  await prisma.reminderLog.deleteMany();
  await prisma.reminderRule.deleteMany();
  for (const [days, templateKey] of [
    [-3, "REMINDER_1"],
    [7, "REMINDER_2"],
    [21, "REMINDER_3"],
  ] as const)
    await prisma.reminderRule.create({ data: { days, templateKey } });
  if (minimo) return;

  const D = (offset: number) => dateOnly(addDays(today(), offset));
  const usuario = (await prisma.user.findFirst({ where: { role: "FINANCEIRO" } }))?.name ?? "Sistema";

  // ---------- Temas [V17] ----------
  await prisma.document.updateMany({ data: { themeId: null } });
  await prisma.documentTheme.deleteMany();
  await garantirTemaPadrao();
  const moderno = await prisma.documentTheme.create({ data: { name: "Moderno azul", layout: "MODERNO", color: "#1d4ed8", footer: "Aurora Serviços Digitais · obrigado pela parceria", paymentInfo: "Pix pelo QR Code ou transferência para o Banco Horizonte, ag. 0001, c/c 12345-6" } });
  await prisma.documentTheme.create({ data: { name: "Compacto serifado", layout: "COMPACTO", font: "TIMES", color: "#7c2d12", showTaxColumn: false } });

  // ---------- Pix [S16] ----------
  await prisma.company.update({ where: { id: "empresa" }, data: { pixKeyType: "EMAIL", pixKey: "financeiro@aurora.example", pixName: "Aurora Servicos Digitais", pixCity: "Sao Paulo", pixEnabled: true } });

  // ---------- Recorrência [V10] ----------
  // Programação futura para as recorrentes da base (não geram nada ao subir o servidor)...
  const recorrentes = await prisma.document.findMany({ where: { recurring: true }, orderBy: [{ type: "asc" }, { number: "asc" }] });
  for (const [i, d] of recorrentes.entries()) {
    await prisma.document.update({
      where: { id: d.id },
      data: { nextRunDate: D(5 + i * 3), recurringAction: i % 3 === 0 ? "APPROVE" : i % 3 === 1 ? "APPROVE_SEND" : "DRAFT", dueDays: 15, recurringPaused: i === 1, endDate: i === 2 ? D(200) : null },
    });
  }
  // ...e uma que venceu ontem, para mostrar um documento gerado pela rotina.
  const modelo = recorrentes.find((d) => d.type === "INVOICE" && d.status === "DRAFT");
  if (modelo) {
    await prisma.document.update({ where: { id: modelo.id }, data: { nextRunDate: D(-1), recurringAction: "DRAFT", recurringPaused: false } });
    await gerarRecorrentes(D(0), usuario);
  }

  // ---------- Links públicos [V22] ----------
  const aberta = await prisma.document.findFirst({ where: { type: "INVOICE", status: "AUTHORISED", amountPaid: 0 }, orderBy: { number: "asc" } });
  if (aberta) {
    await prisma.documentShare.create({ data: { documentId: aberta.id, token: novoToken(), views: 2, lastViewedAt: new Date(Date.now() - 86_400_000) } });
    await prisma.document.update({ where: { id: aberta.id }, data: { themeId: moderno.id } });
    await prisma.history.create({ data: { documentId: aberta.id, userName: "Cliente", action: "Visualizada pelo cliente", at: new Date(Date.now() - 86_400_000) } });
  }
  const cliente = await prisma.contact.findFirstOrThrow({ where: { name: "Café Lua Nova" } });
  const anuladaId = await saveDocument(
    { type: "INVOICE", contactId: cliente.id, issueDate: D(-6), dueDate: D(9), reference: "Pedido cancelado", taxMode: "NONE", lines: [{ description: "Identidade visual — pacote básico", quantity: 1, unitPrice: 120_000 }] },
    "approve",
    usuario,
  );
  await voidDocument(anuladaId, usuario);
  await prisma.documentShare.create({ data: { documentId: anuladaId, token: novoToken() } });

  // ---------- Sinal pago de orçamento aceito [X05] ----------
  const aceito = await prisma.document.findFirst({ where: { type: "QUOTE", status: "ACCEPTED" }, orderBy: { number: "asc" } });
  const banco = await prisma.bankAccount.findFirst({ orderBy: { number: "asc" } });
  if (aceito && banco) {
    const sinalId = await pedirSinal(aceito.id, { percentual: 30 }, usuario);
    const sinal = await prisma.document.findUniqueOrThrow({ where: { id: sinalId } });
    await recordPayment({ documentId: sinalId, amount: sinal.amountDue, date: D(0), bankAccountId: banco.id, reference: "PIX sinal" }, usuario);
  }

  // ---------- Cópia [V23] ----------
  const paraCopiar = await prisma.document.findFirst({ where: { type: "INVOICE", status: "PAID" }, orderBy: { number: "asc" } });
  if (paraCopiar) await copiarDocumento(paraCopiar.id, "QUOTE", usuario);

  // ---------- Lembretes [V09] ----------
  const regra7 = await prisma.reminderRule.findFirstOrThrow({ where: { days: 7 } });
  const vencida = await prisma.document.findFirst({ where: { type: "INVOICE", status: "AUTHORISED", dueDate: { lt: D(-7) } }, orderBy: { dueDate: "asc" } });
  if (vencida) {
    await prisma.reminderLog.create({ data: { documentId: vencida.id, ruleId: regra7.id, sentAt: new Date(Date.now() - 2 * 86_400_000) } });
    await prisma.history.create({ data: { documentId: vencida.id, userName: "Sistema", action: "Lembrete enviado", detail: "Lembrete de cobrança 2", at: new Date(Date.now() - 2 * 86_400_000) } });
  }
  await prisma.contact.updateMany({ where: { name: "Clube Leste" }, data: { remindersOff: true } });
}

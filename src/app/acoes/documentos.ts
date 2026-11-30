"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import {
  allocateCredit,
  changeStatus,
  convertDocument,
  deleteDraft,
  docHref,
  recordPayment,
  removePayment,
  saveDocument,
  setQuoteStatus,
  voidDocument,
  type DocumentInput,
  type Intent,
} from "@/lib/servicos/documentos";
import { destinoDepoisDeSalvar, editarAprovada } from "@/lib/servicos/vendas";
import { avisosAoSalvar } from "@/lib/servicos/compras";
import { lim } from "@/lib/limites";

const INTENTS = ["draft", "submit", "approve", "approve_send", "send"] as const;

export const salvarDocumento = acao("ESCRITA", async (fd, u) => {
  const raw = JSON.parse(String(fd.get("payload") ?? "{}"));
  // spec 05: "approved_edit" salva documento já aprovado (relança no razão) [V25]
  const editarAprov = fd.get("intent") === "approved_edit";
  const intent = editarAprov ? "draft" : (z.enum(INTENTS).parse(fd.get("intent") ?? "draft") as Intent);
  const issueDate = parseDate(raw.issueDate);
  const input: DocumentInput = {
    id: raw.id || null,
    type: raw.type,
    contactId: raw.contactId,
    issueDate: issueDate ?? (undefined as unknown as Date),
    dueDate: parseDate(raw.dueDate),
    reference: raw.reference ?? "",
    taxMode: raw.taxMode,
    currency: raw.currency ?? "BRL",
    exchangeRate: Number(String(raw.exchangeRate ?? "").replace(",", ".")) || null,
    terms: raw.terms ?? "",
    recurring: !!raw.recurring,
    frequency: raw.frequency || null,
    nextRunDate: parseDate(raw.nextRunDate),
    endDate: parseDate(raw.endDate),
    recurringAction: raw.recurringAction || "DRAFT",
    recurringPaused: !!raw.recurringPaused,
    dueDays: raw.dueDays === "" || raw.dueDays === undefined || raw.dueDays === null ? null : Number(raw.dueDays),
    projectId: raw.projectId || null,
    sourceId: raw.sourceId || null,
    themeId: raw.themeId || null,
    lines: (raw.lines ?? []).map((l: Record<string, unknown>) => ({
      itemId: (l.itemId as string) || null,
      description: String(l.description ?? ""),
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discountPct: Number(l.discountPct) || 0,
      accountId: (l.accountId as string) || null,
      taxRateId: (l.taxRateId as string) || null,
      projectId: (l.projectId as string) || null,
      costCenter: String(l.costCenter ?? ""),
      tracking1Id: (l.tracking1Id as string) || null,
      tracking2Id: (l.tracking2Id as string) || null,
      billable: !!l.billable, // spec 07 [CP18]
      billableContactId: (l.billableContactId as string) || null,
      repasseOrigem: String(l.repasseOrigem ?? ""), // spec 07: origem da linha de repasse
    })),
  };
  // spec 07 [X12]: conta a pagar parecida com outra (ou fora do padrão) pede "Salvar mesmo assim".
  if (fd.get("confirmarAvisos") !== "1" && input.type === "BILL" && issueDate) {
    const avisos = await avisosAoSalvar(input);
    if (avisos.length) return { error: "Confira os avisos antes de salvar.", avisos };
  }
  const id = await (editarAprov ? editarAprovada(input, u.name) : saveDocument(input, intent, u.name));
  revalidatePath("/", "layout");
  redirect(await destinoDepoisDeSalvar(raw.type, id, String(fd.get("then") ?? "")));
});

/** Ação sobre um documento pelo `id` do formulário. */
const sobreDocumento = (fn: (fd: FormData, id: string, userName: string) => Promise<unknown>) =>
  acao("ESCRITA", async (fd, u) => {
    await fn(fd, String(fd.get("id")), u.name);
    revalidatePath("/", "layout");
    return { ok: "Feito." };
  });

export const mudarStatus = sobreDocumento(async (fd, id, n) => changeStatus(id, z.enum(INTENTS).parse(fd.get("intent")) as Intent, n));

export const anularDocumento = sobreDocumento(async (_, id, n) => voidDocument(id, n));

export const statusOrcamento = sobreDocumento(async (fd, id, n) => setQuoteStatus(id, z.enum(["ACCEPTED", "DECLINED", "SENT"]).parse(fd.get("status")), n));

export const excluirRascunho = acao("ESCRITA", async (fd) => {
  const id = String(fd.get("id"));
  const d = await prisma.document.findUniqueOrThrow({ where: { id } });
  const back = docHref(d).replace(/\/[^/]+$/, "");
  await deleteDraft(id);
  revalidatePath("/", "layout");
  redirect(back);
});

export const converterDocumento = acao("ESCRITA", async (fd, u) => {
  const to = z.enum(["INVOICE", "BILL"]).parse(fd.get("to"));
  const newId = await convertDocument(String(fd.get("id")), to, u.name);
  revalidatePath("/", "layout");
  redirect(docHref({ id: newId, type: to }));
});

export const registrarPagamento = acao("ESCRITA", async (fd, u) => {
  const amount = parseBRL(String(fd.get("amount") ?? ""));
  const date = parseDate(String(fd.get("date") ?? ""));
  if (!amount || amount <= 0) return { error: "Informe o valor pago." };
  if (!date) return { error: "Informe a data do pagamento." };
  // spec 07 [X09]: pagamento a maior pergunta se o excedente vira crédito do contato.
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: String(fd.get("id")) } });
  if (amount > doc.amountDue && fd.get("excedenteComoCredito") !== "on" && (doc.type === "INVOICE" || doc.type === "BILL") && doc.currency === "BRL") {
    return { error: `O valor passa do saldo devido em ${formatBRL(amount - doc.amountDue)}. Registrar ${formatBRL(amount - doc.amountDue)} como crédito do contato? Marque a opção e registre de novo.` };
  }
  await recordPayment(
    {
      documentId: String(fd.get("id")),
      amount,
      date,
      bankAccountId: String(fd.get("bankAccountId") ?? ""),
      reference: String(fd.get("reference") ?? ""),
      exchangeRate: Number(String(fd.get("exchangeRate") ?? "").replace(",", ".")) || null,
      excedenteComoCredito: fd.get("excedenteComoCredito") === "on", // spec 07 [X09]
    },
    u.name,
  );
  revalidatePath("/", "layout");
  return { ok: "Pagamento registrado e lançado no razão." };
});

export const estornarPagamento = sobreDocumento(async (_, id, n) => removePayment(id, n));

export const aplicarCredito = acao("ESCRITA", async (fd, u) => {
  const amount = parseBRL(String(fd.get("amount") ?? ""));
  if (!amount) return { error: "Informe o valor." };
  await allocateCredit(String(fd.get("id")), String(fd.get("invoiceId")), amount, u.name);
  revalidatePath("/", "layout");
  return { ok: "Crédito aplicado." };
});

export const adicionarNota = acao("ESCRITA", async (fd, u) => {
  const text = z.string().trim().max(...lim("observacao", "Texto")).min(1, "Escreva a nota.").parse(fd.get("text"));
  await prisma.history.create({ data: { documentId: String(fd.get("id")), userName: u.name, action: "Nota", detail: text } });
  revalidatePath("/", "layout");
  return { ok: "Nota adicionada." };
});

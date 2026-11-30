"use server";
// Actions de despesas. As regras ficam em src/lib/servicos/despesas.ts (spec 07): lançar, editar,
// enviar, aprovar, recusar com motivo, pagar (inclusive em massa) e excluir.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate, today } from "@/lib/contabil/datas";
import { aprovarDespesas, enviarDespesas, excluirDespesa, pagarDespesas, recusarDespesas, salvarDespesa as servicoSalvar } from "@/lib/servicos/despesas";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export const salvarDespesa = acao("ESCRITA", async (fd, u) => {
  const quem = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
  if (!quem.canClaimExpenses) throw new Error("Seu usuário não pode lançar despesas. Fale com o administrador.");
  const kind = s(fd, "kind") === "MILEAGE" ? "MILEAGE" : s(fd, "kind") === "CARD" ? "CARD" : "RECEIPT";
  const km = s(fd, "km") ? Number(s(fd, "km").replace(",", ".")) : null;
  const id = await servicoSalvar(
    {
      id: s(fd, "id") || null,
      userId: s(fd, "userId") || u.id, // spec 07: quem grava lança em nome de outro usuário
      kind,
      payee: s(fd, "payee"),
      description: s(fd, "description"),
      date: parseDate(s(fd, "date")) ?? (undefined as unknown as Date),
      amount: kind === "MILEAGE" ? null : parseBRL(s(fd, "amount")),
      km: kind === "MILEAGE" ? km : null,
      accountId: s(fd, "accountId"),
      reimbursable: fd.get("reimbursable") === "on",
      cardAccountId: kind === "CARD" ? s(fd, "cardAccountId") || null : null,
      projectId: s(fd, "projectId") || null,
      billable: fd.get("billable") === "on",
      contactId: s(fd, "contactId") || null,
      intent: s(fd, "intent") === "submit" ? "submit" : "draft",
    },
    { id: u.id, name: u.name },
  );
  revalidatePath("/", "layout");
  redirect(s(fd, "id") ? `/compras/despesas/${id}` : "/compras/despesas");
});

const pagamento = (fd: FormData) => ({ bankAccountId: s(fd, "bankAccountId"), date: fd.get("date") ? (parseDate(s(fd, "date")) ?? today()) : today() });

/** Uma despesa: enviar, aprovar (gera lançamento), recusar (com motivo), pagar (lança no banco), excluir. */
export const acaoDespesa = acao("ESCRITA", async (fd, u) => {
  const op = s(fd, "op");
  const id = s(fd, "id");
  const e = await prisma.expenseClaim.findUniqueOrThrow({ where: { id } });
  if (op === "enviar") {
    if (e.status !== "DRAFT") throw new Error("Só rascunhos podem ser enviados.");
    if (!(await enviarDespesas([id], u.name))) throw new Error("Informe o valor antes de enviar.");
  } else if (op === "aprovar") {
    if (e.status !== "SUBMITTED") throw new Error("Só despesas enviadas podem ser aprovadas.");
    await aprovarDespesas([id], u.name);
  } else if (op === "recusar") {
    if (e.status !== "SUBMITTED") throw new Error("Só despesas enviadas podem ser recusadas.");
    await recusarDespesas([id], s(fd, "motivo"), u.name);
  } else if (op === "pagar") {
    if (e.status !== "APPROVED") throw new Error("Só despesas aprovadas podem ser pagas.");
    await pagarDespesas([id], pagamento(fd), u.name);
    revalidatePath("/", "layout");
    return { ok: "Despesa paga." };
  } else if (op === "excluir") {
    await excluirDespesa(id);
    revalidatePath("/", "layout");
    redirect("/compras/despesas");
  }
  revalidatePath("/", "layout");
  return undefined;
});

/** Em massa [CP15]: aprovar todas, pagar todas (conta e data; um lançamento por solicitante), recusar com motivo. */
export const despesasEmMassa = acao("ESCRITA", async (fd, u) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione pelo menos uma despesa." };
  const op = s(fd, "op");
  let msg: string;
  if (op === "aprovar") msg = `${await aprovarDespesas(ids, u.name)} despesa(s) aprovada(s).`;
  else if (op === "pagar") {
    const r = await pagarDespesas(ids, pagamento(fd), u.name);
    msg = `${r.pagas} despesa(s) paga(s) em ${r.lancamentos} lançamento(s), um por solicitante.`;
  } else if (op === "recusar") msg = `${await recusarDespesas(ids, s(fd, "motivo"), u.name)} despesa(s) recusada(s).`;
  else if (op === "enviar") msg = `${await enviarDespesas(ids, u.name)} despesa(s) enviada(s) para aprovação.`;
  else return { error: "Ação desconhecida." };
  revalidatePath("/", "layout");
  return msg.startsWith("0 ") ? { error: `Nenhuma das selecionadas está no status certo para isso.` } : { ok: msg };
});

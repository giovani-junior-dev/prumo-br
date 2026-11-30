"use server";
// Actions de créditos de contato [X09] (spec 07): adiantamento, usar crédito, devolver e desfazer o uso.
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate, today } from "@/lib/contabil/datas";
import { alocarCredito, desfazerAlocacao, devolverCredito, receberAdiantamento } from "@/lib/servicos/creditos";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const valor = (fd: FormData) => parseBRL(s(fd, "amount")) ?? 0;

export const adiantamentoAcao = acao("ESCRITA", async (fd, u) => {
  const side = s(fd, "side") === "AP" ? "AP" : "AR";
  const date = parseDate(s(fd, "date")) ?? today();
  await receberAdiantamento({ contactId: s(fd, "contactId"), side, amount: valor(fd), date, bankAccountId: s(fd, "bankAccountId"), reference: s(fd, "reference") }, u.name);
  revalidatePath("/", "layout");
  return { ok: side === "AR" ? "Adiantamento recebido e lançado." : "Adiantamento pago e lançado." };
});

export const usarCreditoAcao = acao("ESCRITA", async (fd, u) => {
  await alocarCredito(s(fd, "creditId"), s(fd, "documentId"), valor(fd), u.name);
  revalidatePath("/", "layout");
  return { ok: "Crédito usado no documento." };
});

export const devolverCreditoAcao = acao("ESCRITA", async (fd, u) => {
  const date = parseDate(s(fd, "date")) ?? today();
  await devolverCredito(s(fd, "creditId"), { amount: valor(fd), date, bankAccountId: s(fd, "bankAccountId") }, u.name);
  revalidatePath("/", "layout");
  return { ok: "Devolução lançada pelo banco." };
});

export const desfazerAlocacaoAcao = acao("ESCRITA", async (fd, u) => {
  await desfazerAlocacao(s(fd, "allocationId"), u.name);
  revalidatePath("/", "layout");
  return { ok: "Uso do crédito desfeito." };
});

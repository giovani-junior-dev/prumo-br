"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao, type ActionState } from "@/lib/acao";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";
import { parseBRL } from "@/lib/contabil/dinheiro";
import { parseDate } from "@/lib/contabil/datas";
import { postBankTransaction } from "@/lib/contabil/razao";
import { createJournal } from "@/lib/servicos/razao";
import { importStatement, reconcileCreate, reconcileMatch, reconcileTransfer, unreconcile } from "@/lib/servicos/banco";
import { lim } from "@/lib/limites";
import {
  arquivarContaBancaria as servicoArquivarConta,
  criarContaBancaria as servicoCriarConta,
  editarContaBancaria as servicoEditarConta,
  excluirContaBancaria as servicoExcluirConta,
  excluirLinhaExtrato as servicoExcluirLinha,
  transferirEntreContas as servicoTransferir,
} from "@/lib/servicos/banco";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

function done(msg: string): ActionState {
  revalidatePath("/", "layout");
  return { ok: msg };
}

export const conciliar = acao("ESCRITA", async (fd, u) => {
  const target = s(fd, "target");
  if (!target) return { error: "Escolha um documento ou lançamento para conciliar." };
  const [kind, id] = target.split(":");
  await reconcileMatch(s(fd, "lineId"), kind as "DOCUMENT" | "TRANSACTION" | "BATCH", id, u.name);
  return done("Conciliado.");
});

export const criarNaConciliacao = acao("ESCRITA", async (fd) => {
  await reconcileCreate(s(fd, "lineId"), {
    accountId: s(fd, "accountId"),
    contactId: s(fd, "contactId") || null,
    description: s(fd, "description"),
    taxRateId: s(fd, "taxRateId") || null,
    tracking1Id: s(fd, "tracking1Id") || null,
    tracking2Id: s(fd, "tracking2Id") || null,
  });
  return done("Lançamento criado e conciliado.");
});

export const transferirNaConciliacao = acao("ESCRITA", async (fd) => {
  await reconcileTransfer(s(fd, "lineId"), s(fd, "otherBankId"));
  return done("Transferência registrada e conciliada.");
});

export const comentarLinha = acao("ESCRITA", async (fd) => {
  await prisma.statementLine.update({ where: { id: s(fd, "lineId") }, data: { comment: s(fd, "comment") } });
  return done("Comentário salvo.");
});

export const desfazerConciliacao = acao("ESCRITA", async (fd) => {
  await unreconcile(s(fd, "lineId"));
  return done("Conciliação desfeita.");
});

export const importarExtrato = acao("ESCRITA", async (fd) => {
  const bankId = s(fd, "bankId");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo OFX ou CSV." };
  if (passaDoLimiteArquivo([file], LIMITES_ARQUIVO.extrato)) return { error: LIMITES_ARQUIVO.extrato.mensagem };
  const buf = Buffer.from(await file.arrayBuffer());
  let text = buf.toString("utf8");
  if (text.includes("�")) text = buf.toString("latin1");
  const r = await importStatement(bankId, file.name, text);
  const msg = `${r.created} linhas importadas${r.skipped ? `, ${r.skipped} repetidas ignoradas` : ""}.`;
  revalidatePath("/", "layout");
  redirect(`/contabilidade/bancos/${bankId}/conciliar?msg=${encodeURIComponent(msg)}`);
});

/** Recebimento ou pagamento direto (sem fatura), lançado no razão. */
export const novaTransacao = acao("ESCRITA", async (fd) => {
  const bank = await prisma.bankAccount.findUniqueOrThrow({ where: { id: s(fd, "bankId") } });
  const amount = parseBRL(s(fd, "amount"));
  const date = parseDate(s(fd, "date"));
  if (!amount || amount <= 0) return { error: "Informe o valor." };
  if (!date) return { error: "Informe a data." };
  const signed = s(fd, "direction") === "in" ? amount : -amount;
  const accountId = z.string().max(...lim("id", "Conta")).min(1, "Escolha a conta.").parse(s(fd, "accountId"));
  await prisma.$transaction((tx) =>
    createJournal(tx, {
      date,
      narration: s(fd, "description") || (signed > 0 ? "Recebimento" : "Pagamento"),
      sourceType: "BANK",
      lines: postBankTransaction({ amount: signed, bankAccountId: bank.accountId, accountId, contactId: s(fd, "contactId") || null, description: s(fd, "description") }),
    }),
  );
  return done("Transação lançada.");
});

export const novaContaBancaria = acao("ADMIN", async (fd) => {
  const name = z.string().max(...lim("nome", "Nome")).min(3, "Informe o nome da conta.").parse(s(fd, "name"));
  await servicoCriarConta({ name, bankName: s(fd, "bankName"), agency: s(fd, "agency"), number: s(fd, "number"), openingBalance: parseBRL(s(fd, "opening")) ?? 0 });
  return done("Conta bancária criada.");
});

// ==== spec 08 ====

export const editarContaBancaria = acao("ADMIN", async (fd) => {
  await servicoEditarConta(s(fd, "id"), {
    name: s(fd, "name"),
    bankName: s(fd, "bankName"),
    agency: s(fd, "agency"),
    number: s(fd, "number"),
    // spec 07: dados da remessa CNAB (só quando o formulário manda os campos)
    ...(fd.has("bankCode") ? { bankCode: s(fd, "bankCode"), cnabAgreement: s(fd, "cnabAgreement"), cnabCompanyCode: s(fd, "cnabCompanyCode"), pixKey: s(fd, "pixKey") } : {}),
  });
  return done("Conta bancária salva.");
});

export const excluirContaBancaria = acao("ADMIN", async (fd) => {
  await servicoExcluirConta(s(fd, "id"));
  return done("Conta bancária excluída.");
});

export const arquivarContaBancaria = acao("ADMIN", async (fd) => {
  await servicoArquivarConta(s(fd, "id"));
  return done("Pronto.");
});

export const excluirLinhaExtrato = acao("ESCRITA", async (fd) => {
  await servicoExcluirLinha(s(fd, "lineId"));
  return done("Linha do extrato excluída.");
});

export const transferir = acao("ESCRITA", async (fd) => {
  const date = parseDate(s(fd, "date"));
  if (!date) return { error: "Informe a data." };
  await servicoTransferir({ fromBankId: s(fd, "fromBankId"), toBankId: s(fd, "toBankId"), date, amount: parseBRL(s(fd, "amount")) ?? 0, reference: s(fd, "reference") });
  revalidatePath("/", "layout");
  redirect(`/contabilidade/bancos/${s(fd, "fromBankId")}/transacoes`);
});

"use server";
// Editar painel: cada usuário (inclusive leitura) monta o próprio início (spec 12, I10/X24).
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { OPERACOES, type OperacaoPainel } from "@/lib/painel/cartoes";
import { alterarPainel, restaurarPainel } from "@/lib/servicos/painel";

export const editarPainel = acao("TODOS", async (fd, u) => {
  const op = String(fd.get("op") ?? "") as OperacaoPainel;
  if (!OPERACOES.includes(op)) return { error: "Operação inválida." };
  await alterarPainel(u.id, op, String(fd.get("id") ?? ""));
  revalidatePath("/");
  revalidatePath("/painel/personalizar");
  return { ok: "Painel atualizado." };
});

export const restaurarPainelPadrao = acao("TODOS", async (_fd, u) => {
  await restaurarPainel(u.id);
  revalidatePath("/");
  revalidatePath("/painel/personalizar");
  return { ok: "Painel restaurado." };
});

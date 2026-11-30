"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { acao } from "@/lib/acao";
import { parseDate } from "@/lib/contabil/datas";
import { confirmarImportacao, previaImportacao, type Previa } from "@/lib/importar/servidor";
import { configImportacaoProdutos, criarCategoria, excluirCategoria, moverParaCategoria, renomearCategoria } from "@/lib/servicos/produtos";
import { anularAjuste, efetivarAjuste, excluirAjuste, salvarAjuste } from "@/lib/servicos/estoque";
import { lim } from "@/lib/limites";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// ---------- Categorias [X01] ----------

export const criarCategoriaAcao = acao("ESCRITA", async (fd) => {
  const c = await criarCategoria(s(fd, "name"));
  revalidatePath("/vendas/produtos");
  return { ok: `Categoria ${c.name} criada.` };
});

export const renomearCategoriaAcao = acao("ESCRITA", async (fd) => {
  await renomearCategoria(s(fd, "id"), s(fd, "name"));
  revalidatePath("/vendas/produtos");
  return { ok: "Categoria renomeada." };
});

export const excluirCategoriaAcao = acao("ESCRITA", async (fd) => {
  const n = await excluirCategoria(s(fd, "id"));
  revalidatePath("/vendas/produtos");
  return { ok: `Categoria excluída; ${n} item(ns) ficaram sem categoria.` };
});

/** Ação em massa da lista: "Mover para categoria" (vazio tira a categoria). */
export const moverCategoriaAcao = acao("ESCRITA", async (fd) => {
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { error: "Selecione pelo menos um item." };
  const cat = await moverParaCategoria(ids, s(fd, "categoryId") || null);
  revalidatePath("/vendas/produtos");
  return { ok: cat ? `${ids.length} item(ns) movido(s) para ${cat.name}.` : `${ids.length} item(ns) sem categoria.` };
});

// ---------- Importação [V31] ----------

/** Passo 2 do importador: prévia sem gravar. */
export const previaProdutos = acao<{ previa: Previa }>("ESCRITA", async (fd) => ({ previa: await previaImportacao(fd, await configImportacaoProdutos()) }));

export const importarProdutos = acao("ESCRITA", async (fd) => {
  const r = await confirmarImportacao(fd, await configImportacaoProdutos());
  if (r?.ok) revalidatePath("/vendas/produtos");
  return r;
});

// ---------- Ajuste de estoque [X02] ----------

const linhasSchema = z.array(z.object({ itemId: z.string().max(...lim("id", "Item")), quantityAfter: z.number(), unitCost: z.number() }));

/** Grava o ajuste da grade (JSON em `linhas`); `efetivar=1` efetiva na mesma transação. */
export const salvarAjusteAcao = acao("ESCRITA", async (fd) => {
  let linhas: z.infer<typeof linhasSchema>;
  try {
    linhas = linhasSchema.parse(JSON.parse(s(fd, "linhas") || "[]"));
  } catch {
    return { error: "Linhas do ajuste inválidas." };
  }
  const date = parseDate(s(fd, "date"));
  if (!date) return { error: "Informe a data do ajuste." };
  const efetivar = s(fd, "efetivar") === "1";
  await salvarAjuste({ id: s(fd, "id") || undefined, date, reason: s(fd, "reason"), linhas }, efetivar);
  revalidatePath("/vendas/produtos");
  redirect(`/vendas/produtos/ajustes?aba=${efetivar ? "efetivados" : "rascunhos"}`);
});

export const efetivarAjusteAcao = acao("ESCRITA", async (fd) => {
  await efetivarAjuste(s(fd, "id"));
  revalidatePath("/vendas/produtos");
  return { ok: "Ajuste efetivado." };
});

export const anularAjusteAcao = acao("ESCRITA", async (fd) => {
  await anularAjuste(s(fd, "id"));
  revalidatePath("/vendas/produtos");
  return { ok: "Ajuste anulado; estoque e lançamento desfeitos." };
});

export const excluirAjusteAcao = acao("ESCRITA", async (fd) => {
  await excluirAjuste(s(fd, "id"));
  revalidatePath("/vendas/produtos");
  return { ok: "Rascunho excluído." };
});

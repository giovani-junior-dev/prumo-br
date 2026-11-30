"use server";
import { revalidatePath } from "next/cache";
import { acao } from "@/lib/acao";
import { alternarCategoria, alternarOpcao, criarCategoria, criarOpcao, renomearCategoria, renomearOpcao } from "@/lib/servicos/rastreio";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const pronto = (ok: string) => {
  revalidatePath("/", "layout");
  return { ok };
};

/** Cria (sem id) ou renomeia (com id) uma categoria. */
export const salvarCategoria = acao("ADMIN", async (fd) => {
  const id = s(fd, "id");
  if (id) await renomearCategoria(id, s(fd, "name"));
  else await criarCategoria(s(fd, "name"));
  return pronto(id ? "Categoria renomeada." : "Categoria criada.");
});

export const alternarCategoriaAcao = acao("ADMIN", async (fd) => {
  const c = await alternarCategoria(s(fd, "id"));
  return pronto(c.active ? "Categoria ativada." : "Categoria arquivada.");
});

/** Cria (com categoryId) ou renomeia (com id) uma opção. */
export const salvarOpcao = acao("ADMIN", async (fd) => {
  const id = s(fd, "id");
  if (id) await renomearOpcao(id, s(fd, "name"));
  else await criarOpcao(s(fd, "categoryId"), s(fd, "name"));
  return pronto(id ? "Opção renomeada." : "Opção criada.");
});

export const alternarOpcaoAcao = acao("ADMIN", async (fd) => {
  const o = await alternarOpcao(s(fd, "id"));
  return pronto(o.active ? "Opção reativada." : "Opção arquivada.");
});

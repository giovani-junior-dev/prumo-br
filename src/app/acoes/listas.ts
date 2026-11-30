"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { canWrite } from "@/lib/permissoes";
import { chaveColunas, limparQuery } from "@/lib/servicos/listas";
import { LIMITES, caber, lim } from "@/lib/limites";

// Visões e colunas são pessoais: qualquer usuário logado salva as suas. Compartilhar com todos exige
// perfil que grava (ADMIN ou FINANCEIRO).

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const nome = (fd: FormData) => z.string().min(2, "Dê um nome à visão.").max(...lim("nomeCurto", "Nome")).parse(s(fd, "nome"));
const lista = (fd: FormData) => z.string().regex(/^[\w:.-]{2,60}$/, "Lista inválida.").parse(s(fd, "lista"));

/** Visão do próprio usuário, ou erro. */
async function minha(id: string, userId: string) {
  const v = await prisma.savedView.findUnique({ where: { id } });
  if (!v) throw new Error("Visão não encontrada.");
  if (v.userId !== userId) throw new Error("Só quem criou a visão pode alterá-la.");
  return v;
}

export const salvarVisao = acao("TODOS", async (fd, u) => {
  const shared = fd.get("compartilhada") === "on";
  if (shared && !canWrite(u.role)) return { error: "Seu perfil é somente leitura." };
  await prisma.savedView.create({ data: { userId: u.id, list: lista(fd), name: nome(fd), query: limparQuery(s(fd, "query")), shared } });
  revalidatePath("/", "layout");
  return { ok: "Visão salva." };
});

export const renomearVisao = acao("TODOS", async (fd, u) => {
  const v = await minha(s(fd, "id"), u.id);
  await prisma.savedView.update({ where: { id: v.id }, data: { name: nome(fd) } });
  revalidatePath("/", "layout");
  return { ok: "Visão renomeada." };
});

export const duplicarVisao = acao("TODOS", async (fd, u) => {
  const v = await prisma.savedView.findUnique({ where: { id: s(fd, "id") } });
  if (!v || (v.userId !== u.id && !v.shared)) return { error: "Visão não encontrada." };
  await prisma.savedView.create({ data: { userId: u.id, list: v.list, name: caber(`${v.name} (cópia)`, LIMITES.nomeCurto), query: v.query, shared: false } });
  revalidatePath("/", "layout");
  return { ok: "Visão duplicada." };
});

export const excluirVisao = acao("TODOS", async (fd, u) => {
  const v = await minha(s(fd, "id"), u.id);
  await prisma.savedView.delete({ where: { id: v.id } });
  revalidatePath("/", "layout");
  return { ok: "Visão excluída." };
});

/** Liga ou desliga o compartilhamento da visão com todos os usuários. */
export const compartilharVisao = acao("ESCRITA", async (fd, u) => {
  const v = await minha(s(fd, "id"), u.id);
  await prisma.savedView.update({ where: { id: v.id }, data: { shared: !v.shared } });
  revalidatePath("/", "layout");
  return { ok: v.shared ? "Visão só sua de novo." : "Visão compartilhada com todos." };
});

export const salvarColunas = acao("TODOS", async (fd, u) => {
  const key = chaveColunas(lista(fd));
  const colunas = fd.getAll("colunas").map(String).filter((c) => /^\w{1,30}$/.test(c));
  const value = JSON.stringify(colunas);
  await prisma.userPreference.upsert({ where: { userId_key: { userId: u.id, key } }, create: { userId: u.id, key, value }, update: { value } });
  revalidatePath("/", "layout");
  return { ok: "Colunas salvas." };
});

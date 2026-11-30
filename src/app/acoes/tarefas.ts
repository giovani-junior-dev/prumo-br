"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { friendlyError, type ActionState } from "@/lib/acao";
import { requireWrite } from "@/lib/permissoes";
import { conferirLimites, lim } from "@/lib/limites";

export async function criarTarefa(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    const u = await requireWrite();
    const title = z.string().trim().max(...lim("assunto", "Título")).min(2, "Escreva a tarefa.").parse(fd.get("title"));
    await prisma.task.create({ data: { title, userId: u.id } });
    revalidatePath("/");
    return { ok: "Tarefa criada." };
  } catch (e) {
    return friendlyError(e);
  }
}

/** Só mexe em tarefa do próprio usuário; de outro usuário é tratada como inexistente. */
async function minhaTarefa(fd: FormData) {
  const u = await requireWrite();
  const t = await prisma.task.findFirst({ where: { id: String(fd.get("id") ?? ""), userId: u.id } });
  if (!t) throw new Error("Tarefa não encontrada.");
  return t;
}

export async function concluirTarefa(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    const t = await minhaTarefa(fd);
    await prisma.task.update({ where: { id: t.id }, data: { done: true } });
    revalidatePath("/");
    return undefined;
  } catch (e) {
    return friendlyError(e);
  }
}

export async function excluirTarefa(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    const t = await minhaTarefa(fd);
    await prisma.task.delete({ where: { id: t.id } });
    revalidatePath("/");
    return undefined;
  } catch (e) {
    return friendlyError(e);
  }
}

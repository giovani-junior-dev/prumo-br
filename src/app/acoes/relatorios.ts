"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { acao, friendlyError, type ActionState } from "@/lib/acao";
import { conferirLimites, lim } from "@/lib/limites";
import { z } from "zod";

export async function alternarFavorito(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    conferirLimites(fd);
    const u = await currentUser();
    const slug = String(fd.get("slug"));
    const key = { userId_slug: { userId: u.id, slug } };
    const cur = await prisma.reportFavorite.findUnique({ where: key });
    if (cur) await prisma.reportFavorite.delete({ where: key });
    else await prisma.reportFavorite.create({ data: { userId: u.id, slug } });
    revalidatePath("/relatorios", "layout");
    return undefined;
  } catch (e) {
    return friendlyError(e);
  }
}

/** Nota livre do usuário para um relatório e período. Texto vazio apaga a nota. Nota é pessoal: sem AuditLog. */
export const salvarNotaRelatorio = acao("ESCRITA", async (fd, u) => {
  const slug = String(fd.get("slug") ?? "").trim();
  const period = String(fd.get("periodo") ?? "").trim() || "padrao";
  const text = z.string().trim().max(...lim("notaRelatorio", "Nota")).parse(String(fd.get("texto") ?? ""));
  if (!slug) return { error: "Relatório não informado." };
  const key = { userId_slug_period: { userId: u.id, slug, period } };
  if (!text) await prisma.reportNote.deleteMany({ where: { userId: u.id, slug, period } });
  else await prisma.reportNote.upsert({ where: key, create: { userId: u.id, slug, period, text }, update: { text } });
  revalidatePath(`/relatorios/${slug}`);
  return { ok: "Nota salva." };
});

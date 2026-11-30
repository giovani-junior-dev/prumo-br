import { prisma } from "@/lib/db";

/** Nota que o usuário escreveu para o relatório naquele período ("" quando não há). */
export async function reportNoteFor(userId: string, slug: string, period: string): Promise<string> {
  const n = await prisma.reportNote.findUnique({ where: { userId_slug_period: { userId, slug, period } } });
  return n?.text ?? "";
}

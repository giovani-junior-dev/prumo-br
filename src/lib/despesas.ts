// Quem pode lançar despesa: papel que grava e permissão própria (User.canClaimExpenses, spec 03).
import { prisma } from "@/lib/db";
import { canWrite, type CurrentUser } from "@/lib/permissoes";

export { ROTA_NOVA_DESPESA } from "@/lib/atalhos";

export async function podeLancarDespesa(u: Pick<CurrentUser, "id" | "role">): Promise<boolean> {
  if (!canWrite(u.role)) return false;
  const r = await prisma.user.findUnique({ where: { id: u.id }, select: { canClaimExpenses: true } });
  return r?.canClaimExpenses ?? false;
}

import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { budgetToCsv } from "@/lib/contabil/orcamento";
import { csvResponse } from "@/lib/exportar";
import { budgetAccounts, budgetGrid } from "@/lib/servicos/relatorios/orcamento";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const { id } = await params;
  const b = await prisma.budget.findUnique({ where: { id } });
  if (!b) return new Response("Orçamento não encontrado", { status: 404 });
  const csv = budgetToCsv(await budgetGrid(b.id), await budgetAccounts());
  return csvResponse(csv, `orcamento-${b.year}`);
}

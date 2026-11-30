import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { csvResponse, toCsv } from "@/lib/exportar";
import { TYPE_LABEL } from "@/lib/rotulos";

export async function GET() {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const accs = await prisma.account.findMany({ orderBy: { code: "asc" }, include: { taxRate: true } });
  return csvResponse(toCsv(["Código", "Nome", "Tipo", "Imposto", "Arquivada"], accs.map((a) => [a.code, a.name, TYPE_LABEL[a.type], a.taxRate?.name ?? "", a.archived ? "Sim" : "Não"])), "plano-de-contas");
}

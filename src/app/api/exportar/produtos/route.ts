import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { csvResponse, toCsv } from "@/lib/exportar";

export async function GET() {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const items = await prisma.item.findMany({ orderBy: { code: "asc" }, include: { category: true } });
  return csvResponse(
    toCsv(["Código", "Nome", "Categoria", "Preço de custo", "Preço de venda", "Quantidade", "Ativo"], items.map((i) => [i.code, i.name, i.category?.name ?? "", i.costPrice, i.salePrice, i.tracked ? i.quantityOnHand.toLocaleString("pt-BR") : "", i.active ? "Sim" : "Não"])),
    "produtos-e-servicos",
  );
}

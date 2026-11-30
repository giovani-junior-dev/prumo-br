import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { csvResponse } from "@/lib/exportar";
import { csvContatos } from "@/lib/servicos/importar-contatos";

/** CSV dos contatos com a aba, a busca e os filtros da lista (mesmas colunas do importador). */
export async function GET(req: Request) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  return csvResponse(await csvContatos(sp), "contatos");
}

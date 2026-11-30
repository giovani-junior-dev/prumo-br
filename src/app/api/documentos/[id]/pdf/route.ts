import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { pdfResponse } from "@/lib/exportar";
import { dadosPdf } from "@/lib/documentos/pdf";
import { documentToPdf } from "@/lib/exportar";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const { id } = await params;
  const dados = await dadosPdf(id);
  if (!dados) return new Response("Documento não encontrado", { status: 404 });
  return pdfResponse(await documentToPdf(dados), dados.number);
}

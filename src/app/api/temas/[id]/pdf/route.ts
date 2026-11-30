import { requireApi } from "@/lib/permissoes";
import { pdfResponse } from "@/lib/exportar";
import { pdfDePrevia } from "@/lib/documentos/pdf";

/** Prévia do tema em PDF, com dados de exemplo e a data de hoje [V17]. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApi(["ADMIN"]);
  if (user instanceof Response) return user;
  const { id } = await params;
  return pdfResponse(await pdfDePrevia(id), "previa-do-tema");
}

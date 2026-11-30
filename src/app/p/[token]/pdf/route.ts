// PDF público do documento [V22]: sem login, só com o token do link ativo.
import { pdfResponse } from "@/lib/exportar";
import { abrirLink } from "@/lib/servicos/link-publico";
import { pdfDoDocumento } from "@/lib/documentos/pdf";

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await abrirLink(token, { contar: false });
  if (!r) return new Response("Link inválido ou revogado.", { status: 404 });
  return pdfResponse(await pdfDoDocumento(r.doc.id), r.doc.number);
}

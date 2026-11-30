// Spec 13 [Z2]: arquivo de remessa de cobrança já gerado, para baixar de novo (só quem grava).
import { prisma } from "@/lib/db";
import { requireApi, WRITE_ROLES } from "@/lib/permissoes";
import { contentDisposition } from "@/lib/exportar";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApi(WRITE_ROLES);
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await prisma.remessaCobranca.findUnique({ where: { id } });
  if (!r) return new Response("Remessa não encontrada.", { status: 404 });
  const nome = `cobranca-${String(r.numero).padStart(6, "0")}.rem`;
  return new Response(r.conteudo, { headers: { "Content-Type": "text/plain; charset=us-ascii", "Content-Disposition": contentDisposition("attachment", nome) } });
}

// PDF do extrato do cliente [V08]: ?tipo=ATIVIDADE|ABERTO&inicio=aaaa-mm-dd&fim=aaaa-mm-dd
import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { pdfResponse } from "@/lib/exportar";
import { addDays, parseDate, startOfMonth, today } from "@/lib/contabil/datas";
import { pdfDoExtrato } from "@/lib/servicos/cobranca";

export async function GET(req: Request, { params }: { params: Promise<{ contactId: string }> }) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const { contactId } = await params;
  const sp = new URL(req.url).searchParams;
  const c = await prisma.contact.findUnique({ where: { id: contactId }, select: { id: true } });
  if (!c) return new Response("Contato não encontrado", { status: 404 });
  const hoje = today();
  const inicio = parseDate(sp.get("inicio")) ?? startOfMonth(addDays(hoje, -30));
  const fim = parseDate(sp.get("fim")) ?? hoje;
  const tipo = sp.get("tipo") === "ABERTO" ? "ABERTO" : "ATIVIDADE";
  return pdfResponse(await pdfDoExtrato(contactId, tipo, inicio, fim), `extrato-${tipo.toLowerCase()}`);
}

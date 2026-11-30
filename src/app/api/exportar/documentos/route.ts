import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { csvResponse, toCsv } from "@/lib/exportar";
import { formatDate, today } from "@/lib/contabil/datas";
import { displayStatus, statusLabel } from "@/lib/contabil/status";
import { filtroDocumentos, LIST_KINDS, type ListKind } from "@/lib/documentos/filtro";

export async function GET(req: Request) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const tipo: ListKind = LIST_KINDS.includes(sp.tipo as ListKind) ? (sp.tipo as ListKind) : "INVOICE";
  const { where } = filtroDocumentos(tipo, sp);
  const docs = await prisma.document.findMany({ where, include: { contact: true }, orderBy: [{ issueDate: "desc" }, { number: "desc" }] });
  const hoje = today();
  const rows = docs.map((d) => [d.number, d.reference, d.contact.name, formatDate(d.issueDate), formatDate(d.dueDate), d.subtotal, d.taxTotal, d.total, d.amountPaid, d.amountDue, statusLabel(d.type, displayStatus(d, hoje)).label]);
  return csvResponse(toCsv(["Número", "Referência", "Contato", "Emissão", "Vencimento", "Subtotal", "Impostos", "Total", "Pago", "Devido", "Status"], rows), `documentos-${tipo.toLowerCase()}`);
}

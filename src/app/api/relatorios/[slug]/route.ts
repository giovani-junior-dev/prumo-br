import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { buildReport } from "@/lib/servicos/relatorios";
import { registroDoRelatorioExiste } from "@/app/(app)/relatorios/[slug]/parametros";
import { csvResponse, pdfResponse, reportToCsv, reportToPdf } from "@/lib/exportar";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const { slug } = await params;
  const url = new URL(req.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  if (!(await registroDoRelatorioExiste(slug, sp))) return new Response("Registro do relatório não encontrado", { status: 404 });
  const report = await buildReport(slug, sp);
  if (!report) return new Response("Relatório não encontrado", { status: 404 });
  if (sp.formato === "pdf") {
    const company = await prisma.company.findFirst();
    return pdfResponse(await reportToPdf(report, company?.legalName ?? ""), slug);
  }
  return csvResponse(reportToCsv(report), slug);
}

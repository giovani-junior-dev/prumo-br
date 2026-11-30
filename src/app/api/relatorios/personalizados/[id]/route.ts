import { ALL_ROLES, requireApi } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { csvResponse, pdfResponse, reportToCsv, reportToPdf } from "@/lib/exportar";
import { buildCustomReport, canSeeCustom } from "@/lib/servicos/relatorios/personalizados";
import { lerLogo } from "@/lib/logo";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApi(ALL_ROLES);
  if (user instanceof Response) return user;
  const { id } = await params;
  const cr = await prisma.customReport.findUnique({ where: { id } });
  if (!cr || !canSeeCustom(cr, user.id)) return new Response("Relatório não encontrado", { status: 404 });
  const report = await buildCustomReport(id);
  if (new URL(req.url).searchParams.get("formato") === "pdf") {
    const company = await prisma.company.findFirst();
    return pdfResponse(await reportToPdf(report, company?.legalName ?? "", report.logo ? await lerLogo() : null), `relatorio-${id}`);
  }
  return csvResponse(reportToCsv(report), `relatorio-${id}`);
}

// Filtros dos relatórios com o regime padrão da empresa (Company.reportBasis, spec 03).
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { parseReportParams, type Basis, type ReportParams } from "@/lib/relatorios/parametros";

/** Regime padrão da empresa: ACCRUAL (competência) ou CASH (caixa). */
export async function regimePadrao(): Promise<Basis> {
  const c = await prisma.company.findFirst({ select: { reportBasis: true } });
  return c?.reportBasis === "CASH" ? "CASH" : "ACCRUAL";
}

/** Lê os filtros da URL; sem `regime`, vale o padrão da empresa. */
export async function lerParams(p: Record<string, string | string[] | undefined>): Promise<ReportParams> {
  return parseReportParams(p, { today: today(), basis: await regimePadrao() });
}

// Relatórios personalizados [R21, X21]: relatório base + filtros salvos + layout.
import { prisma } from "@/lib/db";
import { aplicarLayout, parseLayout } from "@/lib/relatorios/layout";
import { buildReport, REPORTS, type Report } from "@/lib/servicos/relatorios";

export const CUSTOM_STATUS_LABEL: Record<string, string> = { DRAFT: "Rascunho", PUBLISHED: "Publicado", ARCHIVED: "Arquivado" };

/** Relatórios que podem virar personalizados: os que montam um Report (não as telas próprias). */
export function customizableReports() {
  return REPORTS.filter((r) => r.slug !== "fluxo-de-caixa" && r.slug !== "orcamentos" && r.slug !== "indicadores" && r.slug !== "personalizados" && r.slug !== "agendados");
}

/** Rascunhos só do autor; publicados e arquivados de todos. */
export function listCustomReports(userId: string, status: string) {
  return prisma.customReport.findMany({
    where: status === "DRAFT" ? { status, createdBy: userId } : { status },
    orderBy: { updatedAt: "desc" },
  });
}

export function canSeeCustom(cr: { status: string; createdBy: string }, userId: string) {
  return cr.status !== "DRAFT" || cr.createdBy === userId;
}

export function paramsOf(query: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(query).entries());
}

/** Relatório base com os filtros salvos, antes do layout (a prévia aplica o layout no navegador). */
export async function baseReportOf(cr: { baseSlug: string; params: string; name: string }): Promise<Report> {
  const r = await buildReport(cr.baseSlug, paramsOf(cr.params));
  if (!r) throw new Error("Relatório base não existe mais.");
  return { ...r, title: cr.name };
}

export async function buildCustomReport(id: string): Promise<Report> {
  const cr = await prisma.customReport.findUniqueOrThrow({ where: { id } });
  return aplicarLayout(await baseReportOf(cr), parseLayout(cr.layout));
}

import { notFound } from "next/navigation";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { excluirPersonalizado, statusPersonalizado } from "@/app/acoes/personalizados";
import { parseLayout } from "@/lib/relatorios/layout";
import { REPORTS } from "@/lib/servicos/relatorios";
import type { FilterKind } from "@/lib/servicos/relatorios/registro";
import { baseReportOf, canSeeCustom, CUSTOM_STATUS_LABEL } from "@/lib/servicos/relatorios/personalizados";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionButton } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { GenericFilters } from "@/components/relatorios/filtros-genericos";
import { LayoutEditor } from "@/components/relatorios/editor-layout";

// Filtros dos 7 relatórios originais, que não usam a lista do registro.
const LEGACY_FILTERS: Record<string, FilterKind[]> = {
  dre: ["periodo", "comparar", "regime", "rastreio"],
  balanco: ["data", "regime", "rastreio"],
  balancete: ["data", "regime", "rastreio"],
  "contas-a-receber": ["data"],
  "contas-a-pagar": ["data"],
  razao: ["periodo"],
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cr = await prisma.customReport.findUnique({ where: { id } });
  return { title: cr ? `Personalizado · ${cr.name}` : "Relatório personalizado" };
}

export default async function EditorPersonalizado({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await currentUser();
  const cr = await prisma.customReport.findUnique({ where: { id } });
  if (!cr || !canSeeCustom(cr, user.id)) notFound();
  const write = canWrite(user.role);
  // Filtros da URL (ao clicar em Atualizar) substituem os salvos na prévia; Salvar grava os da prévia.
  const query = Object.keys(sp).length ? new URLSearchParams(sp).toString() : cr.params;
  const current = Object.fromEntries(new URLSearchParams(query).entries());
  const base = await baseReportOf({ ...cr, params: query });
  const meta = REPORTS.find((r) => r.slug === cr.baseSlug);
  const kinds = meta?.filters ?? LEGACY_FILTERS[cr.baseSlug] ?? [];
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Relatórios", href: "/relatorios" },
          { label: "Personalizados", href: "/relatorios/personalizados" },
        ]}
        title={cr.name}
        sub={`${meta?.title ?? cr.baseSlug} · ${CUSTOM_STATUS_LABEL[cr.status] ?? cr.status}`}
        actions={
          <>
            <Button asChild variant="outline">
              <a href={`/api/relatorios/personalizados/${cr.id}?formato=csv`}>
                <FileSpreadsheet /> CSV
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={`/api/relatorios/personalizados/${cr.id}?formato=pdf`} target="_blank" rel="noreferrer">
                <FileDown /> PDF
              </a>
            </Button>
            {write && (
              <Button asChild variant="outline">
                <a href="/relatorios/agendados">Agendar envio</a>
              </Button>
            )}
            {write && cr.status !== "PUBLISHED" && (
              <ActionButton action={statusPersonalizado} fields={{ id: cr.id, status: "PUBLISHED" }}>
                Publicar
              </ActionButton>
            )}
            {write && cr.status === "PUBLISHED" && (
              <ActionButton action={statusPersonalizado} fields={{ id: cr.id, status: "DRAFT" }}>
                Voltar para rascunho
              </ActionButton>
            )}
            {write && cr.status !== "ARCHIVED" && (
              <ActionButton action={statusPersonalizado} fields={{ id: cr.id, status: "ARCHIVED" }}>
                Arquivar
              </ActionButton>
            )}
            {write && (
              <ActionButton action={excluirPersonalizado} fields={{ id: cr.id }} variant="ghost" confirm="Excluir este relatório personalizado?">
                Excluir
              </ActionButton>
            )}
          </>
        }
      />
      <Page className="space-y-4">
        {kinds.length > 0 && (
          <form className="card flex flex-wrap items-end gap-3 px-4 py-3">
            <GenericFilters kinds={kinds} sp={current} />
            <Button type="submit" variant="outline">
              Atualizar prévia
            </Button>
          </form>
        )}
        <LayoutEditor id={cr.id} name={cr.name} params={query} base={base} initial={parseLayout(cr.layout)} canWrite={write} />
      </Page>
    </>
  );
}

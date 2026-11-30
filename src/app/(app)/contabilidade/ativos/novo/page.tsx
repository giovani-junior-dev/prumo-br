import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { AtivoForm } from "@/components/ativos/ativo-form";
import { salvarAtivo } from "@/app/acoes/ativos";

export const metadata = { title: "Novo ativo" };

export default async function NovoAtivo() {
  await exigirEscrita("/contabilidade/ativos");
  const tipos = await prisma.assetType.findMany({ orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader crumbs={[{ label: "Ativo imobilizado", href: "/contabilidade/ativos" }]} title="Novo ativo" />
      <Page>
        <AtivoForm
          action={salvarAtivo}
          tipos={tipos}
          cancelHref="/contabilidade/ativos"
          ativo={{ name: "", description: "", serial: "", typeId: "", purchaseDate: toInput(today()), purchasePrice: "", startDate: "", warrantyUntil: "", method: "STRAIGHT_LINE", rate: "", lifeMonths: "", averaging: "FULL_MONTH", residual: "" }}
        />
      </Page>
    </>
  );
}

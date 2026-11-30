import { categoriasParaForm } from "@/lib/servicos/rastreio";
import { prisma } from "@/lib/db";
import { toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page } from "@/components/ui/misc";
import { JournalForm } from "@/components/contabilidade/lancamento-form";
import { exigirEscrita } from "@/lib/permissoes";

export const metadata = { title: "Novo lançamento manual" };

export default async function NovoLancamento() {
  await exigirEscrita("/contabilidade/lancamentos");
  const accounts = await prisma.account.findMany({ where: { archived: false }, orderBy: { code: "asc" } });
  return (
    <>
      <PageHeader crumbs={[{ label: "Lançamentos manuais", href: "/contabilidade/lancamentos" }]} title="Novo lançamento manual" />
      <Page narrow>
        <JournalForm accounts={accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }))} initial={{ date: toInput(today()), narration: "", lines: [] }} tracking={await categoriasParaForm()} />
      </Page>
    </>
  );
}

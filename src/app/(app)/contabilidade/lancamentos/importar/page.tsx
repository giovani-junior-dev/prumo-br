import type { Metadata } from "next";
import { exigirEscrita } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { ImportarLancamentos } from "@/components/contabilidade/importar-lancamentos";

export const metadata: Metadata = { title: "Importar lançamentos" };

export default async function ImportarLancamentosPage() {
  await exigirEscrita("/contabilidade/lancamentos");
  return (
    <>
      <PageHeader crumbs={[{ label: "Lançamentos manuais", href: "/contabilidade/lancamentos" }]} title="Importar lançamentos" />
      <Page narrow className="space-y-3">
        <p className="text-[13px] text-slate-600">
          Linhas com o mesmo número formam um lançamento, que precisa fechar (débito = crédito) e ter uma data só. A conta é pelo código do plano; contato e opção de rastreio, pelo nome. O sistema dá o próprio número a cada lançamento.
        </p>
        <ImportarLancamentos />
      </Page>
    </>
  );
}

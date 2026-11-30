import { redirect } from "next/navigation";
import { PageHeader, Page } from "@/components/ui/misc";
import { exigirEscrita } from "@/lib/permissoes";
import { podeLancarDespesa } from "@/lib/despesas";
import { FormularioDespesa } from "@/components/despesas/despesa-form";

export const metadata = { title: "Nova despesa" };

export default async function NovaDespesa() {
  const user = await exigirEscrita("/compras/despesas");
  if (!(await podeLancarDespesa(user))) redirect("/compras/despesas?aviso=sem-despesas");
  return (
    <>
      <PageHeader crumbs={[{ label: "Despesas e reembolsos", href: "/compras/despesas" }]} title="Nova despesa" />
      <Page>
        <FormularioDespesa usuarioId={user.id} />
      </Page>
    </>
  );
}

import { ItemForm } from "@/components/cadastros/item-form";
import { PageHeader, Page } from "@/components/ui/misc";
import { exigirEscrita } from "@/lib/permissoes";

export const metadata = { title: "Novo item" };

export default async function NovoItem() {
  await exigirEscrita("/vendas/produtos");
  return (
    <>
      <PageHeader crumbs={[{ label: "Produtos e serviços", href: "/vendas/produtos" }]} title="Novo item" />
      <Page>
        <ItemForm />
      </Page>
    </>
  );
}

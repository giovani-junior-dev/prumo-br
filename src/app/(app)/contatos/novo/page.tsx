import { ContactForm } from "@/components/cadastros/contato-form";
import { PageHeader, Page } from "@/components/ui/misc";
import { exigirEscrita } from "@/lib/permissoes";

export const metadata = { title: "Novo contato" };

export default async function NovoContato() {
  await exigirEscrita("/contatos");
  return (
    <>
      <PageHeader crumbs={[{ label: "Contatos", href: "/contatos" }]} title="Novo contato" />
      <Page>
        <ContactForm />
      </Page>
    </>
  );
}

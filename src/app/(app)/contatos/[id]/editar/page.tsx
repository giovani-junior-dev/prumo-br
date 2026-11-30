import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { ContactForm } from "@/components/cadastros/contato-form";
import { PageHeader, Page } from "@/components/ui/misc";
import { exigirEscrita } from "@/lib/permissoes";

export default async function EditarContato({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await exigirEscrita(`/contatos/${id}`);
  const c = await prisma.contact.findUnique({ where: { id } });
  if (!c) notFound();
  return (
    <>
      <PageHeader crumbs={[{ label: "Contatos", href: "/contatos" }, { label: c.name, href: `/contatos/${id}` }]} title={`Editar ${c.name}`} />
      <Page>
        <ContactForm id={id} />
      </Page>
    </>
  );
}

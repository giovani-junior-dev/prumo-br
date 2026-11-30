import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { PageHeader, Page } from "@/components/ui/misc";
import { ProjetoForm } from "@/components/projetos/projeto-form";

export const metadata = { title: "Editar projeto" };

export default async function EditarProjeto({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await exigirEscrita(`/projetos/${id}`);
  const p = await prisma.project.findUnique({ where: { id } });
  if (!p) notFound();
  // O cliente atual entra na lista mesmo se estiver arquivado.
  const contacts = await prisma.contact.findMany({ where: { OR: [{ archived: false, isCustomer: true }, { id: p.contactId }] }, orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Projetos", href: "/projetos" },
          { label: p.name, href: `/projetos/${id}` },
        ]}
        title="Editar projeto"
      />
      <Page>
        <ProjetoForm contacts={contacts} values={p} cancelHref={`/projetos/${id}`} />
      </Page>
    </>
  );
}

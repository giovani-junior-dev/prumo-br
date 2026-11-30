import { prisma } from "@/lib/db";
import { PageHeader, Page } from "@/components/ui/misc";
import { ProjetoForm } from "@/components/projetos/projeto-form";
import { exigirEscrita } from "@/lib/permissoes";

export const metadata = { title: "Novo projeto" };

export default async function NovoProjeto() {
  await exigirEscrita("/projetos");
  const [contacts, users] = await Promise.all([
    prisma.contact.findMany({ where: { archived: false, isCustomer: true }, orderBy: { name: "asc" } }),
    prisma.user.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
  ]);
  return (
    <>
      <PageHeader crumbs={[{ label: "Projetos", href: "/projetos" }]} title="Novo projeto" />
      <Page>
        <ProjetoForm contacts={contacts} users={users} cancelHref="/projetos" />
      </Page>
    </>
  );
}

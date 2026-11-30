import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { canWrite, currentUser } from "@/lib/permissoes";
import { gruposComContagem } from "@/lib/servicos/contatos";
import { prisma } from "@/lib/db";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { excluirGrupo, salvarGrupo } from "@/app/acoes/contatos";
import { LIMITES } from "@/lib/limites";

export const metadata: Metadata = { title: "Grupos de contatos" };

export default async function Grupos() {
  const user = await currentUser();
  const write = canWrite(user.role);
  const [grupos, semGrupo] = await Promise.all([gruposComContagem(), prisma.contact.count({ where: { archived: false, groupId: null } })]);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contatos", href: "/contatos" }]}
        title="Grupos de contatos"
        sub="Agrupe clientes e fornecedores para filtrar a lista, criar listas inteligentes e exportar."
        actions={
          write && (
            <FormDialog
              title="Novo grupo"
              action={salvarGrupo}
              trigger={
                <Button>
                  <Plus /> Novo grupo
                </Button>
              }
            >
              <Field label="Nome">
                <Input name="name" placeholder="Ex.: Grandes contas" required maxLength={LIMITES.nomeCurto} />
              </Field>
            </FormDialog>
          )
        }
      />
      <Page narrow className="max-w-[820px]">
        <div className="card">
          {grupos.length === 0 ? (
            <EmptyState title="Nenhum grupo" description="Crie um grupo aqui ou selecione contatos na lista e use “Adicionar ao grupo”." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Grupo</th>
                  <th className="th w-28 text-right">Contatos</th>
                  {write && <th className="th w-48" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {grupos.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link href={`/contatos?grupo=${g.id}`} className="font-semibold text-brand-800 hover:underline">
                        {g.name}
                      </Link>
                    </td>
                    <td className="td num">{g._count.contacts}</td>
                    {write && (
                      <td className="td">
                        <span className="flex justify-end gap-1">
                          <FormDialog title={`Renomear ${g.name}`} action={salvarGrupo} trigger={<Button size="sm" variant="ghost">Renomear</Button>}>
                            <input type="hidden" name="id" value={g.id} />
                            <Field label="Nome">
                              <Input name="name" defaultValue={g.name} required maxLength={LIMITES.nomeCurto} />
                            </Field>
                          </FormDialog>
                          <ActionButton action={excluirGrupo} fields={{ id: g.id }} size="sm" variant="ghost" confirm={`Excluir o grupo ${g.name}? Os ${g._count.contacts} contato(s) continuam cadastrados, sem grupo.`}>
                            Excluir
                          </ActionButton>
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          <p className="border-t px-4 py-2 text-[12px] text-slate-500">
            <Link href="/contatos?grupo=sem" className="link">
              {semGrupo} contato(s) ativos sem grupo
            </Link>
          </p>
        </div>
      </Page>
    </>
  );
}

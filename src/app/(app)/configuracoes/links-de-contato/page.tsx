import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { exigirAdmin } from "@/lib/permissoes";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { excluirLinkContato, salvarLinkContato } from "@/app/acoes/contatos";
import { LIMITES } from "@/lib/limites";

export const metadata: Metadata = { title: "Links de contato" };

const AJUDA = "Use {documento} (CPF/CNPJ só com números e letras), {nome} e {email}. Os valores entram codificados. Só http e https.";

function Campos({ name = "", urlTemplate = "" }: { name?: string; urlTemplate?: string }) {
  return (
    <>
      <Field label="Nome do botão">
        <Input name="name" defaultValue={name} placeholder="Ex.: Consultar CNPJ" required maxLength={LIMITES.nomeLink} />
      </Field>
      <Field label="Endereço (URL)" hint={AJUDA}>
        <Input name="urlTemplate" defaultValue={urlTemplate} placeholder="https://exemplo.com/consulta?cnpj={documento}" required />
      </Field>
    </>
  );
}

export default async function LinksDeContato() {
  await exigirAdmin("/configuracoes");
  const links = await prisma.contactLink.findMany({ orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Configurações", href: "/configuracoes" }]}
        title="Links de contato"
        sub="Botões no detalhe do contato que abrem outro sistema já com o CPF/CNPJ, o nome ou o e-mail."
        actions={
          <FormDialog
            title="Novo link"
            action={salvarLinkContato}
            wide
            trigger={
              <Button>
                <Plus /> Novo link
              </Button>
            }
          >
            <Campos />
          </FormDialog>
        }
      />
      <Page narrow className="max-w-[900px]">
        <div className="card">
          {links.length === 0 ? (
            <EmptyState title="Nenhum link" description={AJUDA} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th w-56">Botão</th>
                  <th className="th">Endereço</th>
                  <th className="th w-44" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {links.map((l) => (
                  <tr key={l.id}>
                    <td className="td font-medium text-slate-800">{l.name}</td>
                    <td className="td break-all font-mono text-[12px] text-slate-600">{l.urlTemplate}</td>
                    <td className="td">
                      <span className="flex justify-end gap-1">
                        <FormDialog title={`Editar ${l.name}`} action={salvarLinkContato} wide trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                          <input type="hidden" name="id" value={l.id} />
                          <Campos name={l.name} urlTemplate={l.urlTemplate} />
                        </FormDialog>
                        <ActionButton action={excluirLinkContato} fields={{ id: l.id }} size="sm" variant="ghost" confirm={`Excluir o link ${l.name}?`}>
                          Excluir
                        </ActionButton>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}

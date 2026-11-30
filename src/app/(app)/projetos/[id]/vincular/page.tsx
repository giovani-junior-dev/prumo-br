import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { exigirEscrita } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate, startOfMonth, toInput, today, endOfMonth } from "@/lib/contabil/datas";
import { billLinesToLink } from "@/lib/servicos/projetos";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { vincularContas } from "@/app/acoes/projetos";
import { param, type SearchParams } from "@/lib/utils";

export const metadata = { title: "Vincular contas a pagar" };

export default async function VincularContas({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  await exigirEscrita(`/projetos/${id}`);
  const p = await prisma.project.findUnique({ where: { id }, include: { contact: true } });
  if (!p) notFound();
  const hoje = today();
  const from = parseDate(param(sp, "inicio")) ?? startOfMonth(hoje);
  const to = parseDate(param(sp, "fim")) ?? endOfMonth(hoje);
  const lines = await billLinesToLink(id, from, to);
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Projetos", href: "/projetos" },
          { label: p.name, href: `/projetos/${id}` },
        ]}
        title="Vincular contas a pagar"
        sub="Escolha as linhas de contas a pagar que são gastos deste projeto. Elas passam a contar no realizado."
      />
      <Page narrow className="space-y-4">
        <form className="card flex flex-wrap items-end gap-3 p-4" action={`/projetos/${id}/vincular`}>
          <label>
            <span className="field-label">Emitidas de</span>
            <Input type="date" name="inicio" defaultValue={toInput(from)} className="w-40" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={toInput(to)} className="w-40" />
          </label>
          <Button type="submit" variant="outline">
            Buscar
          </Button>
        </form>
        <ActionForm action={vincularContas} className="card">
          <input type="hidden" name="projectId" value={id} />
          {lines.length === 0 ? (
            <EmptyState title="Nenhuma linha sem projeto no período" description="Mude as datas para buscar outras contas a pagar." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th w-8" />
                    <th className="th">Emissão</th>
                    <th className="th">Conta</th>
                    <th className="th">Fornecedor</th>
                    <th className="th">Descrição</th>
                    <th className="th text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td className="td">
                        <input type="checkbox" name="lineId" value={l.id} aria-label={`Vincular ${l.description}`} className="size-4 rounded border-slate-300" />
                      </td>
                      <td className="td tabular-nums">{formatDate(l.document.issueDate)}</td>
                      <td className="td">{l.document.number}</td>
                      <td className="td">{l.document.contact.name}</td>
                      <td className="td">{l.description}</td>
                      <td className="td num">{formatBRL(l.lineAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <Link href={`/projetos/${id}`} className="mr-auto text-[13px] text-slate-600 hover:underline">
              Voltar ao projeto
            </Link>
            <Submit disabled={lines.length === 0}>Vincular selecionadas</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}

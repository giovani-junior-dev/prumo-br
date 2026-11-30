import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { criarOrcamento } from "@/app/acoes/orcamento";
import { BUDGET_STATUS_LABEL } from "@/lib/servicos/relatorios/orcamento";
import { formatDate, today } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TrackingFilter } from "@/components/relatorios/filtros-genericos";

export const metadata: Metadata = { title: "Orçamentos" };

export default async function Orcamentos() {
  const user = await currentUser();
  const budgets = await prisma.budget.findMany({ orderBy: [{ year: "desc" }, { name: "asc" }], include: { _count: { select: { lines: true } } } });
  const ano = today().getUTCFullYear();
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Relatórios", href: "/relatorios" }]}
        title="Orçamentos"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/relatorios/orcamento-resumo">Resumo do orçamento</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/relatorios/orcamento-variacao">Variação do orçamento</Link>
            </Button>
          </>
        }
      />
      <Page narrow className="space-y-5">
        {canWrite(user.role) && (
          <ActionForm action={criarOrcamento} resetOnOk className="card flex flex-wrap items-end gap-3 px-4 py-3">
            <label className="w-full sm:w-auto">
              <span className="field-label">Nome</span>
              <Input name="nome" required placeholder={`Orçamento ${ano + 1}`} className="w-full sm:w-72" />
            </label>
            <label>
              <span className="field-label">Ano</span>
              <Input name="ano" type="number" required defaultValue={ano + 1} className="w-28" />
            </label>
            <TrackingFilter sp={{}} />
            <Submit>Novo orçamento</Submit>
          </ActionForm>
        )}
        {budgets.length === 0 ? (
          <EmptyState title="Nenhum orçamento" description="Crie um orçamento e preencha a partir do realizado do ano anterior." />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Orçamento</th>
                  <th className="th">Ano</th>
                  <th className="th">Situação</th>
                  <th className="th text-right">Valores</th>
                  <th className="th">Alterado em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {budgets.map((b) => (
                  <tr key={b.id}>
                    <td className="td">
                      <Link href={`/relatorios/orcamentos/${b.id}`} className="link">
                        {b.name}
                      </Link>
                    </td>
                    <td className="td">{b.year}</td>
                    <td className="td">{BUDGET_STATUS_LABEL[b.status] ?? b.status}</td>
                    <td className="td text-right tabular-nums">{b._count.lines}</td>
                    <td className="td">{formatDate(b.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Page>
    </>
  );
}

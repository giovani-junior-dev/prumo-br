import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { excluirOrcamento, importarOrcamentoCsv, preencherOrcamento, statusOrcamento } from "@/app/acoes/orcamento";
import { budgetAccounts, budgetGrid, BUDGET_STATUS_LABEL } from "@/lib/servicos/relatorios/orcamento";
import { PageHeader, Page } from "@/components/ui/misc";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { BudgetGrid } from "@/components/relatorios/orcamento-grade";
import { ArquivoComLimite } from "@/components/arquivos/arquivo-com-limite";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await prisma.budget.findUnique({ where: { id } });
  return { title: b ? `Orçamento · ${b.name}` : "Orçamento" };
}

const GROUP: Record<string, string> = { REVENUE: "Receitas", OTHER_INCOME: "Receitas", DIRECT_COST: "Custos e despesas", EXPENSE: "Custos e despesas" };

export default async function Orcamento({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const b = await prisma.budget.findUnique({ where: { id } });
  if (!b) notFound();
  const write = canWrite(user.role);
  const [accounts, grid] = await Promise.all([budgetAccounts(), budgetGrid(b.id)]);
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Relatórios", href: "/relatorios" },
          { label: "Orçamentos", href: "/relatorios/orcamentos" },
        ]}
        title={`${b.name} · ${b.year}`}
        sub={`Situação: ${BUDGET_STATUS_LABEL[b.status] ?? b.status}`}
        actions={
          <>
            <Button asChild variant="outline">
              <a href={`/api/relatorios/orcamentos/${b.id}`}>
                <FileSpreadsheet /> Exportar CSV
              </a>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/relatorios/orcamento-variacao?orcamento=${b.id}`}>Orçado × realizado</Link>
            </Button>
          </>
        }
      />
      <Page className="space-y-4">
        {write && (
          <div className="card flex min-w-0 flex-wrap items-end gap-6 px-4 py-3">
            <ActionForm action={preencherOrcamento} className="flex min-w-0 flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={b.id} />
              <label className="min-w-0 max-w-full">
                <span className="field-label">Preencher com o realizado de {b.year - 1}, ajuste (%)</span>
                <Input name="ajuste" defaultValue="0" inputMode="decimal" className="w-24" />
              </label>
              <Submit variant="outline">Preencher</Submit>
            </ActionForm>
            <ActionForm action={importarOrcamentoCsv} className="flex min-w-0 max-w-full flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={b.id} />
              <label className="min-w-0 max-w-full">
                <span className="field-label">Importar CSV (conta; nome; jan … dez)</span>
                <ArquivoComLimite limite={LIMITES_ARQUIVO.csv} name="arquivo" accept=".csv,text/csv" className="w-full max-w-72 lg:w-72" />
              </label>
              <Submit variant="outline">Importar</Submit>
            </ActionForm>
            <div className="ml-auto flex flex-wrap items-end gap-2">
              {b.status !== "ACTIVE" && (
                <ActionButton action={statusOrcamento} fields={{ id: b.id, status: "ACTIVE" }}>
                  Colocar em uso
                </ActionButton>
              )}
              {b.status !== "ARCHIVED" && (
                <ActionButton action={statusOrcamento} fields={{ id: b.id, status: "ARCHIVED" }}>
                  Arquivar
                </ActionButton>
              )}
              <ActionButton action={excluirOrcamento} fields={{ id: b.id }} variant="ghost" confirm="Excluir este orçamento e todos os valores?">
                Excluir
              </ActionButton>
            </div>
          </div>
        )}
        <BudgetGrid
          budgetId={b.id}
          canWrite={write}
          accounts={accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, group: GROUP[a.type] }))}
          initial={Object.fromEntries(grid)}
        />
        <p className="text-[12px] text-slate-500">Valores em reais. Receitas e despesas no lado natural (positivo). Orçamento por categoria de rastreio: aguardando spec 02.</p>
      </Page>
    </>
  );
}

import Link from "next/link";
import type { Metadata } from "next";
import { Copy, Plus, Search, Trash2 } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { projectStats } from "@/lib/servicos/projetos";
import { PageHeader, Page, Avatar, Progress, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CardMenu } from "@/components/ui/menus";
import { ActionButton } from "@/components/ui/form";
import { duplicarProjeto, excluirProjeto } from "@/app/acoes/projetos";
import { param, type SearchParams } from "@/lib/utils";
import { busca } from "@/lib/limites";

export const metadata: Metadata = { title: "Projetos" };

const TABS: { key: string; label: string; status?: string }[] = [
  { key: "rascunho", label: "Rascunho", status: "DRAFT" },
  { key: "andamento", label: "Em andamento", status: "IN_PROGRESS" },
  { key: "encerrados", label: "Encerrados", status: "CLOSED" },
  { key: "todos", label: "Todos os projetos" },
];

export default async function Projetos({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const tab = TABS.find((t) => t.key === param(sp, "aba")) ?? TABS[1];
  const q = busca(sp.q);
  const [projects, counts] = await Promise.all([
    prisma.project.findMany({ where: { status: tab.status, ...(q ? { OR: [{ name: { contains: q } }, { contact: { name: { contains: q } } }] } : {}) }, include: { contact: true }, orderBy: { contact: { name: "asc" } } }),
    Promise.all(TABS.map((t) => prisma.project.count({ where: { status: t.status } }))),
  ]);
  const stats = await Promise.all(projects.map((p) => projectStats(p.id)));
  return (
    <>
      <PageHeader
        title="Projetos"
        actions={
          write && (
            <Button asChild>
              <Link href="/projetos/novo">
                <Plus /> Novo projeto
              </Link>
            </Button>
          )
        }
      >
        <Tabs active={tab.key} items={TABS.map((t, i) => ({ key: t.key, label: t.label, href: `/projetos?aba=${t.key}`, count: counts[i] }))} />
      </PageHeader>
      <Page narrow>
        <div className="card mx-auto max-w-4xl">
          <form className="flex items-center gap-2 border-b p-3" action="/projetos">
            <input type="hidden" name="aba" value={tab.key} />
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-slate-400" />
              <Input name="q" defaultValue={q} placeholder={`Buscar projetos ${tab.label.toLowerCase()}`} className="pl-8" />
            </label>
          </form>
          {projects.length === 0 ? (
            <EmptyState title="Nenhum projeto aqui" description="Projetos reúnem tarefas, horas, despesas e faturas de um trabalho para um cliente." />
          ) : (
            <ul className="divide-y">
              {stats.map(({ p, timeAndExpenses }) => {
                const pct = p.estimate ? (timeAndExpenses / p.estimate) * 100 : 0;
                return (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50/70">
                    <Avatar name={p.contact.name} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/projetos/${p.id}`} className="hover:underline">
                        <b className="text-slate-900">{p.contact.name}</b> <span className="text-slate-700">{p.name}</span>
                      </Link>
                      <p className="text-[12px] text-slate-500">
                        {p.deadline ? `Prazo ${formatDate(p.deadline)}` : "Sem prazo"} • Estimativa {formatBRL(p.estimate)}
                      </p>
                    </div>
                    <Progress value={pct} tone={pct > 100 ? "danger" : "brand"} className="w-24" />
                    <span className="w-28 text-right tabular-nums">{formatBRL(timeAndExpenses)}</span>
                    {write && (
                      <span className="flex items-center">
                        <ActionButton action={duplicarProjeto} fields={{ id: p.id }} size="sm" variant="ghost" className="[&_button]:px-1.5">
                          <Copy aria-label={`Duplicar ${p.name}`} />
                        </ActionButton>
                        <ActionButton action={excluirProjeto} fields={{ id: p.id }} size="sm" variant="ghost" className="[&_button]:px-1.5" confirm={`Excluir o projeto "${p.name}"? Só projetos sem horas, despesas e documentos podem ser excluídos.`}>
                          <Trash2 aria-label={`Excluir ${p.name}`} />
                        </ActionButton>
                      </span>
                    )}
                    <CardMenu
                      items={[
                        { label: "Abrir", href: `/projetos/${p.id}` },
                        ...(write ? [{ label: "Editar", href: `/projetos/${p.id}/editar` }] : []),
                        { label: "Lançar horas", href: `/projetos/${p.id}?aba=horas` },
                        { label: "Faturar", href: `/projetos/${p.id}?aba=faturamento` },
                      ]}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <p className="border-t px-4 py-2 text-[12px] text-slate-500">
            Mostrando {projects.length} de {projects.length} itens
          </p>
        </div>
      </Page>
    </>
  );
}

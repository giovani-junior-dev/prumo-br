import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { valorAjuste } from "@/lib/contabil/estoque";
import { anularAjusteAcao, efetivarAjusteAcao, excluirAjusteAcao } from "@/app/acoes/produtos";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton } from "@/components/ui/form";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Ajustes de estoque" };

const ABAS = [
  { key: "todos", label: "Todos", status: undefined },
  { key: "rascunhos", label: "Rascunhos", status: "DRAFT" },
  { key: "efetivados", label: "Efetivados", status: "POSTED" },
  { key: "anulados", label: "Anulados", status: "VOIDED" },
] as const;

const STATUS: Record<string, { label: string; tone: "muted" | "success" | "danger" }> = {
  DRAFT: { label: "Rascunho", tone: "muted" },
  POSTED: { label: "Efetivado", tone: "success" },
  VOIDED: { label: "Anulado", tone: "danger" },
};

export default async function Ajustes({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const aba = ABAS.find((a) => a.key === sp.aba) ?? ABAS[0];
  const user = await currentUser();
  const write = canWrite(user.role);
  const [ajustes, contagens] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where: { status: aba.status },
      include: { lines: { include: { item: { select: { code: true } } } } },
      orderBy: [{ date: "desc" }, { number: "desc" }],
    }),
    Promise.all(ABAS.map((a) => prisma.stockAdjustment.count({ where: { status: a.status } }))),
  ]);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Produtos e serviços", href: "/vendas/produtos" }]}
        title="Ajustes de estoque"
        sub="Contagem de estoque: a diferença entre o contado e o sistema entra no estoque e no razão (Estoque × 6.1.20 Ajustes de estoque)."
        actions={
          write && (
            <Button asChild>
              <Link href="/vendas/produtos/ajustes/novo">
                <Plus /> Novo ajuste
              </Link>
            </Button>
          )
        }
      >
        <Tabs active={aba.key} items={ABAS.map((a, i) => ({ key: a.key, label: a.label, href: `/vendas/produtos/ajustes?aba=${a.key}`, count: i === 0 ? undefined : contagens[i] || undefined }))} />
      </PageHeader>
      <Page>
        <div className="card">
          {ajustes.length === 0 ? (
            <EmptyState title="Nenhum ajuste de estoque" description="Faça a contagem dos itens com controle de estoque e efetive a diferença." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th w-[110px]">Número</th>
                  <th className="th w-[110px]">Data</th>
                  <th className="th">Motivo</th>
                  <th className="th">Itens</th>
                  <th className="th text-right">Diferença em valor</th>
                  <th className="th">Status</th>
                  <th className="th w-[230px]" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ajustes.map((a) => {
                  const valor = a.lines.reduce((s, l) => s + valorAjuste(l), 0);
                  const st = STATUS[a.status] ?? STATUS.DRAFT;
                  return (
                    <tr key={a.id} id={a.number}>
                      <td className="td font-medium text-slate-800">{a.number}</td>
                      <td className="td">{formatDate(a.date)}</td>
                      <td className="td text-slate-600">{a.reason}</td>
                      <td className="td text-slate-600">
                        {a.lines.length} · {a.lines.slice(0, 4).map((l) => l.item.code).join(", ")}
                        {a.lines.length > 4 ? "…" : ""}
                      </td>
                      <td className="td num">{a.status === "DRAFT" ? "" : formatBRL(valor)}</td>
                      <td className="td">
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </td>
                      <td className="td">
                        {write && (
                          <div className="flex flex-wrap justify-end gap-1">
                            {a.status === "DRAFT" && (
                              <>
                                <Button asChild size="sm" variant="ghost">
                                  <Link href={`/vendas/produtos/ajustes/novo?id=${a.id}`}>Continuar</Link>
                                </Button>
                                <ActionButton action={efetivarAjusteAcao} fields={{ id: a.id }} size="sm" confirm={`Efetivar o ajuste ${a.number}? A quantidade atual de cada item é relida agora.`}>
                                  Efetivar
                                </ActionButton>
                                <ActionButton action={excluirAjusteAcao} fields={{ id: a.id }} size="sm" variant="ghost" confirm={`Excluir o rascunho ${a.number}?`}>
                                  Excluir
                                </ActionButton>
                              </>
                            )}
                            {a.status === "POSTED" && (
                              <>
                                {a.journalId && (
                                  <Button asChild size="sm" variant="ghost">
                                    <Link href={`/contabilidade/lancamentos/${a.journalId}`}>Lançamento</Link>
                                  </Button>
                                )}
                                <ActionButton action={anularAjusteAcao} fields={{ id: a.id }} size="sm" variant="ghost" confirm={`Anular o ajuste ${a.number}? O estoque e o lançamento voltam ao que eram.`}>
                                  Anular
                                </ActionButton>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}

import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { filtroLancamentos } from "@/lib/contabil/lancamentos";
import { hrefLista, lerLista, orderByDe } from "@/lib/listas";
import { Paginacao } from "@/components/listas/paginacao";
import { ThOrdenavel } from "@/components/listas/th-ordenavel";
import { Input } from "@/components/ui/input";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { ActionButton } from "@/components/ui/form";
import { anularLancamento } from "@/app/acoes/contabilidade";
import { param, type SearchParams } from "@/lib/utils";
import { busca } from "@/lib/limites";

export const metadata: Metadata = { title: "Lançamentos manuais" };

const TABS = [
  { key: "todos", label: "Todos", status: undefined },
  { key: "rascunho", label: "Rascunho", status: "DRAFT" },
  { key: "lancados", label: "Lançados", status: "POSTED" },
  { key: "anulados", label: "Anulados", status: "VOIDED" },
];

export default async function Lancamentos({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const tab = TABS.find((t) => t.key === param(sp, "aba")) ?? TABS[0];
  const spTexto = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const lista = lerLista(sp, { ordens: ["data", "numero", "descricao"], padrao: "data" });
  const ordem = orderByDe({ data: ["date", "number"], numero: "number", descricao: "narration" }, lista.ordem, lista.dir);
  const where = filtroLancamentos(sp, tab.status);
  const base = "/contabilidade/lancamentos";
  const [journals, total, counts] = await Promise.all([
    prisma.journal.findMany({ where, include: { lines: { include: { account: true } } }, orderBy: ordem, skip: lista.skip, take: lista.take }),
    prisma.journal.count({ where }),
    Promise.all(TABS.map((t) => prisma.journal.count({ where: filtroLancamentos(sp, t.status) }))),
  ]);
  const filtrado = Boolean(busca(sp.q) || param(sp, "de") || param(sp, "ate"));
  const write = canWrite(user.role);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/plano-de-contas" }]}
        title="Lançamentos manuais"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/contabilidade/lancamentos/recorrentes">Recorrentes</Link>
            </Button>
            {write && (
              <Button asChild variant="outline">
                <Link href="/contabilidade/lancamentos/importar">Importar</Link>
              </Button>
            )}
            {write && (
              <Button asChild>
                <Link href="/contabilidade/lancamentos/novo">
                  <Plus /> Novo lançamento
                </Link>
              </Button>
            )}
          </>
        }
      >
        <Tabs active={tab.key} items={TABS.map((t, i) => ({ key: t.key, label: t.label, href: hrefLista(base, spTexto, { aba: t.key, pagina: undefined }), count: counts[i] }))} />
      </PageHeader>
      <Page narrow>
        <div className="card">
          <form className="flex flex-wrap items-end gap-2 border-b p-3 text-[13px]" action={base}>
            <input type="hidden" name="aba" value={tab.key} />
            <label className="min-w-56 flex-1">
              <span className="field-label">Buscar</span>
              <Input name="q" defaultValue={busca(sp.q)} placeholder="Número, histórico ou conta" />
            </label>
            <label>
              <span className="field-label">De</span>
              <Input type="date" name="de" defaultValue={param(sp, "de")} />
            </label>
            <label>
              <span className="field-label">Até</span>
              <Input type="date" name="ate" defaultValue={param(sp, "ate")} />
            </label>
            <Button type="submit" variant="outline">
              Buscar
            </Button>
            {filtrado && (
              <Button asChild variant="ghost">
                <Link href={`${base}?aba=${tab.key}`}>Limpar</Link>
              </Button>
            )}
          </form>
          {journals.length === 0 ? (
            <EmptyState title={filtrado ? "Nenhum lançamento encontrado" : "Nenhum lançamento manual para mostrar"} description="Use lançamentos manuais para depreciação, provisões e ajustes. Débito e crédito precisam fechar." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="numero">
                    Número
                  </ThOrdenavel>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="data">
                    Data
                  </ThOrdenavel>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="descricao">
                    Descrição
                  </ThOrdenavel>
                  <th className="th">Contas</th>
                  <th className="th text-right">Débito</th>
                  <th className="th text-right">Crédito</th>
                  <th className="th">Status</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {journals.map((j) => {
                  const d = j.lines.reduce((s, l) => s + l.debit, 0);
                  const c = j.lines.reduce((s, l) => s + l.credit, 0);
                  return (
                    <tr key={j.id} className="align-top hover:bg-slate-50/70">
                      <td className="td">
                        <Link href={`/contabilidade/lancamentos/${j.id}`} className="link font-medium">
                          {j.number}
                        </Link>
                      </td>
                      <td className="td tabular-nums">{formatDate(j.date)}</td>
                      <td className="td">{j.narration}</td>
                      <td className="td text-[12px] text-slate-600">
                        {j.lines.map((l) => (
                          <span key={l.id} className="block">
                            {l.debit ? "D" : "C"} {l.account.code} {l.account.name}
                          </span>
                        ))}
                      </td>
                      <td className="td num">{formatBRL(d)}</td>
                      <td className={`td num ${d !== c ? "text-rose-700" : ""}`}>{formatBRL(c)}</td>
                      <td className="td">
                        <StatusBadge kind="JOURNAL" status={j.status} />
                      </td>
                      <td className="td text-right">
                        {write && j.status !== "VOIDED" && (
                          <ActionButton action={anularLancamento} fields={{ id: j.id }} size="sm" variant="ghost" confirm={j.status === "DRAFT" ? "Excluir este rascunho?" : "Anular este lançamento? Ele sai dos relatórios."}>
                            {j.status === "DRAFT" ? "Excluir" : "Anular"}
                          </ActionButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
          <Paginacao base={base} sp={spTexto} lista={lista} total={total} />
        </div>
      </Page>
    </>
  );
}

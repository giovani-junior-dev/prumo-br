import Link from "next/link";
import type { Metadata } from "next";
import { addDays, formatDate, parseDate, toInput, today } from "@/lib/contabil/datas";
import { contextoLinks, linkRegistro, painelAuditoria, ROTULO_ACAO, ROTULO_REGISTRO } from "@/lib/servicos/auditoria-painel";
import { diff } from "@/lib/contabil/diff";
import { PageHeader, Page, EmptyState, Stat, SummaryStrip } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { ContagemPorDia } from "@/components/graficos/contagem";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Painel de auditoria" };

const hora = (d: Date) => d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

export default async function Auditoria({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ate = parseDate(param(sp, "ate")) ?? today();
  const de = parseDate(param(sp, "de")) ?? addDays(ate, -29);
  const usuario = param(sp, "usuario");
  const p = await painelAuditoria({ de, ate, usuario });
  const ultimas = p.ultimas.map((u) => ({ ...u, diferenca: diff(u.before ? JSON.parse(u.before) : null, u.after ? JSON.parse(u.after) : null) }));
  const links = await contextoLinks(ultimas);
  const historicoHref = (extra: Record<string, string>) => `/contabilidade/historico?${new URLSearchParams({ de: toInput(de), ate: toInput(ate), ...(usuario ? { usuario } : {}), ...extra })}`;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/lancamentos" }]}
        title="Painel de auditoria"
        actions={
          <Button asChild variant="outline">
            <Link href={historicoHref({})}>Relatório de histórico</Link>
          </Button>
        }
      />
      <Page className="space-y-4">
        <form className="card flex flex-wrap items-end gap-2 p-3 text-[13px]" action="/contabilidade/auditoria">
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="de" defaultValue={toInput(de)} />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="ate" defaultValue={toInput(ate)} />
          </label>
          <label>
            <span className="field-label">Usuário</span>
            <Select name="usuario" defaultValue={usuario}>
              <option value="">Todos</option>
              {p.usuarios.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit" variant="outline">
            Ver
          </Button>
        </form>

        <SummaryStrip cols={4}>
          <Stat label="Ações no período" value={p.total} sub={`${formatDate(de)} a ${formatDate(ate)}`} href={historicoHref({})} />
          {p.porAcao
            .slice()
            .sort((a, b) => b.n - a.n)
            .slice(0, 7)
            .map((a) => (
              <Stat key={a.action} label={ROTULO_ACAO[a.action] ?? a.action} value={a.n} href={historicoHref({ acao: a.action })} />
            ))}
        </SummaryStrip>

        <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
          <section className="card min-w-0 p-4">
            <h2 className="mb-2 text-[14px] font-semibold text-slate-800">Ações por dia</h2>
            {p.porDia.length ? <ContagemPorDia data={p.porDia.map((d) => ({ dia: formatDate(`${d.dia}T12:00:00Z`).slice(0, 5), n: d.n }))} /> : <p className="text-[13px] text-slate-500">Nenhuma ação no período.</p>}
          </section>
          <section className="card p-4 text-[13px]">
            <h2 className="mb-2 text-[14px] font-semibold text-slate-800">Por usuário</h2>
            <ul className="divide-y">
              {p.porUsuario.map((u) => (
                <li key={u.userName} className="flex justify-between py-1.5">
                  <Link href={`/contabilidade/auditoria?${new URLSearchParams({ de: toInput(de), ate: toInput(ate), usuario: u.userName })}`} className="link">
                    {u.userName}
                  </Link>
                  <span className="tabular-nums">{u.n}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="card">
          <h2 className="border-b px-4 py-3 text-[14px] font-semibold text-slate-800">Últimas ações</h2>
          {ultimas.length === 0 ? (
            <EmptyState title="Nenhuma ação no período" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Quando</th>
                  <th className="th">Usuário</th>
                  <th className="th">Registro</th>
                  <th className="th">Ação</th>
                  <th className="th">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ultimas.map((u) => {
                  const href = linkRegistro(u.entity, u.entityId, links);
                  return (
                    <tr key={u.id}>
                      <td className="td whitespace-nowrap tabular-nums">
                        {formatDate(u.at)} {hora(u.at)}
                      </td>
                      <td className="td">{u.userName}</td>
                      <td className="td">
                        {href ? (
                          <Link href={href} className="link">
                            {ROTULO_REGISTRO[u.entity] ?? u.entity}
                          </Link>
                        ) : (
                          (ROTULO_REGISTRO[u.entity] ?? u.entity)
                        )}
                      </td>
                      <td className="td">{ROTULO_ACAO[u.action] ?? u.action}</td>
                      <td className="td text-slate-600">{u.summary}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </section>
      </Page>
    </>
  );
}

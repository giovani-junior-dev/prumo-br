import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { endOfMonth, formatDate, parseDate, startOfMonth, startOfYear, toInput, today } from "@/lib/contabil/datas";
import { formatHM } from "@/lib/contabil/projetos";
import { horasPorPessoa } from "@/lib/servicos/horas";
import { PageHeader, Page, EmptyState, Avatar, Progress } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { param, type SearchParams } from "@/lib/utils";

export const metadata = { title: "Horas por pessoa" };

const h = (m: number) => formatHM(m) || "0:00";

export default async function HorasPorPessoa({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  await currentUser();
  const hoje = today();
  const from = parseDate(param(sp, "inicio")) ?? startOfMonth(hoje);
  const to = parseDate(param(sp, "fim")) ?? endOfMonth(hoje);
  const projeto = param(sp, "projeto");
  const [linhas, projects] = await Promise.all([horasPorPessoa(from, to, projeto || undefined), prisma.project.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  const tot = linhas.reduce((a, l) => ({ f: a.f + l.faturaveis, n: a.n + l.naoFaturaveis, t: a.t + l.total, c: a.c + l.custo }), { f: 0, n: 0, t: 0, c: 0 });

  return (
    <>
      <PageHeader crumbs={[{ label: "Projetos", href: "/projetos" }]} title="Horas por pessoa" sub={`${formatDate(from)} a ${formatDate(to)}`}>
        <Tabs
          active="pessoas"
          items={[
            { key: "projetos", label: "Projetos", href: "/projetos" },
            { key: "horas", label: "Planilha de horas", href: "/projetos/horas" },
            { key: "pessoas", label: "Horas por pessoa", href: "/projetos/pessoas" },
          ]}
        />
      </PageHeader>
      <Page narrow className="space-y-4">
        <form className="card flex flex-wrap items-end gap-3 p-4" action="/projetos/pessoas">
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="inicio" defaultValue={toInput(from)} className="w-40" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={toInput(to)} className="w-40" />
          </label>
          <label>
            <span className="field-label">Projeto</span>
            <Select name="projeto" defaultValue={projeto} className="w-64">
              <option value="">Todos os projetos</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit">Atualizar</Button>
          <div className="flex gap-1 text-[12.5px]">
            <a className="link" href={`?inicio=${toInput(startOfMonth(hoje))}&fim=${toInput(endOfMonth(hoje))}`}>
              Este mês
            </a>
            <span className="text-slate-300">·</span>
            <a className="link" href={`?inicio=${toInput(startOfYear(hoje))}&fim=${toInput(hoje)}`}>
              Ano até hoje
            </a>
          </div>
        </form>
        <div className="card">
          {linhas.length === 0 ? (
            <EmptyState title="Nenhuma hora no período" description="Mude as datas ou o projeto." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Pessoa</th>
                  <th className="th text-right">Faturáveis</th>
                  <th className="th text-right">Não faturáveis</th>
                  <th className="th text-right">Total</th>
                  <th className="th w-44">% faturável</th>
                  <th className="th text-right">Custo</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {linhas.map((l) => (
                  <tr key={l.userId}>
                    <td className="td">
                      <span className="flex items-center gap-2">
                        <Avatar name={l.userName} className="rounded-full" />
                        {l.userName}
                      </span>
                    </td>
                    <td className="td num">{h(l.faturaveis)}</td>
                    <td className="td num">{h(l.naoFaturaveis)}</td>
                    <td className="td num font-medium">{h(l.total)}</td>
                    <td className="td">
                      <span className="flex items-center gap-2">
                        <Progress value={l.pctFaturavel} className="w-20" />
                        <span className="tabular-nums">{l.pctFaturavel.toFixed(2).replace(".", ",")}%</span>
                      </span>
                    </td>
                    <td className="td num">{l.costRate === null ? <span className="text-slate-400">sem custo/hora</span> : formatBRL(l.custo)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50/80 font-semibold">
                  <td className="td">Total</td>
                  <td className="td num">{h(tot.f)}</td>
                  <td className="td num">{h(tot.n)}</td>
                  <td className="td num">{h(tot.t)}</td>
                  <td className="td tabular-nums">{tot.t ? ((tot.f / tot.t) * 100).toFixed(2).replace(".", ",") : "0,00"}%</td>
                  <td className="td num">{formatBRL(tot.c)}</td>
                </tr>
              </tbody>
            </table>
            </div>
          )}
          <p className="border-t px-4 py-2 text-[12px] text-slate-500">Custo = horas × custo por hora da pessoa, cadastrado pelo administrador em Configurações › Usuários.</p>
        </div>
      </Page>
    </>
  );
}

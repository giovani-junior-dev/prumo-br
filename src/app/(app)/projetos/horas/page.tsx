import Link from "next/link";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { addDays, formatShort, parseDate, toInput, today } from "@/lib/contabil/datas";
import { diasDaSemana, formatHM, PASSOS_CRONOMETRO } from "@/lib/contabil/projetos";
import { projetosDoUsuario, tarefasDaSemana } from "@/lib/servicos/horas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { ActionForm, Submit } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { salvarArredondamento, salvarPlanilha } from "@/app/acoes/horas";
import { param, type SearchParams } from "@/lib/utils";
import { LIMITES } from "@/lib/limites";

export const metadata = { title: "Planilha de horas" };

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

export default async function PlanilhaHoras({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const hoje = today();
  const dias = diasDaSemana(parseDate(param(sp, "semana")) ?? hoje);
  const semana = toInput(dias[0]);
  const raw = sp.linha;
  const extras = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(Boolean);
  const anteriores = param(sp, "copiar") === "1" ? await tarefasDaSemana(user.id, addDays(dias[0], -7)) : [];

  const [entries, company] = await Promise.all([
    prisma.timeEntry.findMany({ where: { userId: user.id, date: { gte: dias[0], lte: dias[6] } } }),
    prisma.company.findFirst(),
  ]);
  const taskIds = [...new Set([...entries.map((e) => e.taskId), ...extras, ...anteriores])];
  const permitidos = { project: projetosDoUsuario(user) };
  const [rows, disponiveis] = await Promise.all([
    prisma.projectTask.findMany({ where: { id: { in: taskIds } }, include: { project: { include: { contact: true } } }, orderBy: [{ project: { name: "asc" } }, { name: "asc" }] }),
    prisma.projectTask.findMany({
      where: { archived: false, id: { notIn: taskIds }, project: { status: { not: "CLOSED" }, ...permitidos.project } },
      include: { project: true },
      orderBy: [{ project: { name: "asc" } }, { name: "asc" }],
    }),
  ]);
  const linhas = rows.filter((t) => entries.some((e) => e.taskId === t.id) || !t.archived);
  const celula = (taskId: string, i: number) => entries.filter((e) => e.taskId === taskId && e.date.getTime() === dias[i].getTime());
  const totalDia = (i: number) => entries.filter((e) => e.date.getTime() === dias[i].getTime()).reduce((a, e) => a + e.minutes, 0);
  const totalSemana = entries.reduce((a, e) => a + e.minutes, 0);
  const manter = linhas.map((t) => `&linha=${t.id}`).join("");

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Projetos", href: "/projetos" }]}
        title="Planilha de horas"
        sub={`Semana de ${formatShort(dias[0])} a ${formatShort(dias[6])} de ${dias[6].getUTCFullYear()} · ${user.name}`}
        actions={
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="sm">
              <Link href={`/projetos/horas?semana=${toInput(addDays(dias[0], -7))}`} aria-label="Semana anterior">
                <ChevronLeft />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/projetos/horas">Esta semana</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/projetos/horas?semana=${toInput(addDays(dias[0], 7))}`} aria-label="Próxima semana">
                <ChevronRight />
              </Link>
            </Button>
          </div>
        }
      >
        <Tabs
          active="horas"
          items={[
            { key: "projetos", label: "Projetos", href: "/projetos" },
            { key: "horas", label: "Planilha de horas", href: "/projetos/horas" },
            { key: "pessoas", label: "Horas por pessoa", href: "/projetos/pessoas" },
          ]}
        />
      </PageHeader>
      <Page narrow className="space-y-4">
        <ActionForm key={semana} action={salvarPlanilha} className="card overflow-x-auto">
          <input type="hidden" name="semana" value={semana} />
          {linhas.length === 0 ? (
            <EmptyState title="Nenhuma linha nesta semana" description="Adicione uma linha de projeto e tarefa ou copie as linhas da semana anterior." />
          ) : (
            <table className="w-full min-w-[760px] text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Projeto / tarefa</th>
                  {dias.map((d, i) => (
                    <th key={i} className={`th w-20 text-center ${d.getTime() === hoje.getTime() ? "text-brand-800" : ""}`}>
                      {DIAS[i]} <span className="block font-normal text-slate-500">{formatShort(d)}</span>
                    </th>
                  ))}
                  <th className="th w-20 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {linhas.map((t) => {
                  const total = entries.filter((e) => e.taskId === t.id).reduce((a, e) => a + e.minutes, 0);
                  return (
                    <tr key={t.id}>
                      <td className="td">
                        <Link href={`/projetos/${t.projectId}?aba=horas`} className="font-medium text-slate-800 hover:underline">
                          {t.project.name}
                        </Link>
                        <span className="block text-[12px] text-slate-500">
                          {t.name} · {t.project.contact.name}
                        </span>
                      </td>
                      {dias.map((_, i) => {
                        const c = celula(t.id, i);
                        const faturado = c.some((e) => e.invoiced);
                        const minutos = c.reduce((a, e) => a + e.minutes, 0);
                        return (
                          <td key={i} className="td px-1 text-center">
                            <input
                              name={`c_${t.id}_${i}`}
                              defaultValue={formatHM(minutos)}
                              readOnly={faturado}
                              title={faturado ? "Apontamento já faturado: não pode ser alterado" : undefined}
                              aria-label={`${t.project.name} · ${t.name} · ${DIAS[i]}`}
                              placeholder="0:00"
                              maxLength={LIMITES.horas}
                              inputMode="decimal"
                              className={`h-8 w-16 rounded-md border px-1.5 text-center tabular-nums ${faturado ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-input bg-white"}`}
                            />
                          </td>
                        );
                      })}
                      <td className="td num font-medium">{formatHM(total) || "0:00"}</td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50/80 font-semibold">
                  <td className="td">Total do dia</td>
                  {dias.map((_, i) => (
                    <td key={i} className="td text-center tabular-nums">
                      {formatHM(totalDia(i)) || "—"}
                    </td>
                  ))}
                  <td className="td num">{formatHM(totalSemana) || "0:00"}</td>
                </tr>
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-[12.5px] text-slate-500">
            <span className="mr-auto">Digite h:mm (1:30), horas com vírgula (1,5) ou minutos (45m). Célula vazia apaga o apontamento do dia. Células verdes já foram faturadas.</span>
            <Submit disabled={linhas.length === 0}>Salvar planilha</Submit>
          </div>
        </ActionForm>

        <div className="flex flex-wrap items-end gap-3">
          <form action="/projetos/horas" className="card flex flex-1 items-end gap-2 p-3">
            <input type="hidden" name="semana" value={semana} />
            {linhas.map((t) => (
              <input key={t.id} type="hidden" name="linha" value={t.id} />
            ))}
            <label className="flex-1">
              <span className="field-label">Adicionar linha</span>
              <Select name="linha" defaultValue="" required>
                <option value="">Escolha o projeto e a tarefa…</option>
                {disponiveis.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.project.name} · {t.name}
                  </option>
                ))}
              </Select>
            </label>
            <Button type="submit" variant="outline">
              Adicionar
            </Button>
          </form>
          <Button asChild variant="outline">
            <Link href={`/projetos/horas?semana=${semana}&copiar=1${manter}`}>
              <Copy /> Copiar linhas da semana anterior
            </Link>
          </Button>
        </div>

        {user.role === "ADMIN" && (
          <ActionForm action={salvarArredondamento} className="card flex flex-wrap items-end gap-2 p-3">
            <label>
              <span className="field-label">Cronômetro arredonda para cima em</span>
              <Select name="passo" defaultValue={String(company?.timerRounding ?? 1)} className="w-40">
                {PASSOS_CRONOMETRO.map((p) => (
                  <option key={p} value={p}>
                    {p} {p === 1 ? "minuto" : "minutos"}
                  </option>
                ))}
              </Select>
            </label>
            <Submit variant="outline">Salvar</Submit>
          </ActionForm>
        )}
      </Page>
    </>
  );
}

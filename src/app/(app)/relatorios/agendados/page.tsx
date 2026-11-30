import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { alternarAgendamento, excluirAgendamento, salvarAgendamento } from "@/app/acoes/agendados";
import { formatDate, toInput, today, addDays } from "@/lib/contabil/datas";
import { FREQUENCIAS_ENVIO } from "@/lib/relatorios/agendamento";
import { customizableReports } from "@/lib/servicos/relatorios/personalizados";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";

export const metadata: Metadata = { title: "Envios agendados" };

export default async function Agendados() {
  const user = await currentUser();
  const write = canWrite(user.role);
  const [list, customs] = await Promise.all([
    prisma.reportSchedule.findMany({ orderBy: { nextRunDate: "asc" } }),
    prisma.customReport.findMany({ where: { OR: [{ status: "PUBLISHED" }, { status: "DRAFT", createdBy: user.id }] }, orderBy: { name: "asc" } }),
  ]);
  const bases = customizableReports();
  const title = new Map([...bases.map((b) => [`slug:${b.slug}`, b.title] as const), ...customs.map((c) => [`custom:${c.id}`, `${c.name} (personalizado)`] as const)]);
  const allCustom = new Map((await prisma.customReport.findMany({ where: { id: { in: list.map((l) => l.customReportId).filter((x): x is string => !!x) } } })).map((c) => [c.id, c.name]));
  const nome = (a: (typeof list)[number]) => (a.customReportId ? `${allCustom.get(a.customReportId) ?? "Personalizado removido"} (personalizado)` : (title.get(`slug:${a.slug}`) ?? a.slug));
  return (
    <>
      <PageHeader crumbs={[{ label: "Relatórios", href: "/relatorios" }]} title="Envios agendados" sub="O arquivo é gerado na data e vai por e-mail pela caixa de saída (Configurações → E-mail)." />
      <Page narrow className="space-y-5">
        {write && (
          <ActionForm action={salvarAgendamento} resetOnOk className="card grid gap-3 px-4 py-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="field-label">Relatório</span>
              <Select name="alvo" defaultValue="slug:dre">
                <optgroup label="Personalizados">
                  {customs.map((c) => (
                    <option key={c.id} value={`custom:${c.id}`}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Relatórios padrão">
                  {bases.map((b) => (
                    <option key={b.slug} value={`slug:${b.slug}`}>
                      {b.title}
                    </option>
                  ))}
                </optgroup>
              </Select>
            </label>
            <label className="sm:col-span-2">
              <span className="field-label">Filtros do relatório padrão (opcional, como na barra de endereço)</span>
              <Input name="params" placeholder="comparar=anterior&regime=caixa" />
            </label>
            <label>
              <span className="field-label">Destinatários</span>
              <Input name="destinatarios" required placeholder="diretoria@empresa.com.br, contador@escritorio.com.br" />
            </label>
            <label>
              <span className="field-label">Primeiro envio</span>
              <Input type="date" name="proxima" required defaultValue={toInput(addDays(today(), 1))} />
            </label>
            <label>
              <span className="field-label">Frequência</span>
              <Select name="frequencia" defaultValue="MENSAL">
                {Object.entries(FREQUENCIAS_ENVIO).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Formato</span>
              <Select name="formato" defaultValue="PDF">
                <option value="PDF">PDF</option>
                <option value="CSV">CSV</option>
              </Select>
            </label>
            <div className="sm:col-span-2 flex justify-end">
              <Submit>Agendar envio</Submit>
            </div>
          </ActionForm>
        )}
        {list.length === 0 ? (
          <EmptyState title="Nenhum envio agendado" />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Relatório</th>
                  <th className="th">Destinatários</th>
                  <th className="th">Frequência</th>
                  <th className="th">Próximo envio</th>
                  <th className="th">Último</th>
                  <th className="th">Situação</th>
                  {write && <th className="th" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((a) => (
                  <tr key={a.id}>
                    <td className="td">
                      {nome(a)} · {a.format}
                    </td>
                    <td className="td">{a.recipients}</td>
                    <td className="td">{FREQUENCIAS_ENVIO[a.frequency as keyof typeof FREQUENCIAS_ENVIO] ?? a.frequency}</td>
                    <td className="td tabular-nums">{formatDate(a.nextRunDate)}</td>
                    <td className="td tabular-nums">{a.lastRunAt ? formatDate(a.lastRunAt) : "—"}</td>
                    <td className="td">{a.active ? "Ligado" : "Pausado"}</td>
                    {write && (
                      <td className="td">
                        <div className="flex gap-1">
                          <ActionButton action={alternarAgendamento} fields={{ id: a.id }} size="sm">
                            {a.active ? "Pausar" : "Ligar"}
                          </ActionButton>
                          <ActionButton action={excluirAgendamento} fields={{ id: a.id }} size="sm" variant="ghost" confirm="Excluir este envio agendado?">
                            Excluir
                          </ActionButton>
                        </div>
                      </td>
                    )}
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

import Link from "next/link";
import { notFound } from "next/navigation";
import { Clock, Copy, Link2, Mail, Pencil, Plus, Receipt, Trash2, UserPlus } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite, ROLE_LABEL } from "@/lib/permissoes";
import { DialogoComLink } from "@/components/configuracoes/link-gerado";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { diffDays, formatDate, toInput, today } from "@/lib/contabil/datas";
import { displayStatus } from "@/lib/contabil/status";
import { projectStats, hm } from "@/lib/servicos/projetos";
import { PageHeader, Page, Avatar, Progress, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { MenuButton } from "@/components/ui/menus";
import { FormDialog, ActionButton } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { salvarTarefa, lancarHoras, statusProjeto, excluirTarefaProjeto, arquivarTarefaProjeto, duplicarProjeto, excluirProjeto, adicionarMembro, removerMembro, adicionarEstimativa, excluirEstimativa, convidarParaEquipe } from "@/app/acoes/projetos";
import { param, type SearchParams } from "@/lib/utils";
import { TarefaCampos } from "@/components/projetos/tarefa-campos";

export default async function Projeto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const aba = param(sp, "aba") || "tarefas";
  const user = await currentUser();
  const write = canWrite(user.role);
  const exists = await prisma.project.findUnique({ where: { id } });
  if (!exists) notFound();
  const { p, tasks, invoiced, timeAndExpenses, toInvoice, expenses, estimatedExpenses, laborCost, profit, margin } = await projectStats(id);
  const hoje = today();
  const daysLeft = p.deadline ? diffDays(p.deadline, hoje) : null;
  const docs = await prisma.document.findMany({ where: { projectId: id }, orderBy: { issueDate: "desc" } });
  const entries = tasks.flatMap((t) => t.entries.map((e) => ({ ...e, taskName: t.name, rate: t.rate }))).sort((a, b) => b.date.getTime() - a.date.getTime());
  const base = `/projetos/${id}`;
  const billLines = await prisma.documentLine.findMany({ where: { projectId: id, document: { type: "BILL" } }, include: { document: { include: { contact: true } } }, orderBy: { document: { issueDate: "desc" } } });
  const members = await prisma.projectMember.findMany({ where: { projectId: id }, include: { user: true }, orderBy: { user: { name: "asc" } } });
  const canLog = write || members.some((m) => m.userId === user.id);
  const others = write ? await prisma.user.findMany({ where: { active: true, id: { notIn: members.map((m) => m.userId) } }, orderBy: { name: "asc" } }) : [];

  const logTime = (
    <FormDialog
      title="Lançar horas"
      action={lancarHoras}
      trigger={
        <Button variant="outline">
          <Clock /> Lançar horas
        </Button>
      }
    >
      <Field label="Tarefa">
        <Select name="taskId" required>
          {tasks.filter((t) => !t.archived).map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Data">
          <Input type="date" name="date" defaultValue={toInput(hoje)} />
        </Field>
        <Field label="Duração" hint="Ex.: 1:30 ou 1,5">
          <Input name="duration" placeholder="1:00" required />
        </Field>
      </div>
      <Field label="Descrição">
        <Input name="description" />
      </Field>
    </FormDialog>
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Projetos", href: "/projetos" }]}
        title={
          <span className="flex items-center gap-2">
            <Avatar name={p.contact.name} />
            {p.contact.name} <span className="font-normal text-slate-600">{p.name}</span>
          </span>
        }
        badge={<StatusBadge kind="PROJECT" status={p.status} />}
        actions={
          canLog && (
            <>
              {logTime}
              {write && (
                <>
              <MenuButton
                label="Adicionar"
                items={[
                  { label: "Despesa", href: "/compras/despesas/nova" },
                  { label: "Conta a pagar", href: `/compras/contas/nova?projeto=${id}` },
                ]}
              />
              <MenuButton label="Orçamento" items={[{ label: "Novo orçamento", href: `/vendas/orcamentos/novo?contato=${p.contactId}&projeto=${id}` }]} />
              <Button asChild>
                <Link href={`${base}/faturar`}>Faturar</Link>
              </Button>
              {p.status === "DRAFT" && (
                <ActionButton action={statusProjeto} fields={{ id, status: "IN_PROGRESS" }} variant="ghost">
                  Iniciar projeto
                </ActionButton>
              )}
              {p.status === "IN_PROGRESS" && (
                <>
                  <ActionButton action={statusProjeto} fields={{ id, status: "CLOSED" }} variant="ghost" confirm="Encerrar o projeto?">
                    Encerrar
                  </ActionButton>
                  <ActionButton action={statusProjeto} fields={{ id, status: "DRAFT" }} variant="ghost">
                    Voltar para rascunho
                  </ActionButton>
                </>
              )}
              {p.status === "CLOSED" && (
                <ActionButton action={statusProjeto} fields={{ id, status: "IN_PROGRESS" }} variant="ghost">
                  Reabrir
                </ActionButton>
              )}
              <Button asChild variant="ghost">
                <Link href={`${base}/editar`}>
                  <Pencil /> Editar
                </Link>
              </Button>
              <ActionButton action={duplicarProjeto} fields={{ id }} variant="ghost">
                <Copy /> Duplicar
              </ActionButton>
              <ActionButton action={excluirProjeto} fields={{ id }} variant="ghost" confirm={`Excluir o projeto "${p.name}"? Só projetos sem horas, despesas e documentos podem ser excluídos.`}>
                <Trash2 /> Excluir
              </ActionButton>
                </>
              )}
            </>
          )
        }
      >
        <Tabs
          active={aba}
          items={[
            { key: "tarefas", label: "Tarefas e despesas", href: `${base}?aba=tarefas` },
            { key: "horas", label: "Horas", href: `${base}?aba=horas` },
            { key: "faturamento", label: "Orçamentos e faturas", href: `${base}?aba=faturamento` },
            { key: "equipe", label: "Equipe", href: `${base}?aba=equipe`, count: members.length },
          ]}
        />
      </PageHeader>
      <Page narrow className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">Estimativa do projeto</p>
            <p className="text-lg font-bold tabular-nums">{formatBRL(p.estimate)}</p>
          </div>
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">Faturado</p>
            <p className="text-lg font-bold tabular-nums">{formatBRL(invoiced)}</p>
            <p className="text-[11.5px] text-slate-500">{p.estimate ? ((invoiced / p.estimate) * 100).toFixed(2).replace(".", ",") : "0"}% da estimativa</p>
            <Progress value={p.estimate ? (invoiced / p.estimate) * 100 : 0} className="mt-1" />
          </div>
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">Horas e despesas</p>
            <p className="text-lg font-bold tabular-nums">{formatBRL(timeAndExpenses)}</p>
            <p className="text-[11.5px] text-slate-500">{p.estimate ? ((timeAndExpenses / p.estimate) * 100).toFixed(2).replace(".", ",") : "0"}% da estimativa</p>
            <Progress value={p.estimate ? (timeAndExpenses / p.estimate) * 100 : 0} tone={timeAndExpenses > p.estimate ? "danger" : "brand"} className="mt-1" />
          </div>
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">A faturar</p>
            <p className="text-lg font-bold tabular-nums">{formatBRL(toInvoice)}</p>
          </div>
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">Lucro</p>
            <p className={`text-lg font-bold tabular-nums ${profit < 0 ? "text-rose-700" : ""}`}>{formatBRL(profit)}</p>
            <p className="text-[11.5px] text-slate-500">
              Custo das horas {formatBRL(laborCost)}
              {margin !== null && ` · margem ${margin.toFixed(2).replace(".", ",")}%`}
            </p>
          </div>
          <div className="card px-4 py-3">
            <p className="text-[12.5px] text-slate-600">Prazo</p>
            <p className="text-lg font-bold tabular-nums">{p.deadline ? formatDate(p.deadline) : "—"}</p>
            {daysLeft !== null && <p className={`text-[11.5px] ${daysLeft < 0 ? "text-rose-700" : "text-slate-500"}`}>{daysLeft < 0 ? `${-daysLeft} dias de atraso` : `${daysLeft} dias restantes`}</p>}
          </div>
        </div>

        {aba === "tarefas" && (
          <>
            <div className="card">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <h2 className="font-semibold text-slate-800">Tarefas</h2>
                {write && (
                  <FormDialog
                    title="Nova tarefa"
                    action={salvarTarefa}
                    trigger={
                      <Button size="sm" variant="outline">
                        <Plus /> Nova tarefa
                      </Button>
                    }
                  >
                    <input type="hidden" name="projectId" value={id} />
                    <TarefaCampos />
                  </FormDialog>
                )}
              </div>
              {tasks.length === 0 ? (
                <EmptyState title="Nenhuma tarefa" description="Crie tarefas com valor por hora para lançar horas." />
              ) : (
                <ul className="divide-y">
                  {tasks.map((t) => {
                    const pct = t.estimatedMinutes ? (t.minutes / t.estimatedMinutes) * 100 : 0;
                    return (
                      <li key={t.id} className={`flex items-center gap-4 px-4 py-3 ${t.archived ? "bg-slate-50/70" : ""}`}>
                        <div className="flex-1">
                          <p className="font-semibold text-slate-900">
                            {t.name}
                            {t.archived && (
                              <Badge tone="neutral" className="ml-2">
                                Arquivada
                              </Badge>
                            )}
                          </p>
                          <p className="text-[12px] text-slate-500">
                            {t.chargeType === "FIXED" ? `Valor fechado ${formatBRL(t.fixedAmount)}${t.billed ? " • faturada" : ""}` : t.chargeType === "NON_BILLABLE" ? "Não faturável" : `${formatBRL(t.rate)} / hora`}
                            {t.estimatedMinutes ? ` • ${hm(t.estimatedMinutes)} estimadas` : ""}
                          </p>
                        </div>
                        {t.estimatedMinutes > 0 && <Progress value={pct} tone={pct > 100 ? "danger" : "brand"} className="w-24" />}
                        <div className="w-28 text-right">
                          <p className="tabular-nums">{formatBRL(t.value)}</p>
                          <p className="text-[12px] tabular-nums text-slate-500">{hm(t.minutes)}</p>
                        </div>
                        {write && (
                          <div className="flex items-center gap-1">
                            <FormDialog
                              title="Editar tarefa"
                              action={salvarTarefa}
                              trigger={
                                <Button size="sm" variant="ghost" aria-label={`Editar ${t.name}`}>
                                  <Pencil />
                                </Button>
                              }
                            >
                              <input type="hidden" name="id" value={t.id} />
                              <TarefaCampos t={t} />
                            </FormDialog>
                            {t.entries.length === 0 ? (
                              <ActionButton action={excluirTarefaProjeto} fields={{ id: t.id }} size="sm" variant="ghost" confirm={`Excluir a tarefa "${t.name}"?`}>
                                Excluir
                              </ActionButton>
                            ) : (
                              <ActionButton action={arquivarTarefaProjeto} fields={{ id: t.id }} size="sm" variant="ghost">
                                {t.archived ? "Restaurar" : "Arquivar"}
                              </ActionButton>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="card">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <h2 className="font-semibold text-slate-800">Despesas</h2>
                {write && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`${base}/vincular`}>
                      <Link2 /> Vincular conta a pagar
                    </Link>
                  </Button>
                )}
              </div>
              {p.expenses.length === 0 && billLines.length === 0 ? (
                <EmptyState icon={<Receipt className="size-5" />} title="Nenhuma despesa neste projeto" description="Adicione uma despesa pelo botão Adicionar ou vincule uma linha de conta a pagar ao projeto." />
              ) : (
                <ul className="divide-y">
                  {p.expenses.map((e) => (
                    <li key={e.id} className="flex justify-between px-4 py-2.5">
                      <span>
                        {e.payee} <span className="text-slate-500">· {formatDate(e.date)} · despesa {e.number}</span>
                      </span>
                      <span className="tabular-nums">{formatBRL(e.amount)}</span>
                    </li>
                  ))}
                  {billLines.map((l) => (
                    <li key={l.id} className="flex justify-between px-4 py-2.5">
                      <span>
                        {l.description}{" "}
                        <span className="text-slate-500">
                          · {formatDate(l.document.issueDate)} ·{" "}
                          <Link href={`/compras/contas/${l.documentId}`} className="link">
                            {l.document.number}
                          </Link>{" "}
                          {l.document.contact.name}
                        </span>
                      </span>
                      <span className="tabular-nums">{formatBRL(l.lineAmount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <div>
                  <h2 className="font-semibold text-slate-800">Despesas estimadas</h2>
                  <p className="text-[12px] text-slate-500">
                    Estimado {formatBRL(estimatedExpenses)} · realizado {formatBRL(expenses)} ·{" "}
                    <span className={expenses > estimatedExpenses ? "text-rose-700" : "text-emerald-700"}>
                      {expenses > estimatedExpenses ? `${formatBRL(expenses - estimatedExpenses)} acima` : `${formatBRL(estimatedExpenses - expenses)} disponível`}
                    </span>
                  </p>
                </div>
                {write && (
                  <FormDialog
                    title="Nova despesa estimada"
                    action={adicionarEstimativa}
                    trigger={
                      <Button size="sm" variant="outline">
                        <Plus /> Nova estimativa
                      </Button>
                    }
                  >
                    <input type="hidden" name="projectId" value={id} />
                    <Field label="Descrição">
                      <Input name="description" required />
                    </Field>
                    <Field label="Valor estimado (R$)">
                      <Input name="amount" placeholder="0,00" required />
                    </Field>
                  </FormDialog>
                )}
              </div>
              {p.estimates.length === 0 ? (
                <EmptyState title="Nenhuma despesa estimada" description="Estime passagens, materiais e outros gastos para acompanhar o realizado." />
              ) : (
                <ul className="divide-y">
                  {p.estimates.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <span className="flex-1">{e.description}</span>
                      <span className="tabular-nums">{formatBRL(e.amount)}</span>
                      {write && (
                        <ActionButton action={excluirEstimativa} fields={{ id: e.id }} size="sm" variant="ghost" confirm={`Excluir a estimativa "${e.description}"?`}>
                          Excluir
                        </ActionButton>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {aba === "horas" && (
          <div className="card">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="font-semibold text-slate-800">Apontamentos de horas</h2>
              {canLog && logTime}
            </div>
            {entries.length === 0 ? (
              <EmptyState title="Nenhuma hora lançada" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b bg-slate-50/80">
                    <tr>
                      <th className="th">Data</th>
                      <th className="th">Tarefa</th>
                      <th className="th">Descrição</th>
                      <th className="th">Pessoa</th>
                      <th className="th text-right">Duração</th>
                      <th className="th text-right">Valor</th>
                      <th className="th">Situação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td className="td tabular-nums">{formatDate(e.date)}</td>
                        <td className="td">{e.taskName}</td>
                        <td className="td text-slate-600">{e.description}</td>
                        <td className="td">{e.user.name}</td>
                        <td className="td num">{hm(e.minutes)}</td>
                        <td className="td num">{formatBRL(e.value)}</td>
                        <td className="td text-[12px]">{e.invoiced ? <span className="text-emerald-700">Faturado</span> : <span className="text-amber-700">A faturar</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {aba === "faturamento" && (
          <div className="card">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="font-semibold text-slate-800">Orçamentos e faturas do projeto</h2>
              {write && (
                <Button asChild size="sm">
                  <Link href={`${base}/faturar`}>Faturar {formatBRL(toInvoice)}</Link>
                </Button>
              )}
            </div>
            {docs.length === 0 ? (
              <EmptyState title="Nenhum documento vinculado" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b bg-slate-50/80">
                    <tr>
                      <th className="th">Número</th>
                      <th className="th">Emissão</th>
                      <th className="th text-right">Total</th>
                      <th className="th">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {docs.map((d) => (
                      <tr key={d.id}>
                        <td className="td">
                          <Link href={`${d.type === "QUOTE" ? "/vendas/orcamentos" : d.type === "BILL" ? "/compras/contas" : "/vendas/faturas"}/${d.id}`} className="link">
                            {d.number}
                          </Link>
                        </td>
                        <td className="td tabular-nums">{formatDate(d.issueDate)}</td>
                        <td className="td num">{formatBRL(d.total)}</td>
                        <td className="td">
                          <StatusBadge kind={d.type} status={displayStatus(d, hoje)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {aba === "equipe" && (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h2 className="font-semibold text-slate-800">Equipe do projeto</h2>
                <p className="text-[12px] text-slate-500">Quem está na equipe lança horas neste projeto. Administradores e financeiro lançam em qualquer projeto.</p>
              </div>
              <span className="flex flex-wrap gap-2">
                {write && (
                  <FormDialog
                    title="Adicionar à equipe"
                    description="Escolha um usuário que já tem acesso ao sistema."
                    action={adicionarMembro}
                    trigger={
                      <Button size="sm" variant="outline">
                        <UserPlus /> Adicionar pessoa
                      </Button>
                    }
                  >
                    <input type="hidden" name="projectId" value={id} />
                    <Field label="Usuário">
                      <Select name="userId" required defaultValue="">
                        <option value="">Escolha…</option>
                        {others.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} · {u.email}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {user.role !== "ADMIN" && <p className="text-[12px] text-slate-500">Pessoa sem acesso ao sistema? Um administrador pode convidá-la por aqui.</p>}
                  </FormDialog>
                )}
                {user.role === "ADMIN" && (
                  <DialogoComLink
                    title="Convidar usuário novo"
                    description="A pessoa recebe um link por e-mail para criar a própria senha e já entra na equipe deste projeto. O link vale 7 dias."
                    action={convidarParaEquipe}
                    submitLabel="Convidar"
                    rotuloLink="Link do convite"
                    trigger={
                      <Button size="sm" variant="outline">
                        <Mail /> Convidar usuário novo
                      </Button>
                    }
                  >
                    <input type="hidden" name="projectId" value={id} />
                    <Field label="Nome">
                      <Input name="name" required />
                    </Field>
                    <Field label="E-mail">
                      <Input name="email" type="email" required />
                    </Field>
                    <Field label="Papel">
                      <Select name="role" defaultValue="LEITURA">
                        {Object.entries(ROLE_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </DialogoComLink>
                )}
              </span>
            </div>
            {members.length === 0 ? (
              <EmptyState title="Ninguém na equipe" description="Adicione pessoas para que elas lancem horas neste projeto." />
            ) : (
              <ul className="divide-y">
                {members.map((m) => (
                  <li key={m.userId} className="flex items-center gap-3 px-4 py-2.5">
                    <Avatar name={m.user.name} className="rounded-full" />
                    <span className="flex-1">
                      <b className="text-slate-800">{m.user.name}</b>
                      <span className="block text-[12px] text-slate-500">{m.user.email}</span>
                    </span>
                    {write && (
                      <ActionButton action={removerMembro} fields={{ projectId: id, userId: m.userId }} size="sm" variant="ghost" confirm={`Tirar ${m.user.name} da equipe?`}>
                        Remover
                      </ActionButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Page>
    </>
  );
}

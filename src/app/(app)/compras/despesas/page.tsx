import Link from "next/link";
import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import { BarChart3, Car, CreditCard, Plus, Receipt } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate, toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page, Avatar, EmptyState } from "@/components/ui/misc";
import { Pills } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { StatusBadge, Badge } from "@/components/ui/badge";
import { ActionButton, FormDialog } from "@/components/ui/form";
import { Input, Select } from "@/components/ui/input";
import { AcoesEmMassa } from "@/components/documentos/massa";
import { acaoDespesa, despesasEmMassa } from "@/app/acoes/despesas";
import { param, type SearchParams } from "@/lib/utils";
import { podeLancarDespesa } from "@/lib/despesas";

export const metadata: Metadata = { title: "Despesas e reembolsos" };

const SECTIONS = [
  { status: "DRAFT", title: "Rascunhos" },
  { status: "SUBMITTED", title: "Aguardando aprovação" },
  { status: "APPROVED", title: "Aguardando pagamento" },
  { status: "PAID", title: "Pagas" },
  { status: "DECLINED", title: "Recusadas" },
];

const FORM_MASSA = "massa-despesas";

export default async function Despesas({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const lanca = await podeLancarDespesa(user);
  const aba = param(sp, "aba") || "minhas";
  // spec 07 [CP15]: filtros por status, solicitante, período, projeto e faturável
  const f = { status: param(sp, "status"), solicitante: param(sp, "solicitante"), inicio: parseDate(param(sp, "inicio")), fim: parseDate(param(sp, "fim")), projeto: param(sp, "projeto"), faturavel: param(sp, "faturavel") };
  const where: Prisma.ExpenseClaimWhereInput = {
    ...(f.status ? { status: f.status } : {}),
    ...(f.solicitante ? { userId: f.solicitante } : {}),
    ...(f.inicio || f.fim ? { date: { ...(f.inicio ? { gte: f.inicio } : {}), ...(f.fim ? { lte: f.fim } : {}) } } : {}),
    ...(f.projeto ? { projectId: f.projeto } : {}),
    ...(f.faturavel === "1" ? { billable: true } : f.faturavel === "0" ? { billable: false } : {}),
  };
  const [all, usuarios, projetos] = await Promise.all([
    prisma.expenseClaim.findMany({ where, include: { user: true, project: true }, orderBy: { date: "desc" } }),
    prisma.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.project.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const banks = write ? await prisma.bankAccount.findMany({ include: { account: true }, orderBy: { account: { code: "asc" } } }) : [];
  const accounts = new Map((await prisma.account.findMany({ where: { id: { in: all.map((e) => e.accountId).filter((x): x is string => !!x) } } })).map((a) => [a.id, a]));
  const mine = all.filter((e) => e.userId === user.id);
  const list = aba === "revisar" ? all.filter((e) => e.status === "SUBMITTED") : aba === "pagar" ? all.filter((e) => e.status === "APPROVED") : aba === "todas" ? all : mine;
  const submittedMine = mine.filter((e) => ["SUBMITTED", "APPROVED", "PAID"].includes(e.status)).reduce((a, e) => a + e.amount, 0);
  const toBePaidMine = mine.filter((e) => e.status === "APPROVED").reduce((a, e) => a + e.amount, 0);
  const filtrando = Object.values(f).some(Boolean);
  const hrefAba = (k: string) => `/compras/despesas?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => typeof v === "string" && v)), aba: k } as Record<string, string>).toString()}`;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Compras", href: "/compras" }]}
        title="Despesas e reembolsos"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/compras/despesas/analise">
                <BarChart3 /> Análise
              </Link>
            </Button>
            {lanca && (
              <Button asChild>
                <Link href="/compras/despesas/nova">
                  <Plus /> Nova despesa
                </Link>
              </Button>
            )}
          </>
        }
      />
      <Page narrow>
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <Pills
              active={aba}
              items={[
                { key: "minhas", label: "Minhas", href: hrefAba("minhas") },
                { key: "revisar", label: "Para revisar", href: hrefAba("revisar"), count: all.filter((e) => e.status === "SUBMITTED").length },
                { key: "pagar", label: "Para pagar", href: hrefAba("pagar"), count: all.filter((e) => e.status === "APPROVED").length },
                { key: "todas", label: "Todas as despesas", href: hrefAba("todas") },
              ]}
            />
            <div className="grid grid-cols-2 divide-x rounded-md border text-[13px]">
              <div className="px-4 py-1.5">
                <p className="font-semibold tabular-nums">{formatBRL(submittedMine)}</p>
                <p className="text-[11.5px] text-slate-500">Enviado por você</p>
              </div>
              <div className="px-4 py-1.5">
                <p className="font-semibold tabular-nums">{formatBRL(toBePaidMine)}</p>
                <p className="text-[11.5px] text-slate-500">A receber</p>
              </div>
            </div>
          </div>
          <form action="/compras/despesas" className="flex flex-wrap items-end gap-2 border-b px-4 py-2.5 text-[12.5px]">
            <input type="hidden" name="aba" value={aba} />
            <label>
              <span className="field-label">Status</span>
              <Select name="status" defaultValue={f.status} className="h-8 w-[150px]">
                <option value="">Todos</option>
                {SECTIONS.map((x) => (
                  <option key={x.status} value={x.status}>
                    {x.title}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Solicitante</span>
              <Select name="solicitante" defaultValue={f.solicitante} className="h-8 w-[160px]">
                <option value="">Todos</option>
                {usuarios.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">De</span>
              <Input type="date" name="inicio" defaultValue={param(sp, "inicio")} className="h-8 w-[140px]" />
            </label>
            <label>
              <span className="field-label">Até</span>
              <Input type="date" name="fim" defaultValue={param(sp, "fim")} className="h-8 w-[140px]" />
            </label>
            <label>
              <span className="field-label">Projeto</span>
              <Select name="projeto" defaultValue={f.projeto} className="h-8 w-[160px]">
                <option value="">Todos</option>
                {projetos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span className="field-label">Faturável</span>
              <Select name="faturavel" defaultValue={f.faturavel} className="h-8 w-[110px]">
                <option value="">Todas</option>
                <option value="1">Sim</option>
                <option value="0">Não</option>
              </Select>
            </label>
            <Button type="submit" variant="outline" size="sm">
              Filtrar
            </Button>
            {filtrando && (
              <Link href={`/compras/despesas?aba=${aba}`} className="link self-center">
                Limpar
              </Link>
            )}
          </form>
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
            <Avatar name={user.name} className="size-6 rounded-full" />
            <span className="text-[12.5px] text-slate-700">
              <b>{aba === "minhas" ? "Solicitante" : "Equipe"}</b> {aba === "minhas" ? `${user.name} (você)` : "todos os usuários"}
            </span>
            {write && list.length > 0 && (
              <div className="ml-auto">
                <AcoesEmMassa
                  formId={FORM_MASSA}
                  action={despesasEmMassa}
                  acoes={[
                    { op: "aprovar", rotulo: "Aprovar todas", confirmar: "Aprovar as despesas enviadas selecionadas?" },
                    { op: "pagar", rotulo: "Pagar todas", confirmar: "Pagar as aprovadas selecionadas? Um lançamento por solicitante, na conta e data escolhidas." },
                    { op: "recusar", rotulo: "Recusar" },
                  ]}
                  campos={
                    <>
                      <Select name="bankAccountId" aria-label="Pagar com" className="h-8 w-[160px]">
                        {banks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.account.name}
                          </option>
                        ))}
                      </Select>
                      <Input type="date" name="date" defaultValue={toInput(today())} aria-label="Data do pagamento" className="h-8 w-[140px]" />
                      <Input name="motivo" placeholder="Motivo da recusa" aria-label="Motivo da recusa" className="h-8 w-[160px]" />
                    </>
                  }
                />
              </div>
            )}
          </div>
          {list.length === 0 && <EmptyState title="Nenhuma despesa aqui" description="Lance recibos, quilometragem e gastos no cartão corporativo." />}
          {SECTIONS.map((s) => {
            const rows = list.filter((e) => e.status === s.status);
            if (!rows.length) return null;
            return (
              <section key={s.status}>
                <h3 className="border-b bg-slate-50/70 px-4 py-2 text-[13.5px] font-semibold text-slate-700">
                  {s.title} <span className="font-normal text-slate-500">{rows.length}</span>
                </h3>
                <ul className="divide-y">
                  {rows.map((e) => {
                    const acc = e.accountId ? accounts.get(e.accountId) : null;
                    const Icone = e.kind === "MILEAGE" ? Car : e.kind === "CARD" ? CreditCard : Receipt;
                    return (
                      <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                        {write && <input type="checkbox" name="ids" value={e.id} form={FORM_MASSA} aria-label={`Selecionar ${e.number}`} className="size-3.5 shrink-0 accent-brand-700" />}
                        <Icone className="size-4 shrink-0 text-slate-500" />
                        <div className="min-w-[180px] flex-1">
                          <p className="truncate font-semibold text-slate-800">
                            <Link href={`/compras/despesas/${e.id}`} className="hover:underline">
                              {e.payee}
                            </Link>{" "}
                            {e.description && <span className="font-normal text-slate-600">“{e.description}”</span>}
                          </p>
                          <p className="truncate text-[12px] text-slate-500">
                            {e.number} • {e.user.name} • {e.kind === "MILEAGE" ? "Percorrido" : "Gasto"} em {formatDate(e.date)}
                            {acc && ` • ${acc.code} ${acc.name}`} • {e.kind === "CARD" ? "Cartão corporativo" : e.reimbursable ? "Reembolsável" : "Cartão da empresa"}
                            {e.project && ` • ${e.project.name}`}
                          </p>
                          {e.status === "DECLINED" && e.declineReason && <p className="text-[12px] text-rose-700">Recusada: {e.declineReason}</p>}
                        </div>
                        <StatusBadge kind="EXPENSE" status={e.status} />
                        {e.billable && <Badge tone="violet">{e.invoiced ? "Faturada" : "Faturável"}</Badge>}
                        <span className="text-right tabular-nums sm:w-28">{formatBRL(e.amount)}</span>
                        <span className="ml-auto flex flex-wrap justify-end gap-1 sm:ml-0 sm:w-40">
                          {write && e.status === "DRAFT" && (
                            <ActionButton action={acaoDespesa} fields={{ id: e.id, op: "enviar" }} size="sm">
                              Enviar
                            </ActionButton>
                          )}
                          {write && e.status === "SUBMITTED" && (
                            <>
                              <ActionButton action={acaoDespesa} fields={{ id: e.id, op: "aprovar" }} size="sm">
                                Aprovar
                              </ActionButton>
                              <FormDialog trigger={<Button size="sm" variant="ghost">Recusar</Button>} title={`Recusar ${e.number}`} description="O motivo aparece para o solicitante." action={acaoDespesa} submitLabel="Recusar">
                                <input type="hidden" name="id" value={e.id} />
                                <input type="hidden" name="op" value="recusar" />
                                <label className="block">
                                  <span className="field-label">Motivo</span>
                                  <Input name="motivo" required />
                                </label>
                              </FormDialog>
                            </>
                          )}
                          {write && e.status === "APPROVED" && (
                            <FormDialog trigger={<Button size="sm">Pagar</Button>} title={`Pagar ${e.number}`} description={`${e.payee} · ${formatBRL(e.amount)} para ${e.user.name}`} action={acaoDespesa} submitLabel="Registrar pagamento">
                              <input type="hidden" name="id" value={e.id} />
                              <input type="hidden" name="op" value="pagar" />
                              <label className="block">
                                <span className="field-label">Pago com</span>
                                <Select name="bankAccountId" defaultValue={banks[0]?.id} required>
                                  {banks.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.account.name}
                                    </option>
                                  ))}
                                </Select>
                              </label>
                              <label className="block">
                                <span className="field-label">Data do pagamento</span>
                                <Input type="date" name="date" defaultValue={toInput(today())} required />
                              </label>
                            </FormDialog>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </Page>
    </>
  );
}

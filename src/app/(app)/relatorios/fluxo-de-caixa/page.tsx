import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { cashflowData } from "@/lib/servicos/relatorios";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, formatShort } from "@/lib/contabil/datas";
import { ReportShell } from "@/components/relatorios/tabela";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ProjectionLine } from "@/components/graficos/graficos";
import { EmptyState } from "@/components/ui/misc";
import { param, type SearchParams } from "@/lib/utils";
import { parseContas } from "@/lib/contabil/fluxo";
import { AccountPicker } from "@/components/relatorios/seletor-contas";
import { groupProjection, suggestedActions, type Grouping } from "@/lib/contabil/fluxo-projecao";
import { hrefDoDocumento, itemSugerido } from "./itens";
import { ForecastExclusions, ManualItems } from "@/components/relatorios/fluxo-manual";

export const metadata: Metadata = { title: "Fluxo de caixa de curto prazo" };

export default async function Fluxo({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const dias = [30, 60, 90].includes(Number(param(sp, "dias"))) ? Number(param(sp, "dias")) : 30;
  const user = await currentUser();
  const previsao = param(sp, "previsao") === "1";
  const d = await cashflowData(dias, parseContas(sp.contas), { previsao });
  const write = canWrite(user.role);
  const [manual, exclusions, bankAccounts, contacts, accounts] = write
    ? await Promise.all([
        prisma.cashflowItem.findMany({ orderBy: { date: "asc" } }),
        prisma.cashflowExclusion.findMany(),
        prisma.bankAccount.findMany({ include: { account: true } }),
        prisma.contact.findMany({ where: { archived: false }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
        prisma.account.findMany({ where: { archived: false, type: { in: ["REVENUE", "OTHER_INCOME", "DIRECT_COST", "EXPENSE"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
      ])
    : [[], [], [], [], []];
  const bankName = new Map(bankAccounts.map((b) => [b.id, b.account.name]));
  const contactName = new Map(contacts.map((c) => [c.id, c.name]));
  const accountName = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const contas = d.banks.every((b) => b.selected) ? "" : d.banks.filter((b) => b.selected).map((b) => b.id).join(",");
  const fav = !!(await prisma.reportFavorite.findUnique({ where: { userId_slug: { userId: user.id, slug: "fluxo-de-caixa" } } }));
  const sorted = [...d.items].sort((a, b) => (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0));
  const agrupar: Grouping = (["dia", "semana", "mes"] as const).find((g) => g === param(sp, "agrupar")) ?? "semana";
  const groups = groupProjection(d.series, agrupar);
  const actions = suggestedActions(d.items, d.series, d.hoje);
  return (
    <ReportShell
      slug="fluxo-de-caixa"
      title="Fluxo de caixa de curto prazo"
      favorite={fav}
      query={`dias=${dias}&agrupar=${agrupar}${previsao ? "&previsao=1" : ""}${contas ? `&contas=${contas}` : ""}`}
      filters={
        <>
          <div>
            <span className="field-label">Contas bancárias incluídas</span>
            <AccountPicker banks={d.banks} />
          </div>
          <label>
            <span className="field-label">Horizonte da projeção</span>
            <Select name="dias" defaultValue={String(dias)} className="w-44">
              <option value="30">Próximos 30 dias</option>
              <option value="60">Próximos 60 dias</option>
              <option value="90">Próximos 90 dias</option>
            </Select>
          </label>
          <label>
            <span className="field-label">Agrupar por</span>
            <Select name="agrupar" defaultValue={agrupar} className="w-32">
              <option value="dia">Dia</option>
              <option value="semana">Semana</option>
              <option value="mes">Mês</option>
            </Select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-[13px]">
            <input type="checkbox" name="previsao" value="1" defaultChecked={previsao} className="size-4 accent-brand-700" />
            Incluir previsão de contatos recorrentes
          </label>
          <Button type="submit">Atualizar</Button>
        </>
      }
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div>
          <p className="text-[13px] text-slate-500">Faturas e contas a pagar em aberto, entradas e saídas manuais{previsao ? " e previsão por contato recorrente" : ""}. Conta com data planejada de pagamento entra nessa data. Vencidos entram na data de hoje.</p>
        </div>
        <div className="card grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-6 py-4">
            <p className="text-[13px] text-slate-600">
              Total de <b>faturas a receber</b>
            </p>
            <p className="text-2xl font-bold tabular-nums text-slate-900">{formatBRL(d.totalIn)}</p>
          </div>
          <div className="px-6 py-4">
            <p className="text-[13px] text-slate-600">
              Total de <b>contas a pagar</b>
            </p>
            <p className="text-2xl font-bold tabular-nums text-slate-900">{formatBRL(-d.totalOut)}</p>
          </div>
          <div className="px-6 py-4">
            <p className="text-[13px] text-slate-600">
              <b>Saldo projetado</b> em {formatDate(d.series.at(-1)!.date)}
            </p>
            <p className={`text-2xl font-bold tabular-nums ${d.endBalance < 0 ? "text-rose-700" : "text-brand-700"}`}>{formatBRL(d.endBalance)}</p>
          </div>
        </div>
        <div className="card p-4">
          <ProjectionLine data={d.series.map((s, i) => ({ dia: i === 0 ? "Hoje" : formatShort(s.date), saldo: s.balance / 100 }))} height={260} />
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="card min-w-0 overflow-x-auto">
            <h3 className="border-b px-4 py-3 font-semibold text-slate-800">Projeção por {agrupar === "dia" ? "dia" : agrupar === "semana" ? "semana" : "mês"}</h3>
            <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">{agrupar === "mes" ? "Mês" : agrupar === "semana" ? "Semana" : "Dia"}</th>
                  <th className="th text-right">Entradas</th>
                  <th className="th text-right">Saídas</th>
                  <th className="th text-right">Saldo no fim</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groups.map((g) => (
                  <tr key={g.key}>
                    <td className="td">{g.label}</td>
                    <td className="td num text-emerald-700">{g.inflow ? formatBRL(g.inflow) : ""}</td>
                    <td className="td num">{g.outflow ? formatBRL(g.outflow) : ""}</td>
                    <td className={`td num font-medium ${g.closing < 0 ? "text-rose-700" : ""}`}>{formatBRL(g.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card h-fit px-4 py-3">
            <h3 className="font-semibold text-slate-800">Ações sugeridas</h3>
            {actions.collect.length === 0 && actions.hold.length === 0 && <p className="mt-2 text-[13px] text-slate-500">Nada urgente: sem faturas vencidas e o saldo não fica negativo no horizonte.</p>}
            {actions.collect.length > 0 && (
              <div className="mt-2">
                <p className="text-[12.5px] font-medium text-slate-700">Cobrar faturas vencidas</p>
                <ul className="mt-1 space-y-1 text-[13px]">
                  {actions.collect.slice(0, 8).map(itemSugerido)}
                </ul>
              </div>
            )}
            {actions.negativeOn && (
              <div className="mt-3">
                <p className="text-[12.5px] font-medium text-rose-700">Saldo fica negativo em {formatDate(actions.negativeOn)}. Contas que vencem até lá:</p>
                <ul className="mt-1 space-y-1 text-[13px]">
                  {actions.hold.slice(0, 8).map(itemSugerido)}
                </ul>
              </div>
            )}
            <p className="mt-3 text-[11.5px] text-slate-500">Contas a pagar com data planejada de pagamento entram nessa data, não no vencimento.</p>
          </div>
        </div>
        <div className="card">
          <h3 className="border-b px-4 py-3 font-semibold text-slate-800">Detalhamento da projeção</h3>
          {sorted.length === 0 ? (
            <EmptyState title="Nada em aberto no período" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Data</th>
                    <th className="th">Documento</th>
                    <th className="th">Contato</th>
                    <th className="th text-right">Entrada</th>
                    <th className="th text-right">Saída</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sorted.map((i, k) => (
                    <tr key={`${i.id}-${k}`}>
                      <td className={`td tabular-nums ${i.dueDate && i.dueDate < d.hoje ? "text-rose-700" : ""}`}>
                        {formatDate(i.dueDate)}
                        {i.planejada && <span className="ml-1 text-[11.5px] text-slate-500">planejada</span>}
                      </td>
                      <td className="td">
                        {i.source === "DOCUMENT" ? (
                          <Link href={hrefDoDocumento(i)} className="link">
                            {i.label}
                          </Link>
                        ) : (
                          <span className={i.source === "FORECAST" ? "italic text-slate-600" : ""}>{i.label}</span>
                        )}
                      </td>
                      <td className="td">{i.contactName}</td>
                      <td className="td num text-emerald-700">{i.kind === "IN" ? formatBRL(i.amount) : ""}</td>
                      <td className="td num">{i.kind === "OUT" ? formatBRL(i.amount) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {write && (
          <>
            <ManualItems
              items={manual.map((m) => ({ id: m.id, date: m.date.toISOString(), description: m.description, amount: m.amount, recurring: m.recurring, frequency: m.frequency, endDate: m.endDate?.toISOString() ?? null, bankName: m.bankAccountId ? (bankName.get(m.bankAccountId) ?? "") : "" }))}
              banks={bankAccounts.map((b) => ({ id: b.id, name: b.account.name }))}
            />
            <ForecastExclusions
              excluded={exclusions.map((e) => ({ kind: e.kind as "CONTACT" | "ACCOUNT", refId: e.refId, name: (e.kind === "CONTACT" ? contactName.get(e.refId) : accountName.get(e.refId)) ?? "(removido)" }))}
              contacts={contacts}
              accounts={accounts.map((a) => ({ id: a.id, name: `${a.code} ${a.name}` }))}
            />
          </>
        )}
      </div>
    </ReportShell>
  );
}

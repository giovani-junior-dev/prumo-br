import Link from "next/link";
import type { Metadata } from "next";
import { Lock, Plus, Star } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { startOfYear, today } from "@/lib/contabil/datas";
import { naturalBalance } from "@/lib/contabil/razao";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input, Select, Field, Textarea } from "@/components/ui/input";
import { FormDialog, ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { salvarConta, arquivarConta, contasEmMassa, excluirContaContabil } from "@/app/acoes/contabilidade";
import { param, type SearchParams } from "@/lib/utils";
import { TYPE_LABEL } from "@/lib/rotulos";
import { busca } from "@/lib/limites";

export const metadata: Metadata = { title: "Plano de contas" };

const TABS: { key: string; label: string; where: Prisma.AccountWhereInput }[] = [
  { key: "todas", label: "Todas", where: { archived: false } },
  { key: "ativo", label: "Ativo", where: { archived: false, type: { in: ["BANK", "CURRENT_ASSET", "FIXED_ASSET"] } } },
  { key: "passivo", label: "Passivo", where: { archived: false, type: { in: ["CURRENT_LIABILITY", "LONG_TERM_LIABILITY"] } } },
  { key: "patrimonio", label: "Patrimônio", where: { archived: false, type: "EQUITY" } },
  { key: "despesas", label: "Despesas", where: { archived: false, type: { in: ["EXPENSE", "DIRECT_COST"] } } },
  { key: "receitas", label: "Receitas", where: { archived: false, type: { in: ["REVENUE", "OTHER_INCOME"] } } },
  { key: "arquivadas", label: "Arquivadas", where: { archived: true } },
];

function AccountFields({ a, rates }: { a?: { id: string; code: string; name: string; type: string; description: string; taxRateId: string | null; watchlist: boolean; locked: boolean; showInExpenses: boolean }; rates: { id: string; name: string }[] }) {
  return (
    <>
      <input type="hidden" name="id" value={a?.id ?? ""} />
      <div className="grid grid-cols-[120px_1fr] gap-2">
        <Field label="Código">
          <Input name="code" defaultValue={a?.code} required placeholder="6.1.20" />
        </Field>
        <Field label="Nome">
          <Input name="name" defaultValue={a?.name} required />
        </Field>
      </div>
      <Field label="Tipo">
        <Select name="type" defaultValue={a?.type ?? "EXPENSE"} disabled={a?.locked}>
          {Object.entries(TYPE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        {a?.locked && <input type="hidden" name="type" value={a.type} />}
      </Field>
      <Field label="Alíquota padrão">
        <Select name="taxRateId" defaultValue={a?.taxRateId ?? ""}>
          <option value="">Nenhuma</option>
          {rates.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Descrição">
        <Textarea name="description" defaultValue={a?.description} rows={2} />
      </Field>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" name="watchlist" defaultChecked={a?.watchlist} className="size-4 accent-brand-700" /> Mostrar em “Contas em observação” no início
      </label>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" name="showInExpenses" defaultChecked={a?.showInExpenses} className="size-4 accent-brand-700" /> Mostrar em despesas
      </label>
    </>
  );
}

export default async function PlanoDeContas({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const admin = user.role === "ADMIN";
  const tab = TABS.find((t) => t.key === param(sp, "aba")) ?? TABS[0];
  const q = busca(sp.q);
  const hoje = today();
  const [accounts, rates, ytd, counts] = await Promise.all([
    prisma.account.findMany({ where: { AND: [tab.where, q ? { OR: [{ code: { contains: q } }, { name: { contains: q } }] } : {}] }, include: { taxRate: true }, orderBy: { code: "asc" } }),
    prisma.taxRate.findMany({ where: { archived: false } }),
    prisma.journalLine.groupBy({ by: ["accountId"], where: { journal: { status: "POSTED", date: { gte: startOfYear(hoje), lte: hoje } } }, _sum: { debit: true, credit: true } }),
    Promise.all(TABS.map((t) => prisma.account.count({ where: t.where }))),
  ]);
  const ytdMap = new Map(ytd.map((y) => [y.accountId, y._sum]));
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/bancos" }]}
        title="Plano de contas"
        actions={
          <>
            <Button asChild variant="outline">
              <a href="/api/exportar/plano-de-contas">Exportar CSV</a>
            </Button>
            <Button asChild variant="outline">
              <a href="/api/exportar/plano-de-contas/pdf" target="_blank" rel="noreferrer">
                PDF
              </a>
            </Button>
            {admin && (
              <Button asChild variant="outline">
                <Link href="/contabilidade/plano-de-contas/importar">Importar</Link>
              </Button>
            )}
            {admin && (
              <FormDialog
                title="Nova conta"
                action={salvarConta}
                trigger={
                  <Button>
                    <Plus /> Nova conta
                  </Button>
                }
              >
                <AccountFields rates={rates} />
              </FormDialog>
            )}
          </>
        }
      >
        <Tabs active={tab.key} items={TABS.map((t, i) => ({ key: t.key, label: t.label, href: `/contabilidade/plano-de-contas?aba=${t.key}`, count: counts[i] }))} />
      </PageHeader>
      <Page narrow>
        <div className="card">
          <form className="flex flex-wrap items-center gap-2 border-b p-3" action="/contabilidade/plano-de-contas">
            <input type="hidden" name="aba" value={tab.key} />
            <Input name="q" defaultValue={q} placeholder="Buscar por código ou nome" className="max-w-sm" />
            <Button type="submit" variant="outline">
              Buscar
            </Button>
            <span className="ml-auto text-[12px] text-slate-500">{accounts.length} contas</span>
          </form>
          {admin && accounts.length > 0 && (
            <ActionForm id="massa-contas" action={contasEmMassa} className="flex flex-wrap items-center gap-2 border-b bg-slate-50/60 px-3 py-2 text-[12.5px]">
              <span className="text-slate-600">Com as selecionadas:</span>
              <Select name="taxRateId" defaultValue="" className="w-48" aria-label="Nova alíquota padrão">
                <option value="">Nenhuma alíquota</option>
                {rates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <Submit size="sm" variant="outline" name="op" value="aliquota">
                Trocar alíquota padrão
              </Submit>
              <Submit size="sm" variant="outline" name="op" value="arquivar">
                Arquivar
              </Submit>
            </ActionForm>
          )}
          {accounts.length === 0 ? (
            <EmptyState title="Nenhuma conta" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  {admin && <th className="th w-8" aria-label="Selecionar" />}
                  <th className="th w-24">Código</th>
                  <th className="th">Nome</th>
                  <th className="th">Tipo</th>
                  <th className="th">Imposto</th>
                  <th className="th text-right">Acumulado no ano</th>
                  <th className="th w-28" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((a) => {
                  const y = ytdMap.get(a.id);
                  const bal = y ? naturalBalance(a.type, y.debit ?? 0, y.credit ?? 0) : 0;
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      {admin && (
                        <td className="td">
                          <input type="checkbox" name="ids" value={a.id} form="massa-contas" className="size-4 accent-brand-700" aria-label={`Selecionar ${a.code}`} />
                        </td>
                      )}
                      <td className="td font-semibold tabular-nums text-slate-700">
                        <span className="flex items-center gap-1">
                          {a.locked && <Lock className="size-3 text-slate-400" aria-label="Conta do sistema" />}
                          {a.code}
                        </span>
                      </td>
                      <td className="td">
                        <span className="font-medium text-brand-800">{a.name}</span>
                        {a.watchlist && <Star className="ml-1 inline size-3 fill-amber-400 text-amber-400" aria-label="Em observação" />}
                        {a.description && <span className="block text-[12px] text-slate-500">{a.description}</span>}
                      </td>
                      <td className="td text-slate-700">{TYPE_LABEL[a.type]}</td>
                      <td className="td text-slate-600">{a.taxRate?.name ?? "—"}</td>
                      <td className="td num">
                        <Link href={`/relatorios/razao?conta=${a.id}`} className="link">
                          {formatBRL(bal)}
                        </Link>
                      </td>
                      <td className="td">
                        {admin && (
                          <span className="flex justify-end gap-1">
                            <FormDialog title={`Editar ${a.code}`} action={salvarConta} trigger={<Button size="sm" variant="ghost">Editar</Button>}>
                              <AccountFields a={a} rates={rates} />
                            </FormDialog>
                            {!a.locked && (
                              <ActionButton action={arquivarConta} fields={{ id: a.id }} size="sm" variant="ghost">
                                {a.archived ? "Restaurar" : "Arquivar"}
                              </ActionButton>
                            )}
                            {!a.locked && !a.systemKey && a.type !== "BANK" && (
                              <ActionButton action={excluirContaContabil} fields={{ id: a.id }} size="sm" variant="ghost" confirm={`Excluir a conta ${a.code}? Só é possível sem movimento.`}>
                                Excluir
                              </ActionButton>
                            )}
                          </span>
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

import type { Metadata } from "next";
import { addMonths, formatDate, parseDate, startOfYear, toInput, today } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { computeIndicators, INDICATORS, parseMetrics } from "@/lib/contabil/indicadores";
import { formatarIndicador, formatPct } from "@/lib/relatorios/tabela";
import { ledgerRows, systemAccounts } from "@/lib/servicos/razao";
import { PageHeader, Page } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn, type SearchParams } from "@/lib/utils";
import { currentUser } from "@/lib/permissoes";
import { metricasDoUsuario } from "@/lib/servicos/relatorios/indicadores";
import { salvarMetricas } from "@/app/acoes/indicadores";
import { ActionForm, Submit } from "@/components/ui/form";

export const metadata: Metadata = { title: "Indicadores" };

export default async function Indicadores({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) ?? "";
  const hoje = today();
  const from = parseDate(one("inicio")) ?? startOfYear(hoje);
  const to = parseDate(one("fim")) ?? hoje;
  const raw = sp.metricas;
  const user = await currentUser();
  // Sem escolha na URL vale a escolha guardada pelo usuário (UserPreference).
  const chosen = raw ? parseMetrics(Array.isArray(raw) ? raw.join(",") : raw) : await metricasDoUsuario(user.id);
  const acc = await systemAccounts();
  const rows = await ledgerRows({ to });
  const cur = computeIndicators(rows, from, to, acc);
  const prevFrom = addMonths(from, -12);
  const prevTo = addMonths(to, -12);
  const prev = computeIndicators(rows, prevFrom, prevTo, acc);

  return (
    <>
      <PageHeader crumbs={[{ label: "Relatórios", href: "/relatorios" }]} title="Indicadores" sub={`${formatDate(from)} a ${formatDate(to)} comparado com ${formatDate(prevFrom)} a ${formatDate(prevTo)}`} />
      <Page className="space-y-5">
        <form className="card flex flex-wrap items-end gap-3 px-4 py-3">
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="inicio" defaultValue={toInput(from)} className="w-40" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={toInput(to)} className="w-40" />
          </label>
          <details className="relative">
            <summary className="flex h-8 cursor-pointer list-none items-center rounded-md border bg-white px-2.5 text-[13px]">Métricas ({chosen.length})</summary>
            <div className="absolute z-20 mt-1 w-72 rounded-md border bg-white p-2 shadow-lg">
              {INDICATORS.map((i) => (
                <label key={i.key} className="flex items-center gap-2 rounded px-1.5 py-1 text-[13px] hover:bg-slate-50">
                  <input type="checkbox" name="metricas" value={i.key} defaultChecked={chosen.includes(i.key)} className="size-4 accent-brand-700" />
                  {i.label}
                </label>
              ))}
              <p className="mt-1 px-1.5 text-[11.5px] text-slate-500">Clique em Atualizar para ver e em “Guardar métricas” para manter a escolha.</p>
            </div>
          </details>
          <Button type="submit">Atualizar</Button>
        </form>
        <ActionForm action={salvarMetricas} className="-mt-3 flex justify-end">
          {chosen.map((m) => (
            <input key={m} type="hidden" name="metricas" value={m} />
          ))}
          <Submit variant="outline" size="sm">
            Guardar métricas
          </Submit>
        </ActionForm>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {INDICATORS.filter((i) => chosen.includes(i.key)).map((i) => {
            if (i.key === "maioresDespesas")
              return (
                <div key={i.key} className="card px-4 py-3" title={i.formula}>
                  <p className="text-[13px] font-medium text-slate-600">{i.label}</p>
                  <ul className="mt-2 space-y-1 text-[13px]">
                    {cur.topExpenses.length === 0 && <li className="text-slate-500">Sem despesas no período.</li>}
                    {cur.topExpenses.map((e) => (
                      <li key={e.accountId} className="flex justify-between gap-2">
                        <span className="truncate">
                          {e.code} {e.name}
                        </span>
                        <span className="tabular-nums">{formatBRL(e.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11.5px] text-slate-500">{i.formula}</p>
                </div>
              );
            const v = cur.values[i.key];
            const p = prev.values[i.key];
            const change = v !== null && p ? ((v - p) / Math.abs(p)) * 100 : null;
            return (
              <div key={i.key} className="card px-4 py-3">
                <p className="text-[13px] font-medium text-slate-600">{i.label}</p>
                <p className={cn("mt-1 text-2xl font-bold tabular-nums", v !== null && v < 0 ? "text-rose-700" : "text-slate-900")}>{formatarIndicador(i.kind, v)}</p>
                <p className="mt-1 text-[12.5px] text-slate-600">
                  Ano anterior: <span className="tabular-nums">{formatarIndicador(i.kind, p)}</span>
                  {change !== null && <span className={cn("ml-2 tabular-nums", change < 0 ? "text-rose-700" : "text-emerald-700")}>{formatPct(change)}</span>}
                </p>
                <p className="mt-2 text-[11.5px] text-slate-500">{i.formula}</p>
              </div>
            );
          })}
        </div>
      </Page>
    </>
  );
}

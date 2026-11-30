import Link from "next/link";
import type { Metadata } from "next";
import { FileDown } from "lucide-react";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addDays, parseDate, startOfYear, toInput, today } from "@/lib/contabil/datas";
import { agruparDespesas, ROTULO_DIMENSAO, type Dimensao } from "@/lib/contabil/despesas";
import { despesasParaAnalise } from "@/lib/servicos/despesas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SimpleBars } from "@/components/graficos/graficos";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Análise de despesas" };

const DIMENSOES = Object.keys(ROTULO_DIMENSAO) as Dimensao[];
const STATUS: [string, string][] = [
  ["", "Enviadas, aprovadas e pagas"],
  ["SUBMITTED", "Aguardando aprovação"],
  ["APPROVED", "Aguardando pagamento"],
  ["PAID", "Pagas"],
];

export default async function Analise({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const hoje = today();
  const n1 = (DIMENSOES.includes(param(sp, "n1") as Dimensao) ? param(sp, "n1") : "conta") as Dimensao;
  const n2 = DIMENSOES.includes(param(sp, "n2") as Dimensao) && param(sp, "n2") !== n1 ? (param(sp, "n2") as Dimensao) : null;
  const inicio = parseDate(param(sp, "inicio")) ?? startOfYear(hoje);
  const fim = parseDate(param(sp, "fim")) ?? hoje;
  const status = STATUS.some(([k]) => k === param(sp, "status")) ? param(sp, "status") : "";
  const niveis = [n1, n2].filter((x): x is Dimensao => !!x);
  const r = agruparDespesas(await despesasParaAnalise({ inicio, fim, status }), niveis);
  const qs = new URLSearchParams({ n1, ...(n2 ? { n2 } : {}), inicio: toInput(inicio), fim: toInput(fim), status }).toString();
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Compras", href: "/compras" },
          { label: "Despesas e reembolsos", href: "/compras/despesas" },
        ]}
        title="Análise de despesas"
        actions={
          <Button asChild variant="outline">
            <a href={`/api/exportar/despesas-analise?${qs}`}>
              <FileDown /> Exportar CSV
            </a>
          </Button>
        }
      />
      <Page narrow className="space-y-4">
        <form action="/compras/despesas/analise" className="card flex flex-wrap items-end gap-3 p-3 text-[13px]">
          <label>
            <span className="field-label">Agrupar por</span>
            <Select name="n1" defaultValue={n1} className="w-[130px]">
              {DIMENSOES.map((d) => (
                <option key={d} value={d}>
                  {ROTULO_DIMENSAO[d]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">e depois por</span>
            <Select name="n2" defaultValue={n2 ?? ""} className="w-[130px]">
              <option value="">Nada</option>
              {DIMENSOES.map((d) => (
                <option key={d} value={d}>
                  {ROTULO_DIMENSAO[d]}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span className="field-label">De</span>
            <Input type="date" name="inicio" defaultValue={toInput(inicio)} className="w-[150px]" />
          </label>
          <label>
            <span className="field-label">Até</span>
            <Input type="date" name="fim" defaultValue={toInput(fim)} className="w-[150px]" />
          </label>
          <label>
            <span className="field-label">Status</span>
            <Select name="status" defaultValue={status} className="w-[200px]">
              {STATUS.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </label>
          <Button type="submit" variant="outline">
            Atualizar
          </Button>
          <Link href={`/compras/despesas/analise?n1=mes&inicio=${toInput(addDays(hoje, -365))}&fim=${toInput(hoje)}`} className="link self-center text-[12.5px]">
            Últimos 12 meses por mês
          </Link>
        </form>
        {r.quantidade === 0 ? (
          <div className="card">
            <EmptyState title="Nenhuma despesa no período" description="Mude o período ou o status." />
          </div>
        ) : (
          <>
            <Card>
              <CardHeader title={`Total por ${ROTULO_DIMENSAO[n1].toLowerCase()}`} subtitle={`${r.quantidade} despesa(s) · ${formatBRL(r.total)}`} />
              <CardBody>
                <SimpleBars data={r.grupos.slice(0, 15).map((g) => ({ label: g.chave.length > 16 ? `${g.chave.slice(0, 15)}…` : g.chave, valor: g.total / 100 }))} height={220} />
              </CardBody>
            </Card>
            <div className="card overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">{ROTULO_DIMENSAO[n1]}</th>
                    {n2 && <th className="th">{ROTULO_DIMENSAO[n2]}</th>}
                    <th className="th text-right">Quantidade</th>
                    <th className="th text-right">Total</th>
                    <th className="th text-right">% do total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {r.grupos.flatMap((g) => [
                    <tr key={g.chave} className="bg-slate-50/40 font-medium">
                      <td className="td">{g.chave}</td>
                      {n2 && <td className="td" />}
                      <td className="td num">{g.quantidade}</td>
                      <td className="td num">{formatBRL(g.total)}</td>
                      <td className="td num">{((g.total / r.total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</td>
                    </tr>,
                    ...g.filhos.map((f) => (
                      <tr key={`${g.chave}|${f.chave}`}>
                        <td className="td" />
                        <td className="td text-slate-600">{f.chave}</td>
                        <td className="td num text-slate-600">{f.quantidade}</td>
                        <td className="td num text-slate-600">{formatBRL(f.total)}</td>
                        <td className="td num text-slate-500">{((f.total / r.total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</td>
                      </tr>
                    )),
                  ])}
                  <tr className="border-t-2 font-semibold">
                    <td className="td">Total</td>
                    {n2 && <td className="td" />}
                    <td className="td num">{r.quantidade}</td>
                    <td className="td num">{formatBRL(r.total)}</td>
                    <td className="td num">100%</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </Page>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirEscrita } from "@/lib/permissoes";
import { prisma } from "@/lib/db";
import { formatBRL, parseBRL } from "@/lib/contabil/dinheiro";
import { formatDate, parseDate, toInput } from "@/lib/contabil/datas";
import { horasMinutos, montarFatura, type EscolhaFatura, type FaturaMontada } from "@/lib/contabil/projetos";
import { loadProjetoFat } from "@/lib/servicos/projetos";
import { PageHeader, Page, Alert, EmptyState } from "@/components/ui/misc";
import { ActionForm, Submit } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { faturarProjeto, marcarFaturado } from "@/app/acoes/projetos";
import { param } from "@/lib/utils";

export const metadata = { title: "Faturar projeto" };

type SP = Record<string, string | string[] | undefined>;
const lista = (sp: SP, k: string) => {
  const v = sp[k];
  return (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
};

const HORAS: [EscolhaFatura["horas"], string, string][] = [
  ["TAREFA", "Por tarefa", "Uma linha por tarefa com as horas × valor por hora"],
  ["DETALHADO", "Detalhado", "Uma linha por apontamento, com data e pessoa"],
  ["AGRUPADO", "Agrupado", "Uma linha só com todas as horas e tarefas"],
  ["NENHUM", "Sem horas", "Não cobrar horas nesta fatura"],
];
const DESPESAS: [EscolhaFatura["despesas"], string][] = [
  ["SEPARADAS", "Uma linha por despesa"],
  ["AGRUPADAS", "Todas numa linha"],
  ["NENHUMA", "Não cobrar despesas"],
];

export default async function FaturarProjeto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  await exigirEscrita(`/projetos/${id}`);
  if (!(await prisma.project.findUnique({ where: { id }, select: { id: true } }))) notFound();
  const { project: p, fat } = await loadProjetoFat(id);
  const fixed = p.billingMode === "FIXED";
  const restante = fat.fixedPrice - fat.fixedBilled;
  const billable = fat.tasks.filter((t) => t.chargeType !== "NON_BILLABLE");
  const abertos = fat.tasks.filter((t) => t.chargeType === "HOURLY").flatMap((t) => t.entries.filter((e) => !e.invoiced).map((e) => ({ t, e })));
  const fixas = fat.tasks.filter((t) => t.chargeType === "FIXED" && !t.billed && t.fixedAmount > 0);

  // Primeira visita: tudo marcado. Depois, vale o que veio no formulário (flag "p").
  const enviado = param(sp, "p") === "1";
  const escolha: EscolhaFatura = {
    horas: (param(sp, "horas") as EscolhaFatura["horas"]) || (fixed ? "NENHUM" : "TAREFA"),
    despesas: (param(sp, "despesas") as EscolhaFatura["despesas"]) || "SEPARADAS",
    tarefas: enviado ? lista(sp, "tarefa") : billable.map((t) => t.id),
    despesasIds: enviado ? lista(sp, "despesa") : fat.despesas.map((d) => d.id),
    ate: parseDate(param(sp, "ate")) ?? undefined,
  };
  const fixoTipo = param(sp, "fixoTipo") || (fixed && restante > 0 ? "PERCENTUAL" : "");
  const fixoValor = param(sp, "fixoValor");
  if (fixed && (fixoTipo === "PERCENTUAL" || fixoTipo === "VALOR") && fixoValor) {
    escolha.fixo = fixoTipo === "PERCENTUAL" ? { tipo: "PERCENTUAL", valor: Number(fixoValor.replace(",", ".")) || 0 } : { tipo: "VALOR", valor: parseBRL(fixoValor) ?? 0 };
  }

  let previa: FaturaMontada | null = null;
  let erro = "";
  try {
    previa = montarFatura(fat, escolha);
  } catch (e) {
    erro = (e as Error).message;
  }

  const ocultos: [string, string][] = [
    ["id", id],
    ["selecao", "1"],
    ["horas", escolha.horas],
    ["despesas", escolha.despesas],
    ...(escolha.tarefas ?? []).map((t): [string, string] => ["tarefa", t]),
    ...(escolha.despesasIds ?? []).map((d): [string, string] => ["despesa", d]),
    ...(escolha.ate ? [["ate", toInput(escolha.ate)] as [string, string]] : []),
    ...(escolha.fixo ? ([["fixoTipo", fixoTipo], ["fixoValor", fixoValor]] as [string, string][]) : []),
  ];

  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Projetos", href: "/projetos" },
          { label: p.name, href: `/projetos/${id}` },
        ]}
        title="Faturar projeto"
        sub={`${p.contact.name} · escolha o que entra na fatura, confira a prévia e gere o rascunho.`}
      />
      <Page narrow className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <form className="card h-fit min-w-0 space-y-4 p-4" action={`/projetos/${id}/faturar`}>
          <input type="hidden" name="p" value="1" />
          {fixed && (
            <fieldset className="min-w-0">
              <legend className="field-label">Valor fechado</legend>
              <p className="mb-2 text-[12.5px] text-slate-600">
                Contrato de {formatBRL(fat.fixedPrice)} · já faturado {formatBRL(fat.fixedBilled)} · falta {formatBRL(restante)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Select name="fixoTipo" defaultValue={fixoTipo} className="w-full sm:w-44">
                  <option value="">Não cobrar parcela</option>
                  <option value="PERCENTUAL">Percentual (%)</option>
                  <option value="VALOR">Valor (R$)</option>
                </Select>
                <Input name="fixoValor" defaultValue={fixoValor} placeholder="Ex.: 30 ou 1.500,00" className="w-full sm:w-40" />
              </div>
            </fieldset>
          )}
          <fieldset className="min-w-0">
            <legend className="field-label">Horas e tarefas</legend>
            <div className="space-y-1">
              {HORAS.map(([k, label, hint]) => (
                <label key={k} className="flex items-start gap-2 text-[13px]">
                  <input type="radio" name="horas" value={k} defaultChecked={escolha.horas === k} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    {label} <span className="text-slate-500">· {hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-2 space-y-1 rounded-md border p-2">
              {billable.length === 0 && <p className="text-[12.5px] text-slate-500">Nenhuma tarefa faturável.</p>}
              {billable.map((t) => {
                const abertos = t.entries.filter((e) => !e.invoiced).reduce((a, e) => a + e.minutes, 0);
                const info = t.chargeType === "FIXED" ? (t.billed ? "valor fechado já faturado" : `valor fechado ${formatBRL(t.fixedAmount)}`) : `${horasMinutos(abertos)} a faturar · ${formatBRL(t.rate)}/h`;
                return (
                  <label key={t.id} className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" name="tarefa" value={t.id} defaultChecked={escolha.tarefas?.includes(t.id)} className="size-4 rounded border-slate-300" />
                    <span className="flex-1">{t.name}</span>
                    <span className="text-[12px] text-slate-500">{info}</span>
                  </label>
                );
              })}
            </div>
            <label className="mt-2 block">
              <span className="field-label">Só horas até</span>
              <Input type="date" name="ate" defaultValue={toInput(escolha.ate)} className="w-40" />
            </label>
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="field-label">Despesas faturáveis</legend>
            <Select name="despesas" defaultValue={escolha.despesas} className="w-full sm:w-56">
              {DESPESAS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            <div className="mt-2 space-y-1 rounded-md border p-2">
              {fat.despesas.length === 0 && <p className="text-[12.5px] text-slate-500">Nenhuma despesa faturável em aberto.</p>}
              {fat.despesas.map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" name="despesa" value={d.id} defaultChecked={escolha.despesasIds?.includes(d.id)} className="size-4 rounded border-slate-300" />
                  <span className="min-w-0 flex-1">
                    {d.payee} <span className="text-slate-500">· {formatDate(d.date)}</span>
                  </span>
                  <span className="tabular-nums">{formatBRL(d.amount)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" variant="outline">
            Atualizar prévia
          </Button>
        </form>

        <ActionForm action={faturarProjeto} className="card h-fit min-w-0">
          {ocultos.map(([k, v], i) => (
            <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
          ))}
          <h2 className="border-b px-4 py-3 font-semibold text-slate-800">Prévia da fatura</h2>
          {erro && (
            <div className="p-4">
              <Alert tone="warning">{erro}</Alert>
            </div>
          )}
          {previa && previa.linhas.length === 0 && <EmptyState title="Nada a faturar" />}
          {previa && (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b bg-slate-50/80">
                  <tr>
                    <th className="th">Descrição</th>
                    <th className="th text-right">Qtd.</th>
                    <th className="th text-right">Preço</th>
                    <th className="th text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {previa.linhas.map((l, i) => (
                    <tr key={i}>
                      <td className="td">{l.description}</td>
                      <td className="td num">{String(l.quantity).replace(".", ",")}</td>
                      <td className="td num">{formatBRL(l.unitPrice)}</td>
                      <td className="td num">{formatBRL(Math.round(l.quantity * l.unitPrice))}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="td" colSpan={3}>
                      Subtotal (sem impostos)
                    </td>
                    <td className="td num">{formatBRL(previa.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <Link href={`/projetos/${id}`} className="mr-auto text-[13px] text-slate-600 hover:underline">
              Cancelar
            </Link>
            <Submit disabled={!previa}>Gerar rascunho da fatura</Submit>
          </div>
          <p className="px-4 pb-3 text-[12px] text-slate-500">O que entra na fatura fica marcado como faturado. Anular ou excluir a fatura devolve tudo para &quot;a faturar&quot;.</p>
        </ActionForm>

        <ActionForm action={marcarFaturado} className="card lg:col-span-2">
          <input type="hidden" name="projectId" value={id} />
          <div className="border-b px-4 py-3">
            <h2 className="font-semibold text-slate-800">Marcar como faturado sem gerar fatura</h2>
            <p className="text-[12px] text-slate-500">Para o que já foi cobrado por fora. Os itens marcados saem do &quot;a faturar&quot;.</p>
          </div>
          {abertos.length === 0 && fixas.length === 0 && fat.despesas.length === 0 ? (
            <EmptyState title="Nada em aberto" />
          ) : (
            <ul className="divide-y text-[13px]">
              {abertos.map(({ t, e }) => (
                <li key={e.id} className="flex items-center gap-2 px-4 py-2">
                  <input type="checkbox" name="apontamento" value={e.id} aria-label={`Marcar ${t.name} de ${formatDate(e.date)}`} className="size-4 rounded border-slate-300" />
                  <span className="w-24 tabular-nums text-slate-600">{formatDate(e.date)}</span>
                  <span className="flex-1">
                    {t.name} <span className="text-slate-500">· {e.userName}</span>
                  </span>
                  <span className="tabular-nums">{horasMinutos(e.minutes)}</span>
                </li>
              ))}
              {fixas.map((t) => (
                <li key={t.id} className="flex items-center gap-2 px-4 py-2">
                  <input type="checkbox" name="tarefaFixa" value={t.id} aria-label={`Marcar ${t.name}`} className="size-4 rounded border-slate-300" />
                  <span className="w-24 text-slate-600">Tarefa</span>
                  <span className="flex-1">{t.name} (valor fechado)</span>
                  <span className="tabular-nums">{formatBRL(t.fixedAmount)}</span>
                </li>
              ))}
              {fat.despesas.map((d) => (
                <li key={d.id} className="flex items-center gap-2 px-4 py-2">
                  <input type="checkbox" name="despesa" value={d.id} aria-label={`Marcar despesa ${d.payee}`} className="size-4 rounded border-slate-300" />
                  <span className="w-24 tabular-nums text-slate-600">{formatDate(d.date)}</span>
                  <span className="flex-1">Despesa: {d.payee}</span>
                  <span className="tabular-nums">{formatBRL(d.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-end border-t px-4 py-3">
            <Submit variant="outline">Marcar selecionados como faturados</Submit>
          </div>
        </ActionForm>
      </Page>
    </>
  );
}

import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { addMonths, endOfMonth, formatDate, toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState, SummaryStrip, Stat } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ActionButton, ActionForm, FormDialog, Submit } from "@/components/ui/form";
import { Field, Input } from "@/components/ui/input";
import { desfazerDepreciacaoAcao, registrarAtivosAcao, rodarDepreciacaoAcao } from "@/app/acoes/ativos";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Ativo imobilizado" };

const ABAS = [
  { key: "rascunho", status: "DRAFT", label: "Rascunho" },
  { key: "registrados", status: "REGISTERED", label: "Registrados" },
  { key: "baixados", status: "DISPOSED", label: "Baixados" },
] as const;

export default async function Ativos({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const aba = ABAS.find((a) => a.key === param(sp, "aba")) ?? ABAS[1];
  const [ativos, contagem, ultima] = await Promise.all([
    prisma.asset.findMany({ where: { status: aba.status }, include: { type: true, disposal: true }, orderBy: { number: "asc" } }),
    prisma.asset.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.depreciationRun.findFirst({ where: { status: "POSTED" }, orderBy: [{ toDate: "desc" }, { createdAt: "desc" }] }),
  ]);
  const qtd = (status: string) => contagem.find((c) => c.status === status)?._count._all ?? 0;
  const custo = ativos.reduce((t, a) => t + a.purchasePrice, 0);
  const acumulada = ativos.reduce((t, a) => t + a.accumulated, 0);
  const hoje = today();
  const fimMesPassado = endOfMonth(addMonths(hoje, -1));
  const sugestao = ultima && ultima.toDate >= fimMesPassado ? endOfMonth(addMonths(ultima.toDate, 1)) : fimMesPassado;
  const baixados = aba.status === "DISPOSED";

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contabilidade", href: "/contabilidade/plano-de-contas" }]}
        title="Ativo imobilizado"
        sub={ultima ? `Depreciação lançada até ${formatDate(ultima.toDate)}` : "Nenhuma depreciação lançada ainda"}
        actions={
          write && (
            <>
              {ultima && (
                <ActionButton action={desfazerDepreciacaoAcao} fields={{}} variant="ghost" confirm={`Desfazer a depreciação até ${formatDate(ultima.toDate)}? O lançamento será anulado.`}>
                  Desfazer última rodada
                </ActionButton>
              )}
              <FormDialog
                title="Rodar depreciação"
                description="Deprecia todos os ativos registrados até o fim do mês escolhido, num lançamento só."
                action={rodarDepreciacaoAcao}
                submitLabel="Rodar depreciação"
                trigger={<Button variant="outline">Rodar depreciação</Button>}
              >
                <Field label="Depreciar até (último dia do mês)">
                  <Input type="date" name="ate" defaultValue={toInput(sugestao)} required />
                </Field>
              </FormDialog>
              <Button asChild variant="outline">
                <Link href="/contabilidade/ativos/importar">Importar</Link>
              </Button>
              <Button asChild>
                <Link href="/contabilidade/ativos/novo">
                  <Plus /> Novo ativo
                </Link>
              </Button>
            </>
          )
        }
      >
        <Tabs
          active={aba.key}
          items={ABAS.map((a) => ({ key: a.key, label: a.label, href: `/contabilidade/ativos?aba=${a.key}`, count: qtd(a.status) }))}
        />
      </PageHeader>
      <Page className="space-y-4">
        <SummaryStrip cols={3}>
          <Stat label="Custo" value={formatBRL(custo)} />
          <Stat label="Depreciação acumulada" value={formatBRL(acumulada)} />
          <Stat label={baixados ? "Valor contábil na baixa" : "Valor contábil"} value={formatBRL(custo - acumulada)} />
        </SummaryStrip>
        <div className="card">
          {ativos.length === 0 ? (
            <EmptyState
              title={aba.status === "DRAFT" ? "Nenhum rascunho" : baixados ? "Nenhum ativo baixado" : "Nenhum ativo registrado"}
              description="Cadastre o ativo aqui ou use “Registrar como ativo” numa conta a pagar lançada em conta de imobilizado."
            />
          ) : (
            <ActionForm action={registrarAtivosAcao} id="registrar-lote">
              {aba.status === "DRAFT" && write && (
                <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5 text-[12.5px] text-slate-600">
                  <span>Marque os rascunhos completos e registre todos de uma vez. Registrar não lança nada no razão.</span>
                  <Submit size="sm">Registrar selecionados</Submit>
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b bg-slate-50/80">
                    <tr>
                      {aba.status === "DRAFT" && write && <th className="th w-8" aria-label="Selecionar" />}
                      <th className="th">Número</th>
                      <th className="th">Ativo</th>
                      <th className="th">Tipo</th>
                      <th className="th">Compra</th>
                      <th className="th text-right">Custo</th>
                      <th className="th text-right">Acumulada</th>
                      <th className="th text-right">Valor contábil</th>
                      {baixados && <th className="th">Baixa</th>}
                      {baixados && <th className="th text-right">Ganho ou perda</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {ativos.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        {aba.status === "DRAFT" && write && (
                          <td className="td">
                            <input type="checkbox" name="ids" value={a.id} aria-label={`Selecionar ${a.number}`} className="size-4 accent-brand-700" />
                          </td>
                        )}
                        <td className="td tabular-nums">
                          <Link href={`/contabilidade/ativos/${a.id}`} className="link">
                            {a.number}
                          </Link>
                        </td>
                        <td className="td">
                          <Link href={`/contabilidade/ativos/${a.id}`} className="font-medium text-slate-800 hover:underline">
                            {a.name}
                          </Link>
                          {a.serial && <span className="block text-[12px] text-slate-500">{a.serial}</span>}
                        </td>
                        <td className="td text-slate-600">{a.type?.name ?? "—"}</td>
                        <td className="td tabular-nums">{formatDate(a.purchaseDate) || "—"}</td>
                        <td className="td num">{formatBRL(a.purchasePrice)}</td>
                        <td className="td num">{formatBRL(a.accumulated)}</td>
                        <td className="td num font-medium">{formatBRL(a.purchasePrice - a.accumulated)}</td>
                        {baixados && <td className="td tabular-nums">{formatDate(a.disposal?.date)}</td>}
                        {baixados && (
                          <td className={`td num ${(a.disposal?.gainLoss ?? 0) < 0 ? "text-rose-700" : ""}`}>{formatBRL(a.disposal?.gainLoss ?? 0)}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ActionForm>
          )}
        </div>
      </Page>
    </>
  );
}

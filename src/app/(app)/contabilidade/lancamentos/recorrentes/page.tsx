import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, currentUser } from "@/lib/permissoes";
import { categoriasParaForm } from "@/lib/servicos/rastreio";
import { linhasDoModelo } from "@/lib/servicos/lancamentos-recorrentes";
import { FREQUENCIAS, type Frequencia } from "@/lib/contabil/recorrencia";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput, today } from "@/lib/contabil/datas";
import { PageHeader, Page, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton } from "@/components/ui/form";
import { Select, Input } from "@/components/ui/input";
import { JournalForm } from "@/components/contabilidade/lancamento-form";
import { alternarModeloRecorrente, excluirModeloRecorrente, gerarRecorrentesAgora, salvarModeloRecorrente } from "@/app/acoes/lancamentos";
import { param, type SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Lançamentos recorrentes" };

const texto = (c: number) => (c ? (c / 100).toFixed(2).replace(".", ",") : "");

export default async function Recorrentes({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await currentUser();
  const write = canWrite(user.role);
  const [modelos, accounts] = await Promise.all([
    prisma.recurringJournal.findMany({ orderBy: [{ active: "desc" }, { nextRunDate: "asc" }] }),
    prisma.account.findMany({ where: { archived: false }, orderBy: { code: "asc" } }),
  ]);
  const nomeConta = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const editarId = param(sp, "editar");
  const editando = editarId ? modelos.find((m) => m.id === editarId) : undefined;
  const mostrarForm = write && (param(sp, "novo") === "1" || Boolean(editando));
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Lançamentos manuais", href: "/contabilidade/lancamentos" }]}
        title="Lançamentos recorrentes"
        actions={
          write && (
            <>
              <ActionButton action={gerarRecorrentesAgora} fields={{}} variant="outline">
                Gerar os devidos agora
              </ActionButton>
              <Button asChild>
                <Link href="/contabilidade/lancamentos/recorrentes?novo=1">
                  <Plus /> Novo modelo
                </Link>
              </Button>
            </>
          )
        }
      />
      <Page narrow className="space-y-4">
        <p className="text-[13px] text-slate-600">
          A rotina “Gerar lançamentos manuais recorrentes” cria, a cada data, um rascunho ou um lançamento já efetivado com as linhas do modelo. Datas atrasadas geram um lançamento por período; a mesma data nunca é gerada duas vezes.
        </p>
        {mostrarForm && (
          <JournalForm
            key={editando?.id ?? "novo"}
            action={salvarModeloRecorrente}
            modelo
            accounts={accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }))}
            tracking={await categoriasParaForm()}
            initial={{
              id: editando?.id,
              date: toInput(editando?.nextRunDate ?? today()),
              narration: editando?.narration ?? "",
              lines: editando
                ? linhasDoModelo(editando).map((l) => ({ accountId: l.accountId, lineDesc: l.description ?? "", debit: texto(l.debit), credit: texto(l.credit), tracking1Id: l.tracking1Id ?? "", tracking2Id: l.tracking2Id ?? "" }))
                : [],
            }}
            extra={
              <div className="grid gap-3 sm:grid-cols-3">
                <label>
                  <span className="field-label">Frequência</span>
                  <Select name="frequency" defaultValue={editando?.frequency ?? "MENSAL"}>
                    {Object.entries(FREQUENCIAS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  <span className="field-label">Termina em (opcional)</span>
                  <Input type="date" name="endDate" defaultValue={toInput(editando?.endDate)} />
                </label>
                <label className="flex items-center gap-2 self-end pb-2 text-[13px]">
                  <input type="checkbox" name="autoPost" defaultChecked={editando?.autoPost ?? false} className="size-4 accent-brand-700" /> Lançar automático (sem passar por rascunho)
                </label>
                <p className="text-[12px] text-slate-500 sm:col-span-3">A data acima é a próxima data em que o lançamento será gerado.</p>
              </div>
            }
          />
        )}
        <div className="card">
          {modelos.length === 0 ? (
            <EmptyState title="Nenhum modelo recorrente" description="Use para aluguel, depreciação, provisões e outros lançamentos que se repetem." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Descrição</th>
                  <th className="th">Contas</th>
                  <th className="th">Frequência</th>
                  <th className="th">Próxima</th>
                  <th className="th">Fim</th>
                  <th className="th">Gera</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {modelos.map((m) => {
                  const ls = linhasDoModelo(m);
                  return (
                    <tr key={m.id} className={m.active ? "align-top" : "align-top text-slate-400"}>
                      <td className="td">
                        <span className="font-medium">{m.narration}</span>
                        {!m.active && (
                          <span className="ml-2">
                            <Badge tone="neutral">Pausado</Badge>
                          </span>
                        )}
                      </td>
                      <td className="td text-[12px] text-slate-600">
                        {ls.map((l, i) => (
                          <span key={i} className="block">
                            {l.debit ? "D" : "C"} {nomeConta.get(l.accountId) ?? "—"} · {formatBRL(l.debit || l.credit)}
                          </span>
                        ))}
                      </td>
                      <td className="td">{FREQUENCIAS[m.frequency as Frequencia] ?? m.frequency}</td>
                      <td className="td tabular-nums">{formatDate(m.nextRunDate)}</td>
                      <td className="td tabular-nums">{m.endDate ? formatDate(m.endDate) : "—"}</td>
                      <td className="td">{m.autoPost ? "Lançado" : "Rascunho"}</td>
                      <td className="td">
                        {write && (
                          <span className="flex justify-end gap-1">
                            <Button asChild size="sm" variant="ghost">
                              <Link href={`/contabilidade/lancamentos/recorrentes?editar=${m.id}`}>Editar</Link>
                            </Button>
                            <ActionButton action={alternarModeloRecorrente} fields={{ id: m.id }} size="sm" variant="ghost">
                              {m.active ? "Pausar" : "Ativar"}
                            </ActionButton>
                            <ActionButton action={excluirModeloRecorrente} fields={{ id: m.id }} size="sm" variant="ghost" confirm="Excluir este modelo? Os lançamentos já gerados continuam.">
                              Excluir
                            </ActionButton>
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

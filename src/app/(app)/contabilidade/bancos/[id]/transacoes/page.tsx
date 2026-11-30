import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { currentUser, canWrite } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate, toInput } from "@/lib/contabil/datas";
import { filtroMovimento, lerFiltroMovimento, temFiltro } from "@/lib/contabil/movimento";
import { lerLista, orderByDe } from "@/lib/listas";
import { BankHeader } from "@/components/banco/cabecalho";
import { CamposTransacao } from "@/components/banco/campos-transacao";
import { Page, EmptyState } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormDialog, ActionButton } from "@/components/ui/form";
import { Field, Input, Select } from "@/components/ui/input";
import { Paginacao } from "@/components/listas/paginacao";
import { ThOrdenavel } from "@/components/listas/th-ordenavel";
import { novaTransacao, desfazerConciliacao } from "@/app/acoes/banco";
import type { SearchParams } from "@/lib/utils";

export const metadata: Metadata = { title: "Transações da conta" };

const SOURCE: Record<string, string> = { PAYMENT: "Pagamento", BANK: "Movimento direto", TRANSFER: "Transferência", MANUAL: "Lançamento manual", EXPENSE_PAYMENT: "Reembolso", ASSET_DISPOSAL: "Venda de ativo" };

const ORDENS = { data: ["journal.date", "journal.createdAt"], descricao: "journal.narration", entrada: "debit", saida: "credit" };

export default async function Transacoes({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const spTexto = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const user = await currentUser();
  const bank = await prisma.bankAccount.findUniqueOrThrow({ where: { id } });
  const f = lerFiltroMovimento(sp);
  const lista = lerLista(sp, { ordens: Object.keys(ORDENS), padrao: "data" });
  const where = filtroMovimento(bank.accountId, f);
  const [lines, total] = await Promise.all([
    prisma.journalLine.findMany({
      where,
      include: { journal: { include: { statementLines: true, payment: { include: { document: true, batch: { select: { statementLineId: true } } } } } }, contact: true },
      orderBy: orderByDe(ORDENS, lista.ordem, lista.dir),
      skip: lista.skip,
      take: lista.take,
    }),
    prisma.journalLine.count({ where }),
  ]);
  // Saldo acumulado só faz sentido sem filtro e na ordem por data.
  const mostrarSaldo = !temFiltro(f) && lista.ordem === "data";
  const saldo = new Map<string, number>();
  if (mostrarSaldo) {
    const todas = await prisma.journalLine.findMany({ where, select: { id: true, debit: true, credit: true }, orderBy: [{ journal: { date: "asc" } }, { journal: { createdAt: "asc" } }, { id: "asc" }] });
    let acc = 0;
    for (const l of todas) saldo.set(l.id, (acc += l.debit - l.credit));
  }
  const rows = lines.map((l) => ({ l, bal: saldo.get(l.id) ?? 0 }));
  const base = `/contabilidade/bancos/${id}/transacoes`;
  const write = canWrite(user.role);
  return (
    <>
      <BankHeader id={id} tab="transacoes" />
      <Page className="space-y-3">
        {write && (
          <FormDialog
            title="Nova transação"
            description="Recebimento ou pagamento sem fatura, lançado direto na conta."
            action={novaTransacao}
            trigger={
              <Button variant="outline">
                <Plus /> Nova transação
              </Button>
            }
          >
            <input type="hidden" name="bankId" value={id} />
            <CamposTransacao />
          </FormDialog>
        )}
        <form className="card flex flex-wrap items-end gap-2 p-3 text-[13px]" action={base}>
          <Field label="Buscar" className="min-w-56 flex-1">
            <Input name="q" defaultValue={f.q} placeholder="Favorecido, descrição ou referência" />
          </Field>
          <Field label="De">
            <Input type="date" name="de" defaultValue={toInput(f.de)} />
          </Field>
          <Field label="Até">
            <Input type="date" name="ate" defaultValue={toInput(f.ate)} />
          </Field>
          <Field label="Valor mínimo">
            <Input name="min" defaultValue={f.min !== null ? (f.min / 100).toFixed(2).replace(".", ",") : ""} className="w-28 text-right" />
          </Field>
          <Field label="Valor máximo">
            <Input name="max" defaultValue={f.max !== null ? (f.max / 100).toFixed(2).replace(".", ",") : ""} className="w-28 text-right" />
          </Field>
          <Field label="Situação">
            <Select name="situacao" defaultValue={f.situacao}>
              <option value="">Todas</option>
              <option value="conciliada">Conciliadas</option>
              <option value="nao-conciliada">Não conciliadas</option>
            </Select>
          </Field>
          <Field label="Tipo">
            <Select name="tipo" defaultValue={f.tipo}>
              <option value="">Entradas e saídas</option>
              <option value="entrada">Entradas</option>
              <option value="saida">Saídas</option>
            </Select>
          </Field>
          <Button type="submit" variant="outline">
            Filtrar
          </Button>
          {temFiltro(f) && (
            <Button asChild variant="ghost">
              <Link href={base}>Limpar</Link>
            </Button>
          )}
        </form>
        <div className="card">
          {rows.length === 0 ? (
            <EmptyState title={temFiltro(f) ? "Nenhuma transação encontrada" : "Nenhuma transação nesta conta"} description={temFiltro(f) ? "Mude ou limpe os filtros." : undefined} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="data">
                    Data
                  </ThOrdenavel>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="descricao">
                    Descrição
                  </ThOrdenavel>
                  <th className="th">Referência</th>
                  <th className="th">Origem</th>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="saida" className="text-right">
                    Saída
                  </ThOrdenavel>
                  <ThOrdenavel base={base} sp={spTexto} lista={lista} ordem="entrada" className="text-right">
                    Entrada
                  </ThOrdenavel>
                  {mostrarSaldo && <th className="th text-right">Saldo</th>}
                  <th className="th">Status</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ l, bal }) => {
                  const st = l.journal.statementLines[0] ?? (l.journal.payment?.batch?.statementLineId ? { id: l.journal.payment.batch.statementLineId } : undefined); // spec 07: lote conciliado
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="td whitespace-nowrap tabular-nums">{formatDate(l.journal.date)}</td>
                      <td className="td text-brand-800">{l.journal.narration}</td>
                      <td className="td text-slate-600">{l.journal.payment?.document.number ?? l.journal.number ?? ""}</td>
                      <td className="td text-slate-600">{SOURCE[l.journal.sourceType] ?? l.journal.sourceType}</td>
                      <td className="td num">{l.credit ? formatBRL(l.credit) : ""}</td>
                      <td className="td num">{l.debit ? formatBRL(l.debit) : ""}</td>
                      {mostrarSaldo && <td className="td num">{formatBRL(bal)}</td>}
                      <td className="td">{st ? <Badge tone="success">Conciliado</Badge> : <Badge tone="warning">Não conciliado</Badge>}</td>
                      <td className="td text-right">
                        {st && write && (
                          <ActionButton action={desfazerConciliacao} fields={{ lineId: st.id }} size="sm" variant="ghost" confirm="Desfazer a conciliação desta transação?">
                            Desfazer
                          </ActionButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
          <Paginacao base={base} sp={spTexto} lista={lista} total={total} />
        </div>
      </Page>
    </>
  );
}

import type { Metadata } from "next";
import { Upload } from "lucide-react";
import { prisma } from "@/lib/db";
import { canWrite, exigirEscrita } from "@/lib/permissoes";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { formatDate } from "@/lib/contabil/datas";
import { BankHeader } from "@/components/banco/cabecalho";
import { Page, EmptyState } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { ActionButton, ActionForm, Submit } from "@/components/ui/form";
import { excluirLinhaExtrato, importarExtrato } from "@/app/acoes/banco";
import { ArquivoComLimite } from "@/components/arquivos/arquivo-com-limite";
import { LIMITES_ARQUIVO } from "@/components/arquivos/limites";

export const metadata: Metadata = { title: "Importar extrato" };

export default async function Importar({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await exigirEscrita(`/contabilidade/bancos/${id}/transacoes`);
  const lines = await prisma.statementLine.findMany({ where: { bankAccountId: id }, orderBy: { date: "desc" } });
  return (
    <>
      <BankHeader id={id} tab="importar" />
      <Page className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className="card h-fit min-w-0 p-5">
          <h2 className="font-semibold text-slate-800">Importar extrato</h2>
          <p className="mt-1 text-[12.5px] text-slate-600">Arquivo OFX do internet banking ou CSV com cabeçalho. Colunas aceitas no CSV: Data, Histórico/Descrição, Documento/Referência e Valor (ou Crédito e Débito). Linhas repetidas são ignoradas.</p>
          {canWrite(user.role) ? (
            <ActionForm action={importarExtrato} className="mt-4 space-y-3">
              <input type="hidden" name="bankId" value={id} />
              <ArquivoComLimite limite={LIMITES_ARQUIVO.extrato} name="file" accept=".ofx,.csv,.txt" required className="block h-auto w-full border-0 px-0 text-[13px] file:mr-3 file:rounded-md file:border file:border-input file:bg-white file:px-3 file:py-1.5 file:text-[13px] file:font-medium hover:file:bg-slate-50" />
              <Submit>
                <Upload /> Importar
              </Submit>
            </ActionForm>
          ) : (
            <p className="mt-4 text-[12.5px] text-amber-700">Seu perfil é somente leitura.</p>
          )}
          <pre className="mt-4 overflow-x-auto rounded bg-slate-50 p-2 text-[11px] text-slate-600">{`Data;Histórico;Documento;Valor
13/11/2026;Tarifa pacote;;-35,90
12/11/2026;PIX recebido;123;1.500,00`}</pre>
        </div>
        <div className="card min-w-0">
          <div className="border-b px-4 py-3 font-semibold text-slate-800">Linhas do extrato ({lines.length})</div>
          {lines.length === 0 ? (
            <EmptyState title="Nenhum extrato importado" description="Importe um arquivo OFX ou CSV para começar a conciliar." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
              <thead className="border-b bg-slate-50/80">
                <tr>
                  <th className="th">Data</th>
                  <th className="th">Favorecido</th>
                  <th className="th">Referência</th>
                  <th className="th text-right">Pago</th>
                  <th className="th text-right">Recebido</th>
                  <th className="th">Status</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="td tabular-nums">{formatDate(l.date)}</td>
                    <td className="td">{l.payee}</td>
                    <td className="td text-slate-600">{l.reference}</td>
                    <td className="td num">{l.amount < 0 ? formatBRL(-l.amount) : ""}</td>
                    <td className="td num">{l.amount > 0 ? formatBRL(l.amount) : ""}</td>
                    <td className="td">
                      <StatusBadge kind="STATEMENT" status={l.status} />
                    </td>
                    <td className="td text-right">
                      {canWrite(user.role) && l.status !== "RECONCILED" && (
                        <ActionButton action={excluirLinhaExtrato} fields={{ lineId: l.id }} size="sm" variant="ghost" confirm="Excluir esta linha do extrato? Ela fica guardada no histórico.">
                          Excluir
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}
